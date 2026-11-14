package main

import (
	"strings"
	"testing"
	"time"
)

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
	p.status = "published"
	if !trCanWrite(trRoleMember, p) || trCanWrite(trRoleGuest, p) {
		t.Error("released project: members keep fixing, guests read")
	}
	p.status = "frozen"
	if trCanWrite(trRoleMember, p) || !trCanWrite(trRoleTrusted, p) {
		t.Error("frozen project: only trusted+ write")
	}
	p.status = "draft"
	if trCanSee(trRoleMember, p) || !trCanSee(trRoleCoordinator, p) {
		t.Error("drafts are hidden from members")
	}
	if !trCanSee(trRoleModerator, p) || !trCanModerate(trRoleModerator) || !trIsMod(trRoleModerator) || trIsMod(trRoleTrusted) {
		t.Error("a translation moderator is trusted+ and above trusted")
	}
}

func TestTrUnsafeText(t *testing.T) {
	cases := []struct {
		src, text string
		bad       bool
	}{
		{"안녕", "<b>Hello</b> <span style=\"color:red\">world</span>", false},
		{"안녕", "<img src=x onerror=alert(1)>", true},
		{"안녕", "Hi <img src=x onerror=alert(1)", true}, // unclosed: the shell may close it
		{"안녕", "<a href=\"javascript&#58;alert(1)\">x</a>", true},
		{"안녕", "<script>alert(1)</script>", true},
		{"안녕", "<svg/onload=alert(1)>", true},
		{"안녕", "Turn on = off, onward", false},
		{"<a onclick=\"go()\">가</a>", "<a onclick=\"go()\">Go</a>", false}, // the game's own markup stays
		{"<a onclick=\"go()\">가</a>", "<a onclick=\"go()\" onmouseover=\"x()\">Go</a>", true},
	}
	for _, c := range cases {
		if got := trUnsafeText(c.src, c.text); got != c.bad {
			t.Errorf("trUnsafeText(%q, %q) = %v, want %v", c.src, c.text, got, c.bad)
		}
	}
}

func TestTrSlugTranslit(t *testing.T) {
	for in, want := range map[string]string{
		"공주의 모험":             "gongjuui-moheom",
		"Принцесса и дракон": "printsessa-i-drakon",
		"Princess Quest!":    "princess-quest",
		"★":                  "game-",
	} {
		if got := trSlug(in, 40); got != want {
			t.Errorf("trSlug(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestTrNextRepublish(t *testing.T) {
	for in, want := range map[string]string{
		"2026-11-06T10:00:00Z": "2026-11-09T06:00:00Z", // Friday → Monday
		"2026-11-09T05:59:00Z": "2026-11-09T06:00:00Z", // Monday before the run
		"2026-11-09T06:00:00Z": "2026-11-16T06:00:00Z", // the run itself → next week
	} {
		at, _ := time.Parse(time.RFC3339, in)
		if got := trNextRepublish(at).Format(time.RFC3339); got != want {
			t.Errorf("trNextRepublish(%s) = %s, want %s", in, got, want)
		}
	}
}

func TestTrExportHash(t *testing.T) {
	ex := func(credits string) map[string]any {
		return map[string]any{
			"current":     map[string]string{"a": "x", "b": "y"},
			"glossary":    []map[string]string{{"kind": "term", "src": "s", "dst": "d"}, {"kind": "id", "src": "i", "dst": "j"}},
			"images":      map[string]trImageFix{},
			"credits_row": map[string]any{"html": credits, "after": ""},
		}
	}
	if trExportHash(ex("ann")) == trExportHash(ex("ann, bob")) {
		t.Error("a new credit name did not change the hash")
	}
	a, b := ex("x"), ex("x")
	b["glossary"] = []map[string]string{{"kind": "term", "src": "s", "dst": "other"}, {"kind": "id", "src": "i", "dst": "j"}}
	if trExportHash(a) != trExportHash(b) {
		t.Error("a term (applied to texts already) changed the hash on its own")
	}
	b["current"] = map[string]string{"a": "x", "b": "z"}
	if trExportHash(a) == trExportHash(b) {
		t.Error("a text change did not change the hash")
	}
	b = ex("x")
	b["credits_row"] = map[string]any{"html": "x", "after": "r9"}
	if trExportHash(a) == trExportHash(b) {
		t.Error("moving the credits did not change the hash")
	}
}

func TestTrCreditsRow(t *testing.T) {
	title, body := trCreditsRow("ko", "밈", "https://arca.live/b/cyoa/1", []string{"앨리스", "<b>bob</b>", " "}, "https://cyoa.cafe/translate/k")
	if !strings.Contains(title, "번역 크레딧") {
		t.Errorf("title: %s", title)
	}
	for _, want := range []string{`원작: <strong><a href="https://arca.live/b/cyoa/1" target="_blank" rel="noopener">밈</a></strong>`, "&lt;b&gt;bob", `href="https://cyoa.cafe/translate/k?from=game"`,
		"<strong>앨리스</strong>, <strong>&lt;b&gt;bob&lt;/b&gt;</strong>", "patreon.com", "─ ─"} {
		if !strings.Contains(body, want) {
			t.Errorf("body misses %q: %s", want, body)
		}
	}
	if strings.Contains(body, "<b>bob") {
		t.Error("a name was not escaped")
	}
	_, body = trCreditsRow("xx", "", "https://x.y/z", nil, "")
	if strings.Contains(body, "Original creator") || strings.Contains(body, "Proofread") || strings.Contains(body, "Polish it here") || !strings.Contains(body, "CYOA.cafe") {
		t.Errorf("no author, no names, no desk link, English fallback: %s", body)
	}
	if _, body = trCreditsRow("en", "", "", []string{"A", "B", "C"}, ""); !strings.Contains(body, "<strong>A</strong>, <strong>B</strong> and <strong>C</strong>") {
		t.Errorf("English list: %s", body)
	}
	many := make([]string, trCreditsMaxNames+5)
	for i := range many {
		many[i] = "n"
	}
	if _, body = trCreditsRow("en", "", "", many, ""); !strings.Contains(body, "and 5 others") {
		t.Error("the overflow count is missing")
	}
}
