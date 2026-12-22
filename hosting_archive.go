// Hosting archive intake: one entry point (openArchive) turns an uploaded zip / 7z / rar / tar(.gz)
// into a flat file list, so the R2 upload path doesn't care about the format. Authors pack games
// with 7-Zip, WinRAR, macOS Finder – each with its own defaults – and every failure here must read
// as an instruction a non-technical author can follow.
//
// Memory: LZMA2 / PPMd / RAR / Zstd decoders allocate the dictionary the archive DECLARES (7-Zip
// Ultra can declare 1.5 GB). Every such decoder is capped at archiveMaxDict and by the unpacked size,
// and archives that need one are unpacked one at a time (archiveHeavySem) into a disk spool
// (hosting_spool.go). Plain zips are read in place, file by file.
package main

import (
	"archive/tar"
	"archive/zip"
	"bufio"
	"bytes"
	"compress/bzip2"
	"compress/gzip"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"path"
	"runtime/debug"
	"sort"
	"strings"
	"time"

	"github.com/bodgit/sevenzip"
	"github.com/klauspost/compress/zstd"
	"github.com/nwaples/rardecode/v2"
	"github.com/stangelandcl/ppmd"
	"github.com/ulikunitz/xz/lzma"
)

const (
	archiveMaxDict     = 256 << 20
	archiveHeavyWait   = 90 * time.Second
	archiveListedFiles = 5
)

// One heavy (non-zip) unpack at a time; the rest wait up to archiveHeavyWait.
var archiveHeavySem = make(chan struct{}, 1)

// userError is an upload failure whose text goes to the author as is.
type userError struct{ msg string }

func (e *userError) Error() string { return e.msg }

func userErrf(format string, a ...any) error { return &userError{msg: fmt.Sprintf(format, a...)} }

type archiveDictError struct{ size int64 }

func (e *archiveDictError) Error() string {
	return fmt.Sprintf("dictionary %d MB exceeds %d MB", e.size>>20, archiveMaxDict>>20)
}

type archiveEntry struct {
	name string // slash path as stored in the archive
	size int64  // declared uncompressed size (zip) or actual (unpacked formats)
	open func() (io.ReadCloser, error)
	// Set when the file is already unpacked to the spool: seekable, no copy needed.
	section func() *io.SectionReader
}

const repackHint = `Re-pack the game folder as a regular ZIP (in 7-Zip: "Add to archive" → Archive format "zip", Compression method "Deflate") and upload again.`

// ── format detection ─────────────────────────────────────────────────────────

func archiveKind(data []byte) string {
	switch {
	case bytes.HasPrefix(data, []byte("PK\x03\x04")), bytes.HasPrefix(data, []byte("PK\x05\x06")):
		return "zip"
	case bytes.HasPrefix(data, []byte("PK\x07\x08")):
		return "zip-split"
	case bytes.HasPrefix(data, []byte("7z\xBC\xAF\x27\x1C")):
		return "7z"
	case bytes.HasPrefix(data, []byte("Rar!\x1A\x07")):
		return "rar"
	case bytes.HasPrefix(data, []byte{0x1f, 0x8b}):
		return "gzip"
	case bytes.HasPrefix(data, []byte{0xFD, '7', 'z', 'X', 'Z', 0x00}):
		return "xz"
	case bytes.HasPrefix(data, []byte("BZh")):
		return "bzip2"
	case len(data) > 262 && string(data[257:262]) == "ustar":
		return "tar"
	}
	return ""
}

