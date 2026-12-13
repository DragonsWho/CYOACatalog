package main

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

func TestMarkupAgentCommands(t *testing.T) {
	env := newMkEnv(t)
	mod := env.user("Moder", true)
	st, err := env.s.state(mkGameKey, env.s.accepted(mkGameKey), 0)
	if err != nil {
		t.Fatal(err)
	}
	n := numberState(st)
	txt := n.text(nil, -1)
	for _, want := range []string{"== page p0 1000×2000 ==", "g1 Weapons (pick one) · max 1", "#1 Sword p0 [100 300 400 500] – 2 CP · g1 · rules 1", "#3 Bow"} {
		if !strings.Contains(txt, want) {
			t.Fatalf("state text lacks %q:\n%s", want, txt)
		}
	}

	// a bad line stops the whole text
	if _, _, bad := agentCommands(st, "#1 price 3 CP\n#9 name X", ""); !bad {
		t.Fatal("#9 must be refused")
	}
	if lines, _, bad := agentCommands(st, "#1 top 20", ""); !bad || !strings.Contains(lines[0].Error, "=20") {
		t.Fatalf("a bare edge number asks for a sign: %+v", lines)
	}

	st, _ = env.s.state(mkGameKey, env.s.accepted(mkGameKey), 0)
	text := strings.Join([]string{
		"// a comment",
		"#1 price 3; top -20 -- price under the title",
		`"bow" name Longbow; takes 0`,
		"#2 top up 50",
		"#2 bottom +5; left =490",
		"#3 ups Better: 2 CP; Best: +1 Luck",
		"add p0 100 1000 300 1200 Axe | 2 CP, 1 Drawback",
		"#2 price free",
	}, "\n")
	lines, ops, bad := agentCommands(st, text, "agent pass")
	if bad {
		t.Fatalf("%+v", lines)
	}
	if len(lines) != 7 {
		t.Fatalf("lines: %d", len(lines))
	}
	if lines[0].Before == lines[0].After || !strings.Contains(lines[0].After, "[100 280 400 500] – 3 CP") {
		t.Fatalf("price keeps the unit, top moves up: %+v", lines[0])
	}
	if lines[0].Ops[0]["why"] != "price under the title" || lines[1].Ops[0]["why"] != "agent pass" {
		t.Fatalf("reasons: %v / %v", lines[0].Ops[0]["why"], lines[1].Ops[0]["why"])
	}
	if len(lines[3].Ops) != 1 || !strings.Contains(lines[3].After, "[490 250 800 505]") {
		t.Fatalf("two frame edits on a line = one box op, built on the line before: %+v", lines[3])
	}
	if !strings.Contains(lines[5].After, "#4 Axe p0 [100 1000 300 1200] – 2 CP, 1 Drawback") {
		t.Fatalf("add: %+v", lines[5])
	}

	res, _, err := env.s.create(mkGameKey, mod, mkOps(t, ops...))
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range res {
		if r.State != "accepted" {
			t.Fatalf("a moderator's lines go out at once: %+v", res)
		}
	}
	st, _ = env.s.state(mkGameKey, env.s.accepted(mkGameKey), 0)
	n = numberState(st)
	got := n.text(nil, -1)
	for _, want := range []string{
		"#1 Sword p0 [100 280 400 500] – 3 CP",
		"#2 Shield p0 [490 250 800 505] – free",
		"#3 Longbow p0 [100 700 400 900] – free · takes any · g1 · ups Better: 2 CP; Best: +1 Luck",
		"#4 Axe p0 [100 1000 300 1200] – 2 CP, 1 Drawback",
	} {
		if !strings.Contains(got, want) {
			t.Fatalf("after: lacks %q:\n%s", want, got)
		}
	}
	// one action per line in the feed
	rows, _ := env.s.feed(mkGameKey, mkFeedQ{}, mkActor{})
	if len(rows) != 7 {
		t.Fatalf("feed actions: %d", len(rows))
	}
}

