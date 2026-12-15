// Crowd markup of static games: players fix the auto layer (frame, name, price, rules, groups),
// the server keeps the log, decides by trust and votes what goes out, and bakes the accepted ops
// into files/patch.<hash>.json (manifest field "patch") that every viewer lays over the auto layer.
//
// Routes (contract: wiki/components/static-markup-server-tz.md §4):
//
//	GET  /api/static/{key}/markup/edits?state=&card=&cursor=   feed of one game
//	POST /api/static/{key}/markup/edits                         {ops, guest?} → state of each op
//	POST /api/static/{key}/markup/edits/{id}/vote               {v, text?, guest?}
//	POST /api/static/{key}/markup/edits/{id}/withdraw           {guest?} the author takes it back
//	POST /api/static/{key}/markup/edits/{id}/decide             {accept, why} trusted / moderator
//	POST /api/static/{key}/markup/rollback                      {user | edit, why, site?, block_days?} moderator
//	POST /api/static/{key}/markup/protect                       {level, until?, why} moderator
//	POST /api/static/{key}/markup/freeze                        {card, field, on, why} moderator
//	GET  /api/static/{key}/markup/credits                       who marked the game up (cacheable)
//	GET  /api/custom/markup/feed?state=&cursor=                 feed of the whole site
//	GET  /api/custom/markup/me                                  my level, counts, limits
//	GET  /api/custom/markup/agent/state, POST …/agent/cmd        typed lines for a moderator / agent (static_markup_agent.go)
//
// Collections markup_edits / markup_votes / markup_flags (pb_scripts/2026-11-13_markup_collections.py)
// have no API rules: guest keys and IP hashes never leave this file. One row per op; the ops of one
// player action share `batch`, and the action is decided, voted and shown as one (the head = its
// first row). A guest is a random key from the browser (body `guest` or header X-Markup-Guest),
// stored hashed. Superuser tokens (our automation, the night agent) act as the MarkupAgent account.
package main

import (
	"crypto/sha1"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"
)

const (
	mkEdits     = "markup_edits"
	mkVotes     = "markup_votes"
	mkFlags     = "markup_flags"
	mkAgentName = "MarkupAgent"
	mkMaxBody   = 256 << 10
	mkPage      = 50
)

// rate limits and timings (TZ §5), one place
var markupRate = struct {
	Guest10m, GuestDay, User10m, Votes10m int
	BakeEvery, LevelTTL                   time.Duration
	MassDel, FastActions                  int // risk labels: dels in one action, actions in 5 minutes
	FlipFreeze                            int // back-and-forth changes of one field before it freezes
}{30, 200, 120, 60, 10 * time.Minute, time.Minute, 5, 10, 3}

// A trusted player's / moderator's accepted edit of the same fields resolves a hanging proposal (cover): one that
// sets the same values is accepted (the proposer gets the credit), any other is rejected with mkCoveredWhy. Both are
// decided by the editor, so the desks count them as done and the proposer hears why. A covered rejection does not
// count against the proposer's trust (actions()).
const (
	mkCoveredWhy  = "Covered by markup"
	mkCoveredSame = "The same change is out in the markup"
)

var (
	mkIDRe    = regexp.MustCompile(`^[A-Za-z0-9_.:~-]{1,48}$`)
	mkGuestRe = regexp.MustCompile(`^[A-Za-z0-9_-]{16,64}$`)
	mkLinkRe  = regexp.MustCompile(`(?i)https?://|www\.|\.(com|net|org|io|ru|gg)\b`)
	mkSeq     atomic.Int64
)

// markupSeq: a strictly growing number per op, so ops of one request keep their order
// (created has millisecond precision and ties).
func markupSeq() int64 {
	for {
		old := mkSeq.Load()
		n := time.Now().UnixMicro()
		if n <= old {
			n = old + 1
		}
		if mkSeq.CompareAndSwap(old, n) {
			return n
		}
	}
}

func markupHash(kind, s string) string {
	sum := sha256.Sum256([]byte(os.Getenv("MARKUP_SALT") + "|markup-" + kind + "|" + s))
	return hex.EncodeToString(sum[:])
}

type markupSvc struct {
	app    core.App
	store  staticStore
	now    func() time.Time
	purge  func(key string)
	push   func(uids []string, title, body, url string)
	bell   func(uid, ntype, actor, game string) bool // true = a new bell row (then a push goes too)
	inline bool                                      // tests: bake at once instead of the 10-minute debounce

	files  sync.Map // content-hashed bundle files (page markup) → bytes
	fbytes atomic.Int64
	mans   sync.Map // game/manifest.json → mkCachedFile (short TTL: the uploader may replace it)
	levels sync.Map // actor key → mkLevelCached
	bakes  sync.Map // game → *mkBakeSlot
	agent  atomic.Value
}

type mkCachedFile struct {
	data []byte
	at   time.Time
}

// a manifest read from R2 is reused this long; bake drops it at once, a new upload shows within the TTL
const mkManifestTTL = 30 * time.Second

// page markup files kept in memory at most (old hashes pile up after re-bakes); over it the cache starts afresh
const mkFilesCap = 48 << 20

type mkLevelCached struct {
	l     markupLevel
	until time.Time
}

type mkBakeSlot struct {
	mu      sync.Mutex
	last    time.Time
	pending bool
}

func newMarkupSvc(app core.App, store staticStore) *markupSvc {
	return &markupSvc{app: app, store: store, now: time.Now, purge: staticPurgeManifest,
		bell: func(uid, ntype, actor, game string) bool { return mkBellSave(app, uid, ntype, actor, game) },
		push: func(uids []string, title, body, url string) {
			if pushEnabled() && len(uids) > 0 {
				pushToUsers(app, uids, pushPayload{Title: title, Body: body, URL: url, Tag: "markup"})
			}
		}}
}

// get reads a bundle file; files/ names are content-hashed, so they are kept in memory (up to mkFilesCap);
// the manifest is kept for mkManifestTTL. Every feed, edit and bake replays the game from these, so without the
// cache each of them was a round trip to R2.
func (s *markupSvc) get(rel string) ([]byte, error) {
	if strings.HasSuffix(rel, "/manifest.json") {
		if v, ok := s.mans.Load(rel); ok && s.now().Sub(v.(mkCachedFile).at) < mkManifestTTL {
			return v.(mkCachedFile).data, nil
		}
		data, _, err := s.store.get(rel)
		if err == nil {
			s.mans.Store(rel, mkCachedFile{data, s.now()})
		}
		return data, err
	}
	cacheable := strings.Contains(rel, "/files/")
	if v, ok := s.files.Load(rel); ok && cacheable {
		return v.([]byte), nil
	}
	data, _, err := s.store.get(rel)
	if err == nil && cacheable {
		if s.fbytes.Add(int64(len(data))) > mkFilesCap {
			s.files.Range(func(k, _ any) bool { s.files.Delete(k); return true })
			s.fbytes.Store(int64(len(data)))
		}
		s.files.Store(rel, data)
	}
	return data, err
}

func (s *markupSvc) ready() bool {
	for _, n := range []string{mkEdits, mkVotes, mkFlags} {
		if _, err := s.app.FindCollectionByNameOrId(n); err != nil {
			return false
		}
	}
	return true
}

func (s *markupSvc) agentID() string {
	if v, ok := s.agent.Load().(string); ok && v != "" {
		return v
	}
	u, err := s.app.FindFirstRecordByFilter("users", "username = {:u}", dbx.Params{"u": mkAgentName})
	if err != nil {
		return ""
	}
	s.agent.Store(u.Id)
	return u.Id
}

// ---------------------------------------------------------------- who is asking

type mkActor struct {
	User, Guest, IP string
	Super, Mod      bool
	Joined          time.Time
}

func (a mkActor) key() string {
	if a.User != "" {
		return "u:" + a.User
	}
	return "g:" + a.Guest
}

func (a mkActor) owns(r *core.Record) bool {
	if a.User != "" {
		return r.GetString("user") == a.User
	}
	return a.Guest != "" && r.GetString("user") == "" && r.GetString("guest") == a.Guest
}

func (a mkActor) authorExp() dbx.Expression {
	if a.User != "" {
		return dbx.HashExp{"user": a.User}
	}
	return dbx.HashExp{"user": "", "guest": a.Guest}
}

func markupIPHash(e *core.RequestEvent) string {
	ip := e.Request.Header.Get("CF-Connecting-IP")
	if ip == "" {
		ip = e.RealIP()
	}
	return markupHash("ip", ip)
}

// actorOf: an account, a superuser (= the agent's account) or a guest with a browser key.
func (s *markupSvc) actorOf(e *core.RequestEvent, guestKey string) (mkActor, error) {
	a := mkActor{IP: markupIPHash(e)}
	if guestKey == "" {
		guestKey = e.Request.Header.Get("X-Markup-Guest")
	}
	if e.Auth != nil {
		if e.Auth.Collection().Name == core.CollectionNameSuperusers {
			a.Super, a.Mod, a.User = true, true, s.agentID()
			if a.User == "" {
				return a, errors.New("the agent's account is missing")
			}
			return a, nil
		}
		a.User = e.Auth.Id
		a.Mod = e.Auth.GetBool("isModerator") && authHasPerm(e.Auth, permMarkup)
		a.Joined = e.Auth.GetDateTime("created").Time()
		return a, nil
	}
	if !mkGuestRe.MatchString(guestKey) {
		return a, errors.New("sign in, or send a guest key")
	}
	a.Guest = markupHash("guest", guestKey)
	return a, nil
}

func (s *markupSvc) userActor(uid string) mkActor {
	u, err := s.app.FindRecordById("users", uid)
	if err != nil {
		return mkActor{User: uid}
	}
	return mkActor{User: uid, Mod: u.GetBool("isModerator") && authHasPerm(u, permMarkup) || u.GetString("username") == mkAgentName,
		Joined: u.GetDateTime("created").Time()}
}

// ---------------------------------------------------------------- flags and trust

func (s *markupSvc) flag(kind, key string) *core.Record {
	if key == "" {
		return nil
	}
	rows, err := s.app.FindRecordsByFilter(mkFlags, "kind = {:k} && key = {:key}", "-created", 1, 0, dbx.Params{"k": kind, "key": key})
	if err != nil || len(rows) == 0 {
		return nil
	}
	if u := rows[0].GetDateTime("until"); !u.IsZero() && u.Time().Before(s.now()) {
		return nil
	}
	return rows[0]
}

// setFlag appends a flag row (the latest row of kind+key wins).
func (s *markupSvc) setFlag(kind, key, value, by, why string, until time.Time) error {
	col, err := s.app.FindCollectionByNameOrId(mkFlags)
	if err != nil {
		return err
	}
	r := core.NewRecord(col)
	r.Set("kind", kind)
	r.Set("key", key)
	r.Set("value", value)
	r.Set("by", by)
	r.Set("why", why)
	if !until.IsZero() {
		r.Set("until", until)
	}
	return s.app.Save(r)
}

func (s *markupSvc) blocked(a mkActor) bool {
	for _, k := range []string{a.User, a.Guest, a.IP} {
		if f := s.flag("block", k); f != nil && f.GetString("value") != "off" {
			return true
		}
	}
	return false
}

func (s *markupSvc) level(a mkActor) markupLevel {
	if s.blocked(a) {
		return mkBlocked
	}
	if a.Mod {
		return mkMod
	}
	if a.User == "" {
		return mkGuest
	}
	if v, ok := s.levels.Load(a.key()); ok && s.now().Before(v.(mkLevelCached).until) {
		return v.(mkLevelCached).l
	}
	flag := ""
	if f := s.flag("trust", a.User); f != nil {
		flag = f.GetString("value")
	}
	l := markupLevelOf(false, false, a.Joined, flag, s.actions(a.authorExp()), s.now())
	s.levels.Store(a.key(), mkLevelCached{l, s.now().Add(markupRate.LevelTTL)})
	return l
}

