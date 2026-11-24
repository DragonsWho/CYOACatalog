// Notebook (the calculator + notes on game pages, src/components/Notebook/v2) kept in the player's account.
// The browser holds a full copy (anonymous players only have that one) and syncs here, so builds follow the
// account to other devices and survive a cleared browser.
//
// The data is an append-only event log (wiki/components/notebook-build-format.md): merging two devices is the
// union of their events by id, so nothing typed on either side is lost. Build ("run") metadata merges by its own
// clock `up` (the later rename / delete mark wins). One `notebooks` record per (user, game): data = {runs, events},
// every item tagged with the record revision it arrived in, so a device asks only for what it has not seen yet
// (`since`). Events and runs are opaque here: only id / run / k / at are checked and sizes capped – the client's
// format grows (spec §11: unknown kinds and fields must survive), so the JSON is stored exactly as sent.
//
// Collection rules are nil: only this handler reads and writes (PB/create_notebooks_collection.py). Without the
// collection the handler answers 503 no_storage and the client keeps everything in the browser, as before.
package main

import (
	"bytes"
	"encoding/json"
	"hash/fnv"
	"io"
	"net/http"
	"regexp"
	"sync"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"
)

const (
	nbCol = "notebooks"

	nbMaxBody   = 3 << 20  // one request (the client chunks a big upload)
	nbMaxGames  = 20       // games per request
	nbMaxDoc    = 2 << 20  // one game's stored JSON – the `data` field's maxSize
	nbMaxEvents = 20000    // per game
	nbMaxRuns   = 300      // builds per game
	nbMaxEvent  = 16 << 10 // one event (a comment is at most 2000 characters)
	nbMaxRun    = 4 << 10  // one build's metadata
	nbPerMinute = 60       // requests per user; the client sends at most one per ~2 s
)

var (
	nbGameRe = regexp.MustCompile(`^[a-z0-9]{15}$`)
	nbIDRe   = regexp.MustCompile(`^[A-Za-z0-9_-]{1,40}$`)
	nbKindRe = regexp.MustCompile(`^[a-z_]{1,16}$`)
)

// One stored event or run. R = the record revision it arrived (a run: last changed) in; U = a run's client clock.
type nbItem struct {
	R  int64           `json:"r"`
	ID string          `json:"i"`
	U  int64           `json:"u,omitempty"`
	D  json.RawMessage `json:"d"`
}

type nbDoc struct {
	Runs   []nbItem `json:"runs"`
	Events []nbItem `json:"events"`
}

// What a device sends for one game: everything it has not had acknowledged yet, and the revision it has seen.
type nbGameIn struct {
	Since  int64             `json:"since"`
	Runs   []json.RawMessage `json:"runs"`
	Events []json.RawMessage `json:"events"`
}

// The answer for one game: the new revision and what the device lacks (newer than `since`, minus what it just
// sent). Reset = the device had seen more than is stored (record lost): it must send everything again.
type nbGameOut struct {
	Rev     int64             `json:"rev"`
	Runs    []json.RawMessage `json:"runs"`
	Events  []json.RawMessage `json:"events"`
	Reset   bool              `json:"reset,omitempty"`
	Dropped int               `json:"dropped,omitempty"` // malformed items, not stored
	Err     string            `json:"err,omitempty"`
}

type nbHead struct {
	ID  string   `json:"id"`
	Run string   `json:"run"`
	K   string   `json:"k"`
	At  *float64 `json:"at"`
	Up  *float64 `json:"up"`
}

func nbCompact(raw json.RawMessage) (json.RawMessage, bool) {
	var b bytes.Buffer
	if err := json.Compact(&b, raw); err != nil {
		return nil, false
	}
	out := b.Bytes()
	if len(out) == 0 || out[0] != '{' {
		return nil, false
	}
	return out, true
}

func nbEventHead(raw json.RawMessage) (string, json.RawMessage, bool) {
	d, ok := nbCompact(raw)
	if !ok || len(d) > nbMaxEvent {
		return "", nil, false
	}
	var h nbHead
	if json.Unmarshal(d, &h) != nil || !nbIDRe.MatchString(h.ID) || !nbIDRe.MatchString(h.Run) ||
		!nbKindRe.MatchString(h.K) || h.At == nil {
		return "", nil, false
	}
	return h.ID, d, true
}

