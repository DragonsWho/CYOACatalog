package main

// Translation desk: what the coordinator (and the translation moderators) need to steer the desk
// without reading the games themselves.
//
//	GET  /coord/digest        everything that waits for a human, per game, plus what happened lately
//	GET  /coord/report        the latest weekly report (or ?id=), written by the tr_report worker job
//	GET  /coord/reports       the list of reports
//	POST /coord/notes         a moderator's note for the next report ("hand back to the agent")
//	POST /coord/report/run    write a new report now (trusted+, one at a time)
//	POST /admin/projects/{key}/preview   the release build into a <slot>-preview hosted copy (coordinator)
//
// The report job is text only: the worker asks a model without tools to explain the digest in Russian
// (for the coordinator's private panel) and English (for moderators). It cannot change anything; every
// decision is a button that calls the ordinary desk API. Reports and notes live in the desk store
// (R2 tr-desk/_coord/), no PB schema.

import (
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

const (
	trReportCron    = "0 9 * * 1" // Monday 09:00 UTC, after the weekly republish
	trCoordDir      = "_coord"
	trReportsKept   = 60
	trNotesMax      = 200
	trNoteMaxLen    = 4000
	trReportMinGap  = 30 * time.Minute // moderators may ask again, not in a loop
	trDigestJobs    = 25
	trDigestOpenAge = 7 * 24 * time.Hour
)

type trNote struct {
	ID       string `json:"id"`
	Author   string `json:"author"`
	AuthorID string `json:"author_id"`
	Text     string `json:"text"`
	At       string `json:"at"`
	Report   string `json:"report,omitempty"` // the report it answers
	Used     string `json:"used,omitempty"`   // the report that took it into account
}

type trReportMeta struct {
	ID      string `json:"id"`
	At      string `json:"at"`
	TitleRU string `json:"title_ru"`
	TitleEN string `json:"title_en"`
	By      string `json:"by,omitempty"` // who asked for it ('' = weekly)
}

var trCoordMu sync.Mutex

func trCoordGet(store trStore, name string, v any) {
	if data, err := store.get(trCoordDir + "/" + name); err == nil {
		_ = json.Unmarshal(data, v)
	}
}

func trCoordPut(store trStore, name string, v any) error {
	data, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return store.put(trCoordDir+"/"+name, data)
}

// ---- digest ----

func (c trCtx) digest(since string, full bool) map[string]any {
	app := c.app
	now := time.Now().UTC()
	if since == "" {
		since = now.Add(-7 * 24 * time.Hour).Format(trPBTime)
	}
	rows, _ := app.FindRecordsByFilter("tr_projects", "status != 'archived'", "-created", 0, 0)
	projects := []map[string]any{}
	keys := map[string]*trProject{}
	titles := map[string]string{}
	for _, r := range rows {
		p, err := c.projectOf(r)
		if err != nil {
			continue
		}
		keys[p.key()] = p
		titles[p.key()] = r.GetString("title")
		pr, _, _ := c.progress(p)
		act := map[string]int{}
		for name, f := range map[string]string{
			"suggested": "project = {:p} && created > {:s}",
			"applied":   "project = {:p} && status = 'accepted' && decided_at > {:s}",
			"rejected":  "project = {:p} && status = 'rejected' && decided_at > {:s}",
		} {
			if n, err := app.FindRecordsByFilter("tr_edits", f, "", 0, 0, dbx.Params{"p": p.key(), "s": since}); err == nil {
				act[name] = len(n)
			}
		}
		if n, err := app.FindRecordsByFilter("tr_comments", "project = {:p} && created > {:s}", "", 0, 0, dbx.Params{"p": p.key(), "s": since}); err == nil {
			act["comments"] = len(n)
		}
		old := 0
		if n, err := app.FindRecordsByFilter("tr_edits", "project = {:p} && status = 'open' && created < {:c}", "", 0, 0,
			dbx.Params{"p": p.key(), "c": now.Add(-trDigestOpenAge).Format(trPBTime)}); err == nil {
			old = len(n)
		}
		var preview map[string]any
		trCoordGetProject(c.store, p.key(), "preview.json", &preview)
		projects = append(projects, map[string]any{
			"key": p.key(), "title": r.GetString("title"), "status": r.GetString("status"), "kind": r.GetString("kind"),
			"src_lang": r.GetString("src_lang"), "dst_lang": r.GetString("dst_lang"), "deadline": r.GetString("deadline"),
			"game": r.GetString("game"), "play_url": r.GetString("play_url"),
			"progress": pr, "release": c.releaseInfo(p), "preview": preview, "activity": act, "open_week_old": old,
			"credits": trLoadCreditsSettings(c.store, p.key()),
			"desk_url": "https://" + baseDomain + "/translate/" + p.key(),
		})
	}

	// reports people filed: pictures, layout, text in images, unmatched quick fixes
	reports := []map[string]any{}
	wishes := []map[string]any{}
	if cs, err := app.FindRecordsByFilter("tr_comments",
		"resolved = false && (kind = 'minor_image' || kind = 'image_text' || kind = 'layout' || kind = 'unmatched' || kind = 'wish' || unit = 'cafe-tr-credits')",
		"created", 500, 0); err == nil {
		names := trCollectNames(app, nil, cs)
		wishVotes := c.wishVotes()
		for _, r := range cs {
			p := keys[r.GetString("project")]
			if p == nil {
				continue
			}
			it := trCommentJSON(r, names, "")
			it["project"] = p.key()
			if u := r.GetString("unit"); u != "" {
				if i, ok := p.src.Index[u]; ok {
					it["src"] = p.src.Units[i].Src
				}
			}
			if r.GetString("unit") == trCreditsRowID {
				it["kind"] = "credits" // a comment on the credits row: author / names
				reports = append(reports, it)
				continue
			}
			if r.GetString("kind") == "wish" {
				if wishVotes && r.GetString("status") != "" {
					continue // decided; done/declined are resolved anyway
				}
				wishes = append(wishes, it)
				continue
			}
			reports = append(reports, it)
		}
	}

	// what the weekly check held or recommends
	check := []map[string]any{}
	recs := []map[string]any{}
	for key, p := range keys {
		rv := trLoadReview(c.store, key)
		_, _, ov := c.progress(p)
		cur := func(u string) string {
			if t, ok := ov[u]; ok {
				return t
			}
			return p.base[u]
		}
		src := func(u string) string {
			if i, ok := p.src.Index[u]; ok {
				return p.src.Units[i].Src
			}
			return ""
		}
		var ids []string
		for id, m := range rv.Edits {
			if m.V == "hold" || m.V == "revert" {
				ids = append(ids, id)
			}
		}
		for id := range rv.Open {
			ids = append(ids, id)
		}
		if len(ids) == 0 {
			continue
		}
		recsOf, err := app.FindRecordsByIds("tr_edits", ids)
		if err != nil {
			continue
		}
		names := trCollectNames(app, recsOf, nil)
		for _, r := range recsOf {
			u := r.GetString("unit")
			it := trEditJSON(r, names, "")
			it["project"], it["src"], it["current"] = key, src(u), cur(u)
			if m, ok := rv.Edits[r.Id]; ok && r.GetString("status") == "accepted" && (m.V == "hold" || m.V == "revert") {
				it["v"], it["note"] = m.V, m.Note
				check = append(check, it)
			} else if o, ok := rv.Open[r.Id]; ok && r.GetString("status") == "open" {
				it["rec"], it["note"] = o.Rec, o.Note
				recs = append(recs, it)
			}
		}
	}
	sort.Slice(check, func(i, j int) bool { return fmt.Sprint(check[i]["decided_at"]) < fmt.Sprint(check[j]["decided_at"]) })
	sort.Slice(recs, func(i, j int) bool { return fmt.Sprint(recs[i]["created"]) < fmt.Sprint(recs[j]["created"]) })

	out := map[string]any{
		"now": now.Format(trPBTime), "since": since, "projects": projects, "titles": titles,
		"reports": reports, "wishes": wishes, "check": check, "recs": recs, "notes": c.openNotes(),
	}
	if full {
		jobs := []map[string]any{}
		if rs, err := app.FindRecordsByFilter(workerCollection, "kind = 'tr_publish' || kind = 'tr_import' || kind = 'tr_review' || kind = 'tr_report'",
			"-created", trDigestJobs, 0); err == nil {
			for _, r := range rs {
				j := workerJobJSON(r, false)
				var pl map[string]any
				_ = json.Unmarshal([]byte(r.GetString("payload")), &pl)
				j["key"], j["preview"], j["weekly"] = pl["key"], pl["preview"], pl["weekly"]
				jobs = append(jobs, j)
			}
		}
		out["jobs"] = jobs
		out["alerts"] = workerProblems()
		members := []string{}
		if ms, err := app.FindRecordsByFilter("tr_members", "created > {:s}", "created", 200, 0, dbx.Params{"s": since}); err == nil {
			ids := map[string]bool{}
			for _, m := range ms {
				ids[m.GetString("user")] = true
			}
			for _, n := range trNames(app, ids) {
				members = append(members, n)
			}
			sort.Strings(members)
		}
		out["members_new"] = members
	}
	return out
}

func trCoordGetProject(store trStore, key, name string, v any) {
	if data, err := store.get(key + "/" + name); err == nil {
		_ = json.Unmarshal(data, v)
	}
}

// ---- notes ----

func (c trCtx) loadNotes() []trNote {
	var notes []trNote
	trCoordGet(c.store, "notes.json", &notes)
	return notes
}

func (c trCtx) openNotes() []trNote {
	out := []trNote{}
	for _, n := range c.loadNotes() {
		if n.Used == "" {
			out = append(out, n)
		}
	}
	return out
}

// ---- reports ----

func (c trCtx) reportIndex() []trReportMeta {
	var idx []trReportMeta
	trCoordGet(c.store, "reports.json", &idx)
	return idx
}

func (c trCtx) reportBusy() bool {
	n, err := c.app.CountRecords(workerCollection, dbx.NewExp("kind = 'tr_report' AND (status = 'draft' OR status = 'queued' OR status = 'running')"))
	return err != nil || n > 0
}

// enqueueReport: the digest since the last report + the previous report + open notes → tr_report.
func (c trCtx) enqueueReport(by string) (*core.Record, error) {
	idx := c.reportIndex()
	since := ""
	var prev map[string]any
	if len(idx) > 0 {
		last := idx[len(idx)-1]
		since = last.At
		trCoordGet(c.store, "reports/"+last.ID+".json", &prev)
	}
	d := c.digest(since, true)
	files := map[string][]byte{}
	files["digest.json"], _ = json.Marshal(d)
	if prev != nil {
		// only the text: what the coordinator read last time
		files["prev_report.json"], _ = json.Marshal(map[string]any{"at": prev["at"], "ru": prev["ru"], "en": prev["en"]})
	}
	return workerEnqueue(c.app, "tr_report", map[string]any{"since": d["since"], "by": by}, by, files)
}

func (c trCtx) trReportTick() {
	if !c.ready() || !workerReady(c.app) || c.reportBusy() {
		return
	}
	if _, err := c.enqueueReport(""); err != nil {
		log.Printf("tr_report: %v", err)
	}
}

// trReportDone stores the worker's report and marks the notes it answered.
func (c trCtx) trReportDone(job *core.Record) error {
	raw, err := workerFileGet(job.Id, "report.json")
	if err != nil {
		return errors.New("the worker did not upload report.json")
	}
	var rep map[string]any
	if json.Unmarshal(raw, &rep) != nil {
		return errors.New("report.json is not JSON")
	}
	var dg struct {
		Now   string   `json:"now"`
		Notes []trNote `json:"notes"`
	}
	if raw, err := workerFileGet(job.Id, "digest.json"); err == nil {
		_ = json.Unmarshal(raw, &dg)
	}
	var pl struct {
		By string `json:"by"`
	}
	_ = json.Unmarshal([]byte(job.GetString("payload")), &pl)
	id := trRandID("rep")
	at := dg.Now
	if at == "" {
		at = trNow()
	}
	meta := trReportMeta{ID: id, At: at, By: pl.By}
	meta.TitleRU, _ = rep["title_ru"].(string)
	meta.TitleEN, _ = rep["title_en"].(string)
	rep["id"], rep["at"], rep["by"] = id, at, pl.By
	trCoordMu.Lock()
	defer trCoordMu.Unlock()
	if err := trCoordPut(c.store, "reports/"+id+".json", rep); err != nil {
		return err
	}
	idx := append(c.reportIndex(), meta)
	if len(idx) > trReportsKept {
		idx = idx[len(idx)-trReportsKept:]
	}
	if err := trCoordPut(c.store, "reports.json", idx); err != nil {
		return err
	}
	used := map[string]bool{}
	for _, n := range dg.Notes {
		used[n.ID] = true
	}
	if len(used) > 0 {
		notes := c.loadNotes()
		for i := range notes {
			if used[notes[i].ID] && notes[i].Used == "" {
				notes[i].Used = id
			}
		}
		if err := trCoordPut(c.store, "notes.json", notes); err != nil {
			return err
		}
	}
	c.pushReport(rep, pl.By != "")
	b, _ := json.Marshal(map[string]any{"report": id})
	job.Set("result", string(b))
	return nil
}

// pushReport: the site's web push (the bell's devices) – the coordinator gets the Russian title and
// the panel link (TR_PANEL_URL, else the moderator page), trusted members the English one on weekly
// reports only.
func (c trCtx) pushReport(rep map[string]any, onRequest bool) {
	if !pushEnabled() {
		return
	}
	members, err := c.app.FindRecordsByFilter("tr_members", "role = 'coordinator' || role = 'trusted'", "", 0, 0)
	if err != nil {
		return
	}
	firstLine := func(md string) string {
		for _, ln := range strings.Split(md, "\n") {
			ln = strings.TrimSpace(strings.Trim(ln, "#*- "))
			if len(ln) > 20 {
				if r := []rune(ln); len(r) > 180 {
					return string(r[:180]) + "…"
				}
				return ln
			}
		}
		return ""
	}
	str := func(k string) string {
		v, _ := rep[k].(string)
		if v == "" && strings.HasPrefix(k, "title") {
			v = "Translation desk: weekly report"
		}
		return v
	}
	panel := strings.TrimSpace(os.Getenv("TR_PANEL_URL"))
	if panel == "" {
		panel = "/translate/mod"
	}
	var coord, mods []string
	for _, m := range members {
		if m.GetString("role") == trRoleCoordinator {
			coord = append(coord, m.GetString("user"))
		} else if !onRequest {
			mods = append(mods, m.GetString("user"))
		}
	}
	if len(coord) > 0 {
		pushToUsers(c.app, coord, pushPayload{Title: str("title_ru"), Body: firstLine(str("ru")), URL: panel, Tag: "tr-report"})
	}
	if len(mods) > 0 {
		pushToUsers(c.app, mods, pushPayload{Title: str("title_en"), Body: firstLine(str("en")), URL: "/translate/mod", Tag: "tr-report"})
	}
}

// ---- routes ----

func registerTrCoordRoutes(c trCtx, g trRouteGroup, wrap trWrap) {
	app := c.app
	modOnly := func(e *core.RequestEvent, role string) error {
		if !trCanModerate(role) {
			return trErr(e, http.StatusForbidden, "translation moderators only")
		}
		return nil
	}

	g.GET("/coord/digest", wrap(true, func(e *core.RequestEvent, role string) error {
		if err := modOnly(e, role); err != nil {
			return err
		}
		return e.JSON(http.StatusOK, c.digest(e.Request.URL.Query().Get("since"), role == trRoleCoordinator))
	}))

	g.GET("/coord/reports", wrap(true, func(e *core.RequestEvent, role string) error {
		if err := modOnly(e, role); err != nil {
			return err
		}
		idx := c.reportIndex()
		out := make([]trReportMeta, 0, len(idx))
		for i := len(idx) - 1; i >= 0; i-- {
			out = append(out, idx[i])
		}
		return e.JSON(http.StatusOK, map[string]any{"items": out, "busy": c.reportBusy()})
	}))

	g.GET("/coord/report", wrap(true, func(e *core.RequestEvent, role string) error {
		if err := modOnly(e, role); err != nil {
			return err
		}
		id := e.Request.URL.Query().Get("id")
		if id == "" {
			idx := c.reportIndex()
			if len(idx) == 0 {
				return e.JSON(http.StatusOK, map[string]any{"report": nil, "notes": c.openNotes(), "busy": c.reportBusy()})
			}
			id = idx[len(idx)-1].ID
		}
		if !trKeyRe.MatchString(id) {
			return trErr(e, http.StatusBadRequest, "bad id")
		}
		var rep map[string]any
		trCoordGet(c.store, "reports/"+id+".json", &rep)
		if rep == nil {
			return trErr(e, http.StatusNotFound, "no such report")
		}
		if role != trRoleCoordinator {
			delete(rep, "ru") // the Russian text is the coordinator's own notes
			delete(rep, "title_ru")
		}
		return e.JSON(http.StatusOK, map[string]any{"report": rep, "notes": c.openNotes(), "busy": c.reportBusy()})
	}))

	g.POST("/coord/notes", wrap(true, func(e *core.RequestEvent, role string) error {
		if err := modOnly(e, role); err != nil {
			return err
		}
		var req struct {
			Text   string `json:"text"`
			Report string `json:"report"`
		}
		if err := trDecode(e, 16<<10, &req); err != nil || strings.TrimSpace(req.Text) == "" || len(req.Text) > trNoteMaxLen {
			return trErr(e, http.StatusBadRequest, "write a note (up to 4000 characters)")
		}
		me := trAuthorID(e)
		name := "coordinator"
		if me != "" {
			name = trNames(app, map[string]bool{me: true})[me]
		}
		n := trNote{ID: trRandID("n"), Author: name, AuthorID: me, Text: strings.TrimSpace(req.Text), At: trNow(), Report: req.Report}
		trCoordMu.Lock()
		defer trCoordMu.Unlock()
		notes := append(c.loadNotes(), n)
		if len(notes) > trNotesMax {
			notes = notes[len(notes)-trNotesMax:]
		}
		if err := trCoordPut(c.store, "notes.json", notes); err != nil {
			return trErr(e, http.StatusInternalServerError, "store failed")
		}
		return e.JSON(http.StatusOK, n)
	}))

	g.POST("/coord/report/run", wrap(true, func(e *core.RequestEvent, role string) error {
		if err := modOnly(e, role); err != nil {
			return err
		}
		if c.reportBusy() {
			return trErr(e, http.StatusConflict, "a report is already being written")
		}
		if role == trRoleModerator && trQuotaLeft(app, e, role, trActReport) == 0 {
			return trQuotaErr(e, trActReport)
		}
		if idx := c.reportIndex(); len(idx) > 0 && role != trRoleCoordinator {
			if at, err := time.Parse(trPBTime, idx[len(idx)-1].At); err == nil && time.Since(at) < trReportMinGap {
				return trErr(e, http.StatusTooManyRequests, "the last report is fresh – add a note and ask again in half an hour")
			}
		}
		job, err := c.enqueueReport(trAuthorID(e))
		if err != nil {
			return trErr(e, http.StatusServiceUnavailable, err.Error())
		}
		trLog(app, e, trActReport, "", nil, map[string]any{"job": job.Id}, false, "")
		return e.JSON(http.StatusOK, map[string]any{"job": workerJobJSON(job, false), "workers_online": len(workersOnline())})
	}))

	// The release build (credits row included) into <slot>-preview: not in the catalogue, not a
	// release; the coordinator plays it before pressing Publish.
	g.POST("/admin/projects/{key}/preview", wrap(true, func(e *core.RequestEvent, role string) error {
		if !trIsMod(role) {
			return trErr(e, http.StatusForbidden, "coordinators only")
		}
		p, err := c.project(e.Request.PathValue("key"))
		if err != nil {
			return trErr(e, http.StatusNotFound, "no such project")
		}
		job, err := c.enqueuePublish(p, trAuthorID(e), map[string]any{"preview": true})
		if err != nil {
			var pe *trPublishErr
			if errors.As(err, &pe) {
				return trErr(e, pe.code, pe.msg)
			}
			return trErr(e, http.StatusInternalServerError, err.Error())
		}
		return e.JSON(http.StatusOK, map[string]any{"job": workerJobJSON(job, false), "workers_online": len(workersOnline())})
	}))
}