func (s *markupSvc) forget(uid string) { s.levels.Delete("u:" + uid) }

func mkIsRequest(op string) bool { return op == "ask" || op == "mech" }

// actions: one markupAction per batch of the author (requests left out).
func (s *markupSvc) actions(author dbx.Expression) []markupAction {
	rows := s.rows(author)
	seen := map[string]bool{}
	var out []markupAction
	for _, r := range rows {
		b := r.GetString("game") + "|" + r.GetString("batch")
		// requests are not edits: closing one must not lift or sink the asker's trust
		if seen[b] || mkIsRequest(r.GetString("op")) {
			continue
		}
		seen[b] = true
		d := r.GetDateTime("decided_at")
		state := r.GetString("state")
		// closed by a later edit of the same fields: not the proposer's fault, neither good nor bad for trust
		if state == "rejected" && strings.HasPrefix(r.GetString("decided_why"), mkCoveredWhy) {
			state = "withdrawn"
		}
		out = append(out, markupAction{State: state, Checked: !d.IsZero(),
			At: r.GetDateTime("created").Time(), Decided: d.Time()})
	}
	return out
}

// ---------------------------------------------------------------- the log

func rowOp(r *core.Record) markupOp {
	var o markupOp
	_ = r.UnmarshalJSONField("data", &o)
	if o == nil {
		o = markupOp{}
	}
	return o
}

func rowSeq(r *core.Record) float64 { f, _ := rowOp(r)["seq"].(float64); return f }

// rows of the log matching exp, in log order (seq).
func (s *markupSvc) rows(exp ...dbx.Expression) []*core.Record {
	q := s.app.RecordQuery(mkEdits)
	for _, e := range exp {
		q = q.AndWhere(e)
	}
	var rows []*core.Record
	if err := q.OrderBy("created ASC").All(&rows); err != nil {
		return nil
	}
	sort.SliceStable(rows, func(i, j int) bool { return rowSeq(rows[i]) < rowSeq(rows[j]) })
	return rows
}

func (s *markupSvc) batchRows(game, batch string) []*core.Record {
	return s.rows(dbx.HashExp{"game": game, "batch": batch})
}

// accepted ops of a game, in log order
func (s *markupSvc) accepted(game string) []*core.Record {
	return s.rows(dbx.HashExp{"game": game, "state": "accepted"})
}

func (s *markupSvc) frozen(game string) map[string]string {
	rows, _ := s.app.FindRecordsByFilter(mkFlags, "kind = 'freeze' && key ~ {:p}", "created", 0, 0, dbx.Params{"p": game + ":%"})
	out := map[string]string{}
	for _, r := range rows {
		k := strings.TrimPrefix(r.GetString("key"), game+":")
		if r.GetString("value") == "off" || (!r.GetDateTime("until").IsZero() && r.GetDateTime("until").Time().Before(s.now())) {
			delete(out, k)
		} else {
			out[k] = r.GetString("why")
		}
	}
	return out
}

// state of a game: auto layer + accepted ops (before `before` in log order, 0 = all)
func (s *markupSvc) state(game string, acc []*core.Record, before float64) (*markupState, error) {
	st, err := markupLoadAuto(s.get, game)
	if err != nil {
		return nil, err
	}
	for _, r := range acc {
		if before > 0 && rowSeq(r) >= before {
			break
		}
		st.apply(rowOp(r))
	}
	return st, nil
}

// ---------------------------------------------------------------- field keys, risk, freeze

// mkFieldKey: what an op changes, for supersede and back-and-forth ("" = nothing on a card).
func mkFieldKey(o markupOp) (fine, coarse string) {
	c := o.str("card")
	switch op := o.str("op"); op {
	case "box", "name", "cost", "takes", "ups":
		return c + "|" + op, c + ":" + op
	case "del", "undel":
		return c + "|del", c + ":del"
	case "group":
		return c + "|g|" + o.str("g"), c + ":group"
	case "rule", "unrule":
		return c + "|r|" + o.ruleID(), c + ":rules"
	case "grule", "gunrule":
		return "§" + o.str("g") + "|r|" + o.ruleID(), "§" + o.str("g") + ":rules"
	case "sec", "unsec":
		return "§" + o.str("g"), ""
	case "look":
		return "§look", ""
	case "style":
		return "§style|" + o.str("st"), ""
	case "budget":
		return "§budget|" + strings.ToLower(o.str("unit")), ""
	case "shape":
		return c + "|shape", c + ":box"
	case "add":
		return c + "|add", ""
	}
	return "", ""
}

// mkValue: an op's value without who/when/why, to spot a field going back to an old value.
func mkValue(o markupOp) string {
	p := markupPatchOp(o)
	delete(p, "card")
	delete(p, "page")
	b, _ := json.Marshal(p)
	return string(b)
}

// markupFlips counts returns to an older value (A→B→A is one) in a field's accepted history.
func markupFlips(vals []string) int {
	n := 0
	for i := 2; i < len(vals); i++ {
		if vals[i] == vals[i-1] {
			continue
		}
		for j := i - 2; j >= 0; j-- {
			if vals[j] == vals[i] {
				n++
				break
			}
		}
	}
	return n
}

// markupRisk: labels that lift an action in the feed; they decide nothing.
func markupRisk(ops []markupOp, recentActions int, touchesOthers bool) []string {
	var out []string
	dels := 0
	link := false
	for _, o := range ops {
		if o.str("op") == "del" {
			dels++
		}
		for _, k := range []string{"why", "n", "t", "text"} {
			if mkLinkRe.MatchString(o.str(k)) {
				link = true
			}
		}
		if r, ok := o["rule"].(map[string]any); ok {
			if t, _ := r["t"].(string); mkLinkRe.MatchString(t) {
				link = true
			}
		}
	}
	if dels >= markupRate.MassDel {
		out = append(out, "mass_del")
	}
	if recentActions >= markupRate.FastActions {
		out = append(out, "fast")
	}
	if link {
		out = append(out, "link")
	}
	if touchesOthers {
		out = append(out, "others_accepted")
	}
	return out
}

// ---------------------------------------------------------------- create

type mkResult struct {
	ID    string `json:"id"`  // the client's op id
	SID   string `json:"sid"` // server row id
	State string `json:"state"`
	// on an action's first op: the waiting proposals it closed (cover)
	Covered *mkCovered `json:"covered,omitempty"`
}

// mkCovered: proposals an accepted action closes – the same values (accepted) or other ones (rejected)
type mkCovered struct {
	Accepted int      `json:"accepted"`
	Rejected int      `json:"rejected"`
	IDs      []string `json:"ids,omitempty"` // their first rows (the feed's ids)
}

func (c *mkCovered) add(o *mkCovered) {
	if o == nil {
		return
	}
	c.Accepted += o.Accepted
	c.Rejected += o.Rejected
	c.IDs = append(c.IDs, o.IDs...)
}

type mkErr struct {
	code  int
	msg   string
	retry time.Duration // 429: when to try again (Retry-After)
}

func (e *mkErr) Error() string { return e.msg }

func mkFail(code int, f string, a ...any) *mkErr {
	return &mkErr{code: code, msg: fmt.Sprintf(f, a...)}
}

func (s *markupSvc) protectLevel(game string) string {
	if f := s.flag("protect", game); f != nil {
		return f.GetString("value")
	}
	return "all"
}

func (s *markupSvc) countSince(exp dbx.Expression, coll string, d time.Duration) int {
	since, _ := types.ParseDateTime(s.now().Add(-d))
	n, _ := s.app.CountRecords(coll, exp, dbx.NewExp("created >= {:t}", dbx.Params{"t": since.String()}))
	return int(n)
}

// mkCost: what one action costs against the rate limits – its ops, a big one (a group of 40 cards, a page of
// frames) as 10: by op count it could never fit the guest's 30 / 10 min and would wait in the player's queue
// forever, holding back every edit after it; counted the same way afterwards, or one group ate the whole window
const mkActionCost = 10

func mkCost(ops int) int { return min(ops, mkActionCost) }

// costSince: the cost of the actions made since now-d, and when each of them leaves the window (oldest first)
func (s *markupSvc) costSince(exp dbx.Expression, d time.Duration) (int, []mkSpent) {
	since, _ := types.ParseDateTime(s.now().Add(-d))
	var rows []struct {
		N int    `db:"n"`
		C string `db:"c"`
	}
	_ = s.app.DB().Select("COUNT(*) AS n", "MIN(created) AS c").From(mkEdits).
		Where(exp).AndWhere(dbx.NewExp("created >= {:t}", dbx.Params{"t": since.String()})).
		GroupBy("batch").OrderBy("c ASC").All(&rows)
	used, out := 0, make([]mkSpent, 0, len(rows))
	for _, r := range rows {
		c := mkCost(r.N)
		used += c
		at, _ := types.ParseDateTime(r.C)
		out = append(out, mkSpent{at.Time().Add(d), c})
	}
	return used, out
}

type mkSpent struct {
	free time.Time // leaves the window
	cost int
}

// mkWait: how long until a new action of cost n fits under lim (0 = it fits now)
func (s *markupSvc) mkWait(used int, spent []mkSpent, n, lim int) time.Duration {
	for _, x := range spent {
		if used+n <= lim {
			break
		}
		used -= x.cost
		if used+n <= lim {
			return max(x.free.Sub(s.now()), time.Second)
		}
	}
	if used+n <= lim {
		return 0
	}
	if len(spent) > 0 { // bigger than the whole limit: once the window is empty
		return max(spent[len(spent)-1].free.Sub(s.now()), time.Second)
	}
	return time.Minute
}

// rateOK: guests 30 / 10 min and 200 / day by key and by IP hash; accounts 120 / 10 min – in action cost.
// wait: when the action will fit (for Retry-After), 0 if it fits now.
func (s *markupSvc) rateOK(a mkActor, n int) (bool, time.Duration) {
	if a.Mod {
		return true, 0
	}
	var wait time.Duration
	check := func(exp dbx.Expression, d time.Duration, lim int) {
		used, spent := s.costSince(exp, d)
		if used+n > lim {
			wait = max(wait, s.mkWait(used, spent, n, lim), time.Second)
		}
	}
	if a.User != "" {
		check(a.authorExp(), 10*time.Minute, markupRate.User10m)
	} else {
		for _, exp := range []dbx.Expression{dbx.HashExp{"guest": a.Guest}, dbx.HashExp{"ip_hash": a.IP, "user": ""}} {
			check(exp, 10*time.Minute, markupRate.Guest10m)
			check(exp, 24*time.Hour, markupRate.GuestDay)
		}
	}
	return wait == 0, wait
}

