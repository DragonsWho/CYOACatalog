package main

import (
	"encoding/json"
	"fmt"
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
	for _, want := range []string{"== page p0 1000×2000 ==", "g1 Weapons (pick one) · max 1", "#1 Sword p0 [100 300 400 500] – 2 CP · g1 · rules: a0 note \"sharp\"", "#3 Bow"} {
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
	if bad || lines[2].Error != "" || !strings.Contains(lines[2].Warn, `no card has a price in "nope"`) || len(ops) != 5 {
		t.Fatalf("an empty swap is skipped with a note, the rest goes: %+v", lines)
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

func TestMarkupAgentGroupsAndRules(t *testing.T) {
	env := newMkEnv(t)
	mod := env.user("Moder", true)
	st, _ := env.s.state(mkGameKey, env.s.accepted(mkGameKey), 0)
	text := strings.Join([]string{
		"group new p0 Ranged | max 1, min 1",
		"#3 group g2",
		"g2 cards #2; free 1",
		"#1 requires #2,#3",
		"#2 excludes g2",
		"#3 requires 2 of #1-#2",
		"#1 unrule a0",
		"g1 name Melee; max 2",
	}, "\n")
	lines, ops, bad := agentCommands(st, text, "")
	if bad {
		t.Fatalf("%+v", lines)
	}
	if lines[0].After != "g2 Ranged · max 1 · min 1\ncards: none" || len(lines[0].Ops) != 1 {
		t.Fatalf("new group: %+v", lines[0])
	}
	if len(lines[1].Ops) != 2 || !strings.Contains(lines[1].After, "· g2") || strings.Contains(lines[1].After, "g1") {
		t.Fatalf("group g2 = out of g1, into g2: %+v", lines[1])
	}
	if !strings.Contains(lines[2].After, "first 1 free") {
		t.Fatalf("group edit: %+v", lines[2])
	}
	if !strings.Contains(lines[3].After, `requires #2|#3 "Requires one of: Shield, Bow"`) {
		t.Fatalf("requires: %+v", lines[3])
	}
	if !strings.Contains(lines[5].After, `requires 2 of #1|#2`) {
		t.Fatalf("requires N of: %+v", lines[5])
	}
	if strings.Contains(lines[6].After, "a0 note") {
		t.Fatalf("unrule: %+v", lines[6])
	}
	if _, _, bad := agentCommands(st, "#1 unrule zz", ""); !bad {
		t.Fatal("an unknown rule id is refused")
	}
	if _, _, err := env.s.create(mkGameKey, mod, mkOps(t, ops...)); err != nil {
		t.Fatalf("the server takes them as the editor's ops: %v", err)
	}
	st, _ = env.s.state(mkGameKey, env.s.accepted(mkGameKey), 0)
	got := numberState(st).text(nil, -1)
	for _, want := range []string{"g1 Melee · max 2", "g2 Ranged · max 1 · min 1 · first 1 free", "#2 Shield", "#3 Bow p0 [100 700 400 900] – free · g2 · rules:"} {
		if !strings.Contains(got, want) {
			t.Fatalf("after: lacks %q:\n%s", want, got)
		}
	}
}

func TestMarkupResolveGame(t *testing.T) {
	env := newMkEnv(t)
	games := core.NewBaseCollection("games")
	games.Fields.Add(&core.TextField{Name: "title"}, &core.TextField{Name: "slug"}, &core.NumberField{Name: "upvotes_count"})
	if err := env.app.Save(games); err != nil {
		t.Fatal(err)
	}
	// the bundle key is the game's id
	r := core.NewRecord(games)
	r.Id = "gm1aaaaaaaaaaaa"
	r.Set("title", "Weapons Game")
	r.Set("slug", "weapons-game")
	r.Set("upvotes_count", 7)
	if err := env.app.Save(r); err != nil {
		t.Fatal(err)
	}
	env.store.data["gm1aaaaaaaaaaaa/manifest.json"] = env.store.data["gm1/manifest.json"]
	for _, in := range []string{"gm1aaaaaaaaaaaa", "weapons-game", "https://cyoa.cafe/game/weapons-game", "/moderator/agent/markup?game=weapons-game"} {
		if k, err := env.s.resolveGame(in); err != nil || k != "gm1aaaaaaaaaaaa" {
			t.Fatalf("%s → %q %v", in, k, err)
		}
	}
	if _, err := env.s.resolveGame("no-such-game"); err == nil {
		t.Fatal("unknown slug")
	}
	if c := markupCards(env.app, []string{"gm1aaaaaaaaaaaa", "gm1"})["gm1aaaaaaaaaaaa"]; c.Likes != 7 || c.Slug != "weapons-game" {
		t.Fatalf("cards: %+v", c)
	}
}

func TestMarkupAgentNeedsBudgetGroupFeed(t *testing.T) {
	env := newMkEnv(t)
	mod := env.user("Moder", true)
	st, _ := env.s.state(mkGameKey, env.s.accepted(mkGameKey), 0)
	lines, ops, bad := agentCommands(st, "#2 needs 1..10 Perfection\n#3 needs 5\n#1 rule none\nbudget 100 Points", "")
	if bad {
		t.Fatalf("%+v", lines)
	}
	if len(lines[0].Ops) != 2 || !strings.Contains(lines[0].After, `requires ≥ 1 Perfection "Requires 1 Perfection"`) || !strings.Contains(lines[0].After, `requires ≤ 10 Perfection "Requires at most 10 Perfection"`) {
		t.Fatalf("a range = two rules: %+v", lines[0])
	}
	if !strings.Contains(lines[1].After, "requires ≥ 5") {
		t.Fatalf("needs without a unit: %+v", lines[1])
	}
	if strings.Contains(lines[2].After, "rules:") || len(lines[2].Ops) != 1 {
		t.Fatalf("rule none: %+v", lines[2])
	}
	if lines[3].After != "budget: 100 Points" {
		t.Fatalf("budget: %+v", lines[3])
	}
	if _, _, err := env.s.create(mkGameKey, mod, mkOps(t, ops...)); err != nil {
		t.Fatalf("the server takes them: %v", err)
	}
	st, _ = env.s.state(mkGameKey, env.s.accepted(mkGameKey), 0)
	if txt := numberState(st).text(nil, -1); !strings.Contains(txt, "budget: 100 Points\n") {
		t.Fatalf("state text:\n%s", txt)
	}
	// the budget reaches the shared patch, one op per currency (a later one replaces it)
	env.send(mod, mkOp("budget", "", "n", 120, "unit", "points"))
	n := 0
	for _, o := range env.patchOps() {
		if o["op"] == "budget" {
			n++
			if o["n"] != float64(120) {
				t.Fatalf("the last budget wins: %v", o)
			}
		}
	}
	if n != 1 {
		t.Fatalf("budget ops in the patch: %d", n)
	}
	if _, _, err := env.s.create(mkGameKey, mod, mkOps(t, mkOp("budget", "0:sword", "n", 5, "unit", "x"))); errCode(err) != 400 {
		t.Fatalf("a budget is game-wide: %v", err)
	}
	// a group edit in the feed shows the group with its cards (#numbers)
	env.send(guest(3), mkOp("group", "0:bow", "g", "0:§weapons pick one", "on", false))
	rows, _ := env.s.feed(mkGameKey, mkFeedQ{State: "proposed"}, mkActor{})
	if len(rows) != 1 || rows[0].WasG == nil {
		t.Fatalf("feed: %+v", rows)
	}
	b, _ := json.Marshal(rows[0].WasG["members"])
	if !strings.Contains(string(b), `"n":"Shield","no":2`) || !strings.Contains(string(b), `"no":3`) {
		t.Fatalf("group cards: %s", b)
	}
}

// the second round of the cloud agent's notes on the command syntax (2026-12-14)
func TestMarkupAgentSyntaxRound2(t *testing.T) {
	env := newMkEnv(t)
	st, _ := env.s.state(mkGameKey, env.s.accepted(mkGameKey), 0)
	one := func(text string) agLine {
		t.Helper()
		lines, _, _ := agentCommands(st, text, "")
		return lines[len(lines)-1]
	}
	ok := func(text string) agLine {
		t.Helper()
		l := one(text)
		if l.Error != "" {
			t.Fatalf("%s: %s", text, l.Error)
		}
		return l
	}
	bad := func(text, want string) {
		t.Helper()
		if l := one(text); !strings.Contains(l.Error, want) {
			t.Fatalf("%s: want an error with %q, got %+v", text, want, l)
		}
	}
	rule := func(l agLine) map[string]any { r, _ := l.Ops[0]["rule"].(map[string]any); return r }

	// 1. "|" for any one (as the card's line writes it), "&" for all, spaces after commas, "1 of" = any one
	if r := rule(ok("#3 requires #1 | #2")); len(r["cards"].([]any)) != 2 || r["need"] != nil {
		t.Fatalf("| : %v", r)
	}
	if r := rule(ok("#3 requires #1&#2")); r["need"] != float64(0) {
		t.Fatalf("& : %v", r)
	}
	if r := rule(ok("#3 requires 1 of #1, #2")); r["need"] != nil || len(r["cards"].([]any)) != 2 {
		t.Fatalf("1 of: %v", r)
	}
	if r := rule(ok("#3 requires 2 of #1-#2")); r["need"] != float64(2) {
		t.Fatalf("2 of: %v", r)
	}
	if r := rule(ok("#3 excludes g1")); r["g"] == nil {
		t.Fatalf("a group: %v", r)
	}
	if r := rule(ok("#3 requires 2 of g1")); r["n"] != float64(2) || r["g"] == nil {
		t.Fatalf("picks from a group: %v", r)
	}
	bad("#3 requires #1 | #2 & #1", "not both")
	bad("#3 requires 3 of #1,#2", "only 2")
	bad("#3 requires #1 | fire", `"fire" is not a card or a group`)

	// 2. errors that say what was not understood
	bad("#1 max 2", "group's setting")
	bad("g1 max 1 min", "separated by “;”")
	bad("#1 price 3; bogus 4", `"bogus" is not a command`)
	if l := ok("g1 max 1 min 0 free 0"); len(l.Ops) != 1 {
		t.Fatalf("settings by pairs: %+v", l)
	}

	// 3. a note / name with ";" – runs on until the next command, or in quotes
	if r := rule(ok("#3 note Pick one; the other is lost")); r["t"] != "Pick one; the other is lost" {
		t.Fatalf("note: %v", r)
	}
	if l := ok(`#3 name "A; B"; price 2`); l.Ops[0]["n"] != "A; B" || l.Ops[1]["op"] != "cost" {
		t.Fatalf("quoted name: %+v", l.Ops)
	}

	// 4. the same card again after ";" is fine, another one is not
	if l := ok("#1 unrule a0; #1 takes any"); len(l.Ops) != 2 || l.Ops[1]["takes"] != float64(0) {
		t.Fatalf("repeated card / takes any: %+v", l.Ops)
	}
	bad("#1 price 2; #2 price 3", "new line")

	// 6. several groups: their cards, with a note
	lines, _, isBad := agentCommands(st, "group new p0 Magic | max 1 min 0\ng2 cards #3\n#2 requires g1,g2", "")
	if isBad || len(rule(lines[2])["cards"].([]any)) != 2 || !strings.Contains(lines[2].Warn, "a rule holds one group") {
		t.Fatalf("groups: %+v", lines)
	}

	// 7. harmless lines are skipped with a note; the rest goes
	st, _ = env.s.state(mkGameKey, env.s.accepted(mkGameKey), 0)
	lines, ops, isBad := agentCommands(st, "unit XYZ => Points\n#3 rule none\n#1 group g1\n#1 price 4 CP", "")
	if isBad || len(ops) != 1 || !strings.Contains(lines[0].Warn, "skipped") || !strings.Contains(lines[1].Warn, "skipped") || !strings.Contains(lines[2].Warn, "skipped") {
		t.Fatalf("harmless: %v %+v", isBad, lines)
	}

	// 8. a second currency after a signed amount; two bare amounts ask for a comma
	if l := ok("#1 price 1 Orichalcum coin +2 Blood"); len(l.Ops[0]["c"].([]any)) != 2 || l.Warn != "" {
		t.Fatalf("two currencies: %+v", l)
	}
	bad("#1 price 1 Coin 2 Blood", "put a comma")
}

// the third round: group moves and members in the preview, rule ids that hold from preview to Send, the request cap,
// the summary in lines and cards, long lists folded
func TestMarkupAgentPreviewRound3(t *testing.T) {
	env := newMkEnv(t)
	mod := env.user("Moder", true)
	fresh := func() *markupState { st, _ := env.s.state(mkGameKey, env.s.accepted(mkGameKey), 0); return st }

	// a new group and its cards on one line: the cards move out of g1, the preview lists both groups' cards
	lines, ops, bad := agentCommands(fresh(), "group new p0 Ranged; g2 cards #3\ng1 name Melee", "")
	if bad || !strings.Contains(lines[0].After, "cards (1): #3") || !strings.Contains(lines[0].After, "moved out of g1") {
		t.Fatalf("new group with cards: %+v", lines)
	}
	if !strings.Contains(lines[1].Before, "cards (2): #1-#2") {
		t.Fatalf("g1 after the move: %+v", lines[1])
	}
	if _, _, err := env.s.create(mkGameKey, mod, ops); err != nil {
		t.Fatal(err)
	}
	st := fresh()
	if n := numberState(st); !strings.Contains(n.memberText(st.gOrder[1]), "#3") || strings.Contains(n.memberText(st.gOrder[0]), "#3") {
		t.Fatalf("sent: g1 %s, g2 %s", n.memberText(st.gOrder[0]), n.memberText(st.gOrder[1]))
	}
	// also: added, the old group kept
	lines, _, _ = agentCommands(fresh(), "g1 also #3", "")
	if !strings.Contains(lines[0].After, "cards (3): #1-#3") || strings.Contains(lines[0].After, "moved out") {
		t.Fatalf("also: %+v", lines[0])
	}
	bad2, _, _ := agentCommands(fresh(), "g1 max 2; g2 max 1", "")
	if !strings.Contains(bad2[0].Error, "one group") {
		t.Fatalf("another group after ;: %+v", bad2[0])
	}

	// the rule id of a preview is the one Send stores
	dry, _, _ := agentCommands(fresh(), "#3 requires #1 | #2", "")
	_, sent, _ := agentCommands(fresh(), "#3 requires #1 | #2", "")
	if a, b := rule0(dry[0].Ops), rule0(sent); a == "" || a != b {
		t.Fatalf("rule ids %q / %q", a, b)
	}
	if _, _, err := env.s.create(mkGameKey, mod, sent); err != nil {
		t.Fatal(err)
	}
	again, _, _ := agentCommands(fresh(), "#3 requires #1 | #2", "")
	if id := rule0(again[0].Ops); id != rule0(sent)+"-2" {
		t.Fatalf("a second rule alike: %q", id)
	}

	// the summary counts lines and cards; a long list is folded
	lines, _, _ = agentCommands(fresh(), "#1-#3 takes 2\n#1 price 3 CP\nunit nope => X", "")
	if s := agSummary(lines); s.Lines != 3 || s.Cards != 3 || s.Changes != 4 || s.Skipped != 1 {
		t.Fatalf("summary: %+v", s)
	}
	if lines[0].Card != "3 cards: #1-#3" && !strings.Contains(lines[0].Before, "#1") {
		t.Fatalf("card list: %q", lines[0].Card)
	}
	if foldNos([]int{9, 3, 4, 5, 6, 12}) != "#3-#6, #9, #12" {
		t.Fatal(foldNos([]int{9, 3, 4, 5, 6, 12}))
	}

	// requests of whole lines, up to the cap each
	var many []agLine
	for i := 1; i <= 4; i++ {
		many = append(many, agLine{No: i, Ops: make([]markupOp, 200)})
	}
	if ch := agChunks(many); len(ch) != 2 || ch[0].last != 2 || ch[1].first != 3 {
		t.Fatalf("chunks: %+v", ch)
	}
}

func rule0(ops []markupOp) string {
	for _, o := range ops {
		if r, _ := o["rule"].(map[string]any); r != nil {
			s, _ := r["id"].(string)
			return s
		}
	}
	return ""
}

// part 4: prices, units and the budget
func TestMarkupAgentPricesRound4(t *testing.T) {
	env := newMkEnv(t)
	fresh := func() *markupState { st, _ := env.s.state(mkGameKey, env.s.accepted(mkGameKey), 0); return st }
	ok := func(text string) agLine {
		t.Helper()
		lines, _, bad := agentCommands(fresh(), text, "")
		if bad {
			t.Fatalf("%s: %+v", text, lines)
		}
		return lines[len(lines)-1]
	}
	rules := func(l agLine) []map[string]any {
		var out []map[string]any
		for _, o := range l.Ops {
			if r, _ := o["rule"].(map[string]any); r != nil {
				out = append(out, r)
			}
		}
		return out
	}
	// cost_mod / cost_give / force / grants / roll
	if r := rules(ok("#3 cost_mod -1 CP with #1 | #2")); len(r) != 1 || r[0]["k"] != "cost_mod" || r[0]["n"] != float64(-1) || r[0]["unit"] != "CP" {
		t.Fatalf("cost_mod: %v", r)
	}
	if r := rules(ok("#1 cost_give x0.5 to g1")); r[0]["mode"] != "mul" || r[0]["g"] == nil {
		t.Fatalf("cost_give: %v", r)
	}
	if r := rules(ok("#1 grants #3")); len(r) != 2 || r[0]["k"] != "force" || r[1]["mode"] != "set" {
		t.Fatalf("grants: %v", r)
	}
	if r := rules(ok("#1 roll 1d6; 1-3 nothing, 4-6 a pet")); r[0]["t"] != "1d6; 1-3 nothing, 4-6 a pet" {
		t.Fatalf("roll: %v", r)
	}
	// price X if #N else Y, price X then Y
	l := ok("#3 price 1 CP if #1 else 4 CP")
	if l.Ops[0]["op"] != "cost" || rules(l)[0]["mode"] != "set" || rules(l)[0]["n"] != float64(1) {
		t.Fatalf("if/else: %+v", l.Ops)
	}
	l = ok("#3 price 5 CP then 30 CP")
	if r := rules(l); r[0]["k"] != "steps" || fmt.Sprint(r[0]["ns"]) != "[5 30]" || r[0]["unit"] != "CP" {
		t.Fatalf("then: %+v %s", r, l.Warn)
	}
	// unit X => Y: prices, rules and the budget
	lines, ops, _ := agentCommands(fresh(), "budget 10 CP\n#3 needs 2 CP\nunit CP => Coins", "")
	var kinds []string
	for _, o := range lines[2].Ops {
		kinds = append(kinds, o.str("op"))
	}
	if !strings.Contains(strings.Join(kinds, " "), "rule") || !strings.Contains(strings.Join(kinds, " "), "budget") {
		t.Fatalf("unit swap: %v", kinds)
	}
	_ = ops

	// a player's unit spelled as the game spells it; a new one is a risk label
	g := guest(5)
	res := env.send(g, mkOp("cost", "0:bow", "c", []any{[]any{float64(-2), "cp"}}), mkOp("cost", "0:shield", "c", []any{[]any{float64(3), "e"}}))
	r0, _ := env.app.FindRecordById(mkEdits, res[0].SID)
	if c := r0.GetString("data"); !strings.Contains(c, `"CP"`) {
		t.Fatalf("unit normalised: %s", c)
	}
	r1, _ := env.app.FindRecordById(mkEdits, res[1].SID)
	if !strings.Contains(r1.GetString("risk"), "new unit: e") || strings.Contains(r1.GetString("data"), "newUnits") {
		t.Fatalf("new unit flagged: %s / %s", r1.GetString("risk"), r1.GetString("data"))
	}
}

// part 5: rules and groups
func TestMarkupAgentGroupsRound5(t *testing.T) {
	env := newMkEnv(t)
	mod := env.user("Moder", true)
	fresh := func() *markupState { st, _ := env.s.state(mkGameKey, env.s.accepted(mkGameKey), 0); return st }
	send := func(text string) []agLine {
		t.Helper()
		lines, ops, bad := agentCommands(fresh(), text, "")
		if bad {
			t.Fatalf("%s: %+v", text, lines)
		}
		if len(ops) > 0 {
			if _, _, err := env.s.create(mkGameKey, mod, ops); err != nil {
				t.Fatalf("%s: %v", text, err)
			}
		}
		return lines
	}
	// two more groups, then merged into g1; then the empty leftovers
	send("group new p0 Part two; cards #3\ngroup new p0 Part three")
	lines := send("g2-g3 into g1")
	if !strings.Contains(lines[0].After, "cards (3): #1-#3") {
		t.Fatalf("into: %+v", lines[0])
	}
	st := fresh()
	if !st.Groups[st.gOrder[1]].Gone || !st.Groups[st.gOrder[2]].Gone {
		t.Fatal("merged groups go")
	}
	if l, _, _ := agentCommands(fresh(), "g2,g3 del", ""); !strings.Contains(l[0].Warn, "so already") {
		t.Fatalf("mass del of gone ones: %+v", l[0])
	}
	// add: out of every group
	l, _, _ := agentCommands(fresh(), "add p0 120 320 380 480 Dagger | 1 CP", "")
	if strings.Contains(l[0].After, "· g1") {
		t.Fatalf("add stays out of groups: %+v", l[0])
	}
	// split: two cards, the second in the first one's groups
	l, _, _ = agentCommands(fresh(), "#1 split v Axe | 3 CP", "")
	if len(l[0].Ops) < 2 || l[0].Ops[1]["op"] != "add" || !strings.Contains(l[0].Warn, "the new card is #") {
		t.Fatalf("split: %+v", l[0])
	}
	// labels say what the rule does
	l, _, _ = agentCommands(fresh(), "#3 requires #1,#2\n#3 requires g1", "")
	if rule0(l[0].Ops) == "" || !strings.Contains(l[0].After, "Requires one of: Sword, Shield") || !strings.Contains(l[1].After, "Requires one from group “") {
		t.Fatalf("labels: %+v", l)
	}
	// a twin rule is not stored twice
	send("#3 requires #1 | #2")
	twin := markupOp{"op": "rule", "card": "0:bow", "page": float64(0), "rule": map[string]any{"id": "x9", "k": "requires", "cards": []any{"0:shield", "0:sword"}, "t": "other words"}}
	st = fresh()
	before := len(st.card("0:bow").Rules)
	st.apply(twin)
	if len(st.card("0:bow").Rules) != before {
		t.Fatal("twin rule added")
	}
	// a text-only rule is marked, with the card its words name
	st = fresh()
	st.apply(markupOp{"op": "rule", "card": "0:bow", "page": float64(0), "rule": map[string]any{"id": "x1", "k": "requires", "t": "SHIELD REQUIRED"}})
	if txt := numberState(st).cardLine("0:bow"); !strings.Contains(txt, "text only – checks nothing; its words name #2 Shield") {
		t.Fatalf("text-only rule: %s", txt)
	}
}

// part 7: a page uploaded twice is named, with the command that takes its cards out
func TestMarkupAgentRepeatedPage(t *testing.T) {
	env := newMkEnv(t)
	st, _ := env.s.state(mkGameKey, env.s.accepted(mkGameKey), 0)
	st.Pages = append(st.Pages, st.Pages[0])
	for i, nm := range []string{"Sword", "Shield", "Bow", "Axe"} {
		st.apply(markupOp{"op": "add", "card": fmt.Sprintf("0:x%d", i), "page": float64(0), "b": []any{float64(10), float64(1000 + 50*i), float64(90), float64(1040 + 50*i)}, "n": nm + " extra", "c": []any{}})
		st.apply(markupOp{"op": "add", "card": fmt.Sprintf("1:y%d", i), "page": float64(1), "b": []any{float64(10), float64(100 + 50*i), float64(90), float64(140 + 50*i)}, "n": nm, "c": []any{}})
	}
	st.apply(markupOp{"op": "add", "card": "0:axe", "page": float64(0), "b": []any{float64(500), float64(1500), float64(600), float64(1600)}, "n": "Axe", "c": []any{}})
	txt := numberState(st).text(nil, -1)
	if !strings.Contains(txt, "REPEATED PAGE: p1 repeats p0 (4 of 4 card names the same)") || !strings.Contains(txt, "del") {
		t.Fatalf("repeated page:\n%s", txt)
	}
}

// The engine rules of 2026-12-15 written on the agent desk and taken by the server's checks.
func TestMarkupAgentEngineRules(t *testing.T) {
	env := newMkEnv(t)
	mod := env.user("Moder", true)
	fresh := func() *markupState { st, _ := env.s.state(mkGameKey, env.s.accepted(mkGameKey), 0); return st }
	send := func(text string) []agLine {
		t.Helper()
		lines, ops, bad := agentCommands(fresh(), text, "")
		if bad {
			t.Fatalf("%s: %+v", text, lines)
		}
		if _, _, err := env.s.create(mkGameKey, mod, ops); err != nil {
			t.Fatalf("%s: %v", text, err)
		}
		return lines
	}
	bad := func(text, want string) {
		t.Helper()
		lines, _, b := agentCommands(fresh(), text, "")
		if !b || !strings.Contains(fmt.Sprint(lines), want) {
			t.Fatalf("%s: want %q, got %+v", text, want, lines)
		}
	}
	rule := func(card, k string) map[string]any {
		t.Helper()
		st := fresh()
		n := numberState(st)
		for id, no := range n.cardNo {
			if fmt.Sprintf("#%d", no) != card {
				continue
			}
			for _, x := range st.Cards[id].Rules {
				if m, _ := x.(map[string]any); m != nil && m["k"] == k {
					return m
				}
			}
		}
		t.Fatalf("%s has no %s rule", card, k)
		return nil
	}
	// or pay; price per take; unless; each
	send("#1 price 5 CP | 10 GP | +2 Gems")
	if r := rule("#1", "alt"); fmt.Sprint(r["c"]) != "[[-10 GP]]" {
		t.Fatalf("alt: %v", r)
	}
	send("#1 price 5 CP | 12 GP") // the other "or" prices go
	if st := fresh(); fmt.Sprint(st.Cards[st.cOrder[0]].Rules) != "[map[id:a0 k:note t:sharp] map[c:[[-12 GP]] id:"+rule("#1", "alt")["id"].(string)+" k:alt t:Or pay 12 GP]]" {
		t.Fatalf("alt replaced: %v", st.Cards[st.cOrder[0]].Rules)
	}
	send("#2 price 5 then 30 then 60")
	if r := rule("#2", "steps"); fmt.Sprint(r["ns"]) != "[5 30 60]" {
		t.Fatalf("steps: %v", r)
	}
	bad("#2 price 5 CP then 3 GP", "one currency")
	send("#3 excludes #1 unless #2")
	if r := rule("#3", "excludes"); fmt.Sprint(r["unless"]) == "[]" || !strings.Contains(r["t"].(string), "unless") {
		t.Fatalf("unless: %v", r)
	}
	send("#3 cost_mod -1 CP with g1 each 2")
	if r := rule("#3", "cost_mod"); r["per"] != float64(2) {
		t.Fatalf("each: %v", r)
	}
	bad("#3 cost_mod x2 with g1 each", "only a +/- change")
	send("#3 grants +1 CP with #1 | #2 each")
	if r := rule("#3", "grants"); r["n"] != float64(1) || r["per"] != float64(1) || r["cards"] == nil {
		t.Fatalf("grants: %v", r)
	}
	bad("#3 grants +1 CP each 2", "count what")
	// a tag; group rules; max as; at most
	lines := send("tag new p0 Fire; cards #1,#3")
	st := fresh()
	tag := st.gOrder[len(st.gOrder)-1]
	if st.Groups[tag].Rule["tag"] != true || !contains(st.card(st.cOrder[0]).Gs, st.gOrder[0]) || !contains(st.card(st.cOrder[0]).Gs, tag) {
		t.Fatalf("tag keeps their group: %+v", lines)
	}
	bad("g2 max 2", "is a tag")
	send("group new p0 Other; cards #1") // a move into another group keeps the tag
	if !contains(fresh().card(st.cOrder[0]).Gs, tag) {
		t.Fatal("a move dropped the tag")
	}
	send("#2 requires 2 of g2")
	send("g1 grants +1 CP each 2; requires #1 unless #2")
	g1 := fresh().Groups[st.gOrder[0]]
	if len(g1.Rules) != 2 {
		t.Fatalf("group rules: %v", g1.Rules)
	}
	send("group new p0 Extra; cards #2\ng4 max as g1 x2\ng1,g4 at most 1")
	st = fresh()
	g3 := st.Groups[st.gOrder[3]]
	if len(g3.Rules) != 2 || len(fresh().Groups[st.gOrder[0]].Rules) != 3 {
		t.Fatalf("max as / at most: %v / %v", g3.Rules, st.Groups[st.gOrder[0]].Rules)
	}
	if !strings.Contains(numberState(st).groupLine(tag), "TAG") {
		t.Fatal("state line says tag")
	}
	bad("g1,g4 at most 2", "one less than the groups")
	bad("g4 max as g4", "another group")
}
