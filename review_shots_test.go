package main

import (
	"bytes"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
)

func TestReviewShots(t *testing.T) {
	t.Setenv("WORKER_TOKEN", "wt")
	app, id, tok := rwTestApp(t)
	defer app.Cleanup()
	q, _ := app.FindCollectionByNameOrId(pqQueueCol)
	q.Fields.Add(&core.TextField{Name: "hosted_url"})
	if err := app.Save(q); err != nil {
		t.Fatal(err)
	}
	rec, _ := app.FindRecordById(pqQueueCol, id)
	rec.Set("hosted_url", "https://a.cyoa.cafe/b/")
	rec.Set("img_or_link", "link")
	if err := app.Save(rec); err != nil {
		t.Fatal(err)
	}
	router, err := apis.NewRouter(app)
	if err != nil {
		t.Fatal(err)
	}
	if err := app.OnServe().Trigger(&core.ServeEvent{App: app, Router: router}, func(e *core.ServeEvent) error {
		mux, err := e.Router.BuildMux()
		if err != nil {
			return err
		}
		do := func(method, path, auth, ctype string, body []byte) (int, string) {
			req := httptest.NewRequest(method, path, bytes.NewReader(body))
			req.Header.Set("Content-Type", ctype)
			req.Header.Set("Authorization", auth)
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, req)
			return w.Code, w.Body.String()
		}
		command := func(frame, cmds string) (int, string) {
			raw, _ := json.Marshal(map[string]string{"frame": frame, "commands": cmds})
			return do(http.MethodPost, "/api/triage/shot/"+id, tok, "application/json", raw)
		}
		job := func() (int, shotJob) {
			code, s := do(http.MethodGet, "/api/triage-worker/job", "Bearer wt", "", nil)
			j := shotJob{}
			_ = json.Unmarshal([]byte(s), &j)
			return code, j
		}

		if c, _ := do(http.MethodGet, "/api/triage-worker/job", "Bearer no", "", nil); c != 401 {
			t.Fatalf("bad token: %d", c)
		}
		if c, _ := command("", ""); c != 503 {
			t.Fatalf("no worker: %d", c)
		}
		if _, s := do(http.MethodGet, "/api/triage-worker/missing", "Bearer wt", "", nil); !strings.Contains(s, id) {
			t.Fatalf("missing: %s", s)
		}
		if c, s := command("", ""); c != 200 {
			t.Fatalf("shot: %d %s", c, s)
		}
		if c, j := job(); c != 200 || j.ID != id || j.URL != "https://a.cyoa.cafe/b/" {
			t.Fatalf("job: %d %+v", c, j)
		}
		body := &bytes.Buffer{}
		w := multipart.NewWriter(body)
		_ = w.WriteField("frame", "f1")
		_ = w.WriteField("sig", "s1")
		for _, n := range []string{"clean", "marked"} {
			fw, _ := w.CreateFormFile(n, n+".webp")
			_, _ = fw.Write([]byte("img-" + n))
		}
		w.Close()
		if c, s := do(http.MethodPost, "/api/triage-worker/job/"+id, "Bearer wt", w.FormDataContentType(), body.Bytes()); c != 200 {
			t.Fatalf("result: %d %s", c, s)
		}
		if _, s := do(http.MethodGet, "/api/triage/shot/"+id, tok, "", nil); !strings.Contains(s, `"ready"`) || !strings.Contains(s, `"f1"`) {
			t.Fatalf("status: %s", s)
		}
		if _, s := do(http.MethodGet, "/api/triage/shot/"+id+"/clean", tok, "", nil); s != "img-clean" {
			t.Fatalf("image: %q", s)
		}
		if c, _ := command("old", "1"); c != 409 {
			t.Fatalf("stale frame: %d", c)
		}
		if c, _ := command("f1", "rm -rf"); c != 400 {
			t.Fatalf("bad command: %d", c)
		}
		if c, s := command("f1", "3, 4 c5 down"); c != 200 {
			t.Fatalf("command: %d %s", c, s)
		}
		if _, j := job(); strings.Join(j.Commands, "|") != "3|4|c5|down" || j.Sig != "s1" {
			t.Fatalf("job: %+v", j)
		}
		shotDrop(app, id)
		if _, j := job(); !j.Close {
			t.Fatalf("close: %+v", j)
		}
		if m := shotReadMeta(app, id); m.Frame != "" {
			t.Fatalf("frames kept: %+v", m)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
}
