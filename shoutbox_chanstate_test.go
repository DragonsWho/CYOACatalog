package main

import (
	"testing"
	"time"
)

// The ping's "last message" must never land past a read mark taken from the same message's
// `created` (browser floors it to seconds). Regression: stamping time.Now() after Save+notify put
// it in the next second and re-lit just-read rooms a minute later.
func TestNoteMessageUsesCreated(t *testing.T) {
	s := &shoutChanState{lastMsg: map[string]time.Time{}, recent: map[string][]shoutStamp{}, mentions: map[string]map[string]time.Time{}}
	created := time.Unix(1790401568, 900_000_000)
	s.noteMessage("ch", created, "other")
	last, _ := s.snapshot("", map[string]bool{"ch": true})
	read := created.Unix()
	if last["ch"] > read {
		t.Fatalf("last=%d > read mark %d: dot re-lights after reading", last["ch"], read)
	}
	if n := s.newSince([]string{"ch"}, map[string]int64{"ch": read}, "me"); n["ch"] != 0 {
		t.Fatalf("newSince=%d after reading the last message", n["ch"])
	}
	// An older record noted late (concurrent save) must not roll the time back.
	s.noteMessage("ch", created.Add(-time.Minute), "other")
	if last, _ = s.snapshot("", map[string]bool{"ch": true}); last["ch"] != read {
		t.Fatalf("last moved backwards: %d", last["ch"])
	}
}

// Own lines never light your own badge: neither the last-message time nor the count.
func TestOwnMessagesNotNew(t *testing.T) {
	s := &shoutChanState{lastMsg: map[string]time.Time{}, recent: map[string][]shoutStamp{}, mentions: map[string]map[string]time.Time{}}
	base := time.Unix(1790400000, 0)
	s.noteMessage("ch", base, "them")
	s.noteMessage("ch", base.Add(10*time.Second), "me")
	last, _ := s.snapshot("me", map[string]bool{"ch": true})
	if last["ch"] != base.Unix() {
		t.Fatalf("last for me = %d, want the other person's %d", last["ch"], base.Unix())
	}
	if n := s.newSince([]string{"ch"}, map[string]int64{"ch": base.Unix() - 1}, "me"); n["ch"] != 1 {
		t.Fatalf("new = %d, want 1 (own line excluded)", n["ch"])
	}
	s.noteMessage("solo", base, "me")
	if last, _ = s.snapshot("me", map[string]bool{"solo": true}); last["solo"] != 0 {
		t.Fatalf("a room where only I spoke must not look new: %d", last["solo"])
	}
}
