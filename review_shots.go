// Cover shots for /moderator/triage: the laptop worker (CYOA Harvester/screenshot/triage_shooter.js)
// opens a queued game, sends a clean frame and the same frame with numbers on everything clickable;
// the reviewer answers with numbers. Jobs live in memory, frames in storage; no schema.
package main

import (
	"crypto/subtle"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/filesystem"
	"github.com/pocketbase/pocketbase/tools/router"
)

const (
	shotDir       = "_triage_frames/"
	shotMaxBytes  = 8 << 20
	shotTimeout   = 2 * time.Minute
	shotWorkerTTL = 45 * time.Second
	shotPollWait  = 25 * time.Second
)

// number | grid cell | action
var shotCommandRe = regexp.MustCompile(`^(\d{1,4}|[a-l]([1-9]|1[0-6])|down|up|back|reset)$`)

type shotJob struct {
	ID       string   `json:"id"`
	URL      string   `json:"url"`
	Frame    string   `json:"frame"`
	Sig      string   `json:"sig"`
	Commands []string `json:"commands"`
	Close    bool     `json:"close,omitempty"`
	at       time.Time
	taken    bool
}

type shotMeta struct {
	Frame string `json:"frame"`
	Sig   string `json:"sig"`
	Error string `json:"error,omitempty"`
}

type shotState struct {
	mu   sync.Mutex
	jobs map[string]*shotJob // by queue record id
	drop []string            // sessions the worker should close
	seen time.Time
	wake chan struct{}
}

var shots = &shotState{jobs: map[string]*shotJob{}, wake: make(chan struct{}, 1)}

func (s *shotState) ping() {
	select {
	case s.wake <- struct{}{}:
	default:
	}
}

func shotURLAllowed(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.Scheme == "https" && u.User == nil && strings.HasSuffix(u.Hostname(), ".cyoa.cafe")
}

func shotReadMeta(app core.App, id string) shotMeta {
	m := shotMeta{}
	fsys, err := app.NewFilesystem()
	if err != nil {
		return m
	}
	defer fsys.Close()
	r, err := fsys.GetReader(shotDir + id + "/meta.json")
	if err != nil {
		return m
	}
	defer r.Close()
	_ = json.NewDecoder(r).Decode(&m)
	return m
}

// shotDrop forgets the frames of a decided game and tells the worker to close it.
func shotDrop(app core.App, id string) {
	shots.mu.Lock()
	delete(shots.jobs, id)
	if len(shots.drop) < 100 {
		shots.drop = append(shots.drop, id)
	}
	shots.mu.Unlock()
	shots.ping()
	if fsys, err := app.NewFilesystem(); err == nil {
		defer fsys.Close()
		fsys.DeletePrefix(shotDir + id + "/")
	}
}

func shotGame(app core.App, c *core.RequestEvent) (*core.Record, error) {
	r, err := rwItem(app, c, "awaiting_review")
	if err != nil {
		return nil, err
	}
	if !shotURLAllowed(r.GetString("hosted_url")) {
		return nil, c.BadRequestError("No hosted game to open.", nil)
	}
	return r, nil
}

func shotStatus(app core.App, c *core.RequestEvent) error {
	id := c.Request.PathValue("id")
	meta := shotReadMeta(app, id)
	shots.mu.Lock()
	job, online := shots.jobs[id], time.Since(shots.seen) < shotWorkerTTL
	state := "none"
	switch {
	case job != nil && time.Since(job.at) < shotTimeout:
		state = "working"
	case job != nil:
		state, meta.Error = "error", "Worker did not answer."
	case meta.Error != "":
		state = "error"
	case meta.Frame != "":
		state = "ready"
	}
	shots.mu.Unlock()
	c.Response.Header().Set("Cache-Control", "no-store")
	return c.JSON(http.StatusOK, map[string]any{"state": state, "frame": meta.Frame, "error": meta.Error, "worker": online})
}

