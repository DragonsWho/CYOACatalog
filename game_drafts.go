// Catalog cards "in progress" (game_drafts + game_draft_pages, pb_scripts/2026-12-20_game_drafts.py).
// The /create page uploads every static page as its own small record into a draft, so a long static
// never has to fit one request (edge proxy ~100 MB) and survives a closed tab. Publish builds the
// `games` record server-side in the background (copying 300 pages can outlast the proxy's ~100 s
// response timeout); the client polls the draft's status. The draft is kept afterwards: it holds the
// original page files.
package main

import (
	"errors"
	"fmt"
	"html"
	"net/http"
	"strings"
	"sync"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/filesystem"
)

const (
	draftsCol                 = "game_drafts"
	draftPagesCol             = "game_draft_pages"
	draftMaxOpenPerUser       = 20
	draftMaxPages             = 300     // = games.cyoa_pages maxSelect
	draftMaxBytes       int64 = 3 << 30 // pages + previews + originals of one draft
)

var draftPublishing sync.Map // draft id → struct{}: one background publish per draft

func registerGameDrafts(app core.App) {
	app.OnRecordCreate(draftsCol).BindFunc(func(e *core.RecordEvent) error {
		if e.Record.GetString("status") == "" {
			e.Record.Set("status", "editing")
		}
		return e.Next()
	})

	app.OnRecordCreateRequest(draftsCol).BindFunc(func(e *core.RecordRequestEvent) error {
		n, err := e.App.CountRecords(draftsCol, dbx.HashExp{"user": e.Record.GetString("user"), "status": "editing"})
		if err == nil && n >= draftMaxOpenPerUser {
			return apis.NewBadRequestError(fmt.Sprintf(
				"You already have %d cards in progress – publish or delete one first.", draftMaxOpenPerUser), nil)
		}
		return e.Next()
	})

	app.OnRecordCreateRequest(draftPagesCol).BindFunc(func(e *core.RecordRequestEvent) error {
		draftID := e.Record.GetString("draft")
		n, err := e.App.CountRecords(draftPagesCol, dbx.HashExp{"draft": draftID})
		if err == nil && n >= draftMaxPages {
			return apis.NewBadRequestError(fmt.Sprintf("A game can have at most %d pages.", draftMaxPages), nil)
		}
		added := unsavedBytes(e.Record, "page", "preview", "source")
		if draftStoredBytes(e.App, draftID)+added > draftMaxBytes {
			return apis.NewBadRequestError(fmt.Sprintf(
				"This card is over %d GB of images. Compress the pages (e.g. to WebP/AVIF) and try again.", draftMaxBytes>>30), nil)
		}
		e.Record.Set("size", added)
		return e.Next()
	})

	app.OnRecordUpdateRequest(draftPagesCol).BindFunc(func(e *core.RecordRequestEvent) error {
		added := unsavedBytes(e.Record, "page", "preview", "source")
		if added > 0 {
			if draftStoredBytes(e.App, e.Record.GetString("draft"))+added > draftMaxBytes {
				return apis.NewBadRequestError(fmt.Sprintf(
					"This card is over %d GB of images. Compress the pages (e.g. to WebP/AVIF) and try again.", draftMaxBytes>>30), nil)
			}
			e.Record.Set("size", e.Record.GetInt("size")+int(added))
		}
		return e.Next()
	})

	app.OnServe().BindFunc(func(se *core.ServeEvent) error {
		recoverInterruptedDrafts(app)
		se.Router.POST("/api/create/guest", guestSubmission).Bind(apis.BodyLimit(91 << 20))
		se.Router.POST("/api/game-drafts/{id}/publish", func(e *core.RequestEvent) error {
			return handleDraftPublish(app, e)
		}).Bind(apis.RequireAuth("users"))
		return se.Next()
	})
}

// recoverInterruptedDrafts runs at startup, when no publish can be in flight: a draft still marked
// "publishing" lost its goroutine to the restart and would wait forever.
func recoverInterruptedDrafts(app core.App) {
	if _, err := app.FindCollectionByNameOrId(draftsCol); err != nil {
		return
	}
	stuck, err := app.FindRecordsByFilter(draftsCol, "status = 'publishing'", "", 0, 0)
	if err != nil {
		app.Logger().Error("draft recovery failed", "error", err.Error())
		return
	}
	for _, d := range stuck {
		if g := draftGame(app, d); g != nil {
			d.Set("status", "published")
			d.Set("game", g.Id)
			d.Set("error", "")
		} else {
			d.Set("status", "editing")
			d.Set("error", "The site restarted while publishing. Nothing is lost – press Publish again.")
		}
		if err := app.Save(d); err != nil {
			app.Logger().Error("draft recovery: save failed", "draft", d.Id, "error", err.Error())
		}
	}
}