func nbRunHead(raw json.RawMessage) (string, int64, json.RawMessage, bool) {
	d, ok := nbCompact(raw)
	if !ok || len(d) > nbMaxRun {
		return "", 0, nil, false
	}
	var h nbHead
	if json.Unmarshal(d, &h) != nil || !nbIDRe.MatchString(h.ID) {
		return "", 0, nil, false
	}
	var up int64
	if h.Up != nil && *h.Up > 0 {
		up = int64(*h.Up)
	}
	return h.ID, up, d, true
}

// nbMerge folds what a device sent into the stored doc (in place). Returns the reply, the revision to store and
// whether the doc changed. On a limit error the doc must not be saved (the reply then carries the old revision).
func nbMerge(doc *nbDoc, rev int64, in nbGameIn) (nbGameOut, int64, bool) {
	return nbMergeN(doc, rev, in, 0)
}

// nbMergeN: doc.Events may be only part of the stored events (chunked storage loads just the recent ones);
// unloaded = how many stored events are not in doc.Events, for the size cap. Duplicates are checked against the
// loaded events only – a resent event (its answer was lost) is always newer than the device's `since`, so loaded.
func nbMergeN(doc *nbDoc, rev int64, in nbGameIn, unloaded int) (nbGameOut, int64, bool) {
	out := nbGameOut{Rev: rev, Runs: []json.RawMessage{}, Events: []json.RawMessage{}}
	since := in.Since
	if since > rev || since < 0 {
		out.Reset = true
		since = 0
	}
	next := rev + 1
	changed := false

	have := make(map[string]bool, len(doc.Events))
	for _, e := range doc.Events {
		have[e.ID] = true
	}
	sent := map[string]bool{}
	for _, raw := range in.Events {
		id, d, ok := nbEventHead(raw)
		if !ok {
			out.Dropped++
			continue
		}
		sent[id] = true
		if have[id] {
			continue
		}
		have[id] = true
		doc.Events = append(doc.Events, nbItem{R: next, ID: id, D: d})
		changed = true
	}
	if len(doc.Events)+unloaded > nbMaxEvents {
		return nbGameOut{Rev: rev, Runs: []json.RawMessage{}, Events: []json.RawMessage{}, Err: "too_big"}, rev, false
	}

	runAt := make(map[string]int, len(doc.Runs))
	for i, r := range doc.Runs {
		runAt[r.ID] = i
	}
	stored := map[string]bool{} // runs whose stored version is the one just sent: not echoed back
	stale := map[string]bool{}  // sent, but a later version is stored: always echoed, whatever `since` says
	for _, raw := range in.Runs {
		id, up, d, ok := nbRunHead(raw)
		if !ok {
			out.Dropped++
			continue
		}
		if i, ok := runAt[id]; ok {
			cur := doc.Runs[i]
			if up > cur.U || (up == cur.U && bytes.Compare(d, cur.D) > 0) {
				// later meta wins; the same clock with different content (two devices in one ms) – a fixed tie-break
				doc.Runs[i] = nbItem{R: next, ID: id, U: up, D: d}
				changed = true
			}
			if bytes.Equal(doc.Runs[i].D, d) {
				stored[id] = true
			} else {
				stale[id] = true
			}
			continue
		}
		if len(doc.Runs) >= nbMaxRuns {
			return nbGameOut{Rev: rev, Runs: []json.RawMessage{}, Events: []json.RawMessage{}, Err: "too_big"}, rev, false
		}
		runAt[id] = len(doc.Runs)
		doc.Runs = append(doc.Runs, nbItem{R: next, ID: id, U: up, D: d})
		stored[id] = true
		changed = true
	}

	newRev := rev
	if changed {
		newRev = next
	}
	out.Rev = newRev
	for _, e := range doc.Events {
		if e.R > since && !sent[e.ID] {
			out.Events = append(out.Events, e.D)
		}
	}
	for _, r := range doc.Runs {
		if (r.R > since && !stored[r.ID]) || stale[r.ID] {
			out.Runs = append(out.Runs, r.D)
		}
	}
	return out, newRev, changed
}

// Striped locks: one game of one user is merged by one request at a time (read-merge-write), others run freely.
var nbLocks [64]sync.Mutex

func nbLock(uid, game string) *sync.Mutex {
	h := fnv.New32a()
	_, _ = h.Write([]byte(uid))
	_, _ = h.Write([]byte{0})
	_, _ = h.Write([]byte(game))
	return &nbLocks[h.Sum32()%uint32(len(nbLocks))]
}