func TestMarkupAgentRoutes(t *testing.T) {
	factory := func(t testing.TB) *tests.TestApp {
		env := newMkEnv(t.(*testing.T))
		env.app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			registerStaticMarkupRoutes(env.app, se, env.store)
			return se.Next()
		})
		return env.app
	}
	tokenOf := func(app *tests.TestApp, name string, mod bool) string {
		users, _ := app.FindCollectionByNameOrId("users")
		r := core.NewRecord(users)
		r.Set("username", name)
		r.Set("email", strings.ToLower(name)+"@example.com")
		r.SetPassword("password123456")
		r.Set("isModerator", mod)
		if err := app.Save(r); err != nil {
			t.Fatal(err)
		}
		tok, err := r.NewAuthToken()
		if err != nil {
			t.Fatal(err)
		}
		return tok
	}
	withUser := func(name string, mod bool, sc *tests.ApiScenario) {
		sc.TestAppFactory = func(tb testing.TB) *tests.TestApp {
			app := factory(tb)
			sc.Headers = map[string]string{"Authorization": tokenOf(app, name, mod)}
			return app
		}
		sc.Test(t)
	}
	withUser("Player", false, &tests.ApiScenario{
		Name: "state needs the markup permission", Method: "GET", URL: "/api/custom/markup/agent/state?game=gm1",
		ExpectedStatus: 403, ExpectedContent: []string{"markup"},
	})
	withUser("Moder", true, &tests.ApiScenario{
		Name: "state", Method: "GET", URL: "/api/custom/markup/agent/state?game=gm1",
		ExpectedStatus: 200, ExpectedContent: []string{`"no":1`, `"price":"2 CP"`, `#3 Bow p0`, `"no":"g1"`},
	})
	withUser("Moder", true, &tests.ApiScenario{
		Name: "state of one page", Method: "GET", URL: "/api/custom/markup/agent/state?game=gm1&page=p0",
		ExpectedStatus: 200, ExpectedContent: []string{`== page p0`, `"units":[{"u":"CP","n":2`},
	})
	withUser("Moder", true, &tests.ApiScenario{
		Name: "a page the game lacks", Method: "GET", URL: "/api/custom/markup/agent/state?game=gm1&page=p9",
		ExpectedStatus: 400, ExpectedContent: []string{`the game has pages p0`},
	})
	withUser("Moder", true, &tests.ApiScenario{
		Name: "dry run saves nothing", Method: "POST", URL: "/api/custom/markup/agent/cmd",
		Body:           strings.NewReader(`{"game":"gm1","text":"#1 price 3","dry":true}`),
		ExpectedStatus: 200, ExpectedContent: []string{`"dry":true`, `"after":"#1 Sword p0 [100 300 400 500] – 3 CP`},
		AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
			if n, _ := app.CountRecords(mkEdits); n != 0 {
				t.Fatalf("dry run wrote %d rows", n)
			}
		},
	})
	withUser("Moder", true, &tests.ApiScenario{
		Name: "a bad line stops the text", Method: "POST", URL: "/api/custom/markup/agent/cmd",
		Body:           strings.NewReader(`{"game":"gm1","text":"#1 price 3\n#7 name X"}`),
		ExpectedStatus: 400, ExpectedContent: []string{`no card #7`, `nothing was sent`},
	})
	withUser("Moder", true, &tests.ApiScenario{
		Name: "send", Method: "POST", URL: "/api/custom/markup/agent/cmd",
		Body:           strings.NewReader(`{"game":"gm1","text":"#1 price 3; top -20","hold":true}`),
		ExpectedStatus: 200, ExpectedContent: []string{`"state":"proposed"`},
	})
}

