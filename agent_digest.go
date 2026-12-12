package main

// Public daily digest for the cloud moderator (and anyone): plain HTML at GET /api/custom/agent/digest.
// Only what the site already shows in public – counts, titles, public comments, public edits.
// No emails, IPs, guest keys, user ids or review-queue details (that queue is not public: count only).

import (
	"fmt"
	"html"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

const digestBase = "https://cyoa.cafe"

// complaint words in a comment: the game may be broken (no @moderator needed)
var digestComplaint = regexp.MustCompile(`(?i)\b(broken|not (?:loading|working|load|work)|doesn'?t (?:load|work)|won'?t (?:load|work)|can'?t (?:load|open|select|pick|choose)|missing|404|error|bug(?:ged|gy)?|glitch|black screen|blank|stuck|images? (?:are|is) (?:gone|missing|broken)|new version|updated? version|outdated|duplicate|dupe|wrong (?:link|points?|cost))\b`)

func registerAgentDigest(app core.App) {
	app.OnServe().BindFunc(func(se *core.ServeEvent) error {
		se.Router.GET("/api/custom/agent/digest", func(e *core.RequestEvent) error {
			body, err := buildAgentDigest(app, time.Now().UTC())
			if err != nil {
				return e.String(http.StatusInternalServerError, "digest failed")
			}
			e.Response.Header().Set("Cache-Control", "public, max-age=300")
			e.Response.Header().Set("X-Robots-Tag", "noindex")
			return e.HTML(http.StatusOK, body)
		})
		return se.Next()
	})
}

type digestW struct{ b strings.Builder }

func (w *digestW) f(format string, a ...any) { fmt.Fprintf(&w.b, format, a...) }

// e escapes and shortens player text
func de(s string, n int) string {
	s = strings.Join(strings.Fields(s), " ")
	if r := []rune(s); len(r) > n {
		s = string(r[:n]) + "…"
	}
	return html.EscapeString(s)
}

func buildAgentDigest(app core.App, now time.Time) (string, error) {
	day := now.Add(-24 * time.Hour).Format("2006-01-02 15:04:05.000Z")
	w := &digestW{}
	w.f("<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"robots\" content=\"noindex\">"+
		"<title>cyoa.cafe – moderation digest</title></head><body>\n<h1>cyoa.cafe – moderation digest</h1>\n<p>Built %s UTC. Public data only. Last 24 hours unless said otherwise.</p>\n", now.Format("2006-01-02 15:04"))

	titles := map[string][2]string{} // game id → title, slug
	title := func(id string) (string, string) {
		if t, ok := titles[id]; ok {
			return t[0], t[1]
		}
		t, s := id, ""
		if r, err := app.FindRecordById("games", id); err == nil && !r.GetBool("hidden") {
			t, s = r.GetString("title"), r.GetString("slug")
		}
		titles[id] = [2]string{t, s}
		return t, s
	}
	gameLink := func(id string) string {
		t, s := title(id)
		if s == "" {
			return de(t, 80)
		}
		return fmt.Sprintf("<a href=\"%s/game/%s\">%s</a>", digestBase, html.EscapeString(s), de(t, 80))
	}

	// ---- comments: complaints first
	type cm struct {
		ID      string `db:"id"`
		Game    string `db:"game"`
		Content string `db:"content"`
		Created string `db:"created"`
		Parent  string `db:"parent"`
		By      string `db:"by"`
	}
	var cms []cm
	_ = app.DB().Select("c.id", "c.game", "c.content", "c.created", "c.parent", "COALESCE(u.username, '') AS by").
		From("comments c").LeftJoin("users u", dbx.NewExp("u.id = c.author")).
		Where(dbx.NewExp("c.created > {:d} AND (c.deleted IS NULL OR c.deleted = 0 OR c.deleted = '')", dbx.Params{"d": day})).
		OrderBy("c.created DESC").Limit(300).All(&cms)
	var bad, rest []cm
	for _, c := range cms {
		if strings.Contains(c.Content, "```cyoa") || len(c.Content) > 3000 { // builds
			continue
		}
		if digestComplaint.MatchString(c.Content) || strings.Contains(strings.ToLower(c.Content), "@moderator") {
			bad = append(bad, c)
		} else {
			rest = append(rest, c)
		}
	}
	row := func(c cm) {
		reply := ""
		if c.Parent != "" {
			reply = " (reply)"
		}
		w.f("<li>%s · %s · <b>%s</b>%s: %s</li>\n", c.Created[:16], gameLink(c.Game), de(c.By, 40), reply, de(c.Content, 400))
	}
	w.f("<h2>Comments that may report a problem (%d)</h2>\n<ul>\n", len(bad))
	for _, c := range bad {
		row(c)
	}
	w.f("</ul>\n<h2>Other comments (%d, builds skipped, newest 60)</h2>\n<ul>\n", len(rest))
	for i, c := range rest {
		if i >= 60 {
			break
		}
		row(c)
	}
	w.f("</ul>\n")

	// ---- markup edits (crowd card markup of clickable static games)
	type mg struct {
		Game   string `db:"game"`
		N      int    `db:"n"`
		Oldest string `db:"oldest"`
	}
	var mgs []mg
	_ = app.DB().Select("game", "COUNT(*) AS n", "MIN(created) AS oldest").From(mkEdits).
		Where(dbx.HashExp{"state": "proposed"}).GroupBy("game").OrderBy("n DESC").All(&mgs)
	total := 0
	for _, g := range mgs {
		total += g.N
	}
	w.f("<h2>Markup edits waiting: %d in %d games</h2>\n<p>Desk: <a href=\"%s/markup\">%s/markup</a></p>\n<ol>\n", total, len(mgs), digestBase, digestBase)
	for i, g := range mgs {
		if i >= 20 {
			break
		}
		w.f("<li>%s – %d edits, oldest %s – <a href=\"%s/markup?game=%s\">edits</a></li>\n", gameLink(g.Game), g.N, g.Oldest[:10], digestBase, html.EscapeString(g.Game))
	}
	w.f("</ol>\n")
	if recs, err := app.FindRecordsByFilter(mkEdits, "state = 'proposed'", "-created", 30, 0); err == nil {
		w.f("<h3>Newest 30</h3>\n<ul>\n")
		for _, r := range recs {
			w.f("<li>%s · %s · card <code>%s</code> · %s: <code>%s</code>%s</li>\n", r.GetString("created")[:16], gameLink(r.GetString("game")),
				de(r.GetString("card"), 60), de(r.GetString("op"), 20), de(r.GetString("data"), 200), digestWhy(r.GetString("why")))
		}
		w.f("</ul>\n")
	}

	// ---- translation edits
	if n, err := app.CountRecords("tr_edits", dbx.HashExp{"status": "open"}); err == nil {
		w.f("<h2>Translation edits open: %d</h2>\n<p>Desk: <a href=\"%s/translate\">%s/translate</a></p>\n<ul>\n", n, digestBase, digestBase)
		if recs, err := app.FindRecordsByFilter("tr_edits", "status = 'open'", "-created", 30, 0); err == nil {
			for _, r := range recs {
				key := r.GetString("project")
				if p, err := app.FindRecordById("tr_projects", key); err == nil {
					key = p.GetString("key")
				}
				w.f("<li>%s · <a href=\"%s/translate/%s\">%s</a> · %s%s</li>\n", r.GetString("created")[:16], digestBase, html.EscapeString(key), de(key, 60),
					de(r.GetString("text"), 300), digestWhy(r.GetString("reason")))
			}
		}
		w.f("</ul>\n")
	}

	// ---- tag votes
	if recs, err := app.FindRecordsByFilter("game_tag_votes", "updated > {:d}", "-updated", 50, 0, dbx.Params{"d": day}); err == nil {
		w.f("<h2>Tag votes changed (%d shown)</h2>\n<ul>\n", len(recs))
		for _, r := range recs {
			tag := r.GetString("tagId")
			if t, err := app.FindRecordById("tags", tag); err == nil {
				tag = t.GetString("name")
			}
			on := "proposed"
			if g, err := app.FindRecordById("games", r.GetString("gameId")); err == nil {
				for _, id := range g.GetStringSlice("tags") {
					if id == r.GetString("tagId") {
						on = "on the game"
					}
				}
			}
			score := r.GetInt("votes")
			if on == "proposed" {
				score += 1000 // proposals live in a low band: votes = -1000 + score (tag-vote, proposedBase)
			}
			w.f("<li>%s · %s · tag <b>%s</b> (%s) · score %d</li>\n", r.GetString("updated")[:16], gameLink(r.GetString("gameId")), de(tag, 40), on, score)
		}
		w.f("</ul>\n")
	}

	// ---- new games, review queue (count only: the queue is not public)
	if recs, err := app.FindRecordsByFilter("games", "created > {:d} && hidden != true", "-created", 100, 0, dbx.Params{"d": day}); err == nil {
		w.f("<h2>New games in the catalog (%d)</h2>\n<ul>\n", len(recs))
		for _, r := range recs {
			titles[r.Id] = [2]string{r.GetString("title"), r.GetString("slug")}
			w.f("<li>%s · %s · %s</li>\n", r.GetString("created")[:16], gameLink(r.Id), de(r.GetString("img_or_link"), 10))
		}
		w.f("</ul>\n")
	}
	var rq struct {
		N      int    `db:"n"`
		Oldest string `db:"oldest"`
	}
	_ = app.DB().Select("COUNT(*) AS n", "COALESCE(MIN(created), '') AS oldest").From("game_pipeline_state").
		Where(dbx.HashExp{"state": "awaiting_review"}).One(&rq)
	oldest := rq.Oldest
	if len(oldest) > 10 {
		oldest = oldest[:10]
	}
	w.f("<h2>Review queue: %d games waiting</h2>\n<p>Oldest since %s. Details only for moderators: <a href=\"%s/moderator/agent\">%s/moderator/agent</a></p>\n", rq.N, oldest, digestBase, digestBase)
	w.f("</body></html>\n")
	return w.b.String(), nil
}

func digestWhy(s string) string {
	if strings.TrimSpace(s) == "" {
		return ""
	}
	return " – “" + de(s, 160) + "”"
}
