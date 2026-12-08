// Translation desk (/translate): proofreaders review machine translations of games before they are
// published as language variants. Spec: wiki/components/translation-desk-spec.md (private repo).
//
// A project = one game in one direction (e.g. ko→en). Its text is a list of units built offline by
// the Harvester (tools/tr_desk): {u, src, keys, ...}; u is the unit id, keys are the places in the
// game that show this text (ICC: field paths, static: "page.para"). Two files per project live in R2
// (tr-desk/<key>/, or TR_DESK_DIR on disk for local dev): source.<hash>.json (units) and
// base.<hash>.json (machine translation, u → text). Everything people do is in PocketBase:
//
//	tr_members   desk roles; any signed-in user is added as member on first visit
//	tr_projects  one row per project (status, week, play URL, file names)
//	tr_edits     suggested and applied texts; votes; the latest accepted edit of a unit = its text
//	tr_comments  per unit / per suggestion / wall posts (wishes, "text in image", layout reports)
//	tr_glossary  terms, point names, ICC ids (ids are renamed only on export)
//	tr_progress  units each user has seen rendered + "done" sign-off
//
// Collections come from pb_scripts/2026-09-29_translation_desk.py; without them the routes answer
// 503. All rules are null: only these handlers touch the rows.
//
// A suggestion is applied when its net score (up − down, author excluded) reaches trVotesToAccept,
// or at once by a trusted member / coordinator. Reverting marks the edit "reverted"; the unit falls
// back to the previous accepted edit, else to the base text. Static projects also write the text
// into static_overlay_edits and re-bake the viewer's edits file, so the static viewer shows it.
package main

import (
	"context"
	"crypto/rand"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"log"
	"maps"
	"math"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"
)

const (
	trR2Prefix        = "tr-desk/"
	trTextMax         = 60000
	trReasonMax       = 2000
	trCommentMax      = 4000
	trVotesToAccept   = 3
	trSignoffsToReady = 3
	// "Finished the game" needs this share of the lines anyone has read: lines no route shows don't block it.
	trSignReadShare  = 0.95
	trMaxItems       = 300
	trMaxSourceBytes = 30 << 20
	trMaxImageBytes  = 8 << 20 // replacement pictures attached to minor_image reports
	trMaxCoverBytes  = 4 << 20 // hub card covers (a 960×1280 WebP is ~100–300 KB)
	trPBTime         = "2006-01-02 15:04:05.000Z"
)

const (
	trRoleMember      = "member"
	trRoleGuest       = "guest" // signed out: read-only
	trRoleTrusted     = "trusted"
	trRoleCoordinator = "coordinator"
)

var (
	trKeyRe       = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{2,46}$`)
	trLangRe      = regexp.MustCompile(`^[a-z]{2,3}(-[A-Za-z]{2,4})?$`)
	trPackRe      = regexp.MustCompile(`^[a-z0-9-]{1,40}$`)
	trTagRe       = regexp.MustCompile(`<[^>]*>`)
	trImageNameRe = regexp.MustCompile(`^img-[0-9a-f]+(\.(?:png|jpg|webp|gif))$`)
	trImageExt    = map[string]string{"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif"}
	trImageType   = map[string]string{".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif"}
	trSinceRe     = regexp.MustCompile(`^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{3})?Z$`)
	trProjMu      sync.Map // project key → *sync.Mutex: votes/apply/seen are read-modify-write
	trFiles       sync.Map // store rel path → parsed file (immutable: names are content-hashed)
)

// ---------- store ----------

type trStore interface {
	get(rel string) ([]byte, error)
	put(rel string, data []byte) error
	putBlob(rel string, data []byte, ctype string) error
}

type trR2Store struct {
	client *s3.Client
	bucket string
}

func (s trR2Store) get(rel string) ([]byte, error) {
	obj, err := s.client.GetObject(context.TODO(), &s3.GetObjectInput{
		Bucket: aws.String(s.bucket), Key: aws.String(trR2Prefix + rel),
	})
	if err != nil {
		return nil, err
	}
	defer obj.Body.Close()
	return io.ReadAll(io.LimitReader(obj.Body, trMaxSourceBytes+1))
}

func (s trR2Store) put(rel string, data []byte) error {
	return s.putBlob(rel, data, "application/json")
}

func (s trR2Store) putBlob(rel string, data []byte, ctype string) error {
	_, err := s.client.PutObject(context.TODO(), &s3.PutObjectInput{
		Bucket: aws.String(s.bucket), Key: aws.String(trR2Prefix + rel),
		Body: strings.NewReader(string(data)), ContentType: aws.String(ctype),
	})
	return err
}

type trDirStore struct{ root string }

func (s trDirStore) get(rel string) ([]byte, error) {
	return os.ReadFile(s.root + "/" + rel)
}

func (s trDirStore) putBlob(rel string, data []byte, _ string) error { return s.put(rel, data) }

func (s trDirStore) put(rel string, data []byte) error {
	p := s.root + "/" + rel
	if err := os.MkdirAll(p[:strings.LastIndex(p, "/")], 0o755); err != nil {
		return err
	}
	return os.WriteFile(p, data, 0o644)
}

func newTrStore() trStore {
	if dir := os.Getenv("TR_DESK_DIR"); dir != "" {
		log.Printf("tr_desk: files in %s (dev)", dir)
		return trDirStore{root: strings.TrimRight(dir, "/")}
	}
	if hostingR2 == nil || hostingBucket == "" {
		return nil
	}
	return trR2Store{client: hostingR2, bucket: hostingBucket}
}

// ---------- files ----------

type trUnit struct {
	U   string `json:"u"`
	Src string `json:"src"`
}

type trSource struct {
	Units []trUnit
	Index map[string]int
}

func trLoadSource(store trStore, key, name string) (*trSource, error) {
	if name == "" {
		return &trSource{Index: map[string]int{}}, nil
	}
	rel := key + "/" + name
	if v, ok := trFiles.Load(rel); ok {
		return v.(*trSource), nil
	}
	data, err := store.get(rel)
	if err != nil {
		return nil, err
	}
	src, err := trParseSource(data)
	if err != nil {
		return nil, err
	}
	trFilesStore(key, "source.", name, src)
	return src, nil
}

// trFilesStore caches a project file and drops the project's older file of that kind (a resync
// uploads a new hash; the old one would stay in memory for good).
func trFilesStore(key, kind, name string, v any) {
	trFiles.Store(key+"/"+name, v)
	old := key + "/" + kind
	trFiles.Range(func(k, _ any) bool {
		if s := k.(string); strings.HasPrefix(s, old) && s != key+"/"+name {
			trFiles.Delete(k)
		}
		return true
	})
}

func trParseSource(data []byte) (*trSource, error) {
	var f struct {
		Units []trUnit `json:"units"`
	}
	if err := json.Unmarshal(data, &f); err != nil {
		return nil, errors.New("source: bad json")
	}
	if len(f.Units) == 0 || len(f.Units) > 100000 {
		return nil, errors.New("source: units must be 1..100000")
	}
	idx := make(map[string]int, len(f.Units))
	for i, u := range f.Units {
		if u.U == "" || len(u.U) > 200 {
			return nil, fmt.Errorf("source: bad unit id at %d", i)
		}
		if _, dup := idx[u.U]; dup {
			return nil, fmt.Errorf("source: duplicate unit %q", u.U)
		}
		idx[u.U] = i
	}
	return &trSource{Units: f.Units, Index: idx}, nil
}

func trLoadBase(store trStore, key, name string) (map[string]string, error) {
	if name == "" {
		return map[string]string{}, nil
	}
	rel := key + "/" + name
	if v, ok := trFiles.Load(rel); ok {
		return v.(map[string]string), nil
	}
	data, err := store.get(rel)
	if err != nil {
		return nil, err
	}
	m, err := trParseBase(data)
	if err != nil {
		return nil, err
	}
	trFilesStore(key, "base.", name, m)
	return m, nil
}

// Base file: u → text. null values (untranslated) are dropped.
func trParseBase(data []byte) (map[string]string, error) {
	var raw map[string]*string
	if err := json.Unmarshal(data, &raw); err != nil {
		return nil, errors.New("base: must be an object u → text")
	}
	m := make(map[string]string, len(raw))
	for k, v := range raw {
		if v != nil {
			m[k] = *v
		}
	}
	return m, nil
}

func trHashName(prefix string, data []byte) string {
	sum := sha1.Sum(data)
	return prefix + "." + hex.EncodeToString(sum[:])[:10] + ".json"
}

// ---------- text helpers (mirrored in src/components/Translate/text.ts) ----------

var trScriptRes = map[string]*regexp.Regexp{
	"ko": regexp.MustCompile(`[\x{AC00}-\x{D7A3}\x{1100}-\x{11FF}\x{3130}-\x{318F}]`),
	"ja": regexp.MustCompile(`[\x{3040}-\x{30FF}]`),
	"zh": regexp.MustCompile(`[\x{4E00}-\x{9FFF}]`),
	"ru": regexp.MustCompile(`[\x{0400}-\x{04FF}]`),
	"uk": regexp.MustCompile(`[\x{0400}-\x{04FF}]`),
}

func trScriptRe(lang string) *regexp.Regexp {
	return trScriptRes[strings.SplitN(lang, "-", 2)[0]]
}

var trLatinRe = regexp.MustCompile(`[A-Za-z]{2,}`)

// Leftover = the text still shows the source language: source-script characters in the translation
// (ko/ja/zh/ru sources), or, for a Latin source, a text with Latin words and no target script.
func trLeftover(srcRe, dstRe *regexp.Regexp, src, cur string) bool {
	plain := trTagRe.ReplaceAllString(cur, " ")
	if srcRe != nil {
		return srcRe.MatchString(plain)
	}
	if dstRe == nil {
		return false
	}
	srcPlain := trTagRe.ReplaceAllString(src, " ")
	return trLatinRe.MatchString(srcPlain) && !dstRe.MatchString(plain)
}

// Active markup a text must not bring in: accepted texts run in the game (desk and published copy).
// An unclosed "<img … onerror=…" counts too: the field's shell may close it. Entities are decoded
// first (javascript&#58; is still javascript:).
var (
	trAnyTagRe      = regexp.MustCompile(`<[^>]*(?:>|$)`)
	trTagNameRe     = regexp.MustCompile(`^<\s*/?\s*([a-zA-Z][a-zA-Z0-9-]*)`)
	trEventAttrRe   = regexp.MustCompile(`(?i)[\s/"'=]on[a-z]+\s*=`)
	trScriptURLRe   = regexp.MustCompile(`(?i)(?:java|vb)script\s*:|data\s*:\s*text/html`)
	trActiveAttrRe  = regexp.MustCompile(`(?i)[\s/"'](?:srcdoc|formaction)\s*=`)
	trActiveTagName = map[string]bool{"script": true, "iframe": true, "frame": true, "frameset": true, "object": true,
		"embed": true, "applet": true, "link": true, "meta": true, "base": true, "form": true, "svg": true, "math": true,
		"template": true, "noscript": true}
)

func trActiveMarkup(s string) map[string]int {
	out := map[string]int{}
	for _, tag := range trAnyTagRe.FindAllString(s, -1) {
		tag = html.UnescapeString(tag)
		if m := trTagNameRe.FindStringSubmatch(tag); m != nil && trActiveTagName[strings.ToLower(m[1])] {
			out["tag:"+strings.ToLower(m[1])]++
		}
		out["on"] += len(trEventAttrRe.FindAllStringIndex(tag, -1))
		out["url"] += len(trScriptURLRe.FindAllStringIndex(tag, -1))
		out["attr"] += len(trActiveAttrRe.FindAllStringIndex(tag, -1))
	}
	return out
}

// trUnsafeText: the text carries more active markup than the original line (games ship their own).
func trUnsafeText(src, text string) bool {
	orig := trActiveMarkup(src)
	for k, n := range trActiveMarkup(text) {
		if n > orig[k] {
			return true
		}
	}
	return false
}

// ---------- context ----------

type trCtx struct {
	app   core.App
	store trStore
}

type trProject struct {
	rec    *core.Record
	src    *trSource
	base   map[string]string
	srcRe  *regexp.Regexp
	dstRe  *regexp.Regexp
	status string
}

func (p *trProject) key() string { return p.rec.GetString("key") }

func trLock(key string) *sync.Mutex {
	mu, _ := trProjMu.LoadOrStore(key, &sync.Mutex{})
	return mu.(*sync.Mutex)
}

func (c trCtx) ready() bool {
	for _, n := range []string{"tr_members", "tr_projects", "tr_edits", "tr_comments", "tr_glossary", "tr_progress"} {
		if _, err := c.app.FindCollectionByNameOrId(n); err != nil {
			return false
		}
	}
	return true
}

func (c trCtx) project(key string) (*trProject, error) {
	if !trKeyRe.MatchString(key) {
		return nil, errors.New("not found")
	}
	rec, err := c.app.FindFirstRecordByFilter("tr_projects", "key = {:k}", dbx.Params{"k": key})
	if err != nil {
		return nil, errors.New("not found")
	}
	return c.projectOf(rec)
}

// projectOf: the project of an already loaded tr_projects row (its files are cached by name).
func (c trCtx) projectOf(rec *core.Record) (*trProject, error) {
	key := rec.GetString("key")
	src, err := trLoadSource(c.store, key, rec.GetString("source_file"))
	if err != nil {
		return nil, fmt.Errorf("source file: %w", err)
	}
	base, err := trLoadBase(c.store, key, rec.GetString("base_file"))
	if err != nil {
		return nil, fmt.Errorf("base file: %w", err)
	}
	return &trProject{
		rec: rec, src: src, base: base, status: rec.GetString("status"),
		srcRe: trScriptRe(rec.GetString("src_lang")), dstRe: trScriptRe(rec.GetString("dst_lang")),
	}, nil
}

// role: guest (signed out, read-only), member, trusted, coordinator. The desk is open: any signed-in
// user becomes a member on the first request (row created so coordinators can promote them).
// Superuser tokens (our automation) act as coordinator.
func (c trCtx) role(e *core.RequestEvent) string {
	if e.Auth == nil {
		return trRoleGuest
	}
	if isSuperuser(e) {
		return trRoleCoordinator
	}
	if _, out := trLoadBlocked(c.store)[e.Auth.Id]; out {
		return trRoleBlocked
	}
	m, err := c.app.FindFirstRecordByFilter("tr_members", "user = {:u}", dbx.Params{"u": e.Auth.Id})
	if err == nil && m.GetString("role") == trRoleCoordinator {
		return trRoleCoordinator
	}
	// a site moderator with the "translations" permission (/moderator/access)
	if e.Auth.GetBool("isModerator") && authHasPerm(e.Auth, permTranslations) {
		return trRoleModerator
	}
	if err == nil {
		return m.GetString("role")
	}
	if col, cerr := c.app.FindCollectionByNameOrId("tr_members"); cerr == nil {
		rec := core.NewRecord(col)
		rec.Set("user", e.Auth.Id)
		rec.Set("role", trRoleMember)
		_ = c.app.Save(rec) // a parallel request may have made it already (unique index)
	}
	return trRoleMember
}

