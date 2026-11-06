package main

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

func nbEv(id string, at int) json.RawMessage {
	return json.RawMessage(fmt.Sprintf(`{"id":%q,"run":"r1","at":%d,"v":2,"k":"pick","label":"L","costs":[]}`, id, at))
}

func nbRun(id, name string, up int) json.RawMessage {
	return json.RawMessage(fmt.Sprintf(`{"id":%q,"game":"g","name":%q,"created":1,"up":%d}`, id, name, up))
}

func nbIDs(raws []json.RawMessage) string {
	ids := []string{}
	for _, r := range raws {
		var h struct {
			ID string `json:"id"`
		}
		_ = json.Unmarshal(r, &h)
		ids = append(ids, h.ID)
	}
	return strings.Join(ids, ",")
}

func TestNbMergeUnionKeepsBothDevices(t *testing.T) {
	doc := nbDoc{}
	// laptop: two entries
	out, rev, changed := nbMerge(&doc, 0, nbGameIn{Since: 0, Events: []json.RawMessage{nbEv("a", 1), nbEv("b", 2)}})
	if !changed || rev != 1 || len(out.Events) != 0 {
		t.Fatalf("first push: changed=%v rev=%d echo=%s", changed, rev, nbIDs(out.Events))
	}
	// phone, never synced: one entry of its own – gets the laptop's two back, not its own
	out, rev, changed = nbMerge(&doc, rev, nbGameIn{Since: 0, Events: []json.RawMessage{nbEv("c", 3)}})
	if !changed || rev != 2 || nbIDs(out.Events) != "a,b" {
		t.Fatalf("phone push: changed=%v rev=%d got=%s", changed, rev, nbIDs(out.Events))
	}
	// laptop pulls since 1: only the phone's entry
	out, rev2, changed := nbMerge(&doc, rev, nbGameIn{Since: 1})
	if changed || rev2 != 2 || nbIDs(out.Events) != "c" {
		t.Fatalf("laptop pull: changed=%v rev=%d got=%s", changed, rev2, nbIDs(out.Events))
	}
	if len(doc.Events) != 3 {
		t.Fatalf("stored %d events, want 3", len(doc.Events))
	}
}

func TestNbMergeResendIsNoop(t *testing.T) {
	doc := nbDoc{}
	_, rev, _ := nbMerge(&doc, 0, nbGameIn{Events: []json.RawMessage{nbEv("a", 1)}})
	// a lost reply: the device sends the same event again
	out, rev2, changed := nbMerge(&doc, rev, nbGameIn{Since: 0, Events: []json.RawMessage{nbEv("a", 1)}})
	if changed || rev2 != rev || len(out.Events) != 0 || len(doc.Events) != 1 {
		t.Fatalf("resend: changed=%v rev=%d echo=%s stored=%d", changed, rev2, nbIDs(out.Events), len(doc.Events))
	}
}

func TestNbMergeRunLaterWins(t *testing.T) {
	doc := nbDoc{}
	_, rev, _ := nbMerge(&doc, 0, nbGameIn{Runs: []json.RawMessage{nbRun("r1", "Build 1", 10)}})
	// renamed on the phone later
	out, rev, changed := nbMerge(&doc, rev, nbGameIn{Since: rev, Runs: []json.RawMessage{nbRun("r1", "Necromancer", 20)}})
	if !changed || len(out.Runs) != 0 {
		t.Fatalf("rename: changed=%v echo=%d", changed, len(out.Runs))
	}
	// an older device still says "Build 1": the stored newer name comes back to it
	out, _, changed = nbMerge(&doc, rev, nbGameIn{Since: rev, Runs: []json.RawMessage{nbRun("r1", "Build 1", 10)}})
	if changed || len(out.Runs) != 1 || !strings.Contains(string(out.Runs[0]), "Necromancer") {
		t.Fatalf("stale rename: changed=%v runs=%s", changed, out.Runs)
	}
}

func TestNbMergeResetWhenServerKnowsLess(t *testing.T) {
	doc := nbDoc{}
	_, rev, _ := nbMerge(&doc, 0, nbGameIn{Events: []json.RawMessage{nbEv("a", 1)}})
	out, _, _ := nbMerge(&doc, rev, nbGameIn{Since: rev + 5})
	if !out.Reset || nbIDs(out.Events) != "a" {
		t.Fatalf("reset=%v got=%s", out.Reset, nbIDs(out.Events))
	}
}

func TestNbMergeDropsMalformed(t *testing.T) {
	doc := nbDoc{}
	bad := []json.RawMessage{
		json.RawMessage(`[1,2]`),
		json.RawMessage(`{"run":"r1","at":1,"k":"pick"}`),                 // no id
		json.RawMessage(`{"id":"x y","run":"r1","at":1,"k":"pick"}`),     // bad id
		json.RawMessage(`{"id":"a","run":"r1","k":"pick"}`),              // no time
		json.RawMessage(`{"id":"a","run":"r1","at":1,"k":"<script>"}`),   // bad kind
		json.RawMessage(`{"id":"b","run":"r1","at":1,"k":"note","text":"` + strings.Repeat("x", nbMaxEvent) + `"}`),
	}
	out, _, changed := nbMerge(&doc, 0, nbGameIn{Events: bad})
	if changed || out.Dropped != len(bad) || len(doc.Events) != 0 {
		t.Fatalf("changed=%v dropped=%d stored=%d", changed, out.Dropped, len(doc.Events))
	}
}

func TestNbMergeKeepsUnknownFields(t *testing.T) {
	doc := nbDoc{}
	ev := json.RawMessage(`{"id":"a","run":"r1","at":1,"v":3,"k":"rule","x":{"kind":"discount","on":"Perks"}}`)
	nbMerge(&doc, 0, nbGameIn{Events: []json.RawMessage{ev}})
	out, _, _ := nbMerge(&doc, 1, nbGameIn{Since: 0})
	if len(out.Events) != 1 || string(out.Events[0]) != string(ev) {
		t.Fatalf("event changed on the way: %s", out.Events)
	}
}

func TestNbMergeEventCap(t *testing.T) {
	doc := nbDoc{Events: make([]nbItem, nbMaxEvents)}
	for i := range doc.Events {
		doc.Events[i] = nbItem{R: 1, ID: fmt.Sprintf("e%d", i), D: nbEv(fmt.Sprintf("e%d", i), i)}
	}
	out, rev, changed := nbMerge(&doc, 1, nbGameIn{Since: 1, Events: []json.RawMessage{nbEv("new", 1)}})
	if out.Err != "too_big" || changed || rev != 1 {
		t.Fatalf("err=%q changed=%v rev=%d", out.Err, changed, rev)
	}
}
