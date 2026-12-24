// Drafts of the CYOA editor in the author's account (cyoa_projects + cyoa_project_pics,
// pb_scripts/2026-12-22_cyoa_projects.py). Answers 503 until the collections exist.
//
// The editor lives on its own subdomain: a project opened in it may carry somebody else's script, so it
// never sees the site token. /connect-editor on the main site hands it a key of its own that opens these
// routes and nothing else, and only to the origins below.
//
// A project is a gzipped JSON whose pictures and sounds are replaced by "pic:<hash>:<mime>"; they are
// stored once per author under the hash of their bytes. The editor sends them already compressed; the
// server checks type and weight and never unpacks or recompresses anything. Limits are those of the
// hosting (getUserMaxZipSize, getUserGameLimit), so one number per user covers both.
package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/filesystem"
	"github.com/pocketbase/pocketbase/tools/security"
)

const (
	cpCol     = "cyoa_projects"
	cpPicsCol = "cyoa_project_pics"

	cpKeyType = "cyoa_projects"
	cpKeyLife = 30 * 24 * time.Hour

	cpMaxDoc   = 24 << 20  // gzipped JSON without pictures
	cpMaxPic   = 4 << 20   // AVIF, WebP, GIF, sound
	cpMaxPlain = 512 << 10 // PNG, JPEG, BMP, SVG: heavier ones were not compressed by the editor
	cpMaxPics  = 4000
	cpMaxBatch = 16 << 20 // one request with pictures, either way

	cpMost     = 10               // versions, the current one included: what the field `files` takes
	cpKeep     = 3                // of them the author's own saves, and of hours, days and weeks each, as far as there is room
	cpMineStep = 10 * time.Minute // saves by hand closer than this count as one: Ctrl+S is a habit
	cpOldMax   = 40 << 20         // all earlier versions of a project, with the pictures only they have
	cpMinGap   = 5 * time.Second  // between two saves of one project
	cpPicGrace = 24 * time.Hour
)

var (
	cpGameRe = regexp.MustCompile(`^[A-Za-z0-9-]{8,64}$`)
	cpHashRe = regexp.MustCompile(`^[0-9a-f]{32}$`)

	cpLocks   sync.Map                 // user id -> *sync.Mutex: one save at a time per author
	cpReading = make(chan struct{}, 4) // batches of pictures held in memory at once
	cpSwept   sync.Map                 // user id -> time.Time
)

type cpVersion struct {
	Rev   int      `json:"rev"`
	File  string   `json:"file"`
	Time  int64    `json:"time"` // ms
	Bytes int64    `json:"bytes"`
	Pics  []string `json:"pics"`
	What  string   `json:"what,omitempty"` // what changed in its hour, in the words of the editor
	Mine  bool     `json:"mine,omitempty"` // saved by the author's hand, not by the clock
}

type cpMeta struct {
	Base   int      `json:"base"` // the revision this save was made from, 0 = new
	Name   string   `json:"name"`
	Rows   int      `json:"rows"`
	Cards  int      `json:"cards"`
	Colors []string `json:"colors"`
	Pics   []string `json:"pics"`
	What   string   `json:"what"`
	Mine   bool     `json:"mine"`
}

// Where the editor may live: CYOA Brew, a reserved subdomain served outside this site.
func cpOrigins() []string {
	if v := os.Getenv("CYOA_EDITOR_ORIGINS"); v != "" {
		return strings.Split(v, ",")
	}
	return []string{"https://brew.cyoa.cafe"}
}

// Tied to the user's tokenKey: changing the password revokes it like any other session.
func cpSecret(user *core.Record) string {
	return user.TokenKey() + "|" + cpKeyType + "|" + user.Collection().AuthToken.Secret
}

func cpNewKey(user *core.Record) (string, error) {
	return security.NewJWT(jwt.MapClaims{"id": user.Id, "type": cpKeyType}, cpSecret(user), cpKeyLife)
}

