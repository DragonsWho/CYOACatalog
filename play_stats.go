// Anonymous play stats from hosted games (cheat_shim.js statsFlush): engaged seconds, seconds per
// section, card clicks and the build a session ends with. One `play_sessions` record per page load
// (PB/create_play_sessions_collection.py), upserted by a random client sid with CUMULATIVE totals —
// a repeated or lost beacon never double-counts. No user, no IP stored: the IP lives only in the
// in-memory rate limiter. Only this handler writes (all collection rules nil).
// Key = `play` ("<subdomain>/<hosted slug>"), not the games card: a game is playable (and worth
// measuring) before it has a card, and language variants of one card are separate hosted slugs.
// Readout: /moderator/play-stats (PlayStatsPanel.tsx) through the play_stats permission.
package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

const (
	playSessionsCol = "play_sessions"

	playStatsMaxBody  = 160 << 10
	playStatsMaxJSON  = 64 << 10
	playStatsMaxSecs  = 24 * 3600
	playStatsPerIP    = 120 // flushes per window; one player flushes every 30s
	playStatsIPWindow = 10 * time.Minute

	// Report reads at most this many latest sessions of one game.
	playStatsReportMax = 5000
)

var (
	playStatsSidRe    = regexp.MustCompile(`^[0-9a-f]{24}$`)
	playStatsGameRe   = regexp.MustCompile(`^[a-z0-9]{15}$`)
	playStatsEngineRe = regexp.MustCompile(`^[a-z0-9_]{1,20}$`)
	playStatsSubRe    = regexp.MustCompile(`^[a-z0-9-]{1,63}$`)
	playStatsSlugRe   = regexp.MustCompile(`^[A-Za-z0-9._-]{1,100}$`)
	playStatsPlayRe   = regexp.MustCompile(`^[a-z0-9-]{1,63}/[A-Za-z0-9._-]{1,100}$`)
)

type playStatsBody struct {
	Sid      string          `json:"sid"`
	URL      string          `json:"url"`
	Game     string          `json:"game"`
	Engine   string          `json:"engine"`
	Active   int             `json:"active"`
	Sections json.RawMessage `json:"sections"`
	Cards    json.RawMessage `json:"cards"`
	Build    json.RawMessage `json:"build"`
	Cheated  bool            `json:"cheated"`
}

type playStatsBucket struct {
	start time.Time
	n     int
}

var (
	playStatsMu      sync.Mutex
	playStatsBuckets = map[string]*playStatsBucket{}
	playStatsSwept   time.Time
)

func playStatsAllow(ip string) bool {
	now := time.Now()
	playStatsMu.Lock()
	defer playStatsMu.Unlock()
	if now.Sub(playStatsSwept) > playStatsIPWindow {
		for k, b := range playStatsBuckets {
			if now.Sub(b.start) > playStatsIPWindow {
				delete(playStatsBuckets, k)
			}
		}
		playStatsSwept = now
	}
	b := playStatsBuckets[ip]
	if b == nil || now.Sub(b.start) > playStatsIPWindow {
		playStatsBuckets[ip] = &playStatsBucket{start: now, n: 1}
		return true
	}
	b.n++
	return b.n <= playStatsPerIP
}

// Objects only: the report reads them as maps.
func playStatsObject(raw json.RawMessage) bool {
	if len(raw) == 0 || len(raw) > playStatsMaxJSON || raw[0] != '{' {
		return false
	}
	var m map[string]any
	return json.Unmarshal(raw, &m) == nil
}

// https://<sub>.cyoa.cafe/<slug>/... → "<sub>/<slug>"; the slug must be a hosted game.
func playStatsKey(app core.App, raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	sub, ok := strings.CutSuffix(strings.ToLower(u.Hostname()), "."+baseDomain)
	slug, _, _ := strings.Cut(strings.TrimPrefix(u.Path, "/"), "/")
	if !ok || !playStatsSubRe.MatchString(sub) || !playStatsSlugRe.MatchString(slug) {
		return ""
	}
	if _, err := app.FindFirstRecordByFilter("hosted_games", "slug = {:s}", map[string]any{"s": slug}); err != nil {
		return ""
	}
	return sub + "/" + slug
}

