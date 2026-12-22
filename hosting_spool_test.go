package main

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"math/rand"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

// fakeR2 accepts PUTs and remembers the hash of every body.
func fakeR2(t *testing.T) (*s3.Client, *sync.Map) {
	t.Helper()
	got := &sync.Map{}
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPut {
			h := sha256.New()
			n, _ := io.Copy(h, r.Body)
			got.Store(strings.TrimPrefix(r.URL.Path, "/b/"), fmt.Sprintf("%d:%s", n, hex.EncodeToString(h.Sum(nil))))
		}
		w.WriteHeader(http.StatusOK)
	}))
	t.Cleanup(srv.Close)
	return s3.New(s3.Options{
		Region: "auto", BaseEndpoint: aws.String(srv.URL), UsePathStyle: true, HTTPClient: srv.Client(),
		Credentials:                credentials.NewStaticCredentialsProvider("a", "b", ""),
		RequestChecksumCalculation: aws.RequestChecksumCalculationWhenRequired,
	}), got
}

func bigGame(files, size int) map[string][]byte {
	rnd := rand.New(rand.NewSource(1))
	out := map[string][]byte{"index.html": []byte("<html></html>")}
	for i := range files {
		b := make([]byte, size)
		rnd.Read(b)
		out[fmt.Sprintf("img/%03d.png", i)] = b
	}
	return out
}

func writeTemp(t *testing.T, fill func(io.Writer)) (*os.File, int64) {
	t.Helper()
	f, err := os.Create(filepath.Join(t.TempDir(), "a"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { f.Close() })
	fill(f)
	st, _ := f.Stat()
	return f, st.Size()
}

// peakHeap samples the live heap above the starting point while fn runs.
func peakHeap(fn func()) int64 {
	runtime.GC()
	var ms runtime.MemStats
	runtime.ReadMemStats(&ms)
	base := int64(ms.HeapAlloc)
	var peak atomic.Int64
	stop, done := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(done)
		for {
			select {
			case <-stop:
				return
			case <-time.After(3 * time.Millisecond):
				var m runtime.MemStats
				runtime.ReadMemStats(&m)
				if d := int64(m.HeapAlloc) - base; d > peak.Load() {
					peak.Store(d)
				}
			}
		}
	}()
	fn()
	close(stop)
	<-done
	return peak.Load()
}

// An upload must not hold the game in memory, whatever the format.
func TestUploadMemoryStaysBounded(t *testing.T) {
	game := bigGame(40, 4<<20) // 160 MB
	const limit = 200 << 20
	archives := map[string]func(io.Writer){
		"zip": func(w io.Writer) {
			zw := zip.NewWriter(w)
			for n, b := range game {
				f, _ := zw.Create(n)
				f.Write(b)
			}
			zw.Close()
		},
		"tar": func(w io.Writer) {
			tw := tar.NewWriter(w)
			for n, b := range game {
				tw.WriteHeader(&tar.Header{Name: n, Size: int64(len(b)), Mode: 0o644, Typeflag: tar.TypeReg, Format: tar.FormatUSTAR})
				tw.Write(b)
			}
			tw.Close()
		},
	}
	for kind, fill := range archives {
		t.Run(kind, func(t *testing.T) {
			src, size := writeTemp(t, fill)
			client, got := fakeR2(t)
			var err error
			peak := peakHeap(func() { _, err = processZipToR2(src, size, client, "b", "p/", limit) })
			if err != nil {
				t.Fatal(err)
			}
			for n, b := range game {
				sum := sha256.Sum256(b)
				want := fmt.Sprintf("%d:%s", len(b), hex.EncodeToString(sum[:]))
				if v, _ := got.Load("p/" + n); v != want {
					t.Fatalf("%s: stored %v, want %s", n, v, want)
				}
			}
			t.Logf("peak heap +%d MB for a %d MB game", peak>>20, size>>20)
			if peak > 80<<20 {
				t.Fatalf("peak heap +%d MB", peak>>20)
			}
		})
	}
}

func TestStageEntryRejectsLyingSize(t *testing.T) {
	for _, declared := range []int64{10, stageMemMax + 1} {
		_, err := stageEntry(context.Background(), archiveEntry{name: "x", size: declared,
			open: func() (io.ReadCloser, error) {
				return io.NopCloser(bytes.NewReader(make([]byte, declared+100))), nil
			}})
		if err != errEntrySize {
			t.Fatalf("declared %d: err = %v", declared, err)
		}
	}
	if !stageMem.TryAcquire(stageMemBudget) {
		t.Fatal("memory budget leaked")
	}
	stageMem.Release(stageMemBudget)
}

func TestSpoolLimit(t *testing.T) {
	sp, err := newSpool(10)
	if err != nil {
		t.Fatal(err)
	}
	defer sp.close()
	if _, err := sp.add(strings.NewReader("12345678"), "a"); err != nil {
		t.Fatal(err)
	}
	if _, err := sp.add(strings.NewReader("123"), "b"); err == nil {
		t.Fatal("limit not enforced")
	}
}

func TestDotsInFileNames(t *testing.T) {
	ok := []archiveEntry{{name: "index.html"}, {name: "img/wait...what.png"}}
	if _, _, err := prepareEntries(ok, false, true, 1<<20); err != nil {
		t.Fatal(err)
	}
	if _, _, err := prepareEntries([]archiveEntry{{name: "../evil.html"}}, false, false, 1<<20); err == nil {
		t.Fatal("traversal accepted")
	}
	if !validHostedFilePath("img/wait...what.png") || validHostedFilePath("a/../b.png") {
		t.Fatal("validHostedFilePath")
	}
}

func TestClampDict(t *testing.T) {
	if got := clampDict(64<<20, 5<<20); got != 5<<20 {
		t.Fatalf("got %d", got)
	}
	if got := clampDict(16<<20, 100<<20); got != 16<<20 {
		t.Fatalf("got %d", got)
	}
}
