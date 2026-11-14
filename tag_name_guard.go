package main

import (
	"net/http"
	"strings"
	"unicode"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// One tag per name, case, spacing and hyphens ignored. Several writers create tags (add-game forms, custom
// tags on a card, the moderator picker, harvester scripts) and each checked a partial list, so prod
// collected "Power Fantasy" twice, "English" 21 times, "Isekai"/"isekai"… — and search hit the empty
// twin. Creating an existing name now returns the existing record (200) instead of a new one: every
// caller only needs the id. Renaming onto another tag's name is refused.

// Letters and digits only, lower-cased: "MalePov" = "Male POV", "Shape-Shifting" = "Shapeshifting".
// Same key as tools/tag_dedup/merge_dup_tags.py (norm).
func tagNameKey(s string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(s) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(r)
		}
	}
	return b.String()
}

// Existing tag with the same key, skipping exceptID. LIKE narrows (case-insensitive for ASCII), Go
// compares exactly.
func findTagByKey(app core.App, name, exceptID string) *core.Record {
	key := tagNameKey(name)
	if key == "" {
		return nil
	}
	// Narrow by the first letter of the key only (LIKE is case-insensitive for ASCII): spacing and
	// hyphens differ between variants, so a longer prefix would miss "T-Rex" for "TRex".
	pre := string([]rune(key)[:1])
	recs, err := app.FindRecordsByFilter("tags", "name ~ {:n}", "created", 0, 0, dbx.Params{"n": pre})
	if err != nil {
		return nil
	}
	for _, r := range recs {
		if r.Id != exceptID && tagNameKey(r.GetString("name")) == key {
			return r
		}
	}
	return nil
}

func registerTagNameGuard(app core.App) {
	app.OnRecordCreateRequest("tags").BindFunc(func(e *core.RecordRequestEvent) error {
		name := strings.Join(strings.Fields(e.Record.GetString("name")), " ")
		e.Record.Set("name", name)
		if ex := findTagByKey(app, name, ""); ex != nil {
			return e.JSON(http.StatusOK, ex)
		}
		return e.Next()
	})
	app.OnRecordUpdateRequest("tags").BindFunc(func(e *core.RecordRequestEvent) error {
		name := strings.Join(strings.Fields(e.Record.GetString("name")), " ")
		e.Record.Set("name", name)
		if ex := findTagByKey(app, name, e.Record.Id); ex != nil {
			return e.BadRequestError("tag \""+ex.GetString("name")+"\" already exists", nil)
		}
		return e.Next()
	})
}