func registerPlayStats(app core.App) {
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		// Beacons ignore the answer; statuses are for curl and logs.
		e.Router.POST("/api/custom/play-stats", func(c *core.RequestEvent) error {
			// Behind Cloudflare RealIP() is the edge node, shared by many players.
			ip := c.Request.Header.Get("CF-Connecting-IP")
			if ip == "" {
				ip = c.RealIP()
			}
			if !playStatsAllow(ip) {
				return c.NoContent(http.StatusTooManyRequests)
			}
			// Body is text/plain JSON (sendBeacon without a CORS preflight), so read it raw.
			data, err := io.ReadAll(io.LimitReader(c.Request.Body, playStatsMaxBody+1))
			if err != nil || len(data) > playStatsMaxBody {
				return c.NoContent(http.StatusRequestEntityTooLarge)
			}
			var b playStatsBody
			if json.Unmarshal(data, &b) != nil ||
				!playStatsSidRe.MatchString(b.Sid) || (b.Game != "" && !playStatsGameRe.MatchString(b.Game)) ||
				!playStatsEngineRe.MatchString(b.Engine) || b.Active < 0 || b.Active > playStatsMaxSecs ||
				!playStatsObject(b.Sections) || !playStatsObject(b.Cards) || !playStatsObject(b.Build) {
				return c.NoContent(http.StatusBadRequest)
			}
			play := playStatsKey(app, b.URL)
			if play == "" {
				return c.NoContent(http.StatusBadRequest)
			}
			// The card is optional (unpublished games have none); a wrong id is dropped, not fatal.
			if b.Game != "" {
				if _, err := app.FindRecordById("games", b.Game); err != nil {
					b.Game = ""
				}
			}

			rec, err := app.FindFirstRecordByFilter(playSessionsCol, "sid = {:s}", map[string]any{"s": b.Sid})
			if err == nil {
				// A sid belongs to one game; totals only grow, so a smaller one is a late beacon.
				if rec.GetString("play") != play {
					return c.NoContent(http.StatusConflict)
				}
				if b.Active < rec.GetInt("active_sec") {
					return c.NoContent(http.StatusNoContent)
				}
			} else {
				col, cerr := app.FindCollectionByNameOrId(playSessionsCol)
				if cerr != nil {
					return c.NoContent(http.StatusServiceUnavailable)
				}
				rec = core.NewRecord(col)
				rec.Set("sid", b.Sid)
				rec.Set("play", play)
			}
			if b.Game != "" {
				rec.Set("game", b.Game)
			}
			rec.Set("engine", b.Engine)
			rec.Set("active_sec", b.Active)
			rec.Set("sections", b.Sections)
			rec.Set("cards", b.Cards)
			rec.Set("build", b.Build)
			rec.Set("cheated", b.Cheated)
			if err := app.Save(rec); err != nil {
				return c.NoContent(http.StatusBadRequest)
			}
			return c.NoContent(http.StatusNoContent)
		})

		// Games that have sessions, for the panel's picker.
		e.Router.GET("/api/custom/mod/play-stats", requirePerm(permPlayStats, func(c *core.RequestEvent) error {
			type row struct {
				Play     string `db:"play" json:"play"`
				Sessions int    `db:"sessions" json:"sessions"`
				Seconds  int    `db:"seconds" json:"seconds"`
				Last     string `db:"last" json:"last"`
			}
			rows := []row{}
			if err := app.DB().NewQuery(`SELECT play, COUNT(*) AS sessions, COALESCE(SUM(active_sec), 0) AS seconds,
				MAX(updated) AS last FROM {{` + playSessionsCol + `}} GROUP BY play ORDER BY last DESC`).All(&rows); err != nil {
				// No collection yet = nothing collected yet.
				return c.JSON(http.StatusOK, map[string]any{"plays": rows, "error": "play_sessions is not set up"})
			}
			return c.JSON(http.StatusOK, map[string]any{"plays": rows})
		}))

		e.Router.GET("/api/custom/mod/play-stats/report", requirePerm(permPlayStats, func(c *core.RequestEvent) error {
			q := c.Request.URL.Query()
			play := q.Get("play")
			if !playStatsPlayRe.MatchString(play) {
				return c.BadRequestError("Bad play key", nil)
			}
			filter, params := "play = {:p}", map[string]any{"p": play}
			if days, _ := strconv.Atoi(q.Get("days")); days > 0 {
				filter += " && created >= {:since}"
				params["since"] = time.Now().UTC().Add(-time.Duration(days) * 24 * time.Hour).Format("2006-01-02 15:04:05.000Z")
			}
			recs, err := app.FindRecordsByFilter(playSessionsCol, filter, "-created", playStatsReportMax, 0, params)
			if err != nil {
				return c.InternalServerError("Failed to load sessions", err)
			}
			minActive, err := strconv.Atoi(q.Get("min"))
			if err != nil {
				minActive = 30
			}
			return c.JSON(http.StatusOK, playStatsReport(play, recs, minActive, q.Get("cheated") == "1"))
		}))
		return e.Next()
	})
}