// openArchive lists the files of an uploaded archive. sizeLimit caps the unpacked total for spooled
// formats (a plain zip is streamed later and checked against declared sizes). src must outlive the
// entries; call release when done with them.
func openArchive(src io.ReaderAt, size, sizeLimit int64) (entries []archiveEntry, release func(), err error) {
	release = func() {}
	head := make([]byte, 512)
	n, err := src.ReadAt(head, 0)
	if err != nil && err != io.EOF {
		return nil, release, err
	}
	kind := archiveKind(head[:n])
	var zipFiles []archiveEntry
	switch kind {
	case "zip":
		var heavy bool
		if zipFiles, heavy, err = openZipEntries(src, size); err != nil || !heavy {
			return zipFiles, release, err
		}
	case "zip-split":
		return nil, release, userErrf("This is one part of a split ZIP (.z01, .z02 …). Pack the whole game into a single archive and upload that.")
	case "xz", "bzip2":
		return nil, release, userErrf("This file is a .%s archive, which hosting can't open. Upload the game as .zip, .7z, .rar or .tar.gz instead.", kind)
	case "":
		return nil, release, userErrf("This file doesn't look like an archive we can open. Upload your game folder packed as .zip, .7z, .rar or .tar.gz (with index.html inside).")
	}

	select {
	case archiveHeavySem <- struct{}{}:
	case <-time.After(archiveHeavyWait):
		return nil, release, userErrf("The server is busy unpacking another archive. Please try again in a minute (or upload a .zip, which skips this queue).")
	}
	defer func() {
		debug.FreeOSMemory() // hand the decoder's dictionary back before the next archive starts
		<-archiveHeavySem
	}()

	sp, err := newSpool(sizeLimit)
	if err != nil {
		return nil, release, fmt.Errorf("could not create a temp file: %w", err)
	}
	stream := io.NewSectionReader(src, 0, size)
	switch kind {
	case "zip":
		entries, err = spoolZip(zipFiles, sp)
	case "7z":
		entries, err = unpack7z(src, size, sizeLimit, sp)
	case "rar":
		entries, err = unpackRar(stream, sp)
	case "gzip":
		gz, gerr := gzip.NewReader(bufio.NewReader(stream))
		if gerr != nil {
			err = userErrf("The .gz file seems damaged. %s", repackHint)
			break
		}
		defer gz.Close()
		entries, err = unpackTar(gz, sp, true)
	default: // tar
		entries, err = unpackTar(bufio.NewReader(stream), sp, false)
	}
	if err != nil {
		sp.close()
		return nil, release, err
	}
	return entries, sp.close, nil
}

// ── zip ──────────────────────────────────────────────────────────────────────

// openZipEntries: heavy = some file needs a decoder with a big dictionary (LZMA, Zstd), so the files
// must not be decoded in parallel.
func openZipEntries(src io.ReaderAt, size int64) (out []archiveEntry, heavy bool, err error) {
	zr, err := zip.NewReader(src, size)
	if err != nil {
		return nil, false, userErrf("The ZIP file seems damaged or incomplete (maybe the download/upload was cut off). %s", repackHint)
	}
	registerZipDecompressors(zr)
	out = make([]archiveEntry, 0, len(zr.File))
	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}
		if f.Flags&0x1 != 0 {
			return nil, false, userErrf("This archive is password-protected. Re-pack it without a password and upload again.")
		}
		if name, ok := zipMethodNames[f.Method]; ok {
			return nil, false, userErrf("This ZIP uses the %s compression method, which hosting can't unpack. %s", name, repackHint)
		}
		if f.UncompressedSize64 > 1<<40 {
			return nil, false, tooBigUnpacked(f.Name)
		}
		if f.Method == zipLZMA || f.Method == zipZstd {
			heavy = true
		}
		out = append(out, archiveEntry{name: f.Name, size: int64(f.UncompressedSize64), open: f.Open})
	}
	return out, heavy, nil
}

const (
	zipLZMA = 14
	zipZstd = 93
)

func spoolZip(files []archiveEntry, sp *spool) ([]archiveEntry, error) {
	out := make([]archiveEntry, 0, len(files))
	for _, f := range files {
		rc, err := f.open()
		if err != nil {
			return nil, explainUnpackErr(err, f.name, "zip")
		}
		e, err := sp.add(rc, f.name)
		rc.Close()
		if err != nil {
			return nil, explainUnpackErr(err, f.name, "zip")
		}
		out = append(out, e)
	}
	return out, nil
}

// Methods we know by name but can't decode; anything else unknown surfaces as a generic error.
var zipMethodNames = map[uint16]string{
	9: "Deflate64", 95: "XZ", 96: "JPEG", 97: "WavPack", 98: "PPMd", 99: "AES-encrypted",
}

