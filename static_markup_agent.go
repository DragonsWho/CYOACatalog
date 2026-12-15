package main

// Agent desk for crowd markup: a moderator (or the cloud agent's account) edits a game's markup with short typed
// lines instead of clicks. Every line becomes the same ops the player's editor sends and goes through create():
// the same checks, limits, trust and log. Nothing here touches the viewer or the bake.
//
//	GET  /api/custom/markup/agent/state?game=[&page=p3]   the game as it is out now: cards #1…, groups g1…, one text line each
//	GET  /api/custom/markup/agent/resolve?game=  a slug or a link → the bundle key, title, slug, likes
//	POST /api/custom/markup/agent/cmd           {game, text, why?, dry?, hold?} → ops per line (dry: shown, not saved)
//
// A line: <card> <command>[; <command>…] [-- reason]. Card: #12 (number from state), @<id>, or "Name"; the same card
// may be named again after ";" (another card goes on a new line). A name / note runs on until the next command, or
// goes in quotes when it holds ";". Commands: price 3 CP, 1 Drawback | price 1 Coin +2 Blood (a signed amount starts
// a part) | price +2 CP (a gain) | price free; name <text>; takes <n> | takes any (= 0);
// top|bottom|left|right -20 / +20 / up 20 / down 20 / =250; move <dx> <dy>; grow <n>; box x0 y0 x1 y1;
// del | undel; join g3 | leave g3; ups none | ups Better: 2 CP; Best: 4 CP.
// A new card: add p<page> x0 y0 x1 y1 [name] [| price]. Several cards at once: #12,#14-#18 <commands>.
// One currency read several ways: unit p => Points (all pages) or p2 unit p => Points. Lines starting with // are skipped.
// Card rules: requires #10 | #11 (or #10,#11: any one) | requires all #10,#11 (or #10 & #11) | requires 2 of #10-#14 |
// requires 1 of … (= any one) | requires g3 | requires 2 of g3 | requires g3,g4 (their cards) | excludes #11 | g3 |
// cost_mod -2 CP with #3 | g2 (x0.5, =3 CP) | cost_give -1 CP to #5 | force #5 | grants #5 (free) | roll <words> |
// price 3 if #5 else 5 | price 5 then 30 then 60 (per take) | price 5 CP | 10 GP (or pay; also: or 10 GP) |
// requires / excludes … unless #9 | cost_mod … with g3 each [N] | grants +1 CP with g3 each 2 (see static_markup_agent_rules.go) |
// note <words> | needs 5 Points | needs ..10 Points | needs 1..10 Points | unrule <id> | rule none. The game: budget
// 100 Points. group g3 (its only group; group none). Groups: group new p0 Name [| max 1 min 0 free 0];
// g3 name …; max 2; min 1; free 1; cards #12,#14-#18 (moves them here) | also #12 (adds, keeps their groups); del | undel;
// max as g3; tag; requires / excludes / note / cost_mod / grants / unrule (its own rules). g3,g4 at most 1. tag new p0 Fire.
// game= takes the key, the game's slug or a link.
// A line that changes nothing (a unit no price is in, rule none without rules, a card already in the group) is
// skipped with a note; a line not understood stops the whole text.

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

const mkAgentMaxLines = 200

// mkNumbered: the state with stable handles – cards by their place in insertion order (auto layer, then adds),
// groups the same way. Numbers hold while the auto layer stays; @id always holds.
type mkNumbered struct {
	st     *markupState
	cardNo map[string]int
	grpNo  map[string]int
}

func numberState(st *markupState) *mkNumbered {
	n := &mkNumbered{st: st, cardNo: map[string]int{}, grpNo: map[string]int{}}
	for i, id := range st.cOrder {
		n.cardNo[id] = i + 1
	}
	for i, id := range st.gOrder {
		n.grpNo[id] = i + 1
	}
	return n
}

func mkFmt(f float64) string { return strconv.FormatFloat(f, 'f', -1, 64) }

// priceText: a price as the game writes it – a spend without a sign, a gain with "+", none = "free"
func priceText(c any) string {
	a, _ := c.([]any)
	if len(a) == 0 {
		return "free"
	}
	var parts []string
	for _, p := range a {
		pa, _ := p.([]any)
		if len(pa) != 2 {
			continue
		}
		d, _ := mkNum(pa[0])
		u, _ := pa[1].(string)
		s := mkFmt(math.Abs(d))
		if d > 0 {
			s = "+" + s
		}
		if u != "" {
			s += " " + u
		}
		parts = append(parts, s)
	}
	return strings.Join(parts, ", ")
}

func boxText(b []any) string {
	var p []string
	for _, x := range b {
		f, _ := mkNum(x)
		p = append(p, mkFmt(math.Round(f)))
	}
	return "[" + strings.Join(p, " ") + "]"
}

func (n *mkNumbered) cardLabel(id string) string {
	c := n.st.Cards[id]
	if c == nil {
		return id
	}
	name := c.N
	if name == "" {
		name = "(no name)"
	}
	return fmt.Sprintf("#%d %s", n.cardNo[id], name)
}

// cardLine: one card in one line, for the state text and the before / after of a command
func (n *mkNumbered) cardLine(id string) string {
	c := n.st.card(id)
	if c == nil {
		return id
	}
	s := fmt.Sprintf("%s p%d %s – %s", n.cardLabel(id), c.Page, boxText(c.B), priceText(c.C))
	if t, ok := mkNum(c.Takes); ok && t != 1 {
		if t == 0 {
			s += " · takes any"
		} else {
			s += " · takes " + mkFmt(t)
		}
	}
	for _, g := range c.Gs {
		s += fmt.Sprintf(" · g%d", n.grpNo[g])
	}
	if len(c.Rules) > 0 {
		s += " · rules: " + n.rulesText(c.Rules)
	}
	if len(c.Ups) > 0 {
		var u []string
		for _, x := range c.Ups {
			m, _ := x.(map[string]any)
			nm, _ := m["n"].(string)
			u = append(u, nm+": "+priceText(m["c"]))
		}
		s += " · ups " + strings.Join(u, "; ")
	}
	if c.Gone {
		s += " · NOT A CARD"
	}
	return s
}

// rulesText: a card's or group's rules in a few words, with the ids "unrule" takes: a0 requires #10|#11; a1 note "…"
func (n *mkNumbered) rulesText(rules []any) string {
	var out []string
	for _, r := range rules {
		m, _ := r.(map[string]any)
		if m == nil {
			continue
		}
		id, _ := m["id"].(string)
		k, _ := m["k"].(string)
		x := id + " " + k
		if cs, _ := m["cards"].([]any); len(cs) > 0 {
			var nos []string
			for _, c := range cs {
				cid, _ := c.(string)
				if no := n.cardNo[cid]; no > 0 {
					nos = append(nos, fmt.Sprintf("#%d", no))
				} else {
					nos = append(nos, cid)
				}
			}
			sep := "|"
			if need, ok := mkNum(m["need"]); ok && need == 0 {
				sep = "&"
			} else if ok && need > 1 {
				x += " " + mkFmt(need) + " of"
			}
			x += " " + strings.Join(nos, sep)
		}
		if g, _ := m["g"].(string); g != "" {
			x += fmt.Sprintf(" g%d", n.grpNo[g])
		}
		if v, ok := mkNum(m["n"]); ok {
			// requires points: a threshold – at least n, or at most n (most)
			if k == "requires" && len(m) > 0 && m["cards"] == nil && m["g"] == nil {
				if most, _ := m["most"].(bool); most {
					x += " ≤"
				} else {
					x += " ≥"
				}
			}
			x += " " + mkFmt(v)
			if u, _ := m["unit"].(string); u != "" {
				x += " " + u
			}
		}
		if gs := mkStrs(m["gs"]); len(gs) > 0 {
			var nos []string
			for _, g := range gs {
				nos = append(nos, fmt.Sprintf("g%d", n.grpNo[g]))
			}
			x += " " + strings.Join(nos, ",")
		}
		if ns, _ := m["ns"].([]any); len(ns) > 0 {
			var vs []string
			for _, v := range ns {
				f, _ := mkNum(v)
				vs = append(vs, mkFmt(f))
			}
			x += " " + strings.Join(vs, " then ")
			if u, _ := m["unit"].(string); u != "" && m["n"] == nil {
				x += " " + u
			}
		}
		if c, _ := m["c"].([]any); len(c) > 0 {
			x += " " + priceText(c)
		}
		if per, ok := mkNum(m["per"]); ok {
			x += " each " + mkFmt(per)
		}
		if un := mkStrs(m["unless"]); len(un) > 0 {
			var nos []string
			for _, c := range un {
				nos = append(nos, fmt.Sprintf("#%d", n.cardNo[c]))
			}
			x += " unless " + strings.Join(nos, "|")
		}
		if t, _ := m["t"].(string); t != "" {
			if r := []rune(t); len(r) > 40 {
				t = string(r[:39]) + "…"
			}
			x += fmt.Sprintf(" %q", t)
		}
		// "X REQUIRED" read as words only: nothing checks it – said, with the cards its words name
		if (k == "requires" || k == "excludes") && m["cards"] == nil && m["g"] == nil && m["n"] == nil {
			x += " [text only – checks nothing" + n.namedIn(m["t"]) + "]"
		}
		out = append(out, x)
	}
	return strings.Join(out, "; ")
}

// repeatedPages: a game uploaded twice (a PNG and a JPG of the same page) has every card twice – a later page whose
// cards' names are mostly an earlier page's, said with the command that takes its cards out
func (n *mkNumbered) repeatedPages() []string {
	type pg struct {
		names map[string]bool
		nos   []int
	}
	pages := make([]pg, len(n.st.Pages))
	for i := range pages {
		pages[i].names = map[string]bool{}
	}
	for _, id := range n.st.cOrder {
		c := n.st.card(id)
		if c == nil || c.Gone || c.Page < 0 || c.Page >= len(pages) {
			continue
		}
		if nm := markupNorm(c.N); nm != "" {
			pages[c.Page].names[nm] = true
		}
		pages[c.Page].nos = append(pages[c.Page].nos, n.cardNo[id])
	}
	var out []string
	for j := range pages {
		for i := 0; i < j; i++ {
			a, b := pages[i], pages[j]
			if len(b.names) < 4 || len(a.names) < 4 {
				continue
			}
			same := 0
			for nm := range b.names {
				if a.names[nm] {
					same++
				}
			}
			if same*5 >= len(b.names)*4 { // 80 % of its names
				out = append(out, fmt.Sprintf("p%d repeats p%d (%d of %d card names the same) – if it is the same picture twice: %s del", j, i, same, len(b.names), strings.ReplaceAll(foldNos(b.nos), ", ", ",")))
				break
			}
		}
	}
	return out
}

// namedIn: the cards a rule's words name (names of 4+ letters, up to 3) – "; link: #12 Fire" – to point the rule at
func (n *mkNumbered) namedIn(t any) string {
	s, _ := t.(string)
	low := " " + markupNorm(s) + " "
	var hits []string
	for _, id := range n.st.cOrder {
		c := n.st.card(id)
		nm := markupNorm(c.N)
		if c.Gone || len([]rune(nm)) < 4 || !strings.Contains(low, " "+nm+" ") {
			continue
		}
		hits = append(hits, fmt.Sprintf("#%d %s", n.cardNo[id], c.N))
		if len(hits) == 3 {
			break
		}
	}
	if len(hits) == 0 {
		return ""
	}
	return "; its words name " + strings.Join(hits, ", ")
}

func (n *mkNumbered) groupLine(id string) string {
	g := n.st.Groups[id]
	s := fmt.Sprintf("g%d %s", n.grpNo[id], g.Rule.str("n"))
	if mx, _ := mkNum(g.Rule["max"]); mx > 0 {
		s += " · max " + mkFmt(mx)
	}
	if mn, _ := mkNum(g.Rule["min"]); mn > 0 {
		s += " · min " + mkFmt(mn)
	}
	if fr, _ := mkNum(g.Rule["free"]); fr > 0 {
		s += " · first " + mkFmt(fr) + " free"
	}
	if g.Rule["tag"] == true {
		s += " · TAG (names cards for rules; no limit)"
	}
	if len(g.Rules) > 0 {
		s += " · rules: " + n.rulesText(g.Rules)
	}
	if g.Gone {
		s += " · NOT A GROUP"
	}
	return s
}

// text: the game page by page (page < 0: every page): its groups, then its cards (open = proposals waiting on the
// card). The currencies head it, always over the whole game: a rare one is often a misread to fix.
func (n *mkNumbered) text(open map[string]int, page int) string {
	var b strings.Builder
	b.WriteString(n.unitsText())
	if bt := n.budgetText(); bt != "" {
		b.WriteString("budget: " + bt + "\n")
	}
	for _, r := range n.repeatedPages() {
		b.WriteString("REPEATED PAGE: " + r + "\n")
	}
	for pi, p := range n.st.Pages {
		if page >= 0 && pi != page {
			continue
		}
		fmt.Fprintf(&b, "== page p%d %s×%s ==\n", pi, mkFmt(p[0]), mkFmt(p[1]))
		for _, id := range n.st.gOrder {
			if n.st.Groups[id].Page == pi {
				b.WriteString(n.groupLine(id) + "\n")
			}
		}
		for _, id := range n.st.cOrder {
			if n.st.Cards[id].Page == pi {
				line := n.cardLine(id)
				if k := open[id]; k > 0 {
					line += fmt.Sprintf(" · open %d", k)
				}
				b.WriteString(line + "\n")
			}
		}
	}
	return b.String()
}

