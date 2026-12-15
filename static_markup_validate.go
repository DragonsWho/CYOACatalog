package main

// Crowd markup: input checks. An op is data from a fixed list of fields; anything else is refused.
// Nothing in an op is ever executed: no JS, no formulas, no HTML (tags and control chars are cut).

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"regexp"
	"strings"
)

// limits of one op (TZ §4); one place, so the author can tune them. Mirror: LIM in Markup/fit.ts (the client fits
// every edit to these before it is saved). Values the auto layer writes must fit too: the client sends them back
// as they are (a price of 11 parts, a currency of 66 characters, $15 000 000 000 – all in real games, 2026-12).
var markupLim = struct {
	BatchOps, Name, RuleText, WhyMax, Words, Prices, Unit, Takes, RulesPerCard, GroupsPerCard, GroupNum, MinSide, RuleCards, ShapePts, Ups int
	Delta                                                                                                                                  float64
}{500, 300, 1000, 200, 1000, 16, 80, 99, 30, 8, 999, 8, 100, 64, 9, 1e13}

// mirror of RULES in Markup/model.ts; a new kind is added by the author after a `mech` request
var markupRuleKinds = map[string]bool{
	"requires": true, "excludes": true, "cost_mod": true, "cost_give": true, "limit_mod": true, "force": true, "scale": true,
	"grants": true, "roll": true, "note": true, "limit": true, "free_first": true, "budget": true,
	// 2026-12-15: another price to pay instead, a price per take, a cap on how many groups get picks, a group's
	// limit taken from another group's picks
	"alt": true, "steps": true, "max_groups": true, "limit_as": true,
}

// the rules a group may hold (mirror of GROUP_RULES in Markup/model.ts): what every card of it obeys
var markupGroupRuleKinds = map[string]bool{"requires": true, "excludes": true, "cost_mod": true, "note": true,
	"grants": true, "max_groups": true, "limit_as": true}

var markupOpFields = map[string][]string{
	"box": {"b"}, "name": {"n"}, "cost": {"c"}, "takes": {"takes"}, "rule": {"rule"}, "unrule": {"rid"},
	"ups": {"ups"}, // a card's whole list of upgrades: [{n, c}], [] = none
	"add": {"b", "n", "c"}, "del": {}, "undel": {}, "group": {"g", "on"},
	"sec": {"g", "n", "max", "min", "free", "pool", "by", "t", "tag"}, "unsec": {"g"}, "ask": {"text"}, "mech": {"text"},
	// a group's own rule: every card of the group keeps it (cards that join later too); unlike a card's, only
	// the kinds in markupGroupRuleKinds
	"grule": {"g", "rule"}, "gunrule": {"g", "rid"},
	"look": {"col"}, // the game's frame colour for every player (card "")
	// a card's outline as a polygon: points in % of its frame (0–100), 3–32 of them; [] = a plain rectangle again
	"shape": {"sh"},
	// the game's look of picked ("pick") or unavailable ("off") cards for every player: numbers, colours and a
	// few named patterns only – the client builds the CSS itself, nothing of it is passed through
	"style": {"st", "s"},
	// the game's starting points in one currency, for every player (card ""): the counter starts there, not at 0
	"budget": {"n", "unit"},
}
var markupCommon = map[string]bool{"id": true, "at": true, "card": true, "page": true, "why": true, "ref": true, "share": true, "batch": true, "op": true}
var markupRuleFields = map[string]bool{"id": true, "k": true, "t": true, "cards": true, "need": true, "g": true, "n": true, "mode": true, "unit": true, "most": true, "ref": true,
	// per: the change counts once per this many takes of what it points at; unless: cards that switch the rule off;
	// gs: groups (max_groups); ns: the price of take 1, 2, … (steps); c: a whole other price (alt)
	"per": true, "unless": true, "gs": true, "ns": true, "c": true}

// markupGame is what the checks need to know about the game: page sizes and existing keys.
type markupGame struct {
	Pages  [][2]float64        // page → [w, h] in px
	Cards  map[string]bool     // auto + accepted adds
	Groups map[string]bool     // auto + accepted secs
	Rules  map[string][]string // card → its rule ids now; "§"+group → the group's
	GsOf   map[string][]string // card → its groups now
	Frozen map[string]string   // "card:field" → why
	Names  map[string]string   // card / group → its name, for errors people read
}

