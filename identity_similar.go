// Similar games for the manual upload form (identity gate G4): while a user types a title, show the
// catalogue cards it may duplicate, so "a new version of X" is not uploaded as a second card.
//
// Cheap on purpose: one in-memory list of visible cards (id, title key, alias keys, cover) rebuilt at
// most every 10 minutes or after a games write; a request scans ~2k short strings. Auth required.
// Keys come from identityTitleKey (identity_guard.go), so the form, the publish guard and the
// pipeline's identity tool agree on what "the same title" means.
package main

import (
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
)

type idSimEntry struct {
	ID, Slug, Title, Kind, Image, Created string
	Keys                                  []string // title key first, then alias keys
}

var idSim struct {
	sync.Mutex
	at    time.Time
	dirty bool
	list  []idSimEntry
	colID string
}

func registerIdentitySimilar(app core.App) {
	mark := func(e *core.RecordEvent) error {
		idSim.Lock()
		idSim.dirty = true
		idSim.Unlock()
		return e.Next()
	}
	app.OnRecordAfterCreateSuccess(pqGamesCol).BindFunc(mark)
	app.OnRecordAfterUpdateSuccess(pqGamesCol).BindFunc(mark)
	app.OnRecordAfterDeleteSuccess(pqGamesCol).BindFunc(mark)
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		e.Router.GET("/api/games/similar", func(c *core.RequestEvent) error { return idSimilar(app, c) }).
			Bind(apis.RequireAuth())
		return e.Next()
	})
}

func idSimIndex(app core.App) ([]idSimEntry, string) {
	idSim.Lock()
	defer idSim.Unlock()
	if idSim.list != nil && !idSim.dirty && time.Since(idSim.at) < 10*time.Minute {
		return idSim.list, idSim.colID
	}
	var rows []struct {
		ID      string `db:"id"`
		Slug    string `db:"slug"`
		Title   string `db:"title"`
		Aliases string `db:"aliases"`
		Kind    string `db:"img_or_link"`
		Image   string `db:"image"`
		Created string `db:"created"`
	}
	err := app.DB().Select("id", "slug", "title", "aliases", "img_or_link", "image", "created").
		From(pqGamesCol).Where(dbx.NewExp("COALESCE(hidden, 0) = 0")).All(&rows)
	if err != nil {
		app.Logger().Warn("similar games: index build failed", "error", err.Error())
		return idSim.list, idSim.colID
	}
	list := make([]idSimEntry, 0, len(rows))
	for _, r := range rows {
		e := idSimEntry{ID: r.ID, Slug: r.Slug, Title: r.Title, Kind: r.Kind, Image: r.Image, Created: r.Created}
		if k := identityTitleKey(r.Title); k != "" {
			e.Keys = append(e.Keys, k)
		}
		for _, al := range strings.Split(r.Aliases, "\n") {
			if k := identityTitleKey(al); k != "" {
				e.Keys = append(e.Keys, k)
			}
		}
		if len(e.Keys) > 0 {
			list = append(list, e)
		}
	}
	if col, err := app.FindCollectionByNameOrId(pqGamesCol); err == nil {
		idSim.colID = col.Id
	}
	idSim.list, idSim.at, idSim.dirty = list, time.Now(), false
	return list, idSim.colID
}

// idBigrams: letter pairs of a key (runes), for a Dice similarity robust to typos and word order.
func idBigrams(s string) map[string]int {
	r := []rune(s)
	out := map[string]int{}
	for i := 0; i+1 < len(r); i++ {
		out[string(r[i:i+2])]++
	}
	return out
}

func idDice(a map[string]int, b string) float64 {
	bb := idBigrams(b)
	na, nb, inter := 0, 0, 0
	for _, n := range a {
		na += n
	}
	for k, n := range bb {
		nb += n
		if m := a[k]; m > 0 {
			inter += min(m, n)
		}
	}
	if na+nb == 0 {
		return 0
	}
	return 2 * float64(inter) / float64(na+nb)
}

// idSimScore: 1 = same key (or alias); 0.9 = one key contains the other; else bigram Dice.
func idSimScore(q string, qb map[string]int, keys []string) float64 {
	best := 0.0
	for _, k := range keys {
		s := 0.0
		switch {
		case k == q:
			s = 1
		case len([]rune(q)) >= 5 && len([]rune(k)) >= 5 && (strings.Contains(k, q) || strings.Contains(q, k)):
			s = 0.9
		default:
			s = idDice(qb, k)
		}
		if s > best {
			best = s
		}
	}
	return best
}

// GET /api/games/similar?title=...&kind=img|link → {items: [{id, slug, title, kind, image, score, same_kind}]}
func idSimilar(app core.App, c *core.RequestEvent) error {
	title := strings.TrimSpace(c.Request.URL.Query().Get("title"))
	if len([]rune(title)) > 300 {
		title = string([]rune(title)[:300])
	}
	key := identityTitleKey(title)
	if len([]rune(key)) < 3 {
		return c.JSON(http.StatusOK, map[string]any{"items": []any{}})
	}
	kind := c.Request.URL.Query().Get("kind")
	list, colID := idSimIndex(app)
	qb := idBigrams(key)
	type hit struct {
		e     idSimEntry
		score float64
	}
	var hits []hit
	for _, e := range list {
		if s := idSimScore(key, qb, e.Keys); s >= 0.6 {
			hits = append(hits, hit{e, s})
		}
	}
	sort.SliceStable(hits, func(i, j int) bool {
		if hits[i].score != hits[j].score {
			return hits[i].score > hits[j].score
		}
		return hits[i].e.Created > hits[j].e.Created
	})
	if len(hits) > 6 {
		hits = hits[:6]
	}
	items := make([]map[string]any, 0, len(hits))
	for _, h := range hits {
		img := ""
		if h.e.Image != "" && colID != "" {
			img = "/api/files/" + colID + "/" + h.e.ID + "/" + h.e.Image + "?thumb=240x0"
		}
		items = append(items, map[string]any{
			"id": h.e.ID, "slug": h.e.Slug, "title": h.e.Title, "kind": h.e.Kind, "image": img,
			"score": float64(int(h.score*100)) / 100, "same_kind": kind == "" || kind == h.e.Kind,
		})
	}
	return c.JSON(http.StatusOK, map[string]any{"items": items})
}