func TestMarkupAgentListsAndUnits(t *testing.T) {
	env := newMkEnv(t)
	st, _ := env.s.state(mkGameKey, env.s.accepted(mkGameKey), 0)
	if !strings.Contains(numberState(st).text(nil, -1), "units: CP ×2 (#1 #2)") {
		t.Fatalf("units line:\n%s", numberState(st).text(nil, -1))
	}
	lines, ops, bad := agentCommands(st, "#1-2,#3 takes 0\nunit cp => Points\np0 unit nope => X", "")
	if !bad || !strings.Contains(lines[2].Error, `no card has a price in "nope"`) {
		t.Fatalf("an empty swap is refused: %+v", lines)
	}
	st, _ = env.s.state(mkGameKey, env.s.accepted(mkGameKey), 0)
	lines, ops, bad = agentCommands(st, "#1-2,#3 takes 0\nunit cp => Points", "")
	if bad || len(lines[0].Ops) != 3 || len(lines[1].Ops) != 2 || lines[1].Card != "2 cards: #1 #2" {
		t.Fatalf("%+v", lines)
	}
	if _, _, err := env.s.create(mkGameKey, env.user("Moder", true), mkOps(t, ops...)); err != nil {
		t.Fatal(err)
	}
	st, _ = env.s.state(mkGameKey, env.s.accepted(mkGameKey), 0)
	txt := numberState(st).text(nil, -1)
	if !strings.Contains(txt, "units: Points ×2") || !strings.Contains(txt, "#1 Sword p0 [100 300 400 500] – 2 Points · takes any") {
		t.Fatalf("after:\n%s", txt)
	}
}

func TestMarkupAgentSignFlipAndRareUnits(t *testing.T) {
	env := newMkEnv(t)
	st, _ := env.s.state(mkGameKey, env.s.accepted(mkGameKey), 0)
	lines, ops, bad := agentCommands(st, "#1 price +2 CP\n#2 price 5 CP\n#3 price 1 cp", "")
	if bad {
		t.Fatalf("%+v", lines)
	}
	if !strings.Contains(lines[0].Warn, "the sign flipped: was 2 CP (a spend), now +2 CP (a gain)") || lines[1].Warn != "" || lines[2].Warn != "" {
		t.Fatalf("a warning only where the sign flips: %q / %q / %q", lines[0].Warn, lines[1].Warn, lines[2].Warn)
	}
	if _, _, err := env.s.create(mkGameKey, env.user("Moder", true), mkOps(t, ops...)); err != nil {
		t.Fatal(err)
	}
	st, _ = env.s.state(mkGameKey, env.s.accepted(mkGameKey), 0)
	txt := numberState(st).text(nil, -1)
	if !strings.Contains(txt, "units: CP ×2 (#1 #2)\nrare units: 1") || !strings.Contains(txt, "  cp ×1: #3  – same as CP?") {
		t.Fatalf("rare units:\n%s", txt)
	}
}

func TestMarkupSpamRollbackBlocks(t *testing.T) {
	env := newMkEnv(t)
	mod := env.user("Moder", true)
	g := guest(7)
	res := env.send(g, mkOp("name", "0:sword", "n", "BUY CHEAP"), mkOp("name", "0:bow", "n", "visit spam", "batch", "x2"))
	n, err := env.s.rollback(mkGameKey, mod, "", res[0].SID, "Spam", false)
	if err != nil || n != 2 {
		t.Fatalf("rollback: %d %v", n, err)
	}
	if _, err := env.s.blockAuthor(mod, "", res[0].SID, "Spam", 7); err != nil {
		t.Fatal(err)
	}
	if !env.s.blocked(g) {
		t.Fatal("the guest is blocked")
	}
	if _, _, err := env.s.create(mkGameKey, mkActor{Guest: "other-key", IP: g.IP}, mkOps(t, mkOp("name", "0:sword", "n", "again"))); errCode(err) != 403 {
		t.Fatalf("a new key from the same address is blocked too: %v", err)
	}
	env.now = env.now.Add(8 * 24 * time.Hour)
	if env.s.blocked(g) {
		t.Fatal("the block ends")
	}
}
