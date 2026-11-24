// Static viewer v2 bundles: pre-tiled lossless page copies, OCR text layer, translations and
// moderator overlay edits for an image (static) game. Built offline by the Harvester
// (tools/static_bundle/build.py), uploaded here, served from R2 through CF.
//
// Layout (R2 hosting bucket, or STATIC_BUNDLE_DIR on disk for local dev):
//
//	static-bundles/<key>/manifest.json   stable URL, purged on every change
//	static-bundles/<key>/files/<name>    content-hashed names → immutable
//
// Routes:
//
//	GET  /api/static/{key}/manifest.json
//	GET  /api/static/{key}/f/{path...}
//	POST /api/static/{key}/files      superuser: multipart "file" = zip of files/ (one part of many)
//	POST /api/static/{key}/manifest   superuser: raw manifest JSON (after all parts)
//	GET  /api/static/{key}/edits      moderator: edit history (viewers never hit PB — edits are baked)
//	POST /api/static/{key}/edits      moderator: {lang, para, patch|null} → append + bake
//
// Edits are append-only rows in `static_overlay_edits` (self-created, see ensureStaticEditsCollection);
// the latest row per (lang, para) wins. On save they are baked into files/edits.<hash>.json and the
// manifest's "edits" field is repointed, so viewers get everything from the CDN.
package main

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
)

const (
	staticEditsColl     = "static_overlay_edits"
	staticR2Prefix      = "static-bundles/"
	maxStaticPartBytes  = 95 << 20
	maxStaticManifest   = 4 << 20
	maxStaticPatchBytes = 8 << 10
)

