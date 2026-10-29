package main

// Worker hub: one job queue for off-site workers (the home server, the maintainer's laptop). A
// worker only ever calls /api/worker/* with WORKER_TOKEN: it long-polls for a job, reports
// progress (which renews its lease), reads/writes the job's files through the site (no R2 or PB
// credentials on the worker) and finishes with done/fail. The site side enqueues with
// workerEnqueue() and reacts to finished jobs through workerDoneHooks[kind].
// Jobs live in the server-only collection worker_jobs (pb_scripts/2026-09-29_worker_jobs.py).
// A job whose worker went silent past lease_until is handed out again (attempts < max_attempts).

import (
	"cmp"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
)

const (
	workerCollection  = "worker_jobs"
	workerR2Prefix    = "worker-jobs/"
	workerLease       = 3 * time.Minute
	workerPollWait    = 25 * time.Second // under Cloudflare's 100 s proxy timeout
	workerMaxFile     = 64 << 20
	workerMaxJSON     = 1 << 20
	workerMaxAttempts = 3
	workerSeenTTL     = 2 * time.Minute
)

var (
	workerFileRe  = regexp.MustCompile(`^[a-z0-9][a-z0-9_.-]{0,63}$`)
	workerKindRe  = regexp.MustCompile(`^[a-z0-9_]{1,40}$`)
	workerNameRe  = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,40}$`)
	workerAlertRe = regexp.MustCompile(`^[a-z0-9-]{0,40}$`)

	// Called in the done request after the job is marked done; an error flips it to failed.
	workerDoneHooks = map[string]func(app core.App, job *core.Record) error{}

	workerClaimMu sync.Mutex
	workerWakeMu  sync.Mutex
	workerWake    = make(chan struct{})
	workerSeen    sync.Map // worker name → time.Time of the last call
	workerAlerts  sync.Map // worker name → its X-Worker-Alert code ("" = fine)
)

// ---------- files ----------

func workerFileGet(jobID, name string) ([]byte, error) {
	if dir := os.Getenv("WORKER_DIR"); dir != "" {
		return os.ReadFile(dir + "/" + jobID + "/" + name)
	}
	if hostingR2 == nil {
		return nil, errors.New("no file store")
	}
	obj, err := hostingR2.GetObject(context.TODO(), &s3.GetObjectInput{
		Bucket: aws.String(hostingBucket), Key: aws.String(workerR2Prefix + jobID + "/" + name),
	})
	if err != nil {
		return nil, err
	}
	defer obj.Body.Close()
	return io.ReadAll(io.LimitReader(obj.Body, workerMaxFile+1))
}

func workerFilePut(jobID, name string, data []byte) error {
	if dir := os.Getenv("WORKER_DIR"); dir != "" {
		if err := os.MkdirAll(dir+"/"+jobID, 0o755); err != nil {
			return err
		}
		return os.WriteFile(dir+"/"+jobID+"/"+name, data, 0o644)
	}
	if hostingR2 == nil {
		return errors.New("no file store")
	}
	_, err := hostingR2.PutObject(context.TODO(), &s3.PutObjectInput{
		Bucket: aws.String(hostingBucket), Key: aws.String(workerR2Prefix + jobID + "/" + name),
		Body: strings.NewReader(string(data)), ContentType: aws.String("application/octet-stream"),
	})
	return err
}

// ---------- queue ----------

func workerReady(app core.App) bool {
	_, err := app.FindCollectionByNameOrId(workerCollection)
	return err == nil
}

func workerNotify() {
	workerWakeMu.Lock()
	close(workerWake)
	workerWake = make(chan struct{})
	workerWakeMu.Unlock()
}

func workerWakeChan() <-chan struct{} {
	workerWakeMu.Lock()
	defer workerWakeMu.Unlock()
	return workerWake
}

// workerEnqueue stores the input files first, then the queued record: a worker never sees a job
// whose inputs are still uploading.
func workerEnqueue(app core.App, kind string, payload map[string]any, createdBy string, files map[string][]byte) (*core.Record, error) {
	col, err := app.FindCollectionByNameOrId(workerCollection)
	if err != nil {
		return nil, errors.New("worker queue is not set up (run the schema script)")
	}
	r := core.NewRecord(col)
	r.Set("kind", kind)
	r.Set("status", "draft")
	r.Set("payload", payload)
	r.Set("max_attempts", workerMaxAttempts)
	if createdBy != "" {
		r.Set("created_by", createdBy)
	}
	if err := app.Save(r); err != nil {
		return nil, err
	}
	for name, data := range files {
		if err := workerFilePut(r.Id, name, data); err != nil {
			_ = app.Delete(r)
			return nil, fmt.Errorf("store %s: %w", name, err)
		}
	}
	r.Set("status", "queued")
	if err := app.Save(r); err != nil {
		return nil, err
	}
	workerNotify()
	return r, nil
}

// workerClaim hands out the oldest queued job of the given kinds, or a running one whose lease
// ran out. minAge > 0 skips jobs younger than that: a backup worker (the laptop) leaves fresh jobs
// to the primary one (the Fold). Serialized in-process: one server, SQLite.
func workerClaim(app core.App, worker string, kinds []string, minAge time.Duration) (*core.Record, error) {
	workerClaimMu.Lock()
	defer workerClaimMu.Unlock()
	now := time.Now().UTC()
	params := dbx.Params{"now": now.Format(trPBTime)}
	var kindFilter []string
	for i, k := range kinds {
		p := fmt.Sprintf("k%d", i)
		params[p] = k
		kindFilter = append(kindFilter, "kind = {:"+p+"}")
	}
	filter := "(status = 'queued' || (status = 'running' && lease_until < {:now}))"
	if len(kindFilter) > 0 {
		filter += " && (" + strings.Join(kindFilter, " || ") + ")"
	}
	if minAge > 0 {
		params["cut"] = now.Add(-minAge).Format(trPBTime)
		filter += " && created <= {:cut}"
	}
	rows, err := app.FindRecordsByFilter(workerCollection, filter, "created", 5, 0, params)
	if err != nil || len(rows) == 0 {
		return nil, err
	}
	for _, r := range rows {
		attempts := r.GetInt("attempts")
		if r.GetString("status") == "running" && attempts >= r.GetInt("max_attempts") {
			// Lease ran out on the last attempt: the worker died on it every time.
			r.Set("status", "failed")
			r.Set("error", "worker went silent ("+r.GetString("worker")+"), no attempts left")
			r.Set("finished", now.Format(trPBTime))
			_ = app.Save(r)
			continue
		}
		r.Set("status", "running")
		r.Set("worker", worker)
		r.Set("attempts", attempts+1)
		r.Set("lease_until", now.Add(workerLease).Format(trPBTime))
		r.Set("progress", "claimed")
		if err := app.Save(r); err != nil {
			return nil, err
		}
		return r, nil
	}
	return nil, nil
}

func workerJobJSON(r *core.Record, full bool) map[string]any {
	out := map[string]any{
		"id": r.Id, "kind": r.GetString("kind"), "status": r.GetString("status"),
		"progress": r.GetString("progress"), "error": r.GetString("error"), "worker": r.GetString("worker"),
		"attempts": r.GetInt("attempts"), "created": r.GetString("created"), "updated": r.GetString("updated"),
		"finished": r.GetString("finished"),
	}
	var payload, result any
	_ = json.Unmarshal([]byte(r.GetString("payload")), &payload)
	_ = json.Unmarshal([]byte(r.GetString("result")), &result)
	out["payload"], out["result"] = payload, result
	if !full {
		delete(out, "worker")
	}
	return out
}

// workerProblems: what the coordinator should fix at home – a worker's own alert code (claude-login:
// Claude on that machine is logged out) or "offline" for a worker seen in the last two days but
// silent for over 10 minutes – only the always-on ones in WORKER_WATCH (default "fold"; the laptop is
// often off). Only since this server started (the map is in memory).
func workerProblems() []map[string]string {
	watch := map[string]bool{}
	for _, n := range strings.Split(cmp.Or(os.Getenv("WORKER_WATCH"), "fold"), ",") {
		watch[strings.TrimSpace(n)] = true
	}
	out := []map[string]string{}
	workerSeen.Range(func(k, v any) bool {
		name, ago := k.(string), time.Since(v.(time.Time))
		if watch[name] && ago > 10*time.Minute && ago < 48*time.Hour {
			out = append(out, map[string]string{"worker": name, "alert": "offline"})
		} else if a, ok := workerAlerts.Load(name); ok && a.(string) != "" && ago <= 10*time.Minute {
			out = append(out, map[string]string{"worker": name, "alert": a.(string)})
		}
		return true
	})
	return out
}

// workersOnline: names seen within workerSeenTTL, for the "is the home server up?" hint.
func workersOnline() []string {
	var out []string
	cut := time.Now().Add(-workerSeenTTL)
	workerSeen.Range(func(k, v any) bool {
		if v.(time.Time).After(cut) {
			out = append(out, k.(string))
		}
		return true
	})
	return out
}

// ---------- routes ----------

func registerWorkerHub(app *pocketbase.PocketBase) {
	app.OnServe().BindFunc(func(se *core.ServeEvent) error {
		token := os.Getenv("WORKER_TOKEN")
		g := se.Router.Group("/api/worker")

		type handler func(e *core.RequestEvent, worker string) error
		wrap := func(h handler) func(e *core.RequestEvent) error {
			return func(e *core.RequestEvent) error {
				e.Response.Header().Set("Cache-Control", "no-store")
				if token == "" || !workerReady(app) {
					return trErr(e, http.StatusServiceUnavailable, "worker hub is off (WORKER_TOKEN / schema)")
				}
				got := strings.TrimPrefix(e.Request.Header.Get("Authorization"), "Bearer ")
				if subtle.ConstantTimeCompare([]byte(got), []byte(token)) != 1 {
					return trErr(e, http.StatusUnauthorized, "bad worker token")
				}
				name := e.Request.Header.Get("X-Worker")
				if !workerNameRe.MatchString(name) {
					return trErr(e, http.StatusBadRequest, "X-Worker: 1..40 of A-Z a-z 0-9 _ . -")
				}
				workerSeen.Store(name, time.Now())
				if a := e.Request.Header.Get("X-Worker-Alert"); workerAlertRe.MatchString(a) {
					workerAlerts.Store(name, a)
				}
				return h(e, name)
			}
		}
		ownJob := func(e *core.RequestEvent, worker string) (*core.Record, error) {
			r, err := app.FindRecordById(workerCollection, e.Request.PathValue("id"))
			if err != nil {
				return nil, trErr(e, http.StatusNotFound, "no such job")
			}
			if r.GetString("worker") != worker || r.GetString("status") != "running" {
				return nil, trErr(e, http.StatusConflict, "job is not running on this worker (lease lost?)")
			}
			return r, nil
		}

		// {"kinds": ["tr_import"], "min_age_s": 30} → 200 {job} or 204 after workerPollWait.
		g.POST("/claim", wrap(func(e *core.RequestEvent, worker string) error {
			var req struct {
				Kinds   []string `json:"kinds"`
				MinAgeS int      `json:"min_age_s"`
			}
			if err := trDecode(e, 16<<10, &req); err != nil {
				return trErr(e, http.StatusBadRequest, "bad json")
			}
			for _, k := range req.Kinds {
				if !workerKindRe.MatchString(k) {
					return trErr(e, http.StatusBadRequest, "bad kind")
				}
			}
			minAge := time.Duration(min(max(req.MinAgeS, 0), 3600)) * time.Second
			recheck := 20 * time.Second // expired leases need no wake-up
			if minAge > 0 {
				recheck = 5 * time.Second // a job may come of age without any wake-up
			}
			deadline := time.After(workerPollWait)
			for {
				wake := workerWakeChan()
				r, err := workerClaim(app, worker, req.Kinds, minAge)
				if err != nil {
					log.Printf("worker: claim: %v", err)
					return trErr(e, http.StatusInternalServerError, "claim failed")
				}
				if r != nil {
					log.Printf("worker: %s took %s %s (attempt %d)", worker, r.GetString("kind"), r.Id, r.GetInt("attempts"))
					return e.JSON(http.StatusOK, workerJobJSON(r, true))
				}
				select {
				case <-wake:
				case <-time.After(recheck):
				case <-deadline:
					return e.NoContent(http.StatusNoContent)
				case <-e.Request.Context().Done():
					return nil
				}
			}
		}))

		// {"progress": "translating 3/12"} → renews the lease; {"cancelled": true} tells the worker to stop.
		g.POST("/jobs/{id}/progress", wrap(func(e *core.RequestEvent, worker string) error {
			r, err := app.FindRecordById(workerCollection, e.Request.PathValue("id"))
			if err != nil {
				return trErr(e, http.StatusNotFound, "no such job")
			}
			if r.GetString("status") == "cancelled" {
				return e.JSON(http.StatusOK, map[string]any{"cancelled": true})
			}
			if r.GetString("worker") != worker || r.GetString("status") != "running" {
				return trErr(e, http.StatusConflict, "job is not running on this worker (lease lost?)")
			}
			var req struct {
				Progress string `json:"progress"`
			}
			if err := trDecode(e, 16<<10, &req); err != nil {
				return trErr(e, http.StatusBadRequest, "bad json")
			}
			if req.Progress != "" {
				r.Set("progress", truncRunes(req.Progress, 500))
			}
			r.Set("lease_until", time.Now().UTC().Add(workerLease).Format(trPBTime))
			if err := app.Save(r); err != nil {
				return trErr(e, http.StatusInternalServerError, "save failed")
			}
			return e.JSON(http.StatusOK, map[string]any{"cancelled": false})
		}))

		g.GET("/jobs/{id}/files/{name}", wrap(func(e *core.RequestEvent, worker string) error {
			r, err := ownJob(e, worker)
			if err != nil {
				return err
			}
			name := e.Request.PathValue("name")
			if !workerFileRe.MatchString(name) {
				return trErr(e, http.StatusBadRequest, "bad file name")
			}
			data, err := workerFileGet(r.Id, name)
			if err != nil {
				return trErr(e, http.StatusNotFound, "no such file")
			}
			return e.Blob(http.StatusOK, "application/octet-stream", data)
		}))

		g.PUT("/jobs/{id}/files/{name}", wrap(func(e *core.RequestEvent, worker string) error {
			r, err := ownJob(e, worker)
			if err != nil {
				return err
			}
			name := e.Request.PathValue("name")
			if !workerFileRe.MatchString(name) {
				return trErr(e, http.StatusBadRequest, "bad file name")
			}
			data, err := io.ReadAll(io.LimitReader(e.Request.Body, workerMaxFile+1))
			if err != nil || len(data) > workerMaxFile {
				return trErr(e, http.StatusRequestEntityTooLarge, "file too large")
			}
			if err := workerFilePut(r.Id, name, data); err != nil {
				log.Printf("worker: put %s/%s: %v", r.Id, name, err)
				return trErr(e, http.StatusInternalServerError, "store failed")
			}
			return e.JSON(http.StatusOK, map[string]any{"name": name, "size": len(data)})
		})).Bind(apis.BodyLimit(workerMaxFile))

		// {"result": {...}} → done, then the kind's hook (it reads the uploaded files).
		g.POST("/jobs/{id}/done", wrap(func(e *core.RequestEvent, worker string) error {
			r, err := ownJob(e, worker)
			if err != nil {
				return err
			}
			var req struct {
				Result json.RawMessage `json:"result"`
			}
			if err := trDecode(e, workerMaxJSON, &req); err != nil {
				return trErr(e, http.StatusBadRequest, "bad json")
			}
			if len(req.Result) > 0 {
				r.Set("result", req.Result)
			}
			r.Set("status", "done")
			r.Set("progress", "done")
			r.Set("finished", time.Now().UTC().Format(trPBTime))
			if hook := workerDoneHooks[r.GetString("kind")]; hook != nil {
				if err := hook(app, r); err != nil {
					log.Printf("worker: done hook %s %s: %v", r.GetString("kind"), r.Id, err)
					r.Set("status", "failed")
					r.Set("error", truncRunes("site could not take the result: "+err.Error(), 2000))
				}
			}
			if err := app.Save(r); err != nil {
				return trErr(e, http.StatusInternalServerError, "save failed")
			}
			return e.JSON(http.StatusOK, workerJobJSON(r, true))
		}))

		// {"error": "...", "retry": true} → back to the queue while attempts remain.
		g.POST("/jobs/{id}/fail", wrap(func(e *core.RequestEvent, worker string) error {
			r, err := ownJob(e, worker)
			if err != nil {
				return err
			}
			var req struct {
				Error string `json:"error"`
				Retry bool   `json:"retry"`
			}
			if err := trDecode(e, 64<<10, &req); err != nil {
				return trErr(e, http.StatusBadRequest, "bad json")
			}
			r.Set("error", truncRunes(req.Error, 4000))
			if req.Retry && r.GetInt("attempts") < r.GetInt("max_attempts") {
				r.Set("status", "queued")
				r.Set("progress", "will retry")
			} else {
				r.Set("status", "failed")
				r.Set("finished", time.Now().UTC().Format(trPBTime))
			}
			if err := app.Save(r); err != nil {
				return trErr(e, http.StatusInternalServerError, "save failed")
			}
			if r.GetString("status") == "queued" {
				workerNotify()
			}
			return e.JSON(http.StatusOK, workerJobJSON(r, true))
		}))

		// Site users: their own job (or any, for superusers) + which workers are up.
		g.GET("/jobs/{id}", func(e *core.RequestEvent) error {
			e.Response.Header().Set("Cache-Control", "no-store")
			if e.Auth == nil || !workerReady(app) {
				return trErr(e, http.StatusNotFound, "no such job")
			}
			r, err := app.FindRecordById(workerCollection, e.Request.PathValue("id"))
			if err != nil || (!e.HasSuperuserAuth() && r.GetString("created_by") != e.Auth.Id) {
				return trErr(e, http.StatusNotFound, "no such job")
			}
			out := workerJobJSON(r, e.HasSuperuserAuth())
			out["workers_online"] = len(workersOnline())
			return e.JSON(http.StatusOK, out)
		})
		g.POST("/jobs/{id}/cancel", func(e *core.RequestEvent) error {
			if e.Auth == nil || !workerReady(app) {
				return trErr(e, http.StatusNotFound, "no such job")
			}
			r, err := app.FindRecordById(workerCollection, e.Request.PathValue("id"))
			if err != nil || (!e.HasSuperuserAuth() && r.GetString("created_by") != e.Auth.Id) {
				return trErr(e, http.StatusNotFound, "no such job")
			}
			if s := r.GetString("status"); s == "queued" || s == "running" {
				r.Set("status", "cancelled")
				r.Set("finished", time.Now().UTC().Format(trPBTime))
				if err := app.Save(r); err != nil {
					return trErr(e, http.StatusInternalServerError, "save failed")
				}
			}
			return e.JSON(http.StatusOK, workerJobJSON(r, false))
		})
		g.GET("/status", func(e *core.RequestEvent) error {
			e.Response.Header().Set("Cache-Control", "no-store")
			if !e.HasSuperuserAuth() {
				return trErr(e, http.StatusForbidden, "superusers only")
			}
			out := map[string]any{"online": workersOnline(), "enabled": token != "" && workerReady(app)}
			if workerReady(app) {
				counts := map[string]int{}
				for _, s := range []string{"queued", "running", "failed"} {
					n, _ := app.CountRecords(workerCollection, dbx.HashExp{"status": s})
					counts[s] = int(n)
				}
				out["counts"] = counts
			}
			return e.JSON(http.StatusOK, out)
		})
		return se.Next()
	})
}

func truncRunes(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}
