// Publish guard (identity gate G3): the last check before the cron or a button turns an approved
// queue row into a NEW games card. The dedup verdict (publish_mode) is baked when the row enters the
// queue; rows wait weeks for review and meanwhile the same game can reach the catalogue another way
// (a user upload, the translation desk). Without this check the stale "create" leaked duplicates.
//
// Rule (cheap, no images): same population (img/link) and the same title key as a visible card or
// one of its aliases. Static (img): title alone. Interactive (link): title plus a shared author or a
// shared link (generic titles like "Fallout" repeat across different games). A hit parks the row as
// state=duplicate with data.identity.status=pending: the Duplicates tab (/moderator/dupes) shows it,
// and "not a duplicate" there returns it to approved with the card in not_dup_of.
//
// identityTitleKey must stay in sync with CYOA Harvester tools/identity/keys.py (same test vectors).
package main

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"
	"unicode"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

var (
	idBracketRe = regexp.MustCompile(`[\(\[\{][^\)\]\}]*[\)\]\}]`)
	idVersionRe = regexp.MustCompile(`\b(?:v|ver|version)\.?\s*\d+(?:[._-]\d+)*[a-z]?\b`)
	idStopWords = map[string]bool{"the": true, "a": true, "an": true, "cyoa": true, "interactive": true}
)

// identityTitleKey: lower case, no bracketed parts, no version tags, no articles / "cyoa" /
// "interactive", letters and digits only, words glued ("TS Family" == "TSFamily").
func identityTitleKey(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	s = strings.ReplaceAll(s, "&", " and ")
	s = idBracketRe.ReplaceAllString(s, " ")
	s = idVersionRe.ReplaceAllString(s, " ")
	s = strings.NewReplacer("'", "", "’", "", "`", "").Replace(s)
	words := strings.FieldsFunc(s, func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) })
	var b strings.Builder
	for _, w := range words {
		if !idStopWords[w] {
			b.WriteString(w)
		}
	}
	return b.String()
}

// identityLinkKey: scheme, www., query and trailing slash dropped; lower case.
func identityLinkKey(u string) string {
	u = strings.ToLower(strings.TrimSpace(u))
	if !strings.HasPrefix(u, "http://") && !strings.HasPrefix(u, "https://") {
		return ""
	}
	u = strings.TrimPrefix(strings.TrimPrefix(u, "https://"), "http://")
	u = strings.TrimPrefix(u, "www.")
	if i := strings.IndexAny(u, "?#"); i >= 0 {
		u = u[:i]
	}
	u = strings.TrimSuffix(u, "/index.html")
	return strings.TrimRight(u, "/")
}

// errDupHold: publishOne refused to create; handlePublishFailure parks the row instead of retrying.
type errDupHold struct {
	GameID, Title, Why string
}

func (e *errDupHold) Error() string {
	return fmt.Sprintf("publish guard: looks like a duplicate of %q (%s): %s", e.Title, e.GameID, e.Why)
}

type idCatalogRow struct {
	ID       string `db:"id"`
	Title    string `db:"title"`
	Aliases  string `db:"aliases"`
	Authors  string `db:"authors"`
	Iframe   string `db:"iframe_url"`
	Original string `db:"original_link"`
}

func idStrings(v any) []string {
	switch x := v.(type) {
	case []string:
		return x
	case []any:
		out := make([]string, 0, len(x))
		for _, s := range x {
			if str, ok := s.(string); ok {
				out = append(out, str)
			}
		}
		return out
	}
	return nil
}

