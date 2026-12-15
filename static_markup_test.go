package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/types"
)

// memStore: an in-memory bundle store (no R2, no disk).
type memStore struct {
	mu   sync.Mutex
	data map[string][]byte
	puts int
}

func (m *memStore) get(rel string) ([]byte, string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	d, ok := m.data[rel]
	if !ok {
		return nil, "", errors.New("not found")
	}
	return d, "application/json", nil
}

func (m *memStore) open(rel string) (io.ReadCloser, int64, error) {
	d, _, err := m.get(rel)
	if err != nil {
		return nil, 0, err
	}
	return io.NopCloser(bytes.NewReader(d)), int64(len(d)), nil
}

func (m *memStore) put(rel string, data []byte, _ string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.data[rel] = data
	m.puts++
	return nil
}

func (m *memStore) manifest(t *testing.T) map[string]any {
	d, _, _ := m.get("gm1/manifest.json")
	var out map[string]any
	if err := json.Unmarshal(d, &out); err != nil {
		t.Fatal(err)
	}
	return out
}

const mkGameKey = "gm1"

type mkEnv struct {
	t      *testing.T
	app    *tests.TestApp
	store  *memStore
	s      *markupSvc
	now    time.Time
	pushed []string
	mu     sync.Mutex
}

// the three collections as pb_scripts/2026-11-13_markup_collections.py makes them (fields the code uses)
func mkTestSchema(t *testing.T, app core.App) {
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatal(err)
	}
	if users.Fields.GetByName("isModerator") == nil {
		users.Fields.Add(&core.BoolField{Name: "isModerator"})
	}
	if users.Fields.GetByName("notify_off") == nil {
		users.Fields.Add(&core.JSONField{Name: "notify_off", MaxSize: 2000})
	}
	if users.Fields.GetByName("username") == nil {
		users.Fields.Add(&core.TextField{Name: "username"})
	}
	if err := app.Save(users); err != nil {
		t.Fatal(err)
	}
	dates := func(c *core.Collection) {
		c.Fields.Add(&core.AutodateField{Name: "created", OnCreate: true}, &core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true})
	}
	rel := func(n, col string) *core.RelationField {
		return &core.RelationField{Name: n, CollectionId: col, MaxSelect: 1}
	}
	edits := core.NewBaseCollection(mkEdits)
	edits.Fields.Add(
		&core.TextField{Name: "game", Required: true, Max: 64}, &core.NumberField{Name: "page", OnlyInt: true},
		&core.TextField{Name: "card", Max: 160}, &core.TextField{Name: "op", Required: true, Max: 16},
		&core.JSONField{Name: "data", Required: true, MaxSize: 1 << 15}, &core.TextField{Name: "batch", Max: 64},
		&core.TextField{Name: "why", Max: 200}, &core.JSONField{Name: "ref", MaxSize: 1 << 12},
		rel("user", users.Id), &core.TextField{Name: "guest", Max: 64}, &core.TextField{Name: "ip_hash", Max: 64},
		&core.SelectField{Name: "state", Required: true, MaxSelect: 1, Values: []string{"proposed", "accepted", "rejected", "withdrawn", "reverted"}},
		rel("decided_by", users.Id), &core.DateField{Name: "decided_at"}, &core.TextField{Name: "decided_why", Max: 300},
		&core.JSONField{Name: "risk", MaxSize: 1 << 10}, &core.TextField{Name: "supersedes", Max: 32},
	)
	dates(edits)
	if err := app.Save(edits); err != nil {
		t.Fatal(err)
	}
	votes := core.NewBaseCollection(mkVotes)
	votes.Fields.Add(rel("edit", edits.Id), rel("user", users.Id), &core.TextField{Name: "guest", Max: 64},
		&core.TextField{Name: "ip_hash", Max: 64}, &core.NumberField{Name: "v", OnlyInt: true}, &core.TextField{Name: "text", Max: 1000})
	dates(votes)
	flags := core.NewBaseCollection(mkFlags)
	flags.Fields.Add(&core.SelectField{Name: "kind", Required: true, MaxSelect: 1, Values: []string{"trust", "block", "protect", "freeze"}},
		&core.TextField{Name: "key", Required: true, Max: 200}, &core.TextField{Name: "value", Max: 64}, rel("by", users.Id),
		&core.TextField{Name: "why", Max: 300}, &core.DateField{Name: "until"})
	dates(flags)
	for _, c := range []*core.Collection{votes, flags} {
		if err := app.Save(c); err != nil {
			t.Fatal(err)
		}
	}
}

func newMkEnv(t *testing.T) *mkEnv {
	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Cleanup)
	mkTestSchema(t, app)
	page := `{"v":1,"cards":[
		{"n":"Sword","b":[100,300,400,500],"c":[[-2,"CP"]],"r":[{"k":"note","t":"sharp"}]},
		{"n":"Shield","b":[500,300,800,500],"c":[[-1,"CP"]]},
		{"n":"Bow","b":[100,700,400,900]}],
		"secs":[{"n":"Weapons (pick one)","b":[100,200,900,260]}]}`
	st := &memStore{data: map[string][]byte{
		"gm1/manifest.json":            []byte(`{"v":1,"key":"gm1","pages":[{"w":1000,"h":2000,"markup":"markup.0.aaaa.json"}],"edits":null}`),
		"gm1/files/markup.0.aaaa.json": []byte(page),
	}}
	env := &mkEnv{t: t, app: app, store: st, now: time.Now()}
	env.s = newMarkupSvc(app, st)
	env.s.inline = true
	env.s.purge = func(string) {}
	env.s.push = nil
	env.s.bell = func(uid, ntype, _, _ string) bool {
		env.mu.Lock()
		env.pushed = append(env.pushed, uid+":"+ntype)
		env.mu.Unlock()
		return true
	}
	env.s.now = func() time.Time { return env.now }
	env.user(mkAgentName, false)
	return env
}

