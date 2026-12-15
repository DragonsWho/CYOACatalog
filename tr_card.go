// Translation release through the shared publication queue.
//
//  1. Publish on the desk (tr_publish) puts the translated copy on hosting; a project without a
//     catalogue card then gets a tr_card job: the worker rebuilds the original's queue row
//     (game_pipeline_state, awaiting_review) into the translation's card – title, description,
//     screenshot of the released copy, desk tags (desk.py card --apply).
//  2. A card built after a desk Publish goes to the drip queue by itself (trCardDone: approved).
//     The general review (/moderator/review) hides translation-lane rows, so nothing waits there.
//     An incomplete card, or one rebuilt with Prepare card, waits here (/translate/mod): edit
//     title/description/tags/cover, then Add to queue; Publish now is coordinator-only.
//  3. Whoever publishes the row (button or cron), pqAfterPublish links it back: tr_projects.game,
//     Fresh (games.original_release) and the original language as a variant of the card.

package main

import (
	"encoding/json"
	"log"
	"net/http"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/filesystem"
)

const (
	trActCard        = "tr.card.prepare"
	trActCardEdit    = "tr.card.edit"
	trActCardCover   = "tr.card.cover"
	trActCardPublish = "tr.card.publish"
	trActCardQueue   = "tr.card.queue"
	trActCardHide    = "tr.card.hide"
)

// pqAfterPublish: called by publishOne after the games record is saved (cron and buttons alike).
var pqAfterPublish []func(app core.App, q, game *core.Record)

// trCardRow: the queue row whose hosted_url is the project's released copy.
func (c trCtx) trCardRow(key string) (*core.Record, *trRelease) {
	rel := trLoadRelease(c.store, key)
	if rel == nil || rel.URL == "" {
		return nil, nil
	}
	base := strings.TrimSuffix(strings.TrimSuffix(rel.URL, "index.html"), "/")
	rows, err := c.app.FindRecordsByFilter(pqQueueCol, "hosted_url ~ {:u}", "-updated", 5, 0, dbx.Params{"u": base})
	if err != nil {
		return nil, rel
	}
	for _, r := range rows {
		if trSameGameURL(r.GetString("hosted_url"), rel.URL) {
			return r, rel
		}
	}
	return nil, rel
}

// enqueueCard: queue=true → once the worker has built the card, trCardDone puts it in the drip queue.
func (c trCtx) enqueueCard(key, by string, queue bool) (*core.Record, error) {
	return workerEnqueue(c.app, "tr_card", map[string]any{"key": key, "by": by, "queue": queue}, by, nil)
}

// trCardDone: a card built after a desk Publish → approved (drip queue), like Add to queue.
// A card without a screenshot, description or tags stays awaiting_review on /translate/mod.
func (c trCtx) trCardDone(job *core.Record) error {
	var p struct {
		Key   string `json:"key"`
		Queue bool   `json:"queue"`
	}
	if err := json.Unmarshal([]byte(job.GetString("payload")), &p); err != nil || !p.Queue || p.Key == "" {
		return nil
	}
	row, _ := c.trCardRow(p.Key)
	if row == nil || row.GetString("state") != "awaiting_review" {
		return nil
	}
	if row.GetString("image") == "" || row.GetString("description") == "" || len(row.GetStringSlice("tags")) == 0 {
		log.Printf("tr_card %s: card incomplete, left for /translate/mod", p.Key)
		return nil
	}
	if m := row.GetString("publish_mode"); m == "" || m == "skip" {
		row.Set("publish_mode", "create")
	}
	row.Set("state", "approved")
	row.Set("error", "")
	row.Set("attempts", 0)
	if err := c.app.Save(row); err != nil {
		return err
	}
	trNotifyCoordinator(c.app, "Translation card queued: "+row.GetString("title"), "after Publish on the desk", "/moderator/queue")
	return nil
}