// create takes one request. hold: land as a proposal whatever the level (the night agent's rule from a
// request waits for people; anyone may lower their own edit this way).
func (s *markupSvc) create(game string, a mkActor, ops []markupOp, hold ...bool) ([]mkResult, markupLevel, error) {
	lvl := s.level(a)
	if lvl == mkBlocked {
		return nil, lvl, mkFail(http.StatusForbidden, "your markup edits are blocked by a moderator")
	}
	switch p := s.protectLevel(game); {
	case p == "mods" && lvl != mkMod:
		return nil, lvl, mkFail(http.StatusForbidden, "this game's markup is protected: moderators only")
	case p == "trusted" && lvl != mkMod && lvl != mkTrusted:
		return nil, lvl, mkFail(http.StatusForbidden, "this game's markup is protected: trusted players only")
	}
	// the request's actions (by batch), each at its cost (mkCost)
	cost, per := 0, map[string]int{}
	for _, o := range ops {
		b := o.str("batch")
		if b == "" {
			b = "\x00" + o.str("id")
		}
		per[b]++
	}
	for _, n := range per {
		cost += mkCost(n)
	}
	if ok, wait := s.rateOK(a, cost); !ok {
		e := mkFail(http.StatusTooManyRequests, "too many edits for now, try again later")
		e.retry = wait
		return nil, lvl, e
	}
	acc := s.accepted(game)
	st, err := s.state(game, acc, 0)
	if err != nil {
		return nil, lvl, mkFail(http.StatusNotFound, "no bundle")
	}
	fr := s.frozen(game)
	out := st.game(fr) // what is out now
	// checked against what is out plus the author's own open proposals: a card or group they made a moment ago is
	// there for them (an edit of it waits for it, see waitsFor); without this every follow-up of a newbie's new
	// card or group was refused as "no such card / group"
	ck := out
	if own := s.ownOpen(game, a); len(own) > 0 {
		if st2, err := s.state(game, mkBySeq(acc, own), 0); err == nil {
			ck = st2.game(fr)
		}
	}
	// a player's currency spelled as the game spells it; one still new is a risk label on the sheet. Not for a
	// moderator: their "unit points => Points" respells on purpose.
	extraRisk := map[string][]string{} // an action's first op id → its labels for the sheet
	if lvl != mkMod {
		have := gameUnits(st)
		for _, g := range opsByBatch(ops) {
			var labels []string
			for _, u := range normUnits(g, have) {
				labels = append(labels, "new unit: "+u)
			}
			// a card the action takes out of its groups and puts in none
			gs := map[string]map[string]bool{}
			for _, o := range g {
				if o.str("op") != "group" {
					continue
				}
				id := o.str("card")
				if gs[id] == nil {
					gs[id] = map[string]bool{}
					if c := st.card(id); c != nil {
						for _, x := range c.Gs {
							gs[id][x] = true
						}
					}
				}
				gs[id][o.str("g")] = o["on"] == true
			}
			for id, m := range gs {
				in := false
				for x, v := range m {
					in = in || v && !(st.Groups[x] != nil && st.Groups[x].Rule["tag"] == true) // a tag is not a group
				}
				if nm := []rune(""); !in && st.card(id) != nil && len(labels) < 6 { // the risk field is small
					if nm = []rune(st.card(id).N); len(nm) > 40 {
						nm = append(nm[:39], '…')
					}
					labels = append(labels, "leaves "+string(nm)+" in no group")
				}
			}
			if len(labels) > 0 {
				if !mkIDRe.MatchString(g[0].str("id")) {
					g[0]["id"] = fmt.Sprintf("s%x", markupSeq())
				}
				extraRisk[g[0].str("id")] = labels
			}
		}
	}
	if err := ck.checkMarkupBatch(ops); err != nil {
		return nil, lvl, mkFail(http.StatusBadRequest, "%s", err.Error())
	}
	if lvl != mkMod {
		// nothing new: refused, so it does not wait on the sheet
		same := true
		for _, o := range ops {
			same = same && !mkIsRequest(o.str("op")) && mkNoChange(st, o)
		}
		if same {
			return nil, lvl, mkFail(http.StatusBadRequest, "this changes nothing – the markup already says so")
		}
		// the same change turned down before for this author: refused with the moderator's reason
		if bad := s.turnedDown(game, a, ops); bad != "" {
			return nil, lvl, mkFail(http.StatusConflict, "this edit was turned down before: %s", bad)
		}
	}
	state0, checked0 := markupNewState(lvl)
	if len(hold) > 0 && hold[0] {
		state0, checked0 = "proposed", false
	}

	// one request = actions grouped by the client's batch (an op without one is its own action)
	prefix := markupHash("batch", a.key())[:8] + ":"
	actions := map[string][]markupOp{}
	var order []string
	for _, o := range ops {
		if !mkIDRe.MatchString(o.str("id")) {
			o["id"] = fmt.Sprintf("s%x", markupSeq())
		}
		b := o.str("batch")
		if !mkIDRe.MatchString(b) {
			b = o.str("id")
		}
		b = prefix + b
		delete(o, "batch") // stored in its own field
		if actions[b] == nil {
			order = append(order, b)
		}
		actions[b] = append(actions[b], o)
	}
	recent := len(s.actionsSince(a, 5*time.Minute))
	accBy := map[string]string{} // fine field key → author of its last accepted op
	for _, r := range acc {
		if k, _ := mkFieldKey(rowOp(r)); k != "" {
			accBy[k] = r.GetString("user") + "|" + r.GetString("guest")
		}
	}
	me := a.User + "|" + a.Guest
	if a.User != "" {
		me = a.User + "|"
	}
	col, err := s.app.FindCollectionByNameOrId(mkEdits)
	if err != nil {
		return nil, lvl, mkFail(http.StatusServiceUnavailable, "markup is not set up")
	}
	for _, b := range order {
		if len(s.batchRows(game, b)) > 0 {
			return nil, lvl, mkFail(http.StatusConflict, "this action was already sent")
		}
	}
	var res []mkResult
	moved := false
	for _, b := range order {
		group := actions[b]
		// an action that builds on a card / group not out yet waits as a proposal whatever the level
		state, checked := state0, checked0
		if state == "accepted" && len(out.waitsFor(group)) > 0 {
			state, checked = "proposed", false
		}
		others := false
		for _, o := range group {
			if k, _ := mkFieldKey(o); k != "" && accBy[k] != "" && accBy[k] != me && lvl != mkTrusted && lvl != mkMod {
				others = true
			}
		}
		risk := markupRisk(group, recent, others)
		for _, o := range group {
			risk = append(risk, extraRisk[o.str("id")]...)
		}
		recent++
		var head *core.Record
		err := s.app.RunInTransaction(func(tx core.App) error {
			for _, o := range group {
				o["seq"] = markupSeq()
				r := core.NewRecord(col)
				page, _ := mkNum(o["page"])
				r.Set("game", game)
				r.Set("page", int(page))
				r.Set("card", mkCardCol(o.str("card")))
				r.Set("op", o.str("op"))
				r.Set("data", o)
				r.Set("batch", b)
				r.Set("why", o.str("why"))
				if o["ref"] != nil {
					r.Set("ref", o["ref"])
				}
				r.Set("user", a.User)
				if a.User == "" {
					r.Set("guest", a.Guest)
				}
				r.Set("ip_hash", a.IP)
				r.Set("state", state)
				if checked {
					r.Set("decided_by", a.User)
					r.Set("decided_at", types.NowDateTime())
				}
				if len(risk) > 0 {
					r.Set("risk", risk)
				}
				if err := tx.Save(r); err != nil {
					return err
				}
				if head == nil {
					head = r
				}
				res = append(res, mkResult{ID: o.str("id"), SID: r.Id, State: state})
			}
			return nil
		})
		if err != nil {
			log.Printf("markup: save %s: %v", game, err)
			return res, lvl, mkFail(http.StatusInternalServerError, "save failed")
		}
		if state == "proposed" {
			s.replaceOwn(game, a, head, group)
		}
		if state == "accepted" {
			moved = true
			if c := s.supersede(game, a, head, group); c.Accepted+c.Rejected > 0 {
				for i := len(res) - 1; i >= 0; i-- { // the action's first result
					if res[i].SID == head.Id {
						res[i].Covered = c
						break
					}
				}
			}
			s.afterAccept(game, group, a.User)
			for _, o := range group {
				st.apply(o)
			}
			out = st.game(fr)
		}
	}
	if a.User != "" {
		s.forget(a.User)
	}
	if moved {
		s.release(game, a)
		s.scheduleBake(game, lvl == mkMod)
	}
	return res, lvl, nil
}

// mkUnitKey: a currency's name for matching – case, spaces and a plural "s" left out ("Points" = "point")
func mkUnitKey(u string) string {
	k := strings.Join(strings.Fields(strings.ToLower(u)), " ")
	if len([]rune(k)) > 3 {
		k = strings.TrimSuffix(k, "s")
	}
	return k
}

// gameUnits: the currencies the game uses now (prices, upgrades, rules, the budget), by mkUnitKey → the spelling the
// most cards use
func gameUnits(st *markupState) map[string]string {
	count := map[string]map[string]int{}
	add := func(u any) {
		s, _ := u.(string)
		if s = strings.TrimSpace(s); s == "" {
			return
		}
		k := mkUnitKey(s)
		if count[k] == nil {
			count[k] = map[string]int{}
		}
		count[k][s]++
	}
	price := func(c any) {
		a, _ := c.([]any)
		for _, p := range a {
			if pa, _ := p.([]any); len(pa) == 2 {
				add(pa[1])
			}
		}
	}
	for _, id := range st.cOrder {
		c := st.Cards[id]
		if c == nil || c.Gone {
			continue
		}
		price(c.C)
		for _, x := range c.Ups {
			if u, _ := x.(map[string]any); u != nil {
				price(u["c"])
			}
		}
		for _, r := range c.Rules {
			if m, _ := r.(map[string]any); m != nil {
				add(m["unit"])
			}
		}
	}
	for _, b := range st.Budget {
		add(b["unit"])
	}
	out := map[string]string{}
	for k, spell := range count {
		best, n := "", -1
		for sp, c := range spell {
			if c > n || (c == n && sp < best) {
				best, n = sp, c
			}
		}
		out[k] = best
	}
	return out
}

// normUnits: a player's currency written as the game already writes it ("points", "Point" → "Points"; "E" → "e"), so
// one currency does not split by spelling; returns the currencies still new to the game (the sheet warns of them)
func normUnits(ops []markupOp, have map[string]string) []string {
	var fresh []string
	seen := map[string]bool{}
	fix := func(u any) any {
		s, ok := u.(string)
		if !ok || strings.TrimSpace(s) == "" {
			return u
		}
		if v, ok := have[mkUnitKey(s)]; ok {
			return v
		}
		if k := mkUnitKey(s); !seen[k] {
			seen[k] = true
			fresh = append(fresh, strings.TrimSpace(s))
		}
		return u
	}
	price := func(c any) {
		a, _ := c.([]any)
		for _, p := range a {
			if pa, _ := p.([]any); len(pa) == 2 {
				pa[1] = fix(pa[1])
			}
		}
	}
	for _, o := range ops {
		switch o.str("op") {
		case "cost", "add":
			price(o["c"])
		case "ups":
			if a, _ := o["ups"].([]any); a != nil {
				for _, x := range a {
					if u, _ := x.(map[string]any); u != nil {
						price(u["c"])
					}
				}
			}
		case "rule", "grule":
			if r, _ := o["rule"].(map[string]any); r != nil && r["unit"] != nil {
				r["unit"] = fix(r["unit"])
			}
		case "budget":
			o["unit"] = fix(o["unit"])
		}
	}
	return fresh
}

// mkNoChange: an op that leaves the card as it is ("+3 → +3", a name it has, a group it is in, a twin rule)
func mkNoChange(st *markupState, o markupOp) bool {
	c := st.card(o.str("card"))
	if c == nil {
		return false
	}
	js := func(v any) string {
		if a, ok := v.([]any); ok && len(a) == 0 || v == nil {
			return "[]"
		}
		b, _ := json.Marshal(v)
		return string(b)
	}
	switch o.str("op") {
	case "cost":
		return js(o["c"]) == js(c.C)
	case "name":
		return strings.TrimSpace(o.str("n")) == strings.TrimSpace(c.N)
	case "takes":
		a, _ := mkNum(o["takes"])
		b, _ := mkNum(c.Takes)
		return a == b
	case "box":
		return js(o["b"]) == js(c.B)
	case "ups":
		return js(o["ups"]) == js(c.Ups)
	case "group":
		return contains(c.Gs, o.str("g")) == (o["on"] == true)
	case "del":
		return c.Gone
	case "undel":
		return !c.Gone
	case "rule":
		if r := asMap(o["rule"]); r != nil {
			for _, x := range c.Rules {
				if m, _ := x.(map[string]any); m != nil && (m["id"] == r["id"] && js(m) == js(r) || m["id"] != r["id"] && mkRuleKey(m) == mkRuleKey(r)) {
					return true
				}
			}
		}
	}
	return false
}

