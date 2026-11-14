// Game requests for the translation desk (/translate/requests, public).
//
// Anyone – signed in or not – posts a link to a game and a comment. Nothing is accepted by itself:
// moderators take requests one by one (New games tab), mark them done with the desk project, or
// decline with a reason everybody sees. The same link posted again adds a vote instead of a row.
// Collection tr_game_requests is server-only (pb_scripts/2026-11-12_tr_game_requests.py).

package main

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

const (
	trReqCol        = "tr_game_requests"
	trReqPerIP      = 5   // new requests a day from one address
	trReqPerDay     = 300 // all new requests a day (a flood stops here)
	trReqMaxComment = 2000
	trActRequest    = "tr.request."
)

var trReqStatus = map[string]bool{"open": true, "taken": true, "done": true, "declined": true}

// trReqURLKey: one key per game link – no scheme, no www, no fragment, no trailing slash or index.html.
func trReqURLKey(u *url.URL) string {
	h := strings.TrimPrefix(strings.ToLower(u.Hostname()), "www.")
	p := strings.TrimSuffix(strings.TrimSuffix(u.EscapedPath(), "index.html"), "/")
	k := h + p
	if u.RawQuery != "" {
		k += "?" + u.RawQuery
	}
	return k
}

func trReqIPHash(e *core.RequestEvent) string {
	ip := e.Request.Header.Get("CF-Connecting-IP")
	if ip == "" {
		ip = e.RealIP()
	}
	sum := sha256.Sum256([]byte(os.Getenv("TR_REQ_SALT") + "|tr-req|" + ip))
	return hex.EncodeToString(sum[:16])
}

func trReqJSON(app core.App, r *core.Record) map[string]any {
	name := func(id string) string {
		if id == "" {
			return ""
		}
		if u, err := app.FindRecordById("users", id); err == nil {
			return u.GetString("username")
		}
		return ""
	}
	return map[string]any{
		"id": r.Id, "url": r.GetString("url"), "comment": r.GetString("comment"), "src_lang": r.GetString("src_lang"),
		"status": r.GetString("status"), "note": r.GetString("note"), "project": r.GetString("project"),
		"votes": r.GetInt("votes"), "by": name(r.GetString("user")), "handled_by": name(r.GetString("handled_by")),
		"created": r.GetString("created"), "updated": r.GetString("updated"),
	}
}

