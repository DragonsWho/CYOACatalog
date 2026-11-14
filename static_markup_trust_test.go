package main

import (
	"testing"
	"time"
)

func TestMarkupLevelOf(t *testing.T) {
	now := time.Date(2026, 11, 13, 0, 0, 0, 0, time.UTC)
	day := 24 * time.Hour
	old := now.Add(-60 * day)
	good := func(n int, at time.Time) []markupAction {
		var a []markupAction
		for i := 0; i < n; i++ {
			a = append(a, markupAction{State: "accepted", Checked: true, At: at, Decided: at})
		}
		return a
	}
	bad := func(n int, at time.Time) []markupAction {
		var a []markupAction
		for i := 0; i < n; i++ {
			a = append(a, markupAction{State: "reverted", At: at, Decided: at})
		}
		return a
	}
	cases := []struct {
		name  string
		guest bool
		mod   bool
		join  time.Time
		flag  string
		acts  []markupAction
		want  markupLevel
	}{
		{"guest", true, false, old, "", good(50, old), mkGuest},
		{"mod", false, true, old, "", nil, mkMod},
		{"block beats mod", false, true, old, "block", nil, mkBlocked},
		{"newbie", false, false, old, "", good(5, old), mkNewbie},
		{"trusted", false, false, old, "", good(20, old), mkTrusted},
		{"too young", false, false, now.Add(-3 * day), "", good(20, now), mkNewbie},
		{"manual trust", false, false, now, "trusted", nil, mkTrusted},
		{"manual newbie", false, false, old, "newbie", good(30, old), mkNewbie},
		{"vandal rolled back", false, false, old, "", append(good(20, old), bad(6, now.Add(-day))...), mkProbe},
		{"20% is still fine", false, false, old, "", append(good(20, old), bad(5, now.Add(-day))...), mkTrusted},
		{"back after two clean weeks", false, false, old, "",
			append(append(good(20, old), bad(10, now.Add(-20*day))...), good(1, now.Add(-day))...), mkTrusted},
		{"two clean weeks without edits", false, false, old, "",
			append(good(20, old), bad(10, now.Add(-20*day))...), mkProbe},
		{"unchecked accepts do not dilute", false, false, old, "",
			append(append(good(2, old), bad(1, now.Add(-day))...), markupAction{State: "accepted", At: old}), mkNewbie},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := markupLevelOf(c.guest, c.mod, c.join, c.flag, c.acts, now); got != c.want {
				t.Fatalf("want %s, got %s", c.want, got)
			}
		})
	}
	for l, want := range map[markupLevel]string{mkMod: "accepted", mkTrusted: "accepted", mkNewbie: "proposed", mkProbe: "proposed", mkGuest: "proposed"} {
		if s, _ := markupNewState(l); s != want {
			t.Fatalf("%s lands in %s", l, s)
		}
	}
}

func TestMarkupAfterVotes(t *testing.T) {
	v := func(l markupLevel, n int) markupVote { return markupVote{Level: l, V: n} }
	cases := []struct {
		name        string
		state       string
		checked     bool
		votes       []markupVote
		want        string
		wantChecked bool
		wantRebake  bool
	}{
		{"newbie proposal, trusted for", "proposed", false, []markupVote{v(mkTrusted, 1)}, "accepted", true, true},
		{"mod for", "proposed", false, []markupVote{v(mkMod, 1)}, "accepted", true, true},
		{"+3 accounts", "proposed", false, []markupVote{v(mkNewbie, 1), v(mkNewbie, 1), v(mkNewbie, 1)}, "accepted", true, true},
		{"+2 accounts", "proposed", false, []markupVote{v(mkNewbie, 1), v(mkNewbie, 1)}, "proposed", false, false},
		{"guests never count", "proposed", false, []markupVote{v(mkGuest, 1), v(mkGuest, 1), v(mkGuest, 1), v(mkNewbie, 1)}, "proposed", false, false},
		{"own vote never counts", "proposed", false, []markupVote{{Level: mkTrusted, V: 1, Own: true}}, "proposed", false, false},
		{"trusted against holds", "proposed", false, []markupVote{v(mkNewbie, 1), v(mkNewbie, 1), v(mkNewbie, 1), v(mkTrusted, -1)}, "proposed", false, false},
		{"unchecked: trusted for checks", "accepted", false, []markupVote{v(mkTrusted, 1)}, "accepted", true, false},
		{"unchecked: trusted against holds back", "accepted", false, []markupVote{v(mkTrusted, -1)}, "proposed", false, true},
		{"unchecked: newbie against does nothing", "accepted", false, []markupVote{v(mkNewbie, -1)}, "accepted", false, false},
		{"-3 accounts reject", "proposed", false, []markupVote{v(mkNewbie, -1), v(mkNewbie, -1), v(mkNewbie, -1)}, "rejected", false, false},
		{"-3 guests do not", "proposed", false, []markupVote{v(mkGuest, -1), v(mkGuest, -1), v(mkGuest, -1)}, "proposed", false, false},
		{"unchecked: -3 holds back", "accepted", false, []markupVote{v(mkNewbie, -1), v(mkNewbie, -1), v(mkNewbie, -1)}, "proposed", false, true},
		{"checked stays", "accepted", true, []markupVote{v(mkTrusted, -1)}, "accepted", true, false},
		{"rejected stays", "rejected", false, []markupVote{v(mkMod, 1)}, "rejected", false, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			s, ch, rb := markupAfterVotes(c.state, c.checked, c.votes)
			if s != c.want || ch != c.wantChecked || rb != c.wantRebake {
				t.Fatalf("want %s/%v/%v, got %s/%v/%v", c.want, c.wantChecked, c.wantRebake, s, ch, rb)
			}
		})
	}
}
