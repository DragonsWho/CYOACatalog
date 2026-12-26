package main

import (
	"bytes"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
)

func TestReviewTriage(t *testing.T) {
	app, id, tok := rwTestApp(t)
	defer app.Cleanup()
	q, err := app.FindCollectionByNameOrId(pqQueueCol)
	if err != nil {
		t.Fatal(err)
	}
	q.Fields.Add(&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true})
	if err := app.Save(q); err != nil {
		t.Fatal(err)
	}
	rec, _ := app.FindRecordById(pqQueueCol, id)
	rec.Set("image", nil)
	if err := app.Save(rec); err != nil {
		t.Fatal(err)
	}

	router, err := apis.NewRouter(app)
	if err != nil {
		t.Fatal(err)
	}
	se := &core.ServeEvent{App: app, Router: router}
	var out *httptest.ResponseRecorder
	if err := app.OnServe().Trigger(se, func(e *core.ServeEvent) error {
		mux, err := e.Router.BuildMux()
		if err != nil {
			return err
		}
		do := func(method, path string, fields map[string]string, cover string) string {
			body := &bytes.Buffer{}
			w := multipart.NewWriter(body)
			for k, v := range fields {
				_ = w.WriteField(k, v)
			}
			if cover != "" {
				fw, _ := w.CreateFormFile("image", "cover.webp")
				_, _ = fw.Write([]byte(cover))
			}
			w.Close()
			req := httptest.NewRequest(method, path, body)
			req.Header.Set("Content-Type", w.FormDataContentType())
			req.Header.Set("Authorization", tok)
			out = httptest.NewRecorder()
			mux.ServeHTTP(out, req)
			return out.Body.String()
		}
		updated := func() string {
			r, _ := app.FindRecordById(pqQueueCol, id)
			return r.GetString("updated")
		}
		verdict := func(kind, seen, cover string, extra ...string) int {
			f := map[string]string{"kind": kind, "updated": seen}
			for i := 0; i+1 < len(extra); i += 2 {
				f[extra[i]] = extra[i+1]
			}
			do(http.MethodPost, "/api/triage/item/"+id, f, cover)
			return out.Code
		}

		if s := do(http.MethodGet, "/api/triage/queue", nil, ""); !strings.Contains(s, id) || !strings.Contains(s, `"total":1`) {
			t.Fatalf("queue: %s", s)
		}
		if c := verdict("junk", updated(), ""); c != 400 {
			t.Fatalf("junk without reason: %d", c)
		}
		if c := verdict("escalate", updated(), ""); c != 400 {
			t.Fatalf("doubt without note: %d", c)
		}
		if c := verdict("ready", "stale", "A"); c != 409 {
			t.Fatalf("stale: %d", c)
		}
		if c := verdict("ready", updated(), "first"); c != 200 {
			t.Fatalf("ready: %d %s", c, out.Body)
		}
		if c := verdict("junk", updated(), "second", "reason", "broken"); c != 200 {
			t.Fatalf("own verdict again: %d %s", c, out.Body)
		}

		r, _ := app.FindRecordById(pqQueueCol, id)
		data, _ := rwData(r)
		edit, _ := data["cover_edit"].(map[string]any)
		key, _ := edit["previous"].(string)
		if data["keep"] != "me" || key == "" {
			t.Fatalf("data: %v", data)
		}
		fsys, _ := app.NewFilesystem()
		defer fsys.Close()
		f, err := fsys.GetReader(key)
		if err != nil {
			t.Fatalf("old cover gone: %v", err)
		}
		defer f.Close()
		if b, _ := io.ReadAll(f); string(b) != "first" {
			t.Fatalf("old cover: %q", b)
		}

		data["review_flag"] = map[string]any{"kind": "ready", "by": "someone-else"}
		r.Set("data", data)
		if err := app.Save(r); err != nil {
			t.Fatal(err)
		}
		if c := verdict("ready", updated(), ""); c != 409 {
			t.Fatalf("foreign verdict: %d", c)
		}
		if s := do(http.MethodGet, "/api/triage/flagged", nil, ""); !strings.Contains(s, `"approvable":false`) {
			t.Fatalf("flagged: %s", s)
		}
		r.Set("state", "approved")
		if err := app.Save(r); err != nil {
			t.Fatal(err)
		}
		if c := verdict("ready", updated(), ""); c != 409 {
			t.Fatalf("decided: %d", c)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
}