func cpUser(app core.App, r *http.Request) *core.Record {
	key := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	claims, err := security.ParseUnverifiedJWT(key)
	if err != nil || claims["type"] != cpKeyType {
		return nil
	}
	id, _ := claims["id"].(string)
	user, err := app.FindRecordById("users", id)
	if err != nil {
		return nil
	}
	if _, err := security.ParseJWT(key, cpSecret(user)); err != nil {
		return nil
	}
	return user
}

func cpFail(e *core.RequestEvent, status int, code string, more map[string]any) error {
	out := map[string]any{"code": code}
	for k, v := range more {
		out[k] = v
	}
	return e.JSON(status, out)
}

func registerCyoaProjects(app core.App) {
	app.OnServe().BindFunc(func(se *core.ServeEvent) error {
		g := se.Router.Group("/api/custom/cyoa-projects")

		// The only route for the site itself, with the site token.
		g.POST("/key", func(e *core.RequestEvent) error {
			var body struct {
				Origin string `json:"origin"`
			}
			if err := e.BindBody(&body); err != nil || !slices.Contains(cpOrigins(), body.Origin) {
				return cpFail(e, http.StatusForbidden, "unknown_editor", nil)
			}
			key, err := cpNewKey(e.Auth)
			if err != nil {
				return cpFail(e, http.StatusInternalServerError, "failed", nil)
			}
			return e.JSON(http.StatusOK, map[string]any{"key": key, "origin": body.Origin, "name": cpUserName(e.Auth), "user": e.Auth.Id})
		}).Bind(apis.RequireAuth("users"))

		se.Router.POST("/oauth2/editor-key", func(e *core.RequestEvent) error { return cpSilentKey(app, e) })

		// Before a page of the site takes anything from the window that opened it (/publish-from-editor).
		g.GET("/editor", func(e *core.RequestEvent) error {
			if !slices.Contains(cpOrigins(), e.Request.URL.Query().Get("origin")) {
				return cpFail(e, http.StatusForbidden, "unknown_editor", nil)
			}
			return e.JSON(http.StatusOK, map[string]any{"ok": true})
		})

		with := func(do func(e *core.RequestEvent, user *core.Record) error) func(e *core.RequestEvent) error {
			return func(e *core.RequestEvent) error {
				user := cpUser(app, e.Request)
				if user == nil {
					return cpFail(e, http.StatusUnauthorized, "sign_in", nil)
				}
				if _, err := app.FindCachedCollectionByNameOrId(cpPicsCol); err != nil {
					return cpFail(e, http.StatusServiceUnavailable, "no_storage", nil)
				}
				e.Response.Header().Set("Cache-Control", "no-store")
				return do(e, user)
			}
		}
		g.GET("", with(func(e *core.RequestEvent, user *core.Record) error { return cpList(app, e, user) }))
		g.GET("/game/{game}", with(func(e *core.RequestEvent, user *core.Record) error { return cpOpen(app, e, user) }))
		g.POST("/game/{game}", with(func(e *core.RequestEvent, user *core.Record) error { return cpSave(app, e, user) })).
			Bind(apis.BodyLimit(cpMaxDoc + 1<<20))
		g.DELETE("/game/{game}", with(func(e *core.RequestEvent, user *core.Record) error { return cpDelete(app, e, user) }))
		g.POST("/pics/missing", with(func(e *core.RequestEvent, user *core.Record) error { return cpMissing(app, e, user) }))
		g.POST("/pics/put", with(func(e *core.RequestEvent, user *core.Record) error { return cpPutPics(app, e, user) })).
			Bind(apis.BodyLimit(cpMaxBatch + 1<<20))
		g.POST("/pics/get", with(func(e *core.RequestEvent, user *core.Record) error { return cpGetPics(app, e, user) }))
		return se.Next()
	})
}

