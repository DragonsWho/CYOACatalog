package main

import (
	"strings"
	"testing"
)

func mkTestGame() *markupGame {
	return &markupGame{
		Pages:  [][2]float64{{1000, 2000}},
		Cards:  map[string]bool{"0:a": true, "0:b": true},
		Groups: map[string]bool{"0:§s1": true},
		Rules:  map[string]int{"0:b": 12},
		GsOf:   map[string]int{"0:b": 4},
		Frozen: map[string]string{"0:a:name": "edit war"},
	}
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
		{"shape two points", `{` + base + `"card":"0:a","op":"shape","sh":[[0,0],[100,0]]}`, "3–32"},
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
		{"no card", `{` + base + `"card":"0:zz","op":"del"}`, "no such card"},
		{"no reason", `{"id":"x","at":1,"page":0,"why":"","card":"0:a","op":"del"}`, "reason"},
		{"frozen", `{` + base + `"card":"0:a","op":"name","n":"X"}`, "frozen"},
		{"name long", `{` + base + `"card":"0:b","op":"name","n":"` + strings.Repeat("x", 121) + `"}`, "name"},
		{"too many prices", `{` + base + `"card":"0:a","op":"cost","c":[[1,null],[1,null],[1,null],[1,null],[1,null],[1,null],[1,null]]}`, "price"},
		{"huge delta", `{` + base + `"card":"0:a","op":"cost","c":[[2e6,null]]}`, "price"},
		{"takes", `{` + base + `"card":"0:a","op":"takes","takes":100}`, "takes"},
		{"rule kind", `{` + base + `"card":"0:a","op":"rule","rule":{"id":"r","k":"formula","t":"x"}}`, "unknown kind"},
		{"rule extra", `{` + base + `"card":"0:a","op":"rule","rule":{"id":"r","k":"note","t":"x","code":"1+1"}}`, "unexpected field"},
		{"rule mode", `{` + base + `"card":"0:a","op":"rule","rule":{"id":"r","k":"cost_mod","t":"x","mode":"pow"}}`, "mode"},
		{"rule at most", `{` + base + `"card":"0:a","op":"rule","rule":{"id":"r","k":"requires","t":"x","n":2.5,"unit":"Attractiveness","most":true}}`, ""},
		{"rule most not bool", `{` + base + `"card":"0:a","op":"rule","rule":{"id":"r","k":"requires","t":"x","n":2,"most":"yes"}}`, "most"},
		{"rule cards", `{` + base + `"card":"0:a","op":"rule","rule":{"id":"r","k":"requires","t":"x","cards":["0:q"]}}`, "no such card"},
		{"rules cap", `{` + base + `"card":"0:b","op":"rule","rule":{"id":"r","k":"note","t":"x"}}`, "rules per card"},
		{"groups cap", `{` + base + `"card":"0:b","op":"group","g":"0:§s1","on":true}`, "groups"},
		{"no group", `{` + base + `"card":"0:a","op":"group","g":"g:x","on":true}`, "no such group"},
		{"sec min>max", `{` + base + `"card":"","op":"sec","g":"g:n","n":"G","max":1,"min":2,"free":0,"pool":null,"by":"takes","t":""}`, "min ≤ max"},
		{"sec by", `{` + base + `"card":"","op":"sec","g":"g:n","n":"G","max":0,"min":0,"free":0,"pool":null,"by":"x","t":""}`, "by is"},
		{"sec then group in one batch", `{` + base + `"card":"","op":"sec","g":"g:n","n":"G","max":0,"min":0,"free":0,"pool":null,"by":"takes","t":""},{` + base + `"card":"0:a","op":"group","g":"g:n","on":true}`, ""},
		{"add then rule on it", `{` + base + `"card":"0:new","op":"add","b":[0,0,50,50],"n":"N","c":[]},{` + base + `"card":"0:new","op":"takes","takes":2}`, ""},
		{"add existing id", `{` + base + `"card":"0:a","op":"add","b":[0,0,50,50],"n":"N","c":[]}`, "new id"},
		{"ask long", `{` + base + `"card":"0:a","op":"ask","text":"` + strings.Repeat("x", 1001) + `"}`, "text"},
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