func registerZipDecompressors(zr *zip.Reader) {
	zr.RegisterDecompressor(12, func(r io.Reader) io.ReadCloser { return io.NopCloser(bzip2.NewReader(r)) })
	zr.RegisterDecompressor(zipLZMA, zipLZMAReader)
	zr.RegisterDecompressor(zipZstd, func(r io.Reader) io.ReadCloser {
		d, err := newCappedZstd(r)
		if err != nil {
			return errReadCloser{err}
		}
		return d.IOReadCloser()
	})
}

// zipLZMAReader: ZIP method 14 = 2-byte version, 2-byte props size, LZMA props, raw stream. The
// size is not in the stream: give "unknown" and rely on the EOS marker / zip's own size+CRC check.
func zipLZMAReader(r io.Reader) io.ReadCloser {
	var hdr [4]byte
	if _, err := io.ReadFull(r, hdr[:]); err != nil {
		return errReadCloser{err}
	}
	psize := int(binary.LittleEndian.Uint16(hdr[2:]))
	if psize != 5 {
		return errReadCloser{fmt.Errorf("zip lzma: props size %d", psize)}
	}
	props := make([]byte, 5, 13)
	if _, err := io.ReadFull(r, props); err != nil {
		return errReadCloser{err}
	}
	props = append(props, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF)
	lr, err := newCappedLZMA(io.MultiReader(bytes.NewReader(props), r))
	if err != nil {
		return errReadCloser{err}
	}
	return io.NopCloser(eofTolerant{lr})
}

// eofTolerant: without an EOS marker the LZMA decoder hits the end of input mid-stream; zip already
// stops at the declared size and verifies CRC, so truncation can't pass silently.
type eofTolerant struct{ r io.Reader }

func (t eofTolerant) Read(p []byte) (int, error) {
	n, err := t.r.Read(p)
	if errors.Is(err, io.ErrUnexpectedEOF) {
		err = io.EOF
	}
	return n, err
}

type errReadCloser struct{ err error }

func (e errReadCloser) Read([]byte) (int, error) { return 0, e.err }
func (e errReadCloser) Close() error             { return nil }

// ── capped decoders (shared by zip and 7z) ───────────────────────────────────

func newCappedLZMA(r io.Reader) (io.Reader, error) {
	// Buffered: the range decoder pulls single bytes.
	lr, err := lzma.ReaderConfig{DictCap: archiveMaxDict}.NewReader(bufio.NewReader(r))
	var de *lzma.ErrDictSize
	if errors.As(err, &de) {
		return nil, &archiveDictError{size: int64(de.HeaderDictSize)}
	}
	return lr, err
}

func newCappedZstd(r io.Reader) (*zstd.Decoder, error) {
	return zstd.NewReader(r,
		zstd.WithDecoderConcurrency(1),
		zstd.WithDecoderMaxMemory(archiveMaxDict),
		zstd.WithDecoderMaxWindow(archiveMaxDict))
}

type closeWith struct {
	io.Reader
	c io.Closer
}

func (c closeWith) Close() error { return c.c.Close() }

func init() {
	// Override bodgit/sevenzip's LZMA, LZMA2, PPMd and Zstd decoders with dictionary-capped ones.
	sevenzip.RegisterDecompressor([]byte{0x03, 0x01, 0x01}, func(p []byte, size uint64, rs []io.ReadCloser) (io.ReadCloser, error) {
		if len(rs) != 1 || len(p) != 5 {
			return nil, errors.New("7z lzma: bad props")
		}
		hdr := make([]byte, 13)
		copy(hdr, p)
		dict := clampDict(int64(binary.LittleEndian.Uint32(p[1:])), size)
		binary.LittleEndian.PutUint32(hdr[1:], uint32(dict)) //nolint:gosec
		binary.LittleEndian.PutUint64(hdr[5:], size)
		lr, err := newCappedLZMA(io.MultiReader(bytes.NewReader(hdr), rs[0]))
		if err != nil {
			return nil, err
		}
		return closeWith{lr, rs[0]}, nil
	})
	sevenzip.RegisterDecompressor([]byte{0x21}, sevenZipLZMA2)
	sevenzip.RegisterDecompressor([]byte{0x03, 0x04, 0x01}, func(p []byte, size uint64, rs []io.ReadCloser) (io.ReadCloser, error) {
		if len(rs) != 1 || len(p) != 5 {
			return nil, errors.New("7z ppmd: bad props")
		}
		mem := int64(binary.LittleEndian.Uint32(p[1:]))
		if mem > archiveMaxDict {
			return nil, &archiveDictError{size: mem}
		}
		pr, err := ppmd.NewH7zReader(rs[0], int(p[0]), int(mem), int(size)) //nolint:gosec
		if err != nil {
			return nil, err
		}
		return closeWith{&pr, rs[0]}, nil
	})
	sevenzip.RegisterDecompressor([]byte{0x04, 0xf7, 0x11, 0x01}, func(_ []byte, _ uint64, rs []io.ReadCloser) (io.ReadCloser, error) {
		if len(rs) != 1 {
			return nil, errors.New("7z zstd: bad readers")
		}
		d, err := newCappedZstd(rs[0])
		if err != nil {
			return nil, err
		}
		return closeWith{d, closerFunc(func() error { d.Close(); return rs[0].Close() })}, nil
	})
}

