package main

// Crowd markup of static games: folding accepted edits into the shared patch.
// The client lays the patch over the auto layer with the same applyOps (Markup/model.ts),
// so the fold must give the same cards and groups, in the same order, as replaying every op.

import "strings"

// markupOp is one operation as the client sends it (MkOp); kept generic, validated elsewhere.
type markupOp map[string]any

func (o markupOp) str(k string) string { s, _ := o[k].(string); return s }

func (o markupOp) ruleID() string {
	if op := o.str("op"); op == "unrule" || op == "gunrule" {
		return o.str("rid")
	}
	r, _ := o["rule"].(map[string]any)
	s, _ := r["id"].(string)
	return s
}

// fields that never go into the patch: who, when, why and the batch stay in the log
var markupPatchDrop = map[string]bool{"id": true, "at": true, "why": true, "share": true, "batch": true, "ref": true, "seq": true}

func markupPatchOp(o markupOp) markupOp {
	out := markupOp{}
	for k, v := range o {
		if !markupPatchDrop[k] {
			out[k] = v
		}
	}
	return out
}

// foldMarkupOps turns accepted ops (in acceptance order) into the shortest list that applyOps
// replays to the same result. Per card+field, card+rule, card+group and group only the last
// value survives; positions are chosen so Map insertion order (card list, group colours,
// rule order) matches the full replay.
func foldMarkupOps(ops []markupOp) []markupOp {
	type slot struct {
		pos int
		op  markupOp
	}
	var out []slot
	emit := func(pos int, o markupOp) { out = append(out, slot{pos, markupPatchOp(o)}) }

	field := map[string]int{} // card|field → index of the last op
	added := map[string]bool{}
	type hist struct{ idx []int }
	rules := map[string]*hist{}
	secs := map[string]*hist{}
	var ruleKeys, secKeys []string
	for i, o := range ops {
		card, op := o.str("card"), o.str("op")
		switch op {
		case "add":
			if !added[card] {
				added[card] = true
				emit(i, o)
			}
		case "box", "name", "cost", "takes", "ups":
			field[card+"|"+op] = i
		case "del", "undel":
			field[card+"|del"] = i
		case "look":
			field["|look"] = i
		case "style":
			field["|style|"+o.str("st")] = i
		case "budget":
			field["|budget|"+strings.ToLower(o.str("unit"))] = i
		case "shape":
			field[card+"|shape"] = i
		case "group":
			field[card+"|g|"+o.str("g")] = i
		case "rule", "unrule", "grule", "gunrule":
			k := card + "|" + o.ruleID()
			if op == "grule" || op == "gunrule" {
				k = "§" + o.str("g") + "|" + o.ruleID()
			}
			if rules[k] == nil {
				rules[k] = &hist{}
				ruleKeys = append(ruleKeys, k)
			}
			rules[k].idx = append(rules[k].idx, i)
		case "sec", "unsec":
			k := o.str("g")
			if secs[k] == nil {
				secs[k] = &hist{}
				secKeys = append(secKeys, k)
			}
			secs[k].idx = append(secs[k].idx, i)
		}
		// ask / mech: words for people, never in the patch
	}
	for _, i := range field {
		emit(i, ops[i])
	}
	// a rule: unrule removes it, rule replaces in place or appends. So: the last unrule (if a rule
	// follows it, the rule is appended later), then the last value at the first rule after it.
	for _, k := range ruleKeys {
		idx := rules[k].idx
		lastUn := -1
		for j, i := range idx {
			if op := ops[i].str("op"); op == "unrule" || op == "gunrule" {
				lastUn = j
			}
		}
		if lastUn >= 0 {
			emit(idx[lastUn], ops[idx[lastUn]])
		}
		if lastUn < len(idx)-1 {
			emit(idx[lastUn+1], ops[idx[len(idx)-1]])
		}
	}
	// a group: the first sec creates it (its place in the list), later secs only change it;
	// unsec hides it, sec brings it back. So: last sec value at the first sec, then a final unsec.
	// An add between two events of a group sees its gone state (groupAt), so such a group keeps
	// its whole history.
	var addPos []int
	for i, o := range ops {
		if o.str("op") == "add" {
			addPos = append(addPos, i)
		}
	}
	for _, k := range secKeys {
		idx := secs[k].idx
		keep := false
		for _, a := range addPos {
			if a > idx[0] && a < idx[len(idx)-1] {
				keep = true
			}
		}
		if keep {
			for _, i := range idx {
				emit(i, ops[i])
			}
			continue
		}
		firstSec, lastSec := -1, -1
		for _, i := range idx {
			if ops[i].str("op") == "sec" {
				if firstSec < 0 {
					firstSec = i
				}
				lastSec = i
			}
		}
		if firstSec >= 0 {
			emit(firstSec, ops[lastSec])
		}
		if last := idx[len(idx)-1]; ops[last].str("op") == "unsec" {
			emit(last, ops[last])
		}
	}
	// by position in the log
	for i := 1; i < len(out); i++ {
		for j := i; j > 0 && out[j].pos < out[j-1].pos; j-- {
			out[j], out[j-1] = out[j-1], out[j]
		}
	}
	res := make([]markupOp, len(out))
	for i, s := range out {
		res[i] = s.op
	}
	return res
}
