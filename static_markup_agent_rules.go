package main

// Agent desk: the rule kinds of 2026-12-15 (the player engine: Markup/model.ts viewCard) –
//
//	price 5 CP | 10 GP            the card's price, or another one the player may pay instead (alt)
//	or 10 GP                      one more such price, the card's own stays
//	price 5 then 30 then 60       take 1 costs 5, take 2 30, the third and on 60 (steps)
//	requires #3 unless #9         a requires / excludes switched off while #9 is taken
//	cost_mod -1 CP with g3 each   once per card taken there (each 2: per two)
//	grants +1 CP with g3 each 2   points it gives: with cards / a group taken, or per so many of them
//	g3 grants +1 CP each 2        a group's: every second pick of the group gives 1
//	tag new p0 Fire; cards #3,#5  a tag: names cards for rules (requires 2 of g12), no limit, keeps their groups
//	g4 max as g3 [x2]             g4 takes as many as are taken in g3
//	g3,g4,g5 at most 2            picks from at most 2 of these groups

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

// reAgPoints: "+2 CP …", "-1 …", "3 …" – a rule that starts with points
var reAgPoints = regexp.MustCompile(`^[+\-]?\s*\d`)

func (n *mkNumbered) isTag(gid string) bool {
	g := n.st.Groups[gid]
	return g != nil && g.Rule["tag"] == true
}

// cutEach: "g3 each" → g3, 1; "g3 each 2" → g3, 2; no "each" → s, 0
func cutEach(s string) (string, int, error) {
	f := strings.Fields(s)
	switch {
	case len(f) >= 1 && strings.EqualFold(f[len(f)-1], "each"):
		return strings.Join(f[:len(f)-1], " "), 1, nil
	case len(f) >= 2 && strings.EqualFold(f[len(f)-2], "each"):
		k, err := strconv.Atoi(f[len(f)-1])
		if err != nil || k < 1 || k > 99 {
			return "", 0, fmt.Errorf("each %s: every 1–99 taken (each 2 = per two)", f[len(f)-1])
		}
		return strings.Join(f[:len(f)-2], " "), k, nil
	}
	return s, 0, nil
}

func eachText(per int) string {
	if per == 1 {
		return "each"
	}
	return fmt.Sprintf("every %d", per)
}

// stepsPrice: "price 5 then 30 then 60" – one currency; the card's price is the first, a steps rule the rest
func (n *mkNumbered) stepsPrice(id, arg string, op func(kind, card string, page int, kv ...any) markupOp) ([]markupOp, error) {
	c := n.st.Cards[id]
	var ns []any
	var unit any
	var first []any
	var words []string
	for i, x := range strings.Split(arg, " then ") {
		p, err := parsePrice(x, firstUnit(c.C))
		if err != nil {
			return nil, err
		}
		if len(p) != 1 {
			return nil, fmt.Errorf("price 5 CP then 30 CP: one amount between the “then”s")
		}
		a := p[0].([]any)
		d, _ := mkNum(a[0])
		if i == 0 {
			unit, first = a[1], p
		} else if !strings.EqualFold(fmt.Sprint(a[1]), fmt.Sprint(unit)) {
			return nil, fmt.Errorf("price … then …: one currency for every take (%v and %v)", unit, a[1])
		}
		ns = append(ns, -d) // in what the player pays
		words = append(words, priceText(p))
	}
	if len(ns) > markupLim.Prices {
		return nil, fmt.Errorf("price … then …: up to %d takes (the last one repeats)", markupLim.Prices)
	}
	co := op("cost", id, c.Page, "c", first)
	n.st.apply(co)
	r := map[string]any{"k": "steps", "ns": ns, "unit": unit, "t": "Take by take: " + strings.Join(words, ", ") + ", then the last again"}
	r["id"] = n.ruleID(id, r)
	ro := op("rule", id, c.Page, "rule", r)
	n.st.apply(ro)
	ops := []markupOp{co, ro}
	// an older price per take or growing price goes: this one says it all
	for _, x := range n.st.Cards[id].Rules {
		if m, _ := x.(map[string]any); m != nil && (m["k"] == "steps" || m["k"] == "scale") && m["id"] != r["id"] {
			o := op("unrule", id, c.Page, "rid", m["id"])
			n.st.apply(o)
			ops = append(ops, o)
		}
	}
	return ops, nil
}

