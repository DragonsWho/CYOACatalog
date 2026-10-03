// Shared card layout of a static game ("beta layout"): the boxes a tap marks as one choice.
// Starts from the builder's auto-detected cards (pages[i].cards); any logged-in user can move,
// split, merge, add or delete boxes. Testers press "looks right"; after staticLayoutNeedOK of them
// (with no edit since) the layout is final and only moderators can change it (an edit reopens it).
//
// Routes:
//
//	GET  /api/static/{key}/layout                 current state for the editor (no-store)
//	GET  /api/static/{key}/layout?page=N          + that page's last revisions (to revert vandalism)
//	POST /api/static/{key}/layout                 user: {page, boxes|null, base} → append + bake
//	POST /api/static/{key}/layout/ok              user: "looks right"
//	POST /api/static/{key}/layout/state           moderator: {final: bool}
//
// Rows are append-only (`static_layout_edits`, self-created): the latest "page" row per page wins,
// boxes null = back to the auto layout. Every change is baked into files/layout.<hash>.json and the
// manifest's "layout" field, so players read it from the CDN. Boxes are page pixels [x0,y0,x1,y1].
// Per-box text for prices is recomputed offline from OCR words (tools/static_bundle/layout_bake.py).
package main

import (
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"sort"
	"strconv"
	"sync"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

const (
	staticLayoutColl    = "static_layout_edits"
	staticLayoutNeedOK  = 2
	maxLayoutBoxes      = 300
	maxLayoutBodyBytes  = 24 << 10
	layoutSavesPerHour  = 300
	layoutHistoryPerPag = 30
)

var layoutRate sync.Map // user id → *layoutBucket

type layoutBucket struct {
	mu    sync.Mutex
	start time.Time
	n     int
}

func layoutRateOK(uid string) bool {
	v, _ := layoutRate.LoadOrStore(uid, &layoutBucket{start: time.Now()})
	b := v.(*layoutBucket)
	b.mu.Lock()
	defer b.mu.Unlock()
	if time.Since(b.start) > time.Hour {
		b.start, b.n = time.Now(), 0
	}
	b.n++
	return b.n <= layoutSavesPerHour
}

func ensureStaticLayoutCollection(app core.App) {
	if _, err := app.FindCollectionByNameOrId(staticLayoutColl); err == nil {
		return
	}
	col := core.NewBaseCollection(staticLayoutColl)
	col.Fields.Add(
		&core.TextField{Name: "bundle", Required: true, Max: 64},
		// page | ok | lock | open
		&core.TextField{Name: "kind", Required: true, Max: 8},
		&core.NumberField{Name: "page", OnlyInt: true},
		// null = back to the auto layout
		&core.JSONField{Name: "boxes", MaxSize: maxLayoutBodyBytes},
		&core.TextField{Name: "author", Max: 32},
		&core.AutodateField{Name: "created", OnCreate: true},
	)
	col.AddIndex("idx_static_layout_bundle", false, "bundle, created", "")
	// No API rules: written/read only through the handlers below.
	if err := app.Save(col); err != nil {
		log.Printf("static_layout: failed to create %q (layout edits disabled): %v", staticLayoutColl, err)
		return
	}
	log.Printf("static_layout: created %q collection", staticLayoutColl)
}

type layoutPage struct {
	Rev    string   `json:"rev"`
	Boxes  [][4]int `json:"boxes"` // nil = auto layout
	Author string   `json:"-"`
	By     string   `json:"by,omitempty"`
	At     string   `json:"at"`
}

type layoutState struct {
	Status string              `json:"status"` // beta | final
	OK     int                 `json:"ok"`
	Need   int                 `json:"need"`
	Mine   bool                `json:"mine"` // the caller pressed "looks right" since the last change
	Edits  int                 `json:"edits"`
	Pages  map[int]*layoutPage `json:"pages"`
}

// Replays the rows. "since" = the last page edit or reopen: approvals before it no longer count.
func loadLayoutState(app core.App, key, uid string) (*layoutState, error) {
	rows, err := app.FindRecordsByFilter(staticLayoutColl, "bundle = {:b}", "created", 0, 0, dbx.Params{"b": key})
	if err != nil {
		return nil, err
	}
	st := &layoutState{Status: "beta", Need: staticLayoutNeedOK, Pages: map[int]*layoutPage{}}
	since, lockAt := "", ""
	oks := map[string]string{}
	for _, r := range rows {
		at := r.GetString("created")
		switch r.GetString("kind") {
		case "page":
			p := &layoutPage{Rev: r.Id, Author: r.GetString("author"), At: at}
			if raw := r.GetString("boxes"); raw != "" && raw != "null" {
				_ = json.Unmarshal([]byte(raw), &p.Boxes)
			}
			st.Pages[r.GetInt("page")] = p
			st.Edits++
			since = at
		case "open":
			since = at
		case "lock":
			lockAt = at
		case "ok":
			oks[r.GetString("author")] = at
		}
	}
	for u, at := range oks {
		if at > since {
			st.OK++
			if u == uid {
				st.Mine = true
			}
		}
	}
	if st.OK >= st.Need || lockAt > since {
		st.Status = "final"
	}
	return st, nil
}

func usernames(app core.App, ids []string) map[string]string {
	out := map[string]string{}
	for _, id := range ids {
		if _, ok := out[id]; ok || id == "" {
			continue
		}
		if u, err := app.FindRecordById("users", id); err == nil {
			out[id] = u.GetString("username")
		} else {
			out[id] = ""
		}
	}
	return out
}

// Page sizes from the manifest: boxes are validated against them.
func layoutPageSizes(store staticStore, key string) ([][2]int, error) {
	data, _, err := store.get(key + "/manifest.json")
	if err != nil {
		return nil, err
	}
	var m struct {
		Pages []struct {
			W int `json:"w"`
			H int `json:"h"`
		} `json:"pages"`
	}
	if err := json.Unmarshal(data, &m); err != nil {
		return nil, err
	}
	out := make([][2]int, len(m.Pages))
	for i, p := range m.Pages {
		out[i] = [2]int{p.W, p.H}
	}
	return out, nil
}

func sanitizeLayoutBoxes(raw json.RawMessage, w, h int) ([][4]int, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return nil, nil
	}
	var in [][4]float64
	if err := json.Unmarshal(raw, &in); err != nil {
		return nil, errors.New("boxes must be [[x0,y0,x1,y1],...]")
	}
	if len(in) > maxLayoutBoxes {
		return nil, errors.New("too many boxes")
	}
	out := make([][4]int, 0, len(in))
	for _, b := range in {
		x0, y0 := max(0, int(b[0]+0.5)), max(0, int(b[1]+0.5))
		x1, y1 := min(w, int(b[2]+0.5)), min(h, int(b[3]+0.5))
		if x1-x0 < 8 || y1-y0 < 8 {
			continue
		}
		out = append(out, [4]int{x0, y0, x1, y1})
	}
	// stable order: reading order, so equal layouts bake to equal files
	sort.Slice(out, func(i, j int) bool {
		if out[i][1] != out[j][1] {
			return out[i][1] < out[j][1]
		}
		return out[i][0] < out[j][0]
	})
	return out, nil
}