func (env *mkEnv) user(name string, mod bool) mkActor {
	users, _ := env.app.FindCollectionByNameOrId("users")
	r := core.NewRecord(users)
	r.Set("username", name)
	r.Set("email", strings.ToLower(name)+"@example.com")
	r.SetPassword("password123456")
	r.Set("isModerator", mod)
	if err := env.app.Save(r); err != nil {
		env.t.Fatal(err)
	}
	return mkActor{User: r.Id, Mod: mod, Joined: time.Now().Add(-60 * 24 * time.Hour), IP: "ip-" + name}
}

func (env *mkEnv) trusted(name string) mkActor {
	a := env.user(name, false)
	if err := env.s.setFlag("trust", a.User, "trusted", "", "test", time.Time{}); err != nil {
		env.t.Fatal(err)
	}
	return a
}

func guest(n int) mkActor {
	return mkActor{Guest: markupHash("guest", fmt.Sprintf("guest-key-%012d", n)), IP: fmt.Sprintf("ip-g%d", n)}
}

func mkOp(op, card string, kv ...any) markupOp {
	o := markupOp{"op": op, "card": card, "page": float64(0), "why": "test", "id": fmt.Sprintf("o%d", markupSeq())}
	for i := 0; i+1 < len(kv); i += 2 {
		o[kv[i].(string)] = kv[i+1]
	}
	return o
}