// draftGame: the card a draft was published as. It takes the draft's id, so a repeated publish finds
// it instead of making a twin. The uploader check matters: clients may choose a draft's id.
func draftGame(app core.App, draft *core.Record) *core.Record {
	g, err := app.FindRecordById("games", draft.Id)
	if err != nil || g.GetString("uploader") != draft.GetString("user") {
		return nil
	}
	return g
}

func unsavedBytes(rec *core.Record, fields ...string) int64 {
	var n int64
	for _, f := range fields {
		for _, file := range rec.GetUnsavedFiles(f) {
			n += file.Size
		}
	}
	return n
}

func draftStoredBytes(app core.App, draftID string) int64 {
	var row struct {
		Total int64 `db:"total"`
	}
	_ = app.DB().NewQuery("SELECT COALESCE(SUM(size), 0) AS total FROM " + draftPagesCol + " WHERE draft = {:d}").
		Bind(dbx.Params{"d": draftID}).One(&row)
	return row.Total
}

func handleDraftPublish(app core.App, e *core.RequestEvent) error {
	if _, err := app.FindCollectionByNameOrId(draftsCol); err != nil {
		return e.JSON(http.StatusServiceUnavailable, map[string]string{"error": "Drafts are not enabled on this server yet."})
	}
	draft, err := app.FindRecordById(draftsCol, e.Request.PathValue("id"))
	if err != nil || draft.GetString("user") != e.Auth.Id {
		return e.JSON(http.StatusNotFound, map[string]string{"error": "Draft not found."})
	}
	switch draft.GetString("status") {
	case "published":
		return e.JSON(http.StatusOK, map[string]any{"status": "published", "game": draft.GetString("game")})
	case "publishing":
		return e.JSON(http.StatusAccepted, map[string]any{"status": "publishing"})
	}

	pages, err := app.FindRecordsByFilter(draftPagesCol, "draft = {:d}", "pos,created", 0, 0, dbx.Params{"d": draft.Id})
	if err != nil {
		return e.JSON(http.StatusInternalServerError, map[string]string{"error": "Could not read the pages."})
	}
	if problems := draftProblems(draft, pages); len(problems) > 0 {
		return e.JSON(http.StatusBadRequest, map[string]any{"error": strings.Join(problems, " "), "problems": problems})
	}
	if _, busy := draftPublishing.LoadOrStore(draft.Id, struct{}{}); busy {
		return e.JSON(http.StatusAccepted, map[string]any{"status": "publishing"})
	}

	draft.Set("status", "publishing")
	draft.Set("error", "")
	if err := app.Save(draft); err != nil {
		draftPublishing.Delete(draft.Id)
		return e.JSON(http.StatusInternalServerError, map[string]string{"error": "Could not start publishing."})
	}
	go func() {
		defer draftPublishing.Delete(draft.Id)
		gameID, perr := publishDraft(app, draft, pages)
		fresh, err := app.FindRecordById(draftsCol, draft.Id)
		if err != nil {
			app.Logger().Error("draft publish: draft vanished", "draft", draft.Id, "game", gameID)
			return
		}
		if perr != nil {
			app.Logger().Error("draft publish failed", "draft", draft.Id, "error", perr.Error())
			fresh.Set("status", "editing")
			fresh.Set("error", "Publishing failed: "+perr.Error())
		} else {
			fresh.Set("status", "published")
			fresh.Set("game", gameID)
			fresh.Set("error", "")
		}
		if err := app.Save(fresh); err != nil {
			app.Logger().Error("draft publish: status save failed", "draft", draft.Id, "error", err.Error())
		}
	}()
	return e.JSON(http.StatusAccepted, map[string]any{"status": "publishing"})
}

// draftProblems mirrors the form's checks (tag-category minimums stay client-side, as before).
func draftProblems(draft *core.Record, pages []*core.Record) []string {
	var p []string
	if strings.TrimSpace(draft.GetString("title")) == "" {
		p = append(p, "Add a title.")
	}
	if strings.TrimSpace(draft.GetString("description")) == "" {
		p = append(p, "Add a description.")
	}
	if draft.GetString("image") == "" {
		p = append(p, "Add a card image.")
	}
	if len(draft.GetStringSlice("tags")) == 0 {
		p = append(p, "Pick at least one tag.")
	}
	if draft.GetString("img_or_link") == "link" {
		if strings.TrimSpace(draft.GetString("iframe_url")) == "" {
			p = append(p, "Add the link to the playable game.")
		}
	} else {
		ready := 0
		for _, pg := range pages {
			if pg.GetString("page") != "" {
				ready++
			}
		}
		if ready == 0 {
			p = append(p, "Upload at least one page.")
		} else if ready < len(pages) {
			p = append(p, "Some pages haven't finished uploading.")
		}
	}
	return p
}