var reTag = regexp.MustCompile(`<[^>]*>`)
var reCol = regexp.MustCompile(`^#[0-9a-f]{6}$`)

func markupClean(s string) string {
	s = reTag.ReplaceAllString(s, "")
	return strings.Map(func(r rune) rune {
		if r < 0x20 && r != '\n' || r == 0x7f || (r >= 0x80 && r < 0xa0) {
			return -1
		}
		return r
	}, s)
}

func mkNum(v any) (float64, bool) {
	f, ok := v.(float64)
	return f, ok && !math.IsNaN(f) && !math.IsInf(f, 0)
}

func mkInt(v any, lo, hi int) (int, bool) {
	f, ok := mkNum(v)
	if !ok || f != math.Trunc(f) || f < float64(lo) || f > float64(hi) {
		return 0, false
	}
	return int(f), true
}

func mkText(o map[string]any, k string, min, max int, what string) error {
	s, ok := o[k].(string)
	if !ok {
		return fmt.Errorf("%s is missing", what)
	}
	s = strings.TrimSpace(markupClean(s))
	if n := len([]rune(s)); n < min || n > max {
		if min == 0 {
			return fmt.Errorf("%s is up to %d characters (it has %d)", what, max, n)
		}
		if n < min {
			return fmt.Errorf("%s can't be empty", what)
		}
		return fmt.Errorf("%s must be %d–%d characters (it has %d)", what, min, max, n)
	}
	o[k] = s
	return nil
}

func (g *markupGame) box(v any, page int) error { return g.boxMin(v, page, markupLim.MinSide) }

// boxMin: a frame inside the page, at least `min` px each side (a card's frame 8, a place a rule points at 1).
func (g *markupGame) boxMin(v any, page, min int) error {
	a, ok := v.([]any)
	if !ok || len(a) != 4 {
		return fmt.Errorf("the frame came without its four corners; reload the page and try again")
	}
	var b [4]float64
	for i, x := range a {
		if b[i], ok = mkNum(x); !ok {
			return fmt.Errorf("the frame came without its four corners; reload the page and try again")
		}
	}
	if page < 0 || page >= len(g.Pages) {
		return fmt.Errorf("this game has no such page; reload the page and try again")
	}
	w, h := g.Pages[page][0], g.Pages[page][1]
	side := float64(min)
	if b[0] < 0 || b[1] < 0 || b[2] > w || b[3] > h || b[2]-b[0] < side || b[3]-b[1] < side {
		return fmt.Errorf("the frame must stay inside the page and be at least %d px on each side", min)
	}
	return nil
}

func prices(v any) error {
	a, ok := v.([]any)
	if !ok || len(a) > markupLim.Prices {
		return fmt.Errorf("a price has up to %d parts", markupLim.Prices)
	}
	for _, p := range a {
		pa, ok := p.([]any)
		if !ok || len(pa) != 2 {
			return fmt.Errorf("a price part is an amount and a currency; reload the page and try again")
		}
		d, ok := mkNum(pa[0])
		if !ok || math.Abs(d) > markupLim.Delta {
			return fmt.Errorf("a price amount must be within ±%g", markupLim.Delta)
		}
		if pa[1] != nil {
			u, ok := pa[1].(string)
			if !ok || len([]rune(u)) > markupLim.Unit {
				return fmt.Errorf("a currency name in a price is up to %d characters", markupLim.Unit)
			}
			pa[1] = markupClean(u)
		}
	}
	return nil
}

// checkMarkupBatch checks one request (one player action or a few); secs made earlier in the
// same batch count as existing groups, adds as existing cards. Returns the first problem.
func (g *markupGame) checkMarkupBatch(ops []markupOp) error {
	if len(ops) == 0 || len(ops) > markupLim.BatchOps {
		return fmt.Errorf("one action holds 1–%d changes; this one has %d – save it in smaller parts", markupLim.BatchOps, len(ops))
	}
	return g.checkMarkupOps(ops)
}

