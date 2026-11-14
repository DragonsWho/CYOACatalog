package main

// Translation desk credits row: the last row of a released ICC game (or after a row the coordinator
// picks): who proofread it and "found a mistake? suggest a fix" with a link back to the desk. Built
// here once – the publish worker (icc_keys.append_credits) and the desk shim (credits preview) both
// take the title and HTML from the server, so what the coordinator previews is what ships.
//
// R2 <key>/credits.json: {"after": "<row id>"} – place the row after that row instead of at the end
// (empty = end). Set from the desk's credits preview (coordinator) or by the agent (desk.py credits).

import (
	_ "embed"
	"encoding/json"
	"html"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

const (
	trCreditsMaxNames = 80
	trCreditsRowID    = "cafe-tr-credits" // the row id in the game and the "line" its comments hang on
)

// The words live in src/components/Translate/creditsText.json (the desk lab reads the same file).
//
//go:embed src/components/Translate/creditsText.json
var trCreditsJSON []byte

type trCreditsLang struct {
	Title string   `json:"title"`
	And   string   `json:"and"`
	More  string   `json:"more"`
	Lines []string `json:"lines"`
}

var trCreditsTexts = func() (t struct {
	Links map[string]string `json:"links"`
	EN    trCreditsLang     `json:"en"`
	KO    trCreditsLang     `json:"ko"`
}) {
	if err := json.Unmarshal(trCreditsJSON, &t); err != nil {
		panic("creditsText.json: " + err.Error())
	}
	return t
}()

type trCreditsSettings struct {
	After  string `json:"after"`
	Author string `json:"author"` // the original's creator as the credits name them
	// where the original was found (its thread on arca.live etc.): the author's name links there – the
	// community where the game came from, and the easiest way to reach the author
	AuthorURL string `json:"author_url,omitempty"`
	// when the coordinator told the original thread about the release ('' = not yet; the panel reminds)
	Announced string `json:"announced,omitempty"`
}

var (
	trRowIDRe      = regexp.MustCompile(`^[^<>"]{1,120}$`)
	trAuthorURLRe  = regexp.MustCompile(`^https://[^\s<>"']{4,300}$`)
	trCreditLinkRe = regexp.MustCompile(`\[([^\]]+)\]\((link|join|patreon)\)`)
)

func trLoadCreditsSettings(store trStore, key string) trCreditsSettings {
	var s trCreditsSettings
	if data, err := store.get(key + "/credits.json"); err == nil {
		_ = json.Unmarshal(data, &s)
	}
	return s
}

// trJoinNames: "A, B and C" / "A, B, C and 12 others" (ko: "A, B, C 외 12명").
func trJoinNames(t trCreditsLang, names []string) string {
	more := 0
	if len(names) > trCreditsMaxNames {
		more, names = len(names)-trCreditsMaxNames, names[:trCreditsMaxNames]
	}
	for i, n := range names {
		names[i] = "<strong>" + html.EscapeString(n) + "</strong>"
	}
	if more > 0 {
		tail := strings.Replace(t.More, "{n}", strconv.Itoa(more), 1)
		if t.And != "" {
			return strings.Join(names, ", ") + " " + t.And + " " + tail
		}
		return strings.Join(names, ", ") + " " + tail
	}
	if len(names) > 1 && t.And != "" {
		return strings.Join(names[:len(names)-1], ", ") + " " + t.And + " " + names[len(names)-1]
	}
	return strings.Join(names, ", ")
}

// trCreditsRow: the row's title and body HTML in the translation's language (English if unknown).
func trCreditsRow(lang, author, authorURL string, names []string, deskURL string) (string, string) {
	t := trCreditsTexts.EN
	if strings.EqualFold(lang, "ko") {
		t = trCreditsTexts.KO
	}
	var clean []string
	for _, n := range names {
		if n = strings.TrimSpace(n); n != "" {
			clean = append(clean, n)
		}
	}
	links := map[string]string{"link": "", "join": trCreditsTexts.Links["join"], "patreon": trCreditsTexts.Links["patreon"]}
	if deskURL != "" {
		sep := "?"
		if strings.Contains(deskURL, "?") {
			sep = "&"
		}
		links["link"] = deskURL + sep + "from=game"
	}
	p := func(inner string) string { return `<p style="text-align: center;">` + inner + `</p>` }
	var b strings.Builder
	for _, ln := range t.Lines {
		switch {
		case ln == "---":
			b.WriteString(p("─ ─ ─ ─ ─ ─"))
			continue
		case strings.Contains(ln, "{author}"):
			if strings.TrimSpace(author) == "" {
				continue
			}
			name := html.EscapeString(strings.TrimSpace(author))
			if authorURL != "" {
				name = `<a href="` + html.EscapeString(authorURL) + `" target="_blank" rel="noopener">` + name + `</a>`
			}
			ln = strings.ReplaceAll(ln, "{author}", name)
		case strings.Contains(ln, "{names}"):
			if len(clean) == 0 {
				continue
			}
			ln = strings.ReplaceAll(ln, "{names}", trJoinNames(t, clean))
		}
		missing := false
		ln = trCreditLinkRe.ReplaceAllStringFunc(ln, func(m string) string {
			sub := trCreditLinkRe.FindStringSubmatch(m)
			href := links[sub[2]]
			if href == "" {
				missing = true
				return sub[1]
			}
			return `<a href="` + html.EscapeString(href) + `" target="_blank" rel="noopener">` + sub[1] + `</a>`
		})
		if missing {
			continue // "polish it here" without a desk link says nothing
		}
		b.WriteString(p(ln))
	}
	return p(html.EscapeString(t.Title)), b.String()
}

// trCreditsAuthor: the creator named in the credits – the coordinator's setting, else the hosting
// account of the original when it is a real user (reserved accounts are named after the host).
func (c trCtx) trCreditsAuthor(p *trProject, set trCreditsSettings) string {
	if set.Author != "" {
		return set.Author
	}
	hs, _, err := trHostedParts(p.rec.GetString("play_url"))
	if err != nil {
		return ""
	}
	u, err := c.app.FindFirstRecordByFilter("users", "hosting_slug = {:s}", dbx.Params{"s": hs})
	if err != nil || u.GetBool("is_reserved") {
		return ""
	}
	if n := u.GetString("name"); n != "" {
		return n
	}
	return u.GetString("username")
}

// creditsRow: the row of this project as it would ship now.
func (c trCtx) creditsRow(p *trProject) map[string]any {
	cr := c.credits(p)
	names := make([]string, 0, len(cr))
	for _, r := range cr {
		if n, _ := r["user"].(string); n != "" {
			names = append(names, n)
		}
	}
	set := trLoadCreditsSettings(c.store, p.key())
	author := c.trCreditsAuthor(p, set)
	authorURL := ""
	if author != "" {
		authorURL = set.AuthorURL
	}
	title, body := trCreditsRow(p.rec.GetString("dst_lang"), author, authorURL, names, "https://"+baseDomain+"/translate/"+p.key())
	return map[string]any{
		"id": trCreditsRowID, "title": title, "html": body,
		"after": set.After, "author": author, "author_set": set.Author, "author_url": set.AuthorURL,
		"announced": set.Announced, "people": cr,
	}
}

func registerTrCreditsRoutes(c trCtx, g trRouteGroup, wrap trWrap) {
	// What the credits row says now and who is in it (anyone may look: it is what the game will show).
	g.GET("/projects/{key}/credits", wrap(false, func(e *core.RequestEvent, role string) error {
		p, err := c.project(e.Request.PathValue("key"))
		if err != nil || !trCanSee(role, p) {
			return trErr(e, http.StatusNotFound, "no such project")
		}
		return e.JSON(http.StatusOK, c.creditsRow(p))
	}))
	// Where the row goes: after a row id, or "" = the end of the game (coordinator).
	g.POST("/admin/projects/{key}/credits", wrap(true, func(e *core.RequestEvent, role string) error {
		if !trIsMod(role) {
			return trErr(e, http.StatusForbidden, "coordinators only")
		}
		p, err := c.project(e.Request.PathValue("key"))
		if err != nil {
			return trErr(e, http.StatusNotFound, "no such project")
		}
		// a partial update: only the fields sent change
		var req struct {
			After     *string `json:"after"`
			Author    *string `json:"author"`
			AuthorURL *string `json:"author_url"`
			Announced *bool   `json:"announced"`
		}
		set := trLoadCreditsSettings(c.store, p.key())
		if err := trDecode(e, 2048, &req); err != nil {
			return trErr(e, http.StatusBadRequest, "bad json")
		}
		// moderators fill in the original creator; where the row stands stays with the coordinator
		if role == trRoleModerator && (req.After != nil || req.Announced != nil) {
			return trErr(e, http.StatusForbidden, "moderators set the original creator only")
		}
		before := set
		if req.After != nil {
			if *req.After != "" && !trRowIDRe.MatchString(*req.After) {
				return trErr(e, http.StatusBadRequest, "after: a row id or empty")
			}
			set.After = *req.After
		}
		if req.Author != nil {
			a := strings.TrimSpace(*req.Author)
			if len(a) > 120 || strings.ContainsAny(a, "<>") {
				return trErr(e, http.StatusBadRequest, "author: a name up to 120 characters")
			}
			set.Author = a
		}
		if req.AuthorURL != nil {
			u := strings.TrimSpace(*req.AuthorURL)
			if u != "" && !trAuthorURLRe.MatchString(u) {
				return trErr(e, http.StatusBadRequest, "author_url: an https:// link")
			}
			set.AuthorURL = u
		}
		if req.Announced != nil {
			set.Announced = ""
			if *req.Announced {
				set.Announced = trNow()
			}
		}
		data, _ := json.Marshal(set)
		if err := c.store.put(p.key()+"/credits.json", data); err != nil {
			return trErr(e, http.StatusInternalServerError, "store failed")
		}
		trLog(c.app, e, trActCredits, p.key(), before, set, true, "")
		return e.JSON(http.StatusOK, c.creditsRow(p))
	}))
}
