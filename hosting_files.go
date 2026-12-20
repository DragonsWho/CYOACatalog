// Owner file updates are assembled into a new R2 version; the live pointer changes only after
// every copy/upload succeeds. Unselected paths are retained and public game URLs stay stable.
package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"path"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"golang.org/x/sync/errgroup"
)

var hostingWriteLocks [64]sync.Mutex

func hostingWriteLock(id string) *sync.Mutex {
	var n uint32
	for _, c := range id {
		n = n*31 + uint32(c)
	}
	return &hostingWriteLocks[n%64]
}

func nextHostingVersion(rec *core.Record) int {
	n := max(1, rec.GetInt("version"))
	for _, m := range hostingVersionsMeta(rec) {
		if v, ok := m["v"].(float64); ok && int(v) > n {
			n = int(v)
		}
	}
	return n + 1
}

type hostedFile struct {
	Path   string `json:"path"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256,omitempty"`
}

func validHostedFilePath(p string) bool {
	if p == "" || len(p) > 900 || strings.Contains(p, "..") || strings.HasPrefix(p, "/") || strings.ContainsAny(p, "\\\x00\r\n") || path.Clean(p) != p {
		return false
	}
	for _, part := range strings.Split(p, "/") {
		if part == "." || part == ".." || part == "" {
			return false
		}
	}
	return allowedExtensions[strings.ToLower(path.Ext(p))]
}

func hostingManifestKey(prefix string) string { return "creator-manifests/" + prefix + "files.json" }

func listHostedFiles(ctx context.Context, client *s3.Client, bucket, prefix string) ([]hostedFile, error) {
	files := []hostedFile{}
	pager := s3.NewListObjectsV2Paginator(client, &s3.ListObjectsV2Input{Bucket: aws.String(bucket), Prefix: aws.String(prefix)})
	for pager.HasMorePages() {
		page, err := pager.NextPage(ctx)
		if err != nil {
			return nil, err
		}
		for _, obj := range page.Contents {
			p := strings.TrimPrefix(aws.ToString(obj.Key), prefix)
			if p == "" || strings.HasSuffix(p, "/") {
				continue
			}
			files = append(files, hostedFile{Path: p, Size: aws.ToInt64(obj.Size)})
			if len(files) > maxFiles {
				return nil, fmt.Errorf("game exceeds the %d-file limit", maxFiles)
			}
		}
	}
	// Older versions have no manifest: files remain editable, but aren't claimed to be identical.
	if obj, err := client.GetObject(ctx, &s3.GetObjectInput{Bucket: aws.String(bucket), Key: aws.String(hostingManifestKey(prefix))}); err == nil {
		defer obj.Body.Close()
		var manifest []hostedFile
		if json.NewDecoder(io.LimitReader(obj.Body, 16<<20)).Decode(&manifest) == nil {
			hashes := map[string]hostedFile{}
			for _, f := range manifest {
				hashes[f.Path] = f
			}
			for i := range files {
				if f := hashes[files[i].Path]; f.Size == files[i].Size {
					files[i].SHA256 = f.SHA256
				}
			}
		}
	}
	sort.Slice(files, func(i, j int) bool { return files[i].Path < files[j].Path })
	return files, nil
}

func saveHostingManifest(ctx context.Context, client *s3.Client, bucket, prefix string, files []hostedFile) error {
	data, err := json.Marshal(files)
	if err != nil {
		return err
	}
	_, err = client.PutObject(ctx, &s3.PutObjectInput{Bucket: aws.String(bucket), Key: aws.String(hostingManifestKey(prefix)), Body: bytes.NewReader(data), ContentType: aws.String("application/json")})
	return err
}

func ownerHostedGame(app core.App, e *core.RequestEvent) (*core.Record, *core.Record, error) {
	if e.Auth == nil || e.Auth.Collection().Name != "users" {
		return nil, nil, hostingErr(401, "login required")
	}
	rec, err := app.FindRecordById("hosted_games", e.Request.PathValue("id"))
	if err != nil {
		return nil, nil, hostingErr(404, "game not found")
	}
	if rec.GetString("owner") != e.Auth.Id {
		return nil, nil, hostingErr(403, "not yours")
	}
	if rec.GetString("status") == "blocked" {
		return nil, nil, hostingErr(403, "blocked by moderator")
	}
	owner, err := app.FindRecordById("users", e.Auth.Id)
	if err != nil || owner.GetString("hosting_slug") == "" {
		return nil, nil, hostingErr(409, "Hosting account unavailable.")
	}
	return rec, owner, nil
}