// checkMarkupOps: checkMarkupBatch without the size cap – the agent desk's preview checks its whole text, which
// Send then cuts into requests of whole lines (static_markup_agent.go agChunks)
func (g *markupGame) checkMarkupOps(ops []markupOp) error {
	groups := map[string]bool{}
	cards := map[string]bool{}
	fail := func(o markupOp, err error) error {
		msg := fmt.Sprintf("%s: %v.", g.opWhat(o), err)
		if len(ops) > 1 {
			msg += " The other changes saved with it were not sent either."
		}
		return errors.New(msg)
	}
	for _, o := range ops {
		if err := g.checkOp(o, groups, cards); err != nil {
			return fail(o, err)
		}
	}
	// a card's rules and groups are counted as the whole action leaves them: a rule edited in place is not a new
	// one, a card moving to a group in the same action leaves its old one. Only growth past the cap is refused.
	rules, gs := map[string]map[string]bool{}, map[string]map[string]bool{}
	last := map[string]markupOp{}
	set := func(m map[string]map[string]bool, now map[string][]string, card string) map[string]bool {
		if m[card] == nil {
			m[card] = map[string]bool{}
			for _, x := range now[card] {
				m[card][x] = true
			}
		}
		return m[card]
	}
	for _, o := range ops {
		card := o.str("card")
		switch o.str("op") {
		case "rule":
			set(rules, g.Rules, card)[markupOp(asMap(o["rule"])).str("id")] = true
			last["r"+card] = o
		case "unrule":
			delete(set(rules, g.Rules, card), o.str("rid"))
		case "grule":
			k := "§" + o.str("g")
			set(rules, g.Rules, k)[markupOp(asMap(o["rule"])).str("id")] = true
			last["r"+k] = o
		case "gunrule":
			delete(set(rules, g.Rules, "§"+o.str("g")), o.str("rid"))
		case "group":
			if on, _ := o["on"].(bool); on {
				set(gs, g.GsOf, card)[o.str("g")] = true
				last["g"+card] = o
			} else {
				delete(set(gs, g.GsOf, card), o.str("g"))
			}
		}
	}
	for card, r := range rules {
		if len(r) > markupLim.RulesPerCard && len(r) > len(g.Rules[card]) {
			what := "a card"
			if strings.HasPrefix(card, "§") {
				what = "a group"
			}
			return fail(last["r"+card], fmt.Errorf("%s holds up to %d rules; remove one first", what, markupLim.RulesPerCard))
		}
	}
	for card, x := range gs {
		if len(x) > markupLim.GroupsPerCard && len(x) > len(g.GsOf[card]) {
			return fail(last["g"+card], fmt.Errorf("a card can be in up to %d groups; take it out of one first", markupLim.GroupsPerCard))
		}
	}
	return nil
}

func asMap(v any) map[string]any { m, _ := v.(map[string]any); return m }

// opWhat names one op for a person: what it changes and where ("Price of “Ruby”").
func (g *markupGame) opWhat(o markupOp) string {
	what := map[string]string{
		"box": "Frame", "shape": "Shape", "name": "Name", "cost": "Price", "takes": "Times it can be taken", "ups": "Upgrades",
		"rule": "Rule", "unrule": "Removing a rule", "group": "Group change", "del": "Removing the card",
		"undel": "Bringing the card back", "add": "New card", "sec": "Group", "unsec": "Removing the group",
		"ask": "Request", "mech": "Request", "look": "Frame colour", "style": "Card look", "budget": "Starting budget",
		"grule": "Group rule", "gunrule": "Removing a group rule",
	}[o.str("op")]
	if what == "" {
		what = "Change"
	}
	switch o.str("op") {
	case "sec", "unsec", "grule", "gunrule":
		if n := strings.TrimSpace(o.str("n")); n != "" && o.str("op") == "sec" {
			return fmt.Sprintf("%s “%s”", what, n)
		}
		if n := g.Names[o.str("g")]; n != "" {
			return fmt.Sprintf("%s “%s”", what, n)
		}
		return what
	case "add", "look", "style", "budget":
		return what
	}
	if c := o.str("card"); c != "" {
		return fmt.Sprintf("%s of %s", what, g.cardName(c))
	}
	return what
}

func (g *markupGame) cardName(id string) string {
	if n := strings.TrimSpace(g.Names[id]); n != "" {
		return "“" + n + "”"
	}
	if _, rest, ok := strings.Cut(id, ":"); ok && !strings.HasPrefix(rest, "new-") {
		return "“" + rest + "”"
	}
	return "a new card"
}

// errNoCard / errNoGroup: the reference is to something the site does not have for this player.
func (g *markupGame) errNoCard(id string) error {
	return fmt.Errorf("%s is not on the site – it was removed, or the edit that added it was refused, turned down or taken back", g.cardName(id))
}