// Caller holds staticLock(key).
func bakeStaticLayout(store staticStore, key string, st *layoutState) (string, error) {
	pages := map[string][][4]int{}
	for i, p := range st.Pages {
		if p.Boxes != nil {
			pages[strconv.Itoa(i)] = p.Boxes
		}
	}
	data, _ := json.Marshal(map[string]any{"v": 1, "status": st.Status, "ok": st.OK, "need": st.Need, "pages": pages})
	sum := sha1.Sum(data)
	name := "layout." + hex.EncodeToString(sum[:])[:8] + ".json"
	if err := store.put(key+"/files/"+name, data, "application/json"); err != nil {
		return "", err
	}
	mdata, _, err := store.get(key + "/manifest.json")
	if err != nil {
		return "", err
	}
	var m map[string]any
	if err := json.Unmarshal(mdata, &m); err != nil {
		return "", err
	}
	if m["layout"] == name {
		return name, nil
	}
	m["layout"] = name
	out, _ := json.Marshal(m)
	if err := store.put(key+"/manifest.json", out, "application/json"); err != nil {
		return "", err
	}
	staticPurgeManifest(key)
	return name, nil
}

func layoutStateJSON(app core.App, st *layoutState) map[string]any {
	ids := make([]string, 0, len(st.Pages))
	for _, p := range st.Pages {
		ids = append(ids, p.Author)
	}
	names := usernames(app, ids)
	pages := map[string]*layoutPage{}
	for i, p := range st.Pages {
		p.By = names[p.Author]
		pages[strconv.Itoa(i)] = p
	}
	return map[string]any{"status": st.Status, "ok": st.OK, "need": st.Need, "mine": st.Mine, "edits": st.Edits, "pages": pages}
}

