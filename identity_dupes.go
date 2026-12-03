// Duplicates tab (/moderator/dupes): everything the identity system decided on its own, waiting for
// a human look. Nothing here is final until a moderator confirms; "not a duplicate" undoes it.
//
// Two sources, one list:
//   - queue rows with data.identity.status = pending: the publish guard (identity_guard.go) or the
//     pipeline's identity tool parked them (state=duplicate) or turned them into an update of an
//     existing card. data.identity.undo holds the fields to put back.
//   - identity_findings rows (pb_scripts/2026-11-28_identity_findings.py): catalogue cards merged on
//     the pipeline box. Undo needs the merge journal there, so "not a duplicate" only marks the row
//     revert_requested; the identity tool rolls back and sets reverted.
package main

import (
	"encoding/json"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
)

const identityFindingsCol = "identity_findings"

func registerIdentityDupes(app core.App) {
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		g := e.Router.Group("/api/review/dupes")
		g.Bind(apis.RequireAuth())
		g.GET("", requirePerm(permReview, func(c *core.RequestEvent) error { return idDupesList(app, c) }))
		g.POST("/{kind}/{id}/{action}", requirePerm(permReview, func(c *core.RequestEvent) error { return idDupesDecide(app, c) }))
		return e.Next()
	})
}

type idSide struct {
	ID     string   `json:"id"`
	Title  string   `json:"title"`
	Author string   `json:"author,omitempty"`
	Kind   string   `json:"kind,omitempty"` // img | link
	State  string   `json:"state,omitempty"`
	Slug   string   `json:"slug,omitempty"`
	Hidden bool     `json:"hidden,omitempty"`
	Link   string   `json:"link,omitempty"`
	Thumbs []string `json:"thumbs,omitempty"`
	// Queue files are superuser-only: the browser fetches them through /api/review/{id}/file/{name}
	// with its auth header. Catalogue files are public URLs.
	Private bool `json:"private,omitempty"`
}

type idDupe struct {
	Kind       string  `json:"kind"` // queue | catalog
	ID         string  `json:"id"`
	Status     string  `json:"status"`
	Relation   string  `json:"relation"`
	Action     string  `json:"action,omitempty"`
	By         string  `json:"by,omitempty"`
	Confidence float64 `json:"confidence,omitempty"`
	Evidence   string  `json:"evidence,omitempty"`
	At         string  `json:"at"`
	DecidedBy  string  `json:"decided_by,omitempty"`
	Subject    idSide  `json:"subject"`
	Target     *idSide `json:"target,omitempty"`
}

func idGameSide(app core.App, id string) *idSide {
	if id == "" {
		return nil
	}
	g, err := app.FindRecordById(pqGamesCol, id)
	if err != nil {
		return &idSide{ID: id, Title: "(card not found)"}
	}
	s := &idSide{ID: g.Id, Title: g.GetString("title"), Kind: g.GetString("img_or_link"),
		Slug: g.GetString("slug"), Hidden: g.GetBool("hidden")}
	ref := s.Slug
	if ref == "" {
		ref = g.Id
	}
	s.Link = "/game/" + ref
	base := "/api/files/" + g.Collection().Id + "/" + g.Id + "/"
	for _, t := range idThumbs(s.Kind, g.GetString("image"), g.GetStringSlice("cyoa_pages_preview"), g.GetStringSlice("cyoa_pages"), "?thumb=480x0") {
		s.Thumbs = append(s.Thumbs, base+t)
	}
	return s
}

func idQueueSide(r *core.Record) idSide {
	s := idSide{ID: r.Id, Title: r.GetString("title"), Author: r.GetString("author"),
		Kind: r.GetString("img_or_link"), State: r.GetString("state"), Link: r.GetString("hosted_url"), Private: true}
	s.Thumbs = idThumbs(s.Kind, r.GetString("image"), r.GetStringSlice("cyoa_pages_preview"), r.GetStringSlice("cyoa_pages"), "")
	return s
}

