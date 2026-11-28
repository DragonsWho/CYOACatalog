// New games for the translation desk from a link (/translate/mod, tab New games).
//
//  1. The moderator pastes a link to a game anywhere on the web. tr_import on the home worker runs
//     the catalogue pipeline (download, description, tags, SFW/NSFW, screenshot, our hosting, a card
//     waiting in review) and takes the text from our hosted copy. No LLM is spent here.
//  2. The text is translated one of three ways: the moderator downloads the prompt + text parts for
//     a free outside model (AI Studio) and uploads the answers back (tr_apply: a script checks and
//     merges them); or asks the agent (Sonnet on the coordinator's subscription, one game a day); or
//     the coordinator runs the old cheap machine translation.
//  3. Preview, then "Put on the desk" (draft → active). Release goes the usual way (tr_card.go).

package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

const (
	trAIMaxFiles = 40
	trAIMaxFile  = 4 << 20
)

var trAINameRe = regexp.MustCompile(`^(prompt\.md|map\.json|part-\d{2}\.json)$`)

// trResolveIntake: a catalogue card / our hosted copy (as before), or any other web link → ingest.
// A link that is already some card's original link or play URL reuses that card when we host it.
func trResolveIntake(app core.App, link string) (gameID, title, playURL, ingestURL string, err error) {
	gameID, title, playURL, err = trResolveGame(app, link)
	if err == nil {
		return
	}
	u, perr := url.Parse(strings.TrimSpace(link))
	if perr != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return "", "", "", "", errors.New("paste a link to the game (https://…)")
	}
	h := strings.ToLower(u.Hostname())
	if h == "cyoa.cafe" || h == "www.cyoa.cafe" {
		return "", "", "", "", err // a cyoa.cafe link trResolveGame did not accept: its message says why
	}
	link = u.String()
	alt := strings.TrimSuffix(link, "/")
	if g, gerr := app.FindFirstRecordByFilter("games",
		"original_link = {:a} || original_link = {:b} || original_link = {:c}",
		dbx.Params{"a": link, "b": alt, "c": alt + "/"}); gerr == nil && trHostedURL(g.GetString("iframe_url")) {
		return g.Id, g.GetString("title"), g.GetString("iframe_url"), "", nil
	}
	return "", trTitleFromURL(u), "", link, nil
}

// trTitleFromURL: a stand-in title until the worker reads the real one (myname.neocities.org/game/ → "game").
func trTitleFromURL(u *url.URL) string {
	parts := strings.FieldsFunc(u.Path, func(r rune) bool { return r == '/' })
	for i := len(parts) - 1; i >= 0; i-- {
		p := strings.TrimSuffix(strings.TrimSuffix(parts[i], ".html"), ".htm")
		if p != "" && p != "index" {
			if s, err := url.PathUnescape(p); err == nil {
				p = s
			}
			return p
		}
	}
	return strings.Split(u.Hostname(), ".")[0]
}

// trIntakeResult: what the worker learned while hosting the game → the project row (saved by the caller).
func (c trCtx) trIntakeResult(r *core.Record, job *core.Record, titleGiven bool) {
	var res struct {
		PlayURL   string `json:"play_url"`
		CatalogID string `json:"catalog_id"`
		Title     string `json:"title"`
	}
	_ = json.Unmarshal([]byte(job.GetString("result")), &res)
	if res.PlayURL != "" {
		r.Set("play_url", res.PlayURL)
	}
	if res.CatalogID != "" && r.GetString("game") == "" {
		r.Set("game", res.CatalogID)
	}
	if !titleGiven && strings.TrimSpace(res.Title) != "" {
		r.Set("title", strings.TrimSpace(res.Title))
	}
}

type trAIIndex struct {
	Parts []string `json:"parts"`
	At    string   `json:"at"`
	Job   string   `json:"job"`
}

// trKeepAIExport copies the worker's AI Studio export (ai-prompt.md, ai-map.json, ai-part-NN.json)
// into the project's store: key/ai/<name> + key/ai/index.json.
func (c trCtx) trKeepAIExport(key, jobID string) {
	idx := trAIIndex{At: time.Now().UTC().Format(time.RFC3339), Job: jobID}
	for _, name := range []string{"prompt.md", "map.json"} {
		if data, err := workerFileGet(jobID, "ai-"+name); err == nil {
			_ = c.store.put(key+"/ai/"+name, data)
		} else {
			return // an old worker: no export
		}
	}
	for i := 1; i < 100; i++ {
		name := fmt.Sprintf("part-%02d.json", i)
		data, err := workerFileGet(jobID, "ai-"+name)
		if err != nil {
			break
		}
		if c.store.put(key+"/ai/"+name, data) == nil {
			idx.Parts = append(idx.Parts, name)
		}
	}
	b, _ := json.Marshal(idx)
	_ = c.store.put(key+"/ai/index.json", b)
}