type mkUnit struct {
	U     string   `json:"u"`
	N     int      `json:"n"`
	Cards []string `json:"cards"`
	Rare  bool     `json:"rare,omitempty"`
	Like  string   `json:"like,omitempty"` // a common unit this one may be a spelling of
}

const mkRareUnit = 5

// units: the currencies the game's prices use and the cards that use each, most used first. The top one and any
// on more than five cards are the game's own; the rest are rare – often the auto layer's misread of a word near
// the price – and each names its cards, so the agent fixes them (and sees "power" next to "Power" at once).
func (n *mkNumbered) units() []mkUnit {
	idx := map[string]int{}
	var out []mkUnit
	for _, id := range n.st.cOrder {
		c := n.st.Cards[id]
		if c.Gone {
			continue
		}
		seen := map[string]bool{}
		a, _ := c.C.([]any)
		for _, p := range a {
			pa, _ := p.([]any)
			if len(pa) != 2 {
				continue
			}
			u, _ := pa[1].(string)
			if u == "" {
				u = "(none)"
			}
			if seen[u] {
				continue
			}
			seen[u] = true
			i, ok := idx[u]
			if !ok {
				i = len(out)
				idx[u] = i
				out = append(out, mkUnit{U: u})
			}
			out[i].N++
			out[i].Cards = append(out[i].Cards, fmt.Sprintf("#%d", n.cardNo[id]))
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].N > out[j].N })
	key := func(u string) string { return strings.TrimSuffix(strings.ToLower(strings.TrimSpace(u)), "s") }
	for i := range out {
		out[i].Rare = i > 0 && out[i].N <= mkRareUnit
		if !out[i].Rare {
			continue
		}
		for _, c := range out[:i] {
			if !c.Rare && key(c.U) == key(out[i].U) {
				out[i].Like = c.U
				break
			}
		}
	}
	return out
}

func (n *mkNumbered) unitsText() string {
	us := n.units()
	if len(us) == 0 {
		return ""
	}
	var common, rare []string
	for _, u := range us {
		if u.Rare {
			s := fmt.Sprintf("  %s ×%d: %s", u.U, u.N, strings.Join(u.Cards, " "))
			if u.Like != "" {
				s += fmt.Sprintf("  – same as %s?", u.Like)
			}
			rare = append(rare, s)
			continue
		}
		s := fmt.Sprintf("%s ×%d", u.U, u.N)
		if u.N <= mkRareUnit {
			s += " (" + strings.Join(u.Cards, " ") + ")"
		}
		common = append(common, s)
	}
	out := "units: " + strings.Join(common, " · ") + "\n"
	if len(rare) > 0 {
		out += fmt.Sprintf("rare units: %d (5 cards or fewer – often a misread; fix the cards, or unit X => Y):\n", len(rare)) +
			strings.Join(rare, "\n") + "\n"
	}
	return out
}

// groupBefore: a group as the feed shows it before an edit ("wasG", shaped as MkGroup), with its cards now – their
// ids, names and the numbers the agent desk gives them (#N) – so a group edit can be judged without the page
func (st *markupState) groupBefore(gid string) markupOp {
	x := st.Groups[gid]
	if x == nil {
		return nil
	}
	g := markupOp{"id": x.ID, "page": x.Page, "b": x.B, "gone": x.Gone, "rules": append([]any{}, x.Rules...)}
	for k, v := range x.Rule {
		g[k] = v
	}
	cards := []any{}
	for i, id := range st.cOrder {
		c := st.card(id)
		if c.Gone || !contains(c.Gs, gid) {
			continue
		}
		cards = append(cards, map[string]any{"id": id, "n": c.N, "no": i + 1, "page": c.Page, "b": c.B})
	}
	g["members"] = cards // not "cards": a group's cards on the client are ids
	return g
}

// budgetText: the game's starting points ("100 Points · 3 Perks"), as the budget ops set them
func (n *mkNumbered) budgetText() string {
	var out []string
	for _, o := range n.st.Budget {
		v, _ := mkNum(o["n"])
		u, _ := o["unit"].(string)
		out = append(out, strings.TrimSpace(mkFmt(v)+" "+u))
	}
	sort.Strings(out)
	return strings.Join(out, " · ")
}

// refsOf: the cards the ops name – the card each edits, the cards its rule points at – with their number (#N)
func (st *markupState) refsOf(ops []markupOp) map[string]mkRef {
	ids, gs := map[string]bool{}, map[string]bool{}
	for _, o := range ops {
		if g := o.str("g"); g != "" {
			gs[g] = true
		}
		if r := asMap(o["rule"]); r != nil {
			if g, _ := r["g"].(string); g != "" {
				gs[g] = true
			}
		}
		if c := o.str("card"); c != "" {
			ids[c] = true
		}
		if r := asMap(o["rule"]); r != nil {
			if cs, _ := r["cards"].([]any); cs != nil {
				for _, c := range cs {
					if s, _ := c.(string); s != "" {
						ids[s] = true
					}
				}
			}
		}
	}
	if len(ids) == 0 && len(gs) == 0 {
		return nil
	}
	out := map[string]mkRef{}
	for i, id := range st.cOrder {
		if ids[id] {
			c := st.Cards[id]
			out[id] = mkRef{N: c.N, No: i + 1, Page: c.Page, B: c.B}
		}
	}
	// the groups it names, by their names and desk numbers (g3) – a player's new group was shown as "g-mxlv…"
	for i, id := range st.gOrder {
		if gs[id] {
			g := st.Groups[id]
			var b []any
			for _, v := range g.B {
				b = append(b, v)
			}
			out[id] = mkRef{N: g.Rule.str("n"), No: i + 1, Page: g.Page, B: b, G: true}
		}
	}
	return out
}

// openByCard: proposals waiting, counted by action, per card
func (s *markupSvc) openByCard(game string) map[string]int {
	var rows []struct {
		Card string `db:"card"`
		N    int    `db:"n"`
	}
	_ = s.app.DB().Select("card", "COUNT(DISTINCT batch) AS n").From(mkEdits).
		Where(dbx.HashExp{"game": game, "state": "proposed"}).GroupBy("card").All(&rows)
	out := map[string]int{}
	for _, r := range rows {
		out[r.Card] = r.N
	}
	return out
}

// ---------------------------------------------------------------- parsing

var (
	reAgCardNo = regexp.MustCompile(`^#(\d+)$`)
	reAgGrpNo  = regexp.MustCompile(`^g(\d+)$`)
	reAgPage   = regexp.MustCompile(`^p(\d+)$`)
	reAgAmount = regexp.MustCompile(`^([+-]?)(\d+(?:\.\d+)?)\s*(.*)$`)
	reAgSigned = regexp.MustCompile(`^[+-]\d`)
)

// splitRef: the card reference at the start of a line and the rest
func splitRef(line string) (ref, rest string, err error) {
	if strings.HasPrefix(line, `"`) {
		end := strings.Index(line[1:], `"`)
		if end < 0 {
			return "", "", fmt.Errorf(`the card's name has no closing quote`)
		}
		return line[:end+2], strings.TrimSpace(line[end+2:]), nil
	}
	f := strings.SplitN(line, " ", 2)
	if len(f) < 2 {
		return f[0], "", nil
	}
	return f[0], strings.TrimSpace(f[1]), nil
}

func (n *mkNumbered) findCard(ref string) (string, error) {
	if m := reAgCardNo.FindStringSubmatch(ref); m != nil {
		i, _ := strconv.Atoi(m[1])
		if i < 1 || i > len(n.st.cOrder) {
			return "", fmt.Errorf("no card %s (the game has #1–#%d)", ref, len(n.st.cOrder))
		}
		return n.st.cOrder[i-1], nil
	}
	if strings.HasPrefix(ref, "@") {
		id := ref[1:]
		if n.st.Cards[id] == nil {
			return "", fmt.Errorf("no card with id %s", id)
		}
		return id, nil
	}
	if strings.HasPrefix(ref, `"`) {
		want := markupNorm(strings.Trim(ref, `"`))
		var hits []string
		for _, id := range n.st.cOrder {
			if markupNorm(n.st.Cards[id].N) == want {
				hits = append(hits, id)
			}
		}
		switch len(hits) {
		case 0:
			return "", fmt.Errorf("no card named %s", ref)
		case 1:
			return hits[0], nil
		}
		var nos []string
		for _, h := range hits {
			nos = append(nos, fmt.Sprintf("#%d", n.cardNo[h]))
		}
		return "", fmt.Errorf("%d cards are named %s (%s) – use the number", len(hits), ref, strings.Join(nos, ", "))
	}
	return "", fmt.Errorf("a line starts with the card: #12, @id or \"Name\" (got %q)", ref)
}

var reAgList = regexp.MustCompile(`^#\d+(?:-#?\d+)?(?:,#?\d+(?:-#?\d+)?)*$`)

// findCards: one card, or a list "#12,#14-#18" (one action for all of them)
func (n *mkNumbered) findCards(ref string) ([]string, error) {
	if !reAgList.MatchString(ref) || !strings.ContainsAny(ref, ",-") {
		id, err := n.findCard(ref)
		return []string{id}, err
	}
	var out []string
	seen := map[string]bool{}
	for _, part := range strings.Split(strings.ReplaceAll(ref, "#", ""), ",") {
		lo, hi, _ := strings.Cut(part, "-")
		a, _ := strconv.Atoi(lo)
		b := a
		if hi != "" {
			b, _ = strconv.Atoi(hi)
		}
		if b < a || b-a > 300 {
			return nil, fmt.Errorf("a range goes up: #%d-#%d", a, b)
		}
		for i := a; i <= b; i++ {
			id, err := n.findCard(fmt.Sprintf("#%d", i))
			if err != nil {
				return nil, err
			}
			if !seen[id] {
				seen[id] = true
				out = append(out, id)
			}
		}
	}
	return out, nil
}

func (n *mkNumbered) findGroup(ref string) (string, error) {
	if m := reAgGrpNo.FindStringSubmatch(ref); m != nil {
		i, _ := strconv.Atoi(m[1])
		if i < 1 || i > len(n.st.gOrder) {
			return "", fmt.Errorf("no group %s (the game has g1–g%d)", ref, len(n.st.gOrder))
		}
		return n.st.gOrder[i-1], nil
	}
	if strings.HasPrefix(ref, "@") && n.st.Groups[ref[1:]] != nil {
		return ref[1:], nil
	}
	return "", fmt.Errorf("a group is g3 or @id (got %q)", ref)
}

// parsePrice: "3 CP, 1 Drawback" (spends), "+2 CP" (a gain), "free". A part without a unit takes `unit`.
func parsePrice(s string, unit any) ([]any, error) {
	s = strings.TrimSpace(s)
	switch strings.ToLower(s) {
	case "free", "none", "0", "nothing", "-":
		return []any{}, nil
	}
	var out []any
	var parts []string
	for _, part := range strings.Split(s, ",") {
		// "1 Orichalcum coin +2 Blood": a signed amount after a currency starts the next part
		var cur []string
		for _, t := range strings.Fields(part) {
			if len(cur) > 0 && reAgSigned.MatchString(t) {
				if m := reAgAmount.FindStringSubmatch(strings.Join(cur, " ")); m != nil && m[3] != "" {
					parts = append(parts, strings.Join(cur, " "))
					cur = nil
				}
			}
			cur = append(cur, t)
		}
		parts = append(parts, strings.Join(cur, " "))
	}
	for _, part := range parts {
		m := reAgAmount.FindStringSubmatch(strings.TrimSpace(part))
		if m == nil {
			return nil, fmt.Errorf("%q: a price part is a number and a currency (3 CP, +2 CP for a gain, free)", strings.TrimSpace(part))
		}
		for _, w := range strings.Fields(m[3]) {
			if _, err := strconv.ParseFloat(w, 64); err == nil {
				return nil, fmt.Errorf("%q: two amounts in one part – put a comma between the currencies (1 Coin, 2 Blood) or a sign (+2 Blood is a gain)", strings.TrimSpace(part))
			}
		}
		d, _ := strconv.ParseFloat(m[2], 64)
		if m[1] != "+" {
			d = -d // a plain number is what the card costs
		}
		var u any = strings.TrimSpace(m[3])
		if u == "" {
			u = unit
		}
		out = append(out, []any{d, u})
	}
	return out, nil
}

// signFlip: a price whose part turned from a gain to a spend or back (matched by currency, or the only part to the
// only part) – said once, on that line only, since "price 20" is a spend and the card may have read "+20"
func signFlip(old, nw any) string {
	oa, _ := old.([]any)
	na, _ := nw.([]any)
	part := func(p any) (float64, string, bool) {
		pa, _ := p.([]any)
		if len(pa) != 2 {
			return 0, "", false
		}
		d, _ := mkNum(pa[0])
		u, _ := pa[1].(string)
		return d, strings.ToLower(strings.TrimSpace(u)), true
	}
	for _, np := range na {
		nd, nu, ok := part(np)
		if !ok || nd == 0 {
			continue
		}
		for _, op := range oa {
			od, ou, ok := part(op)
			if !ok || od == 0 || (ou != nu && !(len(oa) == 1 && len(na) == 1)) {
				continue
			}
			if (od > 0) != (nd > 0) {
				kind := map[bool]string{true: "a gain", false: "a spend"}
				return fmt.Sprintf("the sign flipped: was %s (%s), now %s (%s); a gain is written +%s",
					priceText(old), kind[od > 0], priceText(nw), kind[nd > 0], mkFmt(math.Abs(nd)))
			}
		}
	}
	return ""
}

// firstUnit: the currency of the card's first price part (a bare "price 3" keeps it)
func firstUnit(c any) any {
	a, _ := c.([]any)
	if len(a) > 0 {
		if pa, _ := a[0].([]any); len(pa) == 2 {
			return pa[1]
		}
	}
	return nil
}

