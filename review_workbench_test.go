package main

import (
	"bytes"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/filesystem"
)

// Minimal queue + mod_notes schema: only the fields the workbench touches.
func rwTestApp(t testing.TB) (*tests.TestApp, string, string) {
	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatal(err)
	}
	q := core.NewBaseCollection(pqQueueCol)
	q.Fields.Add(
		&core.TextField{Name: "slug"}, &core.TextField{Name: "state"}, &core.TextField{Name: "error"},
		&core.TextField{Name: "title"}, &core.TextField{Name: "author"}, &core.TextField{Name: "img_or_link"},
		&core.TextField{Name: "moderator_note"}, &core.TextField{Name: "image_base64", Max: 20000},
		&core.JSONField{Name: "data"},
		&core.FileField{Name: "image", MaxSelect: 1, MaxSize: 5 << 20},
		&core.FileField{Name: "cyoa_pages", MaxSelect: 300, MaxSize: 5 << 20},
		&core.FileField{Name: "cyoa_pages_preview", MaxSelect: 300, MaxSize: 5 << 20},
		&core.AutodateField{Name: "created", OnCreate: true},
	)
	if err := app.Save(q); err != nil {
		t.Fatal(err)
	}
	users, _ := app.FindCollectionByNameOrId("users")
	n := core.NewBaseCollection(modNotesColl)
	n.Fields.Add(
		&core.TextField{Name: "kind", Required: true}, &core.TextField{Name: "target", Required: true},
		&core.RelationField{Name: "author", CollectionId: users.Id, MaxSelect: 1},
		&core.TextField{Name: "text", Required: true, Max: 4000},
		&core.AutodateField{Name: "created", OnCreate: true},
	)
	if err := app.Save(n); err != nil {
		t.Fatal(err)
	}

	rec := core.NewRecord(q)
	rec.Set("slug", "a__b")
	rec.Set("state", "awaiting_review")
	rec.Set("img_or_link", "img")
	rec.Set("data", map[string]any{
		"state": "awaiting_review", "keep": "me",
		"static_pages": []map[string]any{
			{"src": "s1.png", "w": 10, "h": 100}, {"src": "s2.png", "w": 10, "h": 200}, {"src": "s3.png", "w": 10, "h": 300},
		},
	})
	var pages, prevs []any
	for _, nm := range []string{"p1", "p2", "p3"} {
		f, _ := filesystem.NewFileFromBytes([]byte("x"+nm), nm+".webp")
		pages = append(pages, f)
		pf, _ := filesystem.NewFileFromBytes([]byte("v"+nm), nm+"_prev.webp")
		prevs = append(prevs, pf)
	}
	rec.Set("cyoa_pages", pages)
	rec.Set("cyoa_pages_preview", prevs)
	if err := app.Save(rec); err != nil {
		t.Fatal(err)
	}
	su, err := app.FindAuthRecordByEmail(core.CollectionNameSuperusers, "test@example.com")
	if err != nil {
		t.Fatal(err)
	}
	tok, _ := su.NewAuthToken()
	registerReviewWorkbench(app)
	return app, rec.Id, tok
}

// One router for the whole flow (re-triggering OnServe on the same app re-registers routes).
func rwMux(t testing.TB, app *tests.TestApp) http.Handler {
	r, err := apis.NewRouter(app)
	if err != nil {
		t.Fatal(err)
	}
	var mux http.Handler
	ev := &core.ServeEvent{App: app, Router: r}
	if err := app.OnServe().Trigger(ev, func(e *core.ServeEvent) error {
		m, err := e.Router.BuildMux()
		mux = m
		return err
	}); err != nil {
		t.Fatal(err)
	}
	return mux
}

var rwHandler http.Handler

