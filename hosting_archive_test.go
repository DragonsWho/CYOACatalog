package main

import (
	"bytes"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

// Fixtures in testdata/archives were packed with 7-Zip / tar from one folder MyGame/ holding
// index.html, style.css, images/a.png plus OS junk (Thumbs.db, desktop.ini, .DS_Store, and a
// __MACOSX/ sibling in deflate.zip).

func prepareFixture(t *testing.T, name string, strip, requireIndex bool) ([]preparedFile, error) {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("testdata", "archives", name))
	if err != nil {
		t.Fatal(err)
	}
	entries, release, err := openArchive(bytes.NewReader(data), int64(len(data)), 50<<20)
	if err != nil {
		return nil, err
	}
	t.Cleanup(release)
	files, _, err := prepareEntries(entries, strip, requireIndex, 50<<20)
	if err != nil {
		return nil, err
	}
	// Read every file: decoding errors surface here, like in the R2 upload.
	for _, f := range files {
		rc, err := f.entry.open()
		if err != nil {
			return nil, explainUnpackErr(err, f.name, "archive")
		}
		if _, err := io.ReadAll(rc); err != nil {
			rc.Close()
			return nil, explainUnpackErr(err, f.name, "archive")
		}
		rc.Close()
	}
	return files, nil
}

func names(files []preparedFile) string {
	var out []string
	for _, f := range files {
		out = append(out, f.name)
	}
	sort.Strings(out)
	return strings.Join(out, ",")
}

func TestArchiveFormatsUnpack(t *testing.T) {
	want := "images/a.png,index.html,style.css"
	for _, name := range []string{
		"deflate.zip", "lzma.zip", "bzip2.zip", "flat.zip",
		"lzma2.7z", "lzma.7z", "ppmd.7z", "bzip2.7z", "game.tar.gz",
	} {
		t.Run(name, func(t *testing.T) {
			files, err := prepareFixture(t, name, true, true)
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if got := names(files); got != want {
				t.Fatalf("files = %s, want %s", got, want)
			}
		})
	}
}

func TestArchiveIndexContent(t *testing.T) {
	files, err := prepareFixture(t, "lzma2.7z", true, true)
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range files {
		if f.name != "index.html" {
			continue
		}
		rc, _ := f.entry.open()
		b, _ := io.ReadAll(rc)
		rc.Close()
		if !bytes.Contains(b, []byte(`images/a.png`)) {
			t.Fatalf("index.html content mangled: %q", b)
		}
	}
}

func TestArchiveFriendlyErrors(t *testing.T) {
	cases := map[string]string{
		"deflate64.zip":     "Deflate64",
		"ppmd.zip":          "PPMd",
		"locked.zip":        "password-protected",
		"locked.7z":         "password-protected",
		"locked-headers.7z": "password-protected",
		"exe.zip":           "tool.exe",
		"deep.zip":          `Inner/index.html`,
		"text.zip":          "doesn't look like an archive",
	}
	for name, frag := range cases {
		t.Run(name, func(t *testing.T) {
			_, err := prepareFixture(t, name, true, true)
			if err == nil {
				t.Fatal("expected an error")
			}
			if _, ok := err.(*userError); !ok {
				t.Fatalf("error is not user-facing (%T): %v", err, err)
			}
			if !strings.Contains(err.Error(), frag) {
				t.Fatalf("error %q lacks %q", err, frag)
			}
		})
	}
}

func TestArchiveDictCap(t *testing.T) {
	// p[0]=40 declares a ~3 GB LZMA2 dictionary.
	_, err := sevenZipLZMA2([]byte{40}, 1<<40, []io.ReadCloser{io.NopCloser(bytes.NewReader(nil))})
	if _, ok := err.(*archiveDictError); !ok {
		t.Fatalf("want archiveDictError, got %v", err)
	}
	if msg := explainUnpackErr(err, "", "7z").Error(); !strings.Contains(msg, "very large dictionary") {
		t.Fatalf("unfriendly: %s", msg)
	}
	// 7-Zip "Ultra" default (64 MB) must pass.
	if _, err := sevenZipLZMA2([]byte{30}, 1<<40, []io.ReadCloser{io.NopCloser(bytes.NewReader(nil))}); err != nil {
		t.Fatalf("64 MB dictionary rejected: %v", err)
	}
}

func TestJunkPaths(t *testing.T) {
	for _, p := range []string{"__MACOSX/x/._a.png", "Game/Thumbs.db", "Game/desktop.ini", ".DS_Store", "Game/.git/HEAD", "Game/._index.html"} {
		if !isJunkPath(p) {
			t.Errorf("%s should be junk", p)
		}
	}
	for _, p := range []string{"Game/index.html", "img/thumbs.png", "js/app.js"} {
		if isJunkPath(p) {
			t.Errorf("%s should be kept", p)
		}
	}
}

func TestPartUploadKeepsPaths(t *testing.T) {
	files, err := prepareFixture(t, "flat.zip", false, false)
	if err != nil {
		t.Fatal(err)
	}
	if got := names(files); got != "images/a.png,index.html,style.css" {
		t.Fatalf("files = %s", got)
	}
}