func registerTrRequestRoutes(c trCtx, g trRouteGroup, wrap trWrap) {
	app := c.app
	ready := func(e *core.RequestEvent) error {
		e.Response.Header().Set("Cache-Control", "no-store")
		if _, err := app.FindCollectionByNameOrId(trReqCol); err != nil {
			return trErr(e, http.StatusServiceUnavailable, "requests are not set up yet")
		}
		return nil
	}

	// Public list; ?status=open|taken|done|declined|all (default: open + taken).
	g.GET("/requests", func(e *core.RequestEvent) error {
		if err := ready(e); err != nil {
			return err
		}
		st := e.Request.URL.Query().Get("status")
		filter, params := "status = 'open' || status = 'taken'", dbx.Params{}
		if st == "all" {
			filter = ""
		} else if trReqStatus[st] {
			filter, params = "status = {:s}", dbx.Params{"s": st}
		}
		rows, err := app.FindRecordsByFilter(trReqCol, filter, "-votes,-created", 300, 0, params)
		if err != nil {
			return trErr(e, http.StatusInternalServerError, "list failed")
		}
		items := make([]map[string]any, 0, len(rows))
		for _, r := range rows {
			items = append(items, trReqJSON(app, r))
		}
		counts := map[string]int{}
		for s := range trReqStatus {
			n, _ := app.CountRecords(trReqCol, dbx.HashExp{"status": s})
			counts[s] = int(n)
		}
		return e.JSON(http.StatusOK, map[string]any{"items": items, "counts": counts})
	})

	// Anyone may post (signed out too): a link, a comment, the game's language.
	g.POST("/requests", func(e *core.RequestEvent) error {
		if err := ready(e); err != nil {
			return err
		}
		var body struct {
			URL     string `json:"url"`
			Comment string `json:"comment"`
			Lang    string `json:"lang"`
			Website string `json:"website"` // honeypot: people never see this field
		}
		if err := e.BindBody(&body); err != nil {
			return trErr(e, http.StatusBadRequest, "bad request")
		}
		if body.Website != "" {
			return e.JSON(http.StatusOK, map[string]any{"ok": true})
		}
		raw := strings.TrimSpace(body.URL)
		u, err := url.Parse(raw)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || len(raw) > 1000 {
			return trErr(e, http.StatusBadRequest, "paste a link to the game (https://…)")
		}
		comment := strings.TrimSpace(body.Comment)
		if len([]rune(comment)) > trReqMaxComment {
			return trErr(e, http.StatusBadRequest, "the comment is too long")
		}
		lang := strings.ToLower(strings.TrimSpace(body.Lang))
		if lang != "" && !trLangRe.MatchString(lang) {
			lang = ""
		}
		ipHash := trReqIPHash(e)
		voter := "ip:" + ipHash
		uid := ""
		if e.Auth != nil && !isSuperuser(e) {
			uid = e.Auth.Id
			voter = "u:" + uid
		}
		key := trReqURLKey(u)

		// The same game again: a vote (once per person), the comment appended.
		if r, err := app.FindFirstRecordByFilter(trReqCol, "url_key = {:k}", dbx.Params{"k": key}); err == nil {
			var voters []string
			_ = r.UnmarshalJSONField("voters", &voters)
			for _, v := range voters {
				if v == voter || (uid == "" && v == "ip:"+ipHash) {
					return e.JSON(http.StatusOK, map[string]any{"item": trReqJSON(app, r), "dup": true, "voted": false})
				}
			}
			if len(voters) < 2000 {
				voters = append(voters, voter)
			}
			r.Set("voters", voters)
			r.Set("votes", r.GetInt("votes")+1)
			if comment != "" {
				joined := strings.TrimSpace(r.GetString("comment") + "\n\n" + comment)
				if len([]rune(joined)) <= trReqMaxComment {
					r.Set("comment", joined)
				}
			}
			if err := app.Save(r); err != nil {
				return trErr(e, http.StatusInternalServerError, "save failed")
			}
			return e.JSON(http.StatusOK, map[string]any{"item": trReqJSON(app, r), "dup": true, "voted": true})
		}

		since := time.Now().UTC().Add(-24 * time.Hour).Format(trPBTime)
		if n, _ := app.CountRecords(trReqCol, dbx.NewExp("ip_hash = {:h} AND created >= {:s}", dbx.Params{"h": ipHash, "s": since})); n >= trReqPerIP {
			return trErr(e, http.StatusTooManyRequests, "that is enough requests for today – thank you! Come back tomorrow.")
		}
		if n, _ := app.CountRecords(trReqCol, dbx.NewExp("created >= {:s}", dbx.Params{"s": since})); n >= trReqPerDay {
			return trErr(e, http.StatusTooManyRequests, "too many requests today – please try tomorrow")
		}
		col, err := app.FindCollectionByNameOrId(trReqCol)
		if err != nil {
			return trErr(e, http.StatusServiceUnavailable, "requests are not set up yet")
		}
		r := core.NewRecord(col)
		r.Set("url", raw)
		r.Set("url_key", key)
		r.Set("comment", comment)
		r.Set("src_lang", lang)
		r.Set("ip_hash", ipHash)
		r.Set("status", "open")
		r.Set("votes", 1)
		r.Set("voters", []string{voter})
		if uid != "" {
			r.Set("user", uid)
		}
		if err := app.Save(r); err != nil {
			return trErr(e, http.StatusInternalServerError, "save failed")
		}
		return e.JSON(http.StatusOK, map[string]any{"item": trReqJSON(app, r)})
	})

	// Moderators: take / done / decline (a reason) / reopen / delete (spam).
	g.POST("/requests/{id}", wrap(true, func(e *core.RequestEvent, role string) error {
		if !trIsMod(role) {
			return trErr(e, http.StatusForbidden, "translation moderators only")
		}
		if err := ready(e); err != nil {
			return err
		}
		r, err := app.FindRecordById(trReqCol, e.Request.PathValue("id"))
		if err != nil {
			return trErr(e, http.StatusNotFound, "no such request")
		}
		var body struct {
			Action  string `json:"action"`
			Note    string `json:"note"`
			Project string `json:"project"`
		}
		if err := e.BindBody(&body); err != nil {
			return trErr(e, http.StatusBadRequest, "bad request")
		}
		before := trReqJSON(app, r)
		switch body.Action {
		case "delete":
			if err := app.Delete(r); err != nil {
				return trErr(e, http.StatusInternalServerError, "delete failed")
			}
			trLog(app, e, trActRequest+"delete", r.Id, before, nil, false, "")
			return e.JSON(http.StatusOK, map[string]any{"ok": true})
		case "take", "done", "decline", "reopen":
		default:
			return trErr(e, http.StatusBadRequest, "action: take, done, decline, reopen or delete")
		}
		note := strings.TrimSpace(body.Note)
		if body.Action == "decline" && note == "" {
			return trErr(e, http.StatusBadRequest, "say why (everyone sees it)")
		}
		st := map[string]string{"take": "taken", "done": "done", "decline": "declined", "reopen": "open"}[body.Action]
		r.Set("status", st)
		if note != "" || body.Action == "reopen" {
			r.Set("note", note)
		}
		if p := strings.TrimSpace(body.Project); p != "" && trKeyRe.MatchString(p) {
			r.Set("project", p)
		}
		if body.Action == "reopen" {
			r.Set("handled_by", "")
		} else if e.Auth != nil && !isSuperuser(e) {
			r.Set("handled_by", e.Auth.Id)
		}
		if err := app.Save(r); err != nil {
			return trErr(e, http.StatusInternalServerError, "save failed")
		}
		out := trReqJSON(app, r)
		trLog(app, e, trActRequest+body.Action, r.Id, before, out, true, "revert: set status back")
		return e.JSON(http.StatusOK, map[string]any{"item": out})
	}))
}
