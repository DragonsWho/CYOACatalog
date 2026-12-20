package main

import (
	"testing"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/types"
)

// A moved game_updated_at rings the bell of the waiting players and of the opted-in likers – not the uploader,
// not a plain liker, not someone who muted game updates; an old date (backfill) and an unchanged one ring nobody.
func TestGameUpdateWatch(t *testing.T) {
	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatal(err)
	}
	defer app.Cleanup()
	gameUpdateAsync = func(f func()) { f() }
	defer func() { gameUpdateAsync = func(f func()) { go f() } }()

	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatal(err)
	}
	users.Fields.Add(&core.BoolField{Name: "is_reserved"}, &core.JSONField{Name: "notify_off"}, &core.BoolField{Name: "notify_liked_updates"})
	if err := app.Save(users); err != nil {
		t.Fatal(err)
	}
	mk := func(name string, set map[string]any) string {
		u := core.NewRecord(users)
		u.SetEmail(name + "@example.com")
		u.SetPassword("1234567890")
		u.Load(set)
		if err := app.Save(u); err != nil {
			t.Fatal(err)
		}
		return u.Id
	}
	waiter := mk("waiter", nil)
	muted := mk("muted", map[string]any{"notify_off": []string{"game_updated"}})
	optin := mk("optin", map[string]any{"notify_liked_updates": true})
	liker := mk("liker", nil)
	owner := mk("owner", map[string]any{"notify_liked_updates": true})

	games := core.NewBaseCollection("games")
	games.Fields.Add(&core.TextField{Name: "title"}, &core.TextField{Name: "slug"}, &core.TextField{Name: "uploader"},
		&core.RelationField{Name: "upvotes", CollectionId: users.Id, MaxSelect: 99}, &core.DateField{Name: "game_updated_at"})
	lib := core.NewBaseCollection("library")
	lib.Fields.Add(&core.TextField{Name: "user"}, &core.TextField{Name: "game"}, &core.DateField{Name: "wait_at"})
	notes := core.NewBaseCollection("notifications")
	notes.Fields.Add(&core.TextField{Name: "recipient"}, &core.SelectField{Name: "type", Values: []string{"reply", gameUpdatedType}, MaxSelect: 1},
		&core.TextField{Name: "actor"}, &core.TextField{Name: "game"}, &core.BoolField{Name: "read"},
		&core.AutodateField{Name: "created", OnCreate: true})
	for _, c := range []*core.Collection{games, lib, notes} {
		if err := app.Save(c); err != nil {
			t.Fatal(err)
		}
	}
	g := core.NewRecord(games)
	g.Load(map[string]any{"title": "Test Game", "uploader": owner, "upvotes": []string{optin, liker, owner}})
	if err := app.Save(g); err != nil {
		t.Fatal(err)
	}
	for _, u := range []string{waiter, muted, owner} {
		r := core.NewRecord(lib)
		r.Load(map[string]any{"user": u, "game": g.Id, "wait_at": types.NowDateTime()})
		if err := app.Save(r); err != nil {
			t.Fatal(err)
		}
	}
	// a shelf row without the bell
	r := core.NewRecord(lib)
	r.Load(map[string]any{"user": liker, "game": g.Id})
	if err := app.Save(r); err != nil {
		t.Fatal(err)
	}

	registerGameUpdateWatch(app)
	bells := func() map[string]int {
		out := map[string]int{}
		rows, _ := app.FindRecordsByFilter("notifications", "type = {:t}", "", 0, 0, dbx.Params{"t": gameUpdatedType})
		for _, n := range rows {
			out[n.GetString("recipient")]++
		}
		return out
	}
	update := func(at time.Time) {
		g, _ = app.FindRecordById("games", g.Id)
		g.Set("game_updated_at", at)
		if err := app.Save(g); err != nil {
			t.Fatal(err)
		}
	}

	update(time.Now().Add(-5 * 24 * time.Hour))
	if n := len(bells()); n != 0 {
		t.Fatalf("a backfilled date rang %d", n)
	}
	update(time.Now())
	got := bells()
	if len(got) != 2 || got[waiter] != 1 || got[optin] != 1 {
		t.Fatalf("recipients: %v (want waiter %s, optin %s)", got, waiter, optin)
	}
	// a title edit (date unchanged) rings nobody; a second update while unread folds into the same row
	g, _ = app.FindRecordById("games", g.Id)
	g.Set("title", "Test Game 2")
	if err := app.Save(g); err != nil {
		t.Fatal(err)
	}
	update(time.Now().Add(time.Second))
	if got := bells(); len(got) != 2 || got[waiter] != 1 || got[optin] != 1 {
		t.Fatalf("after a second update: %v", got)
	}
}
