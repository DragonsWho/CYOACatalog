// Translation moderator: a site moderator with the "translations" permission (/moderator/access)
// acts on the desk as role "moderator" – everything a trusted member does plus releases, the desk
// queue, members (not coordinators/moderators), wishes runs and reports. Not: closing minor_image
// reports (the coordinator does), credit placement, coordinator settings.
//
// Every moderator/coordinator action on the desk goes to mod_actions (tr.* codes) with before/after,
// so it can be reverted. Daily quotas are counted from that journal – no extra fields.

package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

const (
	trRoleModerator = "moderator"

	trActImport   = "tr.import"
	trActAgent    = "tr.agent.translate"
	trActUpload   = "tr.translation.upload"
	trActReport   = "tr.report.run"
	trActWishes   = "tr.wishes.run"
	trActPublish  = "tr.publish"
	trActPreview  = "tr.preview"
	trActRole     = "tr.member.role"
	trActProject  = "tr.project.update"
	trActEdit     = "tr.edit."    // + apply/reject/revert
	trActPack     = "tr.pack."    // + apply/reject/revert
	trActComment  = "tr.comment." // + resolve/reopen/delete/decide
	trActCredits  = "tr.credits"
	trActGlossary = "tr.glossary.delete"
	trActReplace  = "tr.replace"
	trActCheck    = "tr.check."
)

// Daily limits for moderators (the coordinator has none). Env overrides: TR_MOD_<NAME>_PER_DAY.
var trModQuota = map[string]int{
	trActImport: 5,  // new games a day: download + card + text on the home worker (no LLM)
	trActAgent:  1,  // the agent translates one game a day (Sonnet on the coordinator's subscription)
	trActReport: 1,  // a report is a Sonnet run on the coordinator's subscription
	trActWishes: 20, // a wishes run is a Sonnet run per project
}

// Moderator-only fields of tr_projects (status: open for proofreading / hide from the desk).
var trModProjectStatus = map[string]bool{"draft": true, "active": true, "frozen": true, "archived": true}

func trIsMod(role string) bool { return role == trRoleModerator || role == trRoleCoordinator }

func trModQuotaOf(action string) int {
	n := trModQuota[action]
	name := strings.ToUpper(strings.NewReplacer(".", "_", "tr_", "").Replace(action))
	if v, err := strconv.Atoi(os.Getenv("TR_MOD_" + name + "_PER_DAY")); err == nil && v >= 0 {
		n = v
	}
	return n
}

// trQuotaLeft: how many more times this user may do `action` in the last 24 hours (-1 = no limit).
func trQuotaLeft(app core.App, e *core.RequestEvent, role, action string) int {
	if role == trRoleCoordinator || e.Auth == nil || isSuperuser(e) {
		return -1
	}
	limit := trModQuotaOf(action)
	if modActionsCollectionOf(app) == nil {
		return limit // no journal: the limit can't be counted, allow the daily amount once per restart
	}
	since := time.Now().UTC().Add(-24 * time.Hour).Format(trPBTime)
	n, err := app.CountRecords(modActionsCollection, dbx.NewExp(
		"actor = {:a} AND action = {:x} AND created >= {:s}", dbx.Params{"a": e.Auth.Id, "x": action, "s": since}))
	if err != nil {
		return 0
	}
	if left := limit - int(n); left > 0 {
		return left
	}
	return 0
}

func trQuotaErr(e *core.RequestEvent, action string) error {
	return trErr(e, http.StatusTooManyRequests,
		"daily limit reached ("+strconv.Itoa(trModQuotaOf(action))+" a day) – try again tomorrow or ask the coordinator")
}

// trLog journals a desk action. Only moderators' requests are journaled (logModAction checks
// isModerator), so ordinary proofreaders don't flood mod_actions.
func trLog(app core.App, e *core.RequestEvent, action, target string, before, after any, reversible bool, note string) {
	logModAction(app, e, modAction{Action: action, Target: target, Before: before, After: after, Reversible: reversible, Note: note})
}