func rwRun(t *testing.T, _ *tests.TestApp, name, method, url, body, tok string, status int, want ...string) {
	t.Helper()
	req := httptest.NewRequest(method, url, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if tok != "" {
		req.Header.Set("Authorization", tok)
	}
	rec := httptest.NewRecorder()
	rwHandler.ServeHTTP(rec, req)
	out := rec.Body.String()
	if rec.Code != status {
		t.Fatalf("%s: status %d, want %d: %s", name, rec.Code, status, out)
	}
	for _, w := range want {
		if !strings.Contains(out, w) {
			t.Fatalf("%s: body lacks %q: %s", name, w, out)
		}
	}
}

func TestReviewWorkbenchPagesReworkSplitNotes(t *testing.T) {
	app, id, tok := rwTestApp(t)
	defer app.Cleanup()
	rwHandler = rwMux(t, app)
	rec, _ := app.FindRecordById(pqQueueCol, id)
	pages := rec.GetStringSlice("cyoa_pages")
	prevs := rec.GetStringSlice("cyoa_pages_preview")

	rwRun(t, app, "anon denied", http.MethodGet, "/api/review/"+id+"/pages", "", "", 401)
	rwRun(t, app, "pages", http.MethodGet, "/api/review/"+id+"/pages", "", tok, 200, `"src":"s2.png"`)
	rwRun(t, app, "file ok", http.MethodGet, "/api/review/"+id+"/file/"+prevs[0], "", tok, 200, "vp1")
	rwRun(t, app, "file unknown", http.MethodGet, "/api/review/"+id+"/file/nope.webp", "", tok, 404)

	// Reorder p3,p1 and drop p2.
	rwRun(t, app, "set pages", http.MethodPost, "/api/review/"+id+"/pages",
		`{"order":["`+pages[2]+`","`+pages[0]+`"]}`, tok, 200, `"src":"s3.png"`)
	rec, _ = app.FindRecordById(pqQueueCol, id)
	got := rec.GetStringSlice("cyoa_pages")
	gp := rec.GetStringSlice("cyoa_pages_preview")
	if len(got) != 2 || got[0] != pages[2] || got[1] != pages[0] || gp[0] != prevs[2] || gp[1] != prevs[0] {
		t.Fatalf("order not applied: %v %v", got, gp)
	}
	data, _ := rwData(rec)
	pe, _ := data["page_edit"].(map[string]any)
	if data["keep"] != "me" || pe == nil || len(pe["removed"].([]any)) != 1 || pe["removed"].([]any)[0] != "s2.png" {
		t.Fatalf("data/page_edit wrong: %v", data)
	}
	sp := rwStaticPages(data)
	if len(sp) != 2 || sp[0].Src != "s3.png" {
		t.Fatalf("static_pages not parallel: %v", sp)
	}
	// Cover: multipart from the browser cropper.
	{
		var buf bytes.Buffer
		mw := multipart.NewWriter(&buf)
		fw, _ := mw.CreateFormFile("image", "cover.webp")
		_, _ = fw.Write([]byte("RIFFcover"))
		_ = mw.WriteField("image_base64", "data:image/webp;base64,AAAA")
		_ = mw.WriteField("page", "s3.png")
		_ = mw.Close()
		req := httptest.NewRequest(http.MethodPost, "/api/review/"+id+"/cover", &buf)
		req.Header.Set("Content-Type", mw.FormDataContentType())
		req.Header.Set("Authorization", tok)
		w := httptest.NewRecorder()
		rwHandler.ServeHTTP(w, req)
		if w.Code != 200 {
			t.Fatalf("cover: %d %s", w.Code, w.Body.String())
		}
		rec, _ = app.FindRecordById(pqQueueCol, id)
		if rec.GetString("image") == "" || rec.GetString("image_base64") != "data:image/webp;base64,AAAA" {
			t.Fatalf("cover not saved: %q", rec.GetString("image"))
		}
	}
	rwRun(t, app, "bad order", http.MethodPost, "/api/review/"+id+"/pages", `{"order":["zzz"]}`, tok, 400)

	// Notes.
	rwRun(t, app, "note", http.MethodPost, "/api/mod-notes", `{"kind":"review","target":"`+id+`","text":"hello"}`, tok, 200, `"text":"hello"`)
	rwRun(t, app, "note bad kind", http.MethodPost, "/api/mod-notes", `{"kind":"x","target":"`+id+`","text":"hi"}`, tok, 400)
	rwRun(t, app, "notes list", http.MethodGet, "/api/mod-notes?kind=review&target="+id, "", tok, 200, "hello", "Pages edited")
	rwRun(t, app, "counts", http.MethodGet, "/api/mod-notes/counts?kind=review", "", tok, 200, `"n":3`)

	// Split from review = rework with the plan.
	rwRun(t, app, "split unknown page", http.MethodPost, "/api/review/"+id+"/split", `{"plan":{"s2.png":[50]}}`, tok, 400)
	rwRun(t, app, "split", http.MethodPost, "/api/review/"+id+"/split", `{"plan":{"s3.png":[120,120,0,999]},"note":"cut"}`, tok, 200, `"state":"uploaded"`)
	rec, _ = app.FindRecordById(pqQueueCol, id)
	data, _ = rwData(rec)
	plan, _ := data["split_plan"].(map[string]any)
	if rec.GetString("state") != "uploaded" || !strings.HasPrefix(rec.GetString("error"), "rework: Split plan") ||
		data["needs_rework"] != true || data["keep"] != "me" || len(plan["s3.png"].([]any)) != 1 {
		t.Fatalf("split rework wrong: state=%s err=%s data=%v", rec.GetString("state"), rec.GetString("error"), data)
	}
	rwRun(t, app, "rework not in review", http.MethodPost, "/api/review/"+id+"/rework", `{"note":"x"}`, tok, 400)

	// Plain rework needs a note.
	rec.Set("state", "awaiting_review")
	_ = app.Save(rec)
	rwRun(t, app, "rework empty", http.MethodPost, "/api/review/"+id+"/rework", `{"note":"  "}`, tok, 400)
	rwRun(t, app, "rework", http.MethodPost, "/api/review/"+id+"/rework", `{"note":"credits first"}`, tok, 200)
	rwRun(t, app, "overview", http.MethodGet, "/api/review/overview", "", tok, 200, `"items":[]`)
}

func TestReviewWorkbenchFlags(t *testing.T) {
	app, id, tok := rwTestApp(t)
	defer app.Cleanup()
	rwHandler = rwMux(t, app)
	base := "/api/review/" + id + "/flag"

	rwRun(t, app, "anon denied", http.MethodPost, base, `{"kind":"junk"}`, "", 401)
	rwRun(t, app, "bad kind", http.MethodPost, base, `{"kind":"publish"}`, tok, 400)
	rwRun(t, app, "escalate needs a note", http.MethodPost, base, `{"kind":"escalate"}`, tok, 400)
	rwRun(t, app, "escalate", http.MethodPost, base, `{"kind":"escalate","note":"is this a mod?"}`, tok, 200,
		`"kind":"escalate"`, `"note":"is this a mod?"`)
	rwRun(t, app, "overview shows flag", http.MethodGet, "/api/review/overview", "", tok, 200, `"flag":{`, `"kind":"escalate"`)
	rwRun(t, app, "ready", http.MethodPost, base, `{"kind":"ready"}`, tok, 200, `"kind":"ready"`)

	rec, _ := app.FindRecordById(pqQueueCol, id)
	data, _ := rwData(rec)
	if data["keep"] != "me" || rec.GetString("state") != "awaiting_review" {
		t.Fatalf("flag must keep data and state: %v %s", data, rec.GetString("state"))
	}
	notes, _ := app.FindRecordsByFilter(modNotesColl, "target = {:t}", "", 0, 0, map[string]any{"t": id})
	if len(notes) != 2 {
		t.Fatalf("want 2 thread notes, got %d", len(notes))
	}

	rwRun(t, app, "clear", http.MethodPost, base, `{"kind":"clear"}`, tok, 200, `"flag":null`)
	rec, _ = app.FindRecordById(pqQueueCol, id)
	data, _ = rwData(rec)
	if _, ok := data["review_flag"]; ok {
		t.Fatalf("clear must drop review_flag: %v", data)
	}
	rec.Set("state", "approved")
	_ = app.Save(rec)
	rwRun(t, app, "only awaiting_review", http.MethodPost, base, `{"kind":"junk"}`, tok, 400)
}
