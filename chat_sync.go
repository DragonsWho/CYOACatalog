package main

// One sync answer for everything "new" in chat: header badge, room/topic dots, "+N", "@". Rides on
// POST /shoutbox/ping (`sync=1` from the header, `chat=1` from the open chat). Before, the header
// counted by one global "last seen" mark, the chat by per-room marks and the bell by its own cursor
// table — three answers to one question that disagreed with each other.

import (
	"strings"
	"sync"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/subscriptions"
)

const (
	// Own topics followed automatically: the newest N (older ones fall off — pin them to keep them).
	chatFollowOwnMax = 20
	chatFollowTTL    = time.Minute
	// Cloudflare drops a proxied response that sent no bytes for ~100 s; an idle /api/realtime pipe
	// was cut every ~2 min and messages in the reconnect gap were lost.
	chatRealtimeKeepalive = 45 * time.Second
)

type chatFollowEntry struct {
	at  time.Time
	ids []string
}

type chatFollowCache struct {
	mu   sync.Mutex
	data map[string]chatFollowEntry
}

var chatFollow = &chatFollowCache{data: map[string]chatFollowEntry{}}

func (c *chatFollowCache) forget(uid string) {
	if uid == "" {
		return
	}
	c.mu.Lock()
	delete(c.data, uid)
	c.mu.Unlock()
}

// Topics that count for this user's badge like rooms do: pinned ones + own ones.
func (c *chatFollowCache) of(app core.App, uid string) []string {
	if uid == "" {
		return nil
	}
	c.mu.Lock()
	e, ok := c.data[uid]
	c.mu.Unlock()
	if ok && time.Since(e.at) < chatFollowTTL {
		return e.ids
	}
	ids := []string{}
	// Pins also hold DMs and rooms; the watch gate keeps only public topics.
	ids = append(ids, shoutWatch.filter(app, shoutStateOf(app, uid).Pins)...)
	var own []struct {
		ID string `db:"id"`
	}
	sql := `SELECT c.id AS id FROM shoutbox_channels c WHERE ` + shoutCommunityWhereSQL +
		` AND ` + shoutCommunityAuthorSQL + ` ORDER BY c.created DESC LIMIT {:lim}`
	if err := app.DB().NewQuery(sql).Bind(dbx.Params{"u": uid, "lim": chatFollowOwnMax}).All(&own); err == nil {
		for _, r := range own {
			ids = appendUnique(ids, r.ID)
		}
	}
	c.mu.Lock()
	if len(c.data) > 2000 {
		c.data = map[string]chatFollowEntry{}
	}
	c.data[uid] = chatFollowEntry{at: time.Now(), ids: ids}
	c.mu.Unlock()
	return ids
}

func appendUnique(list []string, id string) []string {
	for _, x := range list {
		if x == id {
			return list
		}
	}
	return append(list, id)
}

// The server's read mark per channel, unix seconds: the larger of the two stores (device marks from
// the ping in shoutbox_user_state, verified message cursors from /read in chat_read_cursors).
func chatServerReads(app core.App, uid string) map[string]int64 {
	out := map[string]int64{}
	if uid == "" {
		return out
	}
	for ch, at := range shoutStateOf(app, uid).Reads {
		out[ch] = at
	}
	for ch, ms := range chatReadCursors(app, uid) {
		if s := ms / 1000; s > out[ch] {
			out[ch] = s
		}
	}
	return out
}

type chatSyncInput struct {
	UID   string
	Seen  map[string]int64 // this device's marks (signed-in: only what changed)
	Base  int64            // device baseline: "everything before this was seen" for never-opened rooms
	Watch []string         // topics on screen, unverified
}

// The per-channel picture for one user. allow = rooms/DMs the user may see.
func chatSyncBody(app core.App, in chatSyncInput, allow map[string]bool, out map[string]any) {
	shoutChansSeed(app)
	if in.UID != "" && len(in.Seen) > 0 {
		shoutSyncReads(app, in.UID, in.Seen)
	}
	watched := shoutWatch.filter(app, in.Watch)
	follow := chatFollow.of(app, in.UID)
	for _, id := range watched {
		allow[id] = true
	}
	for _, id := range follow {
		allow[id] = true
	}
	reads := chatServerReads(app, in.UID)
	for ch, at := range in.Seen {
		if at > reads[ch] {
			reads[ch] = at
		}
	}
	// Clear guest-style mentions by the marks first, so this very answer doesn't re-light them.
	shoutChans.seenMany(in.UID, reads)
	last, mentions := shoutChans.snapshot(in.UID, allow)
	out["channels"] = last
	if len(mentions) > 0 {
		out["mentions"] = mentions
	}
	if len(follow) > 0 {
		out["follow"] = follow
	}
	// Count against: own mark, else the device baseline — but topics only count once opened (or
	// followed): "+50" on a never-opened row lies about novelty.
	isFollow := map[string]bool{}
	for _, id := range follow {
		isFollow[id] = true
	}
	isTopic := map[string]bool{}
	for _, id := range watched {
		isTopic[id] = true
	}
	marks := map[string]int64{}
	ids := make([]string, 0, len(allow))
	for ch := range allow {
		if ch == "" {
			continue
		}
		ids = append(ids, ch)
		at := reads[ch]
		if at == 0 && (!isTopic[ch] || isFollow[ch]) {
			at = in.Base
		}
		if at > 0 {
			marks[ch] = at
		}
	}
	if n := shoutChans.newSince(ids, marks, in.UID); len(n) > 0 {
		out["new"] = n
	}
	// Server marks for what's on this answer only (bounded), so every device converges.
	if in.UID != "" {
		r := map[string]int64{}
		for _, ch := range ids {
			if at := reads[ch]; at > 0 {
				r[ch] = at
			}
		}
		if len(r) > 0 {
			out["reads"] = r
		}
	}
}

// SSE keepalive: a named event no client listens to. The SDK dispatches only
// subscribed topics, so it's invisible to the page but resets the edge's idle timer.
func registerRealtimeKeepalive(app *pocketbase.PocketBase) {
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		go func() {
			t := time.NewTicker(chatRealtimeKeepalive)
			defer t.Stop()
			msg := subscriptions.Message{Name: "PB_KEEPALIVE", Data: []byte(`{}`)}
			for range t.C {
				for _, chunk := range app.SubscriptionsBroker().ChunkedClients(300) {
					for _, c := range chunk {
						if c.IsDiscarded() {
							continue
						}
						// Send blocks until the connection loop reads; never stall the ticker on one client.
						go c.Send(msg)
					}
				}
			}
		}()
		return e.Next()
	})
}

// Ping flag parsing in one place: "1"/"true".
func chatFlag(v string) bool {
	v = strings.TrimSpace(v)
	return v == "1" || v == "true"
}