var errNoGroup = errors.New("that group is not on the site – it was removed, or the edit that made it was refused, turned down or taken back")

// markupRefs: the cards and groups an op needs to exist (the card it edits, a rule's cards and group,
// the group it joins). A request (ask / mech) is words, game-wide ops point at nothing.
func markupRefs(o markupOp) (cards, groups []string) {
	switch op := o.str("op"); op {
	case "add", "sec", "look", "style", "budget", "ask", "mech":
		return nil, nil
	case "unsec", "gunrule":
		return nil, []string{o.str("g")}
	case "grule":
		groups = []string{o.str("g")}
		if r, ok := o["rule"].(map[string]any); ok {
			if a, ok := r["cards"].([]any); ok {
				for _, c := range a {
					if s, _ := c.(string); s != "" {
						cards = append(cards, s)
					}
				}
			}
			if s, _ := r["g"].(string); s != "" {
				groups = append(groups, s)
			}
			cards = append(cards, mkStrs(r["unless"])...)
			groups = append(groups, mkStrs(r["gs"])...)
		}
		return cards, groups
	case "group":
		if on, _ := o["on"].(bool); !on {
			return []string{o.str("card")}, nil
		}
		return []string{o.str("card")}, []string{o.str("g")}
	case "rule":
		cards = []string{o.str("card")}
		if r, ok := o["rule"].(map[string]any); ok {
			if a, ok := r["cards"].([]any); ok {
				for _, c := range a {
					if s, _ := c.(string); s != "" {
						cards = append(cards, s)
					}
				}
			}
			if s, _ := r["g"].(string); s != "" {
				groups = append(groups, s)
			}
			cards = append(cards, mkStrs(r["unless"])...)
			groups = append(groups, mkStrs(r["gs"])...)
		}
		return cards, groups
	}
	return []string{o.str("card")}, nil
}

// waitsFor: what of the action is not out yet (a card or group it needs that only a proposal makes).
// Cards / groups the action makes itself count as there. Empty = the action can go out on its own.
func (g *markupGame) waitsFor(ops []markupOp) []string {
	made := map[string]bool{}
	for _, o := range ops {
		switch o.str("op") {
		case "add":
			made["c:"+o.str("card")] = true
		case "sec":
			made["g:"+o.str("g")] = true
		}
	}
	var out []string
	seen := map[string]bool{}
	for _, o := range ops {
		cs, gs := markupRefs(o)
		for _, c := range cs {
			if c != "" && !g.Cards[c] && !made["c:"+c] && !seen["c:"+c] {
				seen["c:"+c] = true
				out = append(out, g.cardName(c))
			}
		}
		for _, x := range gs {
			if x != "" && !g.Groups[x] && !made["g:"+x] && !seen["g:"+x] {
				seen["g:"+x] = true
				out = append(out, "a new group")
			}
		}
	}
	return out
}

