package main

import (
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

func recoveryApp(t *testing.T) *tests.TestApp {
	t.Helper()
	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Cleanup)
	text := func(names ...string) (out []core.Field) {
		for _, n := range names {
			out = append(out, &core.TextField{Name: n})
		}
		return
	}
	for name, fields := range map[string][]core.Field{
		pqGamesCol: text("title", "uploader"),
		draftsCol:  text("status", "user", "game", "error"),
		pqQueueCol: append(text("state", "publish_mode", "game", "locked_by", "error", "image", "cyoa_pages", "cyoa_pages_preview"),
			&core.DateField{Name: "locked_until"}, &core.NumberField{Name: "attempts"}),
	} {
		c := core.NewBaseCollection(name)
		c.Fields.Add(fields...)
		if err := app.Save(c); err != nil {
			t.Fatal(name, err)
		}
	}
	return app
}

func addRec(t *testing.T, app core.App, coll, id string, data map[string]any) {
	t.Helper()
	c, err := app.FindCollectionByNameOrId(coll)
	if err != nil {
		t.Fatal(err)
	}
	r := core.NewRecord(c)
	r.Id = id
	r.Load(data)
	r.Id = id
	if err := app.Save(r); err != nil {
		t.Fatal(err)
	}
}

func TestRecoverStuckQueue(t *testing.T) {
	app := recoveryApp(t)
	past := time.Now().Add(-time.Hour)
	addRec(t, app, pqGamesCol, "gamexxxxxxxxxx1", nil)
	addRec(t, app, pqGamesCol, "queuecreatedone", nil)
	row := func(id, mode, game string, attempts int) {
		addRec(t, app, pqQueueCol, id, map[string]any{"state": "publishing", "publish_mode": mode, "game": game,
			"attempts": attempts, "locked_until": past, "image": "a.png"})
	}
	row("queueupdatexxx1", "update", "gamexxxxxxxxxx1", 0)
	row("queueupdatexxx2", "update", "gamexxxxxxxxxx1", pqMaxAttempts-1)
	row("queuecreatedone", "create", "", 0)
	row("queuecreatelost", "create", "", 0)
	recoverStuck(app)
	for id, want := range map[string][2]string{
		"queueupdatexxx1": {"approved", "a.png"}, // the update must run again, with its files
		"queueupdatexxx2": {"publish_failed", "a.png"},
		"queuecreatedone": {"published", ""},
		"queuecreatelost": {"approved", "a.png"},
	} {
		r, _ := app.FindRecordById(pqQueueCol, id)
		if r.GetString("state") != want[0] || r.GetString("image") != want[1] {
			t.Errorf("%s: state=%s image=%q, want %v", id, r.GetString("state"), r.GetString("image"), want)
		}
	}
}

func TestRecoverInterruptedDrafts(t *testing.T) {
	app := recoveryApp(t)
	draft := func(id, status string) {
		addRec(t, app, draftsCol, id, map[string]any{"status": status, "user": "me"})
	}
	draft("draftlostxxxxx1", "publishing")
	draft("draftdonexxxxx1", "publishing")
	draft("draftalienxxxx1", "publishing")
	draft("drafteditingxx1", "editing")
	addRec(t, app, pqGamesCol, "draftdonexxxxx1", map[string]any{"uploader": "me"})
	addRec(t, app, pqGamesCol, "draftalienxxxx1", map[string]any{"uploader": "someone"})
	recoverInterruptedDrafts(app)
	for id, want := range map[string]string{
		"draftlostxxxxx1": "editing", "draftdonexxxxx1": "published",
		"draftalienxxxx1": "editing", "drafteditingxx1": "editing",
	} {
		r, _ := app.FindRecordById(draftsCol, id)
		if r.GetString("status") != want {
			t.Errorf("%s: %s, want %s", id, r.GetString("status"), want)
		}
	}
}

func TestUserLookups(t *testing.T) {
	app := recoveryApp(t)
	users, _ := app.FindCollectionByNameOrId("users")
	users.Fields.Add(&core.TextField{Name: "hosting_slug"})
	if err := app.Save(users); err != nil {
		t.Fatal(err)
	}
	u := core.NewRecord(users)
	u.Load(map[string]any{"username": "bob-the_1st", "email": "bob@example.com", "password": "12345678", "hosting_slug": "bob"})
	if err := app.Save(u); err != nil {
		t.Fatal(err)
	}
	m := mentionRE.FindStringSubmatch("thanks @Bob-the_1st.")
	if got, err := usersByName(app, mentionCandidates(m[2])...); err != nil || len(got) != 1 {
		t.Fatalf("mention: %d found, err %v", len(got), err)
	}
	if got, err := userByHostingSlug(app, "bob"); err != nil || got.Id != u.Id {
		t.Fatalf("slug: %v", err)
	}
	if got, err := userByHostingSlug(app, "nobody"); err == nil || got != nil {
		t.Fatal("missing slug must be an error with a nil record")
	}
	if got, _ := userByHostingSlug(app, ""); got != nil {
		t.Fatal("empty slug matched a user")
	}
}