// clampDict: a match can't reach further back than the start of the data, so a dictionary bigger than
// the unpacked size is wasted memory (7-Zip Ultra declares 64 MB+ for a 5 MB game).
func clampDict(dict int64, unpacked uint64) int64 {
	if unpacked < uint64(dict) { //nolint:gosec
		dict = max(int64(unpacked), lzma.MinDictCap) //nolint:gosec
	}
	return dict
}

// sevenZipLZMA2: LZMA2 (7-Zip's default method) allocates the whole dictionary up front.
func sevenZipLZMA2(p []byte, size uint64, rs []io.ReadCloser) (io.ReadCloser, error) {
	if len(rs) != 1 || len(p) != 1 || p[0] > 40 {
		return nil, errors.New("7z lzma2: bad props")
	}
	dict := clampDict(int64(2|(int(p[0])&1))<<(p[0]/2+11), size)
	if dict > archiveMaxDict {
		return nil, &archiveDictError{size: dict}
	}
	lr, err := lzma.Reader2Config{DictCap: int(dict)}.NewReader2(rs[0])
	if err != nil {
		return nil, err
	}
	return closeWith{lr, rs[0]}, nil
}

type closerFunc func() error

func (f closerFunc) Close() error { return f() }

// ── unpacked formats (7z / rar / tar) ────────────────────────────────────────

func tooBigUnpacked(name string) error {
	return userErrf("The game is too big once unpacked (over the limit while reading %s).", path.Base(name))
}

func unpack7z(src io.ReaderAt, size, sizeLimit int64, sp *spool) ([]archiveEntry, error) {
	zr, err := sevenzip.NewReader(src, size)
	if err != nil {
		return nil, explainUnpackErr(err, "", "7z")
	}
	var out []archiveEntry
	// Files in archive order: solid blocks decode front to back, random order would re-decode.
	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}
		if f.UncompressedSize > uint64(sizeLimit) {
			return nil, userErrf("The game is too big once unpacked (%s alone is %d MB).", path.Base(f.Name), f.UncompressedSize>>20)
		}
		rc, err := f.Open()
		if err != nil {
			return nil, explainUnpackErr(err, f.Name, "7z")
		}
		e, err := sp.add(rc, f.Name)
		rc.Close()
		if err != nil {
			return nil, explainUnpackErr(err, f.Name, "7z")
		}
		out = append(out, e)
	}
	return out, nil
}

func unpackRar(r io.Reader, sp *spool) ([]archiveEntry, error) {
	rr, err := rardecode.NewReader(r, rardecode.MaxDictionarySize(archiveMaxDict))
	if err != nil {
		return nil, explainUnpackErr(err, "", "rar")
	}
	var out []archiveEntry
	for {
		h, err := rr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, explainUnpackErr(err, "", "rar")
		}
		if h.IsDir || h.LinkType != 0 {
			continue
		}
		e, err := sp.add(rr, h.Name)
		if err != nil {
			return nil, explainUnpackErr(err, h.Name, "rar")
		}
		out = append(out, e)
	}
	return out, nil
}