func agFloats(f []string, n int) ([]float64, error) {
	if len(f) != n {
		return nil, fmt.Errorf("expected %d numbers", n)
	}
	out := make([]float64, n)
	for i, x := range f {
		v, err := strconv.ParseFloat(x, 64)
		if err != nil {
			return nil, fmt.Errorf("%q is not a number", x)
		}
		out[i] = v
	}
	return out, nil
}

// edgeMove: "-20" / "+20" / "up 20" / "=250" for one edge → its new value
func edgeMove(edge string, cur float64, args []string) (float64, error) {
	if len(args) == 2 {
		v, err := strconv.ParseFloat(args[1], 64)
		if err != nil || v < 0 {
			return 0, fmt.Errorf("%s %s needs a distance in px", edge, args[0])
		}
		switch args[0] {
		case "up", "left":
			return cur - v, nil
		case "down", "right":
			return cur + v, nil
		}
		return 0, fmt.Errorf("%s moves up, down, left or right", edge)
	}
	if len(args) != 1 {
		return 0, fmt.Errorf("%s -20 / +20 / up 20 / =250", edge)
	}
	a := args[0]
	switch {
	case strings.HasPrefix(a, "="):
		return strconv.ParseFloat(a[1:], 64)
	case strings.HasPrefix(a, "+") || strings.HasPrefix(a, "-"):
		v, err := strconv.ParseFloat(a, 64)
		return cur + v, err
	}
	return 0, fmt.Errorf("say %s -%s or +%s to move it, =%s to put it at that px", edge, a, a, a)
}

// fitBox: the frame kept inside the page (a nudge past the edge stops at it)
func fitBox(b [4]float64, p [2]float64) []any {
	b[0], b[2] = math.Max(0, b[0]), math.Min(p[0], b[2])
	b[1], b[3] = math.Max(0, b[1]), math.Min(p[1], b[3])
	out := make([]any, 4)
	for i, v := range b {
		out[i] = math.Round(v)
	}
	return out
}

func curBox(c *mkCard) [4]float64 {
	var b [4]float64
	for i := 0; i < 4 && i < len(c.B); i++ {
		b[i], _ = mkNum(c.B[i])
	}
	return b
}

type agLine struct {
	No     int        `json:"line"`
	Text   string     `json:"text"`
	Card   string     `json:"card,omitempty"`
	Before string     `json:"before,omitempty"`
	After  string     `json:"after,omitempty"`
	Ops    []markupOp `json:"ops,omitempty"`
	Warn   string     `json:"warn,omitempty"` // done as written, but worth a second look
	Error  string     `json:"error,omitempty"`
}

// agentCommands turns the text into ops, line by line, each line one action; every line is applied to a working
// copy of the state, so a later line sees the earlier ones (two nudges of one frame add up).
func agentCommands(st *markupState, text, why string) ([]agLine, []markupOp, bool) {
	n := numberState(st)
	var lines []agLine
	var all []markupOp
	bad := false
	for i, raw := range strings.Split(strings.ReplaceAll(text, "\r", ""), "\n") {
		line := strings.TrimSpace(raw)
		if line == "" || strings.HasPrefix(line, "//") {
			continue
		}
		if len(lines) >= mkAgentMaxLines {
			lines = append(lines, agLine{No: i + 1, Text: line, Error: fmt.Sprintf("up to %d lines at once", mkAgentMaxLines)})
			bad = true
			break
		}
		l := agLine{No: i + 1, Text: line}
		ops, err := n.lineOps(&l, line, why, fmt.Sprintf("ag%x-%d", markupSeq(), i+1))
		var skip *agNoop
		switch {
		case errors.As(err, &skip): // changes nothing: noted, the other lines go on
			msg := skip.msg
			if !strings.Contains(msg, "skipped") {
				msg = "skipped – " + msg
			}
			l.Warn = strings.TrimSpace(msg + "\n" + l.Warn)
		case err != nil:
			l.Error = err.Error()
			bad = true
		case len(ops) > markupLim.BatchOps:
			l.Error = fmt.Sprintf("%d changes on one line – a line goes in one piece, up to %d; split its cards over two lines", len(ops), markupLim.BatchOps)
			bad = true
		default:
			l.Ops = ops
			all = append(all, ops...)
		}
		lines = append(lines, l)
	}
	return lines, all, bad
}

// ruleID: a new rule's id from the card and what the rule says – the same in a preview and in the Send after it
// (both read the same state), so an id seen in a preview can be unruled. A second rule alike on the card gets -2, -3…
func (n *mkNumbered) ruleID(card string, r map[string]any) string {
	x := map[string]any{}
	for k, v := range r {
		if k != "id" {
			x[k] = v
		}
	}
	b, _ := json.Marshal(x) // keys sorted: the same rule, the same bytes
	base := "r" + markupHash("rule", card+"|"+string(b))[:6]
	var rules []any // card "grp:<id>": a group's rule
	if gid, ok := strings.CutPrefix(card, "grp:"); ok {
		if g := n.st.Groups[gid]; g != nil {
			rules = g.Rules
		}
	} else if c := n.st.card(card); c != nil {
		rules = c.Rules
	}
	has := func(id string) bool {
		for _, r := range rules {
			if m, _ := r.(map[string]any); m != nil && m["id"] == id {
				return true
			}
		}
		return false
	}
	id := base
	for i := 2; has(id); i++ {
		id = fmt.Sprintf("%s-%d", base, i)
	}
	return id
}

// foldNos: card numbers as short ranges – "#3-#6, #9"
func foldNos(nos []int) string {
	nos = append([]int(nil), nos...)
	sort.Ints(nos)
	var out []string
	for i := 0; i < len(nos); {
		j := i
		for j+1 < len(nos) && nos[j+1] <= nos[j]+1 {
			j++
		}
		if j > i {
			out = append(out, fmt.Sprintf("#%d-#%d", nos[i], nos[j]))
		} else {
			out = append(out, fmt.Sprintf("#%d", nos[i]))
		}
		i = j + 1
	}
	return strings.Join(out, ", ")
}

// memberText: a group's cards now, ranges folded – "4 cards: #3-#5, #9"
func (n *mkNumbered) memberText(gid string) string {
	var nos []int
	for _, id := range n.st.cOrder {
		if c := n.st.card(id); c != nil && !c.Gone && contains(c.Gs, gid) {
			nos = append(nos, n.cardNo[id])
		}
	}
	if len(nos) == 0 {
		return "cards: none"
	}
	return fmt.Sprintf("cards (%d): %s", len(nos), foldNos(nos))
}

// splitCard: "v" cuts the frame left | right, "h" top / bottom; "at 420" = at that page px (else the middle). The card
// keeps the first part; the new card – the second, named and priced as given, in the card's groups.
func (n *mkNumbered) splitCard(id, arg string, op func(kind, card string, page int, kv ...any) markupOp) ([]markupOp, string, error) {
	head, price, _ := strings.Cut(arg, "|")
	w := strings.Fields(head)
	if len(w) == 0 || (w[0] != "v" && w[0] != "h") {
		return nil, "", fmt.Errorf("split v|h [at <px>] [Name] [| price]: v = left | right, h = top / bottom")
	}
	c := n.st.card(id)
	b := curBox(c)
	axis := 0 // v: x
	if w[0] == "h" {
		axis = 1
	}
	at := (b[axis] + b[axis+2]) / 2
	rest := w[1:]
	if len(rest) >= 2 && rest[0] == "at" {
		v, err := strconv.ParseFloat(rest[1], 64)
		if err != nil || v <= b[axis]+float64(markupLim.MinSide) || v >= b[axis+2]-float64(markupLim.MinSide) {
			return nil, "", fmt.Errorf("split at %s: a px inside the frame (%s–%s)", rest[1], mkFmt(b[axis]), mkFmt(b[axis+2]))
		}
		at, rest = v, rest[2:]
	}
	one, two := b, b
	one[axis+2], two[axis] = at, at
	name := strings.Join(rest, " ")
	if name == "" {
		name = c.N + " (2)"
	}
	cp := []any{}
	if strings.TrimSpace(price) != "" {
		p, err := parsePrice(price, firstUnit(c.C))
		if err != nil {
			return nil, "", err
		}
		cp = p
	} else if a, _ := c.C.([]any); a != nil {
		cp = a
	}
	nid := fmt.Sprintf("%d:new-ag%x", c.Page, markupSeq())
	var ops []markupOp
	bo := op("box", id, c.Page, "b", fitBox(one, n.st.Pages[c.Page]))
	n.st.apply(bo)
	ad := op("add", nid, c.Page, "b", fitBox(two, n.st.Pages[c.Page]), "n", name, "c", cp)
	n.st.apply(ad)
	n.cardNo[nid] = len(n.st.cOrder)
	ops = append(ops, bo, ad)
	// the same groups as the card it came from, not a guess by place
	nc := n.st.card(nid)
	for _, g := range append([]string(nil), nc.Gs...) {
		if !contains(c.Gs, g) {
			x := op("group", nid, c.Page, "g", g, "on", false)
			n.st.apply(x)
			ops = append(ops, x)
		}
	}
	for _, g := range c.Gs {
		if !contains(n.st.card(nid).Gs, g) {
			x := op("group", nid, c.Page, "g", g, "on", true)
			n.st.apply(x)
			ops = append(ops, x)
		}
	}
	return ops, nid, nil
}

func anys(ss []string) []any {
	out := make([]any, len(ss))
	for i, x := range ss {
		out[i] = x
	}
	return out
}

var reAgChange = regexp.MustCompile(`^([+\-x×*=]?)\s*(\d+(?:\.\d+)?)\s*(.*)$`)

// costRule: "-2 CP" (cheaper by 2), "+2 CP" (dearer), "x0.5" (times), "=3 CP" (becomes 3) with / to a card list or a
// group → a cost_mod / cost_give rule (n in what the player pays: −2 = two cheaper). No unit: the card's.
func (n *mkNumbered) costRule(card, kind, amt, refs string, warn func(string)) (map[string]any, error) {
	m := reAgChange.FindStringSubmatch(strings.TrimSpace(amt))
	if m == nil || m[1] == "" {
		return nil, fmt.Errorf("%s %q: the change is -2 CP (cheaper), +2 CP (dearer), x0.5 (times) or =3 CP (becomes)", kind, strings.TrimSpace(amt))
	}
	v, _ := strconv.ParseFloat(m[2], 64)
	mode := "add"
	switch m[1] {
	case "-":
		v = -v
	case "x", "×", "*":
		mode = "mul"
	case "=":
		mode = "set"
	}
	var unit any = strings.TrimSpace(m[3])
	if unit == "" {
		unit = nil
		if c := n.st.card(card); c != nil { // a group's rule: no card to take it from
			unit = firstUnit(c.C)
		}
	}
	// "… with g3 each [N]": once per N taken there (cost_give: per N takes of this card)
	refs, per, err := cutEach(refs)
	if err != nil {
		return nil, err
	}
	if per > 0 && mode != "add" {
		return nil, fmt.Errorf("%s … each: only a +/- change counts per take (not x or =)", kind)
	}
	cards, groups, sep, err := n.refList(strings.TrimSpace(refs))
	if err != nil {
		return nil, fmt.Errorf("%s: %v", kind, err)
	}
	if sep == "&" {
		return nil, fmt.Errorf("%s: it applies when any of them is taken – join them with | or a comma", kind)
	}
	r := map[string]any{"k": kind, "n": v, "unit": unit}
	if mode != "add" {
		r["mode"] = mode
	}
	var names []string
	switch {
	case len(groups) == 1 && len(cards) == 0:
		r["g"] = groups[0]
		names = []string{"“" + n.st.Groups[groups[0]].Rule.str("n") + "”"}
	case len(groups) > 0:
		return nil, fmt.Errorf("%s: one group, or cards – not both", kind)
	case len(cards) == 0:
		return nil, fmt.Errorf("%s: which cards? #3 | #4 or g2", kind)
	default:
		for _, x := range cards {
			if x == card {
				return nil, fmt.Errorf("%s: a card's rule can't point at the card itself", kind)
			}
			names = append(names, n.st.Cards[x].N)
		}
		r["cards"] = anys(cards)
	}
	u, _ := unit.(string)
	change := map[string]string{"add": fmt.Sprintf("%+g %s", v, u), "mul": fmt.Sprintf("×%g", v), "set": fmt.Sprintf("%g %s", v, u)}[mode]
	if kind == "cost_mod" {
		r["t"] = fmt.Sprintf("Costs %s with %s", strings.TrimSpace(change), strings.Join(names, " or "))
	} else {
		r["t"] = fmt.Sprintf("%s: price %s", strings.Join(names, ", "), strings.TrimSpace(change))
	}
	if per > 0 {
		r["per"] = float64(per)
		if kind == "cost_mod" {
			r["t"] = r["t"].(string) + " – " + eachText(per) + " taken"
		} else {
			r["t"] = r["t"].(string) + fmt.Sprintf(" – %s take of this", eachText(per))
		}
	}
	if t := []rune(r["t"].(string)); len(t) > markupLim.RuleText {
		r["t"] = string(t[:markupLim.RuleText-1]) + "…"
	}
	r["id"] = n.ruleID(card, r)
	return r, nil
}

// agNoop: a line or command that changes nothing (a unit no price is in, "rule none" on a card without rules, a card
// already in the group, a group already so): skipped with a note – it does not stop the other lines
type agNoop struct{ msg string }

func (e *agNoop) Error() string { return e.msg }