// sweepNoops: waiting edits that change nothing on the markup as it is out now (it already says so – often after a
// moderator's markup) close as withdrawn: not the proposer's fault, they only clog the sheet. Run as the desk opens
// a game's queue.
func (s *markupSvc) sweepNoops(game string) int {
	st, err := s.state(game, s.accepted(game), 0)
	if err != nil {
		return 0
	}
	byBatch := map[string][]*core.Record{}
	var order []string
	for _, r := range s.rows(dbx.HashExp{"game": game, "state": "proposed"}) {
		if mkIsRequest(r.GetString("op")) {
			continue
		}
		b := r.GetString("batch")
		if byBatch[b] == nil {
			order = append(order, b)
		}
		byBatch[b] = append(byBatch[b], r)
	}
	n := 0
	for _, b := range order {
		all := true
		for _, r := range byBatch[b] {
			all = all && mkNoChange(st, rowOp(r))
		}
		if all {
			s.setBatchState(byBatch[b], "withdrawn", s.agentID(), "Changes nothing – the markup already says so")
			n++
		}
	}
	return n
}

// mkCardCol: the card id as the `card` column holds it (text, max 160). An auto id is the card's name and may be
// longer; the full id stays in `data`. Without the cut such an edit failed to save (500) and, being "try again
// later" to the client, held the player's whole queue.
func mkCardCol(id string) string {
	if r := []rune(id); len(r) > 160 {
		return string(r[:160])
	}
	return id
}

// ownOpen: the author's proposals in a game, as the author themselves sees them.
func (s *markupSvc) ownOpen(game string, a mkActor) []*core.Record {
	var out []*core.Record
	for _, r := range s.rows(dbx.HashExp{"game": game, "state": "proposed"}, a.authorExp()) {
		if a.owns(r) {
			out = append(out, r)
		}
	}
	return out
}

// mkBySeq joins row lists in log order.
func mkBySeq(lists ...[]*core.Record) []*core.Record {
	var out []*core.Record
	for _, l := range lists {
		out = append(out, l...)
	}
	sort.SliceStable(out, func(i, j int) bool { return rowSeq(out[i]) < rowSeq(out[j]) })
	return out
}

// waits: what an action still waits for before it can go out (cards / groups only its author's proposals make).
func (s *markupSvc) waits(game string, ops []markupOp) []string {
	st, err := s.state(game, s.accepted(game), 0)
	if err != nil {
		return nil
	}
	return st.game(nil).waitsFor(ops)
}

// headAuthor: the author of an action, as an actor (to find their other proposals).
func headAuthor(head *core.Record) mkActor {
	return mkActor{User: head.GetString("user"), Guest: head.GetString("guest")}
}

// release: once an action is out, the author's proposals that waited for it are counted again: one that already
// had the votes to go out goes now. Proposals without votes stay as they are (people still decide them).
func (s *markupSvc) release(game string, a mkActor) {
	if a.User == "" && a.Guest == "" {
		return
	}
	seen := map[string]bool{}
	for _, r := range s.ownOpen(game, a) {
		b := r.GetString("batch")
		if seen[b] {
			continue
		}
		seen[b] = true
		rows := s.batchRows(game, b)
		if len(rows) == 0 || rows[0].GetString("state") != "proposed" {
			continue
		}
		if n, _ := s.app.CountRecords(mkVotes, dbx.HashExp{"edit": rows[0].Id}); n == 0 {
			continue
		}
		_, _ = s.recount(game, rows)
	}
}

func (s *markupSvc) actionsSince(a mkActor, d time.Duration) map[string]bool {
	since, _ := types.ParseDateTime(s.now().Add(-d))
	// only this author's rows (indexed by user / guest), not every edit of the site in the window
	var rows []*core.Record
	_ = s.app.RecordQuery(mkEdits).AndWhere(a.authorExp()).AndWhere(dbx.NewExp("created >= {:t}", dbx.Params{"t": since.String()})).All(&rows)
	out := map[string]bool{}
	for _, r := range rows {
		if a.owns(r) {
			out[r.GetString("batch")] = true
		}
	}
	return out
}

// turnedDown: the reason a moderator gave when this author's same change (field and value) was rejected in this game
// ("" = never) – a refusal did not stop the same player sending it again
func (s *markupSvc) turnedDown(game string, a mkActor, ops []markupOp) string {
	want := map[string]string{}
	for _, o := range ops {
		if k, _ := mkFieldKey(o); k != "" {
			want[k] = mkValue(o)
		}
	}
	if len(want) == 0 {
		return ""
	}
	for _, r := range s.rows(dbx.HashExp{"game": game, "state": "rejected"}, a.authorExp()) {
		if !a.owns(r) || strings.HasPrefix(r.GetString("decided_why"), mkCoveredWhy) {
			continue
		}
		o := rowOp(r)
		if k, _ := mkFieldKey(o); k != "" && want[k] == mkValue(o) {
			if why := r.GetString("decided_why"); why != "" {
				return why
			}
			return "no reason given"
		}
	}
	return ""
}

// replaceOwn: an author's new proposal replaces their own older ones on the same fields (a second version of the
// same price): those are withdrawn, so the sheet shows the latest only
func (s *markupSvc) replaceOwn(game string, a mkActor, head *core.Record, ops []markupOp) {
	keys := map[string]bool{}
	for _, o := range ops {
		if k, _ := mkFieldKey(o); k != "" {
			keys[k] = true
		}
	}
	if len(keys) == 0 {
		return
	}
	byBatch := map[string][]*core.Record{}
	for _, r := range s.ownOpen(game, a) {
		if r.GetString("batch") != head.GetString("batch") {
			byBatch[r.GetString("batch")] = append(byBatch[r.GetString("batch")], r)
		}
	}
	for _, rows := range byBatch {
		all := true
		for _, r := range rows {
			k, _ := mkFieldKey(rowOp(r))
			all = all && k != "" && keys[k]
		}
		if all {
			s.setBatchState(rows, "withdrawn", "", "Replaced by a newer version")
		}
	}
}

// mkCover: a waiting proposal that an action covers – every op of it is on a field the action sets; same = it sets
// them to the action's values.
type mkCover struct {
	Rows []*core.Record
	Same bool
}

// covers: the waiting proposals of a game (`open`: its proposed rows, read once by the caller) that `ops` would close
// (skip: batches already counted).
func mkCovers(open []*core.Record, ops []markupOp, skip map[string]bool) []mkCover {
	val := map[string]string{} // fine field key → the value the action leaves there (its last op wins)
	for _, o := range ops {
		if k, _ := mkFieldKey(o); k != "" {
			val[k] = mkValue(o)
		}
	}
	if len(val) == 0 {
		return nil
	}
	byBatch := map[string][]*core.Record{}
	var order []string
	for _, r := range open {
		b := r.GetString("batch")
		if skip[b] {
			continue
		}
		if byBatch[b] == nil {
			order = append(order, b)
		}
		byBatch[b] = append(byBatch[b], r)
	}
	var out []mkCover
	for _, b := range order {
		all, same := true, true
		for _, r := range byBatch[b] {
			o := rowOp(r)
			k, _ := mkFieldKey(o)
			v, ok := val[k]
			if k == "" || !ok {
				all = false
				break
			}
			if v != mkValue(o) {
				same = false
			}
		}
		if all {
			out = append(out, mkCover{byBatch[b], same})
			if skip != nil {
				skip[b] = true
			}
		}
	}
	return out
}

// supersede: an accepted action of a trusted player / moderator closes the waiting proposals it covers: the same
// values are accepted, others rejected with mkCoveredWhy – decided by the editor, the proposers told.
func (s *markupSvc) supersede(game string, a mkActor, head *core.Record, ops []markupOp) *mkCovered {
	c := &mkCovered{}
	first := ""
	for _, cv := range mkCovers(s.rows(dbx.HashExp{"game": game, "state": "proposed"}), ops, nil) {
		h := cv.Rows[0]
		if cv.Same {
			s.setBatchState(cv.Rows, "accepted", a.User, mkCoveredSame)
			s.notifyHead(h, "accepted", a.User, mkCoveredSame)
			c.Accepted++
		} else {
			s.setBatchState(cv.Rows, "rejected", a.User, mkCoveredWhy)
			s.notifyHead(h, "rejected", a.User, mkCoveredWhy)
			c.Rejected++
		}
		c.IDs = append(c.IDs, h.Id)
		if first == "" {
			first = h.Id
		}
	}
	if first != "" {
		head.Set("supersedes", first)
		_ = s.app.Save(head)
	}
	return c
}

func (s *markupSvc) setBatchState(rows []*core.Record, state, by, why string) {
	now := types.NowDateTime()
	_ = s.app.RunInTransaction(func(tx core.App) error {
		for _, r := range rows {
			r.Set("state", state)
			r.Set("decided_by", by)
			if by != "" || why != "" {
				r.Set("decided_at", now)
			} else {
				r.Set("decided_at", "")
			}
			r.Set("decided_why", why)
			if err := tx.Save(r); err != nil {
				return err
			}
		}
		return nil
	})
	for _, r := range rows {
		if u := r.GetString("user"); u != "" {
			s.forget(u)
		}
	}
}

// afterAccept, once an action of `author` is out: a card field changed back and forth
// markupRate.FlipFreeze times freezes until a moderator looks; players whose accepted edits of the
// same fields it overrides hear about it.
func (s *markupSvc) afterAccept(game string, ops []markupOp, author string) {
	touched := map[string]string{} // fine → coarse
	for _, o := range ops {
		if f, c := mkFieldKey(o); c != "" {
			touched[f] = c
		}
	}
	if len(touched) == 0 {
		return
	}
	hist := map[string][]string{}
	before := map[string]bool{}
	var told []string
	for _, r := range s.rows(dbx.HashExp{"game": game}, dbx.In("state", "accepted", "reverted")) {
		o := rowOp(r)
		f, _ := mkFieldKey(o)
		if touched[f] == "" {
			continue
		}
		hist[f] = append(hist[f], mkValue(o))
		if u := r.GetString("user"); u != "" && u != author && r.GetString("state") == "accepted" && !before[u] && len(told) < 10 {
			before[u] = true
			told = append(told, u)
		}
	}
	s.notify(told, "changed", author, game, "")
	fr := s.frozen(game)
	for f, c := range touched {
		if _, ok := fr[c]; !ok && markupFlips(hist[f]) >= markupRate.FlipFreeze {
			_ = s.setFlag("freeze", game+":"+c, "on", s.agentID(), "changed back and forth, waits for a moderator", time.Time{})
		}
	}
}

// ---------------------------------------------------------------- votes and decisions

func (s *markupSvc) head(game, id string) ([]*core.Record, error) {
	r, err := s.app.FindRecordById(mkEdits, id)
	if err != nil || r.GetString("game") != game {
		return nil, mkFail(http.StatusNotFound, "no such edit")
	}
	rows := s.batchRows(game, r.GetString("batch"))
	if len(rows) == 0 {
		return nil, mkFail(http.StatusNotFound, "no such edit")
	}
	return rows, nil
}

func batchOps(rows []*core.Record) []markupOp {
	out := make([]markupOp, len(rows))
	for i, r := range rows {
		out[i] = rowOp(r)
	}
	return out
}