// Connects the editor without a window or a question, the way the forum signs in: by the pb_auth cookie of
// /oauth2 (pocketbase.ts, syncSsoCookie). A browser sends that cookie from every subdomain, games of authors
// included, so the Origin decides who gets an answer.
func cpSilentKey(app core.App, e *core.RequestEvent) error {
	origin := e.Request.Header.Get("Origin")
	if !slices.Contains(cpOrigins(), origin) {
		return cpFail(e, http.StatusForbidden, "unknown_editor", nil)
	}
	h := e.Response.Header()
	h.Set("Access-Control-Allow-Origin", origin)
	h.Set("Access-Control-Allow-Credentials", "true")
	h.Add("Vary", "Origin")
	h.Set("Cache-Control", "no-store")
	var user *core.Record
	if ck, err := e.Request.Cookie("pb_auth"); err == nil && ck.Value != "" {
		if rec, err := app.FindAuthRecordByToken(ck.Value, core.TokenTypeAuth); err == nil && rec.Collection().Name == "users" {
			user = rec
		}
	}
	if user == nil {
		// Signed out on the site is not the same as a cookie the browser has dropped by itself.
		if _, err := e.Request.Cookie("pb_out"); err == nil {
			return cpFail(e, http.StatusUnauthorized, "signed_out", nil)
		}
		return cpFail(e, http.StatusUnauthorized, "sign_in", nil)
	}
	key, err := cpNewKey(user)
	if err != nil {
		return cpFail(e, http.StatusInternalServerError, "failed", nil)
	}
	setSsoCookie(e, user)
	return e.JSON(http.StatusOK, map[string]any{"key": key, "name": cpUserName(user), "user": user.Id})
}

// Reissues the 30-day cookie, with the attributes pocketbase.ts gives it, so that it is overwritten in place.
func setSsoCookie(e *core.RequestEvent, user *core.Record) {
	if fresh, err := user.NewAuthToken(); err == nil {
		http.SetCookie(e.Response, &http.Cookie{
			Name: "pb_auth", Value: fresh, Path: "/oauth2", MaxAge: 2592000, Secure: true, SameSite: http.SameSiteLaxMode,
		})
	}
}

func cpUserName(user *core.Record) string {
	if n := strings.TrimSpace(user.GetString("name")); n != "" {
		return n
	}
	return user.GetString("username")
}

func cpFind(app core.App, user, game string) *core.Record {
	rec, err := app.FindFirstRecordByFilter(cpCol, "user = {:u} && game = {:g}", dbx.Params{"u": user, "g": game})
	if err != nil {
		return nil
	}
	return rec
}

func cpVersionsOf(rec *core.Record) []cpVersion {
	var out []cpVersion
	_ = rec.UnmarshalJSONField("versions", &out)
	return out
}

func cpList(app core.App, e *core.RequestEvent, user *core.Record) error {
	recs, err := app.FindRecordsByFilter(cpCol, "user = {:u}", "-saved", 0, 0, dbx.Params{"u": user.Id})
	if err != nil {
		return cpFail(e, http.StatusInternalServerError, "failed", nil)
	}
	out := make([]map[string]any, 0, len(recs))
	for _, rec := range recs {
		versions := cpVersionsOf(rec)
		if len(versions) == 0 {
			continue
		}
		older := make([]map[string]any, 0, len(versions))
		for _, v := range versions[:len(versions)-1] {
			older = append(older, map[string]any{"rev": v.Rev, "time": v.Time, "what": v.What, "mine": v.Mine})
		}
		slices.Reverse(older)
		out = append(out, map[string]any{
			"game": rec.GetString("game"), "name": rec.GetString("name"), "rev": rec.GetInt("rev"),
			"time": versions[len(versions)-1].Time, "bytes": rec.GetInt("bytes"),
			"rows": rec.GetInt("rows"), "cards": rec.GetInt("cards"), "colors": rec.Get("colors"), "older": older,
		})
	}
	return e.JSON(http.StatusOK, map[string]any{
		"projects": out, "name": cpUserName(user), "max_games": getUserGameLimit(user), "max_bytes": getUserMaxZipSize(user),
		"history": true, // the editor sends `what` and spares the server its minute-by-minute saves
	})
}

