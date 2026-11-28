package main

import (
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// Same vectors as CYOA Harvester tools/identity/test_keys.py.
func TestIdentityTitleKey(t *testing.T) {
	cases := map[string]string{
		"The Joyride":                        "joyride",
		"Joyride":                            "joyride",
		"TSFamily Dinner CYOA":               "tsfamilydinner",
		"TS Family Dinner":                   "tsfamilydinner",
		"100 Dimensional Sexual Compass":     "100dimensionalsexualcompass",
		"The 100-Dimensional Sexual Compass": "100dimensionalsexualcompass",
		"Spells v1.1":                        "spells",
		"Mindslaver (1.1)":                   "mindslaver",
		"Interactive Naruto V2":              "naruto",
		"Arceus' Bedchambers":                "arceusbedchambers",
		"Celt's Comfy Trailer":               "celtscomfytrailer",
		"Fate – Be The Girl":                 "fatebegirl",
		"Magic & Steel":                      "magicandsteel",
		"마법소녀 CYOA":                          "마법소녀",
		"CYOA":                               "",
	}
	for in, want := range cases {
		if got := identityTitleKey(in); got != want {
			t.Errorf("identityTitleKey(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestIdentityLinkKey(t *testing.T) {
	cases := map[string]string{
		"https://www.Example.neocities.org/game/index.html?x=1": "example.neocities.org/game",
		"http://a.b/c/":    "a.b/c",
		"local-static://x": "",
	}
	for in, want := range cases {
		if got := identityLinkKey(in); got != want {
			t.Errorf("identityLinkKey(%q) = %q, want %q", in, got, want)
		}
	}
}

func idTestApp(t *testing.T) (*tests.TestApp, *core.Collection) {
	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatal(err)
	}
	authors := core.NewBaseCollection("authors")
	authors.Fields.Add(&core.TextField{Name: "name"})
	if err := app.Save(authors); err != nil {
		t.Fatal(err)
	}
	games := core.NewBaseCollection(pqGamesCol)
	games.Fields.Add(
		&core.TextField{Name: "title"}, &core.TextField{Name: "aliases"}, &core.TextField{Name: "img_or_link"},
		&core.TextField{Name: "iframe_url"}, &core.TextField{Name: "original_link"}, &core.BoolField{Name: "hidden"},
		&core.RelationField{Name: "authors", CollectionId: authors.Id, MaxSelect: 99},
	)
	if err := app.Save(games); err != nil {
		t.Fatal(err)
	}
	q := core.NewBaseCollection(pqQueueCol)
	q.Fields.Add(
		&core.TextField{Name: "title"}, &core.TextField{Name: "img_or_link"}, &core.TextField{Name: "state"},
		&core.TextField{Name: "hosted_url"}, &core.TextField{Name: "source_url"}, &core.TextField{Name: "original_url"},
		&core.TextField{Name: "dedup_candidate"}, &core.TextField{Name: "dedup_note", Max: 5000},
		&core.TextField{Name: "error"}, &core.TextField{Name: "locked_by"}, &core.DateField{Name: "locked_until"},
		&core.JSONField{Name: "data"},
		&core.RelationField{Name: "authors", CollectionId: authors.Id, MaxSelect: 99},
	)
	if err := app.Save(q); err != nil {
		t.Fatal(err)
	}
	return app, q
}

func idSave(t *testing.T, app core.App, col string, f map[string]any) *core.Record {
	c, err := app.FindCollectionByNameOrId(col)
	if err != nil {
		t.Fatal(err)
	}
	r := core.NewRecord(c)
	for k, v := range f {
		r.Set(k, v)
	}
	if err := app.Save(r); err != nil {
		t.Fatal(err)
	}
	return r
}

func TestIdentityPublishGuard(t *testing.T) {
	app, _ := idTestApp(t)
	defer app.Cleanup()
	a1 := idSave(t, app, "authors", map[string]any{"name": "Dragon Jak"})
	a2 := idSave(t, app, "authors", map[string]any{"name": "Someone"})
	oversexed := idSave(t, app, pqGamesCol, map[string]any{"title": "Oversexed", "img_or_link": "img"})
	idSave(t, app, pqGamesCol, map[string]any{"title": "Hidden Thing", "img_or_link": "img", "hidden": true})
	idSave(t, app, pqGamesCol, map[string]any{"title": "Old Name", "aliases": "Kisses Under The Mistletoe", "img_or_link": "img"})
	fallout := idSave(t, app, pqGamesCol, map[string]any{"title": "Fallout CYOA", "img_or_link": "link",
		"authors": []string{a1.Id}, "iframe_url": "https://x.cyoa.cafe/fallout/"})

	check := func(name string, f map[string]any, wantHold bool) *core.Record {
		t.Helper()
		q := idSave(t, app, pqQueueCol, f)
		err := identityPublishGuard(app, q)
		_, held := asDupHold(err)
		if held != wantHold {
			t.Fatalf("%s: held=%v want %v (err %v)", name, held, wantHold, err)
		}
		return q
	}
	q := check("static same title", map[string]any{"title": "The Oversexed", "img_or_link": "img"}, true)
	check("static via alias", map[string]any{"title": "Kisses under the mistletoe!", "img_or_link": "img"}, true)
	check("hidden card is archive, not a twin", map[string]any{"title": "Hidden Thing", "img_or_link": "img"}, false)
	check("port across populations", map[string]any{"title": "Oversexed", "img_or_link": "link"}, false)
	check("interactive namesake, other author", map[string]any{"title": "Fallout", "img_or_link": "link",
		"authors": []string{a2.Id}}, false)
	check("interactive same author", map[string]any{"title": "Fallout", "img_or_link": "link",
		"authors": []string{a1.Id}}, true)
	check("interactive same link", map[string]any{"title": "Fallout v2", "img_or_link": "link",
		"hosted_url": "https://x.cyoa.cafe/fallout"}, true)
	check("moderator said not a duplicate", map[string]any{"title": "Fallout", "img_or_link": "link",
		"authors": []string{a1.Id}, "data": map[string]any{"identity": map[string]any{"not_dup_of": []string{fallout.Id}}}}, false)
	check("too short key", map[string]any{"title": "CYOA", "img_or_link": "img"}, false)

	// Parking: publish failure handler turns the hold into state=duplicate, pending review.
	q.Set("state", "publishing")
	handlePublishFailure(app, q, identityPublishGuard(app, q))
	got, _ := app.FindRecordById(pqQueueCol, q.Id)
	if got.GetString("state") != "duplicate" || got.GetString("dedup_candidate") != oversexed.Id {
		t.Fatalf("not parked: state=%s cand=%s", got.GetString("state"), got.GetString("dedup_candidate"))
	}
	ident, _ := recordJSONMap(got, "data")["identity"].(map[string]any)
	if ident["status"] != "pending" || ident["prev_state"] != "approved" || !strings.Contains(got.GetString("dedup_note"), "Oversexed") {
		t.Fatalf("identity not recorded: %v / %s", ident, got.GetString("dedup_note"))
	}
}

func TestIdentityDupesTab(t *testing.T) {
	app, q := idTestApp(t)
	defer app.Cleanup()
	q.Fields.Add(&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.TextField{Name: "publish_mode"}, &core.TextField{Name: "game"}, &core.TextField{Name: "author"})
	if err := app.Save(q); err != nil {
		t.Fatal(err)
	}
	card := idSave(t, app, pqGamesCol, map[string]any{"title": "Oversexed", "img_or_link": "img"})
	held := idSave(t, app, pqQueueCol, map[string]any{"title": "Oversexed", "img_or_link": "img", "state": "approved"})
	other := idSave(t, app, pqQueueCol, map[string]any{"title": "Oversexed", "img_or_link": "img", "state": "approved"})
	for _, r := range []*core.Record{held, other} {
		handlePublishFailure(app, r, identityPublishGuard(app, r))
	}
	su, err := app.FindAuthRecordByEmail(core.CollectionNameSuperusers, "test@example.com")
	if err != nil {
		t.Fatal(err)
	}
	tok, _ := su.NewAuthToken()
	registerIdentityDupes(app)
	rwHandler = rwMux(t, app)

	rwRun(t, app, "list", "GET", "/api/review/dupes", "", tok, 200, held.Id, other.Id, card.Id, `"status":"pending"`)
	rwRun(t, app, "no auth", "GET", "/api/review/dupes", "", "", 401)
	rwRun(t, app, "confirm", "POST", "/api/review/dupes/queue/"+held.Id+"/confirm", "{}", tok, 200, `"confirmed"`)
	rwRun(t, app, "confirm twice", "POST", "/api/review/dupes/queue/"+held.Id+"/confirm", "{}", tok, 400)
	rwRun(t, app, "revert", "POST", "/api/review/dupes/queue/"+other.Id+"/revert", `{"note":"sister game"}`, tok, 200, `"approved"`)

	got, _ := app.FindRecordById(pqQueueCol, other.Id)
	if got.GetString("state") != "approved" {
		t.Fatalf("revert left state %s", got.GetString("state"))
	}
	// The guard now lets it through: the card is in not_dup_of.
	if err := identityPublishGuard(app, got); err != nil {
		t.Fatalf("guard still holds after revert: %v", err)
	}
	rwRun(t, app, "pending list empty", "GET", "/api/review/dupes", "", tok, 200, `"items":[]`)
	rwRun(t, app, "done list", "GET", "/api/review/dupes?status=done", "", tok, 200, held.Id, other.Id)
}

func TestTranslationLaneHiddenFromReview(t *testing.T) {
	app, id, tok := rwTestApp(t)
	defer app.Cleanup()
	c, _ := app.FindCollectionByNameOrId(pqQueueCol)
	lane := core.NewRecord(c)
	lane.Set("slug", "ko__game")
	lane.Set("state", "awaiting_review")
	lane.Set("data", map[string]any{"lane": "translation", "lang": "ko"})
	if err := app.Save(lane); err != nil {
		t.Fatal(err)
	}
	rwHandler = rwMux(t, app)
	req := httptest.NewRequest("GET", "/api/review/overview", nil)
	req.Header.Set("Authorization", tok)
	rec := httptest.NewRecorder()
	rwHandler.ServeHTTP(rec, req)
	body := rec.Body.String()
	if rec.Code != 200 || !strings.Contains(body, id) || strings.Contains(body, lane.Id) {
		t.Fatalf("overview must list %s and hide lane row %s: %d %s", id, lane.Id, rec.Code, body)
	}
}

func TestIdentitySimilar(t *testing.T) {
	app, _ := idTestApp(t)
	defer app.Cleanup()
	games, _ := app.FindCollectionByNameOrId(pqGamesCol)
	games.Fields.Add(&core.TextField{Name: "slug"}, &core.TextField{Name: "image"},
		&core.AutodateField{Name: "created", OnCreate: true})
	if err := app.Save(games); err != nil {
		t.Fatal(err)
	}
	oversexed := idSave(t, app, pqGamesCol, map[string]any{"title": "Oversexed", "img_or_link": "img", "slug": "oversexed"})
	alias := idSave(t, app, pqGamesCol, map[string]any{"title": "Old Name", "aliases": "Kisses Under The Mistletoe", "img_or_link": "img"})
	idSave(t, app, pqGamesCol, map[string]any{"title": "Oversexed Hidden", "img_or_link": "img", "hidden": true})
	idSave(t, app, pqGamesCol, map[string]any{"title": "Completely Different", "img_or_link": "link"})
	su, _ := app.FindAuthRecordByEmail(core.CollectionNameSuperusers, "test@example.com")
	tok, _ := su.NewAuthToken()
	registerIdentitySimilar(app)
	rwHandler = rwMux(t, app)
	rwRun(t, app, "typo", "GET", "/api/games/similar?title=The%20Oversexd&kind=img", "", tok, 200, oversexed.Id, `"same_kind":true`)
	rwRun(t, app, "alias", "GET", "/api/games/similar?title=kisses%20under%20the%20mistletoe", "", tok, 200, alias.Id, `"score":1`)
	rwRun(t, app, "short", "GET", "/api/games/similar?title=ab", "", tok, 200, `"items":[]`)
	rwRun(t, app, "auth", "GET", "/api/games/similar?title=Oversexed", "", "", 401)
	req := httptest.NewRequest("GET", "/api/games/similar?title=Oversexed", nil)
	req.Header.Set("Authorization", tok)
	rec := httptest.NewRecorder()
	rwHandler.ServeHTTP(rec, req)
	if strings.Contains(rec.Body.String(), "Hidden") || strings.Contains(rec.Body.String(), "Different") {
		t.Fatalf("hidden or unrelated card listed: %s", rec.Body.String())
	}
}