func (g *markupGame) checkOp(o markupOp, newGroups, newCards map[string]bool) error {
	op := o.str("op")
	allowed, ok := markupOpFields[op]
	if !ok {
		return fmt.Errorf("unknown operation – the site does not take this kind of edit; reload the page")
	}
	for k := range o {
		if !markupCommon[k] && !contains(allowed, k) {
			return fmt.Errorf("unexpected field %q – reload the page and try again", k)
		}
	}
	for _, k := range allowed {
		if _, ok := o[k]; !ok && k != "pool" && k != "tag" {
			return fmt.Errorf("missing field %q – reload the page and try again", k)
		}
	}
	page, ok := mkInt(o["page"], 0, len(g.Pages)-1)
	if !ok {
		return fmt.Errorf("this game has no such page; reload the page and try again")
	}
	// the reason is a note for people, never a cause to lose the edit: cut to fit, a default when empty
	if w, ok := o["why"].(string); ok || o["why"] == nil {
		w = strings.TrimSpace(markupClean(w))
		if r := []rune(w); len(r) > markupLim.WhyMax {
			w = strings.TrimSpace(string(r[:markupLim.WhyMax-1])) + "…"
		}
		if w == "" {
			w = "Fix"
		}
		o["why"] = w
	} else {
		return fmt.Errorf("the reason is not text; reload the page and try again")
	}
	card := o.str("card")
	hasCard := func(id string) bool { return g.Cards[id] || newCards[id] }
	hasGroup := func(id string) bool { return g.Groups[id] || newGroups[id] }
	switch op {
	case "sec", "unsec", "look", "style", "budget", "grule", "gunrule":
		if card != "" {
			return fmt.Errorf("a group or game-wide edit can't point at a card (no card expected)")
		}
	case "add":
		if card == "" || hasCard(card) || len(card) > 160 {
			return fmt.Errorf("a new card needs a new id; this one is taken – reload the page and draw it again")
		}
		newCards[card] = true
	default:
		if !hasCard(card) {
			return g.errNoCard(card)
		}
	}
	if r, ok := o["ref"]; ok && r != nil {
		rm, ok := r.(map[string]any)
		if !ok {
			return fmt.Errorf("the place on the page came broken; reload the page and try again")
		}
		for k := range rm {
			if k != "page" && k != "b" && k != "card" {
				return fmt.Errorf("the place on the page has an unexpected field %q; reload the page", k)
			}
		}
		rp, ok := mkInt(rm["page"], 0, len(g.Pages)-1)
		if !ok {
			return fmt.Errorf("the place on the page points at a page the game does not have")
		}
		if err := g.boxMin(rm["b"], rp, 1); err != nil {
			return fmt.Errorf("the place on the page: %w", err)
		}
	}
	if op == "grule" || op == "gunrule" {
		card = "§" + o.str("g") // a group's rules freeze as a card's do: "§<group>:rules"
	}
	field := map[string]string{"grule": "rules", "gunrule": "rules", "box": "box", "shape": "box", "name": "name", "cost": "cost", "takes": "takes", "ups": "ups", "rule": "rules", "unrule": "rules", "group": "group"}[op]
	if why, ok := g.Frozen[card+":"+field]; ok && field != "" {
		return fmt.Errorf("this part of the card is frozen until a moderator looks at it (%s)", why)
	}
	switch op {
	case "box":
		return g.box(o["b"], page)
	case "name":
		return mkText(o, "n", 0, markupLim.Name, "the name") // a card may stay unnamed, as a new one starts
	case "cost":
		return prices(o["c"])
	case "takes":
		if _, ok := mkInt(o["takes"], 0, markupLim.Takes); !ok {
			return fmt.Errorf("takes is a whole number 0–%d (0 = any number of times)", markupLim.Takes)
		}
	case "ups":
		return markupUps(o["ups"])
	case "add":
		if err := g.box(o["b"], page); err != nil {
			return err
		}
		// the frame editor sends a new card unnamed: the name comes after, on the card's sheet
		if err := mkText(o, "n", 0, markupLim.Name, "the name"); err != nil {
			return err
		}
		return prices(o["c"])
	case "unrule":
		if s, ok := o["rid"].(string); !ok || s == "" || len(s) > 64 {
			return fmt.Errorf("which rule to remove is missing; reload the page and try again")
		}
	case "rule":
		r, ok := o["rule"].(map[string]any)
		if !ok {
			return fmt.Errorf("the rule came empty; reload the page and try again")
		}
		return g.checkRule(r, card, hasCard, hasGroup)
	case "group":
		gid, _ := o["g"].(string)
		on, ok := o["on"].(bool)
		if !ok {
			return fmt.Errorf("in or out of the group is missing; reload the page and try again")
		}
		// leaving a group the site does not have changes nothing: let it through (it was only in this player's layer)
		if on && !hasGroup(gid) {
			return errNoGroup
		}
		_ = on // the cap is counted over the whole action (checkMarkupBatch)
	case "sec":
		gid, _ := o["g"].(string)
		if gid == "" || len(gid) > 160 {
			return fmt.Errorf("the group has no id; reload the page and try again")
		}
		if err := mkText(o, "n", 0, markupLim.Name, "the group's name"); err != nil {
			return err
		}
		if err := mkText(o, "t", 0, markupLim.RuleText, "the group's words"); err != nil {
			return err
		}
		mx, ok1 := mkInt(o["max"], 0, markupLim.GroupNum)
		mn, ok2 := mkInt(o["min"], 0, markupLim.GroupNum)
		fr, ok3 := mkInt(o["free"], 0, markupLim.GroupNum)
		if !ok1 || !ok2 || !ok3 || (mx > 0 && mn > mx) {
			return fmt.Errorf("the group's at most / at least / free numbers are 0–%d, and min ≤ max", markupLim.GroupNum)
		}
		if by := o.str("by"); by != "takes" && by != "cards" {
			return fmt.Errorf("a group counts by is takes or cards")
		}
		// a tag: a named set of cards for rules to point at – never a limit, free picks or points of its own
		if t, ok := o["tag"]; ok && t != nil {
			if b, ok := t.(bool); !ok {
				return fmt.Errorf("a group's tag is true or false")
			} else if b && (mx > 0 || mn > 0 || fr > 0 || o["pool"] != nil) {
				return fmt.Errorf("a tag has no limit, free picks or points – it only names cards for rules")
			}
		}
		if p, ok := o["pool"]; ok && p != nil {
			pm, ok := p.(map[string]any)
			if !ok || len(pm) > 2 {
				return fmt.Errorf("the group's own points came broken; reload the page and try again")
			}
			if n, ok := mkNum(pm["n"]); !ok || math.Abs(n) > markupLim.Delta {
				return fmt.Errorf("the group's own points must be within ±%g", markupLim.Delta)
			}
			if u := pm["unit"]; u != nil {
				if s, ok := u.(string); !ok || len([]rune(s)) > markupLim.Unit {
					return fmt.Errorf("the group's currency name is up to %d characters", markupLim.Unit)
				}
			}
		}
		newGroups[gid] = true
	case "unsec":
		if gid, _ := o["g"].(string); !hasGroup(gid) {
			return errNoGroup
		}
	case "grule", "gunrule":
		gid, _ := o["g"].(string)
		if !hasGroup(gid) {
			return errNoGroup
		}
		if op == "gunrule" {
			if s, ok := o["rid"].(string); !ok || s == "" || len(s) > 64 {
				return fmt.Errorf("which rule to remove is missing; reload the page and try again")
			}
			return nil
		}
		r, ok := o["rule"].(map[string]any)
		if !ok {
			return fmt.Errorf("the rule came empty; reload the page and try again")
		}
		if k, _ := r["k"].(string); markupRuleKinds[k] && !markupGroupRuleKinds[k] {
			return fmt.Errorf("a group can't hold a rule of this kind (%s) – put it on the cards", k)
		}
		if s, _ := r["g"].(string); s == gid && r["k"] != "note" {
			return fmt.Errorf("a group's rule can't point at the group itself")
		}
		return g.checkRule(r, "", hasCard, hasGroup)
	case "ask", "mech":
		return mkText(o, "text", 1, markupLim.Words, "the text")
	case "budget":
		if n, ok := mkNum(o["n"]); !ok || math.Abs(n) > markupLim.Delta {
			return fmt.Errorf("a starting budget is a number within ±%g", markupLim.Delta)
		}
		if u := o["unit"]; u != nil {
			s, ok := u.(string)
			if !ok || len([]rune(s)) > markupLim.Unit {
				return fmt.Errorf("a currency name is up to %d characters", markupLim.Unit)
			}
			o["unit"] = strings.TrimSpace(markupClean(s))
		}
	case "look":
		if c, _ := o["col"].(string); !reCol.MatchString(c) {
			return fmt.Errorf("the colour must be #rrggbb")
		}
	case "shape":
		return markupShape(o["sh"])
	case "style":
		if st := o.str("st"); st != "pick" && st != "off" {
			return fmt.Errorf("the look is for pick or off cards")
		}
		return markupStyle(o["s"])
	}
	return nil
}

