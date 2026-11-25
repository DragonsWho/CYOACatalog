package main

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

// testdata/markup_fold.json: the shared fixture. "folded" is the golden fold; the client side
// (scripts/markup_fold_check.mjs) checks applyOps(auto, ops) == applyOps(auto, folded).
// Regenerate the golden with MARKUP_FOLD_UPDATE=1 go test -run TestFoldMarkupOps, then run the check.
func TestFoldMarkupOps(t *testing.T) {
	raw, err := os.ReadFile("testdata/markup_fold.json")
	if err != nil {
		t.Fatal(err)
	}
	var fx map[string]any
	if err := json.Unmarshal(raw, &fx); err != nil {
		t.Fatal(err)
	}
	var ops []markupOp
	for _, o := range fx["ops"].([]any) {
		ops = append(ops, markupOp(o.(map[string]any)))
	}
	got := foldMarkupOps(ops)
	if os.Getenv("MARKUP_FOLD_UPDATE") == "1" {
		fx["folded"] = got
		b, _ := json.MarshalIndent(fx, "", " ")
		if err := os.WriteFile("testdata/markup_fold.json", b, 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	want, _ := json.Marshal(fx["folded"])
	have, _ := json.Marshal(got)
	var a, b any
	_ = json.Unmarshal(want, &a)
	_ = json.Unmarshal(have, &b)
	if !reflect.DeepEqual(a, b) {
		t.Fatalf("fold changed:\nwant %s\nhave %s", want, have)
	}
	for _, o := range got {
		for k := range markupPatchDrop {
			if _, ok := o[k]; ok {
				t.Fatalf("%q leaked into the patch: %v", k, o)
			}
		}
		if o.str("op") == "ask" || o.str("op") == "mech" {
			t.Fatalf("words in the patch: %v", o)
		}
	}
}

// the game's frame colour: only the last one goes into the patch
func TestFoldMarkupLook(t *testing.T) {
	ops := []markupOp{
		{"op": "look", "card": "", "page": float64(0), "col": "#ffffff"},
		{"op": "name", "card": "0:a", "page": float64(0), "n": "A"},
		{"op": "look", "card": "", "page": float64(0), "col": "#64b5f6"},
	}
	got := foldMarkupOps(ops)
	looks := 0
	for _, o := range got {
		if o.str("op") == "look" {
			looks++
			if o.str("col") != "#64b5f6" {
				t.Fatalf("kept %v, want the last colour", o["col"])
			}
		}
	}
	if looks != 1 || len(got) != 2 {
		t.Fatalf("folded %v", got)
	}
}

// a card's shape and the game's two looks: the last value of each survives
func TestFoldMarkupShapeStyle(t *testing.T) {
	ops := []markupOp{
		{"op": "shape", "card": "0:a", "page": float64(0), "sh": []any{}},
		{"op": "style", "card": "", "page": float64(0), "st": "pick", "s": map[string]any{"bw": float64(1)}},
		{"op": "style", "card": "", "page": float64(0), "st": "off", "s": map[string]any{"bw": float64(2)}},
		{"op": "shape", "card": "0:a", "page": float64(0), "sh": []any{[]any{0.0, 0.0}, []any{100.0, 0.0}, []any{50.0, 100.0}}},
		{"op": "style", "card": "", "page": float64(0), "st": "pick", "s": map[string]any{"bw": float64(3)}},
	}
	got := foldMarkupOps(ops)
	n := map[string]int{}
	for _, o := range got {
		k := o.str("op") + o.str("st")
		n[k]++
		if k == "shape" && len(o["sh"].([]any)) != 3 || k == "stylepick" && o["s"].(map[string]any)["bw"] != float64(3) {
			t.Fatalf("kept an old value: %v", o)
		}
	}
	if len(got) != 3 || n["shape"] != 1 || n["stylepick"] != 1 || n["styleoff"] != 1 {
		t.Fatalf("folded %v", got)
	}
}