// ── Report ──

type psSection struct {
	T string `json:"t"`
	S int    `json:"s"`
	I int    `json:"i"`
}

type psCard struct {
	T   string `json:"t"`
	On  int    `json:"on"`
	Off int    `json:"off"`
	X   int    `json:"x"`
}

type psBuild struct {
	Cards   []string           `json:"cards"`
	Counts  map[string]float64 `json:"counts"`
	Points  map[string]float64 `json:"points"`
	Derived map[string]float64 `json:"derived"`
	Titles  map[string]string  `json:"titles"`
	Labels  map[string]string  `json:"labels"`
	Loaded  bool               `json:"loaded"`
}

type psSession struct {
	created  string
	active   int
	cheated  bool
	sections map[string]psSection
	cards    map[string]psCard
	build    psBuild
}

func psDecode(r *core.Record) psSession {
	s := psSession{created: r.GetString("created"), active: r.GetInt("active_sec"), cheated: r.GetBool("cheated")}
	_ = json.Unmarshal([]byte(r.GetString("sections")), &s.sections)
	_ = json.Unmarshal([]byte(r.GetString("cards")), &s.cards)
	_ = json.Unmarshal([]byte(r.GetString("build")), &s.build)
	return s
}

func psQuantile(sorted []float64, q float64) float64 {
	if len(sorted) == 0 {
		return 0
	}
	return sorted[int(q*float64(len(sorted)-1)+0.5)]
}

type psStat struct {
	Key    string  `json:"key"`
	Label  string  `json:"label"`
	Median float64 `json:"median"`
	P25    float64 `json:"p25"`
	P75    float64 `json:"p75"`
	Min    float64 `json:"min"`
	Max    float64 `json:"max"`
}