func trCanModerate(role string) bool {
	return role == trRoleTrusted || role == trRoleModerator || role == trRoleCoordinator
}

// Members may write while the project is active or released (published: fixes go out weekly,
// tr_release.go); trusted/coordinators also on draft/frozen.
func trCanWrite(role string, p *trProject) bool {
	if role == "" || role == trRoleGuest || role == trRoleBlocked {
		return false
	}
	if trCanModerate(role) {
		return p.status != "archived"
	}
	return p.status == "active" || p.status == "published"
}

func trCanSee(role string, p *trProject) bool {
	if role == "" {
		return false
	}
	if p.status == "draft" {
		return trCanModerate(role)
	}
	return true
}

func trAuthorID(e *core.RequestEvent) string {
	if e.Auth == nil || isSuperuser(e) {
		return ""
	}
	return e.Auth.Id
}

func trNames(app core.App, ids map[string]bool) map[string]string {
	out := map[string]string{}
	list := make([]string, 0, len(ids))
	for id := range ids {
		if id != "" {
			list = append(list, id)
		}
	}
	if len(list) == 0 {
		return out
	}
	recs, err := app.FindRecordsByIds("users", list)
	if err != nil {
		return out
	}
	for _, r := range recs {
		out[r.Id] = r.GetString("username")
	}
	return out
}

func trNow() string { return time.Now().UTC().Format(trPBTime) }

func trRandID(prefix string) string {
	b := make([]byte, 5)
	_, _ = rand.Read(b)
	return prefix + "-" + hex.EncodeToString(b)
}

// ---------- current text ----------

// Latest accepted edit per unit. Returns u → edit record.
func (c trCtx) acceptedByUnit(key string, units []string) map[string]*core.Record {
	filter := "project = {:p} && status = 'accepted'"
	params := dbx.Params{"p": key}
	if len(units) > 0 && len(units) <= 200 {
		parts := make([]string, len(units))
		for i, u := range units {
			n := fmt.Sprintf("u%d", i)
			parts[i] = "unit = {:" + n + "}"
			params[n] = u
		}
		filter += " && (" + strings.Join(parts, " || ") + ")"
	}
	rows, err := c.app.FindRecordsByFilter("tr_edits", filter, "decided_at,created", 0, 0, params)
	out := map[string]*core.Record{}
	if err != nil {
		return out
	}
	for _, r := range rows {
		out[r.GetString("unit")] = r
	}
	return out
}

func (p *trProject) baseText(u string) string {
	return p.base[u]
}

func (c trCtx) current(p *trProject, u string) string {
	if r, ok := c.acceptedByUnit(p.key(), []string{u})[u]; ok {
		return r.GetString("text")
	}
	return p.baseText(u)
}

// ---------- JSON views ----------

func trVotes(r *core.Record) map[string]int {
	m := map[string]int{}
	_ = json.Unmarshal([]byte(r.GetString("votes")), &m)
	if m == nil { // an empty json field reads as "null"
		m = map[string]int{}
	}
	return m
}

func trEditJSON(r *core.Record, names map[string]string, me string) map[string]any {
	votes := trVotes(r)
	up, down := 0, 0
	for _, v := range votes {
		if v > 0 {
			up++
		} else if v < 0 {
			down++
		}
	}
	return map[string]any{
		"id": r.Id, "u": r.GetString("unit"), "text": r.GetString("text"), "reason": r.GetString("reason"),
		"author_id": r.GetString("author"), "author": names[r.GetString("author")],
		"status": r.GetString("status"), "source": r.GetString("source"), "pack": r.GetString("pack"),
		"up": up, "down": down, "my": votes[me], "score": int(r.GetFloat("score")),
		"decided_by": names[r.GetString("decided_by")], "decided_at": r.GetString("decided_at"),
		"prev": r.GetString("prev"), "created": r.GetString("created"), "updated": r.GetString("updated"),
	}
}

// Wishes also carry support / against (a signal for the coordinator), the coordinator's decision
// (empty status = waiting, note = why declined) and the pack made from them; replies point at a wish
// by reply_to. Empty until pb_scripts/2026-10-29_tr_wish_votes.py adds the fields.
func trCommentJSON(r *core.Record, names map[string]string, me string) map[string]any {
	v := map[string]any{
		"id": r.Id, "u": r.GetString("unit"), "edit": r.GetString("edit"), "kind": r.GetString("kind"),
		"text": r.GetString("text"), "author_id": r.GetString("author"), "author": names[r.GetString("author")],
		"resolved": r.GetBool("resolved"), "created": r.GetString("created"), "updated": r.GetString("updated"),
		"reply_to": r.GetString("reply_to"),
	}
	if r.GetString("kind") == "wish" {
		votes := trVotes(r)
		up, down := 0, 0
		for _, x := range votes {
			if x > 0 {
				up++
			} else if x < 0 {
				down++
			}
		}
		v["status"], v["note"], v["pack"] = r.GetString("status"), r.GetString("note"), r.GetString("pack")
		v["up"], v["down"], v["my"] = up, down, votes[me]
	}
	return v
}

// The wish fields of tr_comments (votes, status, note, reply_to, pack) are in the schema.
func (c trCtx) wishVotes() bool {
	col, err := c.app.FindCachedCollectionByNameOrId("tr_comments")
	if err != nil {
		return false
	}
	for _, n := range []string{"votes", "status", "note", "reply_to", "pack"} {
		if col.Fields.GetByName(n) == nil {
			return false
		}
	}
	return true
}

func trCollectNames(app core.App, edits, comments []*core.Record) map[string]string {
	ids := map[string]bool{}
	for _, r := range edits {
		ids[r.GetString("author")] = true
		ids[r.GetString("decided_by")] = true
	}
	for _, r := range comments {
		ids[r.GetString("author")] = true
	}
	return trNames(app, ids)
}

func trProjectMeta(r *core.Record) map[string]any {
	return map[string]any{
		"key": r.GetString("key"), "title": r.GetString("title"), "kind": r.GetString("kind"),
		"src_lang": r.GetString("src_lang"), "dst_lang": r.GetString("dst_lang"), "status": r.GetString("status"),
		"week": r.GetString("week"), "deadline": r.GetString("deadline"), "game": r.GetString("game"),
		"play_url": r.GetString("play_url"), "static_key": r.GetString("static_key"), "chat": r.GetString("chat"),
		"notes": r.GetString("notes"), "source_file": r.GetString("source_file"), "base_file": r.GetString("base_file"),
		"credits": r.Get("credits"), "updated": r.GetString("updated"),
	}
}

// ---------- progress ----------

type trProgress struct {
	Total     int              `json:"total"`
	Edited    int              `json:"edited"`
	Leftover  int              `json:"leftover"`
	Open      int              `json:"open"`
	Disputed  int              `json:"disputed"`
	Seen1     int              `json:"seen1"`
	Seen2     int              `json:"seen2"`
	Signoffs  []map[string]any `json:"signoffs"`
	Readers   int              `json:"readers"`
	Ready     bool             `json:"ready"`
	NeedSigns int              `json:"need_signoffs"`
	SignNeed  int              `json:"sign_need"` // lines a reader must have read to sign off
}

// Who read how much of a game. A sign-off counts only from a reader with need lines read.
type trReading struct {
	need    int
	read    map[string]int // user → lines of this game read
	readers int
	byUnit  map[string]int // unit → readers
	signed  []*core.Record // sign-off rows, oldest first
}

func (rd trReading) counts(r *core.Record) bool { return rd.read[r.GetString("user")] >= rd.need }

func (c trCtx) reading(p *trProject) trReading {
	rd := trReading{read: map[string]int{}, byUnit: map[string]int{}}
	rows, err := c.app.FindRecordsByFilter("tr_progress", "project = {:p}", "", 0, 0, dbx.Params{"p": p.key()})
	if err != nil {
		return rd
	}
	for _, r := range rows {
		var seen []string
		_ = json.Unmarshal([]byte(r.GetString("seen")), &seen)
		if len(seen) > 0 {
			rd.readers++
		}
		n := 0
		for _, u := range seen {
			if _, ok := p.src.Index[u]; ok {
				rd.byUnit[u]++
				n++
			}
		}
		rd.read[r.GetString("user")] = n
		if r.GetString("signed_at") != "" {
			rd.signed = append(rd.signed, r)
		}
	}
	rd.need = int(math.Ceil(trSignReadShare * float64(len(rd.byUnit))))
	sort.Slice(rd.signed, func(i, j int) bool { return rd.signed[i].GetString("signed_at") < rd.signed[j].GetString("signed_at") })
	return rd
}

type trUnitStat struct {
	Open     int  `json:"open,omitempty"`
	Comments int  `json:"comments,omitempty"`
	Disputed bool `json:"disputed,omitempty"`
	Seen     int  `json:"seen,omitempty"`
}

// progress is cached per project: the hub lists every game's and every desk reloads it after each
// change in the feed. Any write to a tr_* row of the project bumps its generation (hooks in
// registerTranslationDesk, so scripts writing PB directly count too); keep.json writes bump it here.
// The cached maps are shared: callers only read them.
type trProgEntry struct {
	gen       uint64
	files     string
	pr        trProgress
	stats     map[string]*trUnitStat
	overrides map[string]string
}

var (
	trProgGens  sync.Map // project key → *atomic.Uint64
	trProgCache sync.Map // project key → *trProgEntry
)

func trProgGen(key string) *atomic.Uint64 {
	v, _ := trProgGens.LoadOrStore(key, &atomic.Uint64{})
	return v.(*atomic.Uint64)
}

func trTouch(key string) { trProgGen(key).Add(1) }

func (c trCtx) progress(p *trProject) (trProgress, map[string]*trUnitStat, map[string]string) {
	key := p.key()
	files := p.rec.GetString("source_file") + "|" + p.rec.GetString("base_file")
	gen := trProgGen(key).Load()
	if v, ok := trProgCache.Load(key); ok {
		if e := v.(*trProgEntry); e.gen == gen && e.files == files {
			return e.pr, e.stats, e.overrides
		}
	}
	pr, stats, overrides := c.computeProgress(p)
	trProgCache.Store(key, &trProgEntry{gen: gen, files: files, pr: pr, stats: stats, overrides: overrides})
	return pr, stats, overrides
}

// Disputed unit: two or more open suggestions, or an open one with a down vote.
func (c trCtx) computeProgress(p *trProject) (trProgress, map[string]*trUnitStat, map[string]string) {
	key := p.key()
	stats := map[string]*trUnitStat{}
	st := func(u string) *trUnitStat {
		s := stats[u]
		if s == nil {
			s = &trUnitStat{}
			stats[u] = s
		}
		return s
	}
	accepted := c.acceptedByUnit(key, nil)
	overrides := make(map[string]string, len(accepted))
	for u, r := range accepted {
		overrides[u] = r.GetString("text")
	}
	pr := trProgress{Total: len(p.src.Units), NeedSigns: trSignoffsToReady, Signoffs: []map[string]any{}}
	keep := trLoadKeep(c.store, key)
	for _, un := range p.src.Units {
		cur, ok := overrides[un.U]
		if ok {
			pr.Edited++
		} else {
			cur = p.baseText(un.U)
		}
		if cur == "" {
			cur = un.Src // untranslated: the game still shows the original
		}
		// an accepted edit that is the original itself = voted "no translation needed"
		if _, kept := keep[un.U]; !kept && !(ok && cur == un.Src) && trLeftover(p.srcRe, p.dstRe, un.Src, cur) {
			pr.Leftover++
		}
	}
	if open, err := c.app.FindRecordsByFilter("tr_edits", "project = {:p} && status = 'open'", "", 0, 0, dbx.Params{"p": key}); err == nil {
		pr.Open = len(open)
		for _, r := range open {
			s := st(r.GetString("unit"))
			s.Open++
			for _, v := range trVotes(r) {
				if v < 0 {
					s.Disputed = true
				}
			}
			if s.Open > 1 {
				s.Disputed = true
			}
		}
	}
	if cm, err := c.app.FindRecordsByFilter("tr_comments", "project = {:p} && unit != ''", "", 0, 0, dbx.Params{"p": key}); err == nil {
		for _, r := range cm {
			st(r.GetString("unit")).Comments++
		}
	}
	for _, s := range stats {
		if s.Disputed {
			pr.Disputed++
		}
	}
	rd := c.reading(p)
	pr.Readers = rd.readers
	pr.SignNeed = rd.need
	for u, n := range rd.byUnit {
		st(u).Seen = n
		pr.Seen1++
		if n >= 2 {
			pr.Seen2++
		}
	}
	signers := map[string]bool{}
	for _, r := range rd.signed {
		if rd.counts(r) {
			signers[r.GetString("user")] = true
		}
	}
	names := trNames(c.app, signers)
	for _, r := range rd.signed {
		if signers[r.GetString("user")] {
			pr.Signoffs = append(pr.Signoffs, map[string]any{"user": names[r.GetString("user")], "at": r.GetString("signed_at")})
		}
	}
	pr.Ready = len(pr.Signoffs) >= trSignoffsToReady && pr.Disputed == 0 && pr.Leftover == 0
	return pr, stats, overrides
}

// ---------- apply / revert ----------

// applyEdit makes an open edit the unit's text. Caller holds the project lock.
func (c trCtx) applyEdit(p *trProject, r *core.Record, by string) error {
	return c.applyEditPrev(p, r, by, c.current(p, r.GetString("unit")))
}

// applyEditPrev: the same with the unit's current text known (batches keep their own map).
func (c trCtx) applyEditPrev(p *trProject, r *core.Record, by, prev string) error {
	u := r.GetString("unit")
	r.Set("prev", prev)
	r.Set("status", "accepted")
	if by != "" {
		r.Set("decided_by", by)
	}
	r.Set("decided_at", types.NowDateTime())
	if err := c.app.Save(r); err != nil {
		return err
	}
	// The other open suggestions were made against the old text: applied later they would silently
	// undo this one. Closed as replaced; their authors can suggest again against the new text.
	if rows, err := c.app.FindRecordsByFilter("tr_edits", "project = {:p} && unit = {:u} && status = 'open' && id != {:id}",
		"", 0, 0, dbx.Params{"p": p.key(), "u": u, "id": r.Id}); err == nil {
		for _, o := range rows {
			o.Set("status", "superseded")
			o.Set("decided_at", types.NowDateTime())
			_ = c.app.Save(o)
		}
	}
	return nil
}

