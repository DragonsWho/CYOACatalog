// Disk-backed staging for hosting uploads. The droplet has 1 GB of RAM and the service is capped at
// 700 MB, so an upload may never sit in memory whole: archives are read from the multipart temp file,
// sequential formats unpack into one spool file, R2 bodies come from disk or a bounded memory budget.
package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"

	"golang.org/x/sync/semaphore"
)

const (
	// Bodies up to this size are staged in memory, larger ones in a temp file.
	stageMemMax = 2 << 20
	// All uploads together keep at most this much of staged bodies in memory.
	stageMemBudget = 48 << 20
)

var stageMem = semaphore.NewWeighted(stageMemBudget)

var errEntrySize = errors.New("file is longer than the archive declares")

// tempFile is unlinked right away: the space is returned on Close, or by the kernel after a crash.
func tempFile() (*os.File, error) {
	f, err := os.CreateTemp("", "cyoa-unpack-*")
	if err != nil {
		return nil, err
	}
	_ = os.Remove(f.Name())
	return f, nil
}

// spool collects unpacked files back to back in one temp file.
type spool struct {
	f    *os.File
	size int64
	left int64 // unpacked-size budget, counted on bytes actually produced
}

func newSpool(limit int64) (*spool, error) {
	f, err := tempFile()
	if err != nil {
		return nil, err
	}
	return &spool{f: f, left: limit}, nil
}

func (s *spool) add(r io.Reader, name string) (archiveEntry, error) {
	off := s.size
	n, err := io.Copy(s.f, io.LimitReader(r, s.left+1))
	s.size += n
	if err != nil {
		return archiveEntry{}, err
	}
	if n > s.left {
		return archiveEntry{}, tooBigUnpacked(name)
	}
	s.left -= n
	section := func() *io.SectionReader { return io.NewSectionReader(s.f, off, n) }
	return archiveEntry{name: name, size: n, section: section,
		open: func() (io.ReadCloser, error) { return io.NopCloser(section()), nil }}, nil
}

func (s *spool) close() { _ = s.f.Close() }

// stagedFile is a seekable upload body plus its hash. release must be called once.
type stagedFile struct {
	body    io.ReadSeeker
	size    int64
	sha256  string
	release func()
}

func stageEntry(ctx context.Context, e archiveEntry) (*stagedFile, error) {
	h := sha256.New()
	if e.section != nil {
		body := e.section()
		if _, err := io.Copy(h, body); err != nil {
			return nil, err
		}
		if _, err := body.Seek(0, io.SeekStart); err != nil {
			return nil, err
		}
		return &stagedFile{body, body.Size(), hex.EncodeToString(h.Sum(nil)), func() {}}, nil
	}

	inMemory := e.size <= stageMemMax
	if inMemory {
		if err := stageMem.Acquire(ctx, e.size); err != nil {
			return nil, err
		}
	}
	ok := false
	release := func() {
		if inMemory {
			stageMem.Release(e.size)
		}
	}
	defer func() {
		if !ok {
			release()
		}
	}()

	rc, err := e.open()
	if err != nil {
		return nil, err
	}
	defer rc.Close()
	src := io.TeeReader(io.LimitReader(rc, e.size+1), h) // the declared size is the client's word

	var body io.ReadSeeker
	var n int64
	if inMemory {
		buf := bytes.NewBuffer(make([]byte, 0, e.size+bytes.MinRead))
		n, err = buf.ReadFrom(src)
		body = bytes.NewReader(buf.Bytes())
	} else {
		f, terr := tempFile()
		if terr != nil {
			return nil, terr
		}
		release = func() { _ = f.Close() }
		n, err = io.Copy(f, src)
		if err == nil {
			_, err = f.Seek(0, io.SeekStart)
		}
		body = f
	}
	if err == nil && n > e.size {
		err = errEntrySize
	}
	if err != nil {
		return nil, err
	}
	ok = true
	return &stagedFile{body, n, hex.EncodeToString(h.Sum(nil)), release}, nil
}
