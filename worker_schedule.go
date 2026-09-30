package main

// Scheduled worker jobs. The schedule lives in the server env, so adding or moving a periodic task
// is `make server-env`, not a deploy:
//
//	WORKER_SCHEDULE="community-intake|0 11,23 * * *|hub|{\"job\":\"community-intake\"}; ..."
//
// Entry = name|cron|kind|payload JSON (payload optional). Times are server time (UTC). The name is
// stored as payload.schedule; an entry is skipped while a job it made is still queued or running,
// so a slow or offline worker never piles up copies.

import (
	"encoding/json"
	"log"
	"os"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/core"
)

type workerScheduleEntry struct {
	Name, Cron, Kind string
	Payload          map[string]any
}

func parseWorkerSchedule(raw string) ([]workerScheduleEntry, []string) {
	var out []workerScheduleEntry
	var errs []string
	seen := map[string]bool{}
	for _, part := range strings.Split(raw, ";") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		f := strings.SplitN(part, "|", 4)
		if len(f) < 3 {
			errs = append(errs, "need name|cron|kind[|payload]: "+part)
			continue
		}
		e := workerScheduleEntry{Name: strings.TrimSpace(f[0]), Cron: strings.TrimSpace(f[1]), Kind: strings.TrimSpace(f[2])}
		if !workerKindRe.MatchString(e.Kind) || e.Name == "" || seen[e.Name] {
			errs = append(errs, "bad kind or empty/duplicate name: "+part)
			continue
		}
		e.Payload = map[string]any{}
		if len(f) == 4 && strings.TrimSpace(f[3]) != "" {
			if err := json.Unmarshal([]byte(f[3]), &e.Payload); err != nil {
				errs = append(errs, "bad payload JSON: "+part)
				continue
			}
		}
		e.Payload["schedule"] = e.Name
		seen[e.Name] = true
		out = append(out, e)
	}
	return out, errs
}

// workerScheduleBusy reports whether a job made by this entry is still queued or running.
func workerScheduleBusy(app core.App, e workerScheduleEntry) bool {
	rows, err := app.FindRecordsByFilter(workerCollection,
		"kind = {:k} && (status = 'queued' || status = 'running')", "", 200, 0, dbx.Params{"k": e.Kind})
	if err != nil {
		return true // unsure: skip this tick rather than duplicate
	}
	for _, r := range rows {
		var p map[string]any
		if json.Unmarshal([]byte(r.GetString("payload")), &p) == nil && p["schedule"] == e.Name {
			return true
		}
	}
	return false
}

func registerWorkerSchedule(app *pocketbase.PocketBase) {
	entries, errs := parseWorkerSchedule(os.Getenv("WORKER_SCHEDULE"))
	for _, msg := range errs {
		log.Printf("worker schedule: %s", msg)
	}
	for _, e := range entries {
		e := e
		if err := app.Cron().Add("worker_"+e.Name, e.Cron, func() {
			if !workerReady(app) || workerScheduleBusy(app, e) {
				return
			}
			if _, err := workerEnqueue(app, e.Kind, e.Payload, "", nil); err != nil {
				log.Printf("worker schedule %s: enqueue: %v", e.Name, err)
			}
		}); err != nil {
			log.Printf("worker schedule %s: bad cron %q: %v", e.Name, e.Cron, err)
			continue
		}
		log.Printf("worker schedule: %s @ %s → %s", e.Name, e.Cron, e.Kind)
	}
}
