package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

func psTestApp(t *testing.T) (*tests.TestApp, string, string) {
	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatal(err)
	}
	games := core.NewBaseCollection("games")
	games.Fields.Add(&core.TextField{Name: "title"})
	hosted := core.NewBaseCollection("hosted_games")
	hosted.Fields.Add(&core.TextField{Name: "slug"})
	for _, col := range []*core.Collection{games, hosted} {
		if err := app.Save(col); err != nil {
			t.Fatal(err)
		}
	}
	ps := core.NewBaseCollection(playSessionsCol)
	ps.Fields.Add(
		&core.TextField{Name: "sid", Required: true, Max: 24},
		&core.TextField{Name: "play", Required: true, Max: 170},
		&core.RelationField{Name: "game", CollectionId: games.Id, MaxSelect: 1},
		&core.TextField{Name: "engine"}, &core.NumberField{Name: "active_sec"},
		&core.JSONField{Name: "sections", MaxSize: 65536}, &core.JSONField{Name: "cards", MaxSize: 65536},
		&core.JSONField{Name: "build", MaxSize: 65536}, &core.BoolField{Name: "cheated"},
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
	)
	if err := app.Save(ps); err != nil {
		t.Fatal(err)
	}
	g := core.NewRecord(games)
	g.Set("title", "Soul Fighter")
	h := core.NewRecord(hosted)
	h.Set("slug", "soul-fighter")
	for _, r := range []*core.Record{g, h} {
		if err := app.Save(r); err != nil {
			t.Fatal(err)
		}
	}
	su, err := app.FindAuthRecordByEmail(core.CollectionNameSuperusers, "test@example.com")
	if err != nil {
		t.Fatal(err)
	}
	tok, _ := su.NewAuthToken()
	registerPlayStats(app)
	return app, g.Id, tok
}

func TestPlayStatsUpsertAndReport(t *testing.T) {
	app, gid, tok := psTestApp(t)
	defer app.Cleanup()
	mux := rwMux(t, app)
	do := func(method, url, body, auth string) (int, string) {
		req := httptest.NewRequest(method, url, strings.NewReader(body))
		req.Header.Set("Content-Type", "text/plain;charset=UTF-8")
		if auth != "" {
			req.Header.Set("Authorization", auth)
		}
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec.Code, rec.Body.String()
	}
	sid := "0123456789abcdef01234567"
	body := func(sid string, active int, url, game string, cheated bool) string {
		return `{"v":1,"sid":"` + sid + `","url":"` + url + `","game":"` + game + `","engine":"dw5","active":` +
			strconv.Itoa(active) + `,"sections":{"oath":{"t":"Oath","s":` + strconv.Itoa(active) + `,"i":2}},` +
			`"cards":{"human":{"t":"Human","on":1,"off":0,"x":2}},` +
			`"build":{"cards":["human","angel"],"titles":{"angel":"Guardian Angel"},"points":{"od":150},"labels":{"od":"Valor"}},` +
			`"cheated":` + strconv.FormatBool(cheated) + `}`
	}
	url := "https://dragons-whore.cyoa.cafe/soul-fighter/index.html"

	for _, step := range []struct {
		name string
		body string
		want int
	}{
		{"create, no card", body(sid, 40, url, "", false), 204},
		{"update with card", body(sid, 70, url, gid, false), 204},
		{"late beacon", body(sid, 50, url, gid, false), 204},
		{"not hosted", body("1123456789abcdef01234567", 80, "https://dragons-whore.cyoa.cafe/nope/", "", false), 400},
		{"foreign domain", body("2123456789abcdef01234567", 80, "https://evil.example/soul-fighter/", "", false), 400},
		{"bad sid", body("XYZ", 80, url, "", false), 400},
		{"cheated session", body("3123456789abcdef01234567", 90, url, "", true), 204},
	} {
		if c, _ := do(http.MethodPost, "/api/custom/play-stats", step.body, ""); c != step.want {
			t.Fatalf("%s: %d, want %d", step.name, c, step.want)
		}
	}
	rec, err := app.FindFirstRecordByFilter(playSessionsCol, "sid = {:s}", map[string]any{"s": sid})
	if err != nil || rec.GetInt("active_sec") != 70 || rec.GetString("play") != "dragons-whore/soul-fighter" || rec.GetString("game") != gid {
		t.Fatalf("upsert: %v %v", err, rec)
	}

	if c, _ := do(http.MethodGet, "/api/custom/mod/play-stats", "", ""); c != 403 {
		t.Fatalf("anon list: %d", c)
	}
	c, out := do(http.MethodGet, "/api/custom/mod/play-stats/report?play=dragons-whore/soul-fighter", "", tok)
	if c != 200 {
		t.Fatalf("report: %d %s", c, out)
	}
	var rep struct {
		Total, Used int
		Cards       []struct {
			T     string
			X     int
			Final int
		}
		Points []struct{ Label string }
	}
	if err := json.Unmarshal([]byte(out), &rep); err != nil {
		t.Fatal(err)
	}
	if rep.Total != 2 || rep.Used != 1 || len(rep.Points) != 1 || rep.Points[0].Label != "Valor" {
		t.Fatalf("report shape: %s", out)
	}
	titles := map[string]bool{}
	for _, c := range rep.Cards {
		titles[c.T] = true
	}
	if !titles["Guardian Angel"] || !titles["Human"] {
		t.Fatalf("card titles: %s", out)
	}
}
