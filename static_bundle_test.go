package main

import (
	"encoding/json"
	"testing"
)

func TestSanitizeStaticPatch(t *testing.T) {
	cases := []struct {
		in   string
		want string // JSON of the result, "null" = reset
	}{
		{`null`, `null`},
		{`{}`, `null`},
		{`{"dx":0.1,"dy":-0.2,"evil":"x"}`, `{"dx":0.1,"dy":-0.2}`},
		{`{"dx":5}`, `null`},                   // out of range → dropped
		{`{"box":[0.1,0.2,0.05,0.3]}`, `null`}, // inverted box
		{`{"box":[0.1,0.2,0.5,0.3],"fs":1.2}`, `{"box":[0.1,0.2,0.5,0.3],"fs":1.2}`},
		{`{"hide":true,"align":"justify","text":"hi"}`, `{"hide":true,"text":"hi"}`},
	}
	for _, c := range cases {
		got, err := sanitizeStaticPatch(json.RawMessage(c.in))
		if err != nil {
			t.Fatalf("%s: %v", c.in, err)
		}
		b, _ := json.Marshal(got)
		if string(b) != c.want {
			t.Errorf("%s → %s, want %s", c.in, b, c.want)
		}
	}
	if _, err := sanitizeStaticPatch(json.RawMessage(`[1]`)); err == nil {
		t.Error("array patch must be rejected")
	}
}

func TestCommentAnchorValid(t *testing.T) {
	ok := &commentAnchor{Page: 3, B: [4]float64{0.1, 0.1, 0.4, 0.2}}
	if !ok.valid() {
		t.Error("valid anchor rejected")
	}
	for _, a := range []*commentAnchor{
		nil,
		{Page: -1, B: [4]float64{0.1, 0.1, 0.4, 0.2}},
		{Page: 0, B: [4]float64{0.5, 0.1, 0.4, 0.2}},
		{Page: 0, B: [4]float64{0.1, 0.1, 1.4, 0.2}},
	} {
		if a.valid() {
			t.Errorf("invalid anchor accepted: %+v", a)
		}
	}
}

func TestStaticPathRegex(t *testing.T) {
	for _, p := range []string{"p001-t0-1280.ab12cd34.webp", "tr/ko/p001.ab12cd34.json"} {
		if !staticPathRe.MatchString(p) {
			t.Errorf("%q should match", p)
		}
	}
	// ".." segments pass the charset regex; handlers reject them separately (strings.Contains).
	for _, p := range []string{"/abs.webp", "a//b.webp", "a b.webp"} {
		if staticPathRe.MatchString(p) {
			t.Errorf("%q should not match", p)
		}
	}
}
