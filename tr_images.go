package main

// Translation desk picture fixes: a coordinator / trusted proofreader accepts a replacement for a game
// picture (usually from a minor_image report), removes the picture or cuts the option. The decisions
// live in R2 next to the project files (<key>/images.json, no PB schema); replacement files are the
// desk's own uploads (<key>/img/<name>). The desk shows them live in the game (tr_shim.js
// {kind:'images'}), the tr_publish worker writes them into the published project.json
// ("tr-img/<name>" or "" or the option removed) and trPublishDone copies the files into the slot.

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

const trImgRef = "tr-img:" // comment text / images.json reference to a desk upload

type trImageFix struct {
	Img     string `json:"img,omitempty"`    // tr-img:<name> — the replacement
	Remove  bool   `json:"remove,omitempty"` // no picture at all
	Cut     bool   `json:"cut,omitempty"`    // drop the whole option on publish
	Note    string `json:"note,omitempty"`
	Comment string `json:"comment,omitempty"` // the report it came from
	By      string `json:"by"`
	At      string `json:"at"`
}

// Rows, options and addons: r.<id>, r.<id>/o.<id>, r.<id>/o.<id>/a<n> (k. for the backpack).
var trImgTargetRe = regexp.MustCompile(`^[rk]\.[^#/\s]{1,80}(/o\.[^#/\s]{1,80}(/a\d{1,3})?)?$`)

func trImagesPath(key string) string { return key + "/images.json" }

// Cached like keep.json (every project state carries the fixes). The map is shared: copy to change.
var trImagesCache sync.Map // project key → map[string]trImageFix

func trLoadImageFixes(store trStore, key string) map[string]trImageFix {
	if v, ok := trImagesCache.Load(key); ok {
		return v.(map[string]trImageFix)
	}
	out := map[string]trImageFix{}
	if data, err := store.get(trImagesPath(key)); err == nil {
		_ = json.Unmarshal(data, &out)
	}
	trImagesCache.Store(key, out)
	return out
}

func trSaveImageFixes(store trStore, key string, m map[string]trImageFix) error {
	data, err := json.Marshal(m)
	if err != nil {
		return err
	}
	if err := store.put(trImagesPath(key), data); err != nil {
		return err
	}
	trImagesCache.Store(key, m)
	return nil
}

// trTargetKnown: the container (or something inside it) has a text unit, i.e. it exists in this game.
func trTargetKnown(p *trProject, target string) bool {
	for _, u := range p.src.Units {
		if strings.HasPrefix(u.U, target+"#") || strings.HasPrefix(u.U, target+"/") {
			return true
		}
	}
	return false
}

// trStoreImage checks the bytes are a picture and stores them as a desk upload → its name.
func trStoreImage(store trStore, key string, data []byte) (string, error) {
	if len(data) == 0 || len(data) > trMaxImageBytes {
		return "", errors.New("picture is too big (up to 8 MB)")
	}
	ext, ok := trImageExt[http.DetectContentType(data)]
	if !ok {
		return "", errors.New("png, jpeg, webp or gif only")
	}
	name := "img-" + trSha1Hex(data)[:16] + ext
	if err := store.putBlob(key+"/img/"+name, data, trImageType[ext]); err != nil {
		return "", fmt.Errorf("upload failed: %w", err)
	}
	return name, nil
}

// trFetchImage copies a linked picture into the desk store, so a published game never hotlinks.
// Trusted+ only (the caller checks); http(s) only, size- and type-checked.
func trFetchImage(store trStore, key, link string) (string, error) {
	if !strings.HasPrefix(link, "https://") && !strings.HasPrefix(link, "http://") {
		return "", errors.New("the link must be http(s)")
	}
	resp, err := publicHTTPClient(20 * time.Second).Get(link)
	if err != nil {
		if errors.Is(err, errPrivateAddr) {
			return "", errors.New("this link points into a private network")
		}
		return "", errors.New("could not download the picture")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("the picture link answered %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, trMaxImageBytes+1))
	if err != nil {
		return "", errors.New("could not download the picture")
	}
	return trStoreImage(store, key, data)
}

// trCopyFixImages puts the accepted replacements into the published slot as tr-img/<name>.
func trCopyFixImages(store trStore, key, dstPrefix string) (int, int64, error) {
	fixes := trLoadImageFixes(store, key)
	done := map[string]bool{}
	var n int
	var size int64
	for _, f := range fixes {
		name := strings.TrimPrefix(f.Img, trImgRef)
		if f.Img == "" || f.Cut || f.Remove || done[name] {
			continue
		}
		done[name] = true
		m := trImageNameRe.FindStringSubmatch(name)
		if m == nil {
			return n, size, fmt.Errorf("bad picture name %q", name)
		}
		data, err := store.get(key + "/img/" + name)
		if err != nil {
			return n, size, fmt.Errorf("picture %s is gone", name)
		}
		if _, err := hostingR2.PutObject(context.TODO(), &s3.PutObjectInput{
			Bucket: aws.String(hostingBucket), Key: aws.String(dstPrefix + "tr-img/" + name),
			Body: strings.NewReader(string(data)), ContentType: aws.String(trImageType[m[1]]),
		}); err != nil {
			return n, size, fmt.Errorf("put %s: %w", name, err)
		}
		n++
		size += int64(len(data))
	}
	return n, size, nil
}

func trSha1Hex(data []byte) string {
	sum := sha1.Sum(data)
	return hex.EncodeToString(sum[:])
}