func cpOpen(app core.App, e *core.RequestEvent, user *core.Record) error {
	rec := cpFind(app, user.Id, e.Request.PathValue("game"))
	if rec == nil {
		return cpFail(e, http.StatusNotFound, "gone", nil)
	}
	want := e.Request.URL.Query().Get("rev")
	for _, v := range cpVersionsOf(rec) {
		if fmt.Sprint(v.Rev) != want {
			continue
		}
		data, err := cpReadFile(app, rec, v.File, cpMaxDoc)
		if err != nil {
			return cpFail(e, http.StatusBadGateway, "failed", nil)
		}
		return e.Blob(http.StatusOK, "application/octet-stream", data)
	}
	return cpFail(e, http.StatusNotFound, "gone", nil)
}

func cpReadFile(app core.App, rec *core.Record, name string, limit int64) ([]byte, error) {
	fsys, err := app.NewFilesystem()
	if err != nil {
		return nil, err
	}
	defer fsys.Close()
	r, err := fsys.GetReader(rec.BaseFilesPath() + "/" + name)
	if err != nil {
		return nil, err
	}
	defer r.Close()
	return io.ReadAll(io.LimitReader(r, limit))
}

// Autosave comes every few minutes, so "the last ten" would be half an hour. What stays: the current version, the
// author's last saves by hand, and the last ones of the last hours, days and weeks that have any, the nearest of each
// first, until all places are taken. Counted by what is there and not by age, so a project left alone for a year keeps
// its history. Oldest first, in and out.
func cpThin(versions []cpVersion, next cpVersion) []cpVersion {
	last := func(size time.Duration, from int64, mine bool) []int {
		var revs []int
		for i := len(versions) - 1; i >= 0 && len(revs) < cpKeep; i-- {
			if at := versions[i].Time / size.Milliseconds(); at != from && (versions[i].Mine || !mine) {
				revs = append(revs, versions[i].Rev)
				from = at
			}
		}
		return revs
	}
	keep := map[int]bool{next.Rev: true}
	add := func(revs []int, n int) {
		if n < len(revs) && len(keep) < cpMost {
			keep[revs[n]] = true
		}
	}
	from := int64(-1)
	if next.Mine {
		from = next.Time / cpMineStep.Milliseconds()
	}
	mine := last(cpMineStep, from, true)
	for n := range mine {
		add(mine, n)
	}
	var clock [][]int
	for _, size := range []time.Duration{time.Hour, 24 * time.Hour, 7 * 24 * time.Hour} {
		clock = append(clock, last(size, next.Time/size.Milliseconds(), false))
	}
	for n := range cpKeep {
		for _, revs := range clock {
			add(revs, n)
		}
	}
	return slices.DeleteFunc(append(slices.Clone(versions), next), func(v cpVersion) bool { return !keep[v.Rev] })
}

// Earlier versions go until the rest, with the pictures the current one does not have, is light enough: the oldest
// first, those saved by hand last.
func cpLighten(versions []cpVersion, sizes map[string]int64) []cpVersion {
	now := versions[len(versions)-1]
	seen, keep := map[string]bool{}, map[int]bool{now.Rev: true}
	for _, h := range now.Pics {
		seen[h] = true
	}
	var total int64
	for _, mine := range []bool{true, false} {
		for i := len(versions) - 2; i >= 0; i-- {
			v := versions[i]
			if v.Mine != mine {
				continue
			}
			total += v.Bytes
			for _, h := range v.Pics {
				if !seen[h] {
					seen[h] = true
					total += sizes[h]
				}
			}
			if total > cpOldMax {
				return slices.DeleteFunc(slices.Clone(versions), func(v cpVersion) bool { return !keep[v.Rev] })
			}
			keep[v.Rev] = true
		}
	}
	return versions
}