// draftDescriptionHTML: the draft keeps plain text; games.description is HTML. Escaped (the old form
// ran DOMPurify on `<p>${text}</p>`), blank lines become paragraphs.
func draftDescriptionHTML(text string) string {
	var b strings.Builder
	for _, para := range strings.Split(strings.ReplaceAll(strings.TrimSpace(text), "\r\n", "\n"), "\n\n") {
		para = strings.TrimSpace(para)
		if para == "" {
			continue
		}
		b.WriteString("<p>")
		b.WriteString(strings.ReplaceAll(html.EscapeString(para), "\n", "<br>"))
		b.WriteString("</p>")
	}
	return b.String()
}

func publishDraft(app core.App, draft *core.Record, pages []*core.Record) (string, error) {
	gamesCol, err := app.FindCollectionByNameOrId("games")
	if err != nil {
		return "", err
	}
	if g := draftGame(app, draft); g != nil {
		return g.Id, nil
	}
	fsys, err := app.NewFilesystem()
	if err != nil {
		return "", err
	}
	defer fsys.Close()

	// Streamed from storage on save, one file at a time (names kept: they are unique per record dir).
	reupload := func(rec *core.Record, name string) (*filesystem.File, error) {
		return fsys.GetReuploadableFile(rec.BaseFilesPath()+"/"+name, true)
	}

	game := core.NewRecord(gamesCol)
	if taken, _ := app.FindRecordById("games", draft.Id); taken == nil {
		game.Id = draft.Id
	}
	game.Set("title", strings.TrimSpace(draft.GetString("title")))
	game.Set("description", draftDescriptionHTML(draft.GetString("description")))
	game.Set("uploader", draft.GetString("user"))
	game.Set("authors", draft.GetStringSlice("authors"))
	game.Set("tags", draft.GetStringSlice("tags"))
	game.Set("original_release", draft.GetBool("original"))
	if b64 := draft.GetString("image_base64"); b64 != "" {
		game.Set("image_base64", b64)
	}
	cover, err := reupload(draft, draft.GetString("image"))
	if err != nil {
		return "", fmt.Errorf("card image: %w", err)
	}
	game.Set("image", cover)

	if draft.GetString("img_or_link") == "link" {
		game.Set("img_or_link", "link")
		game.Set("iframe_url", strings.TrimSpace(draft.GetString("iframe_url")))
	} else {
		game.Set("img_or_link", "img")
		var files, previews []*filesystem.File
		dims := map[string][2]int{}
		allPreviews := true
		for _, pg := range pages {
			f, err := reupload(pg, pg.GetString("page"))
			if err != nil {
				return "", fmt.Errorf("page %d: %w", len(files)+1, err)
			}
			files = append(files, f)
			if w, h := pg.GetInt("width"), pg.GetInt("height"); w > 0 && h > 0 {
				dims[f.Name] = [2]int{w, h}
			}
			if pv := pg.GetString("preview"); pv != "" && allPreviews {
				p, err := reupload(pg, pv)
				if err != nil {
					allPreviews = false
					continue
				}
				previews = append(previews, p)
			} else {
				allPreviews = false
			}
		}
		if len(files) == 0 {
			return "", errors.New("no pages")
		}
		game.Set("cyoa_pages", files)
		// The viewer pairs previews with pages by index: all or none.
		if allPreviews && len(previews) == len(files) {
			game.Set("cyoa_pages_preview", previews)
		}
		if len(dims) == len(files) && gamesCol.Fields.GetByName("cyoa_pages_meta") != nil {
			game.Set("cyoa_pages_meta", map[string]any{"dims": dims})
		}
	}

	if err := app.Save(game); err != nil {
		return "", err
	}

	// authors.games back-reference, as the old form did from the browser.
	for _, aid := range draft.GetStringSlice("authors") {
		author, err := app.FindRecordById("authors", aid)
		if err != nil {
			continue
		}
		author.Set("games+", game.Id)
		if err := app.Save(author); err != nil {
			app.Logger().Warn("draft publish: author back-reference", "author", aid, "error", err.Error())
		}
	}
	return game.Id, nil
}