var nbRate = struct {
	sync.Mutex
	at    time.Time
	count map[string]int
}{count: map[string]int{}}

func nbAllow(uid string) bool {
	nbRate.Lock()
	defer nbRate.Unlock()
	now := time.Now()
	if now.Sub(nbRate.at) > time.Minute {
		nbRate.at = now
		nbRate.count = map[string]int{}
	}
	nbRate.count[uid]++
	return nbRate.count[uid] <= nbPerMinute
}

func nbSyncGame(app core.App, col *core.Collection, uid, game string, in nbGameIn) nbGameOut {
	mu := nbLock(uid, game)
	mu.Lock()
	defer mu.Unlock()
	if chunks, err := app.FindCollectionByNameOrId(nbChunkCol); err == nil {
		return nbSyncChunked(app, col, chunks, uid, game, in)
	}
	return nbSyncWhole(app, col, uid, game, in)
}

// nbSyncWhole: the first storage, one JSON doc per (user, game) rewritten on every save. Used only until the
// notebook_chunks collection exists (pb_scripts/2026-11-24_notebook_chunks.py); the chunked path migrates these.
func nbSyncWhole(app core.App, col *core.Collection, uid, game string, in nbGameIn) nbGameOut {

	var doc nbDoc
	var rev int64
	rec, err := app.FindFirstRecordByFilter(nbCol, "user = {:u} && game = {:g}", dbx.Params{"u": uid, "g": game})
	if err == nil {
		_ = rec.UnmarshalJSONField("data", &doc)
		rev = int64(rec.GetInt("rev"))
	} else {
		rec = nil
	}
	out, newRev, changed := nbMerge(&doc, rev, in)
	if out.Err != "" || !changed {
		return out
	}
	raw, err := json.Marshal(doc)
	if err != nil {
		return nbGameOut{Rev: rev, Runs: []json.RawMessage{}, Events: []json.RawMessage{}, Err: "save_failed"}
	}
	if len(raw) > nbMaxDoc {
		return nbGameOut{Rev: rev, Runs: []json.RawMessage{}, Events: []json.RawMessage{}, Err: "too_big"}
	}
	if rec == nil {
		rec = core.NewRecord(col)
		rec.Set("user", uid)
		rec.Set("game", game)
	}
	rec.Set("data", types.JSONRaw(raw))
	rec.Set("rev", newRev)
	if err := app.Save(rec); err != nil {
		app.Logger().Warn("notebook save", "user", uid, "game", game, "err", err)
		return nbGameOut{Rev: rev, Runs: []json.RawMessage{}, Events: []json.RawMessage{}, Err: "save_failed"}
	}
	return out
}

func registerNotebook(app core.App) {
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		// POST {games: {<game id>: {since, runs, events}}} → {games: {<game id>: nbGameOut}}. A pull is the same
		// call with nothing to send.
		e.Router.POST("/api/custom/notebook/sync", func(c *core.RequestEvent) error {
			uid := c.Auth.Id
			if !nbAllow(uid) {
				return c.JSON(http.StatusTooManyRequests, map[string]any{"code": "slow_down"})
			}
			col, err := app.FindCollectionByNameOrId(nbCol)
			if err != nil {
				return c.JSON(http.StatusServiceUnavailable, map[string]any{"code": "no_storage"})
			}
			data, err := io.ReadAll(io.LimitReader(c.Request.Body, nbMaxBody+1))
			if err != nil || len(data) > nbMaxBody {
				return c.JSON(http.StatusRequestEntityTooLarge, map[string]any{"code": "too_big"})
			}
			var body struct {
				Games map[string]nbGameIn `json:"games"`
			}
			if json.Unmarshal(data, &body) != nil || len(body.Games) == 0 || len(body.Games) > nbMaxGames {
				return c.BadRequestError("Invalid body", nil)
			}
			out := make(map[string]nbGameOut, len(body.Games))
			for game, in := range body.Games {
				if !nbGameRe.MatchString(game) {
					out[game] = nbGameOut{Runs: []json.RawMessage{}, Events: []json.RawMessage{}, Err: "bad_game"}
					continue
				}
				out[game] = nbSyncGame(app, col, uid, game, in)
			}
			return c.JSON(http.StatusOK, map[string]any{"ok": true, "games": out})
		}).Bind(apis.RequireAuth())
		return e.Next()
	})
}