func (c trCtx) trAIIndexOf(key string) *trAIIndex {
	b, err := c.store.get(key + "/ai/index.json")
	if err != nil {
		return nil
	}
	var idx trAIIndex
	if json.Unmarshal(b, &idx) != nil {
		return nil
	}
	return &idx
}

// trJobKey: the project key in a worker job's payload.
func trJobKey(job *core.Record) string {
	var p struct {
		Key string `json:"key"`
	}
	_ = json.Unmarshal([]byte(job.GetString("payload")), &p)
	return p.Key
}

func trJobBusy(app core.App, kinds []string, key string) bool {
	for _, k := range kinds {
		n, _ := app.CountRecords(workerCollection, dbx.NewExp(
			"kind = {:kind} AND status IN ('draft','queued','running') AND payload LIKE {:k}",
			dbx.Params{"kind": k, "k": "%\"key\":\"" + key + "\"%"}))
		if n > 0 {
			return true
		}
	}
	return false
}

func registerTrIntakeRoutes(c trCtx, g trRouteGroup, wrap trWrap) {
	app := c.app
	modOnly := func(e *core.RequestEvent, role string) error {
		if !trIsMod(role) {
			return trErr(e, http.StatusForbidden, "translation moderators only")
		}
		return nil
	}
	// A moderator works on drafts only (the desk's base text of an open project is the coordinator's).
	draftProject := func(e *core.RequestEvent, role string) (*core.Record, error) {
		r, err := app.FindFirstRecordByFilter("tr_projects", "key = {:k}", dbx.Params{"k": e.Request.PathValue("key")})
		if err != nil {
			return nil, trErr(e, http.StatusNotFound, "no such project")
		}
		if role != trRoleCoordinator && r.GetString("status") != "draft" {
			return nil, trErr(e, http.StatusConflict, "the game is already on the desk – only the coordinator can replace its translation")
		}
		return r, nil
	}

	// New games in the works: draft projects with their jobs, translation progress and AI export.
	g.GET("/admin/intake", wrap(true, func(e *core.RequestEvent, role string) error {
		if err := modOnly(e, role); err != nil {
			return err
		}
		jobs := map[string][]map[string]any{}
		if workerReady(app) {
			rows, _ := app.FindRecordsByFilter(workerCollection, "kind = 'tr_import' || kind = 'tr_apply' || kind = 'tr_preview' || kind = 'tr_publish'", "-created", 120, 0)
			for _, r := range rows {
				k := trJobKey(r)
				if len(jobs[k]) < 6 {
					jobs[k] = append(jobs[k], workerJobJSON(r, false))
				}
			}
		}
		recs, _ := app.FindRecordsByFilter("tr_projects", "status = 'draft'", "-updated", 60, 0)
		items := []map[string]any{}
		seen := map[string]bool{}
		for _, r := range recs {
			key := r.GetString("key")
			seen[key] = true
			it := map[string]any{"project": trProjectMeta(r), "jobs": jobs[key]}
			if r.GetString("source_file") != "" {
				if p, err := c.projectOf(r); err == nil {
					done := 0
					for _, u := range p.src.Units {
						if strings.TrimSpace(p.base[u.U]) != "" {
							done++
						}
					}
					it["units"], it["translated"] = len(p.src.Units), done
				}
			}
			if idx := c.trAIIndexOf(key); idx != nil {
				it["ai_parts"] = idx.Parts
			}
			items = append(items, it)
		}
		// jobs of projects that are gone or already active (the last day): visible until they age out
		recent := []map[string]any{}
		cut := time.Now().UTC().Add(-24 * time.Hour).Format(trPBTime)
		for k, js := range jobs {
			if seen[k] || len(js) == 0 {
				continue
			}
			if s, _ := js[0]["created"].(string); s >= cut {
				recent = append(recent, js[0])
			}
		}
		sort.Slice(recent, func(i, j int) bool { return fmt.Sprint(recent[i]["created"]) > fmt.Sprint(recent[j]["created"]) })
		quota := map[string]any{}
		for _, a := range []string{trActImport, trActAgent} {
			quota[a] = map[string]int{"left": trQuotaLeft(app, e, role, a), "per_day": trModQuotaOf(a)}
		}
		return e.JSON(http.StatusOK, map[string]any{"items": items, "recent": recent, "quota": quota,
			"role": role, "workers_online": len(workersOnline())})
	}))

	// The AI Studio export: prompt.md, part-NN.json, map.json, or all.zip (prompt + parts).
	g.GET("/admin/projects/{key}/ai/{name}", wrap(true, func(e *core.RequestEvent, role string) error {
		if err := modOnly(e, role); err != nil {
			return err
		}
		key, name := e.Request.PathValue("key"), e.Request.PathValue("name")
		if !trKeyRe.MatchString(key) {
			return trErr(e, http.StatusNotFound, "no such project")
		}
		idx := c.trAIIndexOf(key)
		if idx == nil {
			return trErr(e, http.StatusNotFound, "no text export for this game yet")
		}
		if name == "all.zip" {
			var buf bytes.Buffer
			zw := zip.NewWriter(&buf)
			for _, n := range append([]string{"prompt.md"}, idx.Parts...) {
				data, err := c.store.get(key + "/ai/" + n)
				if err != nil {
					continue
				}
				if w, err := zw.Create(key + "-" + n); err == nil {
					_, _ = w.Write(data)
				}
			}
			_ = zw.Close()
			e.Response.Header().Set("Content-Disposition", `attachment; filename="`+key+`-text.zip"`)
			return e.Blob(http.StatusOK, "application/zip", buf.Bytes())
		}
		if !trAINameRe.MatchString(name) {
			return trErr(e, http.StatusNotFound, "no such file")
		}
		data, err := c.store.get(key + "/ai/" + name)
		if err != nil {
			return trErr(e, http.StatusNotFound, "no such file")
		}
		ct := "application/json; charset=utf-8"
		if strings.HasSuffix(name, ".md") {
			ct = "text/markdown; charset=utf-8"
		}
		e.Response.Header().Set("Content-Disposition", `attachment; filename="`+key+"-"+name+`"`)
		return e.Blob(http.StatusOK, ct, data)
	}))

	// Answers of an outside model → tr_apply on the worker (a script: checks and merges, no LLM).
	g.POST("/admin/projects/{key}/translation", wrap(true, func(e *core.RequestEvent, role string) error {
		if err := modOnly(e, role); err != nil {
			return err
		}
		r, err := draftProject(e, role)
		if err != nil {
			return err
		}
		key := r.GetString("key")
		if r.GetString("source_file") == "" || c.trAIIndexOf(key) == nil {
			return trErr(e, http.StatusConflict, "the game's text is not ready yet – wait for the download to finish")
		}
		if trJobBusy(app, []string{"tr_apply", "tr_import"}, key) {
			return trErr(e, http.StatusConflict, "this game is busy (a translation is being checked or made) – wait a minute")
		}
		if err := e.Request.ParseMultipartForm(32 << 20); err != nil {
			return trErr(e, http.StatusBadRequest, "files are too large")
		}
		heads := e.Request.MultipartForm.File["file"]
		if len(heads) == 0 {
			return trErr(e, http.StatusBadRequest, "no files")
		}
		if len(heads) > trAIMaxFiles {
			return trErr(e, http.StatusBadRequest, fmt.Sprintf("up to %d files at once", trAIMaxFiles))
		}
		files := map[string][]byte{}
		names := map[string]string{}
		list := []string{}
		for i, h := range heads {
			f, err := h.Open()
			if err != nil {
				return trErr(e, http.StatusBadRequest, "bad file")
			}
			data, err := io.ReadAll(io.LimitReader(f, trAIMaxFile+1))
			f.Close()
			if err != nil || len(data) > trAIMaxFile {
				return trErr(e, http.StatusBadRequest, h.Filename+": too large (up to 4 MB)")
			}
			n := fmt.Sprintf("ans-%02d.json", i+1)
			files[n], names[n] = data, h.Filename
			list = append(list, n)
		}
		for _, n := range []string{"map.json"} {
			data, err := c.store.get(key + "/ai/" + n)
			if err != nil {
				return trErr(e, http.StatusConflict, "the text export is missing – add the game again")
			}
			files[n] = data
		}
		src, err := c.store.get(key + "/" + r.GetString("source_file"))
		if err != nil {
			return trErr(e, http.StatusInternalServerError, "project files unavailable")
		}
		files["source.json"] = src
		hasBase := false
		if bf := r.GetString("base_file"); bf != "" {
			if b, err := c.store.get(key + "/" + bf); err == nil {
				files["base.json"], hasBase = b, true
			}
		}
		job, err := workerEnqueue(app, "tr_apply", map[string]any{
			"key": key, "title": r.GetString("title"), "src": r.GetString("src_lang"), "dst": r.GetString("dst_lang"),
			"files": list, "names": names, "has_base": hasBase,
		}, trAuthorID(e), files)
		if err != nil {
			return trErr(e, http.StatusServiceUnavailable, err.Error())
		}
		trLog(app, e, trActUpload, key, map[string]any{"base_file": r.GetString("base_file")}, map[string]any{"job": job.Id, "files": len(list)},
			true, "revert: set base_file back to the one in before")
		return e.JSON(http.StatusOK, map[string]any{"job": workerJobJSON(job, false), "workers_online": len(workersOnline())})
	}))

	// The agent translates what is still missing (Sonnet on the subscription; one game a day for
	// moderators). mode=openrouter: the old cheap machine translation, coordinator only.
	g.POST("/admin/projects/{key}/agent", wrap(true, func(e *core.RequestEvent, role string) error {
		if err := modOnly(e, role); err != nil {
			return err
		}
		r, err := draftProject(e, role)
		if err != nil {
			return err
		}
		var body struct {
			Mode string `json:"mode"`
		}
		_ = e.BindBody(&body)
		mode := body.Mode
		if mode == "" {
			mode = "claude"
		}
		if mode == "openrouter" && role != trRoleCoordinator {
			return trErr(e, http.StatusForbidden, "coordinators only")
		}
		if mode != "claude" && mode != "openrouter" {
			return trErr(e, http.StatusBadRequest, "mode: claude or openrouter")
		}
		if mode == "claude" && trQuotaLeft(app, e, role, trActAgent) == 0 {
			return trQuotaErr(e, trActAgent)
		}
		key := r.GetString("key")
		if r.GetString("play_url") == "" {
			return trErr(e, http.StatusConflict, "the game is not hosted yet")
		}
		if trJobBusy(app, []string{"tr_apply", "tr_import"}, key) {
			return trErr(e, http.StatusConflict, "this game is busy – wait for the current job")
		}
		files := map[string][]byte{}
		if bf := r.GetString("base_file"); bf != "" {
			if b, err := c.store.get(key + "/" + bf); err == nil {
				files["base.json"] = b
			}
		}
		job, err := workerEnqueue(app, "tr_import", map[string]any{
			"key": key, "title": r.GetString("title"), "src": r.GetString("src_lang"), "dst": r.GetString("dst_lang"),
			"play_url": r.GetString("play_url"), "translate": mode, "base_file": files["base.json"] != nil, "title_given": true,
		}, trAuthorID(e), files)
		if err != nil {
			return trErr(e, http.StatusServiceUnavailable, err.Error())
		}
		if mode == "claude" {
			trLog(app, e, trActAgent, key, map[string]any{"base_file": r.GetString("base_file")}, map[string]any{"job": job.Id}, true,
				"revert: set base_file back to the one in before")
		}
		return e.JSON(http.StatusOK, map[string]any{"job": workerJobJSON(job, false), "workers_online": len(workersOnline())})
	}))

	// tr_apply finished: the merged base goes into the project (the report stays on the job).
	workerDoneHooks["tr_apply"] = func(app core.App, job *core.Record) error {
		key := trJobKey(job)
		r, err := app.FindFirstRecordByFilter("tr_projects", "key = {:k}", dbx.Params{"k": key})
		if err != nil {
			return errors.New("project " + key + " is gone")
		}
		base, err := workerFileGet(job.Id, "base.json")
		if err != nil {
			return nil // nothing accepted: the report says why
		}
		_, err = c.putFiles(r, nil, base)
		return err
	}

	// The full check report of a tr_apply job (problems per line), for the moderator.
	g.GET("/admin/apply/{id}/report", wrap(true, func(e *core.RequestEvent, role string) error {
		if err := modOnly(e, role); err != nil {
			return err
		}
		job, err := app.FindRecordById(workerCollection, e.Request.PathValue("id"))
		if err != nil || job.GetString("kind") != "tr_apply" {
			return trErr(e, http.StatusNotFound, "no such job")
		}
		data, err := workerFileGet(job.Id, "report.json")
		if err != nil {
			return trErr(e, http.StatusNotFound, "no report (the job has not finished)")
		}
		return e.Blob(http.StatusOK, "application/json", data)
	}))

	registerTrLaneRoutes(app, g, wrap, modOnly)
}