func agSkip(f string, a ...any) error { return &agNoop{fmt.Sprintf(f, a...)} }

// agShowCards: a line on more cards than this shows the first ones only (the rest: "… and N more")
const agShowCards = 3

// agCardVerbs: the commands of a card line (a segment after ";" that starts with none of them belongs to the text of
// the name / note / ups before it)
var agCardVerbs = map[string]bool{"price": true, "cost": true, "name": true, "takes": true, "top": true, "bottom": true,
	"left": true, "right": true, "move": true, "grow": true, "box": true, "del": true, "delete": true, "notcard": true,
	"undel": true, "restore": true, "join": true, "leave": true, "group": true, "requires": true, "excludes": true,
	"note": true, "needs": true, "rule": true, "unrule": true, "ups": true, "cost_mod": true, "cost_give": true,
	"force": true, "grants": true, "roll": true, "split": true, "or": true}

// agGroupVerbs: the commands of a group line
var agGroupVerbs = map[string]bool{"name": true, "max": true, "min": true, "free": true, "cards": true, "also": true, "del": true,
	"delete": true, "notgroup": true, "undel": true, "restore": true, "tag": true, "untag": true,
	// the group's own rules: every card of it obeys them
	"requires": true, "excludes": true, "note": true, "cost_mod": true, "grants": true, "unrule": true}

// agTextVerbs: their text may hold ";" – without quotes it runs on until the next command
var agTextVerbs = map[string]bool{"name": true, "note": true, "ups": true, "roll": true}

// agSplit: a line's commands. ";" splits them except inside "quotes"; a segment that starts with no command goes on
// the text of a name / note / ups before it ("note Pick one; the other is lost" is one note).
func agSplit(rest string, verbs map[string]bool) []string {
	var parts []string
	var b strings.Builder
	q := false
	for _, r := range rest {
		switch {
		case r == '"':
			q = !q
			b.WriteRune(r)
		case r == ';' && !q:
			parts = append(parts, b.String())
			b.Reset()
		default:
			b.WriteRune(r)
		}
	}
	parts = append(parts, b.String())
	var out []string
	for _, p := range parts {
		p = strings.TrimSpace(p)
		if p == "" {
			continue
		}
		if len(out) > 0 {
			prev := strings.Fields(out[len(out)-1])
			verb := strings.ToLower(strings.Fields(p)[0])
			if agTextVerbs[strings.ToLower(prev[0])] && !verbs[verb] && !strings.HasPrefix(verb, "#") && !strings.HasPrefix(verb, "@") {
				out[len(out)-1] += "; " + p
				continue
			}
		}
		out = append(out, p)
	}
	return out
}

// agText: a name / note's text – "quoted" or as written
func agText(arg string) string {
	if len(arg) >= 2 && strings.HasPrefix(arg, `"`) && strings.HasSuffix(arg, `"`) {
		return strings.TrimSpace(arg[1 : len(arg)-1])
	}
	return arg
}

// agSum: a text's size in the words the desk uses – lines, not changes (one line on 96 cards is one line)
type agSum struct {
	Lines    int `json:"lines"`    // command lines (comments and blanks left out)
	Errors   int `json:"errors"`   // not understood
	Skipped  int `json:"skipped"`  // changing nothing
	Cards    int `json:"cards"`    // cards touched, each once
	Changes  int `json:"changes"`  // ops
	Requests int `json:"requests"` // requests Send makes (whole lines, up to markupLim.BatchOps changes each)
}

func agSummary(lines []agLine) agSum {
	var s agSum
	cards := map[string]bool{}
	for _, l := range lines {
		s.Lines++
		switch {
		case l.Error != "":
			s.Errors++
		case len(l.Ops) == 0:
			s.Skipped++
		}
		for _, o := range l.Ops {
			s.Changes++
			if c := o.str("card"); c != "" {
				cards[c] = true
			}
		}
	}
	s.Cards = len(cards)
	return s
}

type agChunk struct {
	ops         []markupOp
	first, last int // line numbers
}

// agChunks: the ops of whole lines, in order, up to markupLim.BatchOps changes a chunk (a line is never cut: one over
// the cap is refused by agentCommands)
func agChunks(lines []agLine) []agChunk {
	var out []agChunk
	for _, l := range lines {
		if len(l.Ops) == 0 {
			continue
		}
		if len(out) == 0 || len(out[len(out)-1].ops)+len(l.Ops) > markupLim.BatchOps {
			out = append(out, agChunk{first: l.No})
		}
		c := &out[len(out)-1]
		c.ops = append(c.ops, l.Ops...)
		c.last = l.No
	}
	return out
}

// opsByBatch: the ops of a request as create() splits them into actions (by batch, an op without one alone)
func opsByBatch(ops []markupOp) [][]markupOp {
	idx := map[string]int{}
	var out [][]markupOp
	for i, o := range ops {
		b := o.str("batch")
		if b == "" {
			b = fmt.Sprintf("\x00%d", i)
		}
		j, ok := idx[b]
		if !ok {
			j = len(out)
			idx[b] = j
			out = append(out, nil)
		}
		out[j] = append(out[j], o)
	}
	return out
}

func (n *mkNumbered) lineOps(l *agLine, line, why, batch string) ([]markupOp, error) {
	if i := strings.Index(line, " -- "); i >= 0 {
		why, line = strings.TrimSpace(line[i+4:]), strings.TrimSpace(line[:i])
	}
	if why == "" {
		why = "Fix"
	}
	op := func(kind, card string, page int, kv ...any) markupOp {
		o := markupOp{"op": kind, "card": card, "page": float64(page), "why": why, "share": true, "batch": batch,
			"id": fmt.Sprintf("ag%x", markupSeq())}
		for i := 0; i+1 < len(kv); i += 2 {
			o[kv[i].(string)] = kv[i+1]
		}
		return o
	}
	f := strings.Fields(line)
	if len(f) > 0 && strings.EqualFold(f[0], "add") {
		return n.addLine(l, line, op)
	}
	if u := reAgUnit.FindStringSubmatch(line); u != nil {
		return n.unitLine(l, u, op)
	}
	if len(f) > 0 && strings.EqualFold(f[0], "budget") {
		return n.budgetLine(l, strings.TrimSpace(line[len(f[0]):]), op)
	}
	if len(f) > 1 && reAgGrpList.MatchString(strings.ToLower(f[0])) && strings.ContainsAny(f[0], ",-") {
		return n.groupsLine(l, strings.ToLower(f[0]), strings.TrimSpace(line[len(f[0]):]), op)
	}
	if len(f) > 1 && strings.EqualFold(f[0], "tag") && strings.EqualFold(f[1], "new") || len(f) > 0 && (strings.EqualFold(f[0], "group") || reAgGrpNo.MatchString(strings.ToLower(f[0]))) {
		return n.groupLineOps(l, line, op)
	}
	ref, rest, err := splitRef(line)
	if err != nil {
		return nil, err
	}
	ids, err := n.findCards(ref)
	if err != nil {
		return nil, err
	}
	if rest == "" {
		return nil, fmt.Errorf("what to do with %s? price / name / takes / top / bottom / left / right / move / grow / box / del / undel / join / leave / group / requires / excludes / note / unrule / ups", n.cardLabel(ids[0]))
	}
	cmds := agSplit(rest, agCardVerbs)
	for i := 1; i < len(cmds); i++ { // "#139 unrule a0; #139 requires …": the same card again is fine, another is not
		w := strings.Fields(cmds[i])
		if !strings.HasPrefix(w[0], "#") && !strings.HasPrefix(w[0], "@") {
			continue
		}
		again, err := n.findCards(w[0])
		if err != nil || strings.Join(again, "\x00") != strings.Join(ids, "\x00") {
			return nil, fmt.Errorf("one line is about one card (or one list of cards): after “;” comes the next command, not another card – put %q on a new line", cmds[i])
		}
		cmds[i] = strings.TrimSpace(cmds[i][len(w[0]):])
		if cmds[i] == "" {
			return nil, fmt.Errorf("%s after “;” with no command", w[0])
		}
	}
	var before, after, names, warns []string
	var all []markupOp
	for _, id := range ids {
		names, before = append(names, n.cardLabel(id)), append(before, n.cardLine(id))
		o, err := n.cardOps(id, cmds, op, func(w string) {
			if len(ids) > 1 {
				w = n.cardLabel(id) + ": " + w
			}
			warns = append(warns, w)
		})
		if err != nil {
			if len(ids) > 1 {
				return nil, fmt.Errorf("%s: %v", n.cardLabel(id), err)
			}
			return nil, err
		}
		all = append(all, o...)
		after = append(after, n.cardLine(id))
	}
	l.Card, l.Before, l.After = strings.Join(names, ", "), strings.Join(before, "\n"), strings.Join(after, "\n")
	if len(ids) > agShowCards { // "#25-#120 join g7": the list folded, a few cards shown, not all 96
		nos := make([]int, len(ids))
		for i, id := range ids {
			nos[i] = n.cardNo[id]
		}
		more := fmt.Sprintf("… and %d more cards, the same commands", len(ids)-agShowCards)
		l.Card = fmt.Sprintf("%d cards: %s", len(ids), foldNos(nos))
		l.Before = strings.Join(before[:agShowCards], "\n") + "\n" + more
		l.After = strings.Join(after[:agShowCards], "\n") + "\n" + more
	}
	if len(warns) > agShowCards*2 {
		warns = append(warns[:agShowCards*2], fmt.Sprintf("… and %d more notes", len(warns)-agShowCards*2))
	}
	l.Warn = strings.Join(warns, "\n")
	if len(all) == 0 {
		l.Warn = ""
		return nil, agSkip("%s", strings.Join(warns, "; "))
	}
	return all, nil
}

