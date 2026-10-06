package main

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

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

func TestTrPublishTargets(t *testing.T) {
	col := core.NewBaseCollection("worker_jobs")
	col.Fields.Add(&core.TextField{Name: "result"})
	job := core.NewRecord(col)
	got, err := trPublishTargets(job)
	if err != nil || len(got) != 1 || got["project.json"] != "json" {
		t.Fatalf("default: %v %v", got, err)
	}
	job.Set("result", `{"targets":[{"path":"data/project.json","format":"json"},{"path":"data/project-data-hf122.js","format":"js"}]}`)
	got, err = trPublishTargets(job)
	if err != nil || got["data/project-data-hf122.js"] != "js" || len(got) != 2 {
		t.Fatalf("lands of magi: %v %v", got, err)
	}
	for _, bad := range []string{"../x.json", "/etc/x.json", "data/../x.js", "x.html"} {
		job.Set("result", `{"targets":[{"path":"`+bad+`","format":"json"}]}`)
		if _, err := trPublishTargets(job); err == nil {
			t.Errorf("%s accepted", bad)
		}
	}
}
