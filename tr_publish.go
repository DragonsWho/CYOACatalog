package main

// Translation desk publish: the finished translation becomes a hosted copy of the game next to the
// original (<game>-<lang>, same author subdomain) plus a language variant on the catalogue card.
// The coordinator presses Publish → a tr_publish worker job gets the current texts (export.json +
// source.json); the worker composes the translated project.json (Python, tools/tr_desk/icc_keys)
// and uploads it; trPublishDone copies the original's R2 version prefix to the new slot, swaps in
// the project.json and upserts hosted_games + game_variants. Re-publishing bumps the slot version.

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"log"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// trHostedParts splits https://<hostingSlug>.cyoa.cafe/<gameSlug>/... into its slugs.
func trHostedParts(playURL string) (string, string, error) {
	u, err := url.Parse(playURL)
	if err != nil {
		return "", "", errors.New("bad play URL")
	}
	host := strings.ToLower(u.Hostname())
	if !strings.HasSuffix(host, "."+baseDomain) {
		return "", "", errors.New("the game is not on our hosting")
	}
	hs := strings.TrimSuffix(host, "."+baseDomain)
	gs := strings.SplitN(strings.Trim(u.Path, "/"), "/", 2)[0]
	if hs == "" || gs == "" || strings.Contains(hs, ".") {
		return "", "", errors.New("cannot tell the hosted game from its URL")
	}
	return hs, gs, nil
}

// trPublishSlug: the translated copy's slot, e.g. princess-quest-ko.
func trPublishSlug(gameSlug, lang string) string {
	return gameSlug + "-" + strings.ToLower(lang)
}

// CYOA Plus exports the project as a script too: data/project-data-*.js = this prefix + JSON + ";".
const trProjectJSHead = "window.__CYOA_PROJECT__="

var trTargetPathRe = regexp.MustCompile(`^[A-Za-z0-9_\-][A-Za-z0-9_\-./]{0,200}\.(json|js)$`)

// trPublishTargets: the hosted files that carry the project (the worker found them; old workers
// report none → project.json). Each gets the translated project, json or js-wrapped.
func trPublishTargets(job *core.Record) (map[string]string, error) {
	var res struct {
		Targets []struct {
			Path   string `json:"path"`
			Format string `json:"format"`
		} `json:"targets"`
	}
	_ = json.Unmarshal([]byte(job.GetString("result")), &res)
	out := map[string]string{}
	for _, t := range res.Targets {
		if !trTargetPathRe.MatchString(t.Path) || strings.Contains(t.Path, "..") || (t.Format != "json" && t.Format != "js") {
			return nil, fmt.Errorf("bad project file from the worker: %q", t.Path)
		}
		out[t.Path] = t.Format
	}
	if len(out) == 0 {
		out["project.json"] = "json"
	}
	return out, nil
}

type trPublishPayload struct {
	Key         string `json:"key"`
	HostingSlug string `json:"hosting_slug"`
	GameSlug    string `json:"game_slug"`
	NewSlug     string `json:"new_slug"`
	Dst         string `json:"dst"`
	PlayURL     string `json:"play_url"`
	Preview     bool   `json:"preview"`
	Weekly      bool   `json:"weekly"`
}