func (s *markupSvc) vote(game, id string, a mkActor, v int, text string) (string, error) {
	rows, err := s.head(game, id)
	if err != nil {
		return "", err
	}
	head := rows[0]
	if a.owns(head) {
		return "", mkFail(http.StatusForbidden, "you can't vote on your own edit")
	}
	if s.level(a) == mkBlocked {
		return "", mkFail(http.StatusForbidden, "your markup edits are blocked by a moderator")
	}
	text = strings.TrimSpace(markupClean(text))
	if v < -1 || v > 1 || len([]rune(text)) > markupLim.Words {
		return "", mkFail(http.StatusBadRequest, "a vote is -1, 0 or 1; a comment is up to %d characters", markupLim.Words)
	}
	if !a.Mod && s.countSince(a.authorExp(), mkVotes, 10*time.Minute) >= markupRate.Votes10m {
		return "", mkFail(http.StatusTooManyRequests, "too many votes for now, try again later")
	}
	col, err := s.app.FindCollectionByNameOrId(mkVotes)
	if err != nil {
		return "", mkFail(http.StatusServiceUnavailable, "markup is not set up")
	}
	var mine *core.Record
	if a.User != "" {
		mine, _ = s.app.FindFirstRecordByFilter(mkVotes, "edit = {:e} && user = {:u}", dbx.Params{"e": head.Id, "u": a.User})
	} else {
		mine, _ = s.app.FindFirstRecordByFilter(mkVotes, "edit = {:e} && user = '' && guest = {:g}", dbx.Params{"e": head.Id, "g": a.Guest})
	}
	if mine == nil && v == 0 && text == "" {
		return "", mkFail(http.StatusBadRequest, "nothing to say: a vote or a comment")
	}
	if mine == nil {
		mine = core.NewRecord(col)
		mine.Set("edit", head.Id)
		mine.Set("user", a.User)
		if a.User == "" {
			mine.Set("guest", a.Guest)
		}
	}
	mine.Set("ip_hash", a.IP)
	mine.Set("v", v)
	if text != "" {
		mine.Set("text", text)
	}
	if err := s.app.Save(mine); err != nil {
		return "", mkFail(http.StatusInternalServerError, "save failed")
	}
	return s.recount(game, rows)
}

// recount applies markupAfterVotes to an action after a vote.
func (s *markupSvc) recount(game string, rows []*core.Record) (string, error) {
	head := rows[0]
	votes, _ := s.app.FindRecordsByFilter(mkVotes, "edit = {:e}", "created", 0, 0, dbx.Params{"e": head.Id})
	var mv []markupVote
	var strong string // a trusted / mod voter "for", to record as the checker
	for _, v := range votes {
		uid := v.GetString("user")
		l := mkGuest
		if uid != "" {
			l = s.level(s.userActor(uid))
		}
		own := uid != "" && uid == head.GetString("user") || uid == "" && v.GetString("guest") != "" && v.GetString("guest") == head.GetString("guest")
		n := v.GetInt("v")
		mv = append(mv, markupVote{Level: l, V: n, Own: own})
		if !own && n > 0 && (l == mkTrusted || l == mkMod) && strong == "" {
			strong = uid
		}
	}
	state := head.GetString("state")
	checked := !head.GetDateTime("decided_at").IsZero()
	ns, nc, moved := markupAfterVotes(state, checked, mv)
	if ns == state && nc == checked {
		return state, nil
	}
	if ns == "accepted" && state == "proposed" {
		if w := s.waits(game, batchOps(rows)); len(w) > 0 {
			return state, nil // goes out with its votes once what it builds on is out (release)
		}
	}
	switch {
	case ns == "accepted" && nc:
		why := "votes"
		if strong != "" {
			why = "checked"
		}
		s.setBatchState(rows, ns, strong, why)
		if state == "proposed" {
			s.afterAccept(game, batchOps(rows), head.GetString("user"))
			s.notifyHead(head, "accepted", strong, "")
			defer s.release(game, headAuthor(head))
		}
	case ns == "rejected":
		s.setBatchState(rows, ns, "", "votes against")
		s.notifyHead(head, "rejected", "", "votes against")
	case ns == "proposed":
		s.setBatchState(rows, ns, "", "")
		rows[0].Set("decided_why", "held back by a vote against")
		_ = s.app.Save(rows[0])
	}
	if moved {
		s.scheduleBake(game, false)
	}
	return ns, nil
}

func (s *markupSvc) withdraw(game, id string, a mkActor) (string, error) {
	rows, err := s.head(game, id)
	if err != nil {
		return "", err
	}
	head := rows[0]
	if !a.owns(head) {
		return "", mkFail(http.StatusForbidden, "only the author can take an edit back")
	}
	st := head.GetString("state")
	unchecked := st == "accepted" && head.GetDateTime("decided_at").IsZero()
	if st != "proposed" && !unchecked {
		return "", mkFail(http.StatusConflict, "this edit is already decided")
	}
	s.setBatchState(rows, "withdrawn", "", "")
	if unchecked {
		s.scheduleBake(game, false)
	}
	return "withdrawn", nil
}

// decide: a moderator accepts / rejects (an accepted edit is reverted); a trusted player only
// lets a proposal out, checks an unchecked edit, or holds an unchecked one back.
func (s *markupSvc) decide(game, id string, a mkActor, accept bool, why string) (string, error) {
	rows, err := s.head(game, id)
	if err != nil {
		return "", err
	}
	head := rows[0]
	lvl := s.level(a)
	if lvl != mkMod && lvl != mkTrusted {
		return "", mkFail(http.StatusForbidden, "only trusted players and moderators decide")
	}
	if a.owns(head) && lvl != mkMod {
		return "", mkFail(http.StatusForbidden, "you can't decide your own edit")
	}
	why = strings.TrimSpace(markupClean(why))
	if len([]rune(why)) > 300 || (!accept && why == "") {
		return "", mkFail(http.StatusBadRequest, "a reason (1–300 characters) is needed to turn an edit down")
	}
	st := head.GetString("state")
	checked := !head.GetDateTime("decided_at").IsZero()
	var ns string
	switch {
	case accept && lvl == mkMod && st != "accepted" && st != "withdrawn",
		accept && st == "proposed",
		accept && st == "accepted" && !checked:
		ns = "accepted"
	case !accept && lvl == mkMod && st == "proposed",
		// a request (ask / mech) is words, not markup: a trusted player may close it as "can't be done"
		!accept && lvl == mkTrusted && st == "proposed" && mkIsRequest(head.GetString("op")):
		ns = "rejected"
	case !accept && lvl == mkMod && st == "accepted":
		ns = "reverted"
	case !accept && lvl == mkTrusted && st == "accepted" && !checked:
		ns = "proposed"
	default:
		return "", mkFail(http.StatusConflict, "nothing to decide here (%s)", st)
	}
	if ns == "accepted" && st != "accepted" {
		if w := s.waits(game, batchOps(rows)); len(w) > 0 {
			return "", mkFail(http.StatusConflict, "this edit builds on %s that is not out yet – let the edit that makes it out first (or turn this one down)", strings.Join(w, ", "))
		}
	}
	if ns == "proposed" {
		s.setBatchState(rows, ns, "", "")
		rows[0].Set("decided_why", why)
		_ = s.app.Save(rows[0])
	} else {
		s.setBatchState(rows, ns, a.User, why)
	}
	switch ns {
	case "accepted":
		if st != "accepted" {
			s.afterAccept(game, batchOps(rows), head.GetString("user"))
			s.notifyHead(head, "accepted", a.User, why)
			defer s.release(game, headAuthor(head))
		}
	case "rejected", "reverted":
		s.notifyHead(head, "rejected", a.User, why)
	}
	if st != ns && (st == "accepted" || ns == "accepted") {
		s.scheduleBake(game, lvl == mkMod)
	}
	return ns, nil
}

// rollback: every edit of one participant (in this game or site-wide) → reverted / rejected.
// The participant is a user id, or the author of an edit (how a moderator points at a guest).
func (s *markupSvc) rollback(game string, a mkActor, user, edit, why string, site bool) (int, error) {
	if !a.Mod {
		return 0, mkFail(http.StatusForbidden, "moderators only")
	}
	why = strings.TrimSpace(markupClean(why))
	if why == "" || len([]rune(why)) > 300 {
		return 0, mkFail(http.StatusBadRequest, "a reason (1–300 characters) is needed")
	}
	var who dbx.Expression
	switch {
	case user != "":
		who = dbx.HashExp{"user": user}
	case edit != "":
		r, err := s.app.FindRecordById(mkEdits, edit)
		if err != nil {
			return 0, mkFail(http.StatusNotFound, "no such edit")
		}
		if u := r.GetString("user"); u != "" {
			who = dbx.HashExp{"user": u}
		} else {
			who = dbx.HashExp{"user": "", "guest": r.GetString("guest")}
		}
	default:
		return 0, mkFail(http.StatusBadRequest, "user or edit is needed")
	}
	exp := []dbx.Expression{who, dbx.In("state", "accepted", "proposed")}
	if !site {
		exp = append(exp, dbx.HashExp{"game": game})
	}
	rows := s.rows(exp...)
	games := map[string]bool{}
	n := 0
	_ = s.app.RunInTransaction(func(tx core.App) error {
		now := types.NowDateTime()
		for _, r := range rows {
			ns := "rejected"
			if r.GetString("state") == "accepted" {
				ns = "reverted"
				games[r.GetString("game")] = true
			}
			r.Set("state", ns)
			r.Set("decided_by", a.User)
			r.Set("decided_at", now)
			r.Set("decided_why", why)
			if tx.Save(r) == nil {
				n++
			}
		}
		return nil
	})
	if user != "" {
		s.forget(user)
	}
	for g := range games {
		s.scheduleBake(g, true)
	}
	return n, nil
}

// blockAuthor: the author of an edit (or a user) may not edit markup for `days` (blocked() reads the flag). A guest
// is blocked by its browser key and by its address, as a guest can make a new key at will.
func (s *markupSvc) blockAuthor(a mkActor, user, edit, why string, days int) (string, error) {
	var keys []string
	switch {
	case user != "":
		keys = []string{user}
	case edit != "":
		r, err := s.app.FindRecordById(mkEdits, edit)
		if err != nil {
			return "", mkFail(http.StatusNotFound, "no such edit")
		}
		if u := r.GetString("user"); u != "" {
			keys = []string{u}
		} else {
			keys = []string{r.GetString("guest"), r.GetString("ip_hash")}
		}
	}
	until := s.now().Add(time.Duration(days) * 24 * time.Hour)
	for _, k := range keys {
		if k == "" {
			continue
		}
		if err := s.setFlag("block", k, "block", a.User, strings.TrimSpace(markupClean(why)), until); err != nil {
			return "", mkFail(http.StatusInternalServerError, "cannot block")
		}
		if !strings.Contains(k, ":") {
			s.forget(k)
		}
	}
	return until.UTC().Format(time.RFC3339), nil
}

var mkNotifyTitle = map[string]string{
	"accepted": "Your markup is out",
	"rejected": "Your markup was turned down",
	"changed":  "Someone changed a card after your markup",
}

func (s *markupSvc) notifyHead(head *core.Record, kind, actor, why string) {
	if u := head.GetString("user"); u != "" && u != actor {
		s.notify([]string{u}, kind, actor, head.GetString("game"), why)
	}
}

// notify: a bell row (notifications.type markup_<kind>, linked to the catalogue game) and a web push.
func (s *markupSvc) notify(uids []string, kind, actor, game, why string) {
	uids = s.listening(uids)
	if len(uids) == 0 {
		return
	}
	gameID, page := "", ""
	if d, _, err := s.store.get(game + "/manifest.json"); err == nil {
		var m struct {
			Game    string `json:"game"`
			Card    string `json:"card"`    // a version's bundle (key = variant id): the card it belongs to
			Version string `json:"version"` // ...and the version label (/game/<card>?v=<label>)
		}
		_ = json.Unmarshal(d, &m)
		gameID = m.Game
		if m.Card != "" {
			gameID, page = m.Card, "?v="+url.QueryEscape(m.Version)
		}
	}
	// One unread bell row per player, game and kind: a moderator going through 90 edits of one
	// player must not ring 90 times. The push goes only with a new row.
	fresh := uids[:0:0]
	for _, u := range uids {
		if s.bell == nil || s.bell(u, "markup_"+kind, actor, gameID) {
			fresh = append(fresh, u)
		}
	}
	if s.push != nil && len(fresh) > 0 {
		body := "Markup of " + game
		if why != "" {
			body += ": " + why
		}
		link := "/"
		if gameID != "" {
			link = "/game/" + gameID + page
		}
		go s.push(fresh, mkNotifyTitle[kind], body, link)
	}
}

