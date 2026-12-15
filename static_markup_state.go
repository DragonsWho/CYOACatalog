package main

// Crowd markup: the game as the client sees it (auto layer + accepted ops), rebuilt on the server for
// input checks and for the "before" column of the feed. Mirrors loadAuto (Markup/store.ts) and
// applyOps (Markup/model.ts) for the fields the server needs; prices and rules stay opaque JSON.

import (
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

var reNotWord = regexp.MustCompile(`[^\p{L}\p{N}]+`)

// mirror of pickOf() in Markup/store.ts: "pick two" in a heading = a limit of 2 (a stub until the layer says it)
var rePick = regexp.MustCompile(`(?i)\b(?:pick|choose|select|take)\s+(?:only\s+|just\s+|exactly\s+|up\s+to\s+)?(an?|one|two|three|four|five|six|\d+)\b`)
var pickNum = map[string]int{"a": 1, "an": 1, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6}

func markupPickOf(name string) int {
	m := rePick.FindStringSubmatch(name)
	if m == nil {
		return 0
	}
	if n, ok := pickNum[strings.ToLower(m[1])]; ok {
		return n
	}
	n := 0
	fmt.Sscanf(m[1], "%d", &n)
	return n
}

// mirror of norm() in Markup/store.ts and markup_layer.py
func markupNorm(s string) string {
	return strings.TrimSpace(reNotWord.ReplaceAllString(strings.ToLower(s), " "))
}

type mkCard struct {
	ID    string   `json:"id"`
	Page  int      `json:"page"`
	B     []any    `json:"b"`
	N     string   `json:"n"`
	C     any      `json:"c"`
	Takes any      `json:"takes"`
	Rules []any    `json:"rules"`
	Gs    []string `json:"gs"`
	Gone  bool     `json:"gone"`
	Sh    []any    `json:"sh,omitempty"`  // polygon in % of the frame (op shape)
	Ups   []any    `json:"ups,omitempty"` // upgrades [{n, c}] (op ups)
}

type mkGroup struct {
	ID    string    `json:"id"`
	Page  int       `json:"page"`
	B     []float64 `json:"b"` // nil: made by a player, no heading on the page
	Rule  markupOp  `json:"rule,omitempty"`
	Rules []any     `json:"rules,omitempty"` // its own rules (op grule): every card of it obeys them
	Gone  bool      `json:"gone"`
}

// markupState: cards and groups in insertion order (Map order on the client).
type markupState struct {
	Pages  [][2]float64
	Cards  map[string]*mkCard
	Groups map[string]*mkGroup
	cOrder []string
	gOrder []string
	Budget map[string]markupOp // lower-case currency → the last budget op (n, unit): the game's starting points
}

type mkRawPage struct {
	Cards []struct {
		ID string    `json:"id"`
		N  string    `json:"n"`
		B  []float64 `json:"b"`
		C  any       `json:"c"`
		R  []struct {
			K string `json:"k"`
			T string `json:"t"`
		} `json:"r"`
	} `json:"cards"`
	Secs []struct {
		ID string    `json:"id"`
		N  string    `json:"n"`
		B  []float64 `json:"b"`
	} `json:"secs"`
}

// markupLoadAuto reads the manifest and the pages' markup files (layer 1, no patch).
func markupLoadAuto(get func(rel string) ([]byte, error), key string) (*markupState, error) {
	mdata, err := get(key + "/manifest.json")
	if err != nil {
		return nil, fmt.Errorf("no bundle")
	}
	var m struct {
		Pages []struct {
			W      float64 `json:"w"`
			H      float64 `json:"h"`
			Markup string  `json:"markup"`
		} `json:"pages"`
	}
	if err := json.Unmarshal(mdata, &m); err != nil {
		return nil, fmt.Errorf("bad manifest")
	}
	s := &markupState{Cards: map[string]*mkCard{}, Groups: map[string]*mkGroup{}}
	for pi, p := range m.Pages {
		s.Pages = append(s.Pages, [2]float64{p.W, p.H})
		if p.Markup == "" {
			continue
		}
		data, err := get(key + "/files/" + p.Markup)
		if err != nil {
			continue
		}
		var raw mkRawPage
		if json.Unmarshal(data, &raw) != nil {
			continue
		}
		seen := map[string]int{}
		for _, rc := range raw.Cards {
			base := fmt.Sprintf("%d:%s", pi, markupNorm(rc.N))
			seen[base]++
			id := rc.ID
			if id == "" {
				id = base
				if k := seen[base]; k > 1 {
					id = fmt.Sprintf("%s~%d", base, k)
				}
			}
			b := make([]any, len(rc.B))
			for i, v := range rc.B {
				b[i] = v
			}
			rules := make([]any, len(rc.R))
			for i := range rc.R {
				rules[i] = map[string]any{"id": fmt.Sprintf("a%d", i), "k": rc.R[i].K, "t": rc.R[i].T}
			}
			s.putCard(&mkCard{ID: id, Page: pi, B: b, N: rc.N, C: rc.C, Takes: float64(1), Rules: rules})
		}
		gseen := map[string]int{}
		for _, sc := range raw.Secs {
			base := fmt.Sprintf("%d:§%s", pi, markupNorm(sc.N))
			gseen[base]++
			id := sc.ID
			if id == "" {
				id = base
				if k := gseen[base]; k > 1 {
					id = fmt.Sprintf("%s~%d", base, k)
				}
			}
			mx := markupPickOf(sc.N)
			t := ""
			if mx > 0 {
				t = sc.N
			}
			s.putGroup(&mkGroup{ID: id, Page: pi, B: sc.B, Rule: markupOp{"n": sc.N, "max": float64(mx), "min": float64(0), "free": float64(0), "pool": nil, "by": "takes", "t": t}})
		}
	}
	for _, id := range s.cOrder {
		c := s.Cards[id]
		if g := s.groupAt(c.Page, mkY(c.B)); g != "" {
			c.Gs = []string{g}
		}
	}
	return s, nil
}

func mkY(b []any) float64 {
	if len(b) < 2 {
		return 0
	}
	f, _ := b[1].(float64)
	return f
}

func (s *markupState) putCard(c *mkCard) {
	if _, ok := s.Cards[c.ID]; !ok {
		s.cOrder = append(s.cOrder, c.ID)
	}
	s.Cards[c.ID] = c
}

func (s *markupState) putGroup(g *mkGroup) {
	if _, ok := s.Groups[g.ID]; !ok {
		s.gOrder = append(s.gOrder, g.ID)
	}
	s.Groups[g.ID] = g
}

// mirror of groupAt: the nearest visible heading above (page, y)
func (s *markupState) groupAt(page int, y float64) string {
	var best *mkGroup
	for _, id := range s.gOrder {
		g := s.Groups[id]
		if len(g.B) < 2 || g.Gone || g.Page > page || (g.Page == page && g.B[1] > y) {
			continue
		}
		if best == nil || g.Page > best.Page || (g.Page == best.Page && g.B[1] > best.B[1]) {
			best = g
		}
	}
	if best == nil {
		return ""
	}
	return best.ID
}

// apply one op, as applyOps does
func (s *markupState) apply(o markupOp) {
	op, card := o.str("op"), o.str("card")
	page, _ := mkNum(o["page"])
	switch op {
	case "budget":
		if s.Budget == nil {
			s.Budget = map[string]markupOp{}
		}
		s.Budget[strings.ToLower(o.str("unit"))] = markupOp{"n": o["n"], "unit": o["unit"]}
		return
	case "sec":
		g := s.Groups[o.str("g")]
		rule := markupOp{}
		for _, k := range []string{"n", "max", "min", "free", "pool", "by", "t"} {
			rule[k] = o[k]
		}
		if o["tag"] == true {
			rule["tag"] = true
		}
		if g != nil {
			g.Rule, g.Gone = rule, false
		} else {
			s.putGroup(&mkGroup{ID: o.str("g"), Page: int(page), Rule: rule})
		}
		return
	case "unsec":
		if g := s.Groups[o.str("g")]; g != nil {
			g.Gone = true
		}
		return
	case "grule", "gunrule":
		if g := s.Groups[o.str("g")]; g != nil {
			g.Rules = applyRule(g.Rules, o)
		}
		return
	case "add":
		b, _ := o["b"].([]any)
		c := &mkCard{ID: card, Page: int(page), B: b, N: o.str("n"), C: o["c"], Takes: float64(1)}
		if g := s.groupAt(int(page), mkY(b)); g != "" {
			c.Gs = []string{g}
		}
		s.putCard(c)
		return
	}
	c := s.Cards[card]
	if c == nil {
		return
	}
	switch op {
	case "box":
		c.B, _ = o["b"].([]any)
	case "name":
		c.N = o.str("n")
	case "cost":
		c.C = o["c"]
	case "takes":
		c.Takes = o["takes"]
	case "ups":
		c.Ups, _ = o["ups"].([]any)
	case "shape":
		c.Sh, _ = o["sh"].([]any)
	case "rule", "unrule":
		c.Rules = applyRule(c.Rules, o)
	case "group":
		g := o.str("g")
		out := []string{}
		for _, x := range c.Gs {
			if x != g {
				out = append(out, x)
			}
		}
		if on, _ := o["on"].(bool); on {
			out = append(out, g)
		}
		c.Gs = out
	case "del":
		c.Gone = true
	case "undel":
		c.Gone = false
	}
}

// applyRule: a rule op (rule / grule replaces in place or appends, unrule / gunrule removes) on a list of rules
func applyRule(rules []any, o markupOp) []any {
	rid := o.ruleID()
	if op := o.str("op"); op == "unrule" || op == "gunrule" {
		out := rules[:0:0]
		for _, r := range rules {
			if m, _ := r.(map[string]any); m == nil || m["id"] != rid {
				out = append(out, r)
			}
		}
		return out
	}
	for i, r := range rules {
		if m, _ := r.(map[string]any); m != nil && m["id"] == rid {
			out := append([]any{}, rules...)
			out[i] = o["rule"]
			return out
		}
	}
	// a new rule that says what one there already says (an accepted twin of an existing rule) is not added again
	if nr, _ := o["rule"].(map[string]any); nr != nil {
		k := mkRuleKey(nr)
		for _, r := range rules {
			if m, _ := r.(map[string]any); m != nil && mkRuleKey(m) == k {
				return rules
			}
		}
	}
	return append(append([]any{}, rules...), o["rule"])
}

// mkRuleKey: what a rule does, without its id (mirror of ruleKey in Markup/model.ts): kind, targets, numbers; the
// words count only for a rule with no target (a note, a text-only requirement)
func mkRuleKey(r map[string]any) string {
	var cards []string
	if a, _ := r["cards"].([]any); a != nil {
		for _, c := range a {
			if s, _ := c.(string); s != "" {
				cards = append(cards, s)
			}
		}
	}
	sort.Strings(cards)
	num := func(k string) string {
		if v, ok := mkNum(r[k]); ok {
			return strconv.FormatFloat(v, 'f', -1, 64)
		}
		return ""
	}
	str := func(k string) string { s, _ := r[k].(string); return s }
	mode := str("mode")
	if mode == "add" {
		mode = ""
	}
	key := strings.Join([]string{str("k"), strings.Join(cards, ","), str("g"), num("n"), num("need"), mode,
		strings.ToLower(strings.TrimSpace(str("unit"))), fmt.Sprint(r["most"] == true)}, "|")
	// the 2026-12 fields, only when there: keys of older rules stay as they were
	unless, gs := mkStrs(r["unless"]), mkStrs(r["gs"])
	sort.Strings(unless)
	sort.Strings(gs)
	if extra := num("per") + ";" + strings.Join(unless, ",") + ";" + strings.Join(gs, ",") + ";" + mkJSON(r["ns"]) + ";" + mkJSON(r["c"]); extra != ";;;;" {
		key += "|" + extra
	}
	if len(cards) == 0 && str("g") == "" && num("n") == "" && len(gs) == 0 && r["ns"] == nil && r["c"] == nil {
		key += "|" + strings.TrimSpace(str("t"))
	}
	return key
}

// mkJSON: a value as compact JSON ("" for none)
func mkJSON(v any) string {
	if v == nil {
		return ""
	}
	b, _ := json.Marshal(v)
	return string(b)
}

// card returns a copy of a card with gone groups dropped (as applyOps does at the end).
// Lists are never null in the copy: the client reads it as a card (feed "was"), where no price is [].
func (s *markupState) card(id string) *mkCard {
	c := s.Cards[id]
	if c == nil {
		return nil
	}
	cp := *c
	cp.Gs = []string{}
	for _, g := range c.Gs {
		if x := s.Groups[g]; x != nil && !x.Gone {
			cp.Gs = append(cp.Gs, g)
		}
	}
	cp.Rules = append([]any{}, c.Rules...)
	if cp.C == nil {
		cp.C = []any{}
	}
	return &cp
}

// game: what the input checks need. frozen: "card:field" → why.
func (s *markupState) game(frozen map[string]string) *markupGame {
	g := &markupGame{Pages: s.Pages, Cards: map[string]bool{}, Groups: map[string]bool{},
		Rules: map[string][]string{}, GsOf: map[string][]string{}, Frozen: frozen, Names: map[string]string{}}
	for id := range s.Cards {
		c := s.card(id)
		g.Cards[id] = true
		for _, r := range c.Rules {
			if m, _ := r.(map[string]any); m != nil {
				rid, _ := m["id"].(string)
				g.Rules[id] = append(g.Rules[id], rid)
			}
		}
		g.GsOf[id] = c.Gs
		g.Names[id] = c.N
	}
	for id, x := range s.Groups {
		g.Groups[id] = true
		g.Names[id] = x.Rule.str("n")
		for _, r := range x.Rules {
			if m, _ := r.(map[string]any); m != nil {
				rid, _ := m["id"].(string)
				g.Rules["§"+id] = append(g.Rules["§"+id], rid)
			}
		}
	}
	if g.Frozen == nil {
		g.Frozen = map[string]string{}
	}
	return g
}
