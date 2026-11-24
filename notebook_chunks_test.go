package main

import (
	"encoding/json"
	"fmt"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/types"
)

func nbTestApp(t testing.TB, chunked bool) (*tests.TestApp, *core.Collection) {
	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatal(err)
	}
	col := core.NewBaseCollection(nbCol)
	col.Fields.Add(&core.TextField{Name: "user"}, &core.TextField{Name: "game"},
		&core.JSONField{Name: "data", MaxSize: nbMaxDoc}, &core.NumberField{Name: "rev"})
	col.AddIndex("idx_nb_ug", true, "user, game", "")
	if err := app.Save(col); err != nil {
		t.Fatal(err)
	}
	if chunked {
		ch := core.NewBaseCollection(nbChunkCol)
		ch.Fields.Add(&core.TextField{Name: "user"}, &core.TextField{Name: "game"}, &core.NumberField{Name: "seq"},
			&core.NumberField{Name: "rev"}, &core.JSONField{Name: "data", MaxSize: 1 << 20})
		ch.AddIndex("idx_nbc_ugs", true, "user, game, seq", "")
		if err := app.Save(ch); err != nil {
			t.Fatal(err)
		}
	}
	return app, col
}

const nbG = "abcdefghijklmno"

func nbBigEv(i int) json.RawMessage {
	return json.RawMessage(fmt.Sprintf(`{"id":"e%06d","run":"r1","at":%d,"v":2,"k":"pick","label":"Some option label %0200d","costs":[]}`, i, 1000+i, i))
}

func nbEvents(from, to int) []json.RawMessage {
	var out []json.RawMessage
	for i := from; i < to; i++ {
		out = append(out, nbBigEv(i))
	}
	return out
}

func TestNbChunkedAppendsAndServesNewDevice(t *testing.T) {
	app, col := nbTestApp(t, true)
	defer app.Cleanup()
	// 600 events × ~300 B > 64 KB: more than one chunk
	o := nbSyncGame(app, col, "u1", nbG, nbGameIn{Events: nbEvents(0, 600), Runs: []json.RawMessage{nbRun("r1", "B", 1)}})
	if o.Err != "" || o.Rev != 1 || len(o.Events) != 0 {
		t.Fatalf("first: %+v", o)
	}
	chunks, _ := app.FindAllRecords(nbChunkCol)
	if len(chunks) < 2 {
		t.Fatalf("want several chunks, got %d", len(chunks))
	}
	for _, c := range chunks {
		if n := len(c.GetString("data")); n > nbChunkBytes+1024 {
			t.Fatalf("chunk too big: %d", n)
		}
	}
	// a second save appends into the open chunk only
	o = nbSyncGame(app, col, "u1", nbG, nbGameIn{Since: 1, Events: nbEvents(600, 601)})
	if o.Err != "" || o.Rev != 2 || len(o.Events) != 0 {
		t.Fatalf("second: %+v", o)
	}
	after, _ := app.FindAllRecords(nbChunkCol)
	if len(after) != len(chunks) {
		t.Fatalf("one event opened a new chunk: %d → %d", len(chunks), len(after))
	}
	// a new device gets everything, once
	o = nbSyncGame(app, col, "u1", nbG, nbGameIn{Since: 0})
	if len(o.Events) != 601 || len(o.Runs) != 1 || o.Rev != 2 {
		t.Fatalf("new device: events=%d runs=%d rev=%d", len(o.Events), len(o.Runs), o.Rev)
	}
	// a device at rev 1 gets only the newer event
	o = nbSyncGame(app, col, "u1", nbG, nbGameIn{Since: 1})
	if len(o.Events) != 1 {
		t.Fatalf("since 1: %d events", len(o.Events))
	}
	// a resend after a lost answer is not stored twice
	o = nbSyncGame(app, col, "u1", nbG, nbGameIn{Since: 1, Events: nbEvents(600, 601)})
	if o.Rev != 2 || len(o.Events) != 0 {
		t.Fatalf("resend: %+v", o)
	}
	head, _ := app.FindFirstRecordByFilter(nbCol, "user = 'u1'")
	var hd nbHeadDoc
	_ = head.UnmarshalJSONField("data", &hd)
	if hd.N != 601 || len(hd.Events) != 0 || hd.Last != len(after) {
		t.Fatalf("head: n=%d events=%d last=%d", hd.N, len(hd.Events), hd.Last)
	}
}

func TestNbChunkedMigratesWholeDoc(t *testing.T) {
	app, col := nbTestApp(t, false)
	defer app.Cleanup()
	o := nbSyncGame(app, col, "u1", nbG, nbGameIn{Events: nbEvents(0, 50), Runs: []json.RawMessage{nbRun("r1", "B", 1)}})
	if o.Err != "" {
		t.Fatal(o.Err)
	}
	// the chunk collection appears (the script ran): the next sync moves the events out of the head
	ch := core.NewBaseCollection(nbChunkCol)
	ch.Fields.Add(&core.TextField{Name: "user"}, &core.TextField{Name: "game"}, &core.NumberField{Name: "seq"},
		&core.NumberField{Name: "rev"}, &core.JSONField{Name: "data", MaxSize: 1 << 20})
	if err := app.Save(ch); err != nil {
		t.Fatal(err)
	}
	o = nbSyncGame(app, col, "u1", nbG, nbGameIn{Since: 1})
	if o.Err != "" || o.Rev != 1 {
		t.Fatalf("pull: %+v", o)
	}
	head, _ := app.FindFirstRecordByFilter(nbCol, "user = 'u1'")
	var hd nbHeadDoc
	_ = head.UnmarshalJSONField("data", &hd)
	if len(hd.Events) != 0 || hd.N != 50 || len(hd.Runs) != 1 {
		t.Fatalf("migrated head: events=%d n=%d runs=%d", len(hd.Events), hd.N, len(hd.Runs))
	}
	o = nbSyncGame(app, col, "u1", nbG, nbGameIn{Since: 0})
	if len(o.Events) != 50 {
		t.Fatalf("after migration a new device gets %d events", len(o.Events))
	}
}

func TestNbChunkedEventCap(t *testing.T) {
	app, col := nbTestApp(t, true)
	defer app.Cleanup()
	head := core.NewRecord(col)
	head.Set("user", "u1")
	head.Set("game", nbG)
	head.Set("rev", 1)
	head.Set("data", types.JSONRaw(fmt.Sprintf(`{"runs":[],"n":%d,"last":0}`, nbMaxEvents)))
	if err := app.Save(head); err != nil {
		t.Fatal(err)
	}
	o := nbSyncGame(app, col, "u1", nbG, nbGameIn{Since: 1, Events: nbEvents(0, 1)})
	if o.Err != "too_big" {
		t.Fatalf("cap: %+v", o)
	}
}

func BenchmarkNbSyncChunked(b *testing.B) {
	for _, chunked := range []bool{false, true} {
		app, col := nbTestApp(b, chunked)
		for _, n := range []int{100, 1000, 5000} {
			user := fmt.Sprintf("u%d", n)
			o := nbSyncGame(app, col, user, nbG, nbGameIn{Events: nbEvents(0, n), Runs: []json.RawMessage{nbRun("r1", "B", 1)}})
			rev, k := o.Rev, n
			b.Run(fmt.Sprintf("chunked=%v/events=%d", chunked, n), func(b *testing.B) {
				for i := 0; i < b.N; i++ {
					k++
					rev = nbSyncGame(app, col, user, nbG, nbGameIn{Since: rev, Events: nbEvents(k, k+1)}).Rev
				}
			})
		}
		app.Cleanup()
	}
}
