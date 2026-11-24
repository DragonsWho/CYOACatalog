// Chunked notebook storage: a save writes only what is new.
//
// The first storage kept one JSON doc per (user, game) and rewrote it whole on every save – cost grew with the
// notebook (1.8 MB doc ≈ 66 ms of CPU per click, benchmark 2026-11-24). Now the `notebooks` record is a small
// head (runs + counters) and events live in `notebook_chunks` rows of up to nbChunkBytes each, append-only:
//
//	notebooks        data = {runs, n: events stored, last: seq of the open chunk}, rev
//	notebook_chunks  user, game, seq (1, 2, ...), rev (newest item inside), data = [nbItem, ...]
//
// A sync reads the head, the chunks newer than the device's `since` (what it lacks; usually none or one) and the
// open chunk if there is something to append, then writes the head and the open chunk (plus new ones when it
// fills up). A new device (since = 0) reads every chunk once.
//
// Old heads that still carry `events` are moved into chunks on their first sync. The API is unchanged.
package main

import (
	"encoding/json"
	"errors"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"
)

const (
	nbChunkCol   = "notebook_chunks"
	nbChunkBytes = 64 << 10 // an open chunk takes events until it reaches this size
)

var errNbTooBig = errors.New("too_big")

// The `notebooks` record: runs and bookkeeping. Events is only read (old whole-doc records), never written.
type nbHeadDoc struct {
	Runs   []nbItem `json:"runs"`
	Events []nbItem `json:"events,omitempty"`
	N      int      `json:"n"`
	Last   int      `json:"last"`
}

func nbItemsSize(items []nbItem) int {
	n := 2
	for _, it := range items {
		n += len(it.D) + len(it.ID) + 32
	}
	return n
}

func nbSyncChunked(app core.App, col, chunkCol *core.Collection, uid, game string, in nbGameIn) nbGameOut {
	fail := func(rev int64, code string) nbGameOut {
		return nbGameOut{Rev: rev, Runs: []json.RawMessage{}, Events: []json.RawMessage{}, Err: code}
	}
	var hd nbHeadDoc
	var rev int64
	head, err := app.FindFirstRecordByFilter(nbCol, "user = {:u} && game = {:g}", dbx.Params{"u": uid, "g": game})
	if err == nil {
		_ = head.UnmarshalJSONField("data", &hd)
		rev = int64(head.GetInt("rev"))
	} else {
		head = nil
	}
	legacy := hd.Events
	hd.Events = nil

	since := in.Since
	if since > rev || since < 0 {
		since = 0 // nbMergeN reports the reset
	}
	// what the device lacks, and the open chunk when there is something to append to it
	open := -1
	if len(in.Events) > 0 || len(legacy) > 0 {
		open = hd.Last
	}
	rows, err := app.FindRecordsByFilter(nbChunkCol, "user = {:u} && game = {:g} && (rev > {:s} || seq = {:o})", "seq", 0, 0,
		dbx.Params{"u": uid, "g": game, "s": since, "o": open})
	if err != nil {
		return fail(rev, "save_failed")
	}
	doc := nbDoc{Runs: hd.Runs, Events: append([]nbItem{}, legacy...)}
	loaded := 0
	var openRec *core.Record
	var openItems []nbItem
	for _, r := range rows {
		var items []nbItem
		_ = r.UnmarshalJSONField("data", &items)
		doc.Events = append(doc.Events, items...)
		loaded += len(items)
		if r.GetInt("seq") == hd.Last {
			openRec, openItems = r, items
		}
	}
	base := len(doc.Events)
	out, newRev, changed := nbMergeN(&doc, rev, in, hd.N-loaded)
	if out.Err != "" || (!changed && len(legacy) == 0) {
		return out
	}
	add := append(legacy, doc.Events[base:]...)

	hd.Runs = doc.Runs
	if head == nil {
		head = core.NewRecord(col)
		head.Set("user", uid)
		head.Set("game", game)
	}
	err = app.RunInTransaction(func(tx core.App) error {
		// append into the open chunk, then into new ones as each fills up
		cur, items := openRec, openItems
		flush := func() error {
			if cur == nil || len(items) == 0 {
				return nil
			}
			var top int64
			for _, it := range items {
				if it.R > top {
					top = it.R
				}
			}
			raw, err := json.Marshal(items)
			if err != nil {
				return err
			}
			cur.Set("data", types.JSONRaw(raw))
			cur.Set("rev", top)
			return tx.Save(cur)
		}
		size := nbItemsSize(items)
		for _, it := range add {
			if cur == nil || (len(items) > 0 && size+len(it.D)+len(it.ID)+32 > nbChunkBytes) {
				if err := flush(); err != nil {
					return err
				}
				hd.Last++
				cur = core.NewRecord(chunkCol)
				cur.Set("user", uid)
				cur.Set("game", game)
				cur.Set("seq", hd.Last)
				items, size = nil, 2
			}
			items = append(items, it)
			size += len(it.D) + len(it.ID) + 32
		}
		if err := flush(); err != nil {
			return err
		}
		hd.N += len(add)
		raw, err := json.Marshal(hd)
		if err != nil {
			return err
		}
		if len(raw) > nbMaxDoc {
			return errNbTooBig
		}
		head.Set("data", types.JSONRaw(raw))
		head.Set("rev", newRev)
		return tx.Save(head)
	})
	if err == errNbTooBig {
		return fail(rev, "too_big")
	}
	if err != nil {
		app.Logger().Warn("notebook save", "user", uid, "game", game, "err", err)
		return fail(rev, "save_failed")
	}
	return out
}