func shotImage(app core.App, c *core.RequestEvent) error {
	which := c.Request.PathValue("which")
	if which != "clean" && which != "marked" {
		return c.NotFoundError("file not found", nil)
	}
	rec, err := rwItem(app, c)
	if err != nil {
		return err
	}
	fsys, err := app.NewFilesystem()
	if err != nil {
		return c.InternalServerError("storage unavailable", err)
	}
	defer fsys.Close()
	r, err := fsys.GetReader(shotDir + rec.Id + "/" + which + ".webp")
	if err != nil {
		return c.NotFoundError("no frame yet", err)
	}
	defer r.Close()
	c.Response.Header().Set("Content-Type", "image/webp")
	c.Response.Header().Set("Cache-Control", "no-store")
	c.Response.WriteHeader(http.StatusOK)
	_, err = io.Copy(c.Response, r)
	return err
}

// POST {frame, commands: "3 4 down"}. No commands = take a shot.
func shotCommand(app core.App, c *core.RequestEvent) error {
	rec, err := shotGame(app, c)
	if err != nil {
		return err
	}
	var body struct {
		Frame    string `json:"frame"`
		Commands string `json:"commands"`
	}
	if err := c.BindBody(&body); err != nil {
		return c.BadRequestError("invalid body", err)
	}
	cmds := strings.Fields(strings.ToLower(strings.ReplaceAll(body.Commands, ",", " ")))
	if len(cmds) > 40 {
		return c.BadRequestError("Too many commands.", nil)
	}
	for _, x := range cmds {
		if !shotCommandRe.MatchString(x) {
			return c.BadRequestError("Unknown command: "+truncateRunes(x, 20), nil)
		}
	}
	meta := shotReadMeta(app, rec.Id)
	if len(cmds) > 0 && (meta.Frame == "" || body.Frame != meta.Frame) {
		return c.Error(http.StatusConflict, "Frame changed, look again.", nil)
	}
	shots.mu.Lock()
	defer shots.mu.Unlock()
	if time.Since(shots.seen) >= shotWorkerTTL {
		return c.Error(http.StatusServiceUnavailable, "Worker is not running.", nil)
	}
	if j := shots.jobs[rec.Id]; j != nil && time.Since(j.at) < shotTimeout {
		return c.Error(http.StatusConflict, "Still working.", nil)
	}
	shots.jobs[rec.Id] = &shotJob{ID: rec.Id, URL: rec.GetString("hosted_url"), Frame: meta.Frame,
		Sig: meta.Sig, Commands: cmds, at: time.Now()}
	shots.ping()
	return c.JSON(http.StatusOK, map[string]any{"ok": true})
}

// ── worker side (WORKER_TOKEN, same secret as the worker hub) ─────────────────

func shotWorker(fn func(*core.RequestEvent) error) func(*core.RequestEvent) error {
	return func(c *core.RequestEvent) error {
		token := os.Getenv("WORKER_TOKEN")
		got := strings.TrimPrefix(c.Request.Header.Get("Authorization"), "Bearer ")
		if token == "" || subtle.ConstantTimeCompare([]byte(got), []byte(token)) != 1 {
			return c.UnauthorizedError("bad worker token", nil)
		}
		shots.mu.Lock()
		shots.seen = time.Now()
		shots.mu.Unlock()
		return fn(c)
	}
}

func (s *shotState) take() *shotJob {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.drop) > 0 {
		id := s.drop[0]
		s.drop = s.drop[1:]
		return &shotJob{ID: id, Close: true}
	}
	var best *shotJob
	for _, j := range s.jobs {
		if !j.taken && (best == nil || j.at.Before(best.at)) {
			best = j
		}
	}
	if best != nil {
		best.taken = true
	}
	return best
}

func shotPoll(c *core.RequestEvent) error {
	deadline := time.After(shotPollWait)
	for {
		if j := shots.take(); j != nil {
			return c.JSON(http.StatusOK, j)
		}
		select {
		case <-shots.wake:
		case <-deadline:
			return c.NoContent(http.StatusNoContent)
		case <-c.Request.Context().Done():
			return nil
		}
	}
}