// cardOps: the commands of a line ("price 3; top -20") on one card, applied to the working state as they go
// cmds: agSplit's; a command that changes nothing is noted by warn and skipped.
func (n *mkNumbered) cardOps(id string, cmds []string, op func(kind, card string, page int, kv ...any) markupOp, warn func(string)) ([]markupOp, error) {
	st := n.st
	var ops []markupOp
	boxAt := -1 // the frame edits of one line become one box op
	for _, cmd := range cmds {
		cmd = strings.TrimSpace(cmd)
		if cmd == "" {
			continue
		}
		c := st.Cards[id]
		w := strings.Fields(cmd)
		verb, arg := strings.ToLower(w[0]), strings.TrimSpace(cmd[len(w[0]):])
		var o markupOp
		switch verb {
		case "price", "cost":
			// "price 3 CP if #12 else 5 CP": 5 CP, and a rule that makes it 3 with #12 (cost_mod set)
			// "price 5 then 30 then 60": take 1 costs 5, take 2 30, take 3 and on 60 (steps)
			// "price 5 CP | 10 GP": 5 CP, or 10 GP instead – the player picks (alt rules)
			if strings.Contains(arg, " then ") {
				x, err := n.stepsPrice(id, arg, op)
				if err != nil {
					return nil, err
				}
				ops = append(ops, x...)
				continue
			}
			if x, rest, ok := strings.Cut(arg, " if "); ok {
				refs, y, ok := strings.Cut(rest, " else ")
				if !ok {
					return nil, fmt.Errorf("price 3 CP if #12 else 5 CP: “else” and the usual price are missing")
				}
				pIf, err := parsePrice(x, firstUnit(c.C))
				if err != nil {
					return nil, err
				}
				pElse, err := parsePrice(y, firstUnit(c.C))
				if err != nil {
					return nil, err
				}
				if len(pIf) != 1 {
					return nil, fmt.Errorf("price … if …: one amount before “if”")
				}
				a := pIf[0].([]any)
				d, _ := mkNum(a[0])
				if d > 0 {
					return nil, fmt.Errorf("price … if …: the price with the card is a spend (a set price can't be a gain)")
				}
				co := op("cost", id, c.Page, "c", pElse)
				st.apply(co)
				u, _ := a[1].(string)
				r, err := n.costRule(id, "cost_mod", strings.TrimSpace("="+mkFmt(-d)+" "+u), refs, warn)
				if err != nil {
					return nil, err
				}
				ro := op("rule", id, c.Page, "rule", r)
				st.apply(ro)
				ops = append(ops, co, ro)
				continue
			}
			if strings.Contains(arg, "|") {
				x, err := n.altPrice(id, arg, op)
				if err != nil {
					return nil, err
				}
				ops = append(ops, x...)
				continue
			}
			p, err := parsePrice(arg, firstUnit(c.C))
			if err != nil {
				return nil, err
			}
			if w := signFlip(c.C, p); w != "" {
				warn(w)
			}
			o = op("cost", id, c.Page, "c", p)
		case "or":
			// or 10 GP: another price the player may pay instead (the card's own stays)
			p, err := parsePrice(arg, firstUnit(c.C))
			if err != nil {
				return nil, err
			}
			if len(p) == 0 {
				return nil, fmt.Errorf("or <price>: another price to pay instead – 10 GP, +2 Gems")
			}
			r := map[string]any{"k": "alt", "c": p, "t": "Or pay " + priceText(p)}
			r["id"] = n.ruleID(id, r)
			o = op("rule", id, c.Page, "rule", r)
		case "name":
			if arg = agText(arg); arg == "" {
				return nil, fmt.Errorf("name needs the text")
			}
			o = op("name", id, c.Page, "n", arg)
		case "takes":
			t, err := strconv.Atoi(arg)
			switch strings.ToLower(arg) {
			case "any", "any number", "unlimited", "many", "∞": // as the card's line writes 0
				t, err = 0, nil
			case "once":
				t, err = 1, nil
			}
			if err != nil || t < 0 || t > markupLim.Takes {
				return nil, fmt.Errorf("takes %q: a whole number 0–%d, or any (= 0, any number of times)", arg, markupLim.Takes)
			}
			o = op("takes", id, c.Page, "takes", float64(t))
		case "top", "bottom", "left", "right", "move", "grow", "box":
			b := curBox(c)
			k := map[string]int{"left": 0, "top": 1, "right": 2, "bottom": 3}
			switch verb {
			case "move":
				d, err := agFloats(w[1:], 2)
				if err != nil {
					return nil, fmt.Errorf("move <dx> <dy>: %v", err)
				}
				b = [4]float64{b[0] + d[0], b[1] + d[1], b[2] + d[0], b[3] + d[1]}
			case "grow":
				d, err := agFloats(w[1:], 1)
				if err != nil {
					return nil, fmt.Errorf("grow <px> (minus shrinks): %v", err)
				}
				b = [4]float64{b[0] - d[0], b[1] - d[0], b[2] + d[0], b[3] + d[0]}
			case "box":
				d, err := agFloats(w[1:], 4)
				if err != nil {
					return nil, fmt.Errorf("box x0 y0 x1 y1: %v", err)
				}
				b = [4]float64{d[0], d[1], d[2], d[3]}
			default:
				v, err := edgeMove(verb, b[k[verb]], w[1:])
				if err != nil {
					return nil, err
				}
				b[k[verb]] = v
			}
			o = op("box", id, c.Page, "b", fitBox(b, st.Pages[c.Page]))
			if boxAt >= 0 { // a second frame edit on the line: one op with the sum
				st.apply(o)
				ops[boxAt]["b"] = o["b"]
				continue
			}
			boxAt = len(ops)
		case "del", "delete", "notcard":
			o = op("del", id, c.Page)
		case "undel", "restore":
			o = op("undel", id, c.Page)
		case "join", "leave":
			gid, err := n.findGroup(arg)
			if err != nil {
				return nil, err
			}
			o = op("group", id, c.Page, "g", gid, "on", verb == "join")
		case "group": // its only group: out of the others ("group none": out of every group)
			c := st.card(id)
			target := ""
			if strings.ToLower(arg) != "none" {
				gid, err := n.findGroup(arg)
				if err != nil {
					return nil, err
				}
				target = gid
			}
			if target != "" && n.isTag(target) {
				return nil, fmt.Errorf("group %s: g%d is a tag – join g%d adds the card to it and keeps its group", arg, n.grpNo[target], n.grpNo[target])
			}
			var gops []markupOp
			for _, g := range c.Gs {
				if g != target && !n.isTag(g) { // its tags stay
					gops = append(gops, op("group", id, c.Page, "g", g, "on", false))
				}
			}
			if target != "" && !contains(c.Gs, target) {
				gops = append(gops, op("group", id, c.Page, "g", target, "on", true))
			}
			if len(gops) == 0 {
				warn(fmt.Sprintf("group %s: %s is in that group already – skipped", arg, n.cardLabel(id)))
				continue
			}
			for _, x := range gops {
				st.apply(x)
			}
			ops = append(ops, gops...)
			continue
		case "requires", "excludes", "note":
			r, err := n.ruleOf(id, verb, arg, warn)
			if err != nil {
				return nil, err
			}
			r["id"] = n.ruleID(id, r)
			o = op("rule", id, c.Page, "rule", r)
		case "cost_mod", "cost_give":
			// cost_mod -2 CP with #3 | g2 (its price with them); cost_give -2 CP to #5,#6 (taking it changes theirs)
			sep := " with "
			if verb == "cost_give" {
				sep = " to "
			}
			amt, refs, ok := strings.Cut(arg, sep)
			if !ok {
				return nil, fmt.Errorf("%s <change>%s<cards or group>: -2 CP (cheaper), +2 CP, x0.5, =3 CP (the price becomes 3)", verb, sep)
			}
			r, err := n.costRule(id, verb, amt, refs, warn)
			if err != nil {
				return nil, err
			}
			o = op("rule", id, c.Page, "rule", r)
		case "force", "grants":
			// grants +2 CP with g3 each 2: points it gives (by what is taken) – see grantRule
			if verb == "grants" && reAgPoints.MatchString(arg) {
				r, err := n.grantRule(id, arg)
				if err != nil {
					return nil, err
				}
				o = op("rule", id, c.Page, "rule", r)
				break
			}
			// force #3: taking it takes #3 too; grants #3: and #3 comes free (force + its price set to 0 by this card)
			cards, groups, _, err := n.refList(arg)
			if err != nil || len(cards) == 0 || len(groups) > 0 {
				return nil, fmt.Errorf("%s #3,#4: the cards it brings (cards only)", verb)
			}
			var names []string
			for _, x := range cards {
				if x == id {
					return nil, fmt.Errorf("%s: a card can't bring itself", verb)
				}
				names = append(names, n.st.Cards[x].N)
			}
			r := map[string]any{"k": "force", "cards": anys(cards), "t": "Takes " + strings.Join(names, ", ")}
			if verb == "grants" {
				r["t"] = "Gives " + strings.Join(names, ", ")
			}
			r["id"] = n.ruleID(id, r)
			x := op("rule", id, c.Page, "rule", r)
			st.apply(x)
			ops = append(ops, x)
			if verb == "grants" {
				g := map[string]any{"k": "cost_give", "cards": anys(cards), "n": float64(0), "mode": "set", "t": "Free with " + c.N}
				g["id"] = n.ruleID(id, g)
				o = op("rule", id, c.Page, "rule", g)
				break
			}
			continue
		case "split":
			// split v|h [at <px>] [Name] [| price]: a card with two options becomes two – this one keeps the left (top)
			// part, a new card gets the right (bottom) one
			x, nid, err := n.splitCard(id, arg, op)
			if err != nil {
				return nil, err
			}
			ops = append(ops, x...)
			warn(fmt.Sprintf("split: the new card is %s – check both names and prices", n.cardLabel(nid)))
			continue
		case "roll":
			if arg = agText(arg); arg == "" {
				return nil, fmt.Errorf("roll <words>: what is rolled (1d6 – 1-3 nothing, 4-6 a companion)")
			}
			r := map[string]any{"k": "roll", "t": arg}
			r["id"] = n.ruleID(id, r)
			o = op("rule", id, c.Page, "rule", r)
		case "needs":
			rs, err := needsRules(arg, firstUnit(c.C))
			if err != nil {
				return nil, err
			}
			for _, r := range rs {
				r["id"] = n.ruleID(id, r)
				x := op("rule", id, c.Page, "rule", r)
				st.apply(x)
				ops = append(ops, x)
			}
			continue
		case "rule":
			if strings.ToLower(arg) != "none" {
				return nil, fmt.Errorf("rule none removes all the card's rules (one rule: unrule <id>)")
			}
			if len(c.Rules) == 0 {
				warn(fmt.Sprintf("rule none: %s has no rules – skipped", n.cardLabel(id)))
				continue
			}
			for _, r := range append([]any{}, c.Rules...) {
				if m, _ := r.(map[string]any); m != nil {
					rid, _ := m["id"].(string)
					x := op("unrule", id, c.Page, "rid", rid)
					st.apply(x)
					ops = append(ops, x)
				}
			}
			continue
		case "unrule":
			if arg == "" {
				return nil, fmt.Errorf("unrule <rule id> (the ids are in the card's line: rules: a0 …)")
			}
			found := false
			for _, r := range c.Rules {
				if m, _ := r.(map[string]any); m != nil && m["id"] == arg {
					found = true
				}
			}
			if !found {
				return nil, fmt.Errorf("%s has no rule %q", n.cardLabel(id), arg)
			}
			o = op("unrule", id, c.Page, "rid", arg)
		case "ups":
			ups := []any{}
			if a := strings.ToLower(arg); a != "none" && a != "" {
				for _, u := range strings.Split(arg, ";") {
					nm, pr, ok := strings.Cut(u, ":")
					if !ok {
						return nil, fmt.Errorf("ups Name: price; Name: price (or ups none)")
					}
					p, err := parsePrice(pr, firstUnit(c.C))
					if err != nil {
						return nil, err
					}
					ups = append(ups, map[string]any{"n": strings.TrimSpace(nm), "c": p})
				}
			}
			o = op("ups", id, c.Page, "ups", ups)
		default:
			switch verb {
			case "max", "min", "free", "cards":
				return nil, fmt.Errorf("%q: %s is a group's setting – a line of its own that starts with the group: g3 max 2; min 1", cmd, verb)
			}
			return nil, fmt.Errorf("could not read %q: %q is not a command (price / or / name / takes / top / bottom / left / right / move / grow / box / del / undel / join / leave / group / requires / excludes / needs / note / unrule / rule none / ups / cost_mod / cost_give / force / grants / roll; a text with “;” goes in quotes: note \"a; b\")", cmd, w[0])
		}
		st.apply(o)
		ops = append(ops, o)
	}
	return ops, nil
}

var reAgUnit = regexp.MustCompile(`(?i)^(?:(p\d+)\s+)?unit\s+(.+?)\s*=>\s*(.+)$`)

// unitLine: "unit p => Points" (all pages) or "p2 unit p => Points": every price part and upgrade price in that
// currency, written the other way – the auto layer read one currency several ways. One action, a cost op per card.
func (n *mkNumbered) unitLine(l *agLine, m []string, op func(kind, card string, page int, kv ...any) markupOp) ([]markupOp, error) {
	page := -1
	if m[1] != "" {
		page, _ = strconv.Atoi(m[1][1:])
		if page >= len(n.st.Pages) {
			return nil, fmt.Errorf("the game has pages p0–p%d", len(n.st.Pages)-1)
		}
	}
	from, to := strings.TrimSpace(m[2]), strings.TrimSpace(m[3])
	swap := func(c any) (any, bool) {
		a, _ := c.([]any)
		out, hit := make([]any, len(a)), false
		for i, p := range a {
			out[i] = p
			if pa, _ := p.([]any); len(pa) == 2 {
				if u, _ := pa[1].(string); strings.EqualFold(strings.TrimSpace(u), from) {
					out[i], hit = []any{pa[0], to}, true
				}
			}
		}
		return out, hit
	}
	var ops []markupOp
	var names []string
	for _, id := range n.st.cOrder {
		c := n.st.Cards[id]
		if c.Gone || (page >= 0 && c.Page != page) {
			continue
		}
		var mine []markupOp
		if nc, hit := swap(c.C); hit {
			mine = append(mine, op("cost", id, c.Page, "c", nc))
		}
		if len(c.Ups) > 0 {
			ups, changed := make([]any, len(c.Ups)), false
			for i, x := range c.Ups {
				u, _ := x.(map[string]any)
				nc, hit := swap(u["c"])
				ups[i], changed = map[string]any{"n": u["n"], "c": nc}, changed || hit
			}
			if changed {
				mine = append(mine, op("ups", id, c.Page, "ups", ups))
			}
		}
		// the card's rules in that currency (cost_mod, cost_give, needs …): the same rule, the unit respelled
		for _, x := range c.Rules {
			r, _ := x.(map[string]any)
			if u, _ := r["unit"].(string); r != nil && strings.EqualFold(strings.TrimSpace(u), from) {
				nr := map[string]any{}
				for k, v := range r {
					nr[k] = v
				}
				nr["unit"] = to
				mine = append(mine, op("rule", id, c.Page, "rule", nr))
			}
		}
		if len(mine) > 0 {
			names = append(names, fmt.Sprintf("#%d", n.cardNo[id]))
			for _, o := range mine {
				n.st.apply(o)
			}
			ops = append(ops, mine...)
		}
	}
	// the game's starting budget in that currency moves to the new spelling (a whole-game swap only)
	if page < 0 {
		for _, b := range n.st.Budget {
			if u, _ := b["unit"].(string); strings.EqualFold(strings.TrimSpace(u), from) {
				v, _ := mkNum(b["n"])
				for _, o := range []markupOp{op("budget", "", 0, "n", float64(0), "unit", u), op("budget", "", 0, "n", v, "unit", to)} {
					n.st.apply(o)
					ops = append(ops, o)
				}
				names = append(names, "budget")
			}
		}
	}
	if len(ops) == 0 {
		return nil, agSkip("no card has a price in %q%s – nothing to change", from, map[bool]string{true: fmt.Sprintf(" on p%d", page)}[page >= 0])
	}
	if len(ops) > markupLim.BatchOps {
		return nil, fmt.Errorf("%d changes – more than one action holds (%d); do it page by page", len(ops), markupLim.BatchOps)
	}
	l.Card = fmt.Sprintf("%d cards: %s", len(names), strings.Join(names, " "))
	l.After = fmt.Sprintf("price unit %q → %q", from, to)
	return ops, nil
}

