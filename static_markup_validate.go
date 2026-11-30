package main

// Crowd markup: input checks. An op is data from a fixed list of fields; anything else is refused.
// Nothing in an op is ever executed: no JS, no formulas, no HTML (tags and control chars are cut).

import (
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"strings"
)

// limits of one op (TZ §4); one place, so the author can tune them
var markupLim = struct {
	BatchOps, Name, RuleText, WhyMin, WhyMax, Words, Prices, Unit, Takes, RulesPerCard, GroupsPerCard, GroupNum, MinSide int
	Delta                                                                                                                float64
}{50, 120, 300, 1, 200, 1000, 6, 24, 99, 12, 4, 99, 8, 1e6}

// mirror of RULES in Markup/model.ts; a new kind is added by the author after a `mech` request
var markupRuleKinds = map[string]bool{
	"requires": true, "excludes": true, "cost_mod": true, "cost_give": true, "limit_mod": true, "force": true, "scale": true,
	"grants": true, "roll": true, "note": true, "limit": true, "free_first": true, "budget": true,
}

var markupOpFields = map[string][]string{
	"box": {"b"}, "name": {"n"}, "cost": {"c"}, "takes": {"takes"}, "rule": {"rule"}, "unrule": {"rid"},
	"add": {"b", "n", "c"}, "del": {}, "undel": {}, "group": {"g", "on"},
	"sec": {"g", "n", "max", "min", "free", "pool", "by", "t"}, "unsec": {"g"}, "ask": {"text"}, "mech": {"text"},
	"look": {"col"}, // the game's frame colour for every player (card "")
	// a card's outline as a polygon: points in % of its frame (0–100), 3–32 of them; [] = a plain rectangle again
	"shape": {"sh"},
	// the game's look of picked ("pick") or unavailable ("off") cards for every player: numbers, colours and a
	// few named patterns only – the client builds the CSS itself, nothing of it is passed through
	"style": {"st", "s"},
}
var markupCommon = map[string]bool{"id": true, "at": true, "card": true, "page": true, "why": true, "ref": true, "share": true, "batch": true, "op": true}
var markupRuleFields = map[string]bool{"id": true, "k": true, "t": true, "cards": true, "need": true, "g": true, "n": true, "mode": true, "unit": true, "most": true, "ref": true}

// markupGame is what the checks need to know about the game: page sizes and existing keys.
type markupGame struct {
	Pages  [][2]float64      // page → [w, h] in px
	Cards  map[string]bool   // auto + accepted adds
	Groups map[string]bool   // auto + accepted secs
	Rules  map[string]int    // card → rule count now
	GsOf   map[string]int    // card → group count now
	Frozen map[string]string // "card:field" → why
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
		return fmt.Errorf("%s: text expected", what)
	}
	s = strings.TrimSpace(markupClean(s))
	if n := len([]rune(s)); n < min || n > max {
		return fmt.Errorf("%s: %d–%d characters", what, min, max)
	}
	o[k] = s
	return nil
}

func (g *markupGame) box(v any, page int) error {
	a, ok := v.([]any)
	if !ok || len(a) != 4 {
		return fmt.Errorf("frame: four numbers expected")
	}
	var b [4]float64
	for i, x := range a {
		if b[i], ok = mkNum(x); !ok {
			return fmt.Errorf("frame: four numbers expected")
		}
	}
	if page < 0 || page >= len(g.Pages) {
		return fmt.Errorf("no such page")
	}
	w, h := g.Pages[page][0], g.Pages[page][1]
	side := float64(markupLim.MinSide)
	if b[0] < 0 || b[1] < 0 || b[2] > w || b[3] > h || b[2]-b[0] < side || b[3]-b[1] < side {
		return fmt.Errorf("frame must lie inside the page and be at least %d px each side", markupLim.MinSide)
	}
	return nil
}

