// Translation lane: non-English games the pipeline staged for review skip the general review queue
// and wait for the translation desk. The identity tool (CYOA Harvester tools/identity) detects the
// language and sets data.lane = "translation" + data.lang on the queue row; the row stays
// awaiting_review because tr_card.go later turns that same row into the translation's card.
// The general queue (pipeline_review.pb.js, rwOverview) hides lane rows; /translate/mod lists them
// here, and "Take" pastes the row's hosted copy into the New games intake. "Not for the desk" puts a
// wrongly detected row back into the general queue (data.lane = "general": the tool won't re-mark it).
package main

import (
	"net/http"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

const idNotTranslationLane = "COALESCE(json_extract(data, '$.lane'), '') != 'translation'"

func registerTrLaneRoutes(app core.App, g trRouteGroup, wrap trWrap, modOnly func(*core.RequestEvent, string) error) {
	g.GET("/admin/lane", wrap(true, func(e *core.RequestEvent, role string) error {
		if err := modOnly(e, role); err != nil {
			return err
		}
		var rows []*core.Record
		err := app.RecordQuery(pqQueueCol).
			AndWhere(dbx.In("state", "awaiting_review", "uploaded")).
			AndWhere(dbx.NewExp("json_extract(data, '$.lane') = 'translation'")).
			OrderBy("created ASC").Limit(500).All(&rows)
		if err != nil {
			return trErr(e, http.StatusInternalServerError, "list failed")
		}
		items := make([]map[string]any, 0, len(rows))
		for _, r := range rows {
			data := recordJSONMap(r, "data")
			items = append(items, map[string]any{
				"id": r.Id, "title": r.GetString("title"), "author": r.GetString("author"),
				"kind": r.GetString("img_or_link"), "state": r.GetString("state"),
				"lang": data["lang"], "hosted_url": r.GetString("hosted_url"),
				"source_url": publicLink(r.GetString("source_url")), "created": r.GetDateTime("created").String(),
			})
		}
		return e.JSON(http.StatusOK, map[string]any{"items": items})
	}))

	g.POST("/admin/lane/{id}/return", wrap(true, func(e *core.RequestEvent, role string) error {
		if err := modOnly(e, role); err != nil {
			return err
		}
		r, err := app.FindRecordById(pqQueueCol, e.Request.PathValue("id"))
		if err != nil {
			return trErr(e, http.StatusNotFound, "no such row")
		}
		data := recordJSONMap(r, "data")
		if data["lane"] != "translation" {
			return trErr(e, http.StatusConflict, "the row is not in the translation lane")
		}
		data["lane"] = "general"
		r.Set("data", data)
		if err := app.Save(r); err != nil {
			return trErr(e, http.StatusInternalServerError, "save failed")
		}
		return e.JSON(http.StatusOK, map[string]any{"ok": true})
	}))
}