// markupUps: a card's upgrades (mirror of MkUp in Markup/model.ts) – each a name, maybe empty, and its own price
func markupUps(v any) error {
	a, ok := v.([]any)
	if !ok || len(a) > markupLim.Ups {
		return fmt.Errorf("a card has up to %d upgrades", markupLim.Ups)
	}
	for _, x := range a {
		u, ok := x.(map[string]any)
		if !ok {
			return fmt.Errorf("an upgrade came broken; reload the page and try again")
		}
		for k := range u {
			if k != "n" && k != "c" {
				return fmt.Errorf("an upgrade has an unexpected field %q; reload the page", k)
			}
		}
		if err := mkText(u, "n", 0, markupLim.Name, "an upgrade's name"); err != nil {
			return err
		}
		if _, ok := u["c"]; !ok {
			return fmt.Errorf("an upgrade's price is missing; reload the page and try again")
		}
		if err := prices(u["c"]); err != nil {
			return fmt.Errorf("an upgrade's price: %w", err)
		}
	}
	return nil
}

func markupShape(v any) error {
	a, ok := v.([]any)
	if !ok || (len(a) != 0 && (len(a) < 3 || len(a) > markupLim.ShapePts)) {
		return fmt.Errorf("shape: 3–%d points, or none", markupLim.ShapePts)
	}
	for _, p := range a {
		xy, ok := p.([]any)
		if !ok || len(xy) != 2 {
			return fmt.Errorf("shape: a point is [x, y]")
		}
		for _, n := range xy {
			if f, ok := mkNum(n); !ok || f < 0 || f > 100 {
				return fmt.Errorf("shape: x and y are 0–100 (%% of the frame)")
			}
		}
	}
	return nil
}