// idQueueTarget: the kept copy is another queue row (queue x queue duplicate). Once that row is
// released its card has the same id (games.id = queue.id), so look in games first.
func idQueueTarget(app core.App, id string) *idSide {
	if id == "" {
		return nil
	}
	if g, err := app.FindRecordById(pqGamesCol, id); err == nil && g != nil {
		return idGameSide(app, id)
	}
	r, err := app.FindRecordById(pqQueueCol, id)
	if err != nil {
		return &idSide{ID: id, Title: "(queue row not found)"}
	}
	s := idQueueSide(r)
	return &s
}

// idThumbs: file names to show for one side. A static game's cover is cut from page 1, so cover +
// pages looked like page 1 twice: static shows pages only (480px previews, else full pages), the cover
// only when there are no pages. thumbQ is "" for queue rows: their private file endpoint wants the bare name.
func idThumbs(kind, image string, previews, pages []string, thumbQ string) []string {
	const limit = 3
	var out []string
	if kind == "img" {
		src, q := previews, ""
		if len(src) == 0 {
			src, q = pages, thumbQ
		}
		for i, p := range src {
			if i >= limit {
				break
			}
			out = append(out, p+q)
		}
		if len(out) > 0 {
			return out
		}
	}
	if image != "" {
		out = append(out, image+thumbQ)
	}
	for i, p := range previews {
		if i >= 2 {
			break
		}
		out = append(out, p)
	}
	return out
}

func idNum(v any) float64 {
	switch x := v.(type) {
	case float64:
		return x
	case int:
		return float64(x)
	case json.Number:
		f, _ := x.Float64()
		return f
	}
	return 0
}

func idStr(m map[string]any, k string) string {
	s, _ := m[k].(string)
	return s
}

// GET ?status=pending (default) | done (last 200 decided).
func idDupesList(app core.App, c *core.RequestEvent) error {
	done := c.Request.URL.Query().Get("status") == "done"
	out := []idDupe{}

	cond := "json_extract(data, '$.identity.status') = 'pending'"
	if done {
		cond = "json_extract(data, '$.identity.status') IN ('confirmed', 'reverted')"
	}
	var rows []*core.Record
	err := app.RecordQuery(pqQueueCol).AndWhere(dbx.NewExp(cond)).OrderBy("updated DESC").Limit(500).All(&rows)
	if err != nil {
		return c.InternalServerError("list failed", err)
	}
	for _, r := range rows {
		ident, _ := recordJSONMap(r, "data")["identity"].(map[string]any)
		if ident == nil {
			continue
		}
		d := idDupe{Kind: "queue", ID: r.Id, Status: idStr(ident, "status"), Relation: idStr(ident, "relation"),
			Action: idStr(ident, "action"), By: idStr(ident, "source"), Confidence: idNum(ident["confidence"]),
			Evidence: idStr(ident, "why"), At: idStr(ident, "at"), DecidedBy: idStr(ident, "decided_by"),
			Subject: idQueueSide(r)}
		if d.Relation == "" {
			d.Relation = "same_game"
		}
		if d.Evidence == "" {
			d.Evidence = r.GetString("dedup_note")
		}
		if idStr(ident, "of_kind") == "queue" {
			d.Target = idQueueTarget(app, idStr(ident, "of"))
		} else {
			d.Target = idGameSide(app, idStr(ident, "of"))
		}
		out = append(out, d)
	}

	if _, err := app.FindCollectionByNameOrId(identityFindingsCol); err == nil {
		filter := "status = 'pending' || status = 'revert_requested'"
		if done {
			filter = "status = 'confirmed' || status = 'reverted'"
		}
		recs, err := app.FindRecordsByFilter(identityFindingsCol, filter, "-created", 500, 0)
		if err != nil {
			return c.InternalServerError("findings list failed", err)
		}
		for _, f := range recs {
			d := idDupe{Kind: "catalog", ID: f.Id, Status: f.GetString("status"), Relation: f.GetString("relation"),
				Action: f.GetString("action"), By: f.GetString("by"), Confidence: f.GetFloat("confidence"),
				Evidence: f.GetString("evidence"), At: f.GetDateTime("created").String(), DecidedBy: f.GetString("decided_by")}
			if s := idGameSide(app, f.GetString("subject")); s != nil {
				d.Subject = *s
			}
			if d.Subject.Title == "" || d.Subject.Title == "(card not found)" {
				d.Subject.Title = f.GetString("subject_title")
			}
			d.Target = idGameSide(app, f.GetString("target"))
			out = append(out, d)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].At > out[j].At })
	return c.JSON(http.StatusOK, map[string]any{"items": out})
}

