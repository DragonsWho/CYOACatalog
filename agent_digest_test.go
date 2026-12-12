package main

import (
	"strings"
	"testing"
	"time"
)

// The digest builds from whatever collections exist and never leaks guest keys or user ids.
func TestAgentDigest(t *testing.T) {
	env := newMkEnv(t)
	env.send(guest(1), mkOp("cost", "0:sword", "c", [][]any{{-3, "CP"}}, "why", "card says 3"))
	out, err := buildAgentDigest(env.app, time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"Markup edits waiting: 1 in 1 games", "card says 3", "Review queue"} {
		if !strings.Contains(out, want) {
			t.Fatalf("digest lacks %q:\n%s", want, out)
		}
	}
	if strings.Contains(out, guest(1).Guest) {
		t.Fatalf("digest shows a guest key:\n%s", out)
	}
}