// altPrice: "price 5 CP | 10 GP | 1 Favor" – the card's price and the others it may be paid with instead; "or"
// prices the line does not name go
func (n *mkNumbered) altPrice(id, arg string, op func(kind, card string, page int, kv ...any) markupOp) ([]markupOp, error) {
	c := n.st.Cards[id]
	parts := strings.Split(arg, "|")
	p0, err := parsePrice(parts[0], firstUnit(c.C))
	if err != nil {
		return nil, err
	}
	co := op("cost", id, c.Page, "c", p0)
	n.st.apply(co)
	ops := []markupOp{co}
	keep := map[string]bool{}
	for _, x := range parts[1:] {
		p, err := parsePrice(x, firstUnit(p0))
		if err != nil {
			return nil, err
		}
		if len(p) == 0 {
			return nil, fmt.Errorf("price … | …: an empty other price – free is not a choice to pay with")
		}
		r := map[string]any{"k": "alt", "c": p, "t": "Or pay " + priceText(p)}
		r["id"] = n.ruleID(id, r)
		keep[r["id"].(string)] = true
		o := op("rule", id, c.Page, "rule", r)
		n.st.apply(o)
		ops = append(ops, o)
	}
	for _, x := range n.st.Cards[id].Rules {
		if m, _ := x.(map[string]any); m != nil && m["k"] == "alt" && !keep[fmt.Sprint(m["id"])] {
			o := op("unrule", id, c.Page, "rid", m["id"])
			n.st.apply(o)
			ops = append(ops, o)
		}
	}
	return ops, nil
}

var reAgGrant = regexp.MustCompile(`^([+\-]?)\s*(\d+(?:\.\d+)?)\s*(.*)$`)

// grantRule: "+2 CP" (always), "+2 CP with #3 | #4" (while one is taken), "+1 CP with g3 each [N]" (per N taken
// there); on a group (card "grp:<id>") also "+1 CP each 2": every second pick of the group gives 1
func (n *mkNumbered) grantRule(card, arg string) (map[string]any, error) {
	usage := "grants +2 CP [with #3 | g3] [each [N]]"
	left, refs, with := strings.Cut(arg, " with ")
	var per int
	var err error
	if with {
		refs, per, err = cutEach(refs)
	} else {
		left, per, err = cutEach(left)
	}
	if err != nil {
		return nil, err
	}
	m := reAgGrant.FindStringSubmatch(strings.TrimSpace(left))
	if m == nil {
		return nil, fmt.Errorf("%s", usage)
	}
	v, _ := strconv.ParseFloat(m[2], 64)
	if m[1] == "-" {
		v = -v
	}
	if v == 0 {
		return nil, fmt.Errorf("grants 0: nothing to give")
	}
	var unit any = strings.TrimSpace(m[3])
	if unit == "" {
		unit = nil
		if c := n.st.card(card); c != nil {
			unit = firstUnit(c.C)
		}
	}
	gid, onGroup := strings.CutPrefix(card, "grp:")
	r := map[string]any{"k": "grants", "n": v, "unit": unit}
	if per > 0 {
		r["per"] = float64(per)
	}
	u, _ := unit.(string)
	gives := strings.TrimSpace(fmt.Sprintf("Gives %+g %s", v, u))
	switch {
	case with:
		cards, groups, sep, err := n.refList(strings.TrimSpace(refs))
		if err != nil {
			return nil, fmt.Errorf("grants: %v", err)
		}
		if sep == "&" {
			return nil, fmt.Errorf("grants: it counts any of them – join them with | or a comma")
		}
		switch {
		case len(groups) == 1 && len(cards) == 0:
			if onGroup && groups[0] == gid {
				return nil, fmt.Errorf("a group's grants counts its own picks without “with”: g%d grants +1 each 2", n.grpNo[gid])
			}
			r["g"] = groups[0]
			r["t"] = fmt.Sprintf("%s with “%s”", gives, n.st.Groups[groups[0]].Rule.str("n"))
		case len(groups) > 0:
			return nil, fmt.Errorf("grants: one group, or cards – not both")
		case len(cards) == 0:
			return nil, fmt.Errorf("%s", usage)
		default:
			var names []string
			for _, x := range cards {
				if x == card {
					return nil, fmt.Errorf("grants: a card's rule can't point at the card itself")
				}
				names = append(names, n.st.Cards[x].N)
			}
			r["cards"] = anys(cards)
			r["t"] = gives + " with " + strings.Join(names, " or ")
		}
		if per > 0 {
			r["t"] = r["t"].(string) + " – " + eachText(per) + " taken"
		}
	case per > 0 && !onGroup:
		return nil, fmt.Errorf("grants … each: count what? grants +1 CP with g3 each (on a group's own line: g3 grants +1 each 2)")
	case per > 0:
		r["t"] = fmt.Sprintf("%s for %s pick here", gives, map[bool]string{true: "each", false: fmt.Sprintf("every %d%s", per, ordSuffix(per))}[per == 1])
	default:
		if !onGroup {
			return nil, fmt.Errorf("grants +2 CP alone is a price: price +2 CP (grants … with #3 / g3 gives it while they are taken)")
		}
		r["t"] = gives + " for each pick here"
	}
	r["id"] = n.ruleID(card, r)
	return r, nil
}