var (
	staticKeyRe  = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{2,40}$`)
	staticPathRe = regexp.MustCompile(`^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$`)
	staticLangRe = regexp.MustCompile(`^(\*|[a-z]{2,3}(-[A-Za-z]{2,4})?)$`)
	staticParaRe = regexp.MustCompile(`^\d{1,4}\.\d{1,5}$`)
	staticExts   = map[string]string{
		".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
		".json": "application/json",
	}
	staticBakeMu sync.Map // key → *sync.Mutex: one bake per bundle at a time
)

// staticStore abstracts R2 vs a local directory (dev: STATIC_BUNDLE_DIR).
type staticStore interface {
	get(rel string) ([]byte, string, error)
	// open streams a file (tiles are MBs each: never buffer them whole); size < 0 = unknown
	open(rel string) (io.ReadCloser, int64, error)
	put(rel string, data []byte, contentType string) error
}

type r2StaticStore struct {
	client *s3.Client
	bucket string
}

func (s r2StaticStore) get(rel string) ([]byte, string, error) {
	obj, err := s.client.GetObject(context.TODO(), &s3.GetObjectInput{
		Bucket: aws.String(s.bucket), Key: aws.String(staticR2Prefix + rel),
	})
	if err != nil {
		return nil, "", err
	}
	defer obj.Body.Close()
	data, err := io.ReadAll(io.LimitReader(obj.Body, 64<<20))
	ct := ""
	if obj.ContentType != nil {
		ct = *obj.ContentType
	}
	return data, ct, err
}

func (s r2StaticStore) open(rel string) (io.ReadCloser, int64, error) {
	obj, err := s.client.GetObject(context.TODO(), &s3.GetObjectInput{
		Bucket: aws.String(s.bucket), Key: aws.String(staticR2Prefix + rel),
	})
	if err != nil {
		return nil, 0, err
	}
	size := int64(-1)
	if obj.ContentLength != nil {
		size = *obj.ContentLength
	}
	return obj.Body, size, nil
}

func (s r2StaticStore) put(rel string, data []byte, contentType string) error {
	_, err := s.client.PutObject(context.TODO(), &s3.PutObjectInput{
		Bucket: aws.String(s.bucket), Key: aws.String(staticR2Prefix + rel),
		Body: bytes.NewReader(data), ContentType: aws.String(contentType),
	})
	return err
}

type dirStaticStore struct{ root string }

func (s dirStaticStore) get(rel string) ([]byte, string, error) {
	data, err := os.ReadFile(filepath.Join(s.root, filepath.FromSlash(rel)))
	return data, staticExts[strings.ToLower(path.Ext(rel))], err
}

func (s dirStaticStore) open(rel string) (io.ReadCloser, int64, error) {
	f, err := os.Open(filepath.Join(s.root, filepath.FromSlash(rel)))
	if err != nil {
		return nil, 0, err
	}
	st, err := f.Stat()
	if err != nil {
		f.Close()
		return nil, 0, err
	}
	return f, st.Size(), nil
}

func (s dirStaticStore) put(rel string, data []byte, _ string) error {
	p := filepath.Join(s.root, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return err
	}
	return os.WriteFile(p, data, 0o644)
}

func newStaticStore() staticStore {
	if dir := os.Getenv("STATIC_BUNDLE_DIR"); dir != "" {
		log.Printf("static_bundle: serving bundles from %s (dev)", dir)
		return dirStaticStore{root: dir}
	}
	if hostingR2 == nil || hostingBucket == "" {
		return nil
	}
	return r2StaticStore{client: hostingR2, bucket: hostingBucket}
}

func ensureStaticEditsCollection(app core.App) {
	if _, err := app.FindCollectionByNameOrId(staticEditsColl); err == nil {
		return
	}
	col := core.NewBaseCollection(staticEditsColl)
	col.Fields.Add(
		&core.TextField{Name: "bundle", Required: true, Max: 64},
		&core.TextField{Name: "lang", Required: true, Max: 16},
		&core.TextField{Name: "para", Required: true, Max: 16},
		// null patch = "reset to generated"
		&core.JSONField{Name: "patch", MaxSize: maxStaticPatchBytes},
		&core.TextField{Name: "author", Max: 32},
		&core.AutodateField{Name: "created", OnCreate: true},
	)
	col.AddIndex("idx_static_edits_bundle", false, "bundle, created", "")
	// No API rules: written/read only through the handlers below.
	if err := app.Save(col); err != nil {
		log.Printf("static_bundle: failed to create %q (overlay edits disabled): %v", staticEditsColl, err)
		return
	}
	log.Printf("static_bundle: created %q collection", staticEditsColl)
}

func staticPurgeManifest(key string) {
	go purgeCloudflareCache([]string{fmt.Sprintf("https://%s/api/static/%s/manifest.json", baseDomain, key)})
}

func registerStaticBundles(app *pocketbase.PocketBase) {
	app.OnServe().BindFunc(func(se *core.ServeEvent) error {
		store := newStaticStore()
		if store == nil {
			log.Println("static_bundle: no R2 and no STATIC_BUNDLE_DIR — routes disabled")
			return se.Next()
		}
		ensureStaticEditsCollection(app)
		registerStaticMarkupRoutes(app, se, store)

		se.Router.GET("/api/static/{key}/manifest.json", func(e *core.RequestEvent) error {
			key := e.Request.PathValue("key")
			if !staticKeyRe.MatchString(key) {
				return e.JSON(http.StatusNotFound, map[string]string{"error": "not found"})
			}
			data, _, err := store.get(key + "/manifest.json")
			if err != nil {
				// Most static games have no bundle yet: the viewer falls back to the legacy renderer.
				// Short edge TTL so a fresh upload shows up without a purge race.
				e.Response.Header().Set("Cache-Control", "public, max-age=60, s-maxage=600")
				return e.JSON(http.StatusNotFound, map[string]string{"error": "no bundle"})
			}
			// Stable URL: edge keeps it until purged (every upload/edit purges); browsers revalidate.
			e.Response.Header().Set("Cache-Control", "public, max-age=60, s-maxage=31536000")
			e.Response.Header().Set("Content-Type", "application/json")
			return e.Blob(http.StatusOK, "application/json", data)
		})

		se.Router.GET("/api/static/{key}/f/{path...}", func(e *core.RequestEvent) error {
			key, rel := e.Request.PathValue("key"), e.Request.PathValue("path")
			ct, okExt := staticExts[strings.ToLower(path.Ext(rel))]
			if !staticKeyRe.MatchString(key) || !staticPathRe.MatchString(rel) || strings.Contains(rel, "..") || !okExt {
				return e.JSON(http.StatusNotFound, map[string]string{"error": "not found"})
			}
			// Streamed: a CDN miss used to buffer the whole object (tiles ~2-5 MB, originals up to ~30 MB) per request.
			body, size, err := store.open(key + "/files/" + rel)
			if err != nil {
				e.Response.Header().Set("Cache-Control", "public, max-age=60, s-maxage=600")
				return e.JSON(http.StatusNotFound, map[string]string{"error": "not found"})
			}
			defer body.Close()
			h := e.Response.Header()
			// Content-hashed names never change meaning.
			h.Set("Cache-Control", "public, max-age=31536000, immutable")
			h.Set("X-Content-Type-Options", "nosniff")
			h.Set("Content-Type", ct)
			if size >= 0 {
				h.Set("Content-Length", strconv.FormatInt(size, 10))
			}
			e.Response.WriteHeader(http.StatusOK)
			if e.Request.Method == http.MethodHead {
				return nil
			}
			_, _ = io.Copy(e.Response, body) // a client gone mid-file is not an error worth logging
			return nil
		})

		se.Router.POST("/api/static/{key}/files", func(e *core.RequestEvent) error {
			if !isSuperuser(e) {
				return e.JSON(http.StatusForbidden, map[string]string{"error": "superuser only"})
			}
			key := e.Request.PathValue("key")
			if !staticKeyRe.MatchString(key) {
				return e.JSON(http.StatusBadRequest, map[string]string{"error": "bad key"})
			}
			e.Request.Body = http.MaxBytesReader(e.Response, e.Request.Body, maxStaticPartBytes+(1<<20))
			f, _, err := e.Request.FormFile("file")
			if err != nil {
				return e.JSON(http.StatusBadRequest, map[string]string{"error": "file required"})
			}
			defer f.Close()
			zipData, err := io.ReadAll(f)
			if err != nil {
				return e.JSON(http.StatusBadRequest, map[string]string{"error": "read failed"})
			}
			n, err := staticUnzip(store, key, zipData)
			if err != nil {
				return e.JSON(http.StatusBadRequest, map[string]string{"error": err.Error()})
			}
			return e.JSON(http.StatusOK, map[string]any{"stored": n})
		}).Bind(apis.BodyLimit(maxStaticPartBytes + (1 << 20))) // PB default is 32 MB

		se.Router.POST("/api/static/{key}/manifest", func(e *core.RequestEvent) error {
			if !isSuperuser(e) {
				return e.JSON(http.StatusForbidden, map[string]string{"error": "superuser only"})
			}
			key := e.Request.PathValue("key")
			if !staticKeyRe.MatchString(key) {
				return e.JSON(http.StatusBadRequest, map[string]string{"error": "bad key"})
			}
			body, err := io.ReadAll(io.LimitReader(e.Request.Body, maxStaticManifest+1))
			if err != nil || len(body) > maxStaticManifest {
				return e.JSON(http.StatusBadRequest, map[string]string{"error": "manifest too large"})
			}
			var m map[string]any
			if err := json.Unmarshal(body, &m); err != nil || m["pages"] == nil {
				return e.JSON(http.StatusBadRequest, map[string]string{"error": "bad manifest"})
			}
			mu := staticLock(key)
			mu.Lock()
			defer mu.Unlock()
			// Edits are owned by the server: keep the currently baked file whatever the builder sent.
			if old, _, err := store.get(key + "/manifest.json"); err == nil {
				var om map[string]any
				if json.Unmarshal(old, &om) == nil {
					m["edits"] = om["edits"]
					m["patch"] = om["patch"] // crowd markup, baked by static_markup.go
				}
			}
			out, _ := json.Marshal(m)
			if err := store.put(key+"/manifest.json", out, "application/json"); err != nil {
				return e.JSON(http.StatusInternalServerError, map[string]string{"error": "store failed"})
			}
			staticPurgeManifest(key)
			return e.JSON(http.StatusOK, map[string]any{"ok": true})
		})

		se.Router.GET("/api/static/{key}/edits", func(e *core.RequestEvent) error {
			if e.Auth == nil || !isModOrSuper(e) {
				return e.JSON(http.StatusForbidden, map[string]string{"error": "moderators only"})
			}
			key := e.Request.PathValue("key")
			if !staticKeyRe.MatchString(key) {
				return e.JSON(http.StatusBadRequest, map[string]string{"error": "bad key"})
			}
			rows, err := app.FindRecordsByFilter(staticEditsColl, "bundle = {:b}", "-created", 2000, 0, dbx.Params{"b": key})
			if err != nil {
				return e.JSON(http.StatusOK, map[string]any{"items": []any{}})
			}
			names := map[string]string{}
			items := make([]map[string]any, 0, len(rows))
			for _, r := range rows {
				uid := r.GetString("author")
				if _, ok := names[uid]; !ok && uid != "" {
					if u, err := app.FindRecordById("users", uid); err == nil {
						names[uid] = u.GetString("username")
					}
				}
				items = append(items, map[string]any{
					"id": r.Id, "lang": r.GetString("lang"), "para": r.GetString("para"),
					"patch": r.Get("patch"), "author": names[uid], "created": r.GetString("created"),
				})
			}
			e.Response.Header().Set("Cache-Control", "no-store")
			return e.JSON(http.StatusOK, map[string]any{"items": items})
		})

		se.Router.POST("/api/static/{key}/edits", func(e *core.RequestEvent) error {
			if e.Auth == nil || !isModOrSuper(e) {
				return e.JSON(http.StatusForbidden, map[string]string{"error": "moderators only"})
			}
			key := e.Request.PathValue("key")
			if !staticKeyRe.MatchString(key) {
				return e.JSON(http.StatusBadRequest, map[string]string{"error": "bad key"})
			}
			var req struct {
				Lang  string          `json:"lang"`
				Para  string          `json:"para"`
				Patch json.RawMessage `json:"patch"`
			}
			if err := json.NewDecoder(io.LimitReader(e.Request.Body, maxStaticPatchBytes*2)).Decode(&req); err != nil {
				return e.JSON(http.StatusBadRequest, map[string]string{"error": "bad json"})
			}
			if !staticLangRe.MatchString(req.Lang) || !staticParaRe.MatchString(req.Para) {
				return e.JSON(http.StatusBadRequest, map[string]string{"error": "bad lang/para"})
			}
			patch, err := sanitizeStaticPatch(req.Patch)
			if err != nil {
				return e.JSON(http.StatusBadRequest, map[string]string{"error": err.Error()})
			}
			if _, _, err := store.get(key + "/manifest.json"); err != nil {
				return e.JSON(http.StatusNotFound, map[string]string{"error": "no bundle"})
			}
			col, err := app.FindCollectionByNameOrId(staticEditsColl)
			if err != nil {
				return e.JSON(http.StatusServiceUnavailable, map[string]string{"error": "edits disabled"})
			}
			rec := core.NewRecord(col)
			rec.Set("bundle", key)
			rec.Set("lang", req.Lang)
			rec.Set("para", req.Para)
			rec.Set("patch", patch)
			rec.Set("author", e.Auth.Id)
			if err := app.Save(rec); err != nil {
				return e.JSON(http.StatusInternalServerError, map[string]string{"error": "save failed"})
			}
			name, baked, err := bakeStaticEdits(app, store, key)
			if err != nil {
				log.Printf("static_bundle: bake %s failed: %v", key, err)
				return e.JSON(http.StatusInternalServerError, map[string]string{"error": "bake failed"})
			}
			logModAction(app, e, modAction{
				Action: "static.overlay_edit", Target: key + ":" + req.Lang + ":" + req.Para,
				After: patch, Reversible: true, Note: "history in " + staticEditsColl,
			})
			return e.JSON(http.StatusOK, map[string]any{"edits": name, "baked": baked})
		})

		return se.Next()
	})
}

func staticLock(key string) *sync.Mutex {
	mu, _ := staticBakeMu.LoadOrStore(key, &sync.Mutex{})
	return mu.(*sync.Mutex)
}

func staticUnzip(store staticStore, key string, zipData []byte) (int, error) {
	zr, err := zip.NewReader(bytes.NewReader(zipData), int64(len(zipData)))
	if err != nil {
		return 0, errors.New("invalid zip")
	}
	var total uint64
	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}
		name := filepath.ToSlash(f.Name)
		if !staticPathRe.MatchString(name) || strings.Contains(name, "..") {
			return 0, fmt.Errorf("bad path %q", name)
		}
		if _, ok := staticExts[strings.ToLower(path.Ext(name))]; !ok {
			return 0, fmt.Errorf("file type not allowed: %s", name)
		}
		total += f.UncompressedSize64
		if total > 4*maxStaticPartBytes {
			return 0, errors.New("part too large")
		}
	}
	n := 0
	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}
		name := filepath.ToSlash(f.Name)
		rc, err := f.Open()
		if err != nil {
			return n, err
		}
		data, err := io.ReadAll(io.LimitReader(rc, int64(maxStaticPartBytes)))
		rc.Close()
		if err != nil {
			return n, err
		}
		if err := store.put(key+"/files/"+name, data, staticExts[strings.ToLower(path.Ext(name))]); err != nil {
			return n, err
		}
		n++
	}
	return n, nil
}

// Whitelist of patch fields (see src/components/StaticViewer/overlay.ts: OverlayPatch). Unknown keys
// are dropped; null/empty → reset.
func sanitizeStaticPatch(raw json.RawMessage) (map[string]any, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return nil, nil
	}
	var in map[string]any
	if err := json.Unmarshal(raw, &in); err != nil {
		return nil, errors.New("patch must be an object")
	}
	out := map[string]any{}
	num := func(k string, lo, hi float64) {
		if v, ok := in[k].(float64); ok && v >= lo && v <= hi {
			out[k] = v
		}
	}
	num("dx", -1, 1)
	num("dy", -1, 1)
	num("fs", 0.3, 3)
	if b, ok := in["box"].([]any); ok && len(b) == 4 {
		box := make([]float64, 4)
		valid := true
		for i, v := range b {
			f, ok := v.(float64)
			if !ok || f < 0 || f > 1 {
				valid = false
				break
			}
			box[i] = f
		}
		if valid && box[2] > box[0] && box[3] > box[1] {
			out["box"] = box
		}
	}
	if t, ok := in["text"].(string); ok && len(t) <= 4000 {
		out["text"] = t
	}
	if h, ok := in["hide"].(bool); ok && h {
		out["hide"] = true
	}
	if s, ok := in["show"].(bool); ok && s {
		out["show"] = true
	}
	if a, ok := in["align"].(string); ok && (a == "left" || a == "center" || a == "right") {
		out["align"] = a
	}
	if len(out) == 0 {
		return nil, nil
	}
	return out, nil
}

// Latest row per (lang, para) → files/edits.<hash>.json → manifest "edits". Returns the file name and
// how many patches it holds.
func bakeStaticEdits(app core.App, store staticStore, key string) (string, int, error) {
	mu := staticLock(key)
	mu.Lock()
	defer mu.Unlock()

	rows, err := app.FindRecordsByFilter(staticEditsColl, "bundle = {:b}", "created", 0, 0, dbx.Params{"b": key})
	if err != nil {
		return "", 0, err
	}
	latest := map[string]map[string]any{} // lang → para → patch
	for _, r := range rows {
		lang, para := r.GetString("lang"), r.GetString("para")
		if latest[lang] == nil {
			latest[lang] = map[string]any{}
		}
		var p any
		if raw := r.GetString("patch"); raw != "" && raw != "null" {
			_ = json.Unmarshal([]byte(raw), &p)
		}
		if p == nil {
			delete(latest[lang], para)
		} else {
			latest[lang][para] = p
		}
	}
	count := 0
	for lang, m := range latest {
		if len(m) == 0 {
			delete(latest, lang)
		}
		count += len(m)
	}
	data, _ := json.Marshal(latest)
	sum := sha1.Sum(data)
	name := "edits." + hex.EncodeToString(sum[:])[:8] + ".json"
	if err := store.put(key+"/files/"+name, data, "application/json"); err != nil {
		return "", 0, err
	}
	mdata, _, err := store.get(key + "/manifest.json")
	if err != nil {
		return "", 0, err
	}
	var m map[string]any
	if err := json.Unmarshal(mdata, &m); err != nil {
		return "", 0, err
	}
	m["edits"] = name
	out, _ := json.Marshal(m)
	if err := store.put(key+"/manifest.json", out, "application/json"); err != nil {
		return "", 0, err
	}
	staticPurgeManifest(key)
	return name, count, nil
}

// Page-note anchor on a comment: page index + box [x0,y0,x1,y1] in fractions of that page.
type commentAnchor struct {
	Page int        `json:"page"`
	B    [4]float64 `json:"b"`
}

func (a *commentAnchor) valid() bool {
	if a == nil || a.Page < 0 || a.Page > 5000 {
		return false
	}
	for _, v := range a.B {
		if v < 0 || v > 1 {
			return false
		}
	}
	return a.B[2] > a.B[0] && a.B[3] > a.B[1]
}