// Static projects mirror the unit text into the static viewer's overlay edits (latest row per
// para wins; we keep the geometry of the previous row and only swap the text).
func (c trCtx) syncStatic(p *trProject, units []string, author string) {
	if p.rec.GetString("kind") != "static" || len(units) == 0 {
		return
	}
	bundle := p.rec.GetString("static_key")
	lang := p.rec.GetString("dst_lang")
	store := newStaticStore()
	col, err := c.app.FindCollectionByNameOrId(staticEditsColl)
	if bundle == "" || store == nil || err != nil {
		return
	}
	cur := c.acceptedByUnit(p.key(), nil)
	_ = c.app.RunInTransaction(func(tx core.App) error {
		for _, u := range units {
			if !staticParaRe.MatchString(u) {
				continue
			}
			patch := map[string]any{}
			if rows, err := tx.FindRecordsByFilter(staticEditsColl, "bundle = {:b} && lang = {:l} && para = {:p}",
				"-created", 1, 0, dbx.Params{"b": bundle, "l": lang, "p": u}); err == nil && len(rows) == 1 {
				_ = json.Unmarshal([]byte(rows[0].GetString("patch")), &patch)
				if patch == nil {
					patch = map[string]any{}
				}
			}
			if a, ok := cur[u]; ok {
				patch["text"] = a.GetString("text")
			} else {
				delete(patch, "text")
			}
			rec := core.NewRecord(col)
			rec.Set("bundle", bundle)
			rec.Set("lang", lang)
			rec.Set("para", u)
			if len(patch) > 0 {
				rec.Set("patch", patch)
			}
			rec.Set("author", author)
			if err := tx.Save(rec); err != nil {
				log.Printf("tr_desk: static edit %s/%s: %v", bundle, u, err)
			}
		}
		return nil
	})
	if _, _, err := bakeStaticEdits(c.app, store, bundle); err != nil {
		log.Printf("tr_desk: bake %s: %v", bundle, err)
	}
}

// ---------- routes ----------

func trErr(e *core.RequestEvent, code int, msg string) error {
	return e.JSON(code, map[string]string{"error": msg})
}

func trDecode(e *core.RequestEvent, limit int64, v any) error {
	return json.NewDecoder(io.LimitReader(e.Request.Body, limit)).Decode(v)
}

// putFiles stores new source and/or base files for a project (content-hashed names) and points the
// record at them. Used by the admin upload and by finished tr_import worker jobs.
// exportData: everything the export/publish tooling needs – current text per unit, glossary,
// open wishes, progress and credits.
func (c trCtx) exportData(p *trProject) map[string]any {
	app := c.app
	pr, _, overrides := c.progress(p)
	cur := make(map[string]string, len(p.src.Units))
	keep := maps.Clone(trLoadKeep(c.store, p.key()))
	for _, un := range p.src.Units {
		if t, ok := overrides[un.U]; ok {
			cur[un.U] = t
			if _, marked := keep[un.U]; !marked && t == un.Src {
				keep[un.U] = trKeepMark{By: "votes"}
			}
		} else if t, ok := p.base[un.U]; ok {
			cur[un.U] = t
		}
	}
	glossary := []map[string]string{}
	if rows, err := app.FindRecordsByFilter("tr_glossary", "project = {:p}", "kind,src", 0, 0, dbx.Params{"p": p.key()}); err == nil {
		for _, r := range rows {
			glossary = append(glossary, map[string]string{"kind": r.GetString("kind"), "src": r.GetString("src"), "dst": r.GetString("dst")})
		}
	}
	// With the wish fields only the wishes the coordinator accepted go to the LLM pass.
	wishVotes := c.wishVotes()
	wishes := []map[string]any{}
	if rows, err := app.FindRecordsByFilter("tr_comments", "project = {:p} && resolved = false && (kind = 'wish' || kind = 'unmatched')",
		"created", 0, 0, dbx.Params{"p": p.key()}); err == nil {
		for _, r := range rows {
			if wishVotes && r.GetString("kind") == "wish" && r.GetString("status") != "accepted" {
				continue
			}
			wishes = append(wishes, trCommentJSON(r, nil, ""))
		}
	}
	return map[string]any{
		"project": trProjectMeta(p.rec), "current": cur, "progress": pr, "glossary": glossary,
		"wishes": wishes, "wish_votes": wishVotes, "credits": c.credits(p),
		"credits_row": c.creditsRow(p), // the row the publish worker appends (tr_credits.go)
		"images":      trLoadImageFixes(c.store, p.key()),
		"keep":        keep,
	}
}

func (c trCtx) putFiles(r *core.Record, source, base []byte) (map[string]any, error) {
	key := r.GetString("key")
	out := map[string]any{}
	if len(source) > 0 {
		src, err := trParseSource(source)
		if err != nil {
			return nil, err
		}
		name := trHashName("source", source)
		if err := c.store.put(key+"/"+name, source); err != nil {
			return nil, errors.New("store failed")
		}
		r.Set("source_file", name)
		out["source_file"], out["units"] = name, len(src.Units)
	}
	if len(base) > 0 {
		if _, err := trParseBase(base); err != nil {
			return nil, err
		}
		name := trHashName("base", base)
		if err := c.store.put(key+"/"+name, base); err != nil {
			return nil, errors.New("store failed")
		}
		r.Set("base_file", name)
		out["base_file"] = name
	}
	if err := c.app.Save(r); err != nil {
		return nil, errors.New("save failed")
	}
	return out, nil
}

