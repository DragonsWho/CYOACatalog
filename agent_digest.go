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

// words that may report a problem: such lines get a mark (everything is listed anyway)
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
		"<title>cyoa.cafe – moderation digest</title><style>"+digestCSS+"</style></head><body>\n<h1>cyoa.cafe – moderation digest</h1>\n<p>Built %s UTC. Public data only. Long messages are cut to one line – click to open.</p>\n", now.Format("2006-01-02 15:04"))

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

	// ---- comments (left) and chat (right): everything fresh, builds skipped, one line each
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
		OrderBy("c.created DESC").Limit(200).All(&cms)
	w.f("<div class=\"cols\"><section>\n")
	shown := 0
	var lines strings.Builder
	for _, c := range cms {
		if strings.Contains(c.Content, "```cyoa") || len(c.Content) > 3000 { // builds
			continue
		}
		shown++
		reply := ""
		if c.Parent != "" {
			reply = " ↳"
		}
		lines.WriteString(digestLine(c.Created, gameLink(c.Game)+reply, c.By, c.Content))
	}
	w.f("<h2>Comments under games, last 24 h (%d, builds skipped)</h2>\n%s</section>\n<section>\n", shown, lines.String())
	for _, ch := range digestChannels {
		crec, err := app.FindFirstRecordByFilter("shoutbox_channels", "slug = {:s} && is_private = false", dbx.Params{"s": ch})
		if err != nil {
			continue
		}
		type msg struct {
			Created string `db:"created"`
			Text    string `db:"text"`
			By      string `db:"by"`
		}
		var ms []msg
		_ = app.DB().Select("m.created", "m.text", "COALESCE(NULLIF(m.anon_mask, ''), u.username, '') AS by").
			From("shoutbox_messages m").LeftJoin("users u", dbx.NewExp("u.id = m.user")).
			Where(dbx.NewExp("m.channel = {:c} AND m.created > {:d} AND TRIM(COALESCE(m.text, '')) != ''",
				dbx.Params{"c": crec.Id, "d": now.Add(-7 * 24 * time.Hour).Format("2006-01-02 15:04:05.000Z")})).
			OrderBy("m.created DESC").Limit(60).All(&ms)
		w.f("<h2>Chat: %s (last 7 days, %d)</h2>\n", de(crec.GetString("title"), 60), len(ms))
		for _, m := range ms {
			w.f("%s", digestLine(m.Created, "", m.By, m.Text))
		}
	}
	w.f("</section></div>\n")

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

// public chat rooms worth a moderator's eye: Feedback and the Clickable Static / Translation Desk threads
var digestChannels = []string{"suggestions", "c-88fvskabcr4hcm3m", "c-j44lqn4b3zq0effq"}

const digestCSS = `body{font:14px/1.4 sans-serif;margin:12px}.cols{display:grid;grid-template-columns:1fr 1fr;gap:16px}` +
	`@media(max-width:900px){.cols{grid-template-columns:1fr}}h2{font-size:16px;margin:14px 0 4px}` +
	`.l,summary{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}details p{margin:2px 0 6px 12px;white-space:pre-wrap}` +
	`.flag{color:#c00;font-weight:bold}`

// one line per message; a long one opens on click
func digestLine(at, where, by, text string) string {
	mark := ""
	if digestComplaint.MatchString(text) || strings.Contains(strings.ToLower(text), "@moderator") {
		mark = "<span class=\"flag\">[problem?]</span> "
	}
	when := at
	if len(when) > 16 {
		when = when[5:16]
	}
	head := fmt.Sprintf("%s%s · %s<b>%s</b>: ", mark, when, func() string {
		if where == "" {
			return ""
		}
		return where + " · "
	}(), de(by, 40))
	flat := strings.Join(strings.Fields(text), " ")
	if len([]rune(flat)) <= 110 {
		return "<div class=\"l\">" + head + html.EscapeString(flat) + "</div>\n"
	}
	return "<details><summary>" + head + de(flat, 110) + "</summary><p>" + html.EscapeString(strings.TrimSpace(text)) + "</p></details>\n"
}

func digestWhy(s string) string {
	if strings.TrimSpace(s) == "" {
		return ""
	}
	return " – “" + de(s, 160) + "”"
}