func unpackTar(r io.Reader, sp *spool, gz bool) ([]archiveEntry, error) {
	label := "tar"
	if gz {
		label = "tar.gz"
	}
	tr := tar.NewReader(r)
	var out []archiveEntry
	for {
		h, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			if gz && len(out) == 0 {
				return nil, userErrf("This .gz file doesn't contain a tar archive. Upload the game folder as .zip, .7z, .rar or .tar.gz.")
			}
			return nil, explainUnpackErr(err, "", label)
		}
		if h.Typeflag != tar.TypeReg && h.Typeflag != tar.TypeRegA { //nolint:staticcheck
			continue
		}
		e, err := sp.add(tr, h.Name)
		if err != nil {
			return nil, explainUnpackErr(err, h.Name, label)
		}
		out = append(out, e)
	}
	return out, nil
}

// explainUnpackErr turns a decoder error into a sentence for the author.
func explainUnpackErr(err error, name, kind string) error {
	var ue *userError
	if errors.As(err, &ue) {
		return err
	}
	var de *archiveDictError
	if errors.As(err, &de) {
		return userErrf("This archive was packed with a very large dictionary (%d MB; the limit is %d MB). Re-pack it with normal settings (in 7-Zip: Compression level \"Normal\"), or as a ZIP.",
			de.size>>20, archiveMaxDict>>20)
	}
	var re sevenzip.ReadError
	if errors.As(err, &re) && re.Encrypted {
		return userErrf("This archive is password-protected. Re-pack it without a password and upload again.")
	}
	var rep *sevenzip.ReadError
	if errors.As(err, &rep) && rep.Encrypted {
		return userErrf("This archive is password-protected. Re-pack it without a password and upload again.")
	}
	switch {
	case errors.Is(err, rardecode.ErrArchiveEncrypted), errors.Is(err, rardecode.ErrArchivedFileEncrypted),
		errors.Is(err, rardecode.ErrBadPassword):
		return userErrf("This archive is password-protected. Re-pack it without a password and upload again.")
	case errors.Is(err, rardecode.ErrMultiVolume):
		return userErrf("This is one part of a multi-part RAR (.part1.rar, .part2.rar …). Pack the whole game into a single archive and upload that.")
	case errors.Is(err, rardecode.ErrDictionaryTooLarge):
		return userErrf("This RAR was packed with a very large dictionary (the limit is %d MB). Re-pack it with normal settings, or as a ZIP.", archiveMaxDict>>20)
	case errors.Is(err, zip.ErrAlgorithm):
		return userErrf("This archive uses a compression method hosting can't unpack. %s", repackHint)
	}
	if strings.Contains(strings.ToLower(err.Error()), "unsupported compression") ||
		strings.Contains(strings.ToLower(err.Error()), "unsupported method") {
		return userErrf("This %s uses a compression method hosting can't unpack. %s", kind, repackHint)
	}
	where := ""
	if name != "" {
		where = fmt.Sprintf(" (it broke while unpacking %s)", path.Base(name))
	}
	return userErrf("The %s archive seems damaged or incomplete%s. Try packing it again and re-uploading. %s", kind, where, repackHint)
}

// ── shared validation ────────────────────────────────────────────────────────

// isJunkPath: OS clutter that rides along when a folder is zipped. Skipped silently: before, a
// single Thumbs.db failed the whole upload and a __MACOSX/ folder broke the common-prefix strip
// ("archive must contain index.html" on a valid Mac zip).
func isJunkPath(name string) bool {
	for _, seg := range strings.Split(name, "/") {
		switch strings.ToLower(seg) {
		case "__macosx", ".git", ".svn", ".idea", ".vscode":
			return true
		}
	}
	base := path.Base(name)
	switch strings.ToLower(base) {
	case ".ds_store", "thumbs.db", "ehthumbs.db", "desktop.ini", ".gitignore", ".gitattributes":
		return true
	}
	return strings.HasPrefix(base, "._") || strings.HasPrefix(base, "~$")
}

// hasDotDotSegment: "../x" is traversal, "wait...what.png" is a normal file name.
func hasDotDotSegment(p string) bool {
	for _, seg := range strings.Split(p, "/") {
		if seg == ".." {
			return true
		}
	}
	return false
}