func registerTranslationDesk(app *pocketbase.PocketBase) {
	touch := func(e *core.RecordEvent) error {
		field := "project"
		if e.Record.Collection().Name == "tr_projects" {
			field = "key"
		}
		trTouch(e.Record.GetString(field))
		return e.Next()
	}
	cols := []string{"tr_edits", "tr_comments", "tr_progress", "tr_projects"}
	app.OnRecordAfterCreateSuccess(cols...).BindFunc(touch)
	app.OnRecordAfterUpdateSuccess(cols...).BindFunc(touch)
	app.OnRecordAfterDeleteSuccess(cols...).BindFunc(touch)

	app.OnServe().BindFunc(func(se *core.ServeEvent) error {
		store := newTrStore()
		if store == nil {
			log.Println("tr_desk: no R2 and no TR_DESK_DIR — routes disabled")
			return se.Next()
		}
		c := trCtx{app: app, store: store}
		g := se.Router.Group("/api/tr")

		// Every handler: schema present; writes need a signed-in user who is not blocked.
		type handler func(e *core.RequestEvent, role string) error
		wrap := func(needMember bool, h handler) func(e *core.RequestEvent) error {
			return func(e *core.RequestEvent) error {
				e.Response.Header().Set("Cache-Control", "no-store")
				if !c.ready() {
					return trErr(e, http.StatusServiceUnavailable, "translation desk is not set up (run the schema script)")
				}
				if e.Auth == nil && e.Request.Method != http.MethodGet {
					return trErr(e, http.StatusUnauthorized, "sign in to take part")
				}
				role := c.role(e)
				if needMember && role == trRoleBlocked && e.Request.Method != http.MethodGet {
					return trErr(e, http.StatusForbidden, "the coordinator closed your access to the desk")
				}
				return h(e, role)
			}
		}
		withProject := func(e *core.RequestEvent, role string, write bool) (*trProject, error) {
			p, err := c.project(e.Request.PathValue("key"))
			if err != nil {
				if err.Error() == "not found" {
					return nil, trErr(e, http.StatusNotFound, "no such project")
				}
				log.Printf("tr_desk: %v", err)
				return nil, trErr(e, http.StatusInternalServerError, "project files unavailable")
			}
			if !trCanSee(role, p) {
				return nil, trErr(e, http.StatusNotFound, "no such project")
			}
			if write && !trCanWrite(role, p) {
				return nil, trErr(e, http.StatusForbidden, "this project is read-only now")
			}
			return p, nil
		}

		g.GET("/me", wrap(false, func(e *core.RequestEvent, role string) error {
			out := map[string]any{
				"role": role, "votes_to_accept": trVotesToAccept, "signoffs_to_ready": trSignoffsToReady,
			}
			if role == trRoleCoordinator {
				out["alerts"] = workerProblems() // home machines: Claude logged out, worker silent
			}
			return e.JSON(http.StatusOK, out)
		}))

		g.GET("/members", wrap(true, func(e *core.RequestEvent, role string) error {
			if !trCanModerate(role) {
				return trErr(e, http.StatusForbidden, "trusted members only")
			}
			rows, err := app.FindRecordsByFilter("tr_members", "", "created", 0, 0)
			if err != nil {
				return trErr(e, http.StatusInternalServerError, "list failed")
			}
			blocked := trLoadBlocked(store)
			ids := map[string]bool{}
			for _, r := range rows {
				ids[r.GetString("user")] = true
			}
			for uid := range blocked {
				ids[uid] = true
			}
			names := trNames(app, ids)
			out := make([]map[string]any, 0, len(rows)+len(blocked))
			for _, r := range rows {
				if _, skip := blocked[r.GetString("user")]; skip {
					continue
				}
				out = append(out, map[string]any{
					"id": r.GetString("user"), "user": names[r.GetString("user")], "role": r.GetString("role"),
					"joined": r.GetString("created"),
				})
			}
			for uid, b := range blocked {
				out = append(out, map[string]any{"id": uid, "user": names[uid], "role": trRoleBlocked, "joined": b.At})
			}
			return e.JSON(http.StatusOK, map[string]any{"items": out})
		}))

		// Coordinator: set someone's role. user = id or username; "blocked" shuts them out (they stay out
		// until given a role again), "" drops the row (back to member on their next visit).
		g.POST("/members", wrap(false, func(e *core.RequestEvent, role string) error {
			if !trIsMod(role) {
				return trErr(e, http.StatusForbidden, "coordinators and translation moderators only")
			}
			var req struct {
				User string `json:"user"`
				Role string `json:"role"`
			}
			if err := trDecode(e, 4096, &req); err != nil {
				return trErr(e, http.StatusBadRequest, "bad json")
			}
			if req.Role != "" && req.Role != trRoleMember && req.Role != trRoleTrusted && req.Role != trRoleCoordinator && req.Role != trRoleBlocked {
				return trErr(e, http.StatusBadRequest, "bad role")
			}
			u, err := app.FindFirstRecordByFilter("users", "id = {:v} || username = {:v}", dbx.Params{"v": req.User})
			if err != nil {
				return trErr(e, http.StatusNotFound, "no such user")
			}
			if u.Id == trAuthorID(e) && req.Role != trRoleCoordinator {
				return trErr(e, http.StatusBadRequest, "you can't change your own role")
			}
			prevRole := trRoleMember
			if _, out := trLoadBlocked(store)[u.Id]; out {
				prevRole = trRoleBlocked
			} else if m0, err := app.FindFirstRecordByFilter("tr_members", "user = {:u}", dbx.Params{"u": u.Id}); err == nil {
				prevRole = m0.GetString("role")
			}
			if role == trRoleModerator {
				if req.Role == trRoleCoordinator {
					return trErr(e, http.StatusForbidden, "only the coordinator makes coordinators")
				}
				if prevRole == trRoleCoordinator || trIsTranslationModerator(u) {
					return trErr(e, http.StatusForbidden, "you can't change the role of a coordinator or another moderator")
				}
			}
			defer func() {
				trLog(app, e, trActRole, u.Id, map[string]any{"role": prevRole, "user": u.GetString("username")},
					map[string]any{"role": req.Role}, true, "")
				if req.Role == trRoleBlocked && role == trRoleModerator {
					trNotifyCoordinator(app, "Translation desk: "+u.GetString("username")+" was blocked",
						"by "+e.Auth.GetString("username")+" – see the moderator journal", "/translate/mod")
				}
			}()
			if err := trSetBlocked(store, u.Id, req.Role == trRoleBlocked, trAuthorID(e)); err != nil {
				log.Printf("tr_desk: blocked list: %v", err)
				return trErr(e, http.StatusInternalServerError, "save failed")
			}
			m, err := app.FindFirstRecordByFilter("tr_members", "user = {:u}", dbx.Params{"u": u.Id})
			if req.Role == "" || req.Role == trRoleBlocked {
				if err == nil {
					_ = app.Delete(m)
				}
				return e.JSON(http.StatusOK, map[string]any{"ok": true, "user": u.GetString("username"), "role": req.Role})
			}
			if err != nil {
				col, _ := app.FindCollectionByNameOrId("tr_members")
				m = core.NewRecord(col)
				m.Set("user", u.Id)
			}
			m.Set("role", req.Role)
			if err := app.Save(m); err != nil {
				return trErr(e, http.StatusInternalServerError, "save failed")
			}
			return e.JSON(http.StatusOK, map[string]any{"ok": true, "user": u.GetString("username"), "role": req.Role})
		}))

		g.GET("/projects", wrap(true, func(e *core.RequestEvent, role string) error {
			filter := "status != 'archived' && status != 'draft'"
			if e.Request.URL.Query().Get("all") == "1" {
				filter = "status != ''"
			}
			if trCanModerate(role) && e.Request.URL.Query().Get("all") != "1" {
				filter = "status != 'archived'"
			}
			rows, err := app.FindRecordsByFilter("tr_projects", filter, "-created", 200, 0)
			if err != nil {
				return trErr(e, http.StatusInternalServerError, "list failed")
			}
			out := make([]map[string]any, 0, len(rows))
			for _, r := range rows {
				p, err := c.projectOf(r)
				if err != nil || !trCanSee(role, p) {
					continue
				}
				meta := trProjectMeta(r)
				trAddTags(app, meta, r)
				pr, _, _ := c.progress(p)
				meta["progress"] = pr
				if rel := c.releaseInfo(p); rel != nil {
					meta["release"] = rel
				}
				out = append(out, meta)
			}
			return e.JSON(http.StatusOK, map[string]any{"items": out})
		}))

		// Project state for the desk: meta, current texts that differ from base, per-unit counters,
		// progress, glossary, my seen units / sign-off. Source and base come separately (/file/...).
		g.GET("/projects/{key}", wrap(true, func(e *core.RequestEvent, role string) error {
			p, err := withProject(e, role, false)
			if p == nil {
				return err
			}
			pr, stats, overrides := c.progress(p)
			glossary := []map[string]any{}
			if rows, err := app.FindRecordsByFilter("tr_glossary", "project = {:p}", "kind,src", 0, 0, dbx.Params{"p": p.key()}); err == nil {
				ids := map[string]bool{}
				for _, r := range rows {
					ids[r.GetString("author")] = true
				}
				names := trNames(app, ids)
				for _, r := range rows {
					glossary = append(glossary, map[string]any{
						"id": r.Id, "kind": r.GetString("kind"), "src": r.GetString("src"), "dst": r.GetString("dst"),
						"wrong": r.GetString("wrong"), "note": r.GetString("note"),
						"author_id": r.GetString("author"), "author": names[r.GetString("author")],
					})
				}
			}
			mySeen := []string{}
			mySigned := ""
			if uid := trAuthorID(e); uid != "" {
				if r, err := app.FindFirstRecordByFilter("tr_progress", "project = {:p} && user = {:u}",
					dbx.Params{"p": p.key(), "u": uid}); err == nil {
					_ = json.Unmarshal([]byte(r.GetString("seen")), &mySeen)
					mySigned = r.GetString("signed_at")
				}
			}
			projMeta := trProjectMeta(p.rec)
			trAddTags(app, projMeta, p.rec)
			return e.JSON(http.StatusOK, map[string]any{
				"project": projMeta, "role": role, "can_write": trCanWrite(role, p),
				"progress": pr, "units": stats, "overrides": overrides, "glossary": glossary,
				"my_seen": mySeen, "my_signed": mySigned, "now": trNow(),
				"image_fixes":     trLoadImageFixes(store, p.key()),
				"keep":            trLoadKeep(store, p.key()),
				"votes_to_accept": trVotesToAccept,
				"wish_votes":      c.wishVotes(),
				"release":         c.releaseInfo(p),
				// open picture reports that stop the first release (minor / text in a picture)
				"pictures_open": c.openPictureReports(p.key(), true),
			})
		}))

		// Source/base files by their content-hashed names (the client caches them for good).
		g.GET("/projects/{key}/file/{name}", wrap(true, func(e *core.RequestEvent, role string) error {
			p, err := withProject(e, role, false)
			if p == nil {
				return err
			}
			name := e.Request.PathValue("name")
			if name != p.rec.GetString("source_file") && name != p.rec.GetString("base_file") {
				return trErr(e, http.StatusNotFound, "no such file")
			}
			data, err := store.get(p.key() + "/" + name)
			if err != nil {
				return trErr(e, http.StatusNotFound, "no such file")
			}
			e.Response.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
			return e.Blob(http.StatusOK, "application/json", data)
		}))

		// Polling: edits and comments changed since `since` + current texts of the touched units.
		g.GET("/projects/{key}/feed", wrap(true, func(e *core.RequestEvent, role string) error {
			p, err := withProject(e, role, false)
			if p == nil {
				return err
			}
			since := e.Request.URL.Query().Get("since")
			if !trSinceRe.MatchString(since) {
				return trErr(e, http.StatusBadRequest, "bad since")
			}
			now := trNow()
			params := dbx.Params{"p": p.key(), "s": since}
			edits, _ := app.FindRecordsByFilter("tr_edits", "project = {:p} && updated >= {:s}", "updated", 500, 0, params)
			comments, _ := app.FindRecordsByFilter("tr_comments", "project = {:p} && updated >= {:s}", "updated", 500, 0, params)
			// a full page: the next poll goes on from its last row, not from now (rows in between)
			if len(edits) == 500 {
				now = min(now, edits[len(edits)-1].GetString("updated"))
			}
			if len(comments) == 500 {
				now = min(now, comments[len(comments)-1].GetString("updated"))
			}
			names := trCollectNames(app, edits, comments)
			me := trAuthorID(e)
			touched := map[string]bool{}
			outE := make([]map[string]any, 0, len(edits))
			for _, r := range edits {
				outE = append(outE, trEditJSON(r, names, me))
				touched[r.GetString("unit")] = true
			}
			outC := make([]map[string]any, 0, len(comments))
			for _, r := range comments {
				outC = append(outC, trCommentJSON(r, names, me))
			}
			cur := map[string]any{}
			if len(touched) > 0 {
				list := make([]string, 0, len(touched))
				for u := range touched {
					list = append(list, u)
				}
				acc := c.acceptedByUnit(p.key(), list)
				for _, u := range list {
					if r, ok := acc[u]; ok {
						cur[u] = r.GetString("text")
					} else {
						cur[u] = nil // back to base
					}
				}
			}
			// sign-offs live in tr_progress (not in the feed): the count lets desks notice a new one
			signed, _ := app.CountRecords("tr_progress", dbx.NewExp("project = {:p} AND signed_at != ''", dbx.Params{"p": p.key()}))
			return e.JSON(http.StatusOK, map[string]any{
				"now": now, "edits": outE, "comments": outC, "overrides": cur, "signed": signed,
				"more": len(edits) == 500 || len(comments) == 500,
			})
		}))

		// Wall: edits + comments, newest first. ?u=<unit> = everything about one unit (history view).
		// ?kind=wish|image_text|layout|unmatched|minor_image|comment|edits narrows it, open = suggestions
		// still waiting for votes, problems = every report kind; ?before=<created> pages.
		g.GET("/projects/{key}/wall", wrap(true, func(e *core.RequestEvent, role string) error {
			p, err := withProject(e, role, false)
			if p == nil {
				return err
			}
			q := e.Request.URL.Query()
			limit := 60
			params := dbx.Params{"p": p.key()}
			ef := "project = {:p}"
			cf := "project = {:p}"
			if u := q.Get("u"); u != "" {
				ef += " && unit = {:u}"
				cf += " && unit = {:u}"
				params["u"] = u
				limit = 300
			}
			if b := q.Get("before"); b != "" {
				if !trSinceRe.MatchString(b) {
					return trErr(e, http.StatusBadRequest, "bad before")
				}
				ef += " && created < {:b}"
				cf += " && created < {:b}"
				params["b"] = b
			}
			kind := q.Get("kind")
			var edits, comments []*core.Record
			if kind == "" || kind == "edits" || kind == "open" {
				if kind == "open" {
					ef += " && status = 'open'"
				}
				edits, _ = app.FindRecordsByFilter("tr_edits", ef, "-created", limit, 0, params)
			}
			if kind != "edits" && kind != "open" {
				switch kind {
				case "":
				case "problems":
					cf += " && kind != 'comment' && kind != 'wish'"
				default:
					cf += " && kind = {:k}"
					params["k"] = kind
				}
				comments, _ = app.FindRecordsByFilter("tr_comments", cf, "-created", limit, 0, params)
			}
			names := trCollectNames(app, edits, comments)
			me := trAuthorID(e)
			type item struct {
				created string
				v       map[string]any
			}
			items := make([]item, 0, len(edits)+len(comments))
			for _, r := range edits {
				v := trEditJSON(r, names, me)
				v["type"] = "edit"
				items = append(items, item{r.GetString("created"), v})
			}
			for _, r := range comments {
				v := trCommentJSON(r, names, me)
				v["type"] = "comment"
				items = append(items, item{r.GetString("created"), v})
			}
			sort.SliceStable(items, func(i, j int) bool { return items[i].created > items[j].created })
			if len(items) > limit {
				items = items[:limit]
			}
			out := make([]map[string]any, len(items))
			for i, it := range items {
				out[i] = it.v
			}
			return e.JSON(http.StatusOK, map[string]any{"items": out, "more": len(items) == limit})
		}))

		// Suggest one or many texts. Trusted/coordinators may pass apply=true to apply at once.
		// source pack/llm (+ pack id) are for coordinators (LLM batches from wishes).
		g.POST("/projects/{key}/suggest", wrap(true, func(e *core.RequestEvent, role string) error {
			p, err := withProject(e, role, true)
			if p == nil {
				return err
			}
			var req struct {
				Items []struct {
					U      string `json:"u"`
					Text   string `json:"text"`
					Reason string `json:"reason"`
				} `json:"items"`
				Source string `json:"source"`
				Pack   string `json:"pack"`
				Apply  bool   `json:"apply"`
			}
			if err := trDecode(e, 8<<20, &req); err != nil {
				return trErr(e, http.StatusBadRequest, "bad json")
			}
			if len(req.Items) == 0 || len(req.Items) > trMaxItems {
				return trErr(e, http.StatusBadRequest, fmt.Sprintf("1..%d items", trMaxItems))
			}
			switch req.Source {
			case "":
				req.Source = "human"
			case "human", "quick":
			case "pack", "llm":
				if role != trRoleCoordinator {
					return trErr(e, http.StatusForbidden, "coordinators only")
				}
			default:
				return trErr(e, http.StatusBadRequest, "bad source")
			}
			if req.Pack != "" && !trPackRe.MatchString(req.Pack) {
				return trErr(e, http.StatusBadRequest, "bad pack id")
			}
			if req.Apply && !trCanModerate(role) {
				return trErr(e, http.StatusForbidden, "only trusted members apply at once")
			}
			me := trAuthorID(e)
			col, _ := app.FindCollectionByNameOrId("tr_edits")
			mu := trLock(p.key())
			mu.Lock()
			defer mu.Unlock()
			created := []*core.Record{}
			skipped := []map[string]string{}
			applied := []string{}
			// One read of the accepted texts and one transaction for all rows (a commit per row was slow).
			ids := make([]string, 0, len(req.Items))
			for _, it := range req.Items {
				ids = append(ids, it.U)
			}
			acc := c.acceptedByUnit(p.key(), ids)
			cur := func(u string) string {
				if r, ok := acc[u]; ok {
					return r.GetString("text")
				}
				return p.baseText(u)
			}
			txErr := app.RunInTransaction(func(tx core.App) error {
				tc := trCtx{app: tx, store: c.store}
				for _, it := range req.Items {
					if _, ok := p.src.Index[it.U]; !ok {
						skipped = append(skipped, map[string]string{"u": it.U, "why": "unknown line"})
						continue
					}
					if len(it.Text) > trTextMax || !utf8.ValidString(it.Text) || len(it.Reason) > trReasonMax {
						skipped = append(skipped, map[string]string{"u": it.U, "why": "too long"})
						continue
					}
					un := p.src.Units[p.src.Index[it.U]]
					if trUnsafeText(un.Src, it.Text) {
						skipped = append(skipped, map[string]string{"u": it.U, "why": "scripts and event attributes are not allowed"})
						continue
					}
					// The original itself is a suggestion too ("no translation needed"), even when the
					// machine pass left the line untouched – unless an accepted edit already keeps it.
					_, edited := acc[it.U]
					if it.Text == cur(it.U) && (it.Text != un.Src || edited) {
						skipped = append(skipped, map[string]string{"u": it.U, "why": "same as current"})
						continue
					}
					// One open suggestion per author per unit: a new one replaces the old.
					if me != "" && req.Source != "pack" && req.Source != "llm" {
						if old, err := tx.FindRecordsByFilter("tr_edits", "project = {:p} && unit = {:u} && author = {:a} && status = 'open'",
							"", 0, 0, dbx.Params{"p": p.key(), "u": it.U, "a": me}); err == nil {
							for _, o := range old {
								o.Set("status", "superseded")
								_ = tx.Save(o)
							}
						}
					}
					r := core.NewRecord(col)
					r.Set("project", p.key())
					r.Set("unit", it.U)
					r.Set("text", it.Text)
					r.Set("reason", strings.TrimSpace(it.Reason))
					r.Set("author", me)
					r.Set("status", "open")
					r.Set("source", req.Source)
					r.Set("pack", req.Pack)
					r.Set("votes", map[string]int{})
					r.Set("score", 0)
					if err := tx.Save(r); err != nil {
						skipped = append(skipped, map[string]string{"u": it.U, "why": "save failed"})
						continue
					}
					if req.Apply {
						if err := tc.applyEditPrev(p, r, me, cur(it.U)); err == nil {
							applied = append(applied, it.U)
							acc[it.U] = r
						}
					}
					created = append(created, r)
				}
				return nil
			})
			if txErr != nil {
				log.Printf("tr_desk: suggest: %v", txErr)
				return trErr(e, http.StatusInternalServerError, "save failed")
			}
			c.syncStatic(p, applied, me)
			names := trCollectNames(app, created, nil)
			out := make([]map[string]any, len(created))
			for i, r := range created {
				out[i] = trEditJSON(r, names, me)
			}
			return e.JSON(http.StatusOK, map[string]any{"items": out, "skipped": skipped})
		}))

		// Vote +1 / -1 / 0 (withdraw). Reaching the threshold applies the suggestion.
		g.POST("/edits/{id}/vote", wrap(true, func(e *core.RequestEvent, role string) error {
			var req struct {
				V int `json:"v"`
			}
			if err := trDecode(e, 1024, &req); err != nil || req.V < -1 || req.V > 1 {
				return trErr(e, http.StatusBadRequest, "v must be -1, 0 or 1")
			}
			me := trAuthorID(e)
			if me == "" {
				return trErr(e, http.StatusForbidden, "sign in with a user account")
			}
			r, err := app.FindRecordById("tr_edits", e.Request.PathValue("id"))
			if err != nil {
				return trErr(e, http.StatusNotFound, "no such suggestion")
			}
			e.Request.SetPathValue("key", r.GetString("project"))
			p, err := withProject(e, role, true)
			if p == nil {
				return err
			}
			mu := trLock(p.key())
			mu.Lock()
			defer mu.Unlock()
			r, err = app.FindRecordById("tr_edits", r.Id) // re-read under the lock
			if err != nil {
				return trErr(e, http.StatusNotFound, "no such suggestion")
			}
			if r.GetString("status") != "open" {
				return trErr(e, http.StatusConflict, "voting is closed for this suggestion")
			}
			if r.GetString("author") == me {
				return trErr(e, http.StatusBadRequest, "you can't vote for your own suggestion")
			}
			votes := trVotes(r)
			if req.V == 0 {
				delete(votes, me)
			} else {
				votes[me] = req.V
			}
			score := 0
			for uid, v := range votes {
				if uid != r.GetString("author") {
					score += v
				}
			}
			r.Set("votes", votes)
			r.Set("score", score)
			if err := app.Save(r); err != nil {
				return trErr(e, http.StatusInternalServerError, "save failed")
			}
			if score >= trVotesToAccept {
				if err := c.applyEdit(p, r, ""); err == nil {
					c.syncStatic(p, []string{r.GetString("unit")}, "")
				}
			} else if score <= -trVotesToAccept {
				// voted down as firmly as an accept: closed without the coordinator
				r.Set("status", "rejected")
				r.Set("decided_at", types.NowDateTime())
				if err := app.Save(r); err != nil {
					return trErr(e, http.StatusInternalServerError, "save failed")
				}
			}
			names := trCollectNames(app, []*core.Record{r}, nil)
			return e.JSON(http.StatusOK, trEditJSON(r, names, me))
		}))

		// apply (trusted+), reject (trusted+ or the author: withdraw), revert (trusted+).
		g.POST("/edits/{id}/{action}", wrap(true, func(e *core.RequestEvent, role string) error {
			action := e.Request.PathValue("action")
			if action != "apply" && action != "reject" && action != "revert" {
				return trErr(e, http.StatusNotFound, "unknown action")
			}
			r, err := app.FindRecordById("tr_edits", e.Request.PathValue("id"))
			if err != nil {
				return trErr(e, http.StatusNotFound, "no such suggestion")
			}
			e.Request.SetPathValue("key", r.GetString("project"))
			p, err := withProject(e, role, true)
			if p == nil {
				return err
			}
			me := trAuthorID(e)
			own := me != "" && r.GetString("author") == me
			if !trCanModerate(role) && !(action == "reject" && own) {
				return trErr(e, http.StatusForbidden, "trusted members only")
			}
			mu := trLock(p.key())
			mu.Lock()
			defer mu.Unlock()
			if r, err = app.FindRecordById("tr_edits", r.Id); err != nil { // re-read under the lock
				return trErr(e, http.StatusNotFound, "no such suggestion")
			}
			st := r.GetString("status")
			switch action {
			case "apply":
				if st != "open" && st != "rejected" && st != "reverted" && st != "superseded" {
					return trErr(e, http.StatusConflict, "already applied")
				}
				if err := c.applyEdit(p, r, me); err != nil {
					return trErr(e, http.StatusInternalServerError, "save failed")
				}
			case "reject":
				if st != "open" {
					return trErr(e, http.StatusConflict, "only open suggestions can be rejected")
				}
				r.Set("status", "rejected")
				r.Set("decided_by", me)
				r.Set("decided_at", types.NowDateTime())
				if err := app.Save(r); err != nil {
					return trErr(e, http.StatusInternalServerError, "save failed")
				}
			case "revert":
				if st != "accepted" {
					return trErr(e, http.StatusConflict, "only applied edits can be reverted")
				}
				r.Set("status", "reverted")
				r.Set("decided_by", me)
				r.Set("decided_at", types.NowDateTime())
				if err := app.Save(r); err != nil {
					return trErr(e, http.StatusInternalServerError, "save failed")
				}
			}
			if action != "reject" {
				c.syncStatic(p, []string{r.GetString("unit")}, me)
			}
			trLog(app, e, trActEdit+action, r.Id, map[string]any{"status": st, "project": p.key(), "unit": r.GetString("unit")},
				map[string]any{"status": r.GetString("status")}, true, "")
			names := trCollectNames(app, []*core.Record{r}, nil)
			return e.JSON(http.StatusOK, map[string]any{
				"edit": trEditJSON(r, names, me), "current": c.current(p, r.GetString("unit")),
			})
		}))

		// Pack actions (LLM batches, bulk replaces): apply all open / reject all open / revert all
		// applied. Trusted+.
		g.POST("/projects/{key}/packs/{pack}/{action}", wrap(true, func(e *core.RequestEvent, role string) error {
			p, err := withProject(e, role, true)
			if p == nil {
				return err
			}
			if !trCanModerate(role) {
				return trErr(e, http.StatusForbidden, "trusted members only")
			}
			pack, action := e.Request.PathValue("pack"), e.Request.PathValue("action")
			from := map[string]string{"apply": "open", "reject": "open", "revert": "accepted"}[action]
			if from == "" || !trPackRe.MatchString(pack) {
				return trErr(e, http.StatusNotFound, "unknown action")
			}
			me := trAuthorID(e)
			mu := trLock(p.key())
			mu.Lock()
			defer mu.Unlock()
			rows, err := app.FindRecordsByFilter("tr_edits", "project = {:p} && pack = {:k} && status = {:s}", "created", 0, 0,
				dbx.Params{"p": p.key(), "k": pack, "s": from})
			if err != nil {
				return trErr(e, http.StatusInternalServerError, "query failed")
			}
			units := []string{}
			acc := map[string]*core.Record{}
			if action == "apply" {
				acc = c.acceptedByUnit(p.key(), nil)
			}
			_ = app.RunInTransaction(func(tx core.App) error {
				tc := trCtx{app: tx, store: c.store}
				for _, r := range rows {
					u := r.GetString("unit")
					switch action {
					case "apply":
						prev := p.baseText(u)
						if a, ok := acc[u]; ok {
							prev = a.GetString("text")
						}
						if err := tc.applyEditPrev(p, r, me, prev); err != nil {
							continue
						}
						acc[u] = r
					default:
						r.Set("status", map[string]string{"reject": "rejected", "revert": "reverted"}[action])
						r.Set("decided_by", me)
						r.Set("decided_at", types.NowDateTime())
						if err := tx.Save(r); err != nil {
							continue
						}
					}
					units = append(units, u)
				}
				return nil
			})
			if action != "reject" {
				c.syncStatic(p, units, me)
			}
			trLog(app, e, trActPack+action, p.key()+"/"+pack, map[string]any{"status": from},
				map[string]any{"count": len(units)}, true, "revert: the opposite pack action")
			return e.JSON(http.StatusOK, map[string]any{"done": len(units)})
		}))

		// Find/replace over current texts (glossary fixes like "Orcs → Okrs"). dry=true previews;
		// otherwise every match becomes an applied edit in one pack, revertable as a whole. Trusted+.
		g.POST("/projects/{key}/replace", wrap(true, func(e *core.RequestEvent, role string) error {
			p, err := withProject(e, role, true)
			if p == nil {
				return err
			}
			if !trCanModerate(role) {
				return trErr(e, http.StatusForbidden, "trusted members only")
			}
			var req struct {
				From       string   `json:"from"`
				To         string   `json:"to"`
				IgnoreCase bool     `json:"ignore_case"`
				WholeWord  bool     `json:"whole_word"`
				Dry        bool     `json:"dry"`
				Units      []string `json:"units"` // apply only to these (from the preview)
				Reason     string   `json:"reason"`
			}
			if err := trDecode(e, 1<<20, &req); err != nil || strings.TrimSpace(req.From) == "" || len(req.From) > 500 || len(req.To) > 500 {
				return trErr(e, http.StatusBadRequest, "from is required")
			}
			re, err := trReplaceRe(req.From, req.IgnoreCase, req.WholeWord)
			if err != nil {
				return trErr(e, http.StatusBadRequest, "bad pattern")
			}
			only := map[string]bool{}
			for _, u := range req.Units {
				only[u] = true
			}
			mu := trLock(p.key())
			mu.Lock()
			defer mu.Unlock()
			acc := c.acceptedByUnit(p.key(), nil)
			type match struct {
				U      string `json:"u"`
				Before string `json:"before"`
				After  string `json:"after"`
				N      int    `json:"n"`
			}
			matches := []match{}
			for _, un := range p.src.Units {
				if len(only) > 0 && !only[un.U] {
					continue
				}
				cur := p.baseText(un.U)
				if a, ok := acc[un.U]; ok {
					cur = a.GetString("text")
				}
				n := trCountOutsideTags(re, cur)
				if n == 0 {
					continue
				}
				after := trReplaceOutsideTags(re, cur, req.To)
				if after != cur && !trUnsafeText(un.Src, after) {
					matches = append(matches, match{un.U, cur, after, n})
				}
			}
			if req.Dry {
				if len(matches) > 2000 {
					matches = matches[:2000]
				}
				return e.JSON(http.StatusOK, map[string]any{"matches": matches})
			}
			if len(matches) > 5000 {
				return trErr(e, http.StatusBadRequest, "too many matches, narrow the pattern")
			}
			me := trAuthorID(e)
			pack := trRandID("bulk")
			col, _ := app.FindCollectionByNameOrId("tr_edits")
			reason := strings.TrimSpace(req.Reason)
			if reason == "" {
				reason = fmt.Sprintf("replace %q → %q", req.From, req.To)
			}
			units := []string{}
			_ = app.RunInTransaction(func(tx core.App) error {
				tc := trCtx{app: tx, store: c.store}
				for _, m := range matches {
					r := core.NewRecord(col)
					r.Set("project", p.key())
					r.Set("unit", m.U)
					r.Set("text", m.After)
					r.Set("reason", reason)
					r.Set("author", me)
					r.Set("status", "open")
					r.Set("source", "bulk")
					r.Set("pack", pack)
					r.Set("votes", map[string]int{})
					if err := tx.Save(r); err != nil {
						continue
					}
					if err := tc.applyEditPrev(p, r, me, m.Before); err == nil {
						units = append(units, m.U)
					}
				}
				return nil
			})
			c.syncStatic(p, units, me)
			return e.JSON(http.StatusOK, map[string]any{"pack": pack, "applied": len(units)})
		}))

		g.POST("/projects/{key}/comments", wrap(true, func(e *core.RequestEvent, role string) error {
			p, err := withProject(e, role, true)
			if p == nil {
				return err
			}
			var req struct {
				U       string `json:"u"`
				Edit    string `json:"edit"`
				ReplyTo string `json:"reply_to"`
				Kind    string `json:"kind"`
				Text    string `json:"text"`
			}
			if err := trDecode(e, 64<<10, &req); err != nil {
				return trErr(e, http.StatusBadRequest, "bad json")
			}
			req.Text = strings.TrimSpace(req.Text)
			if req.Text == "" || len(req.Text) > trCommentMax {
				return trErr(e, http.StatusBadRequest, "text is required (up to 4000 characters)")
			}
			switch req.Kind {
			case "":
				req.Kind = "comment"
			case "comment", "wish", "image_text", "layout", "unmatched", "minor_image":
			default:
				return trErr(e, http.StatusBadRequest, "bad kind")
			}
			// the credits row is not a line of the game (nobody edits it) but takes comments: a wrong
			// author, a missing name – they reach the coordinator as a report (tr_coord.go digest)
			if req.U != "" && req.U != trCreditsRowID {
				if _, ok := p.src.Index[req.U]; !ok {
					return trErr(e, http.StatusBadRequest, "unknown line")
				}
			}
			if req.Edit != "" {
				ed, err := app.FindRecordById("tr_edits", req.Edit)
				if err != nil || ed.GetString("project") != p.key() {
					return trErr(e, http.StatusBadRequest, "unknown suggestion")
				}
				req.U = ed.GetString("unit")
			}
			// a reply: a plain comment pointing at the thread's first comment (on its line, if any);
			// a reply to a reply on a suggestion goes under the suggestion
			if req.ReplyTo != "" {
				w, err := app.FindRecordById("tr_comments", req.ReplyTo)
				if !c.wishVotes() || err != nil || w.GetString("project") != p.key() {
					return trErr(e, http.StatusBadRequest, "unknown comment")
				}
				if root := w.GetString("reply_to"); root != "" {
					req.ReplyTo = root
				}
				req.U, req.Edit, req.Kind = w.GetString("unit"), w.GetString("edit"), "comment"
				if req.Edit != "" {
					req.ReplyTo = ""
				}
			}
			col, _ := app.FindCollectionByNameOrId("tr_comments")
			r := core.NewRecord(col)
			r.Set("project", p.key())
			r.Set("unit", req.U)
			r.Set("edit", req.Edit)
			r.Set("kind", req.Kind)
			r.Set("text", req.Text)
			r.Set("author", trAuthorID(e))
			if req.ReplyTo != "" {
				r.Set("reply_to", req.ReplyTo)
			}
			if err := app.Save(r); err != nil {
				return trErr(e, http.StatusInternalServerError, "save failed")
			}
			names := trCollectNames(app, nil, []*core.Record{r})
			return e.JSON(http.StatusOK, trCommentJSON(r, names, trAuthorID(e)))
		}))

		// Replacement picture for a minor_image report: stored next to the project files in R2,
		// served only to members (the game may be NSFW). Name = content hash, so re-uploads dedupe.
		g.POST("/projects/{key}/images", wrap(true, func(e *core.RequestEvent, role string) error {
			p, err := withProject(e, role, true)
			if p == nil {
				return err
			}
			e.Request.Body = http.MaxBytesReader(e.Response, e.Request.Body, trMaxImageBytes+64<<10)
			if err := e.Request.ParseMultipartForm(trMaxImageBytes); err != nil {
				return trErr(e, http.StatusBadRequest, "picture is too big (up to 8 MB)")
			}
			f, _, err := e.Request.FormFile("file")
			if err != nil {
				return trErr(e, http.StatusBadRequest, "no file")
			}
			defer f.Close()
			data, err := io.ReadAll(io.LimitReader(f, trMaxImageBytes+1))
			if err != nil || len(data) == 0 || len(data) > trMaxImageBytes {
				return trErr(e, http.StatusBadRequest, "picture is too big (up to 8 MB)")
			}
			name, err := trStoreImage(store, p.key(), data)
			if err != nil {
				log.Printf("tr_desk: image put: %v", err)
				return trErr(e, http.StatusBadRequest, err.Error())
			}
			return e.JSON(http.StatusOK, map[string]string{"name": name})
		}))

		// Picture decisions (trusted+): {target, src: "tr-img:<name>" | link, remove, cut, note, comment}
		// sets one; {target, undo: true} drops it. Accepting from a report resolves the report.
		g.POST("/projects/{key}/image-fixes", wrap(true, func(e *core.RequestEvent, role string) error {
			p, err := withProject(e, role, true)
			if p == nil {
				return err
			}
			if !trCanModerate(role) {
				return trErr(e, http.StatusForbidden, "trusted proofreaders only")
			}
			var req struct {
				Target  string `json:"target"`
				Src     string `json:"src"`
				Remove  bool   `json:"remove"`
				Cut     bool   `json:"cut"`
				Undo    bool   `json:"undo"`
				Note    string `json:"note"`
				Comment string `json:"comment"`
			}
			if err := trDecode(e, 16<<10, &req); err != nil {
				return trErr(e, http.StatusBadRequest, "bad json")
			}
			if !trImgTargetRe.MatchString(req.Target) || !trTargetKnown(p, req.Target) {
				return trErr(e, http.StatusBadRequest, "unknown picture place")
			}
			fix := trImageFix{Remove: req.Remove, Cut: req.Cut, Note: strings.TrimSpace(req.Note), By: trAuthorID(e), At: trNow()}
			if len(fix.Note) > trReasonMax {
				fix.Note = fix.Note[:trReasonMax]
			}
			if !req.Undo && !req.Remove && !req.Cut {
				src := strings.TrimSpace(req.Src)
				switch {
				case strings.HasPrefix(src, trImgRef):
					name := strings.TrimPrefix(src, trImgRef)
					if !trImageNameRe.MatchString(name) {
						return trErr(e, http.StatusBadRequest, "bad picture")
					}
					if _, err := store.get(p.key() + "/img/" + name); err != nil {
						return trErr(e, http.StatusBadRequest, "no such picture")
					}
					fix.Img = src
				case src != "":
					name, err := trFetchImage(store, p.key(), src)
					if err != nil {
						return trErr(e, http.StatusBadRequest, err.Error())
					}
					fix.Img = trImgRef + name
				default:
					return trErr(e, http.StatusBadRequest, "no replacement picture")
				}
			}
			var rep *core.Record
			if req.Comment != "" {
				rep, err = app.FindRecordById("tr_comments", req.Comment)
				if err != nil || rep.GetString("project") != p.key() {
					return trErr(e, http.StatusBadRequest, "unknown report")
				}
				fix.Comment = rep.Id
			}
			mu := trLock(p.key())
			mu.Lock()
			fixes := maps.Clone(trLoadImageFixes(store, p.key()))
			if req.Undo {
				delete(fixes, req.Target)
			} else {
				fixes[req.Target] = fix
			}
			err = trSaveImageFixes(store, p.key(), fixes)
			mu.Unlock()
			if err != nil {
				log.Printf("tr_desk: image fixes: %v", err)
				return trErr(e, http.StatusInternalServerError, "save failed")
			}
			// A minor_image report stays open until the coordinator closes it (it reminds her to check).
			if rep != nil && !req.Undo && !rep.GetBool("resolved") && (rep.GetString("kind") != "minor_image" || role == trRoleCoordinator) {
				rep.Set("resolved", true)
				_ = app.Save(rep)
			}
			return e.JSON(http.StatusOK, map[string]any{"image_fixes": fixes})
		}))

		// "Keep as is": this line needs no translation, stop counting it as untranslated (trusted+).
		g.POST("/projects/{key}/keep", wrap(true, func(e *core.RequestEvent, role string) error {
			p, err := withProject(e, role, true)
			if p == nil {
				return err
			}
			if !trCanModerate(role) {
				return trErr(e, http.StatusForbidden, "trusted proofreaders only")
			}
			var req struct {
				U    string `json:"u"`
				Keep bool   `json:"keep"`
			}
			if err := trDecode(e, 4<<10, &req); err != nil {
				return trErr(e, http.StatusBadRequest, "bad json")
			}
			if _, ok := p.src.Index[req.U]; !ok {
				return trErr(e, http.StatusBadRequest, "unknown line")
			}
			mu := trLock(p.key())
			mu.Lock()
			old := trLoadKeep(store, p.key())
			marks := make(map[string]trKeepMark, len(old)+1)
			for k, v := range old {
				marks[k] = v
			}
			if req.Keep {
				marks[req.U] = trKeepMark{By: trAuthorID(e), At: trNow()}
			} else {
				delete(marks, req.U)
			}
			err = trSaveKeep(store, p.key(), marks)
			mu.Unlock()
			if err != nil {
				log.Printf("tr_desk: keep: %v", err)
				return trErr(e, http.StatusInternalServerError, "save failed")
			}
			return e.JSON(http.StatusOK, map[string]any{"keep": marks})
		}))

		g.GET("/projects/{key}/img/{name}", wrap(true, func(e *core.RequestEvent, role string) error {
			p, err := withProject(e, role, false)
			if p == nil {
				return err
			}
			name := e.Request.PathValue("name")
			m := trImageNameRe.FindStringSubmatch(name)
			if m == nil {
				return trErr(e, http.StatusNotFound, "no such picture")
			}
			data, err := store.get(p.key() + "/img/" + name)
			if err != nil {
				return trErr(e, http.StatusNotFound, "no such picture")
			}
			e.Response.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
			return e.Blob(http.StatusOK, trImageType[m[1]], data)
		}))

		// Hub card picture for a game without a catalogue cover: a screenshot taken the catalogue's way
		// (desk.py cover), ahead of the game's own card.
		g.GET("/projects/{key}/cover", wrap(true, func(e *core.RequestEvent, role string) error {
			p, err := withProject(e, role, false)
			if p == nil {
				return err
			}
			data, err := store.get(p.key() + "/cover.webp")
			if err != nil {
				return trErr(e, http.StatusNotFound, "no cover")
			}
			e.Response.Header().Set("Cache-Control", "public, max-age=3600")
			return e.Blob(http.StatusOK, "image/webp", data)
		}))

		// Resolve / reopen a comment (trusted+ or its author); delete (author or coordinator).
		// resolve / reopen / delete; on wishes (with the wish fields) also vote (members, a signal: no
		// threshold) and decide (coordinator: accepted, declined with a note, done with its pack, empty back
		// to waiting). A wish's author may delete it only while it waits.
		g.POST("/comments/{id}/{action}", wrap(true, func(e *core.RequestEvent, role string) error {
			action := e.Request.PathValue("action")
			r, err := app.FindRecordById("tr_comments", e.Request.PathValue("id"))
			if err != nil {
				return trErr(e, http.StatusNotFound, "no such comment")
			}
			me := trAuthorID(e)
			own := me != "" && r.GetString("author") == me
			wish := r.GetString("kind") == "wish" && c.wishVotes()
			if action == "vote" || action == "decide" {
				if !wish {
					return trErr(e, http.StatusBadRequest, "only wishes take votes and decisions")
				}
				e.Request.SetPathValue("key", r.GetString("project"))
				p, err := withProject(e, role, true)
				if p == nil {
					return err
				}
				mu := trLock(p.key())
				mu.Lock()
				defer mu.Unlock()
				if r, err = app.FindRecordById("tr_comments", r.Id); err != nil { // re-read under the lock
					return trErr(e, http.StatusNotFound, "no such comment")
				}
			}
			switch action {
			case "vote":
				var req struct {
					V int `json:"v"`
				}
				if err := trDecode(e, 1024, &req); err != nil || req.V < -1 || req.V > 1 {
					return trErr(e, http.StatusBadRequest, "v must be -1, 0 or 1")
				}
				if me == "" {
					return trErr(e, http.StatusForbidden, "sign in with a user account")
				}
				if own {
					return trErr(e, http.StatusBadRequest, "you can't vote for your own wish")
				}
				if st := r.GetString("status"); st != "" && st != "accepted" {
					return trErr(e, http.StatusConflict, "this wish is already decided")
				}
				votes := trVotes(r)
				if req.V == 0 {
					delete(votes, me)
				} else {
					votes[me] = req.V
				}
				r.Set("votes", votes)
				if err := app.Save(r); err != nil {
					return trErr(e, http.StatusInternalServerError, "save failed")
				}
			case "decide":
				if !trIsMod(role) {
					return trErr(e, http.StatusForbidden, "only the coordinator or a moderator decides on wishes")
				}
				var req struct {
					Status string `json:"status"`
					Note   string `json:"note"`
					Pack   string `json:"pack"`
				}
				if err := trDecode(e, 8<<10, &req); err != nil {
					return trErr(e, http.StatusBadRequest, "bad json")
				}
				req.Note = strings.TrimSpace(req.Note)
				switch req.Status {
				case "", "accepted", "done":
					req.Note = ""
				case "declined":
					if req.Note == "" || len(req.Note) > 2000 {
						return trErr(e, http.StatusBadRequest, "say why (up to 2000 characters)")
					}
				default:
					return trErr(e, http.StatusBadRequest, "bad status")
				}
				if len(req.Pack) > 40 {
					return trErr(e, http.StatusBadRequest, "bad pack")
				}
				r.Set("status", req.Status)
				r.Set("note", req.Note)
				if req.Status == "done" && req.Pack != "" {
					r.Set("pack", req.Pack)
				}
				r.Set("resolved", req.Status == "declined" || req.Status == "done")
				if err := app.Save(r); err != nil {
					return trErr(e, http.StatusInternalServerError, "save failed")
				}
			case "resolve", "reopen":
				if !own && !trCanModerate(role) {
					return trErr(e, http.StatusForbidden, "not allowed")
				}
				// an underage-looking picture blocks the release: only the coordinator closes it
				if action == "resolve" && r.GetString("kind") == "minor_image" && role != trRoleCoordinator {
					return trErr(e, http.StatusForbidden, "picture reports are closed by the coordinator – attach a replacement and leave it open")
				}
				r.Set("resolved", action == "resolve")
				if err := app.Save(r); err != nil {
					return trErr(e, http.StatusInternalServerError, "save failed")
				}
			case "delete":
				if role != trRoleCoordinator && (!own || (wish && r.GetString("status") != "") || r.GetString("kind") == "minor_image") {
					return trErr(e, http.StatusForbidden, "not allowed")
				}
				trLog(app, e, trActComment+"delete", r.Id, modSnapshot(r, "project", "unit", "kind", "text", "author", "created"), nil, false,
					"hard-deleted; restore by re-creating the tr_comments record from `before`")
				if err := app.Delete(r); err != nil {
					return trErr(e, http.StatusInternalServerError, "delete failed")
				}
				if c.wishVotes() { // its replies go with it (any comment can be replied to)
					if rows, err := app.FindRecordsByFilter("tr_comments", "reply_to = {:w}", "", 0, 0, dbx.Params{"w": r.Id}); err == nil {
						for _, x := range rows {
							_ = app.Delete(x)
						}
					}
				}
				return e.JSON(http.StatusOK, map[string]any{"ok": true})
			default:
				return trErr(e, http.StatusNotFound, "unknown action")
			}
			if action != "vote" {
				trLog(app, e, trActComment+action, r.Id, map[string]any{"project": r.GetString("project"), "kind": r.GetString("kind")},
					modSnapshot(r, "resolved", "status", "note"), true, "")
			}
			names := trCollectNames(app, nil, []*core.Record{r})
			return e.JSON(http.StatusOK, trCommentJSON(r, names, me))
		}))

		// Glossary upsert: any member adds; the author or trusted+ edits.
		g.POST("/projects/{key}/glossary", wrap(true, func(e *core.RequestEvent, role string) error {
			p, err := withProject(e, role, true)
			if p == nil {
				return err
			}
			var req struct {
				ID    string `json:"id"`
				Kind  string `json:"kind"`
				Src   string `json:"src"`
				Dst   string `json:"dst"`
				Wrong string `json:"wrong"`
				Note  string `json:"note"`
			}
			if err := trDecode(e, 16<<10, &req); err != nil {
				return trErr(e, http.StatusBadRequest, "bad json")
			}
			req.Src, req.Dst = strings.TrimSpace(req.Src), strings.TrimSpace(req.Dst)
			if req.Src == "" || req.Dst == "" || len(req.Src) > 500 || len(req.Dst) > 500 || len(req.Wrong) > 500 || len(req.Note) > 1000 {
				return trErr(e, http.StatusBadRequest, "source and translation are required")
			}
			if req.Kind == "" {
				req.Kind = "term"
			}
			if req.Kind != "term" && req.Kind != "point" && req.Kind != "id" {
				return trErr(e, http.StatusBadRequest, "bad kind")
			}
			var r *core.Record
			if req.ID != "" {
				r, err = app.FindRecordById("tr_glossary", req.ID)
				if err != nil || r.GetString("project") != p.key() {
					return trErr(e, http.StatusNotFound, "no such entry")
				}
				if r.GetString("author") != trAuthorID(e) && !trCanModerate(role) {
					return trErr(e, http.StatusForbidden, "not allowed")
				}
			} else {
				col, _ := app.FindCollectionByNameOrId("tr_glossary")
				r = core.NewRecord(col)
				r.Set("project", p.key())
				r.Set("author", trAuthorID(e))
			}
			r.Set("kind", req.Kind)
			r.Set("src", req.Src)
			r.Set("dst", req.Dst)
			r.Set("wrong", strings.TrimSpace(req.Wrong))
			r.Set("note", strings.TrimSpace(req.Note))
			if err := app.Save(r); err != nil {
				return trErr(e, http.StatusInternalServerError, "save failed")
			}
			return e.JSON(http.StatusOK, map[string]any{"id": r.Id})
		}))

		g.DELETE("/glossary/{id}", wrap(true, func(e *core.RequestEvent, role string) error {
			r, err := app.FindRecordById("tr_glossary", e.Request.PathValue("id"))
			if err != nil {
				return trErr(e, http.StatusNotFound, "no such entry")
			}
			if r.GetString("author") != trAuthorID(e) && !trCanModerate(role) {
				return trErr(e, http.StatusForbidden, "not allowed")
			}
			if err := app.Delete(r); err != nil {
				return trErr(e, http.StatusInternalServerError, "delete failed")
			}
			return e.JSON(http.StatusOK, map[string]any{"ok": true})
		}))

		// Units the user saw rendered in the game (batched by the desk).
		g.POST("/projects/{key}/seen", wrap(true, func(e *core.RequestEvent, role string) error {
			p, err := withProject(e, role, false)
			if p == nil {
				return err
			}
			me := trAuthorID(e)
			if me == "" {
				return e.JSON(http.StatusOK, map[string]any{"added": 0})
			}
			var req struct {
				Units []string `json:"units"`
			}
			if err := trDecode(e, 2<<20, &req); err != nil || len(req.Units) > 20000 {
				return trErr(e, http.StatusBadRequest, "bad json")
			}
			mu := trLock(p.key())
			mu.Lock()
			defer mu.Unlock()
			r, err := c.progressRow(p.key(), me)
			if err != nil {
				return trErr(e, http.StatusInternalServerError, "save failed")
			}
			var seen []string
			_ = json.Unmarshal([]byte(r.GetString("seen")), &seen)
			have := make(map[string]bool, len(seen))
			for _, u := range seen {
				have[u] = true
			}
			added := 0
			for _, u := range req.Units {
				if _, ok := p.src.Index[u]; ok && !have[u] {
					have[u] = true
					seen = append(seen, u)
					added++
				}
			}
			if added > 0 {
				r.Set("seen", seen)
				if err := app.Save(r); err != nil {
					return trErr(e, http.StatusInternalServerError, "save failed")
				}
			}
			return e.JSON(http.StatusOK, map[string]any{"added": added, "total": len(seen)})
		}))

		g.POST("/projects/{key}/signoff", wrap(true, func(e *core.RequestEvent, role string) error {
			p, err := withProject(e, role, true)
			if p == nil {
				return err
			}
			me := trAuthorID(e)
			if me == "" {
				return trErr(e, http.StatusForbidden, "sign in with a user account")
			}
			var req struct {
				On bool `json:"on"`
			}
			if err := trDecode(e, 1024, &req); err != nil {
				return trErr(e, http.StatusBadRequest, "bad json")
			}
			mu := trLock(p.key())
			mu.Lock()
			defer mu.Unlock()
			r, err := c.progressRow(p.key(), me)
			if err != nil {
				return trErr(e, http.StatusInternalServerError, "save failed")
			}
			if req.On {
				rd := c.reading(p)
				if rd.read[me] < rd.need {
					return trErr(e, http.StatusConflict, fmt.Sprintf("read the whole game first: %d of %d lines", rd.read[me], rd.need))
				}
				r.Set("signed_at", types.NowDateTime())
			} else {
				r.Set("signed_at", "")
			}
			if err := app.Save(r); err != nil {
				return trErr(e, http.StatusInternalServerError, "save failed")
			}
			return e.JSON(http.StatusOK, map[string]any{"signed_at": r.GetString("signed_at")})
		}))

		// Leaderboard since a date (the week's Monday by default on the client).
		g.GET("/leaderboard", wrap(true, func(e *core.RequestEvent, role string) error {
			since := e.Request.URL.Query().Get("since")
			if since != "" && !trSinceRe.MatchString(since) {
				return trErr(e, http.StatusBadRequest, "bad since")
			}
			if since == "" {
				since = "2000-01-01 00:00:00.000Z"
			}
			return e.JSON(http.StatusOK, map[string]any{"items": trLeaderboard(app, since)})
		}))

		// ---- coordinator / automation ----

		g.POST("/admin/projects", wrap(true, func(e *core.RequestEvent, role string) error {
			if !trIsMod(role) {
				return trErr(e, http.StatusForbidden, "coordinators only")
			}
			var req map[string]any
			if err := trDecode(e, 64<<10, &req); err != nil {
				return trErr(e, http.StatusBadRequest, "bad json")
			}
			key, _ := req["key"].(string)
			if !trKeyRe.MatchString(key) {
				return trErr(e, http.StatusBadRequest, "key: 3..47 of a-z 0-9 -")
			}
			if role == trRoleModerator { // moderators: open for proofreading / freeze / hide from the desk, nothing else
				st, _ := req["status"].(string)
				if len(req) != 2 || !trModProjectStatus[st] {
					return trErr(e, http.StatusForbidden, "moderators may only change the status (draft, active, frozen, archived)")
				}
			}
			r, err := app.FindFirstRecordByFilter("tr_projects", "key = {:k}", dbx.Params{"k": key})
			if err != nil && role == trRoleModerator {
				return trErr(e, http.StatusNotFound, "no such project")
			}
			var before map[string]any
			if err == nil {
				before = modSnapshot(r, "status", "title", "game", "play_url", "notes")
			}
			if err != nil {
				col, _ := app.FindCollectionByNameOrId("tr_projects")
				r = core.NewRecord(col)
				r.Set("key", key)
				r.Set("status", "draft")
				r.Set("kind", "icc")
			}
			for _, f := range []string{"title", "kind", "src_lang", "dst_lang", "status", "week", "deadline", "game", "play_url", "static_key", "chat", "notes"} {
				v, ok := req[f]
				if !ok {
					continue
				}
				s, _ := v.(string)
				switch f {
				case "src_lang", "dst_lang":
					if !trLangRe.MatchString(s) {
						return trErr(e, http.StatusBadRequest, "bad "+f)
					}
				case "play_url":
					if s != "" && !strings.HasPrefix(s, "https://") && !strings.HasPrefix(s, "http://127.0.0.1") && !strings.HasPrefix(s, "http://localhost") {
						return trErr(e, http.StatusBadRequest, "play_url must be https")
					}
				}
				r.Set(f, s)
			}
			if v, ok := req["credits"]; ok {
				r.Set("credits", v)
			}
			// the shim is injected only by our hosting: an ICC game played from elsewhere can't be proofread
			if _, opening := req["status"]; opening && r.GetString("status") == "active" && r.GetString("kind") == "icc" {
				if u, err := url.Parse(r.GetString("play_url")); err != nil || !(strings.HasSuffix(u.Hostname(), ".cyoa.cafe") || u.Hostname() == "127.0.0.1" || strings.HasSuffix(u.Hostname(), "localhost")) {
					return trErr(e, http.StatusBadRequest, "the game is not on cyoa.cafe hosting: upload it there first")
				}
			}
			if err := app.Save(r); err != nil {
				return trErr(e, http.StatusBadRequest, "save failed: "+err.Error())
			}
			trLog(app, e, trActProject, key, before, modSnapshot(r, "status", "title", "game", "play_url", "notes"), true, "")
			return e.JSON(http.StatusOK, trProjectMeta(r))
		}))

		// Upload source and/or base: {"source": {...units...}, "base": {u: text}}.
		g.POST("/admin/projects/{key}/files", wrap(true, func(e *core.RequestEvent, role string) error {
			if role != trRoleCoordinator {
				return trErr(e, http.StatusForbidden, "coordinators only")
			}
			key := e.Request.PathValue("key")
			r, err := app.FindFirstRecordByFilter("tr_projects", "key = {:k}", dbx.Params{"k": key})
			if err != nil {
				return trErr(e, http.StatusNotFound, "no such project")
			}
			var req struct {
				Source json.RawMessage `json:"source"`
				Base   json.RawMessage `json:"base"`
			}
			if err := trDecode(e, trMaxSourceBytes, &req); err != nil {
				return trErr(e, http.StatusBadRequest, "bad json")
			}
			out, err := c.putFiles(r, req.Source, req.Base)
			if err != nil {
				return trErr(e, http.StatusBadRequest, err.Error())
			}
			return e.JSON(http.StatusOK, out)
		})).Bind(apis.BodyLimit(trMaxSourceBytes))

		// Everything the export tool needs: current text per unit + glossary + credits candidates.
		g.GET("/admin/projects/{key}/export", wrap(true, func(e *core.RequestEvent, role string) error {
			if role != trRoleCoordinator {
				return trErr(e, http.StatusForbidden, "coordinators only")
			}
			p, err := c.project(e.Request.PathValue("key"))
			if err != nil {
				return trErr(e, http.StatusNotFound, "no such project")
			}
			return e.JSON(http.StatusOK, c.exportData(p))
		}))

		// New game from the desk: a card link (or a hosted play URL) + languages, optionally the
		// game's project.json and an already translated project.json. The project is created as a
		// draft right away; a worker (tr_import) extracts the lines, machine-translates what is not
		// translated yet and hands source/base back through workerDoneHooks below.
		g.POST("/admin/import", wrap(true, func(e *core.RequestEvent, role string) error {
			if !trIsMod(role) {
				return trErr(e, http.StatusForbidden, "coordinators only")
			}
			if trQuotaLeft(app, e, role, trActImport) == 0 {
				return trQuotaErr(e, trActImport)
			}
			if err := e.Request.ParseMultipartForm(8 << 20); err != nil {
				return trErr(e, http.StatusBadRequest, "bad form")
			}
			form := func(k string) string { return strings.TrimSpace(e.Request.FormValue(k)) }
			src, dst := form("src"), form("dst")
			if !trLangRe.MatchString(src) || !trLangRe.MatchString(dst) || src == dst {
				return trErr(e, http.StatusBadRequest, "pick two different languages")
			}
			// translate: none (text only – AI Studio or the agent later), claude (the agent, 1/day),
			// openrouter (old path: cheap machine translation right away, coordinator only).
			mode := form("translate")
			if mode == "" {
				mode = "none"
			}
			switch mode {
			case "none":
			case "claude":
				if trQuotaLeft(app, e, role, trActAgent) == 0 {
					return trQuotaErr(e, trActAgent)
				}
			case "openrouter":
				if role != trRoleCoordinator {
					return trErr(e, http.StatusForbidden, "coordinators only")
				}
			default:
				return trErr(e, http.StatusBadRequest, "translate: none, claude or openrouter")
			}
			gameID, title, playURL, ingestURL, err := trResolveIntake(app, form("game"))
			if err != nil {
				return trErr(e, http.StatusBadRequest, err.Error())
			}
			titleGiven := form("title") != ""
			if titleGiven {
				title = form("title")
			}
			if title == "" {
				return trErr(e, http.StatusBadRequest, "title is empty")
			}
			key := form("key")
			if key == "" {
				// a made-up key never lands on another game's project: -2, -3… (a typed key = re-import)
				langs := "-" + strings.ToLower(src+"-"+dst)
				stem := trSlug(title, 44-len(langs)) + langs // room for -NN within the 47 of trKeyRe
				key = stem
				for i := 2; i < 100; i++ {
					r, err := app.FindFirstRecordByFilter("tr_projects", "key = {:k}", dbx.Params{"k": key})
					if err != nil || (r.GetString("game") == gameID && r.GetString("play_url") == playURL) {
						break
					}
					key = fmt.Sprintf("%s-%d", stem, i)
				}
			}
			if !trKeyRe.MatchString(key) {
				return trErr(e, http.StatusBadRequest, "key: 3..47 of a-z 0-9 -")
			}
			files := map[string][]byte{}
			for field, name := range map[string]string{"project": "project.json", "translated": "translated.json"} {
				f, _, err := e.Request.FormFile(field)
				if err != nil {
					continue
				}
				data, err := io.ReadAll(io.LimitReader(f, trMaxSourceBytes+1))
				f.Close()
				if err != nil || len(data) > trMaxSourceBytes {
					return trErr(e, http.StatusBadRequest, field+": file too large")
				}
				if !json.Valid(data) {
					return trErr(e, http.StatusBadRequest, field+": not a JSON file")
				}
				files[name] = data
			}

			r, err := app.FindFirstRecordByFilter("tr_projects", "key = {:k}", dbx.Params{"k": key})
			if err != nil {
				col, _ := app.FindCollectionByNameOrId("tr_projects")
				r = core.NewRecord(col)
				r.Set("key", key)
				r.Set("status", "draft")
			} else if r.GetString("status") != "draft" {
				return trErr(e, http.StatusConflict, "project "+key+" is already "+r.GetString("status")+"; set it to draft to re-import")
			}
			r.Set("kind", "icc")
			r.Set("title", title)
			r.Set("src_lang", src)
			r.Set("dst_lang", dst)
			r.Set("game", gameID)
			r.Set("play_url", playURL)
			if err := app.Save(r); err != nil {
				return trErr(e, http.StatusBadRequest, "save failed: "+err.Error())
			}
			job, err := workerEnqueue(app, "tr_import", map[string]any{
				"key": key, "title": title, "src": src, "dst": dst, "play_url": playURL, "model": form("model"),
				"project_file": files["project.json"] != nil, "translated_file": files["translated.json"] != nil,
				"ingest_url": ingestURL, "translate": mode, "title_given": titleGiven,
			}, trAuthorID(e), files)
			if err != nil {
				return trErr(e, http.StatusServiceUnavailable, err.Error())
			}
			trLog(app, e, trActImport, key, nil, map[string]any{"title": title, "src": src, "dst": dst, "game": gameID, "play_url": playURL,
				"ingest_url": ingestURL, "translate": mode, "job": job.Id}, true, "revert: set the project to archived")
			if mode == "claude" {
				trLog(app, e, trActAgent, key, nil, map[string]any{"job": job.Id}, false, "")
			}
			return e.JSON(http.StatusOK, map[string]any{"project": trProjectMeta(r), "job": workerJobJSON(job, false), "workers_online": len(workersOnline())})
		})).Bind(apis.BodyLimit(2*trMaxSourceBytes + (1 << 20)))

		// The hub cover of a project (coordinators, desk.py cover): one WebP, replaced in place.
		g.POST("/admin/projects/{key}/cover", wrap(true, func(e *core.RequestEvent, role string) error {
			if role != trRoleCoordinator {
				return trErr(e, http.StatusForbidden, "coordinators only")
			}
			key := e.Request.PathValue("key")
			if !trKeyRe.MatchString(key) {
				return trErr(e, http.StatusNotFound, "no such project")
			}
			if _, err := app.FindFirstRecordByFilter("tr_projects", "key = {:k}", dbx.Params{"k": key}); err != nil {
				return trErr(e, http.StatusNotFound, "no such project")
			}
			e.Request.Body = http.MaxBytesReader(e.Response, e.Request.Body, trMaxCoverBytes+64<<10)
			if err := e.Request.ParseMultipartForm(trMaxCoverBytes); err != nil {
				return trErr(e, http.StatusBadRequest, "cover is too big (up to 4 MB)")
			}
			f, _, err := e.Request.FormFile("file")
			if err != nil {
				return trErr(e, http.StatusBadRequest, "no file")
			}
			defer f.Close()
			data, err := io.ReadAll(io.LimitReader(f, trMaxCoverBytes+1))
			if err != nil || len(data) > trMaxCoverBytes {
				return trErr(e, http.StatusBadRequest, "cover is too big (up to 4 MB)")
			}
			if len(data) < 12 || string(data[:4]) != "RIFF" || string(data[8:12]) != "WEBP" {
				return trErr(e, http.StatusBadRequest, "the cover must be a WebP picture")
			}
			if err := store.putBlob(key+"/cover.webp", data, "image/webp"); err != nil {
				log.Printf("tr_desk: cover put: %v", err)
				return trErr(e, http.StatusInternalServerError, "store failed")
			}
			return e.JSON(http.StatusOK, map[string]any{"size": len(data)})
		}))

		g.GET("/admin/imports", wrap(true, func(e *core.RequestEvent, role string) error {
			if !trIsMod(role) {
				return trErr(e, http.StatusForbidden, "coordinators only")
			}
			out := []map[string]any{}
			if workerReady(app) {
				rows, _ := app.FindRecordsByFilter(workerCollection, "kind = 'tr_import' || kind = 'tr_publish' || kind = 'tr_apply'", "-created", 30, 0)
				for _, r := range rows {
					out = append(out, workerJobJSON(r, false))
				}
			}
			return e.JSON(http.StatusOK, map[string]any{"items": out, "workers_online": len(workersOnline())})
		}))

		// Publish: a tr_publish worker job composes the translated project.json; trPublishDone
		// hosts it next to the original and adds the language to the catalogue card.
		g.POST("/admin/projects/{key}/publish", wrap(true, func(e *core.RequestEvent, role string) error {
			if !trIsMod(role) {
				return trErr(e, http.StatusForbidden, "coordinators only")
			}
			p, err := c.project(e.Request.PathValue("key"))
			if err != nil {
				return trErr(e, http.StatusNotFound, "no such project")
			}
			if n := trOpenMinorImages(app, p.key()); n > 0 && role != trRoleCoordinator {
				return trErr(e, http.StatusConflict, strconv.Itoa(n)+" open picture report(s): the coordinator has to close them before the release")
			}
			prevStatus := p.status
			job, err := c.enqueuePublish(p, trAuthorID(e), nil)
			if err != nil {
				var pe *trPublishErr
				if errors.As(err, &pe) {
					return trErr(e, pe.code, pe.msg)
				}
				return trErr(e, http.StatusInternalServerError, err.Error())
			}
			trLog(app, e, trActPublish, p.key(), map[string]any{"status": prevStatus}, map[string]any{"job": job.Id}, true,
				"revert: hosting rollback of the -<lang> slot + hide the variant/card")
			if role == trRoleModerator {
				trNotifyCoordinator(app, "Translation released: "+p.rec.GetString("title"),
					"by "+e.Auth.GetString("username"), "/translate/"+p.key())
			}
			return e.JSON(http.StatusOK, map[string]any{"job": workerJobJSON(job, false), "workers_online": len(workersOnline())})
		}))
		workerDoneHooks["tr_publish"] = func(app core.App, job *core.Record) error { return trPublishDone(c, job) }
		if trRepublishOn() {
			app.Cron().MustAdd("tr_republish", trRepublishCron, c.trRepublishTick)
			app.Cron().MustAdd("tr_review", trReviewCron, c.trReviewTick)
			app.Cron().MustAdd("tr_report", trReportCron, c.trReportTick)
		}
		workerDoneHooks["tr_report"] = func(app core.App, job *core.Record) error { return c.trReportDone(job) }
		workerDoneHooks["tr_review"] = func(app core.App, job *core.Record) error { return c.trReviewDone(job) }
		wrapFn := func(need bool, h func(*core.RequestEvent, string) error) func(*core.RequestEvent) error {
			return wrap(need, h)
		}
		registerTrReviewRoutes(c, g, wrapFn)
		registerTrCoordRoutes(c, g, wrapFn)
		registerTrCreditsRoutes(c, g, wrapFn)
		registerTrModeratorRoutes(c, g, wrapFn)
		registerTrCardRoutes(c, g, wrapFn)
		registerTrIntakeRoutes(c, g, wrapFn)
		registerTrRequestRoutes(c, g, wrapFn)
		workerDoneHooks["tr_wishes"] = func(app core.App, job *core.Record) error { return c.trWishesDone(job) }

		// The worker uploaded source.json and base.json to the job; move them into the project.
		workerDoneHooks["tr_import"] = func(app core.App, job *core.Record) error {
			var p struct {
				Key        string `json:"key"`
				IngestURL  string `json:"ingest_url"`
				TitleGiven bool   `json:"title_given"`
			}
			_ = json.Unmarshal([]byte(job.GetString("payload")), &p)
			r, err := app.FindFirstRecordByFilter("tr_projects", "key = {:k}", dbx.Params{"k": p.Key})
			if err != nil {
				return errors.New("project " + p.Key + " is gone")
			}
			source, err := workerFileGet(job.Id, "source.json")
			if err != nil {
				return errors.New("source.json was not uploaded")
			}
			base, _ := workerFileGet(job.Id, "base.json")
			if p.IngestURL != "" {
				c.trIntakeResult(r, job, p.TitleGiven)
			}
			c.trKeepAIExport(p.Key, job.Id)
			_, err = c.putFiles(r, source, base)
			return err
		}

		return se.Next()
	})
}