// trLinkPublished: a freshly published queue row that is a desk release → link the card.
func (c trCtx) trLinkPublished(app core.App, q, game *core.Record) {
	projects, err := app.FindRecordsByFilter("tr_projects", "status = 'published'", "", 0, 0)
	if err != nil {
		return
	}
	for _, pr := range projects {
		rel := trLoadRelease(c.store, pr.GetString("key"))
		if rel == nil || !trSameGameURL(q.GetString("hosted_url"), rel.URL) {
			continue
		}
		if pr.GetString("game") != game.Id {
			pr.Set("game", game.Id)
			if err := app.Save(pr); err != nil {
				app.Logger().Error("tr card link: project", "key", pr.GetString("key"), "error", err.Error())
			}
		}
		if !game.GetBool("original_release") {
			game.Set("original_release", true) // Fresh: the queue has no `original` field
			_ = app.Save(game)
		}
		lang := pr.GetString("src_lang")
		if lang != "" && pr.GetString("play_url") != "" {
			v, err := app.FindFirstRecordByFilter("game_variants", "game = {:g} && language = {:l}",
				dbx.Params{"g": game.Id, "l": lang})
			if err != nil {
				if col, cerr := app.FindCollectionByNameOrId("game_variants"); cerr == nil {
					v = core.NewRecord(col)
					v.Set("game", game.Id)
					v.Set("language", lang)
				}
			}
			if v != nil {
				v.Set("img_or_link", "link")
				v.Set("iframe_url", pr.GetString("play_url"))
				if err := app.Save(v); err != nil {
					app.Logger().Error("tr card link: variant", "key", pr.GetString("key"), "error", err.Error())
				}
			}
		}
		purgeGamePage(app, game.Id)
		return
	}
}

func trCardJSON(app core.App, r *core.Record) map[string]any {
	if r == nil {
		return nil
	}
	tags := []string{}
	for _, id := range r.GetStringSlice("tags") {
		if t, err := app.FindRecordById("tags", id); err == nil {
			tags = append(tags, t.GetString("name"))
		}
	}
	return map[string]any{
		"id": r.Id, "state": r.GetString("state"), "title": r.GetString("title"),
		"description": r.GetString("description"), "tags": tags, "nsfw": r.GetBool("nsfw"),
		"has_image": r.GetString("image") != "", "hosted_url": r.GetString("hosted_url"),
		"game": r.GetString("game"), "updated": r.GetString("updated"), "error": r.GetString("error"),
	}
}