// trNotifyCoordinator pushes to every coordinator (web push of the site, like the weekly report).
func trNotifyCoordinator(app core.App, title, body, url string) {
	if !pushEnabled() {
		return
	}
	rows, err := app.FindRecordsByFilter("tr_members", "role = 'coordinator'", "", 0, 0)
	if err != nil || len(rows) == 0 {
		return
	}
	ids := make([]string, 0, len(rows))
	for _, r := range rows {
		ids = append(ids, r.GetString("user"))
	}
	pushToUsers(app, ids, pushPayload{Title: title, Body: body, URL: url, Tag: "tr-mod"})
}

// trOpenMinorImages: open "underage-looking picture" reports block any release by a moderator.
func trOpenMinorImages(app core.App, key string) int {
	n, err := app.CountRecords("tr_comments", dbx.NewExp(
		"project = {:p} AND kind = 'minor_image' AND resolved = false", dbx.Params{"p": key}))
	if err != nil {
		return 0
	}
	return int(n)
}

// trIsTranslationModerator: the target of a role change is a moderator (moderators don't demote each other).
func trIsTranslationModerator(u *core.Record) bool {
	return u != nil && u.GetBool("isModerator") && authHasPerm(u, permTranslations)
}

func registerTrModeratorRoutes(c trCtx, g trRouteGroup, wrap trWrap) {
	app := c.app

	// What the moderator page shows on its buttons: limits left today.
	g.GET("/mod/quota", wrap(true, func(e *core.RequestEvent, role string) error {
		if !trIsMod(role) {
			return trErr(e, http.StatusForbidden, "translation moderators only")
		}
		out := map[string]any{}
		for a := range trModQuota {
			out[a] = map[string]int{"left": trQuotaLeft(app, e, role, a), "per_day": trModQuotaOf(a)}
		}
		return e.JSON(http.StatusOK, out)
	}))

	// Wishes the coordinator/moderator accepted → a Sonnet run on the worker → one LLM pack of
	// suggestions on the Wall (never applied by itself: a person applies or rejects the pack).
	g.POST("/admin/projects/{key}/wishes", wrap(true, func(e *core.RequestEvent, role string) error {
		if !trIsMod(role) {
			return trErr(e, http.StatusForbidden, "translation moderators only")
		}
		p, err := c.project(e.Request.PathValue("key"))
		if err != nil {
			return trErr(e, http.StatusNotFound, "no such project")
		}
		if trQuotaLeft(app, e, role, trActWishes) == 0 {
			return trQuotaErr(e, trActWishes)
		}
		if busy, _ := app.CountRecords(workerCollection, dbx.NewExp(
			"kind = 'tr_wishes' AND status IN ('queued','running') AND payload LIKE {:k}", dbx.Params{"k": "%\"" + p.key() + "\"%"})); busy > 0 {
			return trErr(e, http.StatusConflict, "a wishes run for this game is already in progress")
		}
		ex := c.exportData(p)
		wishes, _ := ex["wishes"].([]map[string]any)
		n := 0
		for _, w := range wishes {
			if w["kind"] == "wish" {
				n++
			}
		}
		if n == 0 {
			return trErr(e, http.StatusConflict, "no accepted wishes to work on – accept some first")
		}
		src := make(map[string]string, len(p.src.Units))
		for _, un := range p.src.Units {
			src[un.U] = un.Src
		}
		input, _ := json.Marshal(map[string]any{
			"src_lang": p.rec.GetString("src_lang"), "dst_lang": p.rec.GetString("dst_lang"),
			"wishes": wishes, "current": ex["current"], "src": src, "glossary": ex["glossary"],
		})
		job, err := workerEnqueue(app, "tr_wishes", map[string]any{"key": p.key(), "by": trAuthorID(e)}, trAuthorID(e),
			map[string][]byte{"input.json": input})
		if err != nil {
			return trErr(e, http.StatusServiceUnavailable, err.Error())
		}
		trLog(app, e, trActWishes, p.key(), nil, map[string]any{"job": job.Id}, false, "")
		return e.JSON(http.StatusOK, map[string]any{"job": workerJobJSON(job, false), "workers_online": len(workersOnline())})
	}))
}