func trPublishDone(c trCtx, job *core.Record) error {
	app := c.app
	var p trPublishPayload
	if err := json.Unmarshal([]byte(job.GetString("payload")), &p); err != nil || p.NewSlug == "" {
		return errors.New("bad payload")
	}
	proj, err := app.FindFirstRecordByFilter("tr_projects", "key = {:k}", dbx.Params{"k": p.Key})
	if err != nil {
		return errors.New("project " + p.Key + " is gone")
	}
	translated, err := workerFileGet(job.Id, "project.json")
	if err != nil || !json.Valid(translated) {
		return errors.New("the worker did not upload a valid project.json")
	}
	if hostingR2 == nil {
		return errors.New("no R2")
	}
	owner, err := app.FindFirstRecordByFilter("users", "hosting_slug = {:s}", dbx.Params{"s": p.HostingSlug})
	if err != nil {
		return errors.New("no hosting owner " + p.HostingSlug)
	}
	src, err := app.FindFirstRecordByFilter("hosted_games", "owner = {:o} && slug = {:s} && status = 'active'",
		dbx.Params{"o": owner.Id, "s": p.GameSlug})
	if err != nil {
		return errors.New("the original hosted game is gone")
	}
	targets, err := trPublishTargets(job)
	if err != nil {
		return err
	}
	srcPrefix := r2VersionPrefix(p.HostingSlug, p.GameSlug, src.GetInt("version"))

	lock := hostingWriteLock(owner.Id)
	lock.Lock()
	defer lock.Unlock()
	dst, _ := app.FindFirstRecordByFilter("hosted_games", "owner = {:o} && slug = {:s}", dbx.Params{"o": owner.Id, "s": p.NewSlug})
	version, oldVersion := 1, 0
	if dst != nil {
		oldVersion = dst.GetInt("version")
		version = nextHostingVersion(dst)
	}
	dstPrefix := r2VersionPrefix(p.HostingSlug, p.NewSlug, version)

	// Copy the original version, then put the translated project.json over its own.
	var files int
	var size int64
	pg := s3.NewListObjectsV2Paginator(hostingR2, &s3.ListObjectsV2Input{Bucket: aws.String(hostingBucket), Prefix: aws.String(srcPrefix)})
	for pg.HasMorePages() {
		page, err := pg.NextPage(context.TODO())
		if err != nil {
			cleanupR2(hostingR2, hostingBucket, dstPrefix)
			return fmt.Errorf("list original: %w", err)
		}
		for _, obj := range page.Contents {
			rel := strings.TrimPrefix(*obj.Key, srcPrefix)
			if rel == "" || targets[rel] != "" {
				continue
			}
			_, err := hostingR2.CopyObject(context.TODO(), &s3.CopyObjectInput{
				Bucket:     aws.String(hostingBucket),
				CopySource: aws.String(hostingBucket + "/" + escapeR2Key(*obj.Key)),
				Key:        aws.String(dstPrefix + rel),
			})
			if err != nil {
				cleanupR2(hostingR2, hostingBucket, dstPrefix)
				return fmt.Errorf("copy %s: %w", rel, err)
			}
			files++
			if obj.Size != nil {
				size += *obj.Size
			}
		}
	}
	if files == 0 {
		return errors.New("the original hosted game has no files")
	}
	for rel, format := range targets {
		body, ctype := string(translated), "application/json"
		if format == "js" {
			body, ctype = trProjectJSHead+body+";\n", "application/javascript"
		}
		if _, err := hostingR2.PutObject(context.TODO(), &s3.PutObjectInput{
			Bucket: aws.String(hostingBucket), Key: aws.String(dstPrefix + rel),
			Body: strings.NewReader(body), ContentType: aws.String(ctype),
		}); err != nil {
			cleanupR2(hostingR2, hostingBucket, dstPrefix)
			return fmt.Errorf("put %s: %w", rel, err)
		}
		files++
		size += int64(len(body))
	}
	// Browser tab: the entry page keeps the original <title>; put the desk title there.
	if t := strings.TrimSpace(proj.GetString("title")); t != "" {
		entry := src.GetString("entry_point")
		if entry == "" {
			entry = "index.html"
		}
		if err := trRetitleEntry(srcPrefix+entry, dstPrefix+entry, t); err != nil {
			log.Printf("tr_publish: tab title of %s: %v", p.Key, err) // the original title stays; not fatal
		}
	}
	// Accepted picture replacements from the desk (the worker pointed them at tr-img/<name>).
	nImg, sImg, err := trCopyFixImages(c.store, p.Key, dstPrefix)
	if err != nil {
		cleanupR2(hostingR2, hostingBucket, dstPrefix)
		return fmt.Errorf("replacement pictures: %w", err)
	}
	files += nImg
	size += sImg

	lang := strings.ToUpper(p.Dst)
	title := proj.GetString("title")
	now := time.Now().UTC().Format(time.RFC3339)
	if dst == nil {
		col, err := app.FindCollectionByNameOrId("hosted_games")
		if err != nil {
			return err
		}
		dst = core.NewRecord(col)
		dst.Set("owner", owner.Id)
		dst.Set("slug", p.NewSlug)
	}
	var meta []map[string]any
	_ = json.Unmarshal([]byte(dst.GetString("versions_meta")), &meta)
	meta = append(meta, map[string]any{"v": version, "uploaded_at": now, "size_bytes": size, "file_count": files,
		"note": "translation desk: " + p.Key})
	if p.Preview {
		dst.Set("title", title+" ("+lang+", preview)")
	} else {
		dst.Set("title", title+" ("+lang+")")
	}
	dst.Set("description", "Translation of "+p.GameSlug+" made on the translation desk.")
	dst.Set("version", version)
	dst.Set("size_bytes", size)
	dst.Set("file_count", files)
	dst.Set("status", "active")
	dst.Set("entry_point", src.GetString("entry_point"))
	dst.Set("versions_meta", meta)
	if err := app.Save(dst); err != nil {
		cleanupR2(hostingR2, hostingBucket, dstPrefix)
		return fmt.Errorf("save hosted game: %w", err)
	}
	lookupCache.drop(p.HostingSlug + "/" + p.NewSlug)
	if oldVersion > 0 {
		purgeGameURLs(hostingR2, hostingBucket, p.HostingSlug, p.NewSlug, oldVersion, nil)
	}

	// Entry path of the original (index.html or a sub-path) carries over to the copy.
	_, gamePath, _ := strings.Cut(strings.TrimPrefix(mustURLPath(p.PlayURL), "/"), "/")
	playURL := fmt.Sprintf("https://%s.%s/%s/%s", p.HostingSlug, baseDomain, p.NewSlug, gamePath)

	result := map[string]any{"url": playURL, "slot": p.NewSlug, "version": version, "files": files}
	if p.Preview {
		// not a release: no catalogue variant, no status, no release record
		trPruneSlot(app, dst, p.HostingSlug)
		if err := c.store.put(p.Key+"/preview.json", mustJSON(map[string]any{"url": playURL, "at": trNow(), "version": version})); err != nil {
			return err
		}
		result["preview"] = true
		b, _ := json.Marshal(result)
		job.Set("result", string(b))
		return nil
	}
	// A card made from the translation itself (desk.py card) already plays this copy: no variant for it.
	gameID := proj.GetString("game")
	if gameID != "" {
		if g, err := app.FindRecordById("games", gameID); err == nil && trSameGameURL(g.GetString("iframe_url"), playURL) {
			gameID = ""
			purgeGamePage(app, g.Id) // new version of the same URL: the card page caches it
		}
	}
	if gameID != "" {
		v, err := app.FindFirstRecordByFilter("game_variants", "game = {:g} && language = {:l} && version_label = ''",
			dbx.Params{"g": gameID, "l": p.Dst})
		if err != nil {
			col, cerr := app.FindCollectionByNameOrId("game_variants")
			if cerr != nil {
				return cerr
			}
			v = core.NewRecord(col)
			v.Set("game", gameID)
			v.Set("language", p.Dst)
		}
		v.Set("img_or_link", "link")
		v.Set("iframe_url", playURL)
		if err := app.Save(v); err != nil {
			return fmt.Errorf("save language variant: %w", err)
		}
		purgeGamePage(app, gameID)
		result["variant"] = v.Id
	}

	if err := c.trRecordRelease(job, playURL, version, p.NewSlug); err != nil {
		return fmt.Errorf("remember the release: %w", err)
	}
	trPruneSlot(app, dst, p.HostingSlug)

	// No catalogue card yet: the worker builds one in the publication queue (tr_card.go). A Publish
	// pressed on the desk is the release decision: the ready card goes straight to the drip queue.
	if proj.GetString("game") == "" {
		if j, err := c.enqueueCard(p.Key, "", !p.Weekly); err == nil {
			result["card_job"] = j.Id
		}
	}
	proj.Set("status", "published")
	if tp, err := c.project(p.Key); err == nil {
		proj.Set("credits", c.credits(tp))
	}
	if err := app.Save(proj); err != nil {
		return err
	}
	b, _ := json.Marshal(result)
	job.Set("result", string(b))
	return nil
}

