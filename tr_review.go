package main

// Translation desk: the weekly check and the all-games suggestion list.
//
// Weekly check (Sunday, the day before the weekly republish, tr_release.go): a tr_review worker job
// gets, per game, (a) the edits applied by votes since the release that nobody checked yet and (b)
// suggestions that waited a week without enough votes. An LLM marks (a) ok / hold / revert and
// recommends accept / reject / discuss for (b). Applied-by-votes edits after a release reach the
// released game only once marked ok (by the check or a trusted proofreader): until then the
// republish keeps the released text of that line. Units changed back and forth (edit war) are held
// whatever the LLM says. The marks live in R2 <key>/review.json (no PB schema); the released texts in
// <key>/released.json.
//
// /api/tr/suggestions lists open suggestions (or recently applied edits) of every game on the desk,
// oldest first, so nothing waits forgotten in a game nobody opens.

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/router"
	"github.com/pocketbase/pocketbase/tools/types"
)

type (
	trRouteGroup = *router.RouterGroup[*core.RequestEvent]
	trWrap       = func(bool, func(*core.RequestEvent, string) error) func(*core.RequestEvent) error
)

const (
	trReviewCron      = "0 6 * * 0" // Sunday 06:00 UTC, a day before trRepublishCron
	trReviewOpenAge   = 7 * 24 * time.Hour
	trReviewRecheck   = 28 * 24 * time.Hour // an old recommendation is asked again
	trReviewWarWindow = 14 * 24 * time.Hour
	trReviewWarEdits  = 2 // decided edits of one line inside the window = an edit war
	trReviewMaxItems  = 150
	trAppliedWindow   = 14 * 24 * time.Hour
)

// Mark of an applied edit: ok (ships), hold (a human decides), revert (the check thinks it is
// vandalism or clearly worse), reverted (done by a human).
type trReviewMark struct {
	V    string `json:"v"`
	Note string `json:"note,omitempty"`
	By   string `json:"by"`
	At   string `json:"at"`
}

// Recommendation for a suggestion that waits for votes.
type trOpenRec struct {
	Rec  string `json:"rec"` // accept | reject | discuss
	Note string `json:"note,omitempty"`
	At   string `json:"at"`
}

type trReview struct {
	At    string                  `json:"at"`
	Edits map[string]trReviewMark `json:"edits"`
	Open  map[string]trOpenRec    `json:"open"`
}

var (
	trReviewCache   sync.Map // key → *trReview
	trReleasedCache sync.Map // key → map[string]string
	trReviewMu      sync.Mutex
)

func trLoadReview(store trStore, key string) *trReview {
	if v, ok := trReviewCache.Load(key); ok {
		return v.(*trReview)
	}
	out := &trReview{}
	if data, err := store.get(key + "/review.json"); err == nil {
		_ = json.Unmarshal(data, out)
	}
	if out.Edits == nil {
		out.Edits = map[string]trReviewMark{}
	}
	if out.Open == nil {
		out.Open = map[string]trOpenRec{}
	}
	trReviewCache.Store(key, out)
	return out
}

// trUpdateReview changes a project's review under one lock and stores it.
func trUpdateReview(store trStore, key string, f func(r *trReview)) error {
	trReviewMu.Lock()
	defer trReviewMu.Unlock()
	old := trLoadReview(store, key)
	r := &trReview{At: old.At, Edits: map[string]trReviewMark{}, Open: map[string]trOpenRec{}}
	for k, v := range old.Edits {
		r.Edits[k] = v
	}
	for k, v := range old.Open {
		r.Open[k] = v
	}
	f(r)
	data, err := json.Marshal(r)
	if err != nil {
		return err
	}
	if err := store.put(key+"/review.json", data); err != nil {
		return err
	}
	trReviewCache.Store(key, r)
	return nil
}

// Texts of the released game, u → text (saved by trPublishDone).
func trLoadReleased(store trStore, key string) map[string]string {
	if v, ok := trReleasedCache.Load(key); ok {
		return v.(map[string]string)
	}
	out := map[string]string{}
	if data, err := store.get(key + "/released.json"); err == nil {
		_ = json.Unmarshal(data, &out)
	}
	trReleasedCache.Store(key, out)
	return out
}

