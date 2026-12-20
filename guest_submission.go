package main

import (
	"mime/multipart"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gabriel-vasile/mimetype"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/filesystem"
	"github.com/pocketbase/pocketbase/tools/security"
)

// Bound anonymous uploads before parsing multipart bodies. Counters live only in this process.
var guestAttempts = struct {
	sync.Mutex
	day    string
	counts map[string]int
	total  int
}{}

func allowGuestSubmission(key string) bool {
	guestAttempts.Lock()
	defer guestAttempts.Unlock()
	day := time.Now().UTC().Format(time.DateOnly)
	if day != guestAttempts.day {
		guestAttempts.day = day
		guestAttempts.counts = make(map[string]int)
		guestAttempts.total = 0
	}
	if guestAttempts.counts[key] >= 10 || guestAttempts.total >= 300 {
		return false
	}
	guestAttempts.counts[key]++
	guestAttempts.total++
	return true
}

func guestImage(h *multipart.FileHeader) (*filesystem.File, error) {
	f, err := h.Open()
	if err != nil {
		return nil, err
	}
	defer f.Close()
	m, err := mimetype.DetectReader(f)
	if err != nil {
		return nil, err
	}
	switch m.String() {
	case "image/jpeg", "image/png", "image/webp", "image/avif", "image/gif":
		file, err := filesystem.NewFileFromMultipart(h)
		if err != nil {
			return nil, err
		}
		file.Name = security.RandomString(20) + m.Extension()
		return file, nil
	}
	return nil, http.ErrNotSupported
}

// Guests cannot own drafts or games. Stage only explicit fields for manual moderation.
func guestSubmission(e *core.RequestEvent) error {
	if !allowGuestSubmission(trReqIPHash(e)) {
		return e.TooManyRequestsError("Guest submission limit reached. Try again tomorrow.", nil)
	}
	bad := func(msg string) error { return e.BadRequestError(msg, nil) }
	req := e.Request
	if err := req.ParseMultipartForm(8 << 20); err != nil {
		return bad("Use a multipart form under 90 MB.")
	}
	form := req.MultipartForm
	defer form.RemoveAll()
	field := func(k string) string { return strings.TrimSpace(req.PostForm.Get(k)) }
	card := field("mode") == "card"
	kind := field("kind")
	src := field("source_url")
	pages := form.File["pages"]
	if kind != "interactive" && kind != "static" {
		return bad("Choose a game type.")
	}
	if kind == "interactive" && (src == "" || len(pages) > 0) {
		return bad("Provide a playable link.")
	}
	if kind == "static" && len(pages) == 0 && (card || src == "") {
		return bad("Add page images.")
	}
	if len(pages) > 100 || len(field("note")) > 2000 {
		return bad("Use up to 100 pages and a short note.")
	}
	slug := "guest-" + security.RandomStringWithAlphabet(15, core.DefaultIdAlphabet)
	if src != "" {
		u, err := publicHTTPURL(src)
		if err != nil || u.User != nil || strings.Contains(src, "\\") {
			return bad("Enter a public http(s) link without credentials.")
		}
		host := strings.ToLower(u.Hostname())
		if kind == "static" && len(pages) == 0 && host != "imgchest.com" && !strings.HasSuffix(host, ".imgchest.com") {
			return bad("Use an imgchest.com link or attach the pages.")
		}
		for _, hit := range findDuplicates(e.App, src, "") {
			if card {
				return bad("This game is already in the catalog or review queue.")
			}
			result := map[string]any{"duplicate": true, "where": "queue"}
			if hit.Where == "catalog" {
				if g, err := e.App.FindRecordById("games", hit.ID); err == nil && !g.GetBool("hidden") {
					result["where"] = "catalog"
					result["game_id"] = hit.ID
				}
			} else if hit.State == "dismissed" || hit.State == "rejected" {
				result["where"] = "declined"
			}
			return e.JSON(http.StatusOK, result)
		}
	} else {
		src = "upload://" + slug
	}
	col, err := e.App.FindCollectionByNameOrId("game_pipeline_state")
	if err != nil {
		return e.InternalServerError("Review queue unavailable.", err)
	}
	r := core.NewRecord(col)
	r.Set("slug", slug)
	r.Set("source_url", src)
	r.Set("original_url", canonicalSourceURL(src))
	state := "suggested"
	rating := field("type")
	if card {
		state = "awaiting_review"
		title, desc := field("title"), field("description")
		tags, authors := form.Value["tags"], form.Value["authors"]
		if title == "" || len(title) > 1000 || desc == "" || len(desc) > 50000 || len(tags) == 0 || len(tags) > 300 || len(authors) > 12 || len(form.File["image"]) != 1 {
			return bad("Check the title, description, tags, authors and cover.")
		}
		rating = ""
		categories, err := e.App.FindAllRecords("tag_categories")
		if err != nil {
			return e.InternalServerError("Cannot check tags.", err)
		}
		selected := map[string]bool{}
		for _, id := range tags {
			selected[id] = true
		}
		for _, cat := range categories {
			count := 0
			for _, id := range cat.GetStringSlice("tags") {
				if !selected[id] {
					continue
				}
				count++
				if cat.GetString("name") == "Rating" {
					tag, err := e.App.FindRecordById("tags", id)
					if err != nil || rating != "" {
						return bad("Pick one rating.")
					}
					rating = tag.GetString("name")
				}
			}
			if count < cat.GetInt("min_tags") {
				return bad("Choose tags for " + cat.GetString("name") + ".")
			}
		}
		cover, err := guestImage(form.File["image"][0])
		if err != nil || cover.Size > 5<<20 {
			return bad("Use a cover image up to 5 MB.")
		}
		r.Set("image", cover)
		r.Set("title", title)
		r.Set("description", draftDescriptionHTML(desc))
		r.Set("tags", tags)
		r.Set("authors", authors)
		r.Set("publish_mode", "create")
		r.Set("img_or_link", "img")
		if kind == "interactive" {
			r.Set("img_or_link", "link")
			r.Set("hosted_url", src)
		}
	}
	switch rating {
	case "SFW", "Ecchi", "NSFW", "Extreme":
	default:
		return bad("Select a content rating.")
	}
	files := make([]*filesystem.File, 0, len(pages))
	for _, h := range pages {
		f, err := guestImage(h)
		if err != nil {
			return bad("Use PNG, JPEG, WebP, AVIF or GIF pages.")
		}
		files = append(files, f)
	}
	via := "form"
	if len(files) > 0 {
		r.Set("cyoa_pages", files)
		via = "form-upload"
	}
	r.Set("type", rating)
	r.Set("nsfw", rating != "SFW")
	r.Set("state", state)
	r.Set("data", map[string]any{"source_url": src, "kind": kind, "state": state, "type": rating, "submitted_via": via, "guest": true, "user_note": field("note")})
	if err := e.App.Save(r); err != nil {
		return e.BadRequestError("Unable to submit. Check the files and selected tags.", err)
	}
	return e.JSON(http.StatusOK, map[string]any{"ok": true, "state": state})
}