// identityPublishGuard returns *errDupHold when q (about to be created) matches a visible card.
func identityPublishGuard(app core.App, q *core.Record) error {
	ident, _ := recordJSONMap(q, "data")["identity"].(map[string]any)
	if ident != nil && ident["allow_create"] == true {
		return nil
	}
	skip := map[string]bool{q.Id: true}
	if ident != nil {
		for _, id := range idStrings(ident["not_dup_of"]) {
			skip[id] = true
		}
	}
	key := identityTitleKey(q.GetString("title"))
	if len([]rune(key)) < 3 {
		return nil
	}
	pop := q.GetString("img_or_link")
	if pop == "" {
		pop = "link"
	}
	var rows []idCatalogRow
	err := app.DB().Select("id", "title", "aliases", "authors", "iframe_url", "original_link").
		From(pqGamesCol).
		Where(dbx.NewExp("img_or_link = {:p} AND COALESCE(hidden, 0) = 0", dbx.Params{"p": pop})).
		All(&rows)
	if err != nil {
		// Never block publishing on our own failure: log and let it through.
		app.Logger().Warn("publish guard: catalogue read failed", "error", err.Error())
		return nil
	}
	qAuthors := map[string]bool{}
	for _, a := range q.GetStringSlice("authors") {
		qAuthors[a] = true
	}
	qLinks := map[string]bool{}
	for _, f := range []string{"hosted_url", "source_url", "original_url"} {
		if k := identityLinkKey(q.GetString(f)); k != "" {
			qLinks[k] = true
		}
	}
	for _, g := range rows {
		if skip[g.ID] {
			continue
		}
		hit := identityTitleKey(g.Title) == key
		if !hit {
			for _, al := range strings.Split(g.Aliases, "\n") {
				if identityTitleKey(al) == key {
					hit = true
					break
				}
			}
		}
		if !hit {
			continue
		}
		if pop == "img" {
			return &errDupHold{g.ID, g.Title, "same title, static"}
		}
		if qLinks[identityLinkKey(g.Iframe)] || qLinks[identityLinkKey(g.Original)] {
			return &errDupHold{g.ID, g.Title, "same title and link"}
		}
		for _, a := range idJSONList(g.Authors) {
			if qAuthors[a] {
				return &errDupHold{g.ID, g.Title, "same title and author"}
			}
		}
	}
	return nil
}

// idJSONList: relation columns are stored as a JSON array text (or a bare id for single relations).
func idJSONList(s string) []string {
	s = strings.TrimSpace(s)
	if s == "" || s == "[]" {
		return nil
	}
	if !strings.HasPrefix(s, "[") {
		return []string{s}
	}
	var out []string
	for _, p := range strings.Split(strings.Trim(s, "[]"), ",") {
		if p = strings.Trim(strings.TrimSpace(p), `"`); p != "" {
			out = append(out, p)
		}
	}
	return out
}

// identityHold parks a guarded row: state=duplicate, reversible from the Duplicates tab.
func identityHold(app core.App, q *core.Record, hold *errDupHold) {
	data := recordJSONMap(q, "data")
	ident, _ := data["identity"].(map[string]any)
	if ident == nil {
		ident = map[string]any{}
	}
	ident["status"] = "pending"
	ident["source"] = "publish_guard"
	ident["of"] = hold.GameID
	ident["relation"] = "same_game"
	ident["why"] = hold.Why
	ident["prev_state"] = "approved"
	ident["at"] = time.Now().UTC().Format(time.RFC3339)
	data["identity"] = ident
	q.Set("data", data)
	q.Set("state", "duplicate")
	q.Set("dedup_candidate", hold.GameID)
	q.Set("dedup_note", truncateRunes(hold.Error(), 4000))
	q.Set("error", "")
	q.Set("locked_until", nil)
	q.Set("locked_by", "")
	if err := app.Save(q); err != nil {
		app.Logger().Error("publish guard: failed to park row", "id", q.Id, "error", err.Error())
		return
	}
	app.Logger().Warn("publish guard: held a likely duplicate", "queue_id", q.Id, "game_id", hold.GameID, "why", hold.Why)
}

func asDupHold(err error) (*errDupHold, bool) {
	var h *errDupHold
	ok := errors.As(err, &h)
	return h, ok
}