func registerHostingFileRoutes(app core.App, se *core.ServeEvent, client *s3.Client, bucket string) {
	se.Router.GET("/api/hosting/files/{id}", func(e *core.RequestEvent) error {
		e.Response.Header().Set("Cache-Control", "no-store")
		rec, owner, err := ownerHostedGame(app, e)
		if err != nil {
			return hostingFail(e, err)
		}
		files, err := listHostedFiles(e.Request.Context(), client, bucket, r2VersionPrefix(owner.GetString("hosting_slug"), rec.GetString("slug"), rec.GetInt("version")))
		if err != nil {
			return hostingFail(e, hostingErr(502, "Could not list game files. Please try again."))
		}
		return e.JSON(200, map[string]any{"version": rec.GetInt("version"), "files": files})
	}).Bind(apis.RequireAuth())

	se.Router.POST("/api/hosting/files/{id}", func(e *core.RequestEvent) error {
		e.Response.Header().Set("Cache-Control", "no-store")

		_, owner, err := ownerHostedGame(app, e)
		if err != nil {
			return hostingFail(e, err)
		}
		// Keep multipart spools bounded and remove temporary files on both success and failure.
		if err := e.Request.ParseMultipartForm(8 << 20); err != nil {
			return hostingFail(e, hostingErr(400, "Invalid file upload (maximum 95 MB per publication)."))
		}
		defer e.Request.MultipartForm.RemoveAll()
		var change struct {
			Version int      `json:"version"`
			Paths   []string `json:"paths"`
			Delete  []string `json:"delete"`
			Note    string   `json:"note"`
		}
		if err := json.Unmarshal([]byte(e.Request.FormValue("changes")), &change); err != nil {
			return hostingFail(e, hostingErr(400, "Invalid changes."))
		}
		lock := hostingWriteLock(owner.Id)
		if !lock.TryLock() {
			return hostingFail(e, hostingErr(409, "Another hosting update is running. Try again shortly."))
		}
		defer lock.Unlock()
		rec, owner, err := ownerHostedGame(app, e)
		if err != nil {
			return hostingFail(e, err)
		}
		if change.Version != rec.GetInt("version") {
			return hostingFail(e, hostingErr(409, "This game changed in another tab. Reopen the file manager before publishing."))
		}
		uploads := e.Request.MultipartForm.File["files"]
		if len(uploads) > 900 || len(uploads) != len(change.Paths) || len(uploads)+len(change.Delete) > maxFiles || len([]rune(change.Note)) > 1000 {
			return hostingFail(e, hostingErr(400, "Invalid file list."))
		}
		oldPrefix := r2VersionPrefix(owner.GetString("hosting_slug"), rec.GetString("slug"), change.Version)
		ctx := e.Request.Context()
		current, err := listHostedFiles(ctx, client, bucket, oldPrefix)
		if err != nil {
			return hostingFail(e, hostingErr(502, "Could not read current files."))
		}
		planned := map[string]hostedFile{}
		for _, f := range current {
			planned[f.Path] = f
		}
		seen := map[string]bool{}
		removed := []string{}
		for _, p := range change.Delete {
			if !validHostedFilePath(p) || seen[p] {
				return hostingFail(e, hostingErr(400, "Invalid or duplicate path: %s", p))
			}
			if _, ok := planned[p]; !ok {
				return hostingFail(e, hostingErr(400, "File to remove no longer exists: %s", p))
			}
			seen[p] = true
			delete(planned, p)
			removed = append(removed, p)
		}
		data := map[string][]byte{}
		var uploaded int64
		for i, p := range change.Paths {
			if !validHostedFilePath(p) || seen[p] {
				return hostingFail(e, hostingErr(400, "Invalid or duplicate path: %s", p))
			}
			seen[p] = true
			file, err := uploads[i].Open()
			if err != nil {
				return hostingFail(e, err)
			}
			body, err := io.ReadAll(io.LimitReader(file, (95<<20)-uploaded+1))
			file.Close()
			if err != nil {
				return hostingFail(e, err)
			}
			uploaded += int64(len(body))
			if uploaded > 95<<20 {
				return hostingFail(e, hostingErr(413, "Select at most 95 MB of changed files per publication."))
			}
			hash := sha256.Sum256(body)
			sum := hex.EncodeToString(hash[:])
			if old, ok := planned[p]; ok && old.SHA256 == sum {
				continue
			}
			data[p] = body
			planned[p] = hostedFile{Path: p, Size: int64(len(body)), SHA256: sum}
		}
		if len(data)+len(removed) == 0 {
			return e.JSON(200, map[string]any{"version": change.Version, "unchanged": true})
		}
		if _, ok := planned["index.html"]; !ok {
			return hostingFail(e, hostingErr(400, "The game must keep index.html at its root."))
		}
		var total int64
		for _, f := range planned {
			total += f.Size
		}
		// A patch stores a complete rollback version. Charge the same quota as an archive.
		if total > max(getUserMaxZipSize(owner), int64(rec.GetInt("size_bytes"))) || len(planned) > maxFiles {
			return hostingFail(e, hostingErr(413, "Game exceeds its size or file-count limit."))
		}
		if err := checkDailyUploadLimit(owner, total); err != nil {
			return hostingFail(e, hostingErr(429, "%s", err))
		}
		version := nextHostingVersion(rec)
		prefix := r2VersionPrefix(owner.GetString("hosting_slug"), rec.GetString("slug"), version)
		// An interrupted multipart import may already have staged files in this prefix.
		existing, err := client.ListObjectsV2(ctx, &s3.ListObjectsV2Input{Bucket: aws.String(bucket), Prefix: aws.String(prefix), MaxKeys: aws.Int32(1)})
		if err != nil || len(existing.Contents) != 0 {
			return hostingFail(e, hostingErr(409, "Could not reserve a clean version. Retry after any other upload finishes."))
		}
		committed := false
		defer func() {
			if !committed {
				cleanupR2(client, bucket, prefix)
			}
		}()
		manifest := make([]hostedFile, 0, len(planned))
		changedPaths := append([]string{}, removed...)
		for p, f := range planned {
			manifest = append(manifest, f)
			if _, ok := data[p]; ok {
				changedPaths = append(changedPaths, p)
			}
		}
		if err := stageHostedFiles(ctx, client, bucket, oldPrefix, prefix, manifest, data); err != nil {
			return hostingFail(e, hostingErr(502, "Could not prepare files. Your published game is unchanged."))
		}
		if err := saveHostingManifest(ctx, client, bucket, prefix, manifest); err != nil {
			return hostingFail(e, hostingErr(502, "Could not save the file list. Your published game is unchanged."))
		}
		// Re-read moderation state after the potentially long R2 copy.
		rec, owner, err = ownerHostedGame(app, e)
		if err != nil {
			return hostingFail(e, err)
		}
		if rec.GetInt("version") != change.Version {
			return hostingFail(e, hostingErr(409, "The game changed. Reopen the file manager."))
		}
		rec.Set("version", version)
		rec.Set("size_bytes", total)
		rec.Set("file_count", len(planned))
		rec.Set("versions_meta", append(hostingVersionsMeta(rec), map[string]any{"v": version, "uploaded_at": time.Now().UTC().Format(time.RFC3339), "size_bytes": total, "file_count": len(planned), "note": strings.TrimSpace(change.Note)}))
		if err := app.Save(rec); err != nil {
			return hostingFail(e, err)
		}
		committed = true
		trackDailyUpload(app, owner, total)
		lookupCache.drop(owner.GetString("hosting_slug") + "/" + rec.GetString("slug"))
		go purgeCloudflareCache(buildPurgeURLs(owner.GetString("hosting_slug"), rec.GetString("slug"), changedPaths))
		return e.JSON(http.StatusOK, map[string]any{"version": version, "changed": len(data), "removed": len(removed)})
	}).Bind(apis.RequireAuth(), apis.BodyLimit(96<<20))
}

// R2 copies unchanged objects internally, keeping their contents off the app server.
func stageHostedFiles(ctx context.Context, client *s3.Client, bucket, oldPrefix, prefix string, files []hostedFile, data map[string][]byte) error {
	group, copyCtx := errgroup.WithContext(ctx)
	group.SetLimit(16)
	for _, file := range files {
		if copyCtx.Err() != nil {
			break
		}
		group.Go(func() error {
			p := file.Path
			if body, ok := data[p]; ok {
				ext := strings.ToLower(path.Ext(p))
				_, err := client.PutObject(copyCtx, &s3.PutObjectInput{
					Bucket: aws.String(bucket), Key: aws.String(prefix + p), Body: bytes.NewReader(body),
					ContentType: aws.String(hostedContentType(ext)), CacheControl: aws.String(hostedCacheControl(ext)),
				})
				return err
			}
			_, err := client.CopyObject(copyCtx, &s3.CopyObjectInput{
				Bucket: aws.String(bucket), Key: aws.String(prefix + p),
				CopySource: aws.String(bucket + "/" + escapeR2Key(oldPrefix+p)),
			})
			return err
		})
	}
	if err := group.Wait(); err != nil {
		return err
	}
	return ctx.Err()
}
