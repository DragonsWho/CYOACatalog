package main

import "testing"

func TestTrImageTargets(t *testing.T) {
	p := &trProject{src: &trSource{Units: []trUnit{{U: "r.row-p7oc/o.choice-a691#title"}, {U: "r.d5mx/o.Hsmol/a0#text"}}}}
	for target, want := range map[string]bool{
		"r.row-p7oc/o.choice-a691":       true,
		"r.d5mx/o.Hsmol/a0":              true,
		"r.d5mx/o.Hsmol":                 true, // the option of a known addon
		"r.row-p7oc":                     true,
		"r.row-p7oc/o.choice-a69":        false, // prefix of another id, not a container
		"r.nope/o.x":                     false,
		"r.row-p7oc/o.choice-a691#title": false,
		"p.points":                       false,
		"r.a/o.b/a0/q1":                  false,
	} {
		got := trImgTargetRe.MatchString(target) && trTargetKnown(p, target)
		if got != want {
			t.Errorf("%s: got %v want %v", target, got, want)
		}
	}
}