func mustJSON(v any) []byte {
	b, _ := json.Marshal(v)
	return b
}

func mustURLPath(s string) string {
	u, err := url.Parse(s)
	if err != nil {
		return ""
	}
	return u.Path
}

// escapeR2Key URL-encodes an R2 key for CopySource segment by segment (slashes stay).
func escapeR2Key(k string) string {
	parts := strings.Split(k, "/")
	for i, p := range parts {
		parts[i] = url.PathEscape(p)
	}
	return strings.Join(parts, "/")
}

var trTitleRe = regexp.MustCompile(`(?is)<title[^>]*>.*?</title>`)

// trRetitleEntry: the entry HTML of the copy with <title> set to title (no <title> = left as is).
func trRetitleEntry(srcKey, dstKey, title string) error {
	obj, err := hostingR2.GetObject(context.TODO(), &s3.GetObjectInput{Bucket: aws.String(hostingBucket), Key: aws.String(srcKey)})
	if err != nil {
		return err
	}
	defer obj.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(obj.Body, 8<<20))
	if err != nil {
		return err
	}
	if !trTitleRe.Match(raw) {
		return nil
	}
	tag := "<title>" + html.EscapeString(title) + "</title>"
	out := trTitleRe.ReplaceAllLiteral(raw, []byte(tag))
	ctype := "text/html; charset=utf-8"
	if obj.ContentType != nil && *obj.ContentType != "" {
		ctype = *obj.ContentType
	}
	_, err = hostingR2.PutObject(context.TODO(), &s3.PutObjectInput{
		Bucket: aws.String(hostingBucket), Key: aws.String(dstKey),
		Body: bytes.NewReader(out), ContentType: aws.String(ctype),
	})
	return err
}

// trSameGameURL: one hosted copy, whatever the entry path (…/dom-en/ vs …/dom-en/index.html).
func trSameGameURL(a, b string) bool {
	norm := func(u string) string {
		u = strings.TrimSuffix(strings.TrimSpace(u), "index.html")
		return strings.TrimSuffix(u, "/")
	}
	return a != "" && norm(a) == norm(b)
}