// refList: the cards and groups a rule points at – "#9 | #12", "#9,#12", "#3-#6, #290", "#9 & #12", "g7 | g8",
// "Name" in quotes, @id. sep: "&" if they were joined by & (all of them), "|" or "" otherwise; the two may not mix.
func (n *mkNumbered) refList(s string) (cards, groups []string, sep string, err error) {
	seenC, seenG := map[string]bool{}, map[string]bool{}
	add := func(id string, grp bool) {
		if grp && !seenG[id] {
			seenG[id] = true
			groups = append(groups, id)
		} else if !grp && !seenC[id] {
			seenC[id] = true
			cards = append(cards, id)
		}
	}
	for i := 0; i < len(s); {
		ch := s[i]
		switch {
		case ch == ' ' || ch == ',':
			i++
			continue
		case ch == '|' || ch == '&':
			if sep != "" && sep != string(ch) {
				return nil, nil, "", fmt.Errorf("%q: a list is any one of them (#9 | #12) or all of them (#9 & #12), not both", s)
			}
			sep = string(ch)
			i++
			continue
		case ch == '"':
			end := strings.Index(s[i+1:], `"`)
			if end < 0 {
				return nil, nil, "", fmt.Errorf("%q: a card's name has no closing quote", s)
			}
			id, err := n.findCard(s[i : i+end+2])
			if err != nil {
				return nil, nil, "", err
			}
			add(id, false)
			i += end + 2
			continue
		}
		j := i
		for j < len(s) && !strings.ContainsRune(" ,|&", rune(s[j])) {
			j++
		}
		tok := s[i:j]
		i = j
		low := strings.ToLower(tok)
		switch {
		case reAgGrpNo.MatchString(low):
			gid, err := n.findGroup(low)
			if err != nil {
				return nil, nil, "", err
			}
			add(gid, true)
		case strings.HasPrefix(tok, "@") && n.st.Groups[tok[1:]] != nil:
			add(tok[1:], true)
		case strings.HasPrefix(tok, "@") || reAgList.MatchString(tok):
			ids, err := n.findCards(tok)
			if err != nil {
				return nil, nil, "", err
			}
			for _, id := range ids {
				add(id, false)
			}
		default:
			return nil, nil, "", fmt.Errorf("%q is not a card or a group – #12, #3-#6, g3, @id or \"Name\"", tok)
		}
	}
	return cards, groups, sep, nil
}

// ruleOf: "requires #10 | #11" or "#10,#11" (any one), "requires all #10,#11" or "#10 & #11", "requires 2 of #10-#14",
// "requires g3", "requires 2 of g3" (picks from the group), "excludes #11 | g3", "note <words>" → a rule as the
// player's rule sheet makes it. Several groups, or cards and groups together, are written out as their cards (a rule
// holds one group): warned.
func (n *mkNumbered) ruleOf(card, kind, arg string, warn func(string)) (map[string]any, error) {
	// "requires #3 unless #9": off while #9 is taken
	x, y, ok := strings.Cut(arg, " unless ")
	if !ok || kind == "note" {
		return n.ruleOf1(card, kind, arg, warn)
	}
	r, err := n.ruleOf1(card, kind, x, warn)
	if err != nil {
		return nil, err
	}
	cards, groups, _, err := n.refList(strings.TrimSpace(y))
	if err != nil || len(cards) == 0 || len(groups) > 0 {
		return nil, fmt.Errorf("%s … unless #9 | #10: the cards that switch it off (cards only)", kind)
	}
	var names []string
	for _, c := range cards {
		if c == card {
			return nil, fmt.Errorf("unless: a card's rule can't point at the card itself")
		}
		names = append(names, n.st.Cards[c].N)
	}
	r["unless"] = anys(cards)
	r["t"] = r["t"].(string) + " – unless " + strings.Join(names, " or ")
	return r, nil
}

func (n *mkNumbered) ruleOf1(card, kind, arg string, warn func(string)) (map[string]any, error) {
	r := map[string]any{"id": fmt.Sprintf("ag%x", markupSeq()), "k": kind}
	if kind == "note" {
		if arg = agText(arg); arg == "" {
			return nil, fmt.Errorf("note needs the words")
		}
		r["t"] = arg
		return r, nil
	}
	usage := fmt.Sprintf("%s #10 | #11 (any one) · %s g3", kind, kind)
	if kind == "requires" {
		usage += " · requires all #10 & #11 · requires 2 of #10-#14"
	}
	f := strings.Fields(arg)
	need := -1 // any one
	switch {
	case len(f) >= 2 && kind == "requires" && strings.EqualFold(f[0], "all"):
		need, f = 0, f[1:]
		if len(f) > 1 && strings.EqualFold(f[0], "of") {
			f = f[1:]
		}
	case len(f) >= 2 && (strings.EqualFold(f[0], "any") || strings.EqualFold(f[0], "one")) && strings.EqualFold(f[1], "of"):
		f = f[2:]
	case len(f) >= 2 && strings.EqualFold(f[0], "any"):
		f = f[1:]
	case len(f) >= 3 && strings.EqualFold(f[1], "of"):
		k, err := strconv.Atoi(f[0])
		if err != nil || k < 1 || k > 99 {
			return nil, fmt.Errorf("%s %s of …: the number before “of” is 1–99", kind, f[0])
		}
		if kind != "requires" {
			return nil, fmt.Errorf("excludes %s of …: excludes is “not with any of them” – drop “%s of”", f[0], f[0])
		}
		need, f = k, f[2:]
		if need == 1 {
			need = -1 // 1 of = any one
		}
	}
	if len(f) == 0 {
		return nil, fmt.Errorf("%s what? %s", kind, usage)
	}
	cards, groups, sep, err := n.refList(strings.Join(f, " "))
	if err != nil {
		return nil, fmt.Errorf("%s %s: %v", kind, strings.Join(f, " "), err)
	}
	if sep == "&" {
		if kind != "requires" || need > 0 {
			return nil, fmt.Errorf("%s: “&” means all of them – %s", kind, usage)
		}
		need = 0
	}
	words := map[string]string{"requires": "Requires", "excludes": "Not with"}[kind]
	if len(groups) == 1 && len(cards) == 0 && need != 0 {
		gid := groups[0]
		r["g"] = gid
		// a heading is often a quote: the label says what the rule does, the heading only names the group
		gname := []rune(strings.TrimSpace(n.st.Groups[gid].Rule.str("n")))
		if len(gname) > 40 {
			gname = append(gname[:39], '…')
		}
		gn := fmt.Sprintf("group “%s”", string(gname))
		if len(gname) == 0 {
			gn = fmt.Sprintf("group g%d", n.grpNo[gid])
		}
		r["t"] = map[string]string{"requires": "Requires one from ", "excludes": "Not with any of "}[kind] + gn
		if need > 1 {
			r["n"] = float64(need) // picks from the group
			r["t"] = fmt.Sprintf("Requires %d from %s", need, gn)
		}
		return r, nil
	}
	if len(groups) > 0 { // the groups' cards as they are now
		var gs []string
		for _, gid := range groups {
			gs = append(gs, fmt.Sprintf("g%d", n.grpNo[gid]))
			k := 0
			for _, id := range n.st.cOrder {
				if c := n.st.card(id); c != nil && !c.Gone && id != card && contains(c.Gs, gid) {
					k++
					if !contains(cards, id) {
						cards = append(cards, id)
					}
				}
			}
			if k == 0 {
				return nil, fmt.Errorf("%s: g%d has no cards to point at", kind, n.grpNo[gid])
			}
		}
		warn(fmt.Sprintf("%s %s: a rule holds one group, so it points at their %d cards as they are now", kind, strings.Join(gs, ", "), len(cards)))
	}
	var names []string
	for _, id := range cards {
		if id == card {
			return nil, fmt.Errorf("a card's rule can't point at the card itself (%s)", n.cardLabel(card))
		}
		names = append(names, n.st.Cards[id].N)
	}
	if need > len(cards) {
		return nil, fmt.Errorf("requires %d of only %d cards", need, len(cards))
	}
	cs := make([]any, len(cards))
	for i, id := range cards {
		cs[i] = id
	}
	r["cards"] = cs
	if need >= 0 {
		r["need"] = float64(need)
	}
	switch {
	case need > 1:
		r["t"] = fmt.Sprintf("%s %d of: %s", words, need, strings.Join(names, ", "))
	case len(names) == 1:
		r["t"] = words + " " + names[0]
	case kind == "excludes":
		r["t"] = "Not with any of: " + strings.Join(names, ", ")
	case need == 0:
		r["t"] = "Requires all of: " + strings.Join(names, ", ")
	default:
		r["t"] = "Requires one of: " + strings.Join(names, ", ")
	}
	if t := []rune(r["t"].(string)); len(t) > markupLim.RuleText {
		r["t"] = string(t[:markupLim.RuleText-1]) + "…"
	}
	return r, nil
}

var reAgNeeds = regexp.MustCompile(`^(\d+(?:\.\d+)?)?\s*(\.\.|–|-)?\s*(\d+(?:\.\d+)?)?\s*(.*)$`)

// needsRules: "5 Perfection" (at least 5), "..10 Perfection" (at most 10), "1..10 Perfection" / "0..0 Perfection" (a
// range: two rules, at least and at most) – a "requires points" rule as the rule sheet makes it. No unit: the card's.
func needsRules(arg string, unit any) ([]map[string]any, error) {
	m := reAgNeeds.FindStringSubmatch(strings.TrimSpace(arg))
	if m == nil || (m[1] == "" && m[3] == "") {
		return nil, fmt.Errorf("needs 5 Points | needs ..10 Points (at most) | needs 1..10 Points (a range)")
	}
	u := unit
	if t := strings.TrimSpace(m[4]); t != "" {
		u = t
	}
	us, _ := u.(string)
	words := us
	if words == "" {
		words = "points"
	}
	mk := func(v string, most bool) map[string]any {
		f, _ := strconv.ParseFloat(v, 64)
		r := map[string]any{"id": fmt.Sprintf("ag%x", markupSeq()), "k": "requires", "n": f, "unit": u}
		if most {
			r["most"] = true
			r["t"] = fmt.Sprintf("Requires at most %s %s", v, words)
		} else {
			r["t"] = fmt.Sprintf("Requires %s %s", v, words)
		}
		return r
	}
	switch {
	case m[2] == "" && m[1] != "" && m[3] == "": // "5 Points"
		return []map[string]any{mk(m[1], false)}, nil
	case m[2] != "" && m[1] == "": // "..10 Points"
		return []map[string]any{mk(m[3], true)}, nil
	case m[2] != "" && m[1] != "" && m[3] != "":
		lo, _ := strconv.ParseFloat(m[1], 64)
		hi, _ := strconv.ParseFloat(m[3], 64)
		if hi < lo {
			return nil, fmt.Errorf("a range goes up: %s..%s", m[1], m[3])
		}
		return []map[string]any{mk(m[1], false), mk(m[3], true)}, nil
	case m[2] != "" && m[1] != "" && m[3] == "": // "5.. Points" = at least 5
		return []map[string]any{mk(m[1], false)}, nil
	}
	return nil, fmt.Errorf("needs 5 Points | needs ..10 Points | needs 1..10 Points")
}

var reAgBudget = regexp.MustCompile(`^(\d+(?:\.\d+)?)\s*(.*)$`)

// budgetLine: "budget 100 Points" – the game's starting points in that currency for every player (0 = none again)
func (n *mkNumbered) budgetLine(l *agLine, arg string, op func(kind, card string, page int, kv ...any) markupOp) ([]markupOp, error) {
	m := reAgBudget.FindStringSubmatch(arg)
	if m == nil {
		return nil, fmt.Errorf("budget 100 Points (the game's starting points in that currency; 0 = no budget)")
	}
	v, _ := strconv.ParseFloat(m[1], 64)
	var unit any
	if u := strings.TrimSpace(m[2]); u != "" {
		unit = u
	} else if us := n.units(); len(us) > 0 && us[0].U != "(none)" {
		unit = us[0].U // the game's main currency
	}
	o := op("budget", "", 0, "n", v, "unit", unit)
	if o["why"] == "Fix" {
		o["why"] = "Starting budget"
	}
	l.Card, l.Before = "the game", "budget: "+n.budgetText()
	n.st.apply(o)
	l.After = "budget: " + n.budgetText()
	return []markupOp{o}, nil
}

var reAgNewGroup = regexp.MustCompile(`(?i)^(group|tag)\s+new\s+p(\d+)\s+(.+)$`)

// groupLineOps: "group new p0 Spells [| max 1 min 0 free 0]" makes a group (the next number gN), and
// "g3 name Spells; max 2; min 1; free 1; cards #12,#14-#18; del" edits one – the group sheet's ops (sec, unsec, group).
func (n *mkNumbered) groupLineOps(l *agLine, line string, op func(kind, card string, page int, kv ...any) markupOp) ([]markupOp, error) {
	var gid, rest string
	if m := reAgNewGroup.FindStringSubmatch(line); m != nil {
		tag := strings.EqualFold(m[1], "tag")
		m = m[1:]
		page, _ := strconv.Atoi(m[1])
		if page >= len(n.st.Pages) {
			return nil, fmt.Errorf("the game has pages p0–p%d", len(n.st.Pages)-1)
		}
		// the name ends at "|" or ";": "group new p0 Spells | max 1" and "group new p0 Spells; max 1; cards #3-#5"
		name, opts := m[2], ""
		if k := strings.IndexAny(m[2], "|;"); k >= 0 {
			name, opts = m[2][:k], m[2][k+1:]
		}
		name = strings.TrimSpace(name)
		if name == "" {
			return nil, fmt.Errorf("group new p<page> <name> [| max 1 min 0 free 0]")
		}
		gid = fmt.Sprintf("g-ag%x", markupSeq())
		o := op("sec", "", page, "g", gid, "n", name, "max", float64(0), "min", float64(0), "free", float64(0), "pool", nil, "by", "takes", "t", "")
		if tag {
			o["tag"] = true
		}
		n.st.apply(o)
		n.grpNo[gid] = len(n.st.gOrder)
		l.Card = fmt.Sprintf("new %s g%d", map[bool]string{true: "tag", false: "group"}[tag], n.grpNo[gid])
		ops := []markupOp{o}
		var notes []string
		if strings.TrimSpace(opts) != "" {
			more, ns, err := n.groupCmds(gid, strings.TrimSpace(opts), op)
			var skip *agNoop
			if err != nil && !errors.As(err, &skip) {
				return nil, err
			}
			ops, notes = mergeSec(ops, more), ns
		}
		l.After = strings.Join(append([]string{n.groupLine(gid), n.memberText(gid)}, notes...), "\n")
		return ops, nil
	}
	f := strings.Fields(line)
	if strings.EqualFold(f[0], "group") {
		return nil, fmt.Errorf("group new p<page> <name> [| max 1 min 0], or a line starting with the group: g3 name …; max 2; cards #12,#14")
	}
	gid, err := n.findGroup(strings.ToLower(f[0]))
	if err != nil {
		return nil, err
	}
	rest = strings.TrimSpace(line[len(f[0]):])
	if rest == "" {
		return nil, fmt.Errorf("what to do with g%d? name / max / min / free / cards / del / undel", n.grpNo[gid])
	}
	l.Card, l.Before = fmt.Sprintf("g%d", n.grpNo[gid]), n.groupLine(gid)+"\n"+n.memberText(gid)
	ops, notes, err := n.groupCmds(gid, rest, op)
	if err != nil {
		return nil, err
	}
	l.After = strings.Join(append([]string{n.groupLine(gid), n.memberText(gid)}, notes...), "\n")
	return ops, nil
}