// GET ?limit=N → interactive games waiting for a verdict that have no frame yet (prebake).
func shotMissing(app core.App, c *core.RequestEvent) error {
	recs, err := triageRecords(app)
	if err != nil {
		return c.InternalServerError("list failed", err)
	}
	limit := 10
	if n := c.Request.URL.Query().Get("limit"); n != "" {
		_ = json.Unmarshal([]byte(n), &limit)
	}
	out := []map[string]string{}
	for _, r := range recs {
		if len(out) >= limit {
			break
		}
		data, _ := rwData(r)
		u := r.GetString("hosted_url")
		if triageStatic(r, data) || !shotURLAllowed(u) || data["review_flag"] != nil || shotReadMeta(app, r.Id).Frame != "" {
			continue
		}
		out = append(out, map[string]string{"id": r.Id, "url": u})
	}
	return c.JSON(http.StatusOK, map[string]any{"items": out})
}

// POST multipart: frame, sig, error?, clean?, marked?
func shotResult(app core.App, c *core.RequestEvent) error {
	c.Request.Body = http.MaxBytesReader(c.Response, c.Request.Body, 2*shotMaxBytes)
	if err := c.Request.ParseMultipartForm(1 << 20); err != nil {
		return c.BadRequestError("invalid multipart form", err)
	}
	id := c.Request.PathValue("id")
	if _, err := app.FindFirstRecordByFilter(pqQueueCol, "id = {:id} && state = 'awaiting_review'",
		dbx.Params{"id": id}); err != nil {
		return c.NotFoundError("game left the queue", err)
	}
	fsys, err := app.NewFilesystem()
	if err != nil {
		return c.InternalServerError("storage unavailable", err)
	}
	defer fsys.Close()
	meta := shotMeta{Frame: c.Request.FormValue("frame"), Sig: c.Request.FormValue("sig"),
		Error: truncateRunes(c.Request.FormValue("error"), 200)}
	stored := 0
	for _, which := range []string{"clean", "marked"} {
		fhs := c.Request.MultipartForm.File[which]
		if len(fhs) == 0 || fhs[0].Size > shotMaxBytes {
			continue
		}
		f, err := filesystem.NewFileFromMultipart(fhs[0])
		if err != nil {
			return c.BadRequestError("invalid image", err)
		}
		if err := fsys.UploadFile(f, shotDir+id+"/"+which+".webp"); err != nil {
			return c.InternalServerError("save failed", err)
		}
		stored++
	}
	if stored != 2 { // an error without pictures keeps the frame on screen
		old := shotReadMeta(app, id)
		meta.Frame, meta.Sig = old.Frame, old.Sig
	}
	raw, _ := json.Marshal(meta)
	if err := fsys.Upload(raw, shotDir+id+"/meta.json"); err != nil {
		return c.InternalServerError("save failed", err)
	}
	shots.mu.Lock()
	delete(shots.jobs, id)
	shots.mu.Unlock()
	return c.JSON(http.StatusOK, map[string]any{"ok": true})
}

func registerShotRoutes(app core.App, se *core.ServeEvent, mods *router.RouterGroup[*core.RequestEvent]) {
	mods.GET("/shot/{id}", requirePerm(permReview, func(c *core.RequestEvent) error { return shotStatus(app, c) }))
	mods.GET("/shot/{id}/{which}", requirePerm(permReview, func(c *core.RequestEvent) error { return shotImage(app, c) }))
	mods.POST("/shot/{id}", requirePerm(permReview, func(c *core.RequestEvent) error { return shotCommand(app, c) }))

	w := se.Router.Group("/api/triage-worker")
	w.GET("/job", shotWorker(shotPoll))
	w.GET("/missing", shotWorker(func(c *core.RequestEvent) error { return shotMissing(app, c) }))
	w.POST("/job/{id}", shotWorker(func(c *core.RequestEvent) error { return shotResult(app, c) }))
}
