// Review workbench: the moderator-side tools of the pipeline review queue that the JSVM hook
// (pb_hooks/pipeline_review.pb.js) doesn't cover — static page editing, rework, split plans and
// per-item discussion threads (mod_notes, shared with mod tickets).
//
// Static games: pages ARE the content, so a moderator fixes order / cover / stray pages right here.
// Everything works on cyoa_pages_preview (480px, staged by s06b) — full pages are streamed only when
// the browser asks for one (cover crop). Tall-page cuts can't be done here (originals live on the
// pipeline box): the plan is stored in data.split_plan and the pipeline applies it
// (`pipeline.py splits`).
//
// data.static_pages (baked by s06b) = [{src, w, h}] parallel to cyoa_pages; src is the source page
// file name the pipeline cuts by. Edits keep it parallel and record data.page_edit so a later
// re-stage from local files can honour them.
package main

import (
	"encoding/json"
	"io"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/filesystem"
)

const (
	modNotesColl      = "mod_notes"
	modNoteMaxLen     = 4000
	reviewCoverMax    = 3 << 20
	reviewB64Max      = 20000
	reviewMaxCuts     = 200
	reviewReworkState = "uploaded"
)

// kind → capability for mod_notes.
var modNoteKinds = map[string]string{"review": permReview, "ticket": permTickets}

func registerReviewWorkbench(app core.App) {
	registerReviewTriage(app)
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		g := e.Router.Group("/api/review")
		g.Bind(apis.RequireAuth())
		g.GET("/overview", requirePerm(permReview, func(c *core.RequestEvent) error { return rwOverview(app, c) }))
		g.GET("/{id}/pages", requirePerm(permReview, func(c *core.RequestEvent) error { return rwPages(app, c) }))
		g.GET("/{id}/file/{name}", requirePerm(permReview, func(c *core.RequestEvent) error { return rwFile(app, c) }))
		g.POST("/{id}/pages", requirePerm(permReview, func(c *core.RequestEvent) error { return rwSetPages(app, c) }))
		g.POST("/{id}/cover", requirePerm(permReview, func(c *core.RequestEvent) error { return rwSetCover(app, c) }))
		g.POST("/{id}/split", requirePerm(permReview, func(c *core.RequestEvent) error { return rwSplit(app, c) }))
		g.POST("/{id}/rework", requirePerm(permReview, func(c *core.RequestEvent) error { return rwRework(app, c) }))
		g.POST("/{id}/flag", requirePerm(permReview, func(c *core.RequestEvent) error { return rwFlag(app, c) }))

		n := e.Router.Group("/api/mod-notes")
		n.Bind(apis.RequireAuth())
		n.GET("", func(c *core.RequestEvent) error { return modNotesList(app, c) })
		n.GET("/counts", func(c *core.RequestEvent) error { return modNotesCounts(app, c) })
		n.POST("", func(c *core.RequestEvent) error { return modNotesCreate(app, c) })
		n.DELETE("/{id}", func(c *core.RequestEvent) error { return modNotesDelete(app, c) })
		return e.Next()
	})
}

// ── helpers ──────────────────────────────────────────────────────────────────