// JSON round trip, as ops arrive over HTTP
func mkOps(t *testing.T, ops ...markupOp) []markupOp {
	b, _ := json.Marshal(ops)
	out, err := parseMarkupOps(b)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func (env *mkEnv) send(a mkActor, ops ...markupOp) []mkResult {
	env.t.Helper()
	res, _, err := env.s.create(mkGameKey, a, mkOps(env.t, ops...))
	if err != nil {
		env.t.Fatalf("create: %v", err)
	}
	return res
}

func (env *mkEnv) stateOf(sid string) string {
	r, err := env.app.FindRecordById(mkEdits, sid)
	if err != nil {
		env.t.Fatal(err)
	}
	return r.GetString("state")
}

func (env *mkEnv) patchOps() []markupOp {
	m := env.store.manifest(env.t)
	name, _ := m["patch"].(string)
	if name == "" {
		return nil
	}
	d, _, err := env.store.get("gm1/files/" + name)
	if err != nil {
		env.t.Fatal(err)
	}
	var p struct {
		Ops []markupOp `json:"ops"`
	}
	_ = json.Unmarshal(d, &p)
	return p.Ops
}

func errCode(err error) int {
	var me *mkErr
	if errors.As(err, &me) {
		return me.code
	}
	return 0
}

func TestMarkupGuestProposalTrustedFor(t *testing.T) {
	env := newMkEnv(t)
	g := guest(1)
	res := env.send(g, mkOp("name", "0:sword", "n", "Long sword"))
	if res[0].State != "proposed" || env.patchOps() != nil {
		t.Fatalf("guest edit must wait: %+v", res)
	}
	// own vote: refused
	if _, err := env.s.vote(mkGameKey, res[0].SID, g, 1, ""); errCode(err) != 403 {
		t.Fatalf("own vote: %v", err)
	}
	// guests' votes are kept, never counted
	for i := 2; i < 6; i++ {
		if _, err := env.s.vote(mkGameKey, res[0].SID, guest(i), 1, ""); err != nil {
			t.Fatal(err)
		}
	}
	if env.stateOf(res[0].SID) != "proposed" {
		t.Fatal("guest votes must not let it out")
	}
	tr := env.trusted("Tina")
	st, err := env.s.vote(mkGameKey, res[0].SID, tr, 1, "looks right")
	if err != nil || st != "accepted" {
		t.Fatalf("trusted for: %s %v", st, err)
	}
	ops := env.patchOps()
	if len(ops) != 1 || ops[0]["n"] != "Long sword" || ops[0]["why"] != nil || ops[0]["seq"] != nil {
		t.Fatalf("patch: %v", ops)
	}
	r, _ := env.app.FindRecordById(mkEdits, res[0].SID)
	if r.GetString("decided_by") != tr.User {
		t.Fatal("the checker is recorded")
	}
}

func TestMarkupNewbieCrowd(t *testing.T) {
	env := newMkEnv(t)
	n := env.user("Newbie", false)
	res := env.send(n, mkOp("cost", "0:bow", "c", []any{[]any{-3, "CP"}}))
	for i, name := range []string{"Acc1", "Acc2"} {
		st, _ := env.s.vote(mkGameKey, res[0].SID, env.user(name, false), 1, "")
		if st != "proposed" {
			t.Fatalf("after %d votes: %s", i+1, st)
		}
	}
	if st, _ := env.s.vote(mkGameKey, res[0].SID, env.user("Acc3", false), 1, ""); st != "accepted" {
		t.Fatalf("+3 accounts: %s", st)
	}
	if len(env.pushed) != 1 || env.pushed[0] != n.User+":markup_accepted" {
		t.Fatalf("bell: %v", env.pushed)
	}
	// switched off: no bell
	u, _ := env.app.FindRecordById("users", n.User)
	u.Set("notify_off", []string{"markup"})
	if err := env.app.Save(u); err != nil {
		t.Fatal(err)
	}
	r3 := env.send(n, mkOp("name", "0:bow", "n", "Longbow"))
	if _, err := env.s.decide(mkGameKey, r3[0].SID, env.user("Moder", true), true, ""); err != nil {
		t.Fatal(err)
	}
	if len(env.pushed) != 1 {
		t.Fatalf("muted player got a bell: %v", env.pushed)
	}
	// −3 rejects a proposal
	res2 := env.send(n, mkOp("takes", "0:bow", "takes", 2))
	for _, name := range []string{"Bcc1", "Bcc2", "Bcc3"} {
		_, _ = env.s.vote(mkGameKey, res2[0].SID, env.user(name, false), -1, "")
	}
	if env.stateOf(res2[0].SID) != "rejected" {
		t.Fatal("−3 rejects")
	}
}

func TestMarkupTrustedHeldAndChecked(t *testing.T) {
	env := newMkEnv(t)
	a, b := env.trusted("Anna"), env.trusted("Benn")
	res := env.send(a, mkOp("name", "0:shield", "n", "Tower shield"))
	if res[0].State != "accepted" || len(env.patchOps()) != 1 {
		t.Fatalf("trusted goes out at once: %+v", res)
	}
	r, _ := env.app.FindRecordById(mkEdits, res[0].SID)
	if !r.GetDateTime("decided_at").IsZero() {
		t.Fatal("unchecked")
	}
	if st, _ := env.s.vote(mkGameKey, res[0].SID, b, -1, "wrong"); st != "proposed" || env.patchOps() != nil {
		t.Fatalf("held back: %s", st)
	}
	if st, _ := env.s.vote(mkGameKey, res[0].SID, b, 1, ""); st != "accepted" {
		t.Fatalf("for again: %s", st)
	}
	r, _ = env.app.FindRecordById(mkEdits, res[0].SID)
	if r.GetDateTime("decided_at").IsZero() {
		t.Fatal("checked now")
	}
	// trusted can't reject a proposal, mods can
	g := guest(7)
	p := env.send(g, mkOp("name", "0:bow", "n", "Crossbow"))
	if _, err := env.s.decide(mkGameKey, p[0].SID, b, false, "no"); errCode(err) != 409 {
		t.Fatalf("trusted reject: %v", err)
	}
	mod := env.user("Moder", true)
	if st, err := env.s.decide(mkGameKey, p[0].SID, mod, false, "not on the page"); st != "rejected" || err != nil {
		t.Fatalf("mod reject: %s %v", st, err)
	}
	if _, err := env.s.decide(mkGameKey, p[0].SID, mod, false, ""); errCode(err) != 400 {
		t.Fatal("a reason is needed")
	}
}

func TestMarkupModBatchAndGroups(t *testing.T) {
	env := newMkEnv(t)
	mod := env.user("Moder", true)
	gid := "0:§mine1"
	res := env.send(mod,
		mkOp("sec", "", "g", gid, "n", "Armour", "max", 1, "min", 0, "free", 0, "pool", nil, "by", "takes", "t", "", "batch", "b1"),
		mkOp("group", "0:shield", "g", gid, "on", true, "batch", "b1"),
	)
	if len(res) != 2 || res[0].State != "accepted" {
		t.Fatalf("%+v", res)
	}
	ops := env.patchOps()
	if len(ops) != 2 || ops[0]["op"] != "sec" || ops[1]["op"] != "group" {
		t.Fatalf("order kept: %v", ops)
	}
	// one action in the feed, `more` holds the rest; was = the card before
	rows, _ := env.s.feed(mkGameKey, mkFeedQ{}, mkActor{})
	if len(rows) != 1 || len(rows[0].More) != 1 || !rows[0].Checked {
		t.Fatalf("feed: %+v", rows)
	}
	// a group op into an unknown group is refused whole
	_, _, err := env.s.create(mkGameKey, mod, mkOps(t, mkOp("group", "0:bow", "g", "nope", "on", true)))
	if errCode(err) != 400 {
		t.Fatalf("unknown group: %v", err)
	}
	// unchanged content: no new write
	puts := env.store.puts
	if _, changed, _ := env.s.bake(mkGameKey); changed || env.store.puts != puts {
		t.Fatal("unchanged bake touches nothing")
	}
}

func TestMarkupWithdrawAndOthers(t *testing.T) {
	env := newMkEnv(t)
	g1, g2 := guest(1), guest(2)
	res := env.send(g1, mkOp("del", "0:bow"))
	if _, err := env.s.withdraw(mkGameKey, res[0].SID, g2); errCode(err) != 403 {
		t.Fatalf("a guest can't take back another's edit: %v", err)
	}
	if st, err := env.s.withdraw(mkGameKey, res[0].SID, g1); st != "withdrawn" || err != nil {
		t.Fatalf("own: %s %v", st, err)
	}
	if _, err := env.s.withdraw(mkGameKey, res[0].SID, g1); errCode(err) != 409 {
		t.Fatal("twice")
	}
}

func TestMarkupRollback(t *testing.T) {
	env := newMkEnv(t)
	v := env.trusted("Vandal")
	env.send(v, mkOp("name", "0:sword", "n", "LOL"))
	env.send(v, mkOp("del", "0:bow"))
	p := env.send(v, mkOp("ask", "0:shield", "text", "what is this?"))
	if len(env.patchOps()) != 2 {
		t.Fatal("out before rollback")
	}
	if _, err := env.s.rollback(mkGameKey, mkActor{User: v.User}, v.User, "", "vandal", false); errCode(err) != 403 {
		t.Fatal("moderators only")
	}
	mod := env.user("Moder", true)
	n, err := env.s.rollback(mkGameKey, mod, "", p[0].SID, "vandal", false)
	if err != nil || n != 3 {
		t.Fatalf("rollback: %d %v", n, err)
	}
	if env.patchOps() != nil || env.store.manifest(t)["patch"] != nil {
		t.Fatal("patch gone after rollback")
	}
	if env.s.level(mkActor{User: v.User, Joined: v.Joined}) != mkTrusted {
		// the trust flag still wins; without it three reverts would drop the level
		t.Fatal("manual trust flag beats the count")
	}
}

func TestMarkupFreezeAfterFlips(t *testing.T) {
	env := newMkEnv(t)
	a := env.trusted("Anna")
	for i, n := range []string{"A", "B", "A", "B", "A"} {
		if _, _, err := env.s.create(mkGameKey, a, mkOps(t, mkOp("name", "0:sword", "n", n))); err != nil {
			t.Fatalf("change %d: %v", i, err)
		}
	}
	_, _, err := env.s.create(mkGameKey, a, mkOps(t, mkOp("name", "0:sword", "n", "C")))
	if errCode(err) != 400 || !strings.Contains(err.Error(), "frozen") {
		t.Fatalf("frozen after 3 returns: %v", err)
	}
	// other fields of the card stay open
	env.send(a, mkOp("takes", "0:sword", "takes", 2))
}

func TestMarkupRateLimitAndProtect(t *testing.T) {
	env := newMkEnv(t)
	g := guest(1)
	var ops []markupOp
	for i := 0; i < 30; i++ {
		ops = append(ops, mkOp("ask", "0:sword", "text", fmt.Sprintf("q%d", i)))
	}
	env.send(g, ops...)
	if _, _, err := env.s.create(mkGameKey, g, mkOps(t, mkOp("ask", "0:sword", "text", "one more"))); errCode(err) != 429 {
		t.Fatalf("guest 30 / 10 min: %v", err)
	}
	// the refusal says when the oldest edit leaves the window
	{
		_, _, err := env.s.create(mkGameKey, g, mkOps(t, mkOp("ask", "0:sword", "text", "again")))
		var me *mkErr
		if !errors.As(err, &me) || me.retry <= 0 || me.retry > 11*time.Minute {
			t.Fatalf("retry after: %v", err)
		}
	}
	// the same IP with a new key is still limited
	g2 := guest(2)
	g2.IP = g.IP
	if _, _, err := env.s.create(mkGameKey, g2, mkOps(t, mkOp("ask", "0:sword", "text", "x"))); errCode(err) != 429 {
		t.Fatalf("by IP: %v", err)
	}
	// ten minutes later: open again
	env.now = env.now.Add(11 * time.Minute)
	env.send(g, mkOp("ask", "0:sword", "text", "later"))

	_ = env.s.setFlag("protect", mkGameKey, "trusted", "", "edit war", time.Time{})
	if _, _, err := env.s.create(mkGameKey, env.user("Newer", false), mkOps(t, mkOp("name", "0:bow", "n", "x"))); errCode(err) != 403 {
		t.Fatalf("protected: %v", err)
	}
	env.send(env.trusted("Tina"), mkOp("name", "0:bow", "n", "Longbow"))
}

func TestMarkupSupersede(t *testing.T) {
	env := newMkEnv(t)
	g := guest(1)
	p := env.send(g, mkOp("name", "0:bow", "n", "Crossbow"))
	q := env.send(guest(2), mkOp("name", "0:bow", "n", "Bow2", "batch", "x"), mkOp("takes", "0:bow", "takes", 2, "batch", "x"))
	tr := env.trusted("Tina")
	res := env.send(tr, mkOp("name", "0:bow", "n", "Longbow"))
	if env.stateOf(p[0].SID) != "rejected" {
		t.Fatal("a proposal on the same field is resolved")
	}
	if pr, _ := env.app.FindRecordById(mkEdits, p[0].SID); pr.GetString("decided_why") != mkCoveredWhy || pr.GetString("decided_by") != tr.User {
		t.Fatalf("covered: the editor decides it, with the reason: %q %q", pr.GetString("decided_why"), pr.GetString("decided_by"))
	}
	if res[0].Covered == nil || res[0].Covered.Rejected != 1 || res[0].Covered.Accepted != 0 || res[0].Covered.IDs[0] != p[0].SID {
		t.Fatalf("covered reported: %+v", res[0].Covered)
	}
	if env.stateOf(q[0].SID) != "proposed" {
		t.Fatal("a proposal touching other fields too stays")
	}
	r, _ := env.app.FindRecordById(mkEdits, res[0].SID)
	if r.GetString("supersedes") != p[0].SID {
		t.Fatal("supersedes recorded")
	}
	// another trusted player overrides Tina's name: she hears about it
	env.send(env.trusted("Tomo"), mkOp("name", "0:bow", "n", "Yew bow"))
	if len(env.pushed) != 1 || env.pushed[0] != tr.User+":markup_changed" {
		t.Fatalf("changed bell: %v", env.pushed)
	}
	// the feed shows the card before each action
	rows, _ := env.s.feed(mkGameKey, mkFeedQ{}, g)
	if len(rows) != 4 || rows[1].Was == nil || rows[1].Was.N != "Bow" || rows[0].Was.N != "Longbow" || !rows[3].Mine {
		t.Fatalf("feed: %+v", rows)
	}
	// a card with no price and no rules comes as [] – the client's priceText crashed on null
	if js, _ := json.Marshal(rows[3].Was); !strings.Contains(string(js), `"c":[]`) || !strings.Contains(string(js), `"rules":[]`) {
		t.Fatalf("was lists: %s", js)
	}
}

// a moderator's markup closes the waiting proposals it covers: the same value accepted (the proposer's credit), others
// rejected as covered – not counted against the proposer's trust; the dry preview of the agent desk says how many
func TestMarkupCoverSameAndTrust(t *testing.T) {
	env := newMkEnv(t)
	same := env.user("Same", false)
	other := env.user("Other", false)
	ps := env.send(same, mkOp("name", "0:bow", "n", "Longbow"))
	po := env.send(other, mkOp("name", "0:bow", "n", "Crossbow"))
	mod := env.user("Moder", true)
	st, _ := env.s.state(mkGameKey, env.s.accepted(mkGameKey), 0)
	_, ops, bad := agentCommands(st, `"Bow" name Longbow`, "")
	if bad || len(ops) != 1 {
		t.Fatalf("command: %v %v", bad, ops)
	}
	c := &mkCovered{}
	skip := map[string]bool{}
	for _, g := range opsByBatch(ops) {
		for _, cv := range mkCovers(env.s.rows(dbx.HashExp{"game": mkGameKey, "state": "proposed"}), g, skip) {
			if cv.Same {
				c.Accepted++
			} else {
				c.Rejected++
			}
		}
	}
	if c.Accepted != 1 || c.Rejected != 1 {
		t.Fatalf("preview: %+v", c)
	}
	res, _, err := env.s.create(mkGameKey, mod, ops)
	if err != nil || res[0].Covered == nil || res[0].Covered.Accepted != 1 || res[0].Covered.Rejected != 1 {
		t.Fatalf("send: %v %+v", err, res)
	}
	if env.stateOf(ps[0].SID) != "accepted" || env.stateOf(po[0].SID) != "rejected" {
		t.Fatal("same → accepted, other → rejected")
	}
	for _, a := range env.s.actions(dbx.HashExp{"user": other.User}) {
		if a.State == "rejected" {
			t.Fatal("a covered proposal does not count against trust")
		}
	}
	// the desk's counters: nothing waits, both closed count as the moderator's done; the own edit does not
	total, done := env.s.feedCount(mkGameKey, mkFeedQ{State: "proposed", Kind: "edit"}, mod)
	if total != 0 || done != 2 {
		t.Fatalf("counts: %d waiting, %d done", total, done)
	}
	// the games list counts the sheet's items: a batch of nine ops is one, a request is none
	g := guest(3)
	var nine []markupOp
	for i := 0; i < 9; i++ {
		nine = append(nine, mkOp("takes", "0:bow", "takes", i+1, "batch", "b9"))
	}
	env.send(g, nine...)
	env.send(g, mkOp("ask", "0:sword", "text", "what does it do"))
	items, err := env.s.gamesWaiting(mod)
	if err != nil || len(items) != 1 || items[0]["items"] != 1 || items[0]["edits"] != 10 || items[0]["mine"] != 3 || items[0]["nsfw"] != true {
		t.Fatalf("games: %v %+v", err, items)
	}
}

func TestMarkupLevelFromLog(t *testing.T) {
	env := newMkEnv(t)
	u := env.user("Older", false)
	col, _ := env.app.FindCollectionByNameOrId(mkEdits)
	at, _ := types.ParseDateTime(time.Now().Add(-time.Hour))
	for i := 0; i < markupTrust.Accepted; i++ {
		r := core.NewRecord(col)
		r.Set("game", mkGameKey)
		r.Set("op", "name")
		r.Set("data", map[string]any{"op": "name"})
		r.Set("batch", fmt.Sprintf("b%d", i))
		r.Set("user", u.User)
		r.Set("state", "accepted")
		r.Set("decided_at", at)
		if err := env.app.Save(r); err != nil {
			t.Fatal(err)
		}
	}
	if l := env.s.level(u); l != mkTrusted {
		t.Fatalf("20 accepted, 60 days: %s", l)
	}
	_ = env.s.setFlag("block", u.User, "on", "", "spam", time.Time{})
	if l := env.s.level(u); l != mkBlocked {
		t.Fatalf("block: %s", l)
	}
	n, _ := env.app.CountRecords(mkEdits, dbx.HashExp{"user": u.User})
	if n != int64(markupTrust.Accepted) {
		t.Fatal(n)
	}
}

func TestMarkupFlips(t *testing.T) {
	for _, c := range []struct {
		v    []string
		want int
	}{{[]string{"a", "b", "a"}, 1}, {[]string{"a", "b", "c"}, 0}, {[]string{"a", "b", "a", "b", "a"}, 3}, {[]string{"a", "a", "a"}, 0}} {
		if got := markupFlips(c.v); got != c.want {
			t.Errorf("%v: %d want %d", c.v, got, c.want)
		}
	}
}

func TestMarkupRoutesSmoke(t *testing.T) {
	var env *mkEnv
	key := "guest-key-000000000001"
	body := `{"guest":"` + key + `","ops":[{"op":"name","card":"0:sword","page":0,"why":"typo","id":"c1","n":"Sword <b>X</b>"}]}`
	(&tests.ApiScenario{
		Name: "guest proposes", Method: "POST", URL: "/api/static/gm1/markup/edits", Body: strings.NewReader(body),
		TestAppFactory: func(t testing.TB) *tests.TestApp {
			env = newMkEnv(t.(*testing.T))
			env.app.OnServe().BindFunc(func(se *core.ServeEvent) error {
				registerStaticMarkupRoutes(env.app, se, env.store)
				return se.Next()
			})
			return env.app
		},
		ExpectedStatus:  200,
		ExpectedContent: []string{`"state":"proposed"`, `"id":"c1"`, `"level":"guest"`},
	}).Test(t)
	(&tests.ApiScenario{
		Name: "feed", Method: "GET", URL: "/api/static/gm1/markup/edits", Headers: map[string]string{"X-Markup-Guest": key},
		TestAppFactory: func(t testing.TB) *tests.TestApp {
			env = newMkEnv(t.(*testing.T))
			env.app.OnServe().BindFunc(func(se *core.ServeEvent) error {
				registerStaticMarkupRoutes(env.app, se, env.store)
				return se.Next()
			})
			g := mkActor{Guest: markupHash("guest", key), IP: "x"}
			env.send(g, mkOp("name", "0:sword", "n", "Sword X"))
			return env.app
		},
		ExpectedStatus:     200,
		ExpectedContent:    []string{`"mine":true`, `"by":"guest"`, `"n":"Sword"`},
		NotExpectedContent: []string{"ip_hash", markupHash("guest", key)},
	}).Test(t)
	(&tests.ApiScenario{
		Name: "games with waiting edits", Method: "GET", URL: "/api/custom/markup/games",
		TestAppFactory: func(t testing.TB) *tests.TestApp {
			env = newMkEnv(t.(*testing.T))
			env.app.OnServe().BindFunc(func(se *core.ServeEvent) error {
				registerStaticMarkupRoutes(env.app, se, env.store)
				return se.Next()
			})
			env.send(guest(1), mkOp("name", "0:sword", "n", "Sword X"))
			env.send(guest(2), mkOp("name", "0:sword", "n", "Sword Y"))
			return env.app
		},
		ExpectedStatus:  200,
		ExpectedContent: []string{`"game":"` + mkGameKey + `"`, `"edits":2`, `"people":2`},
	}).Test(t)
	(&tests.ApiScenario{
		Name: "rollback needs the markup permission", Method: "POST", URL: "/api/static/gm1/markup/rollback", Body: strings.NewReader(`{"user":"x","why":"y"}`),
		TestAppFactory: func(t testing.TB) *tests.TestApp {
			env = newMkEnv(t.(*testing.T))
			env.app.OnServe().BindFunc(func(se *core.ServeEvent) error {
				registerStaticMarkupRoutes(env.app, se, env.store)
				return se.Next()
			})
			return env.app
		},
		ExpectedStatus:  403,
		ExpectedContent: []string{"markup"},
	}).Test(t)
}

func TestMarkupHold(t *testing.T) {
	env := newMkEnv(t)
	mod := env.user("Moder", true)
	res, _, err := env.s.create(mkGameKey, mod, mkOps(t, mkOp("rule", "0:sword", "rule", map[string]any{"id": "x1", "k": "note", "t": "from a request"})), true)
	if err != nil || res[0].State != "proposed" || env.patchOps() != nil {
		t.Fatalf("hold: %+v %v", res, err)
	}
}

// no night agent: the desk sorts the queue itself and trusted players close requests
func TestMarkupDeskWithoutAgent(t *testing.T) {
	env := newMkEnv(t)
	g := guest(1)
	a := env.send(g, mkOp("name", "0:sword", "n", "Long sword"))
	time.Sleep(5 * time.Millisecond)
	ask := env.send(g, mkOp("ask", "0:shield", "text", "only with the sword"))
	time.Sleep(5 * time.Millisecond)
	env.send(g, mkOp("name", "0:bow", "n", "Longbow"))

	reqs, _ := env.s.feed(mkGameKey, mkFeedQ{Kind: "ask"}, mkActor{})
	if len(reqs) != 1 || reqs[0].ID != ask[0].SID {
		t.Fatalf("requests only: %+v", reqs)
	}
	if eds, _ := env.s.feed(mkGameKey, mkFeedQ{Kind: "edit"}, mkActor{}); len(eds) != 2 {
		t.Fatalf("edits only: %d", len(eds))
	}
	old, _ := env.s.feed(mkGameKey, mkFeedQ{State: "proposed", Old: true}, mkActor{})
	if len(old) != 3 || old[0].ID != a[0].SID {
		t.Fatalf("oldest first: %+v", old)
	}

	// a trusted player may close a request, not turn down an edit
	tr := env.trusted("Tina")
	if _, err := env.s.decide(mkGameKey, a[0].SID, tr, false, "no"); errCode(err) != 409 {
		t.Fatalf("trusted turns down an edit: %v", err)
	}
	if st, err := env.s.decide(mkGameKey, ask[0].SID, tr, false, "the page has no such rule"); st != "rejected" || err != nil {
		t.Fatalf("trusted closes a request: %s %v", st, err)
	}
	// and the closed request does not count against the guest
	for _, x := range env.s.actions(g.authorExp()) {
		if x.State == "rejected" {
			t.Fatal("a request counted as a rejected edit")
		}
	}
}

// the desk's filters: one participant's edits, and "mine" for an account and for a guest key
func TestMarkupFeedByParticipant(t *testing.T) {
	env := newMkEnv(t)
	g := guest(1)
	env.send(g, mkOp("name", "0:bow", "n", "Crossbow"))
	tr := env.trusted("Tina")
	env.send(tr, mkOp("takes", "0:bow", "takes", 2))
	if rows, _ := env.s.feed(mkGameKey, mkFeedQ{User: tr.User}, mkActor{}); len(rows) != 1 || rows[0].ByID != tr.User {
		t.Fatalf("by user: %+v", rows)
	}
	if rows, _ := env.s.feed("", mkFeedQ{Mine: true}, g); len(rows) != 1 || !rows[0].Mine {
		t.Fatalf("guest mine: %+v", rows)
	}
	if rows, _ := env.s.feed("", mkFeedQ{Mine: true}, tr); len(rows) != 1 || !rows[0].Mine {
		t.Fatalf("account mine: %+v", rows)
	}
	if rows, _ := env.s.feed("", mkFeedQ{Mine: true}, mkActor{}); len(rows) != 0 {
		t.Fatalf("nobody's mine: %+v", rows)
	}
}

func TestMarkupFeedByIDs(t *testing.T) {
	env := newMkEnv(t)
	a := env.send(guest(1), mkOp("name", "0:sword", "n", "Long sword"))
	env.send(guest(2), mkOp("name", "0:bow", "n", "Long bow"))
	rows, _ := env.s.feed(mkGameKey, mkFeedQ{IDs: feedIDs(a[0].SID + ",bad id,")}, mkActor{})
	if len(rows) != 1 || rows[0].ID != a[0].SID {
		t.Fatalf("ids filter: %+v", rows)
	}
	if got := feedIDs("x,,../a"); len(got) != 0 {
		t.Fatalf("junk ids kept: %v", got)
	}
}

// A newbie's group / new card waits as a proposal; their next actions on it used to be refused ("no such group").
// Now they land as proposals too and go out only after what they build on.
func TestMarkupBuildsOnOwnProposal(t *testing.T) {
	env := newMkEnv(t)
	nb := env.user("Newbie", false)
	tr := env.trusted("Trusted")
	mod := env.user("Mod", true)
	sec := env.send(nb, mkOp("sec", "", "g", "g-new", "n", "Girls", "max", float64(0), "min", float64(0), "free", float64(0), "pool", nil, "by", "takes", "t", ""))
	join := env.send(nb, mkOp("group", "0:sword", "g", "g-new", "on", true))
	// the frame editor sends a new card unnamed; its name and price come after, as their own action
	add := env.send(nb, mkOp("add", "0:new-x1", "b", []any{float64(100), float64(1000), float64(300), float64(1100)}, "n", "", "c", []any{}))
	name := env.send(nb, mkOp("name", "0:new-x1", "n", "Ruby"))
	for _, r := range [][]mkResult{sec, join, add, name} {
		if r[0].State != "proposed" {
			t.Fatalf("want proposed: %+v", r)
		}
	}
	// another player can't build on someone else's proposal
	if _, _, err := env.s.create(mkGameKey, env.user("Other", false), mkOps(t, mkOp("group", "0:bow", "g", "g-new", "on", true))); errCode(err) != 400 || !strings.Contains(err.Error(), "not on the site") {
		t.Fatalf("other player: %v", err)
	}
	// letting the follow-up out before its group: refused with a reason
	if _, err := env.s.decide(mkGameKey, join[0].SID, mod, true, ""); errCode(err) != 409 || !strings.Contains(err.Error(), "a new group") {
		t.Fatalf("decide before the group: %v", err)
	}
	// a trusted "for" is kept; the edit waits for its group
	if st, err := env.s.vote(mkGameKey, join[0].SID, tr, 1, ""); err != nil || st != "proposed" {
		t.Fatalf("vote before the group: %s %v", st, err)
	}
	// the group goes out → the follow-up with its vote goes out too
	if st, err := env.s.decide(mkGameKey, sec[0].SID, mod, true, ""); err != nil || st != "accepted" {
		t.Fatalf("group: %s %v", st, err)
	}
	if env.stateOf(join[0].SID) != "accepted" {
		t.Fatalf("follow-up not released: %s", env.stateOf(join[0].SID))
	}
	// a trusted player's edit of a card that is only proposed waits too
	if r := env.send(tr, mkOp("takes", "0:sword", "takes", float64(2))); r[0].State != "accepted" {
		t.Fatalf("trusted plain edit: %+v", r)
	}
	if _, err := env.s.decide(mkGameKey, add[0].SID, mod, true, ""); err != nil {
		t.Fatal(err)
	}
	if st, err := env.s.decide(mkGameKey, name[0].SID, mod, true, ""); err != nil || st != "accepted" {
		t.Fatalf("name after add: %s %v", st, err)
	}
}

// a big action (a group of 40 cards) costs 10 against the limit, now and later in the window
func TestMarkupRateLimitByAction(t *testing.T) {
	env := newMkEnv(t)
	u := env.user("Grouper", false)
	for b := 0; b < 11; b++ {
		var ops []markupOp
		for i := 0; i < 40; i++ {
			ops = append(ops, mkOp("ask", "0:sword", "text", fmt.Sprintf("q%d-%d", b, i), "batch", fmt.Sprintf("b%d", b)))
		}
		env.send(u, ops...)
	}
	// 440 rows, 110 by cost: one more big action fits, the next does not
	big := func(b string) []markupOp {
		var ops []markupOp
		for i := 0; i < 40; i++ {
			ops = append(ops, mkOp("ask", "0:sword", "text", b+fmt.Sprint(i), "batch", b))
		}
		return ops
	}
	env.send(u, big("x1")...)
	if _, _, err := env.s.create(mkGameKey, u, mkOps(t, big("x2")...)); errCode(err) != 429 {
		t.Fatalf("120 by cost: %v", err)
	}
}

// a group's own rule: made with the group in one action, in the patch after it, in the feed as the group's,
// replaced and removed by id like a card's rule
func TestMarkupGroupRules(t *testing.T) {
	env := newMkEnv(t)
	mod := env.user("Moder", true)
	gid := "0:§spells"
	rule := func(id, k, text string) map[string]any {
		return map[string]any{"id": id, "k": k, "t": text, "cards": []any{"0:bow"}}
	}
	res := env.send(mod,
		mkOp("sec", "", "g", gid, "n", "Spells", "max", 0, "min", 0, "free", 0, "pool", nil, "by", "takes", "t", "", "batch", "b1"),
		mkOp("group", "0:shield", "g", gid, "on", true, "batch", "b1"),
		mkOp("grule", "", "g", gid, "rule", rule("r1", "requires", "Mage only"), "batch", "b1"),
	)
	if len(res) != 3 || res[2].State != "accepted" {
		t.Fatalf("%+v", res)
	}
	ops := env.patchOps()
	if len(ops) != 3 || ops[2]["op"] != "grule" {
		t.Fatalf("patch: %v", ops)
	}
	// the server's own picture of the game has it (input checks, the feed's "before")
	env.send(mod, mkOp("grule", "", "g", gid, "rule", rule("r1", "requires", "Mage or Druid")))
	rows, _ := env.s.feed(mkGameKey, mkFeedQ{}, mkActor{})
	if len(rows) != 2 || rows[0].Op.str("op") != "grule" || rows[0].WasG == nil {
		t.Fatalf("feed: %+v", rows[0])
	}
	if rs, _ := rows[0].WasG["rules"].([]any); len(rs) != 1 || rs[0].(map[string]any)["t"] != "Mage only" {
		t.Fatalf("was: %v", rows[0].WasG)
	}
	ops = env.patchOps()
	if n := len(ops); n != 3 || ops[2]["rule"].(map[string]any)["t"] != "Mage or Druid" {
		t.Fatalf("replaced in place: %v", ops)
	}
	// a card-only kind is refused for a group
	if _, _, err := env.s.create(mkGameKey, mod, mkOps(t, mkOp("grule", "", "g", gid, "rule", rule("r2", "force", "")))); errCode(err) != 400 {
		t.Fatalf("force on a group: %v", err)
	}
	env.send(mod, mkOp("gunrule", "", "g", gid, "rid", "r1"))
	for _, o := range env.patchOps() {
		if o["op"] == "grule" {
			t.Fatalf("removed rule still in the patch: %v", env.patchOps())
		}
	}
}

// part 6: what waits on the sheet – nothing-changes refused and swept, an author's newer version replaces the older,
// a change turned down before is refused with its reason, groups named in refs, "was" from the markup out now
func TestMarkupSheetQueueRound6(t *testing.T) {
	env := newMkEnv(t)
	g := guest(7)
	if _, _, err := env.s.create(mkGameKey, g, mkOps(t, mkOp("name", "0:bow", "n", "Bow"))); errCode(err) != 400 {
		t.Fatalf("a name it has: %v", err)
	}
	p1 := env.send(g, mkOp("name", "0:bow", "n", "Longbow"))
	p2 := env.send(g, mkOp("name", "0:bow", "n", "Long bow"))
	if env.stateOf(p1[0].SID) != "withdrawn" || env.stateOf(p2[0].SID) != "proposed" {
		t.Fatal("the newer version replaces the older")
	}
	mod := env.user("Moder", true)
	if _, err := env.s.decide(mkGameKey, p2[0].SID, mod, false, "The card reads Bow"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := env.s.create(mkGameKey, g, mkOps(t, mkOp("name", "0:bow", "n", "Long bow"))); errCode(err) != 409 || !strings.Contains(err.Error(), "The card reads Bow") {
		t.Fatalf("again: %v", err)
	}
	// a proposal that the markup made true meanwhile is swept
	q := env.send(guest(8), mkOp("takes", "0:bow", "takes", 3))
	env.send(mod, mkOp("takes", "0:bow", "takes", 3, "why", "moderator"))
	if env.stateOf(q[0].SID) == "proposed" { // the moderator's same value accepted it (cover) – make a fresh no-op
		t.Log("covered by the moderator's edit")
	}
	r := env.send(guest(9), mkOp("name", "0:shield", "n", "Buckler"))
	env.send(mod, mkOp("name", "0:shield", "n", "Buckler", "batch", "m"))
	if st := env.stateOf(r[0].SID); st != "accepted" {
		t.Fatalf("same value → accepted by the cover: %s", st)
	}
	// refs name groups
	st, _ := env.s.state(mkGameKey, env.s.accepted(mkGameKey), 0)
	gid := st.gOrder[0]
	refs := st.refsOf([]markupOp{mkOp("group", "0:bow", "g", gid, "on", true)})
	if x := refs[gid]; !x.G || x.No != 1 || x.N == "" {
		t.Fatalf("group ref: %+v", refs)
	}
	// sweep: a waiting edit that the markup already says
	col, _ := env.app.FindCollectionByNameOrId(mkEdits)
	rec := core.NewRecord(col)
	rec.Set("game", mkGameKey)
	rec.Set("card", "0:shield")
	rec.Set("op", "name")
	rec.Set("data", mkOp("name", "0:shield", "n", "Buckler", "seq", float64(markupSeq())))
	rec.Set("batch", "zz")
	rec.Set("guest", guest(10).Guest)
	rec.Set("state", "proposed")
	if err := env.app.Save(rec); err != nil {
		t.Fatal(err)
	}
	if n := env.s.sweepNoops(mkGameKey); n != 1 || env.stateOf(rec.Id) != "withdrawn" {
		t.Fatalf("swept %d, %s", n, env.stateOf(rec.Id))
	}
}

// One unread bell row per player, game and kind; a read row lets the next decision ring again.
func TestMarkupBellFolds(t *testing.T) {
	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatal(err)
	}
	defer app.Cleanup()
	c := core.NewBaseCollection("notifications")
	c.Fields.Add(&core.TextField{Name: "recipient"}, &core.TextField{Name: "type"}, &core.TextField{Name: "actor"},
		&core.TextField{Name: "game"}, &core.BoolField{Name: "read"},
		&core.AutodateField{Name: "created", OnCreate: true})
	if err := app.Save(c); err != nil {
		t.Fatal(err)
	}
	rows := func(typ string) []*core.Record {
		r, _ := app.FindRecordsByFilter("notifications", "recipient = 'u1' && type = {:t}", "", 0, 0, dbx.Params{"t": typ})
		return r
	}
	// twins left from before the merge fold into one
	for i := 0; i < 2; i++ {
		n := core.NewRecord(c)
		n.Load(map[string]any{"recipient": "u1", "type": "markup_accepted", "game": "g1"})
		if err := app.Save(n); err != nil {
			t.Fatal(err)
		}
	}
	first := rows("markup_accepted")[0].GetDateTime("created")
	time.Sleep(5 * time.Millisecond)
	if mkBellSave(app, "u1", "markup_accepted", "m1", "g1") {
		t.Fatal("an unread row exists: no new one")
	}
	got := rows("markup_accepted")
	if len(got) != 1 || got[0].GetString("actor") != "m1" || !got[0].GetDateTime("created").After(first) {
		t.Fatalf("folded: %d rows", len(got))
	}
	if !mkBellSave(app, "u1", "markup_rejected", "m1", "g1") || mkBellSave(app, "u1", "markup_rejected", "m1", "g1") {
		t.Fatal("rejected: one new row, then folded")
	}
	if !mkBellSave(app, "u1", "markup_accepted", "m1", "g2") {
		t.Fatal("another game: a row of its own")
	}
	got[0].Set("read", true)
	if err := app.Save(got[0]); err != nil {
		t.Fatal(err)
	}
	if !mkBellSave(app, "u1", "markup_accepted", "m1", "g1") {
		t.Fatal("after reading: a new row")
	}
	if n := len(rows("markup_accepted")); n != 3 {
		t.Fatalf("accepted rows: %d", n)
	}
}

// mkUnitKey merges case, spaces and a plural "s" only (mirror: unitMatchKey in Markup/model.ts, same cases in
// scripts/markup_engine_check.mjs): "points X" and "points Z" stay two currencies.
func TestMarkupUnitKey(t *testing.T) {
	for _, c := range []struct {
		a, b string
		same bool
	}{{"Points", "point", true}, {"spell points", "Spell  Point", true}, {"points X", "points Z", false},
		{"Point X", "Points X", false}, {"CP", "cp", true}, {"bus", "bu", false}} {
		if (mkUnitKey(c.a) == mkUnitKey(c.b)) != c.same {
			t.Errorf("%q / %q: same=%v", c.a, c.b, !c.same)
		}
	}
}