// mirror of CardStyle in Markup/looks.ts
var markupStyleNums = map[string][2]float64{"bw": {0, 8}, "fo": {0, 1}, "gw": {0, 30}, "inset": {0, 30}, "r": {0, 40}, "po": {0, 1}}
var markupStyleCols = map[string]bool{"bc": true, "fill": true, "glow": true, "ic": true, "pc": true}
var markupStyleEnums = map[string]map[string]bool{
	"bs":  {"solid": true, "dashed": true, "dotted": true, "double": true},
	"pat": {"none": true, "stripes": true, "dots": true, "grid": true, "check": true, "cross": true, "bars": true},
	"fx":  {"none": true, "gray": true, "blur": true, "dim": true, "sepia": true},
}

func markupStyle(v any) error {
	m, ok := v.(map[string]any)
	if !ok {
		return fmt.Errorf("style: object expected")
	}
	if len(m) != len(markupStyleNums)+len(markupStyleCols)+len(markupStyleEnums) {
		return fmt.Errorf("style: every field, nothing else")
	}
	for k, x := range m {
		switch {
		case markupStyleCols[k]:
			if s, _ := x.(string); s != "game" && !reCol.MatchString(s) {
				return fmt.Errorf("style: %s is #rrggbb or game", k)
			}
		case markupStyleEnums[k] != nil:
			if s, _ := x.(string); !markupStyleEnums[k][s] {
				return fmt.Errorf("style: bad %s", k)
			}
		default:
			r, ok := markupStyleNums[k]
			f, ok2 := mkNum(x)
			if !ok || !ok2 || f < r[0] || f > r[1] {
				return fmt.Errorf("style: %s out of range", k)
			}
		}
	}
	return nil
}