func registerTrCardRoutes(c trCtx, g trRouteGroup, wrap trWrap) {
	app := c.app
	pqAfterPublish = append(pqAfterPublish, c.trLinkPublished)
	workerDoneHooks["tr_card"] = func(app core.App, job *core.Record) error { return c.trCardDone(job) }

	modOnly := func(e *core.RequestEvent, role string) error {
		if !trIsMod(role) {
			return trErr(e, http.StatusForbidden, "translation moderators only")
		}
		return nil
	}
	project := func(e *core.RequestEvent) (*trProject, *core.Record, error) {
		p, err := c.project(e.Request.PathValue("key"))
		if err != nil {
			return nil, nil, trErr(e, http.StatusNotFound, "no such project")
		}
		row, _ := c.trCardRow(p.key())
		return p, row, nil
	}

	// Every project with a release: its card in the queue (or the catalogue card), recent card jobs.
	g.GET("/release", wrap(true, func(e *core.RequestEvent, role string) error {
		if err := modOnly(e, role); err != nil {
			return err
		}
		rows, err := app.FindRecordsByFilter("tr_projects", "status != 'archived'", "-updated", 0, 0)
		if err != nil {
			return trErr(e, http.StatusInternalServerError, "list failed")
		}
		jobs := map[string]map[string]any{}
		if workerReady(app) {
			if js, err := app.FindRecordsByFilter(workerCollection, "kind = 'tr_card' || kind = 'tr_publish' || kind = 'tr_wishes'", "-created", 60, 0); err == nil {
				for _, j := range js {
					var pl struct {
						Key string `json:"key"`
					}
					_ = json.Unmarshal([]byte(j.GetString("payload")), &pl)
					k := pl.Key + "/" + j.GetString("kind")
					if _, seen := jobs[k]; !seen && pl.Key != "" {
						jobs[k] = workerJobJSON(j, false)
					}
				}
			}
		}
		out := []map[string]any{}
		for _, r := range rows {
			key := r.GetString("key")
			p, err := c.project(key)
			if err != nil {
				continue
			}
			pr, _, _ := c.progress(p)
			it := map[string]any{
				"key": key, "title": r.GetString("title"), "status": r.GetString("status"),
				"src_lang": r.GetString("src_lang"), "dst_lang": r.GetString("dst_lang"),
				"game": r.GetString("game"), "progress": pr, "release": c.releaseInfo(p),
				"minor_open": trOpenMinorImages(app, key),
				"jobs":       map[string]any{"card": jobs[key+"/tr_card"], "publish": jobs[key+"/tr_publish"], "wishes": jobs[key+"/tr_wishes"]},
			}
			if r.GetString("status") == "published" && r.GetString("game") == "" {
				row, _ := c.trCardRow(key)
				it["card"] = trCardJSON(app, row)
			}
			out = append(out, it)
		}
		quota := map[string]any{}
		for a := range trModQuota {
			quota[a] = map[string]int{"left": trQuotaLeft(app, e, role, a), "per_day": trModQuotaOf(a)}
		}
		return e.JSON(http.StatusOK, map[string]any{"items": out, "quota": quota, "role": role, "workers_online": len(workersOnline())})
	}))

	// (Re)build the card from the released copy on the worker (description, screenshot, desk tags).
	g.POST("/release/{key}/prepare", wrap(true, func(e *core.RequestEvent, role string) error {
		if err := modOnly(e, role); err != nil {
			return err
		}
		p, row, err := project(e)
		if p == nil {
			return err
		}
		if p.status != "published" {
			return trErr(e, http.StatusConflict, "publish the translation on the desk first")
		}
		if row != nil && row.GetString("state") != "awaiting_review" && row.GetString("state") != "uploaded" {
			return trErr(e, http.StatusConflict, "the card is already "+row.GetString("state"))
		}
		job, err := c.enqueueCard(p.key(), trAuthorID(e), false)
		if err != nil {
			return trErr(e, http.StatusServiceUnavailable, err.Error())
		}
		trLog(app, e, trActCard, p.key(), nil, map[string]any{"job": job.Id}, false, "")
		return e.JSON(http.StatusOK, map[string]any{"job": workerJobJSON(job, false), "workers_online": len(workersOnline())})
	}))

	// No worker: turn the original's queue row into the translation's card right here. Keeps the
	// original's description and screenshot (same game, already English); takes the desk title,
	// the released copy and the desk tags. The moderator then edits it like a worker-made card.
	g.POST("/release/{key}/manual", wrap(true, func(e *core.RequestEvent, role string) error {
		if err := modOnly(e, role); err != nil {
			return err
		}
		p, row, err := project(e)
		if p == nil {
			return err
		}
		if p.status != "published" {
			return trErr(e, http.StatusConflict, "publish the translation on the desk first")
		}
		if row != nil {
			return trErr(e, http.StatusConflict, "the card already exists – edit it below")
		}
		rel := trLoadRelease(c.store, p.key())
		if rel == nil || rel.URL == "" {
			return trErr(e, http.StatusConflict, "no released copy yet: publish on the desk first")
		}
		orig := p.rec.GetString("play_url")
		var src *core.Record
		if orig != "" {
			base := strings.TrimSuffix(strings.TrimSuffix(orig, "index.html"), "/")
			rows, _ := app.FindRecordsByFilter(pqQueueCol, "hosted_url ~ {:u}", "-updated", 10, 0, dbx.Params{"u": base})
			for _, r := range rows {
				st := r.GetString("state")
				if trSameGameURL(r.GetString("hosted_url"), orig) && (st == "awaiting_review" || st == "uploaded") {
					src = r
					break
				}
			}
		}
		if src == nil {
			return trErr(e, http.StatusConflict, "the original game has no card waiting in review – ask the coordinator")
		}
		before := modSnapshot(src, "title", "hosted_url", "tags")
		srcLang := map[string]string{"ko": "korean", "ja": "japanese", "zh": "chinese", "ru": "russian"}[p.rec.GetString("src_lang")]
		ids := p.rec.GetStringSlice("tags")
		if len(ids) == 0 {
			ids = src.GetStringSlice("tags")
		}
		tags := []string{}
		if recs, err := app.FindRecordsByIds("tags", ids); err == nil {
			byID := map[string]*core.Record{}
			for _, t := range recs {
				byID[t.Id] = t
			}
			for _, id := range ids {
				t := byID[id]
				if t == nil {
					continue
				}
				n := strings.ToLower(t.GetString("name"))
				if n == "non-english" || (srcLang != "" && n == srcLang) || n == "translated" {
					continue
				}
				tags = append(tags, id)
			}
		}
		if tr, err := app.FindFirstRecordByFilter("tags", "name = 'Translated'"); err == nil {
			tags = append(tags, tr.Id)
		}
		title := strings.TrimSpace(p.rec.GetString("title"))
		if title == "" {
			title = src.GetString("title")
		}
		src.Set("title", title)
		src.Set("hosted_url", rel.URL)
		src.Set("tags", tags)
		src.Set("error", "")
		// the worker's state blob mirrors these; keep it in step so a later worker run sees the release
		var data map[string]any
		if raw := src.GetString("data"); raw != "" && json.Unmarshal([]byte(raw), &data) == nil {
			data["title"] = title
			data["hosted_url"] = rel.URL
			data["original"] = true
			src.Set("data", data)
		}
		if err := app.Save(src); err != nil {
			return trErr(e, http.StatusInternalServerError, "save failed: "+err.Error())
		}
		trLog(app, e, trActCard, pqQueueCol+":"+src.Id, before, modSnapshot(src, "title", "hosted_url", "tags"), true,
			"revert: put the old title / hosted_url / tags back on the queue row")
		return e.JSON(http.StatusOK, trCardJSON(app, src))
	}))

	g.GET("/release/{key}/cover", wrap(true, func(e *core.RequestEvent, role string) error {
		if err := modOnly(e, role); err != nil {
			return err
		}
		_, row, err := project(e)
		if row == nil {
			if err == nil {
				err = trErr(e, http.StatusNotFound, "no card yet")
			}
			return err
		}
		e.Request.SetPathValue("id", row.Id)
		return pqItemCover(app, e)
	}))

	// Edit the card before it goes out: title, description, tags (names), nsfw.
	g.POST("/release/{key}/card", wrap(true, func(e *core.RequestEvent, role string) error {
		if err := modOnly(e, role); err != nil {
			return err
		}
		_, row, err := project(e)
		if row == nil {
			if err == nil {
				err = trErr(e, http.StatusNotFound, "no card yet")
			}
			return err
		}
		if st := row.GetString("state"); st != "awaiting_review" && st != "approved" && st != "publish_failed" {
			return trErr(e, http.StatusConflict, "the card is "+st+": edit it on the game page")
		}
		var req struct {
			Title       *string   `json:"title"`
			Description *string   `json:"description"`
			Tags        *[]string `json:"tags"`
			NSFW        *bool     `json:"nsfw"`
		}
		if err := trDecode(e, 64<<10, &req); err != nil {
			return trErr(e, http.StatusBadRequest, "bad json")
		}
		before := modSnapshot(row, "title", "description", "tags", "nsfw")
		if req.Title != nil {
			t := strings.TrimSpace(*req.Title)
			if t == "" || len(t) > 200 {
				return trErr(e, http.StatusBadRequest, "title: 1..200 characters")
			}
			row.Set("title", t)
		}
		if req.Description != nil {
			if len(*req.Description) > 20000 {
				return trErr(e, http.StatusBadRequest, "description is too long")
			}
			row.Set("description", strings.TrimSpace(*req.Description))
		}
		if req.Tags != nil {
			ids := []string{}
			for _, n := range *req.Tags {
				t, err := app.FindFirstRecordByFilter("tags", "name = {:n}", dbx.Params{"n": strings.TrimSpace(n)})
				if err != nil {
					return trErr(e, http.StatusBadRequest, "unknown tag: "+n)
				}
				ids = append(ids, t.Id)
			}
			row.Set("tags", ids)
		}
		if req.NSFW != nil {
			row.Set("nsfw", *req.NSFW)
		}
		if err := app.Save(row); err != nil {
			return trErr(e, http.StatusInternalServerError, "save failed: "+err.Error())
		}
		trLog(app, e, trActCardEdit, pqQueueCol+":"+row.Id, before, modSnapshot(row, "title", "description", "tags", "nsfw"), true, "")
		return e.JSON(http.StatusOK, trCardJSON(app, row))
	}))

	// Replace the screenshot (WebP/PNG/JPEG up to 4 MB).
	g.POST("/release/{key}/cover", wrap(true, func(e *core.RequestEvent, role string) error {
		if err := modOnly(e, role); err != nil {
			return err
		}
		_, row, err := project(e)
		if row == nil {
			if err == nil {
				err = trErr(e, http.StatusNotFound, "no card yet")
			}
			return err
		}
		e.Request.Body = http.MaxBytesReader(e.Response, e.Request.Body, trMaxCoverBytes+64<<10)
		if err := e.Request.ParseMultipartForm(trMaxCoverBytes); err != nil {
			return trErr(e, http.StatusBadRequest, "picture is too big (up to 4 MB)")
		}
		fhs := e.Request.MultipartForm.File["file"]
		if len(fhs) == 0 {
			return trErr(e, http.StatusBadRequest, "no file")
		}
		ct := fhs[0].Header.Get("Content-Type")
		if ct != "image/webp" && ct != "image/png" && ct != "image/jpeg" {
			return trErr(e, http.StatusBadRequest, "WebP, PNG or JPEG only")
		}
		f, err := filesystem.NewFileFromMultipart(fhs[0])
		if err != nil {
			return trErr(e, http.StatusBadRequest, "bad picture")
		}
		before := map[string]any{"image": row.GetString("image")}
		row.Set("image", f)
		if err := app.Save(row); err != nil {
			return trErr(e, http.StatusInternalServerError, "save failed")
		}
		trLog(app, e, trActCardCover, pqQueueCol+":"+row.Id, before, map[string]any{"image": row.GetString("image")}, false,
			"the old file is gone; retake with Prepare card")
		return e.JSON(http.StatusOK, trCardJSON(app, row))
	}))

	// Publish now / Add to queue.
	g.POST("/release/{key}/publish", wrap(true, func(e *core.RequestEvent, role string) error {
		if err := modOnly(e, role); err != nil {
			return err
		}
		p, row, err := project(e)
		if row == nil {
			if err == nil {
				err = trErr(e, http.StatusNotFound, "no card yet – press Prepare card")
			}
			return err
		}
		if n := trOpenMinorImages(app, p.key()); n > 0 && role != trRoleCoordinator {
			return trErr(e, http.StatusConflict, "open picture report(s): the coordinator has to close them first")
		}
		var req struct {
			Mode string `json:"mode"` // now | queue
		}
		if err := trDecode(e, 1024, &req); err != nil || (req.Mode != "now" && req.Mode != "queue") {
			return trErr(e, http.StatusBadRequest, "mode: now or queue")
		}
		// Moderators release through the shared drip queue; only the coordinator skips it.
		if req.Mode == "now" && role != trRoleCoordinator && !hasPerm(e, permQueuePublish) {
			return trErr(e, http.StatusForbidden, "moderators add translations to the publication queue (Add to queue)")
		}
		st := row.GetString("state")
		if st != "awaiting_review" && st != "approved" && st != "publish_failed" {
			return trErr(e, http.StatusConflict, "the card is "+st)
		}
		if row.GetString("image") == "" || row.GetString("description") == "" || len(row.GetStringSlice("tags")) == 0 {
			return trErr(e, http.StatusConflict, "the card needs a screenshot, a description and tags")
		}
		before := modSnapshot(row, "state", "publish_mode", "game")
		if row.GetString("publish_mode") == "" || row.GetString("publish_mode") == "skip" {
			row.Set("publish_mode", "create")
		}
		row.Set("state", "approved")
		row.Set("error", "")
		row.Set("attempts", 0)
		if err := app.Save(row); err != nil {
			return trErr(e, http.StatusInternalServerError, "save failed")
		}
		if req.Mode == "queue" {
			trLog(app, e, trActCardQueue, pqQueueCol+":"+row.Id, before, modSnapshot(row, "state"), true, "revert: state back to awaiting_review")
			if role == trRoleModerator {
				trNotifyCoordinator(app, "Translation card queued: "+row.GetString("title"), "by "+e.Auth.GetString("username"), "/moderator/queue")
			}
			return e.JSON(http.StatusOK, map[string]any{"ok": true, "state": "approved"})
		}
		gameID, perr := pqPublishRowNow(app, row, "moderator")
		if perr != nil {
			return trErr(e, http.StatusInternalServerError, "publish failed: "+perr.Error())
		}
		trLog(app, e, trActCardPublish, pqQueueCol+":"+row.Id, before, map[string]any{"state": "published", "game": gameID}, true,
			"revert: Hide the card (games.hidden) from the moderator page")
		if role == trRoleModerator {
			trNotifyCoordinator(app, "Translation card published: "+row.GetString("title"), "by "+e.Auth.GetString("username"), "/game/"+gameID)
		}
		return e.JSON(http.StatusOK, map[string]any{"ok": true, "game": gameID})
	}))

	// Undo a release card: hide the catalogue card (archived; the hosted copy stays).
	g.POST("/release/{key}/hide", wrap(true, func(e *core.RequestEvent, role string) error {
		if err := modOnly(e, role); err != nil {
			return err
		}
		p, err := c.project(e.Request.PathValue("key"))
		if err != nil || p.rec.GetString("game") == "" {
			return trErr(e, http.StatusNotFound, "this translation has no catalogue card")
		}
		var req struct {
			Hidden bool `json:"hidden"`
		}
		_ = trDecode(e, 1024, &req)
		g, err := app.FindRecordById("games", p.rec.GetString("game"))
		if err != nil {
			return trErr(e, http.StatusNotFound, "card is gone")
		}
		before := modSnapshot(g, "hidden")
		g.Set("hidden", req.Hidden)
		if err := app.Save(g); err != nil {
			return trErr(e, http.StatusInternalServerError, "save failed")
		}
		purgeGamePage(app, g.Id)
		trLog(app, e, trActCardHide, g.Id, before, modSnapshot(g, "hidden"), true, "")
		return e.JSON(http.StatusOK, map[string]any{"ok": true, "hidden": req.Hidden})
	}))
}