// POST /{queue|catalog}/{id}/{confirm|revert} body {note}
func idDupesDecide(app core.App, c *core.RequestEvent) error {
	kind, id, action := c.Request.PathValue("kind"), c.Request.PathValue("id"), c.Request.PathValue("action")
	if action != "confirm" && action != "revert" {
		return c.BadRequestError("action must be confirm or revert", nil)
	}
	var body struct {
		Note string `json:"note"`
	}
	_ = c.BindBody(&body)
	who := rwActor(c)
	now := time.Now().UTC().Format(time.RFC3339)

	switch kind {
	case "queue":
		r, err := app.FindRecordById(pqQueueCol, id)
		if err != nil {
			return c.NotFoundError("queue row not found", err)
		}
		data := recordJSONMap(r, "data")
		ident, _ := data["identity"].(map[string]any)
		if ident == nil || idStr(ident, "status") != "pending" {
			return c.BadRequestError("nothing pending on this row", nil)
		}
		ident["decided_by"] = who
		ident["decided_at"] = now
		if body.Note != "" {
			ident["note"] = truncateRunes(body.Note, 2000)
		}
		of := idStr(ident, "of")
		if action == "confirm" {
			ident["status"] = "confirmed"
		} else {
			ident["status"] = "reverted"
			undo, _ := ident["undo"].(map[string]any)
			st := idStr(undo, "state")
			if st == "" {
				st = idStr(ident, "prev_state")
			}
			if st == "" {
				st = "awaiting_review"
			}
			r.Set("state", st)
			if undo != nil {
				for _, f := range []string{"publish_mode", "game", "dedup_candidate"} {
					if v, ok := undo[f]; ok {
						r.Set(f, v)
					}
				}
			}
			if of != "" {
				nd := idStrings(ident["not_dup_of"])
				seen := false
				for _, x := range nd {
					seen = seen || x == of
				}
				if !seen {
					nd = append(nd, of)
				}
				ident["not_dup_of"] = nd
			}
			r.Set("dedup_note", truncateRunes("not a duplicate (checked by "+who+")", 4000))
		}
		data["identity"] = ident
		r.Set("data", data)
		if err := app.Save(r); err != nil {
			return c.InternalServerError("save failed", err)
		}
		verb := map[string]string{"confirm": "confirmed duplicate", "revert": "not a duplicate: returned to " + r.GetString("state")}[action]
		postSystemNote(app, "review", r.Id, noteAuthor(c), "Duplicates tab: "+verb+" ("+who+")")
		return c.JSON(http.StatusOK, map[string]any{"ok": true, "state": r.GetString("state"), "status": ident["status"]})

	case "catalog":
		f, err := app.FindRecordById(identityFindingsCol, id)
		if err != nil {
			return c.NotFoundError("finding not found", err)
		}
		if st := f.GetString("status"); st != "pending" && !(st == "revert_requested" && action == "confirm") {
			return c.BadRequestError("finding is "+st, nil)
		}
		if action == "confirm" {
			f.Set("status", "confirmed")
		} else {
			f.Set("status", "revert_requested")
		}
		f.Set("decided_by", who)
		f.Set("decided_at", now)
		if n := strings.TrimSpace(body.Note); n != "" {
			f.Set("note", truncateRunes(n, 2000))
		}
		if err := app.Save(f); err != nil {
			return c.InternalServerError("save failed", err)
		}
		return c.JSON(http.StatusOK, map[string]any{"ok": true, "status": f.GetString("status")})
	}
	return c.BadRequestError("kind must be queue or catalog", nil)
}