type preparedFile struct {
	name  string // final path under the game root
	entry archiveEntry
}

// prepareEntries drops junk, optionally strips one shared top folder, validates paths/types/sizes.
func prepareEntries(entries []archiveEntry, stripPrefix, requireIndex bool, sizeLimit int64) ([]preparedFile, int64, error) {
	var kept []archiveEntry
	for _, e := range entries {
		n := strings.TrimPrefix(strings.ReplaceAll(e.name, "\\", "/"), "./")
		if n == "" || strings.HasSuffix(n, "/") || isJunkPath(n) {
			continue
		}
		e.name = n
		kept = append(kept, e)
	}
	if len(kept) == 0 {
		return nil, 0, userErrf("The archive is empty – no game files inside.")
	}

	cp := ""
	if stripPrefix {
		cp = commonTopFolder(kept)
	}

	var out []preparedFile
	var bad []string
	var total int64
	hasIndex := false
	for _, e := range kept {
		name := path.Clean(strings.TrimPrefix(e.name, cp))
		if name == "." || name == "" {
			continue
		}
		if hasDotDotSegment(name) || strings.HasPrefix(name, "/") {
			return nil, 0, userErrf("The archive contains an unsafe path (%s). Re-pack the game folder itself.", name)
		}
		ext := strings.ToLower(path.Ext(name))
		if !allowedExtensions[ext] {
			bad = append(bad, name)
			continue
		}
		total += e.size
		if total > sizeLimit {
			return nil, 0, userErrf("The game is too big once unpacked (limit %d MB). Images are usually the culprit – try compressing them (e.g. to AVIF or WebP).", sizeLimit>>20)
		}
		if name == "index.html" {
			hasIndex = true
		}
		out = append(out, preparedFile{name: name, entry: e})
	}
	if len(bad) > 0 {
		sort.Strings(bad)
		shown := bad
		more := ""
		if len(bad) > archiveListedFiles {
			shown = bad[:archiveListedFiles]
			more = fmt.Sprintf(" and %d more", len(bad)-archiveListedFiles)
		}
		return nil, 0, userErrf("These files can't be hosted: %s%s. Allowed: web files (html, css, js, json, wasm), images (png, jpg, gif, webp, avif, svg), audio (mp3, ogg, wav, m4a, aac, opus, flac), video (mp4, webm), fonts and txt. Remove them and re-pack.",
			strings.Join(shown, ", "), more)
	}
	if len(out) > maxFiles {
		return nil, 0, userErrf("Too many files in the archive (%d, max %d).", len(out), maxFiles)
	}
	if requireIndex && !hasIndex {
		return nil, 0, missingIndexErr(out)
	}
	return out, total, nil
}

func commonTopFolder(entries []archiveEntry) string {
	prefix := ""
	for i, e := range entries {
		parts := strings.SplitN(e.name, "/", 2)
		if len(parts) < 2 {
			return ""
		}
		if i == 0 {
			prefix = parts[0]
		} else if parts[0] != prefix {
			return ""
		}
	}
	if prefix == "" {
		return ""
	}
	return prefix + "/"
}

func missingIndexErr(files []preparedFile) error {
	var found []string
	for _, f := range files {
		if strings.EqualFold(path.Base(f.name), "index.html") {
			found = append(found, f.name)
		}
	}
	if len(found) > 0 {
		sort.Slice(found, func(i, j int) bool { return len(found[i]) < len(found[j]) })
		return userErrf("index.html must be at the top of the archive, but it's at %q. Pack the contents of the folder %q (or that folder itself) instead.",
			found[0], path.Dir(found[0]))
	}
	for _, f := range files {
		if strings.EqualFold(path.Ext(f.name), ".html") || strings.EqualFold(path.Ext(f.name), ".htm") {
			return userErrf("No index.html in the archive. The game's start page must be called index.html – rename %q to index.html and re-pack.", path.Base(f.name))
		}
	}
	return userErrf("No index.html in the archive. Hosting needs the game's web files (index.html plus its images/scripts), not a document or image pack.")
}
