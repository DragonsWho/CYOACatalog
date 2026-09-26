package main

import (
	"testing"
	"time"
)

// The ping's "last message" must never land past a read mark taken from the same message's
// `created` (browser floors it to seconds). Regression: stamping time.Now() after Save+notify put
// it in the next second and re-lit just-read rooms a minute later.
func TestNoteMessageUsesCreated(t *testing.T) {
	s := &shoutChanState{lastMsg: map[string]time.Time{}, recent: map[string][]int64{}, mentions: map[string]map[string]time.Time{}}
	created := time.Unix(1790401568, 900_000_000)
	s.noteMessage("ch", created)
	last, _ := s.snapshot("", map[string]bool{"ch": true})
	read := created.Unix()
	if last["ch"] > read {
		t.Fatalf("last=%d > read mark %d: dot re-lights after reading", last["ch"], read)
	}
	if n := s.newSince([]string{"ch"}, map[string]int64{"ch": read}); n["ch"] != 0 {
		t.Fatalf("newSince=%d after reading the last message", n["ch"])
	}
	// An older record noted late (concurrent save) must not roll the time back.
	s.noteMessage("ch", created.Add(-time.Minute))
	if last, _ = s.snapshot("", map[string]bool{"ch": true}); last["ch"] != read {
		t.Fatalf("last moved backwards: %d", last["ch"])
	}
}