// listening drops players who switched markup notifications off (users.notify_off holds "markup").
func (s *markupSvc) listening(uids []string) []string {
	out := uids[:0:0]
	for _, u := range uids {
		rec, err := s.app.FindRecordById("users", u)
		if err != nil {
			continue
		}
		var off []string
		_ = rec.UnmarshalJSONField("notify_off", &off)
		if !contains(off, "markup") {
			out = append(out, u)
		}
	}
	return out
}

var mkBellMu sync.Mutex

// mkBellSave: an unread row of this kind about this game is moved to the top (newest actor and time)
// instead of a new one; older unread twins (from before the merge) are folded into it. A game id that
// is not a catalogue card is dropped, not fatal. True = a new row was written.
func mkBellSave(app core.App, uid, ntype, actor, game string) bool {
	coll, err := app.FindCollectionByNameOrId("notifications")
	if err != nil {
		return false
	}
	mkBellMu.Lock()
	defer mkBellMu.Unlock()
	open, _ := app.FindRecordsByFilter("notifications",
		"recipient = {:u} && type = {:t} && game = {:g} && read = false", "-created", 0, 0,
		dbx.Params{"u": uid, "t": ntype, "g": game})
	if len(open) > 0 {
		n := open[0]
		n.Set("actor", actor)
		n.SetRaw("created", types.NowDateTime()) // Set() is a no-op on an autodate field
		if err := app.Save(n); err != nil {
			log.Printf("markup: bell %s for %s: %v", ntype, uid, err)
		}
		for _, old := range open[1:] {
			_ = app.Delete(old)
		}
		return false
	}
	n := core.NewRecord(coll)
	n.Set("recipient", uid)
	n.Set("type", ntype)
	n.Set("actor", actor)
	n.Set("game", game)
	n.Set("read", false)
	if err := app.Save(n); err != nil && game != "" {
		n.Set("game", "")
		err = app.Save(n)
		if err != nil {
			log.Printf("markup: bell %s for %s: %v", ntype, uid, err)
			return false
		}
	} else if err != nil {
		log.Printf("markup: bell %s for %s: %v", ntype, uid, err)
		return false
	}
	return true
}

// ---------------------------------------------------------------- bake

// scheduleBake: at once for a moderator's decision / rollback, otherwise at most every BakeEvery per game.
func (s *markupSvc) scheduleBake(game string, now bool) {
	if s.inline || now {
		if _, _, err := s.bake(game); err != nil {
			log.Printf("markup: bake %s: %v", game, err)
		}
		return
	}
	v, _ := s.bakes.LoadOrStore(game, &mkBakeSlot{})
	slot := v.(*mkBakeSlot)
	slot.mu.Lock()
	defer slot.mu.Unlock()
	if slot.pending {
		return
	}
	slot.pending = true
	wait := markupRate.BakeEvery - time.Since(slot.last)
	if wait < 0 {
		wait = 0
	}
	time.AfterFunc(wait, func() {
		slot.mu.Lock()
		slot.pending, slot.last = false, time.Now()
		slot.mu.Unlock()
		if _, _, err := s.bake(game); err != nil {
			log.Printf("markup: bake %s: %v", game, err)
		}
	})
}

type mkCredit struct {
	User string `json:"user"`
	Name string `json:"name"`
	N    int    `json:"n"`
}

// credits: accepted actions per account (guests are not named).
func (s *markupSvc) credits(acc []*core.Record) []mkCredit {
	n := map[string]map[string]bool{}
	for _, r := range acc {
		u := r.GetString("user")
		if u == "" {
			continue
		}
		if n[u] == nil {
			n[u] = map[string]bool{}
		}
		n[u][r.GetString("batch")] = true
	}
	out := []mkCredit{}
	for u, b := range n {
		name := ""
		if rec, err := s.app.FindRecordById("users", u); err == nil {
			name = rec.GetString("username")
		}
		out = append(out, mkCredit{u, name, len(b)})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].N > out[j].N || out[i].N == out[j].N && out[i].Name < out[j].Name })
	return out
}

// bake: accepted ops → fold → files/patch.<hash>.json → manifest "patch" → purge the manifest.
// Unchanged content touches nothing. Returns the file name ("" = no patch) and whether it changed.
func (s *markupSvc) bake(game string) (string, bool, error) {
	mu := staticLock(game)
	mu.Lock()
	defer mu.Unlock()
	acc := s.accepted(game)
	mdata, _, err := s.store.get(game + "/manifest.json")
	if err != nil {
		return "", false, err
	}
	var m map[string]any
	if err := json.Unmarshal(mdata, &m); err != nil {
		return "", false, err
	}
	cur, _ := m["patch"].(string)
	name := ""
	if len(acc) > 0 {
		ops := make([]markupOp, len(acc))
		batches := map[string]bool{} // batch → checked
		for i, r := range acc {
			ops[i] = rowOp(r)
			batches[r.GetString("batch")] = !r.GetDateTime("decided_at").IsZero()
		}
		checked := 0
		for _, c := range batches {
			if c {
				checked++
			}
		}
		// checked / unchecked actions: the client's "rules by trust" look dims only a checked game
		data, _ := json.Marshal(map[string]any{"v": 1, "rev": len(batches), "ops": foldMarkupOps(ops), "credits": s.credits(acc),
			"checked": checked, "unchecked": len(batches) - checked})
		sum := sha1.Sum(data)
		name = "patch." + hex.EncodeToString(sum[:])[:8] + ".json"
		if name == cur {
			return name, false, nil
		}
		if err := s.store.put(game+"/files/"+name, data, "application/json"); err != nil {
			return "", false, err
		}
	} else if cur == "" {
		return "", false, nil
	}
	if name == "" {
		m["patch"] = nil
	} else {
		m["patch"] = name
	}
	out, _ := json.Marshal(m)
	s.mans.Delete(game + "/manifest.json")
	if err := s.store.put(game+"/manifest.json", out, "application/json"); err != nil {
		return "", false, err
	}
	if s.purge != nil {
		s.purge(game)
	}
	return name, true, nil
}

// ---------------------------------------------------------------- feed

type mkNote struct {
	By    string `json:"by"`
	Guest bool   `json:"guest,omitempty"`
	V     int    `json:"v"`
	Text  string `json:"text,omitempty"`
	At    string `json:"at"`
}

// mkRow: one action as the Edits panel shows it (TZ §8.3).
type mkRow struct {
	ID       string     `json:"id"` // head row: vote / decide / withdraw use it
	Game     string     `json:"game"`
	Op       markupOp   `json:"op"`
	More     []markupOp `json:"more,omitempty"`
	Was      *mkCard    `json:"was"`            // the card before the action (null for a new card / group op)
	WasG     markupOp   `json:"wasG,omitempty"` // the group before a sec / unsec, shaped as MkGroup
	State    string     `json:"state"`
	Checked  bool       `json:"checked"`
	Mine     bool       `json:"mine"`
	By       string     `json:"by"`
	ByID     string     `json:"byId,omitempty"` // account id (moderators roll back by it)
	Guest    bool       `json:"guest,omitempty"`
	Up       int        `json:"up"`
	Down     int        `json:"down"`
	GuestUp  int        `json:"gup"`
	GuestDn  int        `json:"gdown"`
	My       *int       `json:"my"`
	Notes    []mkNote   `json:"notes,omitempty"`
	Why      string     `json:"why"`
	At       string     `json:"at"`
	Decided  string     `json:"decided,omitempty"`
	DecidedW string     `json:"decidedWhy,omitempty"`
	Risk     []string   `json:"risk,omitempty"`
	// the cards the action names (its cards, the cards its rules point at) as they were: name, the agent desk's
	// number, page and frame – a group of 36 cards or a rule's target can be judged without the page
	Refs map[string]mkRef `json:"refs,omitempty"`
}

type mkRef struct {
	N    string `json:"n"`
	No   int    `json:"no"`
	Page int    `json:"page"`
	B    []any  `json:"b"`
	G    bool   `json:"g,omitempty"` // a group: No is its g-number
}

func (s *markupSvc) username(cache map[string]string, uid string) string {
	if uid == "" {
		return ""
	}
	if n, ok := cache[uid]; ok {
		return n
	}
	n := ""
	if u, err := s.app.FindRecordById("users", uid); err == nil {
		n = u.GetString("username")
	}
	cache[uid] = n
	return n
}

// mkFeedQ: what a feed shows. Kind "ask" = requests only (ask / mech), "edit" = no requests. Old = oldest first
// (the queue of what waits longest, with no night agent to sweep it); Cursor = "created" of the last row seen.
// User = one participant's account (the desk's "edits by X"); Mine = the viewer's own, a guest's by its key.
type mkFeedQ struct {
	State, Card, Kind, Cursor, User string
	Old, Mine                       bool
	IDs                             []any // only these actions (their first rows' ids): a player's borrowed edits
}

func feedQ(q url.Values) mkFeedQ {
	return mkFeedQ{State: q.Get("state"), Card: q.Get("card"), Kind: q.Get("kind"), Cursor: q.Get("cursor"),
		User: q.Get("user"), Old: q.Get("order") == "old", Mine: q.Get("mine") == "1", IDs: feedIDs(q.Get("ids"))}
}

// ids=a,b,c → at most one page of record ids; anything else in the list is dropped
func feedIDs(v string) []any {
	var out []any
	for _, id := range strings.Split(v, ",") {
		if len(out) >= mkPage {
			break
		}
		if len(id) == 15 && strings.Trim(id, "abcdefghijklmnopqrstuvwxyz0123456789") == "" {
			out = append(out, id)
		}
	}
	return out
}

// feedWhere: the feed's filters (all but the cursor); false = nothing can match.
func (s *markupSvc) feedWhere(game string, f mkFeedQ, viewer mkActor) ([]dbx.Expression, bool) {
	var c []dbx.Expression
	if game != "" {
		c = append(c, dbx.HashExp{"game": game})
	}
	if f.State != "" {
		c = append(c, dbx.HashExp{"state": f.State})
	}
	if f.Card != "" {
		c = append(c, dbx.HashExp{"card": mkCardCol(f.Card)})
	}
	if f.User != "" {
		c = append(c, dbx.HashExp{"user": f.User})
	}
	if len(f.IDs) > 0 {
		c = append(c, dbx.In("id", f.IDs...))
	}
	if f.Mine {
		switch {
		case viewer.User != "":
			c = append(c, dbx.HashExp{"user": viewer.User})
		case viewer.Guest != "":
			c = append(c, dbx.HashExp{"user": "", "guest": viewer.Guest})
		default:
			return nil, false
		}
	}
	switch f.Kind {
	case "ask":
		c = append(c, dbx.In("op", "ask", "mech"))
	case "edit":
		c = append(c, dbx.NotIn("op", "ask", "mech"))
	}
	return c, true
}

// feedCount: how many actions the feed holds in all (its pages together), and of a game's edits how many the
// viewer has decided – the desks' exact counters (a page of 50 said "14+", then "64+")
func (s *markupSvc) feedCount(game string, f mkFeedQ, viewer mkActor) (total, done int) {
	if conds, ok := s.feedWhere(game, f, viewer); ok {
		q := s.app.DB().Select("COUNT(DISTINCT batch)").From(mkEdits)
		for _, c := range conds {
			q = q.AndWhere(c)
		}
		_ = q.Row(&total)
	}
	if game != "" && viewer.User != "" {
		q := s.app.DB().Select("COUNT(DISTINCT batch)").From(mkEdits).
			Where(dbx.HashExp{"game": game, "decided_by": viewer.User}).AndWhere(dbx.NotIn("state", "proposed")).
			AndWhere(dbx.Not(dbx.HashExp{"user": viewer.User})) // not the viewer's own edits (checked when sent)
		if f.Kind == "edit" {
			q = q.AndWhere(dbx.NotIn("op", "ask", "mech"))
		}
		_ = q.Row(&done)
	}
	return total, done
}