func ordSuffix(k int) string {
	switch {
	case k%100 >= 11 && k%100 <= 13:
		return "th"
	case k%10 == 2:
		return "nd"
	case k%10 == 3:
		return "rd"
	}
	return "th"
}

// groupRuleCmd: a group line's rule command – requires / excludes / note / cost_mod / grants / unrule, and
// "max as g3 [x2]" (as many as taken in g3). The group's own rule: every card of it obeys it.
func (n *mkNumbered) groupRuleCmd(gid, verb, arg string, op func(kind, card string, page int, kv ...any) markupOp, note func(string)) (markupOp, error) {
	g := n.st.Groups[gid]
	self := "grp:" + gid
	var r map[string]any
	var err error
	switch verb {
	case "unrule":
		for _, x := range g.Rules {
			if m, _ := x.(map[string]any); m != nil && m["id"] == arg {
				return op("gunrule", "", g.Page, "g", gid, "rid", arg), nil
			}
		}
		return nil, fmt.Errorf("g%d has no rule %q", n.grpNo[gid], arg)
	case "requires", "excludes", "note":
		r, err = n.ruleOf("", verb, arg, note)
		if err == nil && r["g"] == gid && verb != "note" {
			err = fmt.Errorf("a group's rule can't point at the group itself")
		}
	case "cost_mod":
		amt, refs, ok := strings.Cut(arg, " with ")
		if !ok {
			return nil, fmt.Errorf("g%d cost_mod -1 CP with #3 | g4 [each [N]]", n.grpNo[gid])
		}
		r, err = n.costRule("", "cost_mod", amt, refs, note)
		if err == nil && r["g"] == gid {
			err = fmt.Errorf("a group's rule can't point at the group itself")
		}
	case "grants":
		r, err = n.grantRule(self, arg)
	case "max": // max as g3 [x2]
		f := strings.Fields(arg)
		if len(f) < 2 || len(f) > 3 || !strings.EqualFold(f[0], "as") {
			return nil, fmt.Errorf("g%d max as g3 [x2]: as many picks as are taken in g3", n.grpNo[gid])
		}
		from, err := n.findGroup(strings.ToLower(f[1]))
		if err != nil {
			return nil, err
		}
		if from == gid {
			return nil, fmt.Errorf("max as: another group, not this one")
		}
		r = map[string]any{"k": "limit_as", "g": from, "t": fmt.Sprintf("As many picks as taken in “%s”", n.st.Groups[from].Rule.str("n"))}
		if len(f) == 3 {
			k, err := strconv.ParseFloat(strings.TrimLeft(strings.ToLower(f[2]), "x×*"), 64)
			if err != nil || k <= 0 || k > 99 {
				return nil, fmt.Errorf("max as g3 x2: the times is a number above 0")
			}
			r["n"] = k
			r["t"] = r["t"].(string) + fmt.Sprintf(" ×%s", mkFmt(k))
		}
	}
	if err != nil {
		return nil, err
	}
	r["id"] = n.ruleID(self, r)
	return op("grule", "", g.Page, "g", gid, "rule", r), nil
}

// maxGroups: "g3,g4,g5 at most 2" – picks from at most 2 of them; the same rule on each of the groups
func (n *mkNumbered) maxGroups(gids []string, arg string, op func(kind, card string, page int, kv ...any) markupOp) ([]markupOp, string, error) {
	k, err := strconv.Atoi(arg)
	if err != nil || k < 1 || k >= len(gids) {
		return nil, "", fmt.Errorf("g3,g4,g5 at most 2: a number from 1 to one less than the groups (%d)", len(gids))
	}
	var names []string
	for _, g := range gids {
		names = append(names, "“"+n.st.Groups[g].Rule.str("n")+"”")
	}
	r := map[string]any{"k": "max_groups", "gs": anys(gids), "n": float64(k),
		"t": fmt.Sprintf("Picks from at most %d of: %s", k, strings.Join(names, ", "))}
	r["id"] = n.ruleID("grp:"+gids[0], r)
	var ops []markupOp
	for _, g := range gids {
		cp := map[string]any{}
		for k, v := range r {
			cp[k] = v
		}
		o := op("grule", "", n.st.Groups[g].Page, "g", g, "rule", cp)
		n.st.apply(o)
		ops = append(ops, o)
	}
	return ops, r["t"].(string), nil
}