func cpSave(app core.App, e *core.RequestEvent, user *core.Record) error {
	game := e.Request.PathValue("game")
	if !cpGameRe.MatchString(game) {
		return cpFail(e, http.StatusBadRequest, "bad_request", nil)
	}
	if err := e.Request.ParseMultipartForm(cpMaxDoc); err != nil {
		return cpFail(e, http.StatusRequestEntityTooLarge, "too_big", nil)
	}
	defer e.Request.MultipartForm.RemoveAll()
	var meta cpMeta
	if json.Unmarshal([]byte(e.Request.FormValue("meta")), &meta) != nil || len(meta.Pics) > cpMaxPics || len(meta.Colors) > 3 {
		return cpFail(e, http.StatusBadRequest, "bad_request", nil)
	}
	for _, c := range meta.Colors {
		if len(c) > 40 {
			return cpFail(e, http.StatusBadRequest, "bad_request", nil)
		}
	}
	for _, h := range meta.Pics {
		if !cpHashRe.MatchString(h) {
			return cpFail(e, http.StatusBadRequest, "bad_request", nil)
		}
	}
	slices.Sort(meta.Pics)
	meta.Pics = slices.Compact(meta.Pics)
	part, _, err := e.Request.FormFile("project")
	if err != nil {
		return cpFail(e, http.StatusBadRequest, "bad_request", nil)
	}
	defer part.Close()
	doc, err := io.ReadAll(io.LimitReader(part, cpMaxDoc+1))
	if err != nil || len(doc) > cpMaxDoc {
		return cpFail(e, http.StatusRequestEntityTooLarge, "too_big", nil)
	}
	if !bytes.HasPrefix(doc, []byte{0x1f, 0x8b}) {
		return cpFail(e, http.StatusBadRequest, "bad_request", nil)
	}

	defer cpLock(user.Id)()
	now := time.Now()
	rec := cpFind(app, user.Id, game)
	var versions []cpVersion
	if rec == nil {
		n, err := app.CountRecords(cpCol, dbx.HashExp{"user": user.Id})
		if err != nil {
			return cpFail(e, http.StatusInternalServerError, "failed", nil)
		}
		if limit := getUserGameLimit(user); int(n) >= limit {
			return cpFail(e, http.StatusForbidden, "too_many", map[string]any{"limit": limit})
		}
		col, err := app.FindCollectionByNameOrId(cpCol)
		if err != nil {
			return cpFail(e, http.StatusServiceUnavailable, "no_storage", nil)
		}
		rec = core.NewRecord(col)
		rec.Set("user", user.Id)
		rec.Set("game", game)
	} else {
		versions = cpVersionsOf(rec)
		if meta.Base != rec.GetInt("rev") {
			return cpFail(e, http.StatusConflict, "newer", map[string]any{"rev": rec.GetInt("rev")})
		}
		if n := len(versions); n > 0 && now.UnixMilli()-versions[n-1].Time < cpMinGap.Milliseconds() {
			return cpFail(e, http.StatusTooManyRequests, "slow_down", nil)
		}
	}

	hashes := slices.Clone(meta.Pics)
	for _, v := range versions {
		hashes = append(hashes, v.Pics...)
	}
	slices.Sort(hashes)
	stored, err := cpSizes(app, user.Id, slices.Compact(hashes))
	if err != nil {
		return cpFail(e, http.StatusInternalServerError, "failed", nil)
	}
	missing := []string{}
	total := int64(len(doc))
	for _, h := range meta.Pics {
		size, ok := stored[h]
		if !ok {
			missing = append(missing, h)
		}
		total += size
	}
	if len(missing) > 0 {
		return cpFail(e, http.StatusUnprocessableEntity, "missing", map[string]any{"missing": missing})
	}
	if limit := getUserMaxZipSize(user); total > limit {
		return cpFail(e, http.StatusRequestEntityTooLarge, "too_big", map[string]any{"bytes": total, "limit": limit})
	}

	rev := rec.GetInt("rev") + 1
	file, err := filesystem.NewFileFromBytes(doc, fmt.Sprintf("r%d.gz", rev))
	if err != nil {
		return cpFail(e, http.StatusInternalServerError, "failed", nil)
	}
	versions = cpLighten(cpThin(versions, cpVersion{Rev: rev, File: file.Name, Time: now.UnixMilli(), Bytes: int64(len(doc)), Pics: meta.Pics,
		What: cutRunes(strings.TrimSpace(meta.What), 120), Mine: meta.Mine}), stored)
	files := make([]any, 0, len(versions))
	for _, v := range versions[:len(versions)-1] {
		files = append(files, v.File)
	}
	rec.Set("files", append(files, file))
	rec.Set("versions", versions)
	rec.Set("rev", rev)
	rec.Set("name", cutRunes(strings.TrimSpace(meta.Name), 200))
	rec.Set("rows", max(0, meta.Rows))
	rec.Set("cards", max(0, meta.Cards))
	rec.Set("colors", meta.Colors)
	rec.Set("bytes", total)
	rec.Set("saved", now.UTC())
	rec.Set("warned", "")
	if err := app.Save(rec); err != nil {
		app.Logger().Error("cyoa project: save", "user", user.Id, "game", game, "error", err.Error())
		return cpFail(e, http.StatusInternalServerError, "failed", nil)
	}
	if at, ok := cpSwept.Load(user.Id); !ok || now.Sub(at.(time.Time)) > time.Hour {
		cpSwept.Store(user.Id, now)
		go func() {
			defer cpLock(user.Id)()
			cpSweep(app, user.Id, time.Now().Add(-cpPicGrace))
		}()
	}
	return e.JSON(http.StatusOK, map[string]any{"rev": rev, "time": now.UnixMilli(), "bytes": total})
}

