// Review triage: one game per screen for the cloud moderator (/moderator/triage) and the owner's
// sorting page. A verdict is the existing data.review_flag (ready / junk / escalate) plus an optional
// cover, saved in one request. Nothing here publishes, rejects or deletes a game.
package main

import (
	"net/http"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/filesystem"
)

// Replaced covers are copied here: PocketBase deletes the old file of a single file field on save.
const triageOldCovers = "_review_old_covers/"

var triageReasons = map[string]bool{"duplicate": true, "not a game": true, "broken": true, "empty": true, "other": true}

func registerReviewTriage(app core.App) {
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		g := e.Router.Group("/api/triage")
		g.Bind(apis.RequireAuth())
		g.GET("/queue", requirePerm(permReview, func(c *core.RequestEvent) error { return triageQueue(app, c) }))
		g.GET("/item/{id}", requirePerm(permReview, func(c *core.RequestEvent) error { return triageItem(app, c) }))
		g.POST("/item/{id}", requirePerm(permReview, func(c *core.RequestEvent) error { return triageVerdict(app, c) }))
		g.GET("/flagged", requirePerm(permPerms, func(c *core.RequestEvent) error { return triageFlagged(app, c) }))
		registerShotRoutes(app, e, g)
		return e.Next()
	})
}

func triageStatic(r *core.Record, data map[string]any) bool {
	switch r.GetString("img_or_link") {
	case "img":
		return true
	case "link":
		return false
	}
	return data["static"] == true || data["kind"] == "static" || r.GetString("hosted_url") == ""
}

// "" = unknown.
func triageRating(r *core.Record) string {
	switch t := r.GetString("type"); t {
	case "SFW", "NSFW", "Ecchi", "Extreme":
		return t
	}
	if r.GetBool("nsfw") {
		return "NSFW"
	}
	return ""
}

func triageRatingIs(rating, want string) bool {
	switch want {
	case "sfw":
		return rating == "SFW" || rating == "Ecchi"
	case "nsfw":
		return rating == "NSFW" || rating == "Extreme"
	case "unknown":
		return rating == ""
	}
	return true
}

func triageTitle(r *core.Record) string {
	if t := r.GetString("title"); t != "" {
		return t
	}
	return r.GetString("slug")
}

func triageRecords(app core.App) ([]*core.Record, error) {
	recs, err := app.FindAllRecords(pqQueueCol, dbx.HashExp{"state": "awaiting_review"},
		dbx.NewExp(idNotTranslationLane))
	if err != nil {
		return nil, err
	}
	// community suggestions first, then oldest
	sort.SliceStable(recs, func(i, j int) bool {
		a, b := recs[i].GetString("submitted_by") != "", recs[j].GetString("submitted_by") != ""
		if a != b {
			return a
		}
		return recs[i].GetString("created") < recs[j].GetString("created")
	})
	return recs, nil
}

// GET ?type=static|interactive&rating=sfw|nsfw|unknown → ids still without a verdict.
func triageQueue(app core.App, c *core.RequestEvent) error {
	recs, err := triageRecords(app)
	if err != nil {
		return c.InternalServerError("list failed", err)
	}
	q := c.Request.URL.Query()
	kind, rating := q.Get("type"), q.Get("rating")
	ids := []string{}
	total := 0
	for _, r := range recs {
		data, _ := rwData(r)
		st := triageStatic(r, data)
		if (kind == "static" && !st) || (kind == "interactive" && st) || !triageRatingIs(triageRating(r), rating) {
			continue
		}
		total++
		if fl, ok := data["review_flag"].(map[string]any); !ok || len(fl) == 0 {
			ids = append(ids, r.Id)
		}
	}
	return c.JSON(http.StatusOK, map[string]any{"ids": ids, "done": total - len(ids), "total": total})
}

func triageItem(app core.App, c *core.RequestEvent) error {
	r, err := rwItem(app, c)
	if err != nil {
		return err
	}
	data, err := rwData(r)
	if err != nil {
		return c.InternalServerError("cannot read pipeline entry", err)
	}
	static := triageStatic(r, data)
	link := r.GetString("source_url")
	if link == "" {
		link = r.GetString("original_url")
	}
	if strings.HasPrefix(link, "local-static://") {
		link = ""
	}
	pages := []map[string]string{}
	names, previews := r.GetStringSlice("cyoa_pages"), r.GetStringSlice("cyoa_pages_preview")
	if static {
		for i, n := range names {
			p := map[string]string{"name": n}
			if len(previews) == len(names) {
				p["preview"] = previews[i]
			}
			pages = append(pages, p)
		}
	}
	_, coverEdited := data["cover_edit"].(map[string]any)
	return c.JSON(http.StatusOK, map[string]any{
		"id": r.Id, "updated": r.GetString("updated"), "state": r.GetString("state"),
		"title": triageTitle(r), "author": r.GetString("author"), "link": link,
		"rating": triageRating(r), "static": static, "pages": pages,
		"image": r.GetString("image"), "cover_edited": coverEdited,
		"play": r.GetString("hosted_url"), "dedup_note": r.GetString("dedup_note"),
		"flag": data["review_flag"],
	})
}