func prices(v any) error {
	a, ok := v.([]any)
	if !ok || len(a) > markupLim.Prices {
		return fmt.Errorf("price: up to %d values", markupLim.Prices)
	}
	for _, p := range a {
		pa, ok := p.([]any)
		if !ok || len(pa) != 2 {
			return fmt.Errorf("price: [amount, unit] expected")
		}
		d, ok := mkNum(pa[0])
		if !ok || math.Abs(d) > markupLim.Delta {
			return fmt.Errorf("price: amount out of range")
		}
		if pa[1] != nil {
			u, ok := pa[1].(string)
			if !ok || len([]rune(u)) > markupLim.Unit {
				return fmt.Errorf("price: unit up to %d characters", markupLim.Unit)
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
		return fmt.Errorf("1–%d operations per request", markupLim.BatchOps)
	}
	groups := map[string]bool{}
	cards := map[string]bool{}
	for i, o := range ops {
		if err := g.checkOp(o, groups, cards); err != nil {
			return fmt.Errorf("operation %d (%s): %w", i+1, o.str("op"), err)
		}
	}
	return nil
}

func (g *markupGame) checkOp(o markupOp, newGroups, newCards map[string]bool) error {
	op := o.str("op")
	allowed, ok := markupOpFields[op]
	if !ok {
		return fmt.Errorf("unknown operation")
	}
	for k := range o {
		if !markupCommon[k] && !contains(allowed, k) {
			return fmt.Errorf("unexpected field %q", k)
		}
	}
	for _, k := range allowed {
		if _, ok := o[k]; !ok && k != "pool" {
			return fmt.Errorf("missing field %q", k)
		}
	}
	page, ok := mkInt(o["page"], 0, len(g.Pages)-1)
	if !ok {
		return fmt.Errorf("no such page")
	}
	if err := mkText(o, "why", markupLim.WhyMin, markupLim.WhyMax, "reason"); err != nil {
		return err
	}
	card := o.str("card")
	hasCard := func(id string) bool { return g.Cards[id] || newCards[id] }
	hasGroup := func(id string) bool { return g.Groups[id] || newGroups[id] }
	switch op {
	case "sec", "unsec", "look", "style":
		if card != "" {
			return fmt.Errorf("a group or game operation has no card")
		}
	case "add":
		if card == "" || hasCard(card) || len(card) > 160 {
			return fmt.Errorf("new card needs a new id")
		}
		newCards[card] = true
	default:
		if !hasCard(card) {
			return fmt.Errorf("no such card")
		}
	}
	if r, ok := o["ref"]; ok && r != nil {
		rm, ok := r.(map[string]any)
		if !ok {
			return fmt.Errorf("ref: object expected")
		}
		for k := range rm {
			if k != "page" && k != "b" && k != "card" {
				return fmt.Errorf("ref: unexpected field %q", k)
			}
		}
		rp, ok := mkInt(rm["page"], 0, len(g.Pages)-1)
		if !ok {
			return fmt.Errorf("ref: no such page")
		}
		if err := g.box(rm["b"], rp); err != nil {
			return fmt.Errorf("ref: %w", err)
		}
	}
	field := map[string]string{"box": "box", "shape": "box", "name": "name", "cost": "cost", "takes": "takes", "rule": "rules", "unrule": "rules", "group": "group"}[op]
	if why, ok := g.Frozen[card+":"+field]; ok && field != "" {
		return fmt.Errorf("this field is frozen until a moderator looks: %s", why)
	}
	switch op {
	case "box":
		return g.box(o["b"], page)
	case "name":
		return mkText(o, "n", 1, markupLim.Name, "name")
	case "cost":
		return prices(o["c"])
	case "takes":
		if _, ok := mkInt(o["takes"], 0, markupLim.Takes); !ok {
			return fmt.Errorf("takes: 0–%d", markupLim.Takes)
		}
	case "add":
		if err := g.box(o["b"], page); err != nil {
			return err
		}
		if err := mkText(o, "n", 1, markupLim.Name, "name"); err != nil {
			return err
		}
		return prices(o["c"])
	case "unrule":
		if s, ok := o["rid"].(string); !ok || s == "" || len(s) > 64 {
			return fmt.Errorf("unrule: rule id expected")
		}
	case "rule":
		r, ok := o["rule"].(map[string]any)
		if !ok {
			return fmt.Errorf("rule: object expected")
		}
		return g.checkRule(r, card, hasCard, hasGroup)
	case "group":
		gid, _ := o["g"].(string)
		if !hasGroup(gid) {
			return fmt.Errorf("no such group")
		}
		on, ok := o["on"].(bool)
		if !ok {
			return fmt.Errorf("group: on must be true or false")
		}
		if on && g.GsOf[card] >= markupLim.GroupsPerCard {
			return fmt.Errorf("a card can be in up to %d groups", markupLim.GroupsPerCard)
		}
	case "sec":
		gid, _ := o["g"].(string)
		if gid == "" || len(gid) > 160 {
			return fmt.Errorf("group id expected")
		}
		if err := mkText(o, "n", 1, markupLim.Name, "group name"); err != nil {
			return err
		}
		if err := mkText(o, "t", 0, markupLim.RuleText, "group words"); err != nil {
			return err
		}
		mx, ok1 := mkInt(o["max"], 0, markupLim.GroupNum)
		mn, ok2 := mkInt(o["min"], 0, markupLim.GroupNum)
		_, ok3 := mkInt(o["free"], 0, markupLim.GroupNum)
		if !ok1 || !ok2 || !ok3 || (mx > 0 && mn > mx) {
			return fmt.Errorf("group: max, min, free 0–%d and min ≤ max", markupLim.GroupNum)
		}
		if by := o.str("by"); by != "takes" && by != "cards" {
			return fmt.Errorf("group: by is takes or cards")
		}
		if p, ok := o["pool"]; ok && p != nil {
			pm, ok := p.(map[string]any)
			if !ok || len(pm) > 2 {
				return fmt.Errorf("group: pool is {n, unit}")
			}
			if n, ok := mkNum(pm["n"]); !ok || math.Abs(n) > markupLim.Delta {
				return fmt.Errorf("group: pool amount out of range")
			}
			if u := pm["unit"]; u != nil {
				if s, ok := u.(string); !ok || len([]rune(s)) > markupLim.Unit {
					return fmt.Errorf("group: pool unit up to %d characters", markupLim.Unit)
				}
			}
		}
		newGroups[gid] = true
	case "unsec":
		if gid, _ := o["g"].(string); !hasGroup(gid) {
			return fmt.Errorf("no such group")
		}
	case "ask", "mech":
		return mkText(o, "text", 1, markupLim.Words, "text")
	case "look":
		if c, _ := o["col"].(string); !reCol.MatchString(c) {
			return fmt.Errorf("look: col is #rrggbb")
		}
	case "shape":
		return markupShape(o["sh"])
	case "style":
		if st := o.str("st"); st != "pick" && st != "off" {
			return fmt.Errorf("style: st is pick or off")
		}
		return markupStyle(o["s"])
	}
	return nil
}

func markupShape(v any) error {
	a, ok := v.([]any)
	if !ok || (len(a) != 0 && (len(a) < 3 || len(a) > 32)) {
		return fmt.Errorf("shape: 3–32 points, or none")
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
	for k := range r {
		if !markupRuleFields[k] {
			return fmt.Errorf("rule: unexpected field %q", k)
		}
	}
	if id, ok := r["id"].(string); !ok || id == "" || len(id) > 64 {
		return fmt.Errorf("rule: id expected")
	}
	if !markupRuleKinds[fmt.Sprint(r["k"])] {
		return fmt.Errorf("rule: unknown kind")
	}
	if err := mkText(r, "t", 0, markupLim.RuleText, "rule text"); err != nil {
		return err
	}
	if g.Rules[card] >= markupLim.RulesPerCard {
		return fmt.Errorf("up to %d rules per card", markupLim.RulesPerCard)
	}
	if v, ok := r["cards"]; ok {
		a, ok := v.([]any)
		if !ok || len(a) > 50 {
			return fmt.Errorf("rule: cards is a list")
		}
		for _, c := range a {
			if s, _ := c.(string); !hasCard(s) {
				return fmt.Errorf("rule: no such card")
			}
		}
	}
	if v, ok := r["g"]; ok {
		if s, _ := v.(string); !hasGroup(s) {
			return fmt.Errorf("rule: no such group")
		}
	}
	if v, ok := r["need"]; ok {
		if _, ok := mkInt(v, 0, 99); !ok {
			return fmt.Errorf("rule: need 0–99")
		}
	}
	if v, ok := r["n"]; ok {
		if n, ok := mkNum(v); !ok || math.Abs(n) > markupLim.Delta {
			return fmt.Errorf("rule: number out of range")
		}
	}
	// requires points: at most n instead of at least
	if v, ok := r["most"]; ok {
		if _, ok := v.(bool); !ok {
			return fmt.Errorf("rule: most is true or false")
		}
	}
	if v, ok := r["mode"]; ok && v != "add" && v != "mul" && v != "set" {
		return fmt.Errorf("rule: mode is add, mul or set")
	}
	if v, ok := r["unit"]; ok && v != nil {
		if s, ok := v.(string); !ok || len([]rune(s)) > markupLim.Unit {
			return fmt.Errorf("rule: unit up to %d characters", markupLim.Unit)
		}
	}
	if v, ok := r["ref"]; ok && v != nil {
		rm, ok := v.(map[string]any)
		if !ok {
			return fmt.Errorf("rule: ref is an object")
		}
		rp, ok := mkInt(rm["page"], 0, len(g.Pages)-1)
		if !ok {
			return fmt.Errorf("rule: ref page")
		}
		if err := g.box(rm["b"], rp); err != nil {
			return fmt.Errorf("rule ref: %w", err)
		}
	}
	return nil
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