// feed: actions newest first (or oldest, f.Old); game "" = the whole site.
func (s *markupSvc) feed(game string, f mkFeedQ, viewer mkActor) ([]mkRow, string) {
	order, cmp := "c DESC", "<"
	if f.Old {
		order, cmp = "c ASC", ">"
	}
	conds, ok := s.feedWhere(game, f, viewer)
	if !ok {
		return []mkRow{}, ""
	}
	q := s.app.DB().Select("game", "batch", "MAX(created) AS c").From(mkEdits).GroupBy("game", "batch").OrderBy(order).Limit(mkPage)
	for _, c := range conds {
		q = q.AndWhere(c)
	}
	if f.Cursor != "" {
		q = q.AndHaving(dbx.NewExp("MAX(created) "+cmp+" {:c}", dbx.Params{"c": f.Cursor}))
	}
	var keys []struct {
		Game  string `db:"game"`
		Batch string `db:"batch"`
		C     string `db:"c"`
	}
	if err := q.All(&keys); err != nil || len(keys) == 0 {
		return []mkRow{}, ""
	}
	names := map[string]string{}
	out := make([]mkRow, 0, len(keys))
	type pending struct {
		row  int
		seq  float64
		head markupOp
	}
	perGame := map[string][]pending{}
	// two queries for the whole page instead of two per action: the rows of every batch, then every vote
	bids := make([]any, 0, len(keys))
	for _, k := range keys {
		bids = append(bids, k.Batch)
	}
	byBatch := map[string][]*core.Record{}
	for _, r := range s.rows(dbx.In("batch", bids...)) {
		k := r.GetString("game") + "|" + r.GetString("batch")
		byBatch[k] = append(byBatch[k], r)
	}
	heads := make([]any, 0, len(keys))
	for _, k := range keys {
		if rows := byBatch[k.Game+"|"+k.Batch]; len(rows) > 0 {
			heads = append(heads, rows[0].Id)
		}
	}
	byHead := map[string][]*core.Record{}
	if len(heads) > 0 {
		var votes []*core.Record
		_ = s.app.RecordQuery(mkVotes).AndWhere(dbx.In("edit", heads...)).OrderBy("created ASC").All(&votes)
		for _, v := range votes {
			byHead[v.GetString("edit")] = append(byHead[v.GetString("edit")], v)
		}
	}
	for _, k := range keys {
		rows := byBatch[k.Game+"|"+k.Batch]
		if len(rows) == 0 {
			continue
		}
		head := rows[0]
		ops := batchOps(rows)
		row := mkRow{ID: head.Id, Game: k.Game, Op: ops[0], More: ops[1:], State: head.GetString("state"),
			Checked: !head.GetDateTime("decided_at").IsZero(), Mine: viewer.owns(head),
			Why: head.GetString("why"), At: head.GetString("created"), DecidedW: head.GetString("decided_why")}
		if u := head.GetString("user"); u != "" {
			row.By, row.ByID = s.username(names, u), u
		} else {
			row.By, row.Guest = "guest", true
		}
		if d := head.GetString("decided_by"); d != "" {
			row.Decided = s.username(names, d)
		}
		_ = head.UnmarshalJSONField("risk", &row.Risk)
		for _, v := range byHead[head.Id] {
			n, uid := v.GetInt("v"), v.GetString("user")
			guest := uid == ""
			switch {
			case n > 0 && guest:
				row.GuestUp++
			case n < 0 && guest:
				row.GuestDn++
			case n > 0:
				row.Up++
			case n < 0:
				row.Down++
			}
			if viewer.owns(v) {
				x := n
				row.My = &x
			}
			if t := v.GetString("text"); t != "" {
				by := "guest"
				if !guest {
					by = s.username(names, uid)
				}
				row.Notes = append(row.Notes, mkNote{By: by, Guest: guest, V: n, Text: t, At: v.GetString("created")})
			}
		}
		perGame[k.Game] = append(perGame[k.Game], pending{len(out), rowSeq(head), ops[0]})
		out = append(out, row)
	}
	// before: auto + accepted ops earlier in the log, one replay per game
	for g, list := range perGame {
		st, err := s.state(g, nil, 0)
		if err != nil {
			continue
		}
		sort.Slice(list, func(i, j int) bool { return list[i].seq < list[j].seq })
		acc := s.accepted(g)
		ai := 0
		// a waiting edit is judged against the markup as it is out now (later accepted edits and the moderators'
		// markup included), not as it was when the edit was sent
		var now *markupState
		for _, p := range list {
			if out[p.row].State == "proposed" && now == nil {
				if x, err := s.state(g, acc, 0); err == nil {
					now = x
				}
			}
		}
		for _, p := range list {
			for ; ai < len(acc) && rowSeq(acc[ai]) < p.seq; ai++ {
				st.apply(rowOp(acc[ai]))
			}
			st := st
			if out[p.row].State == "proposed" && now != nil {
				st = now
			}
			switch p.head.str("op") {
			case "sec", "unsec", "grule", "gunrule":
				if g := st.groupBefore(p.head.str("g")); g != nil {
					out[p.row].WasG = g
				}
			case "add", "look", "style", "budget":
			case "group": // a card joins / leaves a group: the card, and the group with its cards
				out[p.row].Was = st.card(p.head.str("card"))
				if g := st.groupBefore(p.head.str("g")); g != nil {
					out[p.row].WasG = g
				}
			default:
				out[p.row].Was = st.card(p.head.str("card"))
			}
			out[p.row].Refs = st.refsOf(append([]markupOp{out[p.row].Op}, out[p.row].More...))
		}
	}
	next := ""
	if len(keys) == mkPage {
		next = keys[len(keys)-1].C
	}
	return out, next
}

// ---------------------------------------------------------------- routes

func mkReply(e *core.RequestEvent, err error) error {
	var me *mkErr
	if errors.As(err, &me) {
		if me.retry > 0 {
			sec := int(math.Ceil(me.retry.Seconds()))
			e.Response.Header().Set("Retry-After", strconv.Itoa(sec))
			return e.JSON(me.code, map[string]any{"error": me.msg, "retry": sec})
		}
		return e.JSON(me.code, map[string]string{"error": me.msg})
	}
	return e.JSON(http.StatusBadRequest, map[string]string{"error": err.Error()})
}

func mkBody(e *core.RequestEvent, v any) error {
	data, err := io.ReadAll(io.LimitReader(e.Request.Body, mkMaxBody+1))
	if err != nil || len(data) > mkMaxBody {
		return mkFail(http.StatusRequestEntityTooLarge, "request too large")
	}
	if err := json.Unmarshal(data, v); err != nil {
		return mkFail(http.StatusBadRequest, "bad JSON")
	}
	return nil
}