var reAgGrpList = regexp.MustCompile(`^g\d+(?:-g?\d+)?(?:,g\d+(?:-g?\d+)?)*$`)

// groupsLine: several groups at once – "g3-g7 into g2" (one group cut by the pages: their cards move into g2, they
// go), "g3,g5,g9 del" (empty leftovers), "g3-g7 undel"
func (n *mkNumbered) groupsLine(l *agLine, ref, rest string, op func(kind, card string, page int, kv ...any) markupOp) ([]markupOp, error) {
	var gids []string
	for _, part := range strings.Split(ref, ",") {
		lo, hi, _ := strings.Cut(strings.TrimPrefix(part, "g"), "-")
		a, _ := strconv.Atoi(lo)
		b := a
		if hi != "" {
			b, _ = strconv.Atoi(strings.TrimPrefix(hi, "g"))
		}
		if b < a || b-a > 200 {
			return nil, fmt.Errorf("a range of groups goes up: g%d-g%d", a, b)
		}
		for i := a; i <= b; i++ {
			gid, err := n.findGroup(fmt.Sprintf("g%d", i))
			if err != nil {
				return nil, err
			}
			if !contains(gids, gid) {
				gids = append(gids, gid)
			}
		}
	}
	w := strings.Fields(rest)
	verb := strings.ToLower(w[0])
	var ops []markupOp
	names := make([]string, len(gids))
	for i, g := range gids {
		names[i] = fmt.Sprintf("g%d", n.grpNo[g])
	}
	l.Card = strings.Join(names, ", ")
	switch {
	case verb == "into" && len(w) == 2:
		to, err := n.findGroup(strings.ToLower(w[1]))
		if err != nil {
			return nil, err
		}
		before := []string{n.groupLine(to), n.memberText(to)}
		moved := 0
		for _, g := range gids {
			if g == to {
				continue
			}
			for _, id := range n.st.cOrder {
				c := n.st.card(id)
				if c == nil || !contains(c.Gs, g) {
					continue
				}
				for _, o := range []markupOp{op("group", id, c.Page, "g", g, "on", false), op("group", id, c.Page, "g", to, "on", true)} {
					if o["on"] == true && contains(n.st.card(id).Gs, to) {
						continue
					}
					n.st.apply(o)
					ops = append(ops, o)
				}
				moved++
			}
			o := op("unsec", "", n.st.Groups[g].Page, "g", g)
			n.st.apply(o)
			ops = append(ops, o)
		}
		l.Before = strings.Join(before, "\n")
		l.After = fmt.Sprintf("%s\n%s\n%d cards moved in; %s are not groups now", n.groupLine(to), n.memberText(to), moved, strings.Join(names, ", "))
	case (verb == "del" || verb == "delete" || verb == "undel" || verb == "restore") && len(w) == 1:
		var skipped []string
		for _, g := range gids {
			gone := n.st.Groups[g].Gone
			if (verb == "del" || verb == "delete") == gone {
				skipped = append(skipped, fmt.Sprintf("g%d", n.grpNo[g]))
				continue
			}
			if verb == "undel" || verb == "restore" { // the group sheet's way back: its sec again
				more, _, err := n.groupCmds(g, "undel", op)
				if err != nil {
					return nil, err
				}
				ops = append(ops, more...)
				continue
			}
			o := op("unsec", "", n.st.Groups[g].Page, "g", g)
			n.st.apply(o)
			ops = append(ops, o)
		}
		l.After = fmt.Sprintf("%s: %s", verb, strings.Join(names, ", "))
		if len(skipped) > 0 {
			l.Warn = fmt.Sprintf("%s: so already – skipped", strings.Join(skipped, ", "))
		}
		if len(ops) == 0 {
			return nil, agSkip("%s: so already", strings.Join(names, ", "))
		}
	case verb == "at" && len(w) == 3 && strings.EqualFold(w[1], "most"):
		x, t, err := n.maxGroups(gids, w[2], op)
		if err != nil {
			return nil, err
		}
		ops = append(ops, x...)
		l.After = t
	default:
		return nil, fmt.Errorf("%s %s: several groups take “into g2” (their cards move there, they go), “at most 2” (picks from 2 of them at most), “del” or “undel”", ref, rest)
	}
	return ops, nil
}

// mergeSec: a new group's options go into its one sec op instead of a second one
func mergeSec(head, more []markupOp) []markupOp {
	out := head
	for _, o := range more {
		if o.str("op") == "sec" && o.str("g") == head[0].str("g") {
			for _, k := range []string{"n", "max", "min", "free", "tag"} {
				if v, ok := o[k]; ok {
					out[0][k] = v
				}
			}
			continue
		}
		out = append(out, o)
	}
	return out
}

// reAgGrpComma: "max 1, min 0, cards #3,#5" – a comma before a group command splits like ";" (inside a card list it
// does not)
var reAgGrpComma = regexp.MustCompile(`(?i),\s*(max|min|free|cards|also|name|del|undel)\b`)

// groupCmds: a group line's commands. cards #… moves the cards here (out of their other groups); also #… adds them
// and keeps their other groups. notes: the moves, in words, for the preview.
func (n *mkNumbered) groupCmds(gid, rest string, op func(kind, card string, page int, kv ...any) markupOp) ([]markupOp, []string, error) {
	g := n.st.Groups[gid]
	rule := markupOp{}
	for _, k := range []string{"n", "max", "min", "free", "pool", "by", "t"} {
		rule[k] = g.Rule[k]
	}
	if g.Rule["tag"] == true {
		rule["tag"] = true
	}
	for _, k := range []string{"max", "min", "free"} {
		if _, ok := mkNum(rule[k]); !ok {
			rule[k] = float64(0)
		}
	}
	if rule.str("by") == "" {
		rule["by"] = "takes"
	}
	if _, ok := rule["t"].(string); !ok {
		rule["t"] = ""
	}
	if _, ok := rule["n"].(string); !ok {
		rule["n"] = ""
	}
	var ops []markupOp
	var notes []string
	secChanged := false
	num := map[string]bool{"max": true, "min": true, "free": true}
	var cmds []string
	self := fmt.Sprintf("g%d", n.grpNo[gid])
	for _, cmd := range agSplit(reAgGrpComma.ReplaceAllString(rest, "; $1"), agGroupVerbs) {
		// "group new p0 Spells; g2 cards #3": the group's own number again is fine, another group is not
		if w := strings.Fields(cmd); reAgGrpNo.MatchString(strings.ToLower(w[0])) {
			if !strings.EqualFold(w[0], self) {
				return nil, nil, fmt.Errorf("one line is about one group (%s): after “;” comes the next command – put %q on a new line", self, cmd)
			}
			if cmd = strings.TrimSpace(cmd[len(w[0]):]); cmd == "" {
				continue
			}
		}
		// "max 1 min 0 free 0" (as "group new … | max 1 min 0" reads): pairs of setting and number
		w := strings.Fields(cmd)
		pairs := len(w) > 2 && len(w)%2 == 0
		for i := 0; pairs && i < len(w); i += 2 {
			pairs = num[strings.ToLower(w[i])]
		}
		if !pairs {
			cmds = append(cmds, cmd)
			continue
		}
		for i := 0; i < len(w); i += 2 {
			cmds = append(cmds, w[i]+" "+w[i+1])
		}
	}
	for _, cmd := range cmds {
		w := strings.Fields(cmd)
		verb, arg := strings.ToLower(w[0]), strings.TrimSpace(cmd[len(w[0]):])
		switch verb {
		case "name":
			if arg = agText(arg); arg == "" {
				return nil, nil, fmt.Errorf("name needs the text")
			}
			rule["n"], secChanged = arg, true
		case "tag", "untag":
			if verb == "tag" {
				rule["tag"], rule["max"], rule["min"], rule["free"], rule["pool"] = true, float64(0), float64(0), float64(0), nil
			} else {
				delete(rule, "tag")
			}
			secChanged = true
		case "requires", "excludes", "note", "cost_mod", "grants", "unrule":
			o, err := n.groupRuleCmd(gid, verb, arg, op, func(s string) { notes = append(notes, s) })
			if err != nil {
				return nil, nil, err
			}
			n.st.apply(o)
			ops = append(ops, o)
		case "max", "min", "free":
			if verb == "max" && strings.HasPrefix(strings.ToLower(arg), "as ") {
				o, err := n.groupRuleCmd(gid, verb, arg, op, nil)
				if err != nil {
					return nil, nil, err
				}
				n.st.apply(o)
				ops = append(ops, o)
				continue
			}
			if rule["tag"] == true && arg != "0" {
				return nil, nil, fmt.Errorf("g%d is a tag: it names cards for rules, with no limit (untag first)", n.grpNo[gid])
			}
			v, err := strconv.Atoi(arg)
			if len(strings.Fields(arg)) > 1 {
				return nil, nil, fmt.Errorf("%q: a group's settings are separated by “;” – %s %s; …", cmd, verb, strings.Fields(arg)[0])
			}
			if err != nil || v < 0 || v > markupLim.GroupNum {
				return nil, nil, fmt.Errorf("%q: %s is a whole number 0–%d (max 0 = any number)", cmd, verb, markupLim.GroupNum)
			}
			rule[verb], secChanged = float64(v), true
		case "cards", "also":
			ids, err := n.findCards(strings.Join(strings.Fields(strings.NewReplacer("|", " ", "&", " ", ",", " ").Replace(arg)), ","))
			if err != nil {
				return nil, nil, err
			}
			out := map[string][]int{} // other group → the cards that left it
			var outOrder []string
			for _, id := range ids {
				c := n.st.card(id)
				if verb == "cards" && rule["tag"] != true { // a tag never takes cards from their groups
					for _, g := range append([]string(nil), c.Gs...) {
						if g == gid || n.isTag(g) {
							continue
						}
						o := op("group", id, c.Page, "g", g, "on", false)
						n.st.apply(o)
						ops = append(ops, o)
						if out[g] == nil {
							outOrder = append(outOrder, g)
						}
						out[g] = append(out[g], n.cardNo[id])
					}
				}
				if contains(n.st.card(id).Gs, gid) {
					continue
				}
				o := op("group", id, c.Page, "g", gid, "on", true)
				n.st.apply(o)
				ops = append(ops, o)
			}
			for _, g := range outOrder {
				notes = append(notes, fmt.Sprintf("moved out of g%d %s: %s (keep a card's other groups: also #… instead of cards #…)", n.grpNo[g], n.st.Groups[g].Rule.str("n"), foldNos(out[g])))
			}
		case "del", "delete", "notgroup":
			o := op("unsec", "", g.Page, "g", gid)
			n.st.apply(o)
			ops = append(ops, o)
		case "undel", "restore":
			secChanged = true
		default:
			if strings.HasPrefix(verb, "#") {
				return nil, nil, fmt.Errorf("%q: a group's cards go after “cards”: g%d cards #12,#14-#18", cmd, n.grpNo[gid])
			}
			return nil, nil, fmt.Errorf("could not read %q: %q is not a group command (name / max / min / free / max as g3 / tag / untag / cards / also / del / undel / requires / excludes / note / cost_mod / grants / unrule; settings are separated by “;”)", cmd, w[0])
		}
	}
	if secChanged {
		mx, _ := mkNum(rule["max"])
		mn, _ := mkNum(rule["min"])
		if mx > 0 && mn > mx {
			return nil, nil, fmt.Errorf("min %s is above max %s", mkFmt(mn), mkFmt(mx))
		}
		o := op("sec", "", g.Page, "g", gid)
		for k, v := range rule {
			o[k] = v
		}
		n.st.apply(o)
		ops = append([]markupOp{o}, ops...)
	}
	if len(ops) == 0 {
		return nil, notes, agSkip("nothing to change in g%d – it is so already", n.grpNo[gid])
	}
	return ops, notes, nil
}