// trWishesDone: the worker's pack.json → open suggestions of one pack (a person applies or rejects
// the pack on the Wall), glossary proposals, a note on the Wall, the wishes marked done.
func (c trCtx) trWishesDone(job *core.Record) error {
	app := c.app
	var pl struct {
		Key string `json:"key"`
	}
	_ = json.Unmarshal([]byte(job.GetString("payload")), &pl)
	p, err := c.project(pl.Key)
	if err != nil {
		return fmt.Errorf("project %s: %w", pl.Key, err)
	}
	raw, err := workerFileGet(job.Id, "pack.json")
	if err != nil {
		return fmt.Errorf("pack.json was not uploaded")
	}
	var out struct {
		Items []struct {
			U, Text, Reason string
		} `json:"items"`
		Glossary []struct {
			Kind, Src, Dst string
		} `json:"glossary"`
		Wishes []string `json:"wishes"`
		Notes  []string `json:"notes"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return fmt.Errorf("pack.json: %w", err)
	}
	pack := "pack-" + time.Now().UTC().Format("0102-1504")
	mu := trLock(p.key())
	mu.Lock()
	defer mu.Unlock()
	acc := c.acceptedByUnit(p.key(), nil)
	cur := func(u string) string {
		if r, ok := acc[u]; ok {
			return r.GetString("text")
		}
		return p.baseText(u)
	}
	col, err := app.FindCollectionByNameOrId("tr_edits")
	if err != nil {
		return err
	}
	made := 0
	seen := map[string]bool{}
	for i := len(out.Items) - 1; i >= 0; i-- { // later ops win: one suggestion per line
		it := out.Items[i]
		idx, ok := p.src.Index[it.U]
		if !ok || seen[it.U] || it.Text == cur(it.U) || len(it.Text) > trTextMax || !utf8.ValidString(it.Text) ||
			trUnsafeText(p.src.Units[idx].Src, it.Text) {
			continue
		}
		seen[it.U] = true
		reason := it.Reason
		if len(reason) > trReasonMax {
			reason = reason[:trReasonMax]
		}
		r := core.NewRecord(col)
		r.Set("project", p.key())
		r.Set("unit", it.U)
		r.Set("text", it.Text)
		r.Set("reason", reason)
		r.Set("status", "open")
		r.Set("source", "pack")
		r.Set("pack", pack)
		r.Set("votes", map[string]int{})
		r.Set("score", 0)
		if app.Save(r) == nil {
			made++
		}
	}
	gl := 0
	if gcol, err := app.FindCollectionByNameOrId("tr_glossary"); err == nil {
		for _, g := range out.Glossary {
			kind := g.Kind
			if kind != "point" && kind != "id" {
				kind = "term"
			}
			if g.Src == "" || g.Dst == "" || len(g.Src) > 500 || len(g.Dst) > 500 {
				continue
			}
			r := core.NewRecord(gcol)
			r.Set("project", p.key())
			r.Set("kind", kind)
			r.Set("src", g.Src)
			r.Set("dst", g.Dst)
			r.Set("note", "from wishes, "+pack)
			if app.Save(r) == nil {
				gl++
			}
		}
	}
	if ccol, err := app.FindCollectionByNameOrId("tr_comments"); err == nil {
		r := core.NewRecord(ccol)
		r.Set("project", p.key())
		r.Set("kind", "comment")
		r.Set("text", fmt.Sprintf("🤖 LLM pack %s: %d suggestions, %d glossary entries from %d wishes. Apply or reject the pack on the Wall.",
			pack, made, gl, len(out.Wishes)))
		_ = app.Save(r)
	}
	for _, id := range out.Wishes {
		w, err := app.FindRecordById("tr_comments", id)
		if err != nil || w.GetString("project") != p.key() {
			continue
		}
		if c.wishVotes() && w.GetString("kind") == "wish" {
			w.Set("status", "done")
			w.Set("pack", pack)
		}
		w.Set("resolved", true)
		_ = app.Save(w)
	}
	return nil
}