func trSaveReleased(store trStore, key string, cur map[string]string) error {
	data, err := json.Marshal(cur)
	if err != nil {
		return err
	}
	if err := store.put(key+"/released.json", data); err != nil {
		return err
	}
	trReleasedCache.Store(key, cur)
	return nil
}

// unchecked: edits applied by votes after the release, not marked ok — they do not ship yet.
func (c trCtx) unchecked(p *trProject) []*core.Record {
	rel := trLoadRelease(c.store, p.key())
	if rel == nil {
		return nil
	}
	rows, err := c.app.FindRecordsByFilter("tr_edits",
		"project = {:p} && status = 'accepted' && decided_by = '' && decided_at > {:at}", "decided_at", 0, 0,
		dbx.Params{"p": p.key(), "at": rel.At})
	if err != nil {
		return nil
	}
	rv := trLoadReview(c.store, p.key())
	out := rows[:0]
	for _, r := range rows {
		if rv.Edits[r.Id].V != "ok" {
			out = append(out, r)
		}
	}
	return out
}

// publishExport: exportData with unchecked edits held back — their lines keep the released text.
func (c trCtx) publishExport(p *trProject) map[string]any {
	ex := c.exportData(p)
	cur, _ := ex["current"].(map[string]string)
	held := []string{}
	if cur != nil {
		released := trLoadReleased(c.store, p.key())
		for _, r := range c.unchecked(p) {
			u := r.GetString("unit")
			if cur[u] != r.GetString("text") {
				continue // a later edit replaced it
			}
			if t, ok := released[u]; ok {
				cur[u] = t
			} else if t, ok := p.base[u]; ok {
				cur[u] = t
			} else {
				delete(cur, u)
			}
			held = append(held, r.Id)
		}
	}
	ex["held"] = held
	return ex
}

// warUnits: lines decided (applied / reverted / replaced) at least trReviewWarEdits times lately.
func (c trCtx) warUnits(key string) map[string]int {
	out := map[string]int{}
	rows, err := c.app.FindRecordsByFilter("tr_edits",
		"project = {:p} && (status = 'accepted' || status = 'reverted') && decided_at > {:since}", "", 0, 0,
		dbx.Params{"p": key, "since": time.Now().Add(-trReviewWarWindow).UTC().Format(trPBTime)})
	if err != nil {
		return out
	}
	for _, r := range rows {
		out[r.GetString("unit")]++
	}
	for u, n := range out {
		if n < trReviewWarEdits {
			delete(out, u)
		}
	}
	return out
}

func trVoteCounts(r *core.Record) (int, int) {
	up, down := 0, 0
	for uid, v := range trVotes(r) {
		if uid == r.GetString("author") {
			continue
		}
		if v > 0 {
			up++
		} else if v < 0 {
			down++
		}
	}
	return up, down
}