type triageErr struct{ msg string }

func (e triageErr) Error() string { return e.msg }

// POST multipart {kind, updated, reason, note, image?, image_base64?, page?}. Refused when the row
// left the queue, changed since it was shown, or carries someone else's verdict.
func triageVerdict(app core.App, c *core.RequestEvent) error {
	c.Request.Body = http.MaxBytesReader(c.Response, c.Request.Body, reviewCoverMax+reviewB64Max+64<<10)
	if err := c.Request.ParseMultipartForm(1 << 20); err != nil {
		return c.BadRequestError("invalid multipart form", err)
	}
	kind := c.Request.FormValue("kind")
	note := truncateRunes(strings.TrimSpace(c.Request.FormValue("note")), 2000)
	reason := c.Request.FormValue("reason")
	switch kind {
	case "ready":
		reason = ""
	case "junk":
		if !triageReasons[reason] {
			return c.BadRequestError("Pick a junk reason.", nil)
		}
	case "escalate":
		reason = ""
		if utf8.RuneCountInString(note) == 0 {
			return c.BadRequestError("Doubt needs a note.", nil)
		}
	default:
		return c.BadRequestError("kind must be ready, junk or escalate", nil)
	}
	var cover *filesystem.File
	b64 := ""
	if fhs := c.Request.MultipartForm.File["image"]; len(fhs) > 0 {
		if fhs[0].Size > reviewCoverMax {
			return c.BadRequestError("cover too large", nil)
		}
		f, err := filesystem.NewFileFromMultipart(fhs[0])
		if err != nil {
			return c.BadRequestError("invalid image", err)
		}
		cover = f
		b64 = c.Request.FormValue("image_base64")
		if len(b64) > reviewB64Max || (b64 != "" && !strings.HasPrefix(b64, "data:image/")) {
			b64 = ""
		}
	}

	id, seen, who := c.Request.PathValue("id"), c.Request.FormValue("updated"), rwActor(c)
	var flag map[string]any
	var before any
	err := app.RunInTransaction(func(tx core.App) error {
		r, err := tx.FindRecordById(pqQueueCol, id)
		if err != nil {
			return triageErr{"Game not found."}
		}
		if st := r.GetString("state"); st != "awaiting_review" {
			return triageErr{"Already decided: " + st + "."}
		}
		data, err := rwData(r)
		if err != nil {
			return err
		}
		if fl, ok := data["review_flag"].(map[string]any); ok && len(fl) > 0 && fl["by"] != who {
			by, _ := fl["by"].(string)
			return triageErr{"Already decided by " + by + "."}
		}
		if r.GetString("updated") != seen {
			return triageErr{"Game changed, reload it."}
		}
		before = data["review_flag"]
		now := time.Now().UTC().Format(time.RFC3339)
		flag = map[string]any{"kind": kind, "note": note, "by": who, "at": now}
		if reason != "" {
			flag["reason"] = reason
		}
		data["review_flag"] = flag
		if cover != nil {
			edit := map[string]any{"page": c.Request.FormValue("page"), "by": who, "at": now}
			if old := r.GetString("image"); old != "" {
				fsys, err := tx.NewFilesystem()
				if err != nil {
					return err
				}
				defer fsys.Close()
				key := triageOldCovers + r.Id + "/" + old
				if err := fsys.Copy(r.BaseFilesPath()+"/"+old, key); err != nil {
					return err // never replace a cover that could not be kept
				}
				edit["previous"] = key
			}
			data["cover_edit"] = edit
			r.Set("image", cover)
			if b64 != "" {
				r.Set("image_base64", b64)
			}
		}
		r.Set("data", data)
		return tx.Save(r)
	})
	if te, ok := err.(triageErr); ok {
		return c.Error(http.StatusConflict, te.msg, nil)
	}
	if err != nil {
		return c.InternalServerError("save failed", err)
	}
	shotDrop(app, id)
	text := rwFlagKinds[kind]
	if reason != "" {
		text += " (" + reason + ")"
	}
	if note != "" {
		text += ": " + note
	}
	logModAction(app, c, modAction{Action: "review.flag." + kind, Target: pqQueueCol + ":" + id,
		Before: before, After: flag, Note: note})
	postSystemNote(app, "review", id, noteAuthor(c), text)
	return c.JSON(http.StatusOK, map[string]any{"ok": true})
}

// Every game with a verdict, for the owner's page.
func triageFlagged(app core.App, c *core.RequestEvent) error {
	recs, err := triageRecords(app)
	if err != nil {
		return c.InternalServerError("list failed", err)
	}
	items := []map[string]any{}
	for _, r := range recs {
		data, _ := rwData(r)
		fl, ok := data["review_flag"].(map[string]any)
		if !ok || len(fl) == 0 {
			continue
		}
		_, marked := data["sol_markup"].(map[string]any)
		items = append(items, map[string]any{
			"id": r.Id, "title": triageTitle(r), "image": r.GetString("image"), "flag": fl,
			// same rule as the approve route: static games only once their cards are marked up
			"approvable": !triageStatic(r, data) || marked,
		})
	}
	return c.JSON(http.StatusOK, map[string]any{"items": items})
}