func registerStaticLayoutRoutes(app core.App, se *core.ServeEvent, store staticStore) {
	ensureStaticLayoutCollection(app)
	isUser := func(e *core.RequestEvent) bool {
		return e.Auth != nil && (e.Auth.Collection().Name == "users" || isSuperuser(e))
	}
	authID := func(e *core.RequestEvent) string {
		if e.Auth == nil {
			return ""
		}
		return e.Auth.Id
	}
	bad := func(e *core.RequestEvent, code int, msg string) error {
		return e.JSON(code, map[string]string{"error": msg})
	}

	se.Router.GET("/api/static/{key}/layout", func(e *core.RequestEvent) error {
		key := e.Request.PathValue("key")
		if !staticKeyRe.MatchString(key) {
			return bad(e, http.StatusNotFound, "not found")
		}
		e.Response.Header().Set("Cache-Control", "no-store")
		st, err := loadLayoutState(app, key, authID(e))
		if err != nil {
			return bad(e, http.StatusServiceUnavailable, "layout disabled")
		}
		out := layoutStateJSON(app, st)
		if ps := e.Request.URL.Query().Get("page"); ps != "" {
			page, err := strconv.Atoi(ps)
			if err != nil || page < 0 {
				return bad(e, http.StatusBadRequest, "bad page")
			}
			rows, _ := app.FindRecordsByFilter(staticLayoutColl, "bundle = {:b} && kind = 'page' && page = {:p}", "-created",
				layoutHistoryPerPag, 0, dbx.Params{"b": key, "p": page})
			ids := make([]string, len(rows))
			for i, r := range rows {
				ids[i] = r.GetString("author")
			}
			names := usernames(app, ids)
			hist := make([]map[string]any, 0, len(rows))
			for _, r := range rows {
				var boxes any
				if raw := r.GetString("boxes"); raw != "" && raw != "null" {
					_ = json.Unmarshal([]byte(raw), &boxes)
				}
				hist = append(hist, map[string]any{"rev": r.Id, "boxes": boxes, "by": names[r.GetString("author")], "at": r.GetString("created")})
			}
			out["history"] = hist
		}
		return e.JSON(http.StatusOK, out)
	})

	se.Router.POST("/api/static/{key}/layout", func(e *core.RequestEvent) error {
		if !isUser(e) {
			return bad(e, http.StatusUnauthorized, "log in to edit the layout")
		}
		key := e.Request.PathValue("key")
		if !staticKeyRe.MatchString(key) {
			return bad(e, http.StatusBadRequest, "bad key")
		}
		var req struct {
			Page  int             `json:"page"`
			Boxes json.RawMessage `json:"boxes"`
			Base  string          `json:"base"`
		}
		if err := json.NewDecoder(io.LimitReader(e.Request.Body, maxLayoutBodyBytes*2)).Decode(&req); err != nil {
			return bad(e, http.StatusBadRequest, "bad json")
		}
		sizes, err := layoutPageSizes(store, key)
		if err != nil {
			return bad(e, http.StatusNotFound, "no bundle")
		}
		if req.Page < 0 || req.Page >= len(sizes) {
			return bad(e, http.StatusBadRequest, "bad page")
		}
		boxes, err := sanitizeLayoutBoxes(req.Boxes, sizes[req.Page][0], sizes[req.Page][1])
		if err != nil {
			return bad(e, http.StatusBadRequest, err.Error())
		}
		if !layoutRateOK(e.Auth.Id) {
			return bad(e, http.StatusTooManyRequests, "too many edits, try again later")
		}
		col, err := app.FindCollectionByNameOrId(staticLayoutColl)
		if err != nil {
			return bad(e, http.StatusServiceUnavailable, "layout disabled")
		}
		mu := staticLock(key)
		mu.Lock()
		defer mu.Unlock()
		st, err := loadLayoutState(app, key, e.Auth.Id)
		if err != nil {
			return bad(e, http.StatusServiceUnavailable, "layout disabled")
		}
		mod := isModOrSuper(e)
		if st.Status == "final" && !mod {
			return bad(e, http.StatusLocked, "the layout is final; ask a moderator to reopen it")
		}
		// optimistic lock per page: someone else saved since this editor loaded it
		cur := st.Pages[req.Page]
		curRev := ""
		if cur != nil {
			curRev = cur.Rev
		}
		if req.Base != curRev {
			return e.JSON(http.StatusConflict, map[string]any{"error": "changed by someone else", "current": cur})
		}
		rec := core.NewRecord(col)
		rec.Set("bundle", key)
		rec.Set("kind", "page")
		rec.Set("page", req.Page)
		if boxes != nil {
			rec.Set("boxes", boxes)
		}
		rec.Set("author", e.Auth.Id)
		if err := app.Save(rec); err != nil {
			return bad(e, http.StatusInternalServerError, "save failed")
		}
		st, err = loadLayoutState(app, key, e.Auth.Id)
		if err == nil {
			_, err = bakeStaticLayout(store, key, st)
		}
		if err != nil {
			log.Printf("static_layout: bake %s failed: %v", key, err)
			return bad(e, http.StatusInternalServerError, "bake failed")
		}
		if mod {
			logModAction(app, e, modAction{
				Action: "static.layout_edit", Target: key + ":" + strconv.Itoa(req.Page),
				After: boxes, Reversible: true, Note: "history in " + staticLayoutColl,
			})
		}
		return e.JSON(http.StatusOK, map[string]any{"rev": rec.Id, "boxes": boxes, "state": layoutStateJSON(app, st)})
	})

	// "looks right" (user) and final/reopen (moderator) share the append + bake path
	mark := func(e *core.RequestEvent, kind string) error {
		key := e.Request.PathValue("key")
		if !staticKeyRe.MatchString(key) {
			return bad(e, http.StatusBadRequest, "bad key")
		}
		if _, err := layoutPageSizes(store, key); err != nil {
			return bad(e, http.StatusNotFound, "no bundle")
		}
		col, err := app.FindCollectionByNameOrId(staticLayoutColl)
		if err != nil {
			return bad(e, http.StatusServiceUnavailable, "layout disabled")
		}
		mu := staticLock(key)
		mu.Lock()
		defer mu.Unlock()
		st, err := loadLayoutState(app, key, e.Auth.Id)
		if err != nil {
			return bad(e, http.StatusServiceUnavailable, "layout disabled")
		}
		skip := (kind == "ok" && (st.Mine || st.Status == "final")) ||
			(kind == "lock" && st.Status == "final") || (kind == "open" && st.Status != "final")
		if !skip {
			rec := core.NewRecord(col)
			rec.Set("bundle", key)
			rec.Set("kind", kind)
			rec.Set("author", e.Auth.Id)
			if err := app.Save(rec); err != nil {
				return bad(e, http.StatusInternalServerError, "save failed")
			}
			if st, err = loadLayoutState(app, key, e.Auth.Id); err == nil {
				_, err = bakeStaticLayout(store, key, st)
			}
			if err != nil {
				log.Printf("static_layout: bake %s failed: %v", key, err)
				return bad(e, http.StatusInternalServerError, "bake failed")
			}
			if kind != "ok" {
				logModAction(app, e, modAction{Action: "static.layout_" + kind, Target: key, Reversible: true})
			}
		}
		return e.JSON(http.StatusOK, layoutStateJSON(app, st))
	}

	se.Router.POST("/api/static/{key}/layout/ok", func(e *core.RequestEvent) error {
		if !isUser(e) {
			return bad(e, http.StatusUnauthorized, "log in first")
		}
		return mark(e, "ok")
	})

	se.Router.POST("/api/static/{key}/layout/state", func(e *core.RequestEvent) error {
		if e.Auth == nil || !isModOrSuper(e) {
			return bad(e, http.StatusForbidden, "moderators only")
		}
		var req struct {
			Final bool `json:"final"`
		}
		if err := json.NewDecoder(io.LimitReader(e.Request.Body, 1024)).Decode(&req); err != nil {
			return bad(e, http.StatusBadRequest, "bad json")
		}
		if req.Final {
			return mark(e, "lock")
		}
		return mark(e, "open")
	})
}
