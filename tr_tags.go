package main

import (
	"strings"

	"github.com/pocketbase/pocketbase/core"
)

// Desk tags: chosen when a game joins the desk (desk.py tags), not at release. They show on the
// desk and give the rating, so the hub and the desk honour the site's SFW/NSFW switch. Source:
// tr_projects.tags (relation → tags); before that field exists, or while it is empty, the linked
// catalog card's tags. No tags at all = rating unknown → treated as NSFW (never leak adult games
// past the age gate).
func trAddTags(app core.App, meta map[string]any, r *core.Record) {
	ids := r.GetStringSlice("tags")
	if len(ids) == 0 {
		if gid := r.GetString("game"); gid != "" {
			if g, err := app.FindRecordById("games", gid); err == nil {
				ids = g.GetStringSlice("tags")
			}
		}
	}
	tags := make([]map[string]string, 0, len(ids))
	nsfw := len(ids) == 0
	if len(ids) > 0 {
		recs, _ := app.FindRecordsByIds("tags", ids)
		byID := map[string]*core.Record{}
		for _, t := range recs {
			byID[t.Id] = t
		}
		for _, id := range ids { // keep the chosen order
			t := byID[id]
			if t == nil {
				continue
			}
			name := t.GetString("name")
			switch strings.ToLower(name) {
			case "nsfw", "extreme":
				nsfw = true
			}
			tags = append(tags, map[string]string{"id": t.Id, "name": name})
		}
	}
	meta["tags"] = tags
	meta["nsfw"] = nsfw
}