func registerStaticMarkupRoutes(app core.App, se *core.ServeEvent, store staticStore) {
	s := newMarkupSvc(app, store)
	// every route: the collections exist and the key is a bundle key
	guard := func(fn func(e *core.RequestEvent, key string) error) func(*core.RequestEvent) error {
		return func(e *core.RequestEvent) error {
			key := e.Request.PathValue("key")
			if key != "" && !staticKeyRe.MatchString(key) {
				return e.JSON(http.StatusNotFound, map[string]string{"error": "not found"})
			}
			if !s.ready() {
				return e.JSON(http.StatusServiceUnavailable, map[string]string{"error": "markup is not set up"})
			}
			e.Response.Header().Set("Cache-Control", "no-store")
			return fn(e, key)
		}
	}
	modOnly := func(fn func(*core.RequestEvent) error) func(*core.RequestEvent, string) error {
		return func(e *core.RequestEvent, _ string) error { return requirePerm(permMarkup, fn)(e) }
	}
	viewer := func(e *core.RequestEvent) mkActor {
		a, _ := s.actorOf(e, "")
		return a
	}

	se.Router.GET("/api/static/{key}/markup/edits", guard(func(e *core.RequestEvent, key string) error {
		q := e.Request.URL.Query()
		f := feedQ(q)
		// count=1: also the whole feed's size and how many of its kind the viewer decided here; count=only: just those
		if q.Get("count") == "only" {
			total, done := s.feedCount(key, f, viewer(e))
			return e.JSON(http.StatusOK, map[string]any{"items": []mkRow{}, "next": "", "total": total, "done": done})
		}
		swept := 0
		if q.Get("count") == "1" && f.State == "proposed" && f.Cursor == "" {
			swept = s.sweepNoops(key) // the desk opens the queue: edits that change nothing go first
		}
		rows, next := s.feed(key, f, viewer(e))
		out := map[string]any{"items": rows, "next": next}
		if q.Get("count") == "1" {
			out["total"], out["done"] = s.feedCount(key, f, viewer(e))
			if swept > 0 {
				out["swept"] = swept
			}
		}
		return e.JSON(http.StatusOK, out)
	}))

	se.Router.GET("/api/custom/markup/feed", guard(func(e *core.RequestEvent, _ string) error {
		q := e.Request.URL.Query()
		f := feedQ(q)
		f.Card = ""
		rows, next := s.feed("", f, viewer(e))
		return e.JSON(http.StatusOK, map[string]any{"items": rows, "next": next})
	}))

	se.Router.POST("/api/static/{key}/markup/edits", guard(func(e *core.RequestEvent, key string) error {
		var req struct {
			Ops   json.RawMessage `json:"ops"`
			Guest string          `json:"guest"`
			Hold  bool            `json:"hold"`
		}
		if err := mkBody(e, &req); err != nil {
			return mkReply(e, err)
		}
		a, err := s.actorOf(e, req.Guest)
		if err != nil {
			return mkReply(e, mkFail(http.StatusUnauthorized, "%s", err.Error()))
		}
		ops, err := parseMarkupOps(req.Ops)
		if err != nil {
			return mkReply(e, err)
		}
		res, lvl, err := s.create(key, a, ops, req.Hold)
		if err != nil {
			return mkReply(e, err)
		}
		return e.JSON(http.StatusOK, map[string]any{"items": res, "level": lvl})
	}))

	se.Router.POST("/api/static/{key}/markup/edits/{id}/vote", guard(func(e *core.RequestEvent, key string) error {
		var req struct {
			V     int    `json:"v"`
			Text  string `json:"text"`
			Guest string `json:"guest"`
		}
		if err := mkBody(e, &req); err != nil {
			return mkReply(e, err)
		}
		a, err := s.actorOf(e, req.Guest)
		if err != nil {
			return mkReply(e, mkFail(http.StatusUnauthorized, "%s", err.Error()))
		}
		st, err := s.vote(key, e.Request.PathValue("id"), a, req.V, req.Text)
		if err != nil {
			return mkReply(e, err)
		}
		return e.JSON(http.StatusOK, map[string]any{"state": st})
	}))

	se.Router.POST("/api/static/{key}/markup/edits/{id}/withdraw", guard(func(e *core.RequestEvent, key string) error {
		var req struct {
			Guest string `json:"guest"`
		}
		_ = mkBody(e, &req)
		a, err := s.actorOf(e, req.Guest)
		if err != nil {
			return mkReply(e, mkFail(http.StatusUnauthorized, "%s", err.Error()))
		}
		st, err := s.withdraw(key, e.Request.PathValue("id"), a)
		if err != nil {
			return mkReply(e, err)
		}
		return e.JSON(http.StatusOK, map[string]any{"state": st})
	}))

	se.Router.POST("/api/static/{key}/markup/edits/{id}/decide", guard(func(e *core.RequestEvent, key string) error {
		var req struct {
			Accept bool   `json:"accept"`
			Why    string `json:"why"`
		}
		if err := mkBody(e, &req); err != nil {
			return mkReply(e, err)
		}
		if e.Auth == nil {
			return mkReply(e, mkFail(http.StatusUnauthorized, "sign in"))
		}
		a, err := s.actorOf(e, "")
		if err != nil {
			return mkReply(e, err)
		}
		st, err := s.decide(key, e.Request.PathValue("id"), a, req.Accept, req.Why)
		if err != nil {
			return mkReply(e, err)
		}
		if a.Mod {
			logModAction(app, e, modAction{Action: "markup.decide", Target: key + ":" + e.Request.PathValue("id"), After: st, Reversible: true, Note: req.Why})
		}
		return e.JSON(http.StatusOK, map[string]any{"state": st})
	}))

	se.Router.POST("/api/static/{key}/markup/rollback", guard(modOnly(func(e *core.RequestEvent) error {
		key := e.Request.PathValue("key")
		var req struct {
			User string `json:"user"`
			Edit string `json:"edit"`
			Why  string `json:"why"`
			Site bool   `json:"site"`
			// spam / ads / vandalism: the author also loses markup edits for this many days (1–30, 0 = no block)
			BlockDays int `json:"block_days"`
		}
		if err := mkBody(e, &req); err != nil {
			return mkReply(e, err)
		}
		if req.BlockDays < 0 || req.BlockDays > 30 {
			return mkReply(e, mkFail(http.StatusBadRequest, "a block is 1–30 days"))
		}
		a, err := s.actorOf(e, "")
		if err != nil {
			return mkReply(e, err)
		}
		n, err := s.rollback(key, a, req.User, req.Edit, req.Why, req.Site)
		if err != nil {
			return mkReply(e, err)
		}
		out := map[string]any{"changed": n}
		if req.BlockDays > 0 {
			until, err := s.blockAuthor(a, req.User, req.Edit, req.Why, req.BlockDays)
			if err != nil {
				return mkReply(e, err)
			}
			out["blocked_until"] = until
		}
		logModAction(app, e, modAction{Action: "markup.rollback", Target: key + ":" + req.User + req.Edit, After: out, Note: req.Why})
		return e.JSON(http.StatusOK, out)
	})))

	se.Router.POST("/api/static/{key}/markup/protect", guard(modOnly(func(e *core.RequestEvent) error {
		key := e.Request.PathValue("key")
		var req struct {
			Level string `json:"level"`
			Until string `json:"until"`
			Why   string `json:"why"`
		}
		if err := mkBody(e, &req); err != nil {
			return mkReply(e, err)
		}
		if req.Level != "all" && req.Level != "trusted" && req.Level != "mods" {
			return mkReply(e, mkFail(http.StatusBadRequest, "level: all, trusted or mods"))
		}
		var until time.Time
		if req.Until != "" {
			t, err := time.Parse(time.RFC3339, req.Until)
			if err != nil {
				return mkReply(e, mkFail(http.StatusBadRequest, "until: RFC 3339 date"))
			}
			until = t
		}
		a, err := s.actorOf(e, "")
		if err != nil {
			return mkReply(e, err)
		}
		if err := s.setFlag("protect", key, req.Level, a.User, markupClean(req.Why), until); err != nil {
			return mkReply(e, mkFail(http.StatusInternalServerError, "save failed"))
		}
		logModAction(app, e, modAction{Action: "markup.protect", Target: key, After: req.Level, Reversible: true, Note: req.Why})
		return e.JSON(http.StatusOK, map[string]any{"level": req.Level})
	})))

	se.Router.POST("/api/static/{key}/markup/freeze", guard(modOnly(func(e *core.RequestEvent) error {
		key := e.Request.PathValue("key")
		var req struct {
			Card  string `json:"card"`
			Field string `json:"field"`
			On    bool   `json:"on"`
			Why   string `json:"why"`
		}
		if err := mkBody(e, &req); err != nil {
			return mkReply(e, err)
		}
		if req.Card == "" || len(req.Card) > 160 || !contains([]string{"box", "name", "cost", "takes", "ups", "rules", "group", "del"}, req.Field) {
			return mkReply(e, mkFail(http.StatusBadRequest, "card and field are needed"))
		}
		a, err := s.actorOf(e, "")
		if err != nil {
			return mkReply(e, err)
		}
		v := "off"
		if req.On {
			v = "on"
		}
		if err := s.setFlag("freeze", key+":"+req.Card+":"+req.Field, v, a.User, markupClean(req.Why), time.Time{}); err != nil {
			return mkReply(e, mkFail(http.StatusInternalServerError, "save failed"))
		}
		return e.JSON(http.StatusOK, map[string]any{"frozen": req.On})
	})))

	// active freezes, for moderators and the night agent: each with the feed of its card
	se.Router.GET("/api/custom/markup/frozen", guard(modOnly(func(e *core.RequestEvent) error {
		rows, _ := app.FindRecordsByFilter(mkFlags, "kind = 'freeze'", "created", 0, 0)
		last := map[string]*core.Record{}
		for _, r := range rows {
			last[r.GetString("key")] = r
		}
		out := []map[string]any{}
		for k, r := range last {
			if r.GetString("value") == "off" || (!r.GetDateTime("until").IsZero() && r.GetDateTime("until").Time().Before(time.Now())) {
				continue
			}
			// key = game:card:field; the card id has colons of its own
			i, j := strings.Index(k, ":"), strings.LastIndex(k, ":")
			if i < 0 || j <= i {
				continue
			}
			game, card, field := k[:i], k[i+1:j], k[j+1:]
			items, _ := s.feed(game, mkFeedQ{Card: card}, viewer(e))
			out = append(out, map[string]any{"game": game, "card": card, "field": field, "why": r.GetString("why"), "at": r.GetString("created"), "items": items})
		}
		return e.JSON(http.StatusOK, map[string]any{"items": out})
	})))

	se.Router.GET("/api/static/{key}/markup/credits", func(e *core.RequestEvent) error {
		key := e.Request.PathValue("key")
		if !staticKeyRe.MatchString(key) || !s.ready() {
			return e.JSON(http.StatusNotFound, map[string]string{"error": "not found"})
		}
		e.Response.Header().Set("Cache-Control", "public, max-age=300, s-maxage=600")
		return e.JSON(http.StatusOK, map[string]any{"credits": s.credits(s.accepted(key))})
	})

	// the desk's "By game" view: games with waiting edits, the most waiting first
	se.Router.GET("/api/custom/markup/games", guard(func(e *core.RequestEvent, _ string) error {
		// ?by=<username>: a moderator sees that account's work instead of their own (the cloud agent's, say)
		who := viewer(e)
		if by := strings.TrimSpace(e.Request.URL.Query().Get("by")); by != "" && who.Mod {
			u, err := s.app.FindFirstRecordByFilter("users", "username = {:u}", dbx.Params{"u": by})
			if err != nil {
				return e.JSON(http.StatusNotFound, map[string]string{"error": "no such user: " + by})
			}
			who = mkActor{User: u.Id}
		}
		items, err := s.gamesWaiting(who)
		if err != nil {
			return e.JSON(http.StatusInternalServerError, map[string]string{"error": "cannot count"})
		}
		return e.JSON(http.StatusOK, map[string]any{"items": items})
	}))

	registerMarkupAgentRoutes(se, s, guard)

	se.Router.GET("/api/custom/markup/me", guard(func(e *core.RequestEvent, _ string) error {
		a, err := s.actorOf(e, "")
		if err != nil {
			return e.JSON(http.StatusOK, map[string]any{"level": mkGuest})
		}
		counts := map[string]int{}
		games := map[string]int{}
		for _, act := range s.myBatches(a) {
			counts[act.state]++
			if act.state == "accepted" {
				games[act.game]++
			}
		}
		lim := map[string]int{"per10m": markupRate.User10m}
		used, _ := s.costSince(a.authorExp(), 10*time.Minute)
		if a.User == "" {
			lim = map[string]int{"per10m": markupRate.Guest10m, "perDay": markupRate.GuestDay}
		}
		return e.JSON(http.StatusOK, map[string]any{"level": s.level(a), "counts": counts, "games": games,
			"limits": lim, "used10m": used, "thresholds": markupTrust})
	}))
}

// gamesWaiting: games with waiting edits for the desks' lists. items: what a desk's sheet shows – actions (a batch,
// e.g. "frame moved ×9", is one), requests left out; edits / actions count every waiting row / action, requests
// included (the older desks). nsfw: the catalog card's rating; mine: the viewer's work there (actions decided, not
// their own, or sent) – the "worked on" mark.
func (s *markupSvc) gamesWaiting(a mkActor) ([]map[string]any, error) {
	var rows []struct {
		Game    string `db:"game"`
		Items   int    `db:"items"`
		Edits   int    `db:"edits"`
		Actions int    `db:"actions"`
		People  int    `db:"people"`
		Oldest  string `db:"oldest"`
		Newest  string `db:"newest"`
	}
	err := s.app.DB().Select("game",
		"COUNT(DISTINCT CASE WHEN [[op]] NOT IN ('ask', 'mech') THEN [[batch]] END) AS items",
		"COUNT(*) AS edits", "COUNT(DISTINCT batch) AS actions",
		"COUNT(DISTINCT CASE WHEN [[user]] != '' THEN [[user]] ELSE [[guest]] END) AS people",
		"MIN(created) AS oldest", "MAX(created) AS newest").
		From(mkEdits).Where(dbx.HashExp{"state": "proposed"}).
		GroupBy("game").OrderBy("items DESC", "game ASC").Limit(2000).All(&rows)
	if err != nil {
		return nil, err
	}
	// the catalog card of each game (a key is the game's id, or a version's id): title, slug, likes – the desks
	// sort by likes and find a game by its name without a manifest per row
	keys := make([]string, len(rows))
	in := make([]any, len(rows))
	for i, r := range rows {
		keys[i] = r.Game
		in[i] = r.Game
	}
	cards := markupCards(s.app, keys)
	ids := make([]string, 0, len(cards))
	for _, c := range cards {
		ids = append(ids, c.ID)
	}
	nsfw := markupNSFW(s.app, ids)
	mine := map[string]int{}
	if a.User != "" && len(in) > 0 {
		var ws []struct {
			Game string `db:"game"`
			N    int    `db:"n"`
		}
		_ = s.app.DB().Select("game", "COUNT(DISTINCT batch) AS n").From(mkEdits).
			Where(dbx.In("game", in...)).
			AndWhere(dbx.Or(dbx.HashExp{"user": a.User}, dbx.And(dbx.HashExp{"decided_by": a.User}, dbx.NotIn("state", "proposed")))).
			GroupBy("game").All(&ws)
		for _, w := range ws {
			mine[w.Game] = w.N
		}
	}
	items := make([]map[string]any, len(rows))
	for i, r := range rows {
		c := cards[r.Game]
		items[i] = map[string]any{"game": r.Game, "items": r.Items, "edits": r.Edits, "actions": r.Actions, "people": r.People,
			"oldest": r.Oldest, "newest": r.Newest, "title": c.Title, "slug": c.Slug, "likes": c.Likes, "card": c.ID,
			"nsfw": c.ID == "" || nsfw[c.ID], "mine": mine[r.Game]}
	}
	return items, nil
}

type mkBatch struct{ game, state string }

func (s *markupSvc) myBatches(a mkActor) []mkBatch {
	seen := map[string]bool{}
	var out []mkBatch
	for _, r := range s.rows(a.authorExp()) {
		k := r.GetString("game") + "|" + r.GetString("batch")
		if !seen[k] {
			seen[k] = true
			out = append(out, mkBatch{r.GetString("game"), r.GetString("state")})
		}
	}
	return out
}
