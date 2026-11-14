package main

// Translation desk after release. A published translation stays open on the desk: members keep
// suggesting and voting, and the published copy catches up once a week — trRepublishTick re-runs
// Publish for every published ICC project whose export changed since the last publish. The game
// itself carries the credits and a link back to the desk (the worker appends that row).
//
// R2 <key>/published.json (no PB schema) records the last publish: when the export was taken, its
// hash, the slot version and the play URL. Static projects need no republish: accepted fixes reach
// the static viewer at once (syncStatic).
//
// TR_REPUBLISH=off stops the weekly run (Publish by hand still works).

import (
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// Monday 06:00 UTC (15:00 in Korea, early morning in America).
const (
	trRepublishCron    = "0 6 * * 1"
	trRepublishWeekday = time.Monday
	trRepublishHour    = 6
	// Hosted versions of a desk slot kept after a republish (current + older ones for open tabs).
	trKeepSlotVersions = 3
)

type trRelease struct {
	At      string `json:"at"`   // when the published export was taken (PB time)
	Hash    string `json:"hash"` // trExportHash of that export
	URL     string `json:"url"`
	Version int    `json:"version"`
	Slot    string `json:"slot"`
}

var trReleaseCache sync.Map // project key → *trRelease (nil = never published from here)

func trReleasePath(key string) string { return key + "/published.json" }

func trLoadRelease(store trStore, key string) *trRelease {
	if v, ok := trReleaseCache.Load(key); ok {
		return v.(*trRelease)
	}
	var out *trRelease
	if data, err := store.get(trReleasePath(key)); err == nil {
		var r trRelease
		if json.Unmarshal(data, &r) == nil && r.At != "" {
			out = &r
		}
	}
	trReleaseCache.Store(key, out)
	return out
}

func trSaveRelease(store trStore, key string, r *trRelease) error {
	data, err := json.Marshal(r)
	if err != nil {
		return err
	}
	if err := store.put(trReleasePath(key), data); err != nil {
		return err
	}
	trReleaseCache.Store(key, r)
	return nil
}

// trExportHash: what the published copy is made of — texts, renamed ids, picture fixes and the
// credit names. Same hash = republishing would build the same game.
func trExportHash(ex map[string]any) string {
	ids := []string{}
	if gl, ok := ex["glossary"].([]map[string]string); ok {
		for _, g := range gl {
			if g["kind"] == "id" {
				ids = append(ids, g["src"]+"\x00"+g["dst"])
			}
		}
	}
	sort.Strings(ids)
	// the credits row as it ships: names, author, place (its HTML is built in a stable order)
	credits, after := "", ""
	if row, ok := ex["credits_row"].(map[string]any); ok {
		credits, _ = row["html"].(string)
		after, _ = row["after"].(string)
	}
	b, _ := json.Marshal(map[string]any{ // map keys are marshalled sorted
		"current": ex["current"], "ids": ids, "images": ex["images"], "credits": credits, "credits_after": after,
	})
	sum := sha1.Sum(b)
	return hex.EncodeToString(sum[:])
}

// trNextRepublish: the next weekly run after t.
func trNextRepublish(t time.Time) time.Time {
	t = t.UTC()
	d := time.Date(t.Year(), t.Month(), t.Day(), trRepublishHour, 0, 0, 0, time.UTC)
	for d.Weekday() != trRepublishWeekday || !d.After(t) {
		d = d.AddDate(0, 0, 1)
	}
	return d
}

func trRepublishOn() bool {
	return !strings.EqualFold(strings.TrimSpace(os.Getenv("TR_REPUBLISH")), "off")
}

// releaseInfo: what the desk shows about a published project — where the released copy is, how
// many fixes wait for the next weekly update and what would stop it.
func (c trCtx) releaseInfo(p *trProject) map[string]any {
	if p.status != "published" {
		return nil
	}
	out := map[string]any{"kind": p.rec.GetString("kind")}
	if p.rec.GetString("kind") == "static" {
		out["live"] = true // static fixes reach the viewer at once
		return out
	}
	rel := trLoadRelease(c.store, p.key())
	if rel != nil {
		out["at"], out["url"], out["version"] = rel.At, rel.URL, rel.Version
		if n, err := c.app.CountRecords("tr_edits", dbx.NewExp(
			"project = {:p} AND (status = 'accepted' OR status = 'reverted') AND decided_at > {:at}",
			dbx.Params{"p": p.key(), "at": rel.At})); err == nil {
			out["pending"] = n
		}
	}
	if trRepublishOn() {
		out["next"] = trNextRepublish(time.Now()).Format(trPBTime)
	}
	if n := c.openPictureReports(p.key(), false); n > 0 {
		out["blocked"] = fmt.Sprintf("%d picture report(s) open", n)
	}
	return out
}

// openPictureReports: unresolved reports that stop a publish. A minor in a picture always does; untranslated
// text in a picture (withText) only stops the first release – the weekly update of a released game should
// not stall on it, the old picture is already out.
func (c trCtx) openPictureReports(key string, withText bool) int {
	kinds := "kind = 'minor_image'"
	if withText {
		kinds = "(kind = 'minor_image' OR kind = 'image_text')"
	}
	n, _ := c.app.CountRecords("tr_comments", dbx.NewExp("project = {:p} AND "+kinds+" AND resolved = false",
		dbx.Params{"p": key}))
	return int(n)
}

// trPublishErr carries the HTTP status for the Publish button.
type trPublishErr struct {
	code int
	msg  string
}

func (e *trPublishErr) Error() string { return e.msg }

// enqueuePublish: a tr_publish worker job for the project (Publish button and the weekly run).
func (c trCtx) enqueuePublish(p *trProject, by string, extra map[string]any) (*core.Record, error) {
	if p.rec.GetString("kind") != "icc" {
		return nil, &trPublishErr{http.StatusBadRequest, "only interactive (ICC) games can be published from here"}
	}
	hs, gs, err := trHostedParts(p.rec.GetString("play_url"))
	if err != nil {
		return nil, &trPublishErr{http.StatusBadRequest, err.Error()}
	}
	if open := c.openPictureReports(p.key(), p.status != "published"); open > 0 {
		return nil, &trPublishErr{http.StatusConflict, fmt.Sprintf("%d picture report(s) still open: replace the picture or mark them done first", open)}
	}
	source, err := c.store.get(p.key() + "/" + p.rec.GetString("source_file"))
	if err != nil {
		return nil, &trPublishErr{http.StatusInternalServerError, "project files unavailable"}
	}
	at := trNow()
	ex := c.publishExport(p) // edits applied by votes after the release wait for the weekly check
	export, _ := json.Marshal(ex)
	dst := p.rec.GetString("dst_lang")
	payload := map[string]any{
		"key": p.key(), "title": p.rec.GetString("title"), "src": p.rec.GetString("src_lang"), "dst": dst,
		"play_url": p.rec.GetString("play_url"), "hosting_slug": hs, "game_slug": gs, "new_slug": trPublishSlug(gs, dst),
		"export_at": at, "export_hash": trExportHash(ex),
		// the credits row links back here (worker: tr_publish.py)
		"desk_url": "https://" + baseDomain + "/translate/" + p.key(),
	}
	for k, v := range extra {
		payload[k] = v
	}
	if extra["preview"] == true { // a build to play before the release, next to it
		payload["new_slug"] = trPublishSlug(gs, dst) + "-preview"
	}
	job, err := workerEnqueue(c.app, "tr_publish", payload, by, map[string][]byte{"export.json": export, "source.json": source})
	if err != nil {
		return nil, &trPublishErr{http.StatusServiceUnavailable, err.Error()}
	}
	return job, nil
}

// trPublishBusy: a tr_publish job of this project is still queued or running.
func (c trCtx) trPublishBusy(key string) bool {
	rows, err := c.app.FindRecordsByFilter(workerCollection,
		"kind = 'tr_publish' && (status = 'draft' || status = 'queued' || status = 'running')", "", 200, 0)
	if err != nil {
		return true
	}
	for _, r := range rows {
		var p struct {
			Key string `json:"key"`
		}
		if json.Unmarshal([]byte(r.GetString("payload")), &p) == nil && p.Key == key {
			return true
		}
	}
	return false
}

// trRepublishTick: the weekly run. Republishes every published ICC project whose export differs
// from the last publish; skips (and logs) the ones a picture report blocks.
func (c trCtx) trRepublishTick() {
	if !c.ready() || !workerReady(c.app) {
		return
	}
	rows, err := c.app.FindRecordsByFilter("tr_projects", "status = 'published' && kind = 'icc'", "", 0, 0)
	if err != nil {
		log.Printf("tr_republish: list: %v", err)
		return
	}
	for _, r := range rows {
		p, err := c.projectOf(r)
		if err != nil {
			log.Printf("tr_republish %s: %v", r.GetString("key"), err)
			continue
		}
		if rel := trLoadRelease(c.store, p.key()); rel != nil && rel.Hash == trExportHash(c.publishExport(p)) {
			continue // nothing changed since the last publish
		}
		if c.trPublishBusy(p.key()) {
			continue
		}
		if _, err := c.enqueuePublish(p, "", map[string]any{"weekly": true}); err != nil {
			log.Printf("tr_republish %s: %v", p.key(), err)
			continue
		}
		log.Printf("tr_republish %s: queued", p.key())
	}
}

// trPruneSlot drops hosted versions of a desk slot older than the last trKeepSlotVersions. Only
// slots the desk made (every version note says so): an uploaded game keeps its whole history.
func trPruneSlot(app core.App, rec *core.Record, hostingSlug string) {
	var meta []map[string]any
	if json.Unmarshal([]byte(rec.GetString("versions_meta")), &meta) != nil || len(meta) <= trKeepSlotVersions {
		return
	}
	for _, m := range meta {
		if note, _ := m["note"].(string); !strings.HasPrefix(note, "translation desk:") {
			return
		}
	}
	cut := rec.GetInt("version") - trKeepSlotVersions
	kept := meta[:0]
	for _, m := range meta {
		v, _ := m["v"].(float64)
		if int(v) > cut {
			kept = append(kept, m)
			continue
		}
		if hostingR2 != nil {
			cleanupR2(hostingR2, hostingBucket, r2VersionPrefix(hostingSlug, rec.GetString("slug"), int(v)))
		}
	}
	rec.Set("versions_meta", kept)
	if err := app.Save(rec); err != nil {
		log.Printf("tr_publish: prune %s: %v", rec.GetString("slug"), err)
	}
}

// trRecordRelease: after a successful publish job, remember what was published.
func (c trCtx) trRecordRelease(job *core.Record, url string, version int, slot string) error {
	var p struct {
		Key  string `json:"key"`
		At   string `json:"export_at"`
		Hash string `json:"export_hash"`
	}
	if err := json.Unmarshal([]byte(job.GetString("payload")), &p); err != nil || p.Key == "" {
		return errors.New("bad payload")
	}
	if p.At == "" { // a job queued by an older server
		p.At = job.GetString("created")
	}
	// the texts now in the released game: a held edit keeps its line at this text
	var ex struct {
		Current map[string]string `json:"current"`
	}
	if raw, err := workerFileGet(job.Id, "export.json"); err == nil && json.Unmarshal(raw, &ex) == nil && ex.Current != nil {
		if err := trSaveReleased(c.store, p.Key, ex.Current); err != nil {
			return err
		}
	}
	return trSaveRelease(c.store, p.Key, &trRelease{At: p.At, Hash: p.Hash, URL: url, Version: version, Slot: slot})
}