func cpDelete(app core.App, e *core.RequestEvent, user *core.Record) error {
	defer cpLock(user.Id)()
	if rec := cpFind(app, user.Id, e.Request.PathValue("game")); rec != nil {
		if err := app.Delete(rec); err != nil {
			return cpFail(e, http.StatusInternalServerError, "failed", nil)
		}
		cpSweep(app, user.Id, time.Now().Add(-cpPicGrace))
	}
	return e.JSON(http.StatusOK, map[string]any{"ok": true})
}

func cpLock(user string) func() {
	mu, _ := cpLocks.LoadOrStore(user, &sync.Mutex{})
	mu.(*sync.Mutex).Lock()
	return mu.(*sync.Mutex).Unlock
}

func cutRunes(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

// Deletes the author's pictures that no kept version names. `before` spares what is being uploaded for a
// save that has not come yet.
func cpSweep(app core.App, user string, before time.Time) {
	recs, err := app.FindRecordsByFilter(cpCol, "user = {:u}", "", 0, 0, dbx.Params{"u": user})
	if err != nil {
		return
	}
	used := map[string]bool{}
	for _, rec := range recs {
		for _, v := range cpVersionsOf(rec) {
			for _, h := range v.Pics {
				used[h] = true
			}
		}
	}
	pics, err := app.FindRecordsByFilter(cpPicsCol, "user = {:u} && created < {:t}", "", 0, 0,
		dbx.Params{"u": user, "t": before.UTC().Format("2006-01-02 15:04:05.000Z")})
	if err != nil {
		return
	}
	for _, pic := range pics {
		if !used[pic.GetString("hash")] {
			if err := app.Delete(pic); err != nil {
				app.Logger().Warn("cyoa project: sweep", "pic", pic.Id, "error", err.Error())
			}
		}
	}
}

// The author's stored pictures among `hashes`, with their weight.
func cpSizes(app core.App, user string, hashes []string) (map[string]int64, error) {
	out := make(map[string]int64, len(hashes))
	for chunk := range slices.Chunk(hashes, 400) {
		in := make([]any, len(chunk))
		for i, h := range chunk {
			in[i] = h
		}
		var rows []struct {
			Hash string `db:"hash"`
			Size int64  `db:"size"`
		}
		if err := app.DB().Select("hash", "size").From(cpPicsCol).
			Where(dbx.HashExp{"user": user}).AndWhere(dbx.In("hash", in...)).All(&rows); err != nil {
			return nil, err
		}
		for _, r := range rows {
			out[r.Hash] = r.Size
		}
	}
	return out, nil
}

func cpHashes(e *core.RequestEvent) ([]string, bool) {
	var body struct {
		Hashes []string `json:"hashes"`
	}
	if err := e.BindBody(&body); err != nil || len(body.Hashes) > cpMaxPics {
		return nil, false
	}
	for _, h := range body.Hashes {
		if !cpHashRe.MatchString(h) {
			return nil, false
		}
	}
	return body.Hashes, true
}

func cpMissing(app core.App, e *core.RequestEvent, user *core.Record) error {
	hashes, ok := cpHashes(e)
	if !ok {
		return cpFail(e, http.StatusBadRequest, "bad_request", nil)
	}
	stored, err := cpSizes(app, user.Id, hashes)
	if err != nil {
		return cpFail(e, http.StatusInternalServerError, "failed", nil)
	}
	missing := []string{}
	for _, h := range hashes {
		if _, ok := stored[h]; !ok {
			missing = append(missing, h)
		}
	}
	return e.JSON(http.StatusOK, map[string]any{"missing": missing})
}

// How heavy a file of this kind may be, by its first bytes; 0 = not taken.
func cpAllowed(data []byte) int {
	if len(data) > 12 && string(data[4:8]) == "ftyp" {
		switch string(data[8:12]) {
		case "avif", "avis", "M4A ":
			return cpMaxPic
		}
		return 0
	}
	switch t, _, _ := strings.Cut(http.DetectContentType(data), ";"); t {
	case "image/webp", "image/gif", "audio/mpeg", "audio/wave", "application/ogg":
		return cpMaxPic
	case "image/png", "image/jpeg", "image/bmp":
		return cpMaxPlain
	case "text/xml", "text/plain", "text/html":
		if bytes.Contains(data[:min(len(data), 2048)], []byte("<svg")) {
			return cpMaxPlain
		}
	}
	// MP3 without an ID3 tag, AAC: a frame header.
	if len(data) > 2 && data[0] == 0xff && data[1]&0xe0 == 0xe0 {
		return cpMaxPic
	}
	return 0
}

// One multipart request with many small files named by their hash: a request per picture would double
// itself with a CORS preflight.
func cpPutPics(app core.App, e *core.RequestEvent, user *core.Record) error {
	if err := e.Request.ParseMultipartForm(cpMaxBatch); err != nil {
		return cpFail(e, http.StatusRequestEntityTooLarge, "too_big", nil)
	}
	defer e.Request.MultipartForm.RemoveAll()
	parts := e.Request.MultipartForm.File["pic"]
	if len(parts) == 0 || len(parts) > 200 {
		return cpFail(e, http.StatusBadRequest, "bad_request", nil)
	}
	col, err := app.FindCollectionByNameOrId(cpPicsCol)
	if err != nil {
		return cpFail(e, http.StatusServiceUnavailable, "no_storage", nil)
	}
	names := make([]string, 0, len(parts))
	var incoming int64
	for _, p := range parts {
		if !cpHashRe.MatchString(p.Filename) {
			return cpFail(e, http.StatusBadRequest, "bad_request", nil)
		}
		names = append(names, p.Filename)
		incoming += p.Size
	}

	// Pictures sent but never saved into a project are swept after a day; this keeps that day bounded.
	var today struct {
		Bytes int64 `db:"bytes"`
	}
	_ = app.DB().NewQuery("SELECT COALESCE(SUM(size), 0) AS bytes FROM " + cpPicsCol + " WHERE user = {:u} AND created >= {:t}").
		Bind(dbx.Params{"u": user.Id, "t": time.Now().UTC().Add(-24 * time.Hour).Format("2006-01-02 15:04:05.000Z")}).One(&today)
	if today.Bytes+incoming > max(defaultDailyUploadBytes, 2*getUserMaxZipSize(user)) {
		return cpFail(e, http.StatusTooManyRequests, "daily_limit", nil)
	}
	stored, err := cpSizes(app, user.Id, names)
	if err != nil {
		return cpFail(e, http.StatusInternalServerError, "failed", nil)
	}

	var (
		mu      sync.Mutex
		wg      sync.WaitGroup
		refused = map[string]string{}
		slots   = make(chan struct{}, 6)
	)
	refuse := func(hash, why string) { mu.Lock(); refused[hash] = why; mu.Unlock() }
	for _, p := range parts {
		hash := p.Filename
		if _, ok := stored[hash]; ok {
			continue
		}
		stored[hash] = p.Size // the same file twice in one request
		slots <- struct{}{}
		wg.Add(1)
		go func() {
			defer func() { <-slots; wg.Done() }()
			f, err := p.Open()
			if err != nil {
				refuse(hash, "failed")
				return
			}
			defer f.Close()
			data, err := io.ReadAll(io.LimitReader(f, cpMaxPic+1))
			sum := sha256.Sum256(data)
			if err != nil {
				refuse(hash, "failed")
				return
			}
			if limit := cpAllowed(data); limit == 0 {
				refuse(hash, "type")
				return
			} else if len(data) > limit {
				refuse(hash, "heavy")
				return
			}
			if hex.EncodeToString(sum[:16]) != hash {
				refuse(hash, "damaged")
				return
			}
			file, err := filesystem.NewFileFromBytes(data, hash+".bin")
			if err != nil {
				refuse(hash, "failed")
				return
			}
			rec := core.NewRecord(col)
			rec.Set("user", user.Id)
			rec.Set("hash", hash)
			rec.Set("size", len(data))
			rec.Set("file", file)
			if err := app.Save(rec); err != nil {
				// Another tab may have been faster: then it is there.
				if now, serr := cpSizes(app, user.Id, []string{hash}); serr != nil || len(now) == 0 {
					app.Logger().Error("cyoa project: picture", "user", user.Id, "error", err.Error())
					refuse(hash, "failed")
				}
			}
		}()
	}
	wg.Wait()
	return e.JSON(http.StatusOK, map[string]any{"refused": refused})
}

// Answers with as many of the asked pictures as fit in one batch, each as hash (32 bytes), length (uint32,
// big endian), bytes. The editor asks again for the rest; a hash that is not stored has length 0.
func cpGetPics(app core.App, e *core.RequestEvent, user *core.Record) error {
	hashes, ok := cpHashes(e)
	if !ok || len(hashes) == 0 {
		return cpFail(e, http.StatusBadRequest, "bad_request", nil)
	}
	stored, err := cpSizes(app, user.Id, hashes)
	if err != nil {
		return cpFail(e, http.StatusInternalServerError, "failed", nil)
	}
	batch := make([]string, 0, len(hashes))
	var weight int64
	for _, h := range hashes {
		if len(batch) == 200 || len(batch) > 0 && weight+stored[h] > cpMaxBatch {
			break
		}
		weight += stored[h]
		batch = append(batch, h)
	}
	cpReading <- struct{}{}
	defer func() { <-cpReading }()

	found := make([][]byte, len(batch))
	failed := false
	var mu sync.Mutex
	var wg sync.WaitGroup
	slots := make(chan struct{}, 8)
	for i, h := range batch {
		if _, ok := stored[h]; !ok {
			continue
		}
		slots <- struct{}{}
		wg.Add(1)
		go func() {
			defer func() { <-slots; wg.Done() }()
			rec, err := app.FindFirstRecordByFilter(cpPicsCol, "user = {:u} && hash = {:h}", dbx.Params{"u": user.Id, "h": h})
			var data []byte
			if err == nil {
				data, err = cpReadFile(app, rec, rec.GetString("file"), cpMaxPic)
			}
			if err != nil {
				mu.Lock()
				failed = true
				mu.Unlock()
				return
			}
			found[i] = data
		}()
	}
	wg.Wait()
	if failed {
		return cpFail(e, http.StatusBadGateway, "failed", nil)
	}
	out := make([]byte, 0, int(weight)+36*len(batch))
	for i, h := range batch {
		out = append(out, h...)
		out = binary.BigEndian.AppendUint32(out, uint32(len(found[i])))
		out = append(out, found[i]...)
	}
	return e.Blob(http.StatusOK, "application/octet-stream", out)
}
