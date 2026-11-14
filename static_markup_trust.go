package main

// Crowd markup: trust level, computed from the log on every request (never stored as a number),
// so rolling a vandal back changes their level after the fact. Manual flags beat the count.

import "time"

// thresholds, one place (TZ §5; the three probation details are defaults awaiting the author)
var markupTrust = struct {
	Accepted       int           // accepted actions to become trusted
	Age            time.Duration // account age
	RejectShare    float64       // over this share of rejected: no auto-accept
	ReturnAfter    time.Duration // clean period to come back
	ShareOfDecided bool          // share counts only actions that got a verdict (accepted unchecked does not)
	CountFromBack  bool          // after coming back the share counts from that date
	AgentAfter     time.Duration // undecided proposals go to the night agent
}{20, 14 * 24 * time.Hour, 0.20, 14 * 24 * time.Hour, true, true, 3 * 24 * time.Hour}

type markupLevel string

const (
	mkGuest   markupLevel = "guest"
	mkNewbie  markupLevel = "newbie"
	mkProbe   markupLevel = "probation" // was trusted-ish, too many rejected: checked before going out
	mkTrusted markupLevel = "trusted"
	mkMod     markupLevel = "mod"
	mkBlocked markupLevel = "blocked"
)

// markupAction is one player action (a batch counts once) as the log knows it.
type markupAction struct {
	State   string    // proposed | accepted | rejected | withdrawn | reverted
	Checked bool      // accepted with decided_by set (not "accepted, unchecked")
	At      time.Time // created
	Decided time.Time
}

// markupLevelOf: isMod from mod_perms, flag = trust/block value from markup_flags ("" if none).
func markupLevelOf(guest, isMod bool, joined time.Time, flag string, acts []markupAction, now time.Time) markupLevel {
	switch {
	case flag == "block":
		return mkBlocked
	case isMod:
		return mkMod
	case guest:
		return mkGuest
	case flag == "trusted":
		return mkTrusted
	case flag == "newbie":
		return mkNewbie
	}
	// the last rejection, and whether the player has come back since
	var lastBad time.Time
	for _, a := range acts {
		if (a.State == "rejected" || a.State == "reverted") && a.Decided.After(lastBad) {
			lastBad = a.Decided
		}
	}
	since := time.Time{}
	back := false
	if !lastBad.IsZero() && now.Sub(lastBad) >= markupTrust.ReturnAfter {
		for _, a := range acts {
			if a.State == "accepted" && now.Sub(a.At) <= markupTrust.ReturnAfter {
				back = true
			}
		}
		if back && markupTrust.CountFromBack {
			since = lastBad.Add(markupTrust.ReturnAfter)
		}
	}
	acc, bad, decided := 0, 0, 0
	for _, a := range acts {
		if a.State == "accepted" {
			acc++
		}
		if a.At.Before(since) {
			continue
		}
		switch a.State {
		case "accepted":
			if a.Checked || !markupTrust.ShareOfDecided {
				decided++
			}
		case "rejected", "reverted":
			bad++
			decided++
		}
	}
	if decided > 0 && float64(bad)/float64(decided) > markupTrust.RejectShare {
		if acc >= markupTrust.Accepted {
			return mkProbe
		}
		return mkNewbie
	}
	if acc >= markupTrust.Accepted && now.Sub(joined) >= markupTrust.Age {
		return mkTrusted
	}
	return mkNewbie
}

// markupNewState: where a new action lands by the author's level.
func markupNewState(l markupLevel) (state string, checked bool) {
	switch l {
	case mkMod:
		return "accepted", true
	case mkTrusted:
		return "accepted", false
	}
	return "proposed", false
}

// net votes of accounts (not guests, not the author) that let a proposal out / turn it down
var markupCrowdAccept, markupCrowdReject = 3, -3

// markupVote is one stored vote as the state machine needs it.
type markupVote struct {
	Level markupLevel // the voter's level now
	V     int         // +1 / -1 / 0 (comment only)
	Own   bool        // the voter is the edit's author
}

// markupAfterVotes: an action's state after its votes (TZ §5). Returns the new state, whether
// it is checked, and whether it moved (then the patch is rebaked).
//   - proposed: a "for" of a trusted player or a moderator, or +3 net from accounts → accepted;
//   - accepted unchecked (a trusted player's): a "for" of another trusted / mod checks it,
//     their "against" holds it back to proposed;
//   - checked accepted, rejected, withdrawn, reverted: votes do not move it (decide / rollback do).
//
// Guests' votes are kept and shown, never counted. Own votes never count.
func markupAfterVotes(state string, checked bool, votes []markupVote) (string, bool, bool) {
	net, strongFor, strongAgainst := 0, false, false
	for _, v := range votes {
		if v.Own || v.Level == mkGuest || v.Level == mkBlocked {
			continue
		}
		net += v.V
		strong := v.Level == mkTrusted || v.Level == mkMod
		if strong && v.V > 0 {
			strongFor = true
		}
		if strong && v.V < 0 {
			strongAgainst = true
		}
	}
	switch {
	case state == "proposed" && !strongAgainst && (strongFor || net >= markupCrowdAccept):
		return "accepted", true, true
	case state == "proposed" && net <= markupCrowdReject:
		return "rejected", false, false
	case state == "accepted" && !checked && (strongAgainst || net <= markupCrowdReject):
		return "proposed", false, true
	case state == "accepted" && !checked && strongFor:
		return "accepted", true, false
	}
	return state, checked, false
}