// reviewInput: what the weekly check reads for one project (nil = nothing to check).
func (c trCtx) reviewInput(p *trProject) map[string]any {
	rv := trLoadReview(c.store, p.key())
	_, _, overrides := c.progress(p)
	text := func(u string) string {
		if t, ok := overrides[u]; ok {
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
	war := c.warUnits(p.key())
	ids := map[string]bool{}
	var applied, open []map[string]any
	for _, r := range c.unchecked(p) {
		if m, ok := rv.Edits[r.Id]; ok && m.V != "" {
			continue // already marked hold/revert: waits for a human
		}
		if len(applied) >= trReviewMaxItems {
			break
		}
		u := r.GetString("unit")
		up, down := trVoteCounts(r)
		applied = append(applied, map[string]any{
			"id": r.Id, "u": u, "src": src(u), "before": r.GetString("prev"), "after": r.GetString("text"),
			"reason": r.GetString("reason"), "up": up, "down": down, "war": war[u],
		})
		ids[r.GetString("author")] = true
	}
	cut := time.Now().Add(-trReviewOpenAge).UTC().Format(trPBTime)
	if rows, err := c.app.FindRecordsByFilter("tr_edits", "project = {:p} && status = 'open' && created < {:cut}", "created", 0, 0,
		dbx.Params{"p": p.key(), "cut": cut}); err == nil {
		for _, r := range rows {
			if rec, ok := rv.Open[r.Id]; ok {
				if at, err := time.Parse(trPBTime, rec.At); err == nil && time.Since(at) < trReviewRecheck {
					continue
				}
			}
			if len(open) >= trReviewMaxItems {
				break
			}
			u := r.GetString("unit")
			up, down := trVoteCounts(r)
			open = append(open, map[string]any{
				"id": r.Id, "u": u, "src": src(u), "current": text(u), "suggested": r.GetString("text"),
				"reason": r.GetString("reason"), "up": up, "down": down,
			})
		}
	}
	if len(applied) == 0 && len(open) == 0 {
		return nil
	}
	terms := []map[string]string{}
	if rows, err := c.app.FindRecordsByFilter("tr_glossary", "project = {:p} && kind != 'id'", "src", 0, 0, dbx.Params{"p": p.key()}); err == nil {
		for _, r := range rows {
			terms = append(terms, map[string]string{"src": r.GetString("src"), "dst": r.GetString("dst")})
		}
	}
	if applied == nil {
		applied = []map[string]any{}
	}
	if open == nil {
		open = []map[string]any{}
	}
	return map[string]any{
		"key": p.key(), "title": p.rec.GetString("title"), "src_lang": p.rec.GetString("src_lang"),
		"dst_lang": p.rec.GetString("dst_lang"), "glossary": terms, "applied": applied, "open": open,
	}
}

// enqueueReview: one tr_review job over every game on the desk with something to check.
func (c trCtx) enqueueReview(by string) (*core.Record, int, error) {
	rows, err := c.app.FindRecordsByFilter("tr_projects", "status = 'active' || status = 'published'", "", 0, 0)
	if err != nil {
		return nil, 0, err
	}
	var games []map[string]any
	for _, r := range rows {
		p, err := c.projectOf(r)
		if err != nil {
			continue
		}
		if in := c.reviewInput(p); in != nil {
			games = append(games, in)
		}
	}
	if len(games) == 0 {
		return nil, 0, nil
	}
	data, _ := json.Marshal(map[string]any{"games": games})
	job, err := workerEnqueue(c.app, "tr_review", map[string]any{"games": len(games)}, by, map[string][]byte{"review_in.json": data})
	return job, len(games), err
}

func (c trCtx) reviewBusy() bool {
	n, err := c.app.CountRecords(workerCollection, dbx.NewExp("kind = 'tr_review' AND (status = 'draft' OR status = 'queued' OR status = 'running')"))
	return err != nil || n > 0
}

func (c trCtx) trReviewTick() {
	if !c.ready() || !workerReady(c.app) || c.reviewBusy() {
		return
	}
	if job, n, err := c.enqueueReview(""); err != nil {
		log.Printf("tr_review: %v", err)
	} else if job != nil {
		log.Printf("tr_review: queued %d game(s)", n)
	}
}

// trReviewDone stores the worker's verdicts. Edit wars are held whatever the verdict says.
func (c trCtx) trReviewDone(job *core.Record) error {
	var in struct {
		Games []struct {
			Key     string `json:"key"`
			Applied []struct {
				ID  string `json:"id"`
				War int    `json:"war"`
			} `json:"applied"`
			Open []struct {
				ID string `json:"id"`
			} `json:"open"`
		} `json:"games"`
	}
	raw, err := workerFileGet(job.Id, "review_in.json")
	if err != nil || json.Unmarshal(raw, &in) != nil {
		return errors.New("review_in.json is gone")
	}
	var out map[string]struct {
		Applied map[string]struct{ V, Note string }   `json:"applied"`
		Open    map[string]struct{ Rec, Note string } `json:"open"`
	}
	raw, err = workerFileGet(job.Id, "review.json")
	if err != nil || json.Unmarshal(raw, &out) != nil {
		return errors.New("the worker did not upload review.json")
	}
	now := trNow()
	marked := 0
	for _, g := range in.Games {
		res := out[g.Key]
		err := trUpdateReview(c.store, g.Key, func(r *trReview) {
			r.At = now
			for _, a := range g.Applied {
				v := res.Applied[a.ID]
				if v.V != "ok" && v.V != "hold" && v.V != "revert" {
					continue // not answered: asked again next week
				}
				if a.War > 0 && v.V == "ok" {
					v.V, v.Note = "hold", "edit war: this line changed "+strconv.Itoa(a.War)+" times in two weeks. "+v.Note
				}
				r.Edits[a.ID] = trReviewMark{V: v.V, Note: v.Note, By: "check", At: now}
				marked++
			}
			for _, o := range g.Open {
				v := res.Open[o.ID]
				if v.Rec != "accept" && v.Rec != "reject" && v.Rec != "discuss" {
					continue
				}
				r.Open[o.ID] = trOpenRec{Rec: v.Rec, Note: v.Note, At: now}
				marked++
			}
		})
		if err != nil {
			return err
		}
		trTouch(g.Key)
	}
	b, _ := json.Marshal(map[string]any{"games": len(in.Games), "marked": marked})
	job.Set("result", string(b))
	return nil
}

// ---- routes ----

func registerTrReviewRoutes(c trCtx, g trRouteGroup, wrap trWrap) {
	app := c.app

	// Suggestions of every game on the desk. kind=open (default): waiting for votes, oldest first;
	// kind=applied: applied in the last two weeks, newest first, with the weekly check's mark.
	g.GET("/suggestions", wrap(false, func(e *core.RequestEvent, role string) error {
		q := e.Request.URL.Query()
		kind := q.Get("kind")
		if kind != "applied" {
			kind = "open"
		}
		rows, err := app.FindRecordsByFilter("tr_projects", "status = 'active' || status = 'published'", "", 0, 0)
		if err != nil {
			return trErr(e, http.StatusInternalServerError, "list failed")
		}
		me := trAuthorID(e)
		mod := trCanModerate(role)
		type proj struct {
			p      *trProject
			cur    map[string]string
			review *trReview
			rel    *trRelease
		}
		projects := map[string]*proj{}
		games := []map[string]any{}
		var keys []any
		for _, r := range rows {
			if want := q.Get("project"); want != "" && r.GetString("key") != want {
				continue
			}
			p, err := c.projectOf(r)
			if err != nil || !trCanSee(role, p) {
				continue
			}
			_, _, ov := c.progress(p)
			projects[p.key()] = &proj{p: p, cur: ov, review: trLoadReview(c.store, p.key()), rel: trLoadRelease(c.store, p.key())}
			keys = append(keys, p.key())
			// rating for the site's SFW/NSFW switch, same source as the hub (desk tags; unknown = nsfw)
			rated := map[string]any{}
			trAddTags(app, rated, r)
			games = append(games, map[string]any{
				"key": p.key(), "title": r.GetString("title"), "src_lang": r.GetString("src_lang"),
				"dst_lang": r.GetString("dst_lang"), "status": r.GetString("status"), "kind": r.GetString("kind"),
				"nsfw": rated["nsfw"],
			})
		}
		items := []map[string]any{}
		if len(keys) > 0 {
			var filter, sortBy string
			params := dbx.Params{}
			in := ""
			for i, k := range keys {
				n := "k" + strconv.Itoa(i)
				params[n] = k
				if i > 0 {
					in += " || "
				}
				in += "project = {:" + n + "}"
			}
			if kind == "open" {
				filter, sortBy = "status = 'open' && ("+in+")", "created"
			} else {
				params["since"] = time.Now().Add(-trAppliedWindow).UTC().Format(trPBTime)
				filter, sortBy = "status = 'accepted' && decided_at > {:since} && ("+in+")", "-decided_at"
			}
			edits, err := app.FindRecordsByFilter("tr_edits", filter, sortBy, 2000, 0, params)
			if err != nil {
				return trErr(e, http.StatusInternalServerError, "list failed")
			}
			names := trCollectNames(app, edits, nil)
			for _, r := range edits {
				pr := projects[r.GetString("project")]
				if pr == nil {
					continue
				}
				u := r.GetString("unit")
				it := trEditJSON(r, names, me)
				it["project"] = pr.p.key()
				if i, ok := pr.p.src.Index[u]; ok {
					it["src"] = pr.p.src.Units[i].Src
				}
				if t, ok := pr.cur[u]; ok {
					it["current"] = t
				} else {
					it["current"] = pr.p.base[u]
				}
				if kind == "applied" {
					// the weekly check only gates edits applied by votes after the release
					if pr.rel != nil && r.GetString("decided_by") == "" && r.GetString("decided_at") > pr.rel.At {
						m := pr.review.Edits[r.Id]
						it["check"] = map[string]any{"v": m.V, "note": m.Note, "by": m.By}
					}
				} else if mod {
					if rec, ok := pr.review.Open[r.Id]; ok {
						it["rec"] = rec
					}
				}
				items = append(items, it)
			}
		}
		out := map[string]any{"kind": kind, "games": games, "items": items}
		if mod {
			last := ""
			for _, pr := range projects {
				if pr.review.At > last {
					last = pr.review.At
				}
			}
			out["checked_at"] = last
		}
		return e.JSON(http.StatusOK, out)
	}))

	// A trusted proofreader decides on an applied edit the check held: ok ships it, revert undoes it.
	g.POST("/check/{id}", wrap(true, func(e *core.RequestEvent, role string) error {
		if !trCanModerate(role) {
			return trErr(e, http.StatusForbidden, "trusted members only")
		}
		var req struct {
			V    string `json:"v"`
			Note string `json:"note"`
		}
		if err := trDecode(e, 4<<10, &req); err != nil || (req.V != "ok" && req.V != "revert") {
			return trErr(e, http.StatusBadRequest, "v must be ok or revert")
		}
		r, err := app.FindRecordById("tr_edits", e.Request.PathValue("id"))
		if err != nil {
			return trErr(e, http.StatusNotFound, "no such edit")
		}
		p, err := c.project(r.GetString("project"))
		if err != nil {
			return trErr(e, http.StatusNotFound, "no such project")
		}
		me := trAuthorID(e)
		mark := trReviewMark{V: "ok", Note: req.Note, By: me, At: trNow()}
		if req.V == "revert" {
			mu := trLock(p.key())
			mu.Lock()
			defer mu.Unlock()
			if r, err = app.FindRecordById("tr_edits", r.Id); err != nil {
				return trErr(e, http.StatusNotFound, "no such edit")
			}
			if r.GetString("status") != "accepted" {
				return trErr(e, http.StatusConflict, "only applied edits can be reverted")
			}
			r.Set("status", "reverted")
			r.Set("decided_by", me)
			r.Set("decided_at", types.NowDateTime())
			if err := app.Save(r); err != nil {
				return trErr(e, http.StatusInternalServerError, "save failed")
			}
			c.syncStatic(p, []string{r.GetString("unit")}, me)
			mark.V = "reverted"
		}
		if err := trUpdateReview(c.store, p.key(), func(rv *trReview) { rv.Edits[r.Id] = mark }); err != nil {
			return trErr(e, http.StatusInternalServerError, "store failed")
		}
		trTouch(p.key())
		return e.JSON(http.StatusOK, map[string]any{"v": mark.V})
	}))

	// Drop the check's recommendation for a waiting suggestion (trusted+).
	g.POST("/check/{id}/dismiss", wrap(true, func(e *core.RequestEvent, role string) error {
		if !trCanModerate(role) {
			return trErr(e, http.StatusForbidden, "trusted members only")
		}
		r, err := app.FindRecordById("tr_edits", e.Request.PathValue("id"))
		if err != nil {
			return trErr(e, http.StatusNotFound, "no such edit")
		}
		key := r.GetString("project")
		if err := trUpdateReview(c.store, key, func(rv *trReview) { delete(rv.Open, r.Id) }); err != nil {
			return trErr(e, http.StatusInternalServerError, "store failed")
		}
		return e.JSON(http.StatusOK, map[string]any{"ok": true})
	}))

	// Run the weekly check now (coordinator).
	g.POST("/admin/check/run", wrap(true, func(e *core.RequestEvent, role string) error {
		if role != trRoleCoordinator {
			return trErr(e, http.StatusForbidden, "coordinators only")
		}
		if c.reviewBusy() {
			return trErr(e, http.StatusConflict, "a check is already queued or running")
		}
		job, n, err := c.enqueueReview(trAuthorID(e))
		if err != nil {
			return trErr(e, http.StatusServiceUnavailable, err.Error())
		}
		if job == nil {
			return e.JSON(http.StatusOK, map[string]any{"games": 0})
		}
		return e.JSON(http.StatusOK, map[string]any{"games": n, "job": workerJobJSON(job, false), "workers_online": len(workersOnline())})
	}))
}
