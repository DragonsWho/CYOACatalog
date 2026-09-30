package main

import "testing"

func TestTrReplace(t *testing.T) {
	cases := []struct {
		from, to, in, want string
		ci, whole          bool
	}{
		{"Orc", "Okr", "Orc, Orcs and orc", "Okr, Orcs and orc", false, true},
		{"orc", "okr", "Orcs and orc, ORC!", "Orcs and okr, OKR!", true, true},
		{"orc", "okr", "Orcs and orc", "Okrs and okr", true, false},
		{"Orc", "Orcs", "Orc Orc", "Orcs Orcs", false, true}, // replacement contains the pattern
		{"오크", "Okr", "오크족 오크", "오크족 Okr", false, true},      // word guard works for Hangul
		{"red", "blue", `<p style="color:red">red</p>`, `<p style="color:red">blue</p>`, false, true},
	}
	for _, c := range cases {
		re, err := trReplaceRe(c.from, c.ci, c.whole)
		if err != nil {
			t.Fatal(err)
		}
		if got := trReplaceOutsideTags(re, c.in, c.to); got != c.want {
			t.Errorf("%q→%q in %q: got %q, want %q", c.from, c.to, c.in, got, c.want)
		}
	}
	re, _ := trReplaceRe("red", false, true)
	if n := trCountOutsideTags(re, `<p class="red">red red</p>`); n != 2 {
		t.Errorf("count outside tags = %d, want 2", n)
	}
}

func TestTrMatchCase(t *testing.T) {
	for _, c := range [][3]string{{"Orcs", "okrs", "Okrs"}, {"ORCS", "okrs", "OKRS"}, {"orcs", "Okrs", "Okrs"}, {"O", "ok", "Ok"}} {
		if got := trMatchCase(c[0], c[1]); got != c[2] {
			t.Errorf("trMatchCase(%q,%q)=%q want %q", c[0], c[1], got, c[2])
		}
	}
}

func TestTrLeftover(t *testing.T) {
	ko, en := trScriptRe("ko"), trScriptRe("en")
	if en != nil {
		t.Fatal("no script regexp expected for en")
	}
	if !trLeftover(ko, en, "비용:", "비용: gold") || trLeftover(ko, en, "비용:", "Cost:") {
		t.Error("ko→en leftover detection")
	}
	// en→ko: Latin source with no Hangul in the translation = untranslated
	if !trLeftover(nil, ko, "Cost:", "Cost:") || trLeftover(nil, ko, "Cost:", "비용:") || trLeftover(nil, ko, "12", "12") {
		t.Error("en→ko leftover detection")
	}
	// tags don't count
	if trLeftover(ko, nil, "x", `<span class="한">ok</span>`) {
		t.Error("hangul inside a tag counted")
	}
}

func TestTrParseSource(t *testing.T) {
	if _, err := trParseSource([]byte(`{"units":[{"u":"a","src":"x"},{"u":"a","src":"y"}]}`)); err == nil {
		t.Error("duplicate unit accepted")
	}
	if _, err := trParseSource([]byte(`{"units":[]}`)); err == nil {
		t.Error("empty source accepted")
	}
	s, err := trParseSource([]byte(`{"units":[{"u":"r.1#title","src":"x","keys":[["r.1#title","",""]]},{"u":"0.3","src":"y","keys":["0.3"]}]}`))
	if err != nil || s.Index["0.3"] != 1 {
		t.Fatalf("parse: %v %+v", err, s)
	}
	b, err := trParseBase([]byte(`{"a":"x","b":null}`))
	if err != nil || len(b) != 1 || b["a"] != "x" {
		t.Fatalf("base: %v %v", err, b)
	}
}

func TestTrRoles(t *testing.T) {
	p := &trProject{status: "active"}
	if !trCanWrite(trRoleMember, p) || trCanWrite("", p) {
		t.Error("active project write rules")
	}
	p.status = "frozen"
	if trCanWrite(trRoleMember, p) || !trCanWrite(trRoleTrusted, p) {
		t.Error("frozen project: only trusted+ write")
	}
	p.status = "draft"
	if trCanSee(trRoleMember, p) || !trCanSee(trRoleCoordinator, p) {
		t.Error("drafts are hidden from members")
	}
}