func playStatsReport(play string, recs []*core.Record, minActive int, withCheated bool) map[string]any {
	var used []psSession
	excluded := map[string]int{"short": 0, "cheated": 0}
	for _, r := range recs {
		s := psDecode(r)
		switch {
		case s.active < minActive:
			excluded["short"]++
		case !withCheated && (s.cheated || s.build.Loaded):
			excluded["cheated"]++
		default:
			used = append(used, s)
		}
	}
	n := len(used)
	out := map[string]any{"play": play, "total": len(recs), "used": n, "excluded": excluded, "min_active": minActive}
	if n == 0 {
		return out
	}

	// Engaged time.
	times := make([]float64, n)
	sum := 0
	for i, s := range used {
		times[i] = float64(s.active)
		sum += s.active
	}
	sort.Float64s(times)
	edges := []struct {
		label string
		upTo  int
	}{{"< 1 min", 60}, {"1–3 min", 180}, {"3–10 min", 600}, {"10–30 min", 1800}, {"30–60 min", 3600}, {"1 h +", 1 << 30}}
	hist := make([]map[string]any, len(edges))
	for i, e := range edges {
		hist[i] = map[string]any{"label": e.label, "n": 0}
	}
	for _, t := range times {
		for i, e := range edges {
			if int(t) < e.upTo {
				hist[i]["n"] = hist[i]["n"].(int) + 1
				break
			}
		}
	}
	out["time"] = map[string]any{
		"median": psQuantile(times, .5), "p25": psQuantile(times, .25), "p75": psQuantile(times, .75),
		"mean": float64(sum) / float64(n), "max": times[n-1], "sum": sum, "hist": hist,
	}

	// Sessions per day (UTC), oldest first.
	perDay := map[string]int{}
	for _, s := range used {
		if len(s.created) >= 10 {
			perDay[s.created[:10]]++
		}
	}
	days := make([]map[string]any, 0, len(perDay))
	for d, k := range perDay {
		days = append(days, map[string]any{"day": d, "n": k})
	}
	sort.Slice(days, func(a, b int) bool { return days[a]["day"].(string) < days[b]["day"].(string) })
	out["days"] = days

	// Sections in game order: total time, who got there (≥5 s), time among those.
	type secAgg struct {
		ID    string  `json:"id"`
		T     string  `json:"t"`
		I     int     `json:"i"`
		Total int     `json:"total"`
		Reach int     `json:"reach"`
		Avg   float64 `json:"avg"`
	}
	secs := map[string]*secAgg{}
	for _, s := range used {
		for id, v := range s.sections {
			a := secs[id]
			if a == nil {
				a = &secAgg{ID: id, T: v.T, I: v.I}
				secs[id] = a
			}
			a.Total += v.S
			if v.S >= 5 {
				a.Reach++
			}
		}
	}
	secList := make([]*secAgg, 0, len(secs))
	for _, a := range secs {
		if a.Reach > 0 {
			a.Avg = float64(a.Total) / float64(a.Reach)
		}
		secList = append(secList, a)
	}
	sort.Slice(secList, func(a, b int) bool { return secList[a].I < secList[b].I })
	out["sections"] = secList

	// Cards: clicks + how many final builds hold them.
	type cardAgg struct {
		ID    string `json:"id"`
		T     string `json:"t"`
		On    int    `json:"on"`
		Off   int    `json:"off"`
		X     int    `json:"x"`
		Final int    `json:"final"`
	}
	cards := map[string]*cardAgg{}
	card := func(id, t string) *cardAgg {
		a := cards[id]
		if a == nil {
			a = &cardAgg{ID: id, T: id}
			cards[id] = a
		}
		if t != "" && a.T == id {
			a.T = t
		}
		return a
	}
	labels := map[string]string{}
	pointVals := map[string][]float64{}
	finalCards := 0
	combos := map[string]int{}
	for _, s := range used {
		for id, v := range s.cards {
			a := card(id, v.T)
			a.On += v.On
			a.Off += v.Off
			a.X += v.X
		}
		ids := map[string]bool{}
		for _, id := range s.build.Cards {
			ids[id] = true
		}
		keys := make([]string, 0, len(ids))
		for id := range ids {
			card(id, s.build.Titles[id]).Final++
			keys = append(keys, id)
		}
		sort.Strings(keys)
		finalCards += len(keys)
		if len(keys) > 0 {
			combos[strings.Join(keys, ",")]++
		}
		for k, v := range s.build.Labels {
			labels[k] = v
		}
		for k, v := range s.build.Points {
			pointVals[k] = append(pointVals[k], v)
		}
		for k, v := range s.build.Derived {
			pointVals[k] = append(pointVals[k], v)
		}
	}
	cardList := make([]*cardAgg, 0, len(cards))
	for _, a := range cards {
		cardList = append(cardList, a)
	}
	sort.Slice(cardList, func(a, b int) bool { return cardList[a].Final > cardList[b].Final })
	out["cards"] = cardList
	out["avg_cards"] = float64(finalCards) / float64(n)

	stats := []psStat{}
	for k, vals := range pointVals {
		sort.Float64s(vals)
		l := labels[k]
		if l == "" {
			l = k
		}
		stats = append(stats, psStat{Key: k, Label: l, Median: psQuantile(vals, .5), P25: psQuantile(vals, .25),
			P75: psQuantile(vals, .75), Min: vals[0], Max: vals[len(vals)-1]})
	}
	sort.Slice(stats, func(a, b int) bool { return stats[a].Key < stats[b].Key })
	out["points"] = stats

	type combo struct {
		N     int      `json:"n"`
		Cards []string `json:"cards"`
	}
	repeats := []combo{}
	for k, cnt := range combos {
		if cnt < 2 {
			continue
		}
		var titles []string
		for _, id := range strings.Split(k, ",") {
			titles = append(titles, cards[id].T)
		}
		repeats = append(repeats, combo{cnt, titles})
	}
	sort.Slice(repeats, func(a, b int) bool { return repeats[a].N > repeats[b].N })
	if len(repeats) > 10 {
		repeats = repeats[:10]
	}
	out["repeats"] = repeats

	// Latest sessions (records come newest first).
	recent := []map[string]any{}
	for _, s := range used {
		if len(recent) == 40 {
			break
		}
		pts := map[string]float64{}
		for k, v := range s.build.Points {
			pts[k] = v
		}
		for k, v := range s.build.Derived {
			pts[k] = v
		}
		recent = append(recent, map[string]any{"created": s.created, "active": s.active,
			"cards": len(s.build.Cards), "points": pts, "cheated": s.cheated, "loaded": s.build.Loaded})
	}
	out["recent"] = recent
	out["labels"] = labels
	return out
}