func (g *markupGame) checkRule(r map[string]any, card string, hasCard, hasGroup func(string) bool) error {
	// an optional field sent as null is a field not set (JSON writers differ), not a broken rule
	for _, k := range []string{"cards", "need", "g", "n", "mode", "most", "ref", "per", "unless", "gs", "ns", "c"} {
		if v, ok := r[k]; ok && v == nil {
			delete(r, k)
		}
	}
	for k := range r {
		if !markupRuleFields[k] {
			return fmt.Errorf("the rule has an unexpected field %q; reload the page", k)
		}
	}
	if id, ok := r["id"].(string); !ok || id == "" || len(id) > 64 {
		return fmt.Errorf("the rule has no id; reload the page and try again")
	}
	if !markupRuleKinds[fmt.Sprint(r["k"])] {
		return fmt.Errorf("unknown kind of rule %q – reload the page", fmt.Sprint(r["k"]))
	}
	if err := mkText(r, "t", 0, markupLim.RuleText, "the rule's words"); err != nil {
		return err
	}
	if v, ok := r["cards"]; ok {
		a, ok := v.([]any)
		if !ok || len(a) > markupLim.RuleCards {
			return fmt.Errorf("the rule names up to %d cards", markupLim.RuleCards)
		}
		for _, c := range a {
			if s, _ := c.(string); !hasCard(s) {
				return fmt.Errorf("the rule names a card: %w", g.errNoCard(s))
			}
		}
	}
	if v, ok := r["g"]; ok {
		if s, _ := v.(string); !hasGroup(s) {
			return fmt.Errorf("the rule names a group: %w", errNoGroup)
		}
	}
	if v, ok := r["need"]; ok {
		if _, ok := mkInt(v, 0, 99); !ok {
			return fmt.Errorf("how many cards the rule needs is 0–99")
		}
	}
	if v, ok := r["n"]; ok {
		if n, ok := mkNum(v); !ok || math.Abs(n) > markupLim.Delta {
			return fmt.Errorf("the rule's number must be within ±%g", markupLim.Delta)
		}
	}
	// requires points: at most n instead of at least
	if v, ok := r["most"]; ok {
		if _, ok := v.(bool); !ok {
			return fmt.Errorf("the rule's at most is true or false (most)")
		}
	}
	if v, ok := r["per"]; ok {
		if _, ok := mkInt(v, 1, 99); !ok {
			return fmt.Errorf("a rule's “each” counts every 1–99 takes")
		}
	}
	if v, ok := r["unless"]; ok {
		a, ok := v.([]any)
		if !ok || len(a) == 0 || len(a) > markupLim.RuleCards {
			return fmt.Errorf("a rule's “unless” names 1–%d cards", markupLim.RuleCards)
		}
		for _, c := range a {
			if s, _ := c.(string); !hasCard(s) || s == card {
				return fmt.Errorf("the rule's unless names a card: %w", g.errNoCard(s))
			}
		}
	}
	if v, ok := r["gs"]; ok {
		a, ok := v.([]any)
		if !ok || len(a) < 2 || len(a) > markupLim.RuleCards {
			return fmt.Errorf("a rule about groups names 2–%d groups", markupLim.RuleCards)
		}
		for _, x := range a {
			if s, _ := x.(string); !hasGroup(s) {
				return fmt.Errorf("the rule names a group: %w", errNoGroup)
			}
		}
	}
	if v, ok := r["ns"]; ok {
		a, ok := v.([]any)
		if !ok || len(a) < 2 || len(a) > markupLim.Prices {
			return fmt.Errorf("a price per take lists 2–%d prices", markupLim.Prices)
		}
		for _, x := range a {
			if f, ok := mkNum(x); !ok || math.Abs(f) > markupLim.Delta {
				return fmt.Errorf("a price per take is a number within ±%g", markupLim.Delta)
			}
		}
	}
	if v, ok := r["c"]; ok {
		if err := prices(v); err != nil {
			return fmt.Errorf("the other price: %w", err)
		}
	}
	// what each new kind can't do without
	switch r["k"] {
	case "alt":
		if a, _ := r["c"].([]any); len(a) == 0 {
			return fmt.Errorf("“or pay” needs the other price")
		}
	case "steps":
		if r["ns"] == nil {
			return fmt.Errorf("a price per take needs the prices")
		}
	case "max_groups":
		if n, ok := mkInt(r["n"], 1, 98); !ok || r["gs"] == nil || n >= len(r["gs"].([]any)) {
			return fmt.Errorf("“picks from at most N groups” needs the groups and N below their count")
		}
	case "limit_as":
		if r["g"] == nil {
			return fmt.Errorf("“as many as in a group” needs the group")
		}
	}
	if v, ok := r["mode"]; ok && v != "add" && v != "mul" && v != "set" {
		return fmt.Errorf("the rule's mode is add, mul or set")
	}
	if v, ok := r["unit"]; ok && v != nil {
		if s, ok := v.(string); !ok || len([]rune(s)) > markupLim.Unit {
			return fmt.Errorf("the rule's currency name is up to %d characters", markupLim.Unit)
		}
	}
	if v, ok := r["ref"]; ok && v != nil {
		rm, ok := v.(map[string]any)
		if !ok {
			return fmt.Errorf("the rule's place on the page came broken; reload the page")
		}
		rp, ok := mkInt(rm["page"], 0, len(g.Pages)-1)
		if !ok {
			return fmt.Errorf("the rule's place on the page points at a page the game does not have")
		}
		if err := g.boxMin(rm["b"], rp, 1); err != nil {
			return fmt.Errorf("the rule's place on the page: %w", err)
		}
	}
	return nil
}

// mkStrs: the strings of a JSON list (anything else: none)
func mkStrs(v any) []string {
	a, _ := v.([]any)
	var out []string
	for _, x := range a {
		if s, _ := x.(string); s != "" {
			out = append(out, s)
		}
	}
	return out
}

func contains(a []string, s string) bool {
	for _, x := range a {
		if x == s {
			return true
		}
	}
	return false
}

// parseMarkupOps decodes a JSON list of ops.
func parseMarkupOps(b []byte) ([]markupOp, error) {
	var raw []map[string]any
	if err := json.Unmarshal(b, &raw); err != nil {
		return nil, fmt.Errorf("bad JSON: %w", err)
	}
	ops := make([]markupOp, len(raw))
	for i, o := range raw {
		ops[i] = markupOp(o)
	}
	return ops, nil
}