// add p<page> x0 y0 x1 y1 [name] [| price]
func (n *mkNumbered) addLine(l *agLine, line string, op func(kind, card string, page int, kv ...any) markupOp) ([]markupOp, error) {
	head, price, _ := strings.Cut(line, "|")
	f := strings.Fields(head)
	if len(f) < 6 {
		return nil, fmt.Errorf("add p<page> x0 y0 x1 y1 [name] [| price]")
	}
	m := reAgPage.FindStringSubmatch(f[1])
	if m == nil {
		return nil, fmt.Errorf("add p<page> …: the page is p0, p1…")
	}
	page, _ := strconv.Atoi(m[1])
	if page >= len(n.st.Pages) {
		return nil, fmt.Errorf("the game has pages p0–p%d", len(n.st.Pages)-1)
	}
	d, err := agFloats(f[2:6], 4)
	if err != nil {
		return nil, fmt.Errorf("add: %v", err)
	}
	name := strings.Join(f[6:], " ")
	c := []any{}
	if strings.TrimSpace(price) != "" {
		if c, err = parsePrice(price, nil); err != nil {
			return nil, err
		}
	}
	id := fmt.Sprintf("%d:new-ag%x", page, markupSeq())
	o := op("add", id, page, "b", fitBox([4]float64{d[0], d[1], d[2], d[3]}, n.st.Pages[page]), "n", name, "c", c)
	if o["why"] == "Fix" {
		o["why"] = "Missing card"
	}
	n.st.apply(o)
	n.cardNo[id] = len(n.st.cOrder)
	ops := []markupOp{o}
	// a new card lands in the group whose heading is above it (the players' editor does so); here it stays out of
	// every group – a guess by place took the wrong column – until a line puts it in one: #N group g3
	for _, g := range append([]string(nil), n.st.card(id).Gs...) {
		x := op("group", id, page, "g", g, "on", false)
		n.st.apply(x)
		ops = append(ops, x)
	}
	l.Card, l.After = n.cardLabel(id), n.cardLine(id)
	return ops, nil
}

// ---------------------------------------------------------------- game lookup

type mkCatalogCard struct {
	ID    string `db:"id"`
	Title string `db:"title"`
	Slug  string `db:"slug"`
	Likes int    `db:"upvotes_count"`
}

// markupNSFW: of these catalog cards, the ones not safe for work – an NSFW / Extreme tag, or no tags at all
// (unknown = nsfw, as the translation hub rates it). A card it cannot read counts as nsfw.
func markupNSFW(app core.App, ids []string) map[string]bool {
	out := map[string]bool{}
	in := make([]any, 0, len(ids))
	for _, id := range ids {
		if id != "" {
			out[id] = true
			in = append(in, id)
		}
	}
	if len(in) == 0 {
		return out
	}
	var bad []struct {
		ID string `db:"id"`
	}
	_ = app.DB().Select("id").From("tags").Where(dbx.NewExp("LOWER(name) IN ('nsfw', 'extreme')")).All(&bad)
	isBad := map[string]bool{}
	for _, b := range bad {
		isBad[b.ID] = true
	}
	var rows []struct {
		ID   string `db:"id"`
		Tags string `db:"tags"`
	}
	_ = app.DB().Select("id", "tags").From("games").Where(dbx.In("id", in...)).All(&rows)
	for _, r := range rows {
		var tags []string
		if json.Unmarshal([]byte(r.Tags), &tags) != nil || len(tags) == 0 {
			continue
		}
		nsfw := false
		for _, t := range tags {
			nsfw = nsfw || isBad[t]
		}
		out[r.ID] = nsfw
	}
	return out
}

// markupCards: the catalog card of each bundle key – the key is the game's id, or the id of one of its versions
func markupCards(app core.App, keys []string) map[string]mkCatalogCard {
	out := map[string]mkCatalogCard{}
	if len(keys) == 0 {
		return out
	}
	in := make([]any, len(keys))
	for i, k := range keys {
		in[i] = k
	}
	var games []mkCatalogCard
	_ = app.DB().Select("id", "title", "slug", "upvotes_count").From("games").Where(dbx.In("id", in...)).All(&games)
	for _, g := range games {
		out[g.ID] = g
	}
	var miss []any
	for _, k := range keys {
		if _, ok := out[k]; !ok {
			miss = append(miss, k)
		}
	}
	if len(miss) > 0 {
		var vs []struct {
			ID   string `db:"id"`
			Game string `db:"game"`
		}
		_ = app.DB().Select("id", "game").From(variantsColl).Where(dbx.In("id", miss...)).All(&vs)
		ids := make([]string, len(vs))
		for i, v := range vs {
			ids[i] = v.Game
		}
		parents := markupCards(app, ids)
		for _, v := range vs {
			if c, ok := parents[v.Game]; ok {
				out[v.ID] = c
			}
		}
	}
	return out
}

var reAgGameURL = regexp.MustCompile(`/(?:game|game-lab|g)/([A-Za-z0-9_-]+)|[?&]game=([A-Za-z0-9_-]+)`)

// resolveGame: a bundle key, a game's slug or id, or a link to its page → the key of its markup bundle
// (the game's own, else one of its versions that has one)
func (s *markupSvc) resolveGame(in string) (string, error) {
	in = strings.TrimSpace(in)
	if m := reAgGameURL.FindStringSubmatch(in); m != nil {
		in = m[1] + m[2]
	}
	has := func(k string) bool {
		if !staticKeyRe.MatchString(k) {
			return false
		}
		_, err := s.get(k + "/manifest.json")
		return err == nil
	}
	if has(in) {
		return in, nil
	}
	g, err := s.app.FindFirstRecordByData("games", "slug", in)
	if err != nil {
		g, err = s.app.FindRecordById("games", in)
	}
	if err != nil {
		return "", fmt.Errorf("no game with the key, slug or link %q", in)
	}
	if has(g.Id) {
		return g.Id, nil
	}
	vs, _ := s.app.FindRecordsByFilter(variantsColl, "game = {:g}", "-created", 20, 0, dbx.Params{"g": g.Id})
	for _, v := range vs {
		if has(v.Id) {
			return v.Id, nil
		}
	}
	return "", fmt.Errorf("%q has no clickable static version (no markup bundle)", g.GetString("title"))
}

// ---------------------------------------------------------------- routes

func registerMarkupAgentRoutes(se *core.ServeEvent, s *markupSvc, guard func(fn func(e *core.RequestEvent, key string) error) func(*core.RequestEvent) error) {
	gameOf := func(_ *core.RequestEvent, g string) (string, error) {
		if g == "" {
			return "", fmt.Errorf("game is missing: its key, slug or link")
		}
		return s.resolveGame(g)
	}

	// a slug or a link → the bundle key (the desks open a game by whatever the moderator has at hand)
	se.Router.GET("/api/custom/markup/agent/resolve", guard(func(e *core.RequestEvent, _ string) error {
		return requirePerm(permMarkup, func(e *core.RequestEvent) error {
			game, err := gameOf(e, e.Request.URL.Query().Get("game"))
			if err != nil {
				return e.JSON(http.StatusNotFound, map[string]string{"error": err.Error()})
			}
			c := markupCards(s.app, []string{game})[game]
			return e.JSON(http.StatusOK, map[string]any{"game": game, "title": c.Title, "slug": c.Slug, "likes": c.Likes, "card": c.ID})
		})(e)
	}))

	se.Router.GET("/api/custom/markup/agent/state", guard(func(e *core.RequestEvent, _ string) error {
		return requirePerm(permMarkup, func(e *core.RequestEvent) error {
			game, err := gameOf(e, e.Request.URL.Query().Get("game"))
			if err != nil {
				return e.JSON(http.StatusBadRequest, map[string]string{"error": err.Error()})
			}
			e.Response.Header().Set("Cache-Control", "no-store") // changes with every Send: never a stored copy
			st, err := s.state(game, s.accepted(game), 0)
			if err != nil {
				return e.JSON(http.StatusNotFound, map[string]string{"error": "no bundle"})
			}
			page := -1 // ?page=3 or p3: that page only (the units stay the whole game's)
			if q := strings.TrimPrefix(e.Request.URL.Query().Get("page"), "p"); q != "" {
				if page, err = strconv.Atoi(q); err != nil || page < 0 || page >= len(st.Pages) {
					return e.JSON(http.StatusBadRequest, map[string]string{"error": fmt.Sprintf("the game has pages p0–p%d", len(st.Pages)-1)})
				}
			}
			n := numberState(st)
			open := s.openByCard(game)
			cards := make([]map[string]any, 0, len(st.cOrder))
			for _, id := range st.cOrder {
				c := st.card(id)
				if page >= 0 && c.Page != page {
					continue
				}
				gs := []string{}
				for _, g := range c.Gs {
					gs = append(gs, fmt.Sprintf("g%d", n.grpNo[g]))
				}
				cards = append(cards, map[string]any{"no": n.cardNo[id], "id": id, "page": c.Page, "b": c.B, "n": c.N,
					"price": priceText(c.C), "c": c.C, "takes": c.Takes, "gs": gs, "rules": len(c.Rules), "ruleText": n.rulesText(c.Rules), "ups": c.Ups,
					"gone": c.Gone, "open": open[id], "line": n.cardLine(id)})
			}
			groups := make([]map[string]any, 0, len(st.gOrder))
			for _, id := range st.gOrder {
				g := st.Groups[id]
				if page >= 0 && g.Page != page {
					continue
				}
				groups = append(groups, map[string]any{"no": fmt.Sprintf("g%d", n.grpNo[id]), "id": id, "page": g.Page, "b": g.B,
					"n": g.Rule.str("n"), "max": g.Rule["max"], "min": g.Rule["min"], "gone": g.Gone, "line": n.groupLine(id)})
			}
			cat := markupCards(s.app, []string{game})[game]
			return e.JSON(http.StatusOK, map[string]any{"game": game, "title": cat.Title, "slug": cat.Slug, "likes": cat.Likes,
				"pages": st.Pages, "cards": cards, "groups": groups, "units": n.units(), "text": n.text(open, page)})
		})(e)
	}))

	se.Router.POST("/api/custom/markup/agent/cmd", guard(func(e *core.RequestEvent, _ string) error {
		return requirePerm(permMarkup, func(e *core.RequestEvent) error {
			var req struct {
				Game string `json:"game"`
				Text string `json:"text"`
				Why  string `json:"why"`
				Dry  bool   `json:"dry"`
				Hold bool   `json:"hold"`
			}
			if err := mkBody(e, &req); err != nil {
				return mkReply(e, err)
			}
			game, err := gameOf(e, req.Game)
			if err != nil {
				return e.JSON(http.StatusBadRequest, map[string]string{"error": err.Error()})
			}
			a, err := s.actorOf(e, "")
			if err != nil {
				return mkReply(e, mkFail(http.StatusUnauthorized, "%s", err.Error()))
			}
			st, err := s.state(game, s.accepted(game), 0)
			if err != nil {
				return e.JSON(http.StatusNotFound, map[string]string{"error": "no bundle"})
			}
			lines, ops, bad := agentCommands(st, req.Text, strings.TrimSpace(req.Why))
			sum := agSummary(lines)
			if bad {
				return e.JSON(http.StatusBadRequest, map[string]any{"error": fmt.Sprintf("%d of %d lines not understood – nothing was sent", sum.Errors, sum.Lines), "lines": lines, "summary": sum})
			}
			if len(ops) == 0 { // every line skipped as changing nothing: not a failure
				return e.JSON(http.StatusOK, map[string]any{"dry": req.Dry, "lines": lines, "items": []mkResult{}, "nothing": true, "summary": sum})
			}
			chunks := agChunks(lines)
			if req.Dry {
				// the checks Send makes, on the whole text against the game as it is out (Send cuts it into requests of
				// whole lines, up to markupLim.BatchOps changes each)
				st0, err := s.state(game, s.accepted(game), 0)
				if err != nil {
					return e.JSON(http.StatusNotFound, map[string]string{"error": "no bundle"})
				}
				if err := st0.game(s.frozen(game)).checkMarkupOps(ops); err != nil {
					return e.JSON(http.StatusBadRequest, map[string]any{"dry": true, "error": "Send would be refused: " + err.Error(), "lines": lines, "summary": sum})
				}
				// what Send would close: waiting proposals on the same fields (accepted if the same, else rejected);
				// a proposal sent with hold, or an action that waits for a new card or group, closes none
				c := &mkCovered{}
				if lvl := s.level(a); !req.Hold && (lvl == mkMod || lvl == mkTrusted) {
					skip := map[string]bool{}
					open := s.rows(dbx.HashExp{"game": game, "state": "proposed"})
					for _, g := range opsByBatch(ops) {
						if len(st0.game(nil).waitsFor(g)) > 0 {
							continue
						}
						for _, o := range g { // the next lines see this one out, as create() does
							st0.apply(o)
						}
						for _, cv := range mkCovers(open, g, skip) {
							if cv.Same {
								c.Accepted++
							} else {
								c.Rejected++
							}
							c.IDs = append(c.IDs, cv.Rows[0].Id)
						}
					}
				}
				sum.Requests = len(chunks)
				return e.JSON(http.StatusOK, map[string]any{"dry": true, "lines": lines, "closes": c, "summary": sum})
			}
			// whole lines, up to markupLim.BatchOps changes a request; a later request sees the earlier ones out
			var res []mkResult
			var lvl markupLevel
			for k, ch := range chunks {
				r, l, err := s.create(game, a, ch.ops, req.Hold)
				res, lvl = append(res, r...), l
				if err != nil {
					msg := err.Error()
					code := http.StatusBadRequest
					var me *mkErr
					if errors.As(err, &me) {
						msg, code = me.msg, me.code
					}
					if k == 0 {
						msg += " – nothing was sent"
					} else {
						msg = fmt.Sprintf("lines up to %d were sent; from line %d on nothing was: %s", chunks[k-1].last, ch.first, msg)
					}
					return e.JSON(code, map[string]any{"error": msg, "lines": lines, "items": res, "summary": sum})
				}
			}
			sum.Requests = len(chunks)
			closed := &mkCovered{}
			for _, r := range res {
				closed.add(r.Covered)
			}
			return e.JSON(http.StatusOK, map[string]any{"lines": lines, "items": res, "level": lvl, "closed": closed, "summary": sum})
		})(e)
	}))
}
