package main

import (
	"log"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// "Waiting for updates": when a game's update date (game_updated_at: owner/mod bump, scripts, admin UI) moves
// forward, everyone waiting for it (library.wait_at set – the bell in Favorites / on the game page) and everyone
// who liked it with users.notify_liked_updates on gets one bell row (folded per game while unread) and a push.
// Schema: pb_scripts/2026-12-16_game_update_watch.py. Until it is applied: no wait_at – nobody is waiting; no
// select value – no bell row, the push still goes.

const gameUpdatedType = "game_updated"

// An update date set this far in the past (a backfill) wakes nobody.
const gameUpdateFresh = 48 * time.Hour

// gameUpdateAsync runs the fan-out off the request; tests make it synchronous.
var gameUpdateAsync = func(f func()) { go f() }

func registerGameUpdateWatch(app core.App) {
	app.OnRecordAfterUpdateSuccess("games").BindFunc(func(e *core.RecordEvent) error {
		old := e.Record.Original()
		if old == nil {
			return e.Next()
		}
		now := e.Record.GetDateTime("game_updated_at")
		if now.IsZero() || !now.Time().After(old.GetDateTime("game_updated_at").Time()) || time.Since(now.Time()) > gameUpdateFresh {
			return e.Next()
		}
		// the root app, not e.App: this may run inside a transaction that is over when the goroutine reads
		game := e.Record.Fresh()
		gameUpdateAsync(func() { notifyGameUpdated(app, game) })
		return e.Next()
	})
}

// gameUpdateRecipients: waiting players + likers who opted in; never the uploader, never someone who switched
// game updates off in the bell's settings (users.notify_off holds "game_updated").
func gameUpdateRecipients(app core.App, game *core.Record) []string {
	set := map[string]bool{}
	if lib, err := app.FindCollectionByNameOrId("library"); err == nil && lib.Fields.GetByName("wait_at") != nil {
		rows, err := app.FindRecordsByFilter("library", "game = {:g} && wait_at != ''", "", 0, 0, dbx.Params{"g": game.Id})
		if err == nil {
			for _, r := range rows {
				set[r.GetString("user")] = true
			}
		}
	}
	if likers := game.GetStringSlice("upvotes"); len(likers) > 0 {
		if users, err := app.FindCollectionByNameOrId("users"); err == nil && users.Fields.GetByName("notify_liked_updates") != nil {
			liked := map[string]bool{}
			for _, u := range likers {
				liked[u] = true
			}
			// the opted-in are few; the likers of a popular game are many – walk the smaller list
			opted, err := app.FindRecordsByFilter("users", "notify_liked_updates = true", "", 0, 0)
			if err == nil {
				for _, u := range opted {
					if liked[u.Id] {
						set[u.Id] = true
					}
				}
			}
		}
	}
	delete(set, game.GetString("uploader"))
	delete(set, "")
	out := make([]string, 0, len(set))
	for uid := range set {
		u, err := app.FindRecordById("users", uid)
		if err != nil || u.GetBool("is_reserved") {
			continue
		}
		var off []string
		_ = u.UnmarshalJSONField("notify_off", &off)
		if contains(off, gameUpdatedType) {
			continue
		}
		out = append(out, uid)
	}
	return out
}

func notifyGameUpdated(app core.App, game *core.Record) {
	uids := gameUpdateRecipients(app, game)
	if len(uids) == 0 {
		return
	}
	bell := false
	if coll, err := app.FindCollectionByNameOrId("notifications"); err == nil {
		if f, ok := coll.Fields.GetByName("type").(*core.SelectField); ok && contains(f.Values, gameUpdatedType) {
			bell = true
		}
	}
	fresh := uids[:0:0]
	for _, uid := range uids {
		// a still-unread row of this game moves to the top instead of a second one (and no second push)
		if !bell || mkBellSave(app, uid, gameUpdatedType, "", game.Id) {
			fresh = append(fresh, uid)
		}
	}
	log.Printf("game update watch: %s – %d waiting, %d new rows", game.Id, len(uids), len(fresh))
	if !pushEnabled() || len(fresh) == 0 {
		return
	}
	title := strings.TrimSpace(game.GetString("title"))
	if title == "" {
		title = "A game you follow"
	}
	pushToUsers(app, fresh, pushPayload{
		Title: "Game updated",
		Body:  "“" + title + "” has a new version.",
		URL:   "/game/" + gameURLKey(game),
		Tag:   "game-updated-" + game.Id,
	})
}