func (c trCtx) progressRow(key, uid string) (*core.Record, error) {
	r, err := c.app.FindFirstRecordByFilter("tr_progress", "project = {:p} && user = {:u}", dbx.Params{"p": key, "u": uid})
	if err == nil {
		return r, nil
	}
	col, err := c.app.FindCollectionByNameOrId("tr_progress")
	if err != nil {
		return nil, err
	}
	r = core.NewRecord(col)
	r.Set("project", key)
	r.Set("user", uid)
	r.Set("seen", []string{})
	return r, nil
}

// ---------- replace ----------

type trReplacer struct {
	re    *regexp.Regexp
	whole bool
}

func trReplaceRe(from string, ignoreCase, whole bool) (*trReplacer, error) {
	pat := regexp.QuoteMeta(from)
	if ignoreCase {
		pat = "(?i)" + pat
	}
	re, err := regexp.Compile(pat)
	if err != nil {
		return nil, err
	}
	return &trReplacer{re: re, whole: whole}, nil
}

func trIsWordRune(r rune) bool { return unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' }

// Matches in s as [start, end) pairs; whole-word checks both neighbours (\b is ASCII-only in RE2,
// this works for Hangul/Cyrillic too). One pass, so a replacement containing the pattern is safe.
func (t *trReplacer) find(s string) [][]int {
	all := t.re.FindAllStringIndex(s, -1)
	if !t.whole {
		return all
	}
	out := all[:0]
	for _, m := range all {
		if m[0] > 0 {
			if r, _ := utf8.DecodeLastRuneInString(s[:m[0]]); trIsWordRune(r) {
				continue
			}
		}
		if m[1] < len(s) {
			if r, _ := utf8.DecodeRuneInString(s[m[1]:]); trIsWordRune(r) {
				continue
			}
		}
		out = append(out, m)
	}
	return out
}

func (t *trReplacer) replaceText(s, to string) string {
	ms := t.find(s)
	if len(ms) == 0 {
		return s
	}
	var b strings.Builder
	last := 0
	for _, m := range ms {
		b.WriteString(s[last:m[0]])
		b.WriteString(trMatchCase(s[m[0]:m[1]], to))
		last = m[1]
	}
	b.WriteString(s[last:])
	return b.String()
}

// Replace only in text, never inside <tags> (attribute values, class names).
func trReplaceOutsideTags(t *trReplacer, s, to string) string {
	var b strings.Builder
	last := 0
	for _, loc := range trTagRe.FindAllStringIndex(s, -1) {
		b.WriteString(t.replaceText(s[last:loc[0]], to))
		b.WriteString(s[loc[0]:loc[1]])
		last = loc[1]
	}
	b.WriteString(t.replaceText(s[last:], to))
	return b.String()
}

func trCountOutsideTags(t *trReplacer, s string) int {
	n := 0
	for _, part := range trTagRe.Split(s, -1) {
		n += len(t.find(part))
	}
	return n
}

// "Orcs" → "Okrs", "ORCS" → "OKRS", "orcs" → "okrs" when the replacement is typed lowercase/Title.
func trMatchCase(found, to string) string {
	if found == "" || to == "" {
		return to
	}
	if strings.ToUpper(found) == found && strings.ToLower(found) != found && utf8.RuneCountInString(found) > 1 {
		return strings.ToUpper(to)
	}
	r, _ := utf8.DecodeRuneInString(found)
	t, size := utf8.DecodeRuneInString(to)
	if unicode.IsUpper(r) && unicode.IsLower(t) {
		return string(unicode.ToUpper(t)) + to[size:]
	}
	return to
}

// ---------- scores ----------

// Points: 10 per applied suggestion, 2 per suggestion made, 1 per comment/wish, 20 per sign-off,
// 1 per 25 units read. Applied edits count only for human/quick sources (not bulk/LLM packs).
func trLeaderboard(app core.App, since string) []map[string]any {
	type row struct {
		Applied, Suggested, Comments, Signoffs, Seen, Votes int
	}
	rows := map[string]*row{}
	get := func(uid string) *row {
		r := rows[uid]
		if r == nil {
			r = &row{}
			rows[uid] = r
		}
		return r
	}
	if edits, err := app.FindRecordsByFilter("tr_edits", "created >= {:s} && author != '' && (source = 'human' || source = 'quick')",
		"", 0, 0, dbx.Params{"s": since}); err == nil {
		for _, r := range edits {
			x := get(r.GetString("author"))
			x.Suggested++
			if r.GetString("status") == "accepted" {
				x.Applied++
			}
		}
	}
	// Votes and reading carry no time of their own: for a period, the votes on suggestions made in it
	// and the reading of games first opened in it (not someone's whole history on any touched row).
	if votes, err := app.FindRecordsByFilter("tr_edits", "created >= {:s}", "", 0, 0, dbx.Params{"s": since}); err == nil {
		for _, r := range votes {
			for uid := range trVotes(r) {
				get(uid).Votes++
			}
		}
	}
	if cm, err := app.FindRecordsByFilter("tr_comments", "created >= {:s} && author != ''", "", 0, 0, dbx.Params{"s": since}); err == nil {
		for _, r := range cm {
			get(r.GetString("author")).Comments++
		}
	}
	if pr, err := app.FindRecordsByFilter("tr_progress", "updated >= {:s}", "", 0, 0, dbx.Params{"s": since}); err == nil {
		for _, r := range pr {
			x := get(r.GetString("user"))
			if r.GetString("created") >= since {
				var seen []string
				_ = json.Unmarshal([]byte(r.GetString("seen")), &seen)
				x.Seen += len(seen)
			}
			if s := r.GetString("signed_at"); s != "" && s >= since {
				x.Signoffs++
			}
		}
	}
	ids := map[string]bool{}
	for uid := range rows {
		ids[uid] = true
	}
	names := trNames(app, ids)
	out := []map[string]any{}
	for uid, r := range rows {
		name := names[uid]
		if name == "" {
			continue
		}
		points := r.Applied*10 + r.Suggested*2 + r.Comments + r.Signoffs*20 + r.Seen/25 + r.Votes
		out = append(out, map[string]any{
			"user": name, "points": points, "applied": r.Applied, "suggested": r.Suggested,
			"comments": r.Comments, "signoffs": r.Signoffs, "seen": r.Seen, "votes": r.Votes,
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i]["points"].(int) > out[j]["points"].(int) })
	if len(out) > 100 {
		out = out[:100]
	}
	return out
}

// Credits for a project: everyone with an applied suggestion or a sign-off after reading the game,
// most applied first.
func (c trCtx) credits(p *trProject) []map[string]any {
	app, key := c.app, p.key()
	count := map[string]int{}
	signed := map[string]bool{}
	if edits, err := app.FindRecordsByFilter("tr_edits", "project = {:p} && status = 'accepted' && author != '' && (source = 'human' || source = 'quick')",
		"", 0, 0, dbx.Params{"p": key}); err == nil {
		for _, r := range edits {
			count[r.GetString("author")]++
		}
	}
	rd := c.reading(p)
	for _, r := range rd.signed {
		if rd.counts(r) {
			signed[r.GetString("user")] = true
		}
	}
	ids := map[string]bool{}
	for u := range count {
		ids[u] = true
	}
	for u := range signed {
		ids[u] = true
	}
	// coordinators lead the credits: they proofread through the agent and batch edits, which the
	// per-edit count above cannot see; named by their display name
	var lead []map[string]any
	if ms, err := app.FindRecordsByFilter("tr_members", "role = 'coordinator'", "created", 0, 0); err == nil {
		for _, m := range ms {
			uid := m.GetString("user")
			u, err := app.FindRecordById("users", uid)
			if err != nil {
				continue
			}
			name := u.GetString("name")
			if name == "" {
				name = u.GetString("username")
			}
			lead = append(lead, map[string]any{"user": name, "applied": count[uid], "signed": signed[uid], "coordinator": true})
			delete(ids, uid)
		}
	}
	names := trNames(app, ids)
	out := []map[string]any{}
	for u := range ids {
		if names[u] == "" {
			continue
		}
		out = append(out, map[string]any{"user": names[u], "applied": count[u], "signed": signed[u]})
	}
	// most applied first, then by name: a stable order keeps the credits row (and the republish hash) stable
	sort.Slice(out, func(i, j int) bool {
		if a, b := out[i]["applied"].(int), out[j]["applied"].(int); a != b {
			return a > b
		}
		return out[i]["user"].(string) < out[j]["user"].(string)
	})
	return append(lead, out...)
}

var trSlugRe = regexp.MustCompile(`[^a-z0-9]+`)

func trSlug(s string, max int) string {
	out := strings.Trim(trSlugRe.ReplaceAllString(trTranslit(s), "-"), "-")
	if len(out) > max {
		out = strings.TrimRight(out[:max], "-")
	}
	if len(out) < 3 {
		out = "game-" + out
	}
	return out
}

// trResolveGame turns what the coordinator pasted into (game id, title, play URL): a catalogue
// card link (/game/<id or slug>) or a URL of a game already on our hosting. The desk injects its
// shim through our hosting, so the game must be hosted here.
func trResolveGame(app core.App, link string) (string, string, string, error) {
	u, err := url.Parse(link)
	if err != nil || u.Host == "" {
		return "", "", "", errors.New("paste a link to the game card (cyoa.cafe/game/...)")
	}
	host := strings.ToLower(u.Hostname())
	local := host == "127.0.0.1" || host == "localhost"
	if host == "cyoa.cafe" || host == "www.cyoa.cafe" || (local && strings.HasPrefix(u.Path, "/game/")) {
		ref := strings.Trim(strings.TrimPrefix(u.Path, "/game/"), "/")
		if ref == "" || strings.Contains(ref, "/") {
			return "", "", "", errors.New("not a game card link")
		}
		g, err := app.FindRecordById("games", ref)
		if err != nil {
			g, err = app.FindFirstRecordByFilter("games", "slug = {:s}", dbx.Params{"s": ref})
		}
		if err != nil {
			return "", "", "", errors.New("no such game in the catalogue")
		}
		play := g.GetString("iframe_url")
		if !trHostedURL(play) {
			return "", "", "", errors.New("this game is not hosted on cyoa.cafe (no playable copy of ours)")
		}
		return g.Id, g.GetString("title"), play, nil
	}
	if trHostedURL(link) {
		return "", "", link, nil
	}
	return "", "", "", errors.New("paste a link to the game card (cyoa.cafe/game/...)")
}

func trHostedURL(s string) bool {
	u, err := url.Parse(s)
	if err != nil {
		return false
	}
	h := strings.ToLower(u.Hostname())
	if h == "127.0.0.1" || h == "localhost" {
		return true
	}
	return u.Scheme == "https" && strings.HasSuffix(h, ".cyoa.cafe") && h != "www.cyoa.cafe"
}