func rwData(rec *core.Record) (map[string]any, error) {
	out := map[string]any{}
	raw, err := json.Marshal(rec.Get("data"))
	if err != nil {
		return nil, err
	}
	if len(raw) == 0 || string(raw) == "null" {
		return out, nil
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	return out, nil
}

type rwStaticPage struct {
	Src string `json:"src"`
	W   int    `json:"w"`
	H   int    `json:"h"`
}

func rwStaticPages(data map[string]any) []rwStaticPage {
	var out []rwStaticPage
	raw, _ := json.Marshal(data["static_pages"])
	_ = json.Unmarshal(raw, &out)
	return out
}

func rwItem(app core.App, c *core.RequestEvent, states ...string) (*core.Record, error) {
	rec, err := app.FindRecordById(pqQueueCol, c.Request.PathValue("id"))
	if err != nil {
		return nil, c.NotFoundError("review item not found", err)
	}
	if len(states) > 0 {
		st := rec.GetString("state")
		ok := false
		for _, s := range states {
			ok = ok || s == st
		}
		if !ok {
			return nil, c.BadRequestError("item is in state "+st, nil)
		}
	}
	return rec, nil
}

// noteAuthor: users id for the relation; superuser tokens (our automation) post authorless notes.
func noteAuthor(c *core.RequestEvent) string {
	if c.Auth != nil && c.Auth.Collection() != nil && c.Auth.Collection().Name == "users" {
		return c.Auth.Id
	}
	return ""
}

func rwActor(c *core.RequestEvent) string {
	if n := c.Auth.GetString("username"); n != "" {
		return n
	}
	return c.Auth.Id
}

// postSystemNote records an action in the item's thread so the discussion shows what happened.
func postSystemNote(app core.App, kind, target, authorID, text string) {
	coll, err := app.FindCollectionByNameOrId(modNotesColl)
	if err != nil {
		return // collection not installed yet — actions still work
	}
	n := core.NewRecord(coll)
	n.Set("kind", kind)
	n.Set("target", target)
	n.Set("author", authorID)
	n.Set("text", truncateRunes(text, modNoteMaxLen))
	_ = app.Save(n)
}

func truncateRunes(s string, max int) string {
	if utf8.RuneCountInString(s) <= max {
		return s
	}
	r := []rune(s)
	return string(r[:max])
}

// ── overview: light per-item facts for filters/badges (the heavy list stays in JSVM) ──────────────

type rwOverviewItem struct {
	ID         string         `json:"id"`
	Slug       string         `json:"slug"`
	Title      string         `json:"title"`
	Author     string         `json:"author"`
	State      string         `json:"state"`
	Kind       string         `json:"kind"` // img | link
	Pages      int            `json:"pages"`
	Previews   int            `json:"previews"`
	Created    string         `json:"created"`
	Rework     map[string]any `json:"rework,omitempty"`
	SplitPlan  bool           `json:"split_plan"`
	Version    string         `json:"version,omitempty"`
	ArchiveDir string         `json:"archive_dir,omitempty"`
	// data.sol_markup {at, pages, cards, model}: card markup v3 done on the laptop (sol_shift.py)
	Markup map[string]any `json:"markup,omitempty"`
	// data.review_flag {kind, note, by, at}: a moderator's verdict short of approve/reject (rwFlag)
	Flag map[string]any `json:"flag,omitempty"`
}

func rwOverview(app core.App, c *core.RequestEvent) error {
	recs, err := app.FindAllRecords(pqQueueCol, dbx.In("state", "awaiting_review", "awaiting_split"),
		dbx.NewExp(idNotTranslationLane))
	if err != nil {
		return c.InternalServerError("list failed", err)
	}
	items := make([]rwOverviewItem, 0, len(recs))
	for _, r := range recs {
		data, _ := rwData(r)
		it := rwOverviewItem{
			ID: r.Id, Slug: r.GetString("slug"), Title: r.GetString("title"),
			Author: r.GetString("author"), State: r.GetString("state"),
			Kind: r.GetString("img_or_link"), Pages: len(r.GetStringSlice("cyoa_pages")),
			Previews: len(r.GetStringSlice("cyoa_pages_preview")),
			Created:  r.GetDateTime("created").String(),
		}
		if data != nil {
			if rw, ok := data["rework"].(map[string]any); ok {
				it.Rework = rw
			}
			if sp, ok := data["split_plan"].(map[string]any); ok && len(sp) > 0 {
				it.SplitPlan = true
			}
			if mk, ok := data["sol_markup"].(map[string]any); ok {
				it.Markup = mk
			}
			if fl, ok := data["review_flag"].(map[string]any); ok && len(fl) > 0 {
				it.Flag = fl
			}
			if si, ok := data["static_info"].(map[string]any); ok {
				it.Version, _ = si["version"].(string)
				it.ArchiveDir, _ = si["dir"].(string)
			}
			if it.Kind == "" && (data["static"] == true || data["kind"] == "static") {
				it.Kind = "img"
			}
		}
		if it.Kind == "" && it.State == "awaiting_split" {
			it.Kind = "img"
		}
		items = append(items, it)
	}
	return c.JSON(http.StatusOK, map[string]any{"items": items})
}

// ── pages ────────────────────────────────────────────────────────────────────

type rwPage struct {
	Name    string `json:"name"`
	Preview string `json:"preview"`
	Src     string `json:"src"`
	W       int    `json:"w"`
	H       int    `json:"h"`
}

func rwPages(app core.App, c *core.RequestEvent) error {
	rec, err := rwItem(app, c)
	if err != nil {
		return err
	}
	data, _ := rwData(rec)
	pages := rec.GetStringSlice("cyoa_pages")
	previews := rec.GetStringSlice("cyoa_pages_preview")
	meta := rwStaticPages(data)
	out := []rwPage{}
	// awaiting_split: nothing is staged as cyoa_pages yet — previews of the source pages only.
	n := len(pages)
	if n == 0 {
		n = len(previews)
	}
	for i := 0; i < n; i++ {
		p := rwPage{}
		if i < len(pages) {
			p.Name = pages[i]
		}
		if len(previews) == n || len(pages) == 0 {
			p.Preview = previews[i]
		}
		if len(meta) == n {
			p.Src, p.W, p.H = meta[i].Src, meta[i].W, meta[i].H
		}
		out = append(out, p)
	}
	plan := map[string]any{}
	if sp, ok := data["split_plan"].(map[string]any); ok {
		plan = sp
	}
	return c.JSON(http.StatusOK, map[string]any{
		"state": rec.GetString("state"), "cover": rec.GetString("image"),
		"pages": out, "split_plan": plan, "page_edit": data["page_edit"],
	})
}

func rwFile(app core.App, c *core.RequestEvent) error {
	rec, err := rwItem(app, c)
	if err != nil {
		return err
	}
	name := c.Request.PathValue("name")
	known := name != "" && name == rec.GetString("image")
	for _, f := range []string{"cyoa_pages", "cyoa_pages_preview"} {
		for _, n := range rec.GetStringSlice(f) {
			known = known || n == name
		}
	}
	if !known {
		return c.NotFoundError("file not found", nil)
	}
	fsys, err := app.NewFilesystem()
	if err != nil {
		return c.InternalServerError("storage unavailable", err)
	}
	defer fsys.Close()
	r, err := fsys.GetReader(rec.BaseFilesPath() + "/" + name)
	if err != nil {
		return c.NotFoundError("file missing", err)
	}
	defer r.Close()
	ct := "image/webp"
	low := strings.ToLower(name)
	switch {
	case strings.HasSuffix(low, ".png"):
		ct = "image/png"
	case strings.HasSuffix(low, ".jpg"), strings.HasSuffix(low, ".jpeg"):
		ct = "image/jpeg"
	case strings.HasSuffix(low, ".avif"):
		ct = "image/avif"
	case strings.HasSuffix(low, ".gif"):
		ct = "image/gif"
	}
	c.Response.Header().Set("Content-Type", ct)
	// PB file names carry a random suffix → a name never changes content.
	c.Response.Header().Set("Cache-Control", "private, max-age=86400")
	c.Response.WriteHeader(http.StatusOK)
	_, err = io.Copy(c.Response, r)
	return err
}

// POST {order: [page file names]} — a permutation of cyoa_pages, possibly with pages left out
// (= removed). Previews and data.static_pages follow the same order.
func rwSetPages(app core.App, c *core.RequestEvent) error {
	rec, err := rwItem(app, c, "awaiting_review")
	if err != nil {
		return err
	}
	var body struct {
		Order []string `json:"order"`
	}
	if err := c.BindBody(&body); err != nil || len(body.Order) == 0 {
		return c.BadRequestError("order must list at least one page", err)
	}
	pages := rec.GetStringSlice("cyoa_pages")
	previews := rec.GetStringSlice("cyoa_pages_preview")
	data, err := rwData(rec)
	if err != nil {
		return c.InternalServerError("cannot read pipeline entry", err)
	}
	meta := rwStaticPages(data)
	idx := map[string]int{}
	for i, p := range pages {
		idx[p] = i
	}
	seen := map[string]bool{}
	newPages := make([]string, 0, len(body.Order))
	var newPrev []string
	var newMeta []rwStaticPage
	keepPrev := len(previews) == len(pages)
	keepMeta := len(meta) == len(pages)
	for _, name := range body.Order {
		i, ok := idx[name]
		if !ok || seen[name] {
			return c.BadRequestError("unknown or repeated page: "+name, nil)
		}
		seen[name] = true
		newPages = append(newPages, name)
		if keepPrev {
			newPrev = append(newPrev, previews[i])
		}
		if keepMeta {
			newMeta = append(newMeta, meta[i])
		}
	}
	var removedSrc []string
	for i, p := range pages {
		if !seen[p] && keepMeta {
			removedSrc = append(removedSrc, meta[i].Src)
		}
	}
	before := map[string]any{"cyoa_pages": pages}
	rec.Set("cyoa_pages", newPages) // names left out are deleted from storage on save
	if keepPrev {
		rec.Set("cyoa_pages_preview", newPrev)
	}
	if keepMeta {
		data["static_pages"] = newMeta
		order := make([]string, 0, len(newMeta))
		for _, m := range newMeta {
			order = append(order, m.Src)
		}
		pe, _ := data["page_edit"].(map[string]any)
		if pe == nil {
			pe = map[string]any{}
		}
		prevRemoved, _ := pe["removed"].([]any)
		for _, r := range prevRemoved {
			if s, ok := r.(string); ok {
				removedSrc = append(removedSrc, s)
			}
		}
		pe["order"] = order
		pe["removed"] = removedSrc
		pe["by"] = rwActor(c)
		pe["at"] = time.Now().UTC().Format(time.RFC3339)
		data["page_edit"] = pe
		rec.Set("data", data)
	}
	if err := app.Save(rec); err != nil {
		return c.InternalServerError("save failed", err)
	}
	logModAction(app, c, modAction{Action: "review.pages", Target: pqQueueCol + ":" + rec.Id,
		Before: before, After: map[string]any{"cyoa_pages": newPages}})
	msg := "Pages reordered"
	if len(newPages) < len(pages) {
		msg = "Pages edited: " + strconv.Itoa(len(pages)-len(newPages)) + " removed"
	}
	postSystemNote(app, "review", rec.Id, noteAuthor(c), "⚙ "+msg)
	return rwPages(app, c)
}

// POST multipart: image (webp/jpeg, cropped + encoded in the browser from ONE full page),
// image_base64 (blur placeholder), page (file name it was cut from, informational).
func rwSetCover(app core.App, c *core.RequestEvent) error {
	rec, err := rwItem(app, c, "awaiting_review")
	if err != nil {
		return err
	}
	c.Request.Body = http.MaxBytesReader(c.Response, c.Request.Body, reviewCoverMax+reviewB64Max+64<<10)
	if err := c.Request.ParseMultipartForm(1 << 20); err != nil {
		return c.BadRequestError("invalid multipart form", err)
	}
	fhs := c.Request.MultipartForm.File["image"]
	if len(fhs) == 0 {
		return c.BadRequestError("image is required", nil)
	}
	if fhs[0].Size > reviewCoverMax {
		return c.BadRequestError("cover too large", nil)
	}
	f, err := filesystem.NewFileFromMultipart(fhs[0])
	if err != nil {
		return c.BadRequestError("invalid image", err)
	}
	b64 := c.Request.FormValue("image_base64")
	if len(b64) > reviewB64Max || (b64 != "" && !strings.HasPrefix(b64, "data:image/")) {
		b64 = ""
	}
	before := map[string]any{"image": rec.GetString("image")}
	rec.Set("image", f)
	if b64 != "" {
		rec.Set("image_base64", b64)
	}
	if data, derr := rwData(rec); derr == nil {
		data["cover_edit"] = map[string]any{"page": c.Request.FormValue("page"), "by": rwActor(c),
			"at": time.Now().UTC().Format(time.RFC3339)}
		rec.Set("data", data)
	}
	if err := app.Save(rec); err != nil {
		return c.InternalServerError("save failed", err)
	}
	logModAction(app, c, modAction{Action: "review.cover", Target: pqQueueCol + ":" + rec.Id,
		Before: before, After: map[string]any{"image": rec.GetString("image")}})
	postSystemNote(app, "review", rec.Id, noteAuthor(c), "⚙ Cover replaced")
	return c.JSON(http.StatusOK, map[string]any{"ok": true, "image": rec.GetString("image")})
}

// sendToRework parks an awaiting_review item for the pipeline: state=uploaded + error (the worker
// skips entries with an error) + data.needs_rework. Reject is final; this is not.
func sendToRework(rec *core.Record, data map[string]any, note, who string) {
	errText := "rework: " + note
	data["state"] = reviewReworkState
	data["error"] = errText
	data["needs_rework"] = true
	data["rework"] = map[string]any{"note": note, "by": who, "at": time.Now().UTC().Format(time.RFC3339)}
	rec.Set("data", data)
	rec.Set("state", reviewReworkState)
	rec.Set("error", errText)
}

func rwRework(app core.App, c *core.RequestEvent) error {
	rec, err := rwItem(app, c, "awaiting_review")
	if err != nil {
		return err
	}
	var body struct {
		Note string `json:"note"`
	}
	_ = c.BindBody(&body)
	note := truncateRunes(strings.TrimSpace(body.Note), 2000)
	if note == "" {
		return c.BadRequestError("rework needs a note: what is wrong", nil)
	}
	data, err := rwData(rec)
	if err != nil {
		return c.InternalServerError("cannot read pipeline entry", err)
	}
	sendToRework(rec, data, note, rwActor(c))
	rec.Set("moderator_note", note)
	if err := app.Save(rec); err != nil {
		return c.InternalServerError("save failed", err)
	}
	logModAction(app, c, modAction{Action: "review.rework", Target: pqQueueCol + ":" + rec.Id,
		After: map[string]any{"state": reviewReworkState}, Note: note})
	postSystemNote(app, "review", rec.Id, noteAuthor(c), "↺ Sent to rework: "+note)
	return c.JSON(http.StatusOK, map[string]any{"ok": true, "state": reviewReworkState})
}

// Review flags: a moderator's verdict short of approve/reject. The row stays awaiting_review and
// leaves the one-game-at-a-time stream; the full list (owner) filters by flag and decides.
//
//	junk     – "probably not worth publishing": an agent double-checks, the owner has the last word
//	escalate – "comment and pass it up": needs someone with more say (note required)
//	ready    – checked and fine, but a static game waits for card markup before it may be approved
//	clear    – remove the flag (back to the stream)
var rwFlagKinds = map[string]string{"junk": "🗑 Marked as probable junk", "escalate": "⬆ Passed up",
	"ready": "✓ Checked, waits for card markup"}

func rwFlag(app core.App, c *core.RequestEvent) error {
	rec, err := rwItem(app, c, "awaiting_review")
	if err != nil {
		return err
	}
	var body struct {
		Kind string `json:"kind"`
		Note string `json:"note"`
	}
	if err := c.BindBody(&body); err != nil {
		return c.BadRequestError("invalid body", err)
	}
	note := truncateRunes(strings.TrimSpace(body.Note), 2000)
	label, known := rwFlagKinds[body.Kind]
	if !known && body.Kind != "clear" {
		return c.BadRequestError("kind must be junk, escalate, ready or clear", nil)
	}
	if body.Kind == "escalate" && note == "" {
		return c.BadRequestError("passing a game up needs a comment: what is the question", nil)
	}
	data, err := rwData(rec)
	if err != nil {
		return c.InternalServerError("cannot read pipeline entry", err)
	}
	before := data["review_flag"]
	text := ""
	if body.Kind == "clear" {
		delete(data, "review_flag")
		text = "Flag removed"
	} else {
		data["review_flag"] = map[string]any{"kind": body.Kind, "note": note, "by": rwActor(c),
			"at": time.Now().UTC().Format(time.RFC3339)}
		text = label
	}
	if note != "" {
		text += ": " + note
	}
	rec.Set("data", data)
	if err := app.Save(rec); err != nil {
		return c.InternalServerError("save failed", err)
	}
	logModAction(app, c, modAction{Action: "review.flag." + body.Kind, Target: pqQueueCol + ":" + rec.Id,
		Before: before, After: data["review_flag"], Note: note})
	postSystemNote(app, "review", rec.Id, noteAuthor(c), text)
	return c.JSON(http.StatusOK, map[string]any{"ok": true, "flag": data["review_flag"]})
}

// POST {plan: {"<src page name>": [y, ...] (source pixels)}, note} → data.split_plan. From review the
// item also goes to rework (the pipeline re-cuts and re-stages); an awaiting_split item stays parked
// until the pipeline applies the plan.
func rwSplit(app core.App, c *core.RequestEvent) error {
	rec, err := rwItem(app, c, "awaiting_review", "awaiting_split")
	if err != nil {
		return err
	}
	var body struct {
		Plan map[string][]int `json:"plan"`
		Note string           `json:"note"`
	}
	if err := c.BindBody(&body); err != nil {
		return c.BadRequestError("invalid body", err)
	}
	data, err := rwData(rec)
	if err != nil {
		return c.InternalServerError("cannot read pipeline entry", err)
	}
	known := map[string]int{}
	for _, m := range rwStaticPages(data) {
		known[m.Src] = m.H
	}
	plan := map[string]any{}
	total := 0
	for src, cuts := range body.Plan {
		h, ok := known[src]
		if !ok {
			return c.BadRequestError("unknown page: "+src, nil)
		}
		clean := []int{}
		seen := map[int]bool{}
		for _, y := range cuts {
			if y > 0 && (h == 0 || y < h) && !seen[y] {
				seen[y] = true
				clean = append(clean, y)
			}
		}
		sort.Ints(clean)
		if len(clean) > 0 {
			plan[src] = clean
			total += len(clean)
		}
	}
	if total == 0 || total > reviewMaxCuts {
		return c.BadRequestError("plan must have 1.."+strconv.Itoa(reviewMaxCuts)+" cuts", nil)
	}
	data["split_plan"] = plan
	note := truncateRunes(strings.TrimSpace(body.Note), 1500)
	summary := "✂ Split plan: " + strconv.Itoa(total) + " cut(s) on " + strconv.Itoa(len(plan)) + " page(s)"
	if note != "" {
		summary += " — " + note
	}
	if rec.GetString("state") == "awaiting_review" {
		sendToRework(rec, data, strings.TrimPrefix(summary, "✂ "), rwActor(c))
	} else {
		rec.Set("data", data)
	}
	if err := app.Save(rec); err != nil {
		return c.InternalServerError("save failed", err)
	}
	logModAction(app, c, modAction{Action: "review.split", Target: pqQueueCol + ":" + rec.Id,
		After: map[string]any{"split_plan": plan}, Note: note})
	postSystemNote(app, "review", rec.Id, noteAuthor(c), summary)
	return c.JSON(http.StatusOK, map[string]any{"ok": true, "state": rec.GetString("state"), "split_plan": plan})
}

// ── mod_notes: threads for review items and tickets ──────────────────────────

type modNoteRow struct {
	ID         string `db:"id" json:"id"`
	Kind       string `db:"kind" json:"kind"`
	Target     string `db:"target" json:"target"`
	Author     string `db:"author" json:"author"`
	AuthorName string `db:"author_name" json:"author_name"`
	Text       string `db:"text" json:"text"`
	Created    string `db:"created" json:"created"`
}

func modNoteKindAllowed(c *core.RequestEvent, kind string) (bool, error) {
	perm, ok := modNoteKinds[kind]
	if !ok {
		return false, c.BadRequestError("unknown kind", nil)
	}
	if !hasPerm(c, perm) {
		return false, c.ForbiddenError("no \""+perm+"\" permission", nil)
	}
	return true, nil
}

func modNotesList(app core.App, c *core.RequestEvent) error {
	kind, target := c.Request.URL.Query().Get("kind"), c.Request.URL.Query().Get("target")
	if ok, err := modNoteKindAllowed(c, kind); !ok {
		return err
	}
	if target == "" {
		return c.BadRequestError("target is required", nil)
	}
	rows := []modNoteRow{}
	err := app.DB().NewQuery(`SELECT n.id, n.kind, n.target, n.author, n.text, n.created,
		COALESCE(NULLIF(u.username, ''), NULLIF(u.name, ''), 'system') AS author_name
		FROM mod_notes n LEFT JOIN users u ON u.id = n.author
		WHERE n.kind = {:k} AND n.target = {:t} ORDER BY n.created ASC LIMIT 500`).
		Bind(dbx.Params{"k": kind, "t": target}).All(&rows)
	if err != nil {
		return c.InternalServerError("list failed", err)
	}
	return c.JSON(http.StatusOK, map[string]any{"items": rows})
}

type modNoteCount struct {
	Target     string `db:"target" json:"-"`
	N          int    `db:"n" json:"n"`
	Last       string `db:"last" json:"last"`
	LastAuthor string `db:"last_author" json:"last_author"`
	LastText   string `db:"last_text" json:"last_text"`
}

func modNotesCounts(app core.App, c *core.RequestEvent) error {
	kind := c.Request.URL.Query().Get("kind")
	if ok, err := modNoteKindAllowed(c, kind); !ok {
		return err
	}
	rows := []modNoteCount{}
	err := app.DB().NewQuery(`SELECT n.target, COUNT(*) AS n, MAX(n.created) AS last,
		(SELECT COALESCE(NULLIF(u.username, ''), NULLIF(u.name, ''), 'system') FROM mod_notes m LEFT JOIN users u ON u.id = m.author
		  WHERE m.kind = n.kind AND m.target = n.target ORDER BY m.created DESC LIMIT 1) AS last_author,
		(SELECT m.text FROM mod_notes m WHERE m.kind = n.kind AND m.target = n.target
		  ORDER BY m.created DESC LIMIT 1) AS last_text
		FROM mod_notes n WHERE n.kind = {:k} GROUP BY n.target`).
		Bind(dbx.Params{"k": kind}).All(&rows)
	if err != nil {
		return c.InternalServerError("counts failed", err)
	}
	out := map[string]modNoteCount{}
	for _, r := range rows {
		r.LastText = truncateRunes(r.LastText, 140)
		out[r.Target] = r
	}
	return c.JSON(http.StatusOK, map[string]any{"counts": out})
}

func modNotesCreate(app core.App, c *core.RequestEvent) error {
	var body struct {
		Kind   string `json:"kind"`
		Target string `json:"target"`
		Text   string `json:"text"`
	}
	if err := c.BindBody(&body); err != nil {
		return c.BadRequestError("invalid body", err)
	}
	if ok, err := modNoteKindAllowed(c, body.Kind); !ok {
		return err
	}
	text := strings.TrimSpace(body.Text)
	if text == "" || body.Target == "" {
		return c.BadRequestError("text and target are required", nil)
	}
	if utf8.RuneCountInString(text) > modNoteMaxLen {
		return c.BadRequestError("note too long", nil)
	}
	targetColl := pqQueueCol
	if body.Kind == "ticket" {
		targetColl = "mod_requests"
	}
	if _, err := app.FindRecordById(targetColl, body.Target); err != nil {
		return c.NotFoundError("target not found", err)
	}
	coll, err := app.FindCollectionByNameOrId(modNotesColl)
	if err != nil {
		return c.InternalServerError("mod_notes collection missing", err)
	}
	n := core.NewRecord(coll)
	n.Set("kind", body.Kind)
	n.Set("target", body.Target)
	n.Set("author", noteAuthor(c))
	n.Set("text", text)
	if err := app.Save(n); err != nil {
		return c.InternalServerError("save failed", err)
	}
	return c.JSON(http.StatusOK, modNoteRow{ID: n.Id, Kind: body.Kind, Target: body.Target,
		Author: noteAuthor(c), AuthorName: rwActor(c), Text: text, Created: n.GetDateTime("created").String()})
}

// Own notes only (an owner with "*" may delete any).
func modNotesDelete(app core.App, c *core.RequestEvent) error {
	n, err := app.FindRecordById(modNotesColl, c.Request.PathValue("id"))
	if err != nil {
		return c.NotFoundError("note not found", err)
	}
	if ok, err := modNoteKindAllowed(c, n.GetString("kind")); !ok {
		return err
	}
	if n.GetString("author") != noteAuthor(c) && !hasPerm(c, permPerms) {
		return c.ForbiddenError("only your own notes", nil)
	}
	if err := app.Delete(n); err != nil {
		return c.InternalServerError("delete failed", err)
	}
	return c.JSON(http.StatusOK, map[string]any{"ok": true})
}
