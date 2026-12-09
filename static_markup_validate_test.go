package main

import (
	"fmt"
	"strings"
	"testing"
)

func mkTestGame() *markupGame {
	return &markupGame{
		Pages:  [][2]float64{{1000, 2000}},
		Cards:  map[string]bool{"0:a": true, "0:b": true},
		Groups: map[string]bool{"0:§s1": true, "g0": true},
		Rules:  map[string][]string{"0:b": ids("r", 30)},
		GsOf:   map[string][]string{"0:b": ids("g", 8)},
		Frozen: map[string]string{"0:a:name": "edit war"},
	}
}

func ids(p string, n int) []string {
	out := make([]string, n)
	for i := range out {
		out[i] = fmt.Sprintf("%s%d", p, i)
	}
	return out
}

func TestCheckMarkupBatch(t *testing.T) {
	base := `"id":"x","at":1,"page":0,"why":"fix","share":true,`
	cases := []struct {
		name, ops, err string
	}{
		{"box ok", `{` + base + `"card":"0:a","op":"box","b":[0,0,100,100]}`, ""},
		{"look ok", `{` + base + `"card":"","op":"look","col":"#64b5f6"}`, ""},
		{"look on a card", `{` + base + `"card":"0:a","op":"look","col":"#64b5f6"}`, "no card"},
		{"shape ok", `{` + base + `"card":"0:a","op":"shape","sh":[[0,0],[100,0],[50,100]]}`, ""},
		{"shape cleared", `{` + base + `"card":"0:a","op":"shape","sh":[]}`, ""},
		{"shape two points", `{` + base + `"card":"0:a","op":"shape","sh":[[0,0],[100,0]]}`, "3–64"},
		{"shape outside", `{` + base + `"card":"0:a","op":"shape","sh":[[0,0],[120,0],[50,100]]}`, "0–100"},
		{"style ok", `{` + base + `"card":"","op":"style","st":"pick","s":{"bc":"game","bw":2,"bs":"solid","fill":"#ffffff","fo":0.2,"glow":"#000000","gw":0,"ic":"#000000","inset":0,"r":6,"pat":"none","pc":"#000000","po":0.5,"fx":"none"}}`, ""},
		{"style css smuggled", `{` + base + `"card":"","op":"style","st":"off","s":{"bc":"game","bw":2,"bs":"solid","fill":"red;background:url(x)","fo":0.2,"glow":"#000000","gw":0,"ic":"#000000","inset":0,"r":6,"pat":"none","pc":"#000000","po":0.5,"fx":"none"}}`, "#rrggbb"},
		{"style extra field", `{` + base + `"card":"","op":"style","st":"off","s":{"bc":"game","bw":2,"bs":"solid","fill":"#ffffff","fo":0.2,"glow":"#000000","gw":0,"ic":"#000000","inset":0,"r":6,"pat":"none","pc":"#000000","po":0.5,"fx":"none","css":"x"}}`, "every field"},
		{"style bad state", `{` + base + `"card":"","op":"style","st":"hover","s":{"bc":"game","bw":2,"bs":"solid","fill":"#ffffff","fo":0.2,"glow":"#000000","gw":0,"ic":"#000000","inset":0,"r":6,"pat":"none","pc":"#000000","po":0.5,"fx":"none"}}`, "pick or off"},
		{"style on a card", `{` + base + `"card":"0:a","op":"style","st":"pick","s":{"bc":"game","bw":2,"bs":"solid","fill":"#ffffff","fo":0.2,"glow":"#000000","gw":0,"ic":"#000000","inset":0,"r":6,"pat":"none","pc":"#000000","po":0.5,"fx":"none"}}`, "no card"},
		{"look bad colour", `{` + base + `"card":"","op":"look","col":"red;x"}`, "#rrggbb"},
		{"box outside", `{` + base + `"card":"0:a","op":"box","b":[0,0,1100,100]}`, "inside the page"},
		{"box tiny", `{` + base + `"card":"0:a","op":"box","b":[0,0,5,100]}`, "at least"},
		{"box inverted", `{` + base + `"card":"0:a","op":"box","b":[100,0,0,100]}`, "inside the page"},
		{"unknown op", `{` + base + `"card":"0:a","op":"eval"}`, "unknown operation"},
		{"extra field", `{` + base + `"card":"0:a","op":"del","js":"alert(1)"}`, "unexpected field"},
		{"no card", `{` + base + `"card":"0:zz","op":"del"}`, "“zz” is not on the site"},
		{"no reason: a default, not a refusal", `{"id":"x","at":1,"page":0,"why":"","card":"0:a","op":"del"}`, ""},
		{"long reason is cut, not refused", `{"id":"x","at":1,"page":0,"why":"` + strings.Repeat("y", 500) + `","card":"0:a","op":"del"}`, ""},
		{"frozen", `{` + base + `"card":"0:a","op":"name","n":"X"}`, "frozen"},
		{"name long", `{` + base + `"card":"0:b","op":"name","n":"` + strings.Repeat("x", 301) + `"}`, "name"},
		{"too many prices", `{` + base + `"card":"0:a","op":"cost","c":[[1,null],[1,null],[1,null],[1,null],[1,null],[1,null],[1,null],[1,null],[1,null],[1,null],[1,null],[1,null],[1,null],[1,null],[1,null],[1,null],[1,null]]}`, "price"},
		{"huge delta", `{` + base + `"card":"0:a","op":"cost","c":[[2e13,null]]}`, "price"},
		{"takes", `{` + base + `"card":"0:a","op":"takes","takes":100}`, "takes"},
		{"rule kind", `{` + base + `"card":"0:a","op":"rule","rule":{"id":"r","k":"formula","t":"x"}}`, "unknown kind"},
		{"rule extra", `{` + base + `"card":"0:a","op":"rule","rule":{"id":"r","k":"note","t":"x","code":"1+1"}}`, "unexpected field"},
		{"rule mode", `{` + base + `"card":"0:a","op":"rule","rule":{"id":"r","k":"cost_mod","t":"x","mode":"pow"}}`, "mode"},
		{"rule at most", `{` + base + `"card":"0:a","op":"rule","rule":{"id":"r","k":"requires","t":"x","n":2.5,"unit":"Attractiveness","most":true}}`, ""},
		{"rule most not bool", `{` + base + `"card":"0:a","op":"rule","rule":{"id":"r","k":"requires","t":"x","n":2,"most":"yes"}}`, "most"},
		{"rule with nulls", `{` + base + `"card":"0:a","op":"rule","rule":{"id":"r","k":"requires","t":"x","cards":null,"need":null,"g":null,"n":null,"mode":null,"most":null,"unit":null}}`, ""},
		{"rule cards", `{` + base + `"card":"0:a","op":"rule","rule":{"id":"r","k":"requires","t":"x","cards":["0:q"]}}`, "names a card: “q” is not on the site"},
		{"rules cap", `{` + base + `"card":"0:b","op":"rule","rule":{"id":"r","k":"note","t":"x"}}`, "up to 30 rules"},
		{"rule edited in place at the cap", `{` + base + `"card":"0:b","op":"rule","rule":{"id":"r3","k":"note","t":"x"}}`, ""},
		{"rule swapped at the cap", `{` + base + `"card":"0:b","op":"unrule","rid":"r3"},{` + base + `"card":"0:b","op":"rule","rule":{"id":"new","k":"note","t":"x"}}`, ""},
		{"real price of a real game", `{` + base + `"card":"0:a","op":"cost","c":[[-15000000000,"$ annual income"],[-1,"point of prosperity or power"]]}`, ""},
		{"tiny place a rule points at", `{` + base + `"card":"0:a","op":"rule","rule":{"id":"r","k":"note","t":"x","ref":{"page":0,"b":[10,10,47,17]}}}`, ""},
		{"unnamed group", `{` + base + `"card":"","op":"sec","g":"g:n","n":"","max":0,"min":0,"free":0,"pool":null,"by":"takes","t":""}`, ""},
		{"groups cap", `{` + base + `"card":"0:b","op":"group","g":"0:§s1","on":true}`, "up to 8 groups"},
		{"move to a group at the cap", `{` + base + `"card":"0:b","op":"group","g":"0:§s1","on":true},{` + base + `"card":"0:b","op":"group","g":"g0","on":false}`, ""},
		{"no group", `{` + base + `"card":"0:a","op":"group","g":"g:x","on":true}`, "that group is not on the site"},
		{"sec min>max", `{` + base + `"card":"","op":"sec","g":"g:n","n":"G","max":1,"min":2,"free":0,"pool":null,"by":"takes","t":""}`, "min ≤ max"},
		{"sec by", `{` + base + `"card":"","op":"sec","g":"g:n","n":"G","max":0,"min":0,"free":0,"pool":null,"by":"x","t":""}`, "by is"},
		{"sec then group in one batch", `{` + base + `"card":"","op":"sec","g":"g:n","n":"G","max":0,"min":0,"free":0,"pool":null,"by":"takes","t":""},{` + base + `"card":"0:a","op":"group","g":"g:n","on":true}`, ""},
		{"add then rule on it", `{` + base + `"card":"0:new","op":"add","b":[0,0,50,50],"n":"N","c":[]},{` + base + `"card":"0:new","op":"takes","takes":2}`, ""},
		{"add unnamed", `{` + base + `"card":"0:new","op":"add","b":[0,0,50,50],"n":"","c":[]}`, ""},
		{"add unnamed then name, price, group", `{` + base + `"card":"0:new","op":"add","b":[0,0,50,50],"n":"","c":[]},{` + base + `"card":"0:new","op":"name","n":"Ruby"},{` + base + `"card":"0:new","op":"group","g":"0:§s1","on":true}`, ""},
		{"name cleared", `{` + base + `"card":"0:b","op":"name","n":"  "}`, ""},
		{"leave a group the site does not have", `{` + base + `"card":"0:a","op":"group","g":"g:gone","on":false}`, ""},
		{"batch error names the part", `{` + base + `"card":"0:b","op":"takes","takes":2},{` + base + `"card":"0:a","op":"group","g":"g:x","on":true}`, "Group change of “a”: that group is not on the site"},
		{"add existing id", `{` + base + `"card":"0:a","op":"add","b":[0,0,50,50],"n":"N","c":[]}`, "new id"},
		{"ask long", `{` + base + `"card":"0:a","op":"ask","text":"` + strings.Repeat("x", 1001) + `"}`, "text"},
		{"ups ok", `{` + base + `"card":"0:b","op":"ups","ups":[{"n":"Long range","c":[[-5,"points"]]},{"n":"","c":[[-7,null]]}]}`, ""},
		{"ups none", `{` + base + `"card":"0:b","op":"ups","ups":[]}`, ""},
		{"ups free level", `{` + base + `"card":"0:b","op":"ups","ups":[{"n":"Free bonus","c":[]}]}`, ""},
		{"ups too many", `{` + base + `"card":"0:b","op":"ups","ups":[{"n":"u","c":[[-1,null]]},{"n":"u","c":[[-1,null]]},{"n":"u","c":[[-1,null]]},{"n":"u","c":[[-1,null]]},{"n":"u","c":[[-1,null]]},{"n":"u","c":[[-1,null]]},{"n":"u","c":[[-1,null]]},{"n":"u","c":[[-1,null]]},{"n":"u","c":[[-1,null]]},{"n":"u","c":[[-1,null]]}]}`, "up to 9 upgrades"},
		{"ups not a list", `{` + base + `"card":"0:b","op":"ups","ups":{"n":"x","c":[]}}`, "up to 9 upgrades"},
		{"ups extra field", `{` + base + `"card":"0:b","op":"ups","ups":[{"n":"x","c":[],"js":"alert(1)"}]}`, "unexpected field"},
		{"ups no price", `{` + base + `"card":"0:b","op":"ups","ups":[{"n":"x"}]}`, "price is missing"},
		{"ups bad price", `{` + base + `"card":"0:b","op":"ups","ups":[{"n":"x","c":[[2e13,null]]}]}`, "upgrade's price"},
		{"ups long name", `{` + base + `"card":"0:b","op":"ups","ups":[{"n":"` + strings.Repeat("x", 301) + `","c":[]}]}`, "upgrade's name"},
		{"ups no card", `{` + base + `"card":"0:zz","op":"ups","ups":[]}`, "is not on the site"},
		{"ups missing field", `{` + base + `"card":"0:b","op":"ups"}`, "missing field"},
		{"group rule requires", `{` + base + `"card":"","op":"grule","g":"0:§s1","rule":{"id":"r","k":"requires","t":"Mage only","cards":["0:a"]}}`, ""},
		{"group rule excludes a group", `{` + base + `"card":"","op":"grule","g":"0:§s1","rule":{"id":"r","k":"excludes","t":"","g":"g0"}}`, ""},
		{"group rule kind", `{` + base + `"card":"","op":"grule","g":"0:§s1","rule":{"id":"r","k":"force","t":"","cards":["0:a"]}}`, "can't hold a rule of this kind"},
		{"group rule on itself", `{` + base + `"card":"","op":"grule","g":"0:§s1","rule":{"id":"r","k":"requires","t":"","g":"0:§s1","n":1}}`, "the group itself"},
		{"group rule no group", `{` + base + `"card":"","op":"grule","g":"g:x","rule":{"id":"r","k":"note","t":"x"}}`, "that group is not on the site"},
		{"group rule with a card", `{` + base + `"card":"0:a","op":"grule","g":"0:§s1","rule":{"id":"r","k":"note","t":"x"}}`, "no card expected"},
		{"group rule names a missing card", `{` + base + `"card":"","op":"grule","g":"0:§s1","rule":{"id":"r","k":"requires","t":"","cards":["0:q"]}}`, "names a card"},
		{"group rule removed", `{` + base + `"card":"","op":"gunrule","g":"0:§s1","rid":"r"}`, ""},
		{"group rule error names the group", `{` + base + `"card":"","op":"grule","g":"0:§s1","rule":{"id":"r","k":"scale","t":"","n":1}}`, "Group rule: a group can't hold"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			ops, err := parseMarkupOps([]byte("[" + c.ops + "]"))
			if err != nil {
				t.Fatal(err)
			}
			err = mkTestGame().checkMarkupBatch(ops)
			if c.err == "" && err != nil {
				t.Fatalf("want ok, got %v", err)
			}
			if c.err != "" && (err == nil || !strings.Contains(err.Error(), c.err)) {
				t.Fatalf("want %q, got %v", c.err, err)
			}
		})
	}
}

func TestMarkupCleanStripsHTML(t *testing.T) {
	ops, _ := parseMarkupOps([]byte(`[{"id":"x","at":1,"page":0,"why":"<b>fix</b>\u0007","card":"0:a","op":"ask","text":"<script>alert(1)</script>hi"}]`))
	if err := mkTestGame().checkMarkupBatch(ops); err != nil {
		t.Fatal(err)
	}
	if ops[0].str("why") != "fix" || ops[0].str("text") != "alert(1)hi" {
		t.Fatalf("not cleaned: %q %q", ops[0].str("why"), ops[0].str("text"))
	}
}
