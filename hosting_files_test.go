package main

import (
	"bytes"
	"context"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/router"
)

func TestHostedFilePaths(t *testing.T) {
	for _, p := range []string{"index.html", "Art/Scene 1.AVIF", "project.json", "audio/music.ogg"} {
		if !validHostedFilePath(p) {
			t.Errorf("rejected %q", p)
		}
	}
	for _, p := range []string{"", "/index.html", "../x.js", "art/../../x.js", "art//x.js", "art/./x.js", "bad.exe", "a\\b.png", "bad\x00.png"} {
		if validHostedFilePath(p) {
			t.Errorf("accepted %q", p)
		}
	}
}

func TestHostedVersionAfterRollback(t *testing.T) {
	col := core.NewBaseCollection("hosted_games")
	col.Fields.Add(&core.NumberField{Name: "version"}, &core.JSONField{Name: "versions_meta"})
	game := core.NewRecord(col)
	game.Set("version", 1)
	game.Set("versions_meta", `[{"v":1},{"v":4},{"v":2}]`)
	if got := nextHostingVersion(game); got != 5 {
		t.Fatalf("wanted v5 after rollback, got v%d", got)
	}
}

// Talk to the SDK over HTTP to check copy paths and caching without R2 credentials.
func TestStageHostedFiles(t *testing.T) {
	var copies, puts atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "PUT" {
			t.Errorf("unexpected %s", r.Method)
		}
		switch r.URL.Path {
		case "/bucket/games/a/demo/v3/art/Scene 1.png":
			if got := r.Header.Get("X-Amz-Copy-Source"); got != "bucket/games/a/demo/v1/art/Scene%201.png" {
				t.Errorf("wrong source: %s", got)
			}
			copies.Add(1)
			io.WriteString(w, `<CopyObjectResult><ETag>"abc"</ETag></CopyObjectResult>`)
		case "/bucket/games/a/demo/v3/project.json":
			body, _ := io.ReadAll(r.Body)
			if string(body) != "{}" || !strings.Contains(r.Header.Get("Cache-Control"), "must-revalidate") {
				t.Errorf("unexpected update: %s %s", body, r.Header.Get("Cache-Control"))
			}
			puts.Add(1)
		case "/bucket/games/a/demo/v3/missing.png":
			w.WriteHeader(http.StatusNotFound)
		default:
			t.Errorf("unexpected destination: %s", r.URL.Path)
		}
	}))
	defer server.Close()
	client := s3.New(s3.Options{BaseEndpoint: aws.String(server.URL), Region: "auto", UsePathStyle: true, Credentials: aws.AnonymousCredentials{}})
	stage := func(files []hostedFile) error {
		return stageHostedFiles(context.Background(), client, "bucket", "games/a/demo/v1/", "games/a/demo/v3/", files, map[string][]byte{"project.json": []byte("{}")})
	}
	if err := stage([]hostedFile{{Path: "project.json"}, {Path: "art/Scene 1.png"}}); err != nil {
		t.Fatal(err)
	}
	if puts.Load() != 1 || copies.Load() != 1 {
		t.Fatal("expected one upload and one internal copy")
	}
	if err := stage([]hostedFile{{Path: "missing.png"}}); err == nil {
		t.Fatal("failed copy must prevent publication")
	}
}

type fileTestApp struct {
	core.App
	owner, game *core.Record
}

func (a *fileTestApp) FindRecordById(collection any, id string, filters ...func(*dbx.SelectQuery) error) (*core.Record, error) {
	if collection == "users" {
		return a.owner, nil
	}
	return a.game, nil
}

// These checks must all run before the first request to storage (nil here).
func TestFilePublicationGuards(t *testing.T) {
	users := core.NewAuthCollection("users")
	user := core.NewRecord(users)
	user.Id = "owner"
	user.Set("hosting_slug", "author")
	game := core.NewRecord(core.NewBaseCollection("hosted_games"))
	game.Id = "demo"
	game.Set("version", 2)
	app := &fileTestApp{owner: user, game: game}
	r := router.NewRouter(func(w http.ResponseWriter, req *http.Request) (*core.RequestEvent, router.EventCleanupFunc) {
		e := &core.RequestEvent{App: app, Auth: user}
		e.Request = req
		e.Response = w
		return e, nil
	})
	registerHostingFileRoutes(app, &core.ServeEvent{App: app, Router: r}, nil, "bucket")
	mux, err := r.BuildMux()
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		owner, status, changes string
		want                   int
	}{
		{"someone", "active", `{"version":2}`, 403},
		{"owner", "blocked", `{"version":2}`, 403},
		{"owner", "active", `{"version":1}`, 409},
		{"owner", "active", `{"version":2,"paths":["index.html"]}`, 400},
	} {
		game.Set("owner", tc.owner)
		game.Set("status", tc.status)
		var body bytes.Buffer
		form := multipart.NewWriter(&body)
		form.WriteField("changes", tc.changes)
		form.Close()
		req := httptest.NewRequest("POST", "/api/hosting/files/demo", &body)
		req.Header.Set("Content-Type", form.FormDataContentType())
		out := httptest.NewRecorder()
		mux.ServeHTTP(out, req)
		if out.Code != tc.want {
			t.Errorf("%+v: got %d %s", tc, out.Code, out.Body.String())
		}
	}
}
