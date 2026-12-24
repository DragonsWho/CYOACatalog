package main

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/types"
)

type cpBench struct {
	t   *testing.T
	app *tests.TestApp
	mux http.Handler
}

func cpTestApp(t *testing.T) (*cpBench, *core.Record, *core.Record) {
	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Cleanup)
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatal(err)
	}
	users.Fields.Add(&core.NumberField{Name: "hosting_max_games"}, &core.NumberField{Name: "hosting_max_upload_mb"})
	if err := app.Save(users); err != nil {
		t.Fatal(err)
	}
	col := core.NewBaseCollection(cpCol)
	col.Fields.Add(&core.RelationField{Name: "user", CollectionId: users.Id, MaxSelect: 1, CascadeDelete: true},
		&core.TextField{Name: "game"}, &core.TextField{Name: "name"}, &core.NumberField{Name: "rev"},
		&core.NumberField{Name: "rows"}, &core.NumberField{Name: "cards"}, &core.JSONField{Name: "colors"},
		&core.NumberField{Name: "bytes"}, &core.DateField{Name: "saved"}, &core.DateField{Name: "warned"},
		&core.FileField{Name: "files", MaxSelect: 10, MaxSize: 25 << 20, Protected: true},
		&core.JSONField{Name: "versions", MaxSize: 2 << 20})
	col.AddIndex("idx_cp_ug", true, "user, game", "")
	pics := core.NewBaseCollection(cpPicsCol)
	pics.Fields.Add(&core.RelationField{Name: "user", CollectionId: users.Id, MaxSelect: 1, CascadeDelete: true},
		&core.TextField{Name: "hash"}, &core.NumberField{Name: "size"},
		&core.FileField{Name: "file", MaxSelect: 1, MaxSize: 5 << 20, Protected: true},
		&core.AutodateField{Name: "created", OnCreate: true})
	pics.AddIndex("idx_cpp_uh", true, "user, hash", "")
	for _, c := range []*core.Collection{col, pics} {
		if err := app.Save(c); err != nil {
			t.Fatal(err)
		}
	}
	user := func(name string) *core.Record {
		u := core.NewRecord(users)
		u.Set("email", name+"@example.com")
		u.Set("name", name)
		u.SetPassword("12345678")
		if err := app.Save(u); err != nil {
			t.Fatal(err)
		}
		return u
	}
	a, b := user("ann"), user("bob")
	registerCyoaProjects(app)
	return &cpBench{t, app, rwMux(t, app)}, a, b
}

func (b *cpBench) do(method, path, key, kind string, body []byte) (int, []byte) {
	req := httptest.NewRequest(method, "/api/custom/cyoa-projects"+path, bytes.NewReader(body))
	if kind != "" {
		req.Header.Set("Content-Type", kind)
	}
	req.Header.Set("Authorization", "Bearer "+key)
	rec := httptest.NewRecorder()
	b.mux.ServeHTTP(rec, req)
	return rec.Code, rec.Body.Bytes()
}

func (b *cpBench) save(key, game string, meta cpMeta, doc string) (int, map[string]any) {
	var z, form bytes.Buffer
	gz := gzip.NewWriter(&z)
	_, _ = gz.Write([]byte(doc))
	gz.Close()
	w := multipart.NewWriter(&form)
	m, _ := json.Marshal(meta)
	_ = w.WriteField("meta", string(m))
	f, _ := w.CreateFormFile("project", "project.gz")
	_, _ = f.Write(z.Bytes())
	w.Close()
	code, out := b.do("POST", "/game/"+game, key, w.FormDataContentType(), form.Bytes())
	var res map[string]any
	_ = json.Unmarshal(out, &res)
	return code, res
}

func (b *cpBench) put(key string, pics map[string][]byte) map[string]string {
	b.t.Helper()
	var form bytes.Buffer
	w := multipart.NewWriter(&form)
	for h, data := range pics {
		f, _ := w.CreateFormFile("pic", h)
		_, _ = f.Write(data)
	}
	w.Close()
	code, out := b.do("POST", "/pics/put", key, w.FormDataContentType(), form.Bytes())
	var res struct{ Refused map[string]string }
	if json.Unmarshal(out, &res); code != 200 {
		b.t.Fatalf("put: %d %s", code, out)
	}
	return res.Refused
}

// Saves come at least cpMinGap apart: moves the last one into the past.
func (b *cpBench) wait(user *core.Record, game string, by time.Duration) {
	rec := cpFind(b.app, user.Id, game)
	v := cpVersionsOf(rec)
	for i := range v {
		v[i].Time -= by.Milliseconds()
	}
	rec.Set("versions", v)
	if err := b.app.Save(rec); err != nil {
		b.t.Fatal(err)
	}
}

func cpPic(head string, size int) (string, []byte) {
	data := append([]byte(head), bytes.Repeat([]byte{7}, size)...)
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:16]), data
}

const (
	avifHead = "\x00\x00\x00\x20ftypavif"
	pngHead  = "\x89PNG\r\n\x1a\n"
	cpGame   = "0b8f7c1e-1111-4222-8333-444455556666"
)

func cpKeyFor(t *testing.T, u *core.Record) string {
	key, err := cpNewKey(u)
	if err != nil {
		t.Fatal(err)
	}
	return key
}

// The editor is connected by the cookie of the forum sign-in, and only the editor is.
func TestCyoaProjectsSilentKey(t *testing.T) {
	b, ann, _ := cpTestApp(t)
	site, _ := ann.NewAuthToken()
	ask := func(origin string, cookies ...string) *httptest.ResponseRecorder {
		req := httptest.NewRequest("POST", "/oauth2/editor-key", nil)
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
		for _, c := range cookies {
			req.Header.Add("Cookie", c)
		}
		rec := httptest.NewRecorder()
		b.mux.ServeHTTP(rec, req)
		return rec
	}
	brew := cpOrigins()[0]
	for _, from := range []string{"", "https://evil.cyoa.cafe", "https://cyoa.cafe.evil.com", "null"} {
		if rec := ask(from, "pb_auth="+site); rec.Code != 403 || strings.Contains(rec.Body.String(), "key") || rec.Header().Get("Access-Control-Allow-Credentials") != "" {
			t.Fatalf("%q: %d %s %v", from, rec.Code, rec.Body, rec.Header())
		}
	}
	rec := ask(brew, "pb_auth="+site)
	var got struct{ Key, Name, User string }
	if json.Unmarshal(rec.Body.Bytes(), &got); rec.Code != 200 || got.Name != "ann" || got.User != ann.Id {
		t.Fatalf("signed in: %d %s", rec.Code, rec.Body)
	}
	if o := rec.Header().Values("Access-Control-Allow-Origin"); len(o) != 1 || o[0] != brew || rec.Header().Get("Access-Control-Allow-Credentials") != "true" {
		t.Fatalf("the browser would not show the answer: %v", rec.Header())
	}
	if c := rec.Header().Get("Set-Cookie"); !strings.HasPrefix(c, "pb_auth=") || !strings.Contains(c, "Path=/oauth2;") || !strings.Contains(c, "Secure") {
		t.Fatalf("cookie: %q", c)
	}
	if code, _ := b.do("GET", "", got.Key, "", nil); code != 200 {
		t.Fatalf("list with the key: %d", code)
	}
	for want, cookies := range map[string][]string{"sign_in": {"pb_auth=" + got.Key}, "signed_out": {"pb_out=1"}} {
		if rec := ask(brew, cookies...); rec.Code != 401 || !strings.Contains(rec.Body.String(), want) {
			t.Fatalf("%s: %d %s", want, rec.Code, rec.Body)
		}
	}
	ann.RefreshTokenKey()
	if err := b.app.Save(ann); err != nil {
		t.Fatal(err)
	}
	if rec := ask(brew, "pb_auth="+site); rec.Code != 401 {
		t.Fatalf("after a password change: %d", rec.Code)
	}
}

func TestCyoaProjectsKey(t *testing.T) {
	b, ann, _ := cpTestApp(t)
	site, _ := ann.NewAuthToken()
	origin := func(o string) []byte { return []byte(fmt.Sprintf(`{"origin":%q}`, o)) }
	if code, _ := b.do("POST", "/key", site, "application/json", origin("https://evil.cyoa.cafe")); code != 403 {
		t.Fatalf("a key for a foreign origin: %d", code)
	}
	for from, want := range map[string]int{cpOrigins()[0]: 200, "https://evil.cyoa.cafe": 403, "": 403} {
		if code, _ := b.do("GET", "/editor?origin="+from, "", "", nil); code != want {
			t.Fatalf("editor %q: %d, want %d", from, code, want)
		}
	}
	if code, _ := b.do("POST", "/key", "", "application/json", origin(cpOrigins()[0])); code != 401 {
		t.Fatalf("a key without signing in: %d", code)
	}
	code, out := b.do("POST", "/key", site, "application/json", origin(cpOrigins()[0]))
	var got struct{ Key, Origin, Name string }
	if json.Unmarshal(out, &got); code != 200 || got.Name != "ann" || got.Origin != cpOrigins()[0] {
		t.Fatalf("key: %d %s", code, out)
	}
	if code, _ := b.do("GET", "", got.Key, "", nil); code != 200 {
		t.Fatalf("list with the key: %d", code)
	}
	// The key is not a site session, and the site session is not a key.
	if rec, err := b.app.FindAuthRecordByToken(got.Key, core.TokenTypeAuth); err == nil {
		t.Fatalf("the key signs in as %s", rec.Id)
	}
	if _, err := b.app.FindAuthRecordByToken(got.Key); err == nil {
		t.Fatal("the key is some other token of the site")
	}
	if code, _ := b.do("POST", "/key", got.Key, "application/json", origin(cpOrigins()[0])); code != 401 {
		t.Fatalf("the key makes keys: %d", code)
	}
	if code, _ := b.do("GET", "", site, "", nil); code != 401 {
		t.Fatalf("the site token opens drafts: %d", code)
	}
	ann.RefreshTokenKey()
	if err := b.app.Save(ann); err != nil {
		t.Fatal(err)
	}
	if code, _ := b.do("GET", "", got.Key, "", nil); code != 401 {
		t.Fatalf("the key outlives a password change: %d", code)
	}
}

func TestCyoaProjectsRoundTrip(t *testing.T) {
	b, ann, bob := cpTestApp(t)
	key, other := cpKeyFor(t, ann), cpKeyFor(t, bob)
	h1, p1 := cpPic(avifHead, 9000)
	h2, p2 := cpPic("GIF89a", 5000)
	meta := cpMeta{Name: " My game ", Rows: 2, Cards: 5, Colors: []string{"#000", "#fff"}, Pics: []string{h1, h2, h1}}

	if code, res := b.save(key, cpGame, meta, "{}"); code != 422 || len(res["missing"].([]any)) != 2 {
		t.Fatalf("a project without its pictures: %d %v", code, res)
	}
	if refused := b.put(key, map[string][]byte{h1: p1, h2: p2}); len(refused) != 0 {
		t.Fatal(refused)
	}
	if refused := b.put(key, map[string][]byte{h1: p1}); len(refused) != 0 {
		t.Fatal("the same picture again", refused)
	}
	if n, _ := b.app.CountRecords(cpPicsCol); n != 2 {
		t.Fatalf("pictures stored: %d", n)
	}
	code, res := b.save(key, cpGame, meta, `{"rows":[]}`)
	if code != 200 || res["rev"].(float64) != 1 {
		t.Fatalf("save: %d %v", code, res)
	}
	if code, _ := b.save(key, cpGame, cpMeta{Base: 1, Pics: []string{h1}}, "{}"); code != 429 {
		t.Fatalf("two saves at once: %d", code)
	}

	code, out := b.do("GET", "", key, "", nil)
	if code != 200 || !strings.Contains(string(out), `"name":"My game"`) || !strings.Contains(string(out), `"history":true`) || !strings.Contains(string(out), `"cards":5`) || strings.Contains(string(out), h1) {
		t.Fatalf("list: %d %s", code, out)
	}
	code, out = b.do("GET", "/game/"+cpGame+"?rev=1", key, "", nil)
	gz, err := gzip.NewReader(bytes.NewReader(out))
	if code != 200 || err != nil {
		t.Fatalf("open: %d %v", code, err)
	}
	var doc bytes.Buffer
	_, _ = doc.ReadFrom(gz)
	if doc.String() != `{"rows":[]}` {
		t.Fatalf("project: %s", doc.String())
	}
	unknown := strings.Repeat("0", 32)
	code, out = b.do("POST", "/pics/get", key, "application/json", []byte(fmt.Sprintf(`{"hashes":[%q,%q,%q]}`, h1, unknown, h2)))
	if code != 200 {
		t.Fatalf("pictures: %d", code)
	}
	for _, want := range []struct {
		hash string
		data []byte
	}{{h1, p1}, {unknown, nil}, {h2, p2}} {
		n := int(binary.BigEndian.Uint32(out[32:36]))
		if string(out[:32]) != want.hash || !bytes.Equal(out[36:36+n], want.data) {
			t.Fatalf("picture %s: %s, %d bytes", want.hash, out[:32], n)
		}
		out = out[36+n:]
	}

	// Nothing of it is visible to somebody else.
	if _, out := b.do("GET", "", other, "", nil); !strings.Contains(string(out), `"projects":[]`) {
		t.Fatalf("bob's list: %s", out)
	}
	if code, _ := b.do("GET", "/game/"+cpGame+"?rev=1", other, "", nil); code != 404 {
		t.Fatalf("bob opens it: %d", code)
	}
	if _, out := b.do("POST", "/pics/get", other, "application/json", []byte(fmt.Sprintf(`{"hashes":[%q]}`, h1))); len(out) != 36 {
		t.Fatalf("bob gets the picture: %d bytes", len(out))
	}
	if code, _ := b.do("DELETE", "/game/"+cpGame, other, "", nil); code != 200 || cpFind(b.app, ann.Id, cpGame) == nil {
		t.Fatal("bob deleted it")
	}
}

func TestCyoaProjectsTwoDevicesAndVersions(t *testing.T) {
	b, ann, _ := cpTestApp(t)
	key := cpKeyFor(t, ann)
	h1, p1 := cpPic(avifHead, 100)
	h2, p2 := cpPic(avifHead, 200)
	b.put(key, map[string][]byte{h1: p1, h2: p2})
	step := func(base int, pics []string, by time.Duration, want int) {
		t.Helper()
		if cpFind(b.app, ann.Id, cpGame) != nil {
			b.wait(ann, cpGame, by)
		}
		if code, res := b.save(key, cpGame, cpMeta{Base: base, Pics: pics}, fmt.Sprint(base)); code != want {
			t.Fatalf("base %d: %d, want %d: %v", base, code, want, res)
		}
	}
	revs := func() (out []int) {
		for _, v := range cpVersionsOf(cpFind(b.app, ann.Id, cpGame)) {
			out = append(out, v.Rev)
		}
		return
	}
	step(0, []string{h1}, 0, 200)
	step(1, []string{h2}, time.Minute, 200)
	step(1, []string{h2}, time.Minute, 409) // the other device has not seen revision 2
	step(0, []string{h2}, time.Minute, 409)
	step(2, []string{h2}, time.Second*10, 200)
	for base := 3; base < 40; base++ {
		step(base, []string{h2}, 25*time.Hour, 200)
	}
	if got := len(revs()); got < 4 || got > cpMost {
		t.Fatal(got)
	}
	if n := len(cpFind(b.app, ann.Id, cpGame).GetStringSlice("files")); n != len(revs()) {
		t.Fatalf("files kept: %d", n)
	}
	// h1 belongs to no kept version any more; a fresh one is spared, it may be on its way into a save.
	cpSweep(b.app, ann.Id, time.Now().Add(-time.Hour))
	if n, _ := b.app.CountRecords(cpPicsCol); n != 2 {
		t.Fatalf("swept too early: %d", n)
	}
	cpSweep(b.app, ann.Id, time.Now().Add(time.Minute))
	if left, _ := cpSizes(b.app, ann.Id, []string{h1, h2}); len(left) != 1 || left[h2] == 0 {
		t.Fatalf("left: %v", left)
	}
	if code, _ := b.do("DELETE", "/game/"+cpGame, key, "", nil); code != 200 || cpFind(b.app, ann.Id, cpGame) != nil {
		t.Fatal("not deleted")
	}
}

// Half a year of a save every three minutes, four hours a day, and a month without any.
func TestCyoaProjectsThin(t *testing.T) {
	start := time.Date(2026, 1, 1, 8, 0, 0, 0, time.UTC)
	var versions []cpVersion
	rev := 0
	for day := range 180 {
		if day >= 100 && day < 130 {
			continue
		}
		for minute := 0; minute < 240; minute += 3 {
			rev++
			at := start.AddDate(0, 0, day).Add(time.Duration(minute) * time.Minute)
			versions = cpThin(versions, cpVersion{Rev: rev, Time: at.UnixMilli()})
			if len(versions) > cpMost {
				t.Fatalf("%d versions", len(versions))
			}
		}
	}
	now := versions[len(versions)-1].Time
	var ages []string
	for _, v := range versions[:len(versions)-1] {
		ages = append(ages, (time.Duration(now-v.Time) * time.Millisecond).Round(time.Hour).String())
	}
	if len(ages) < 7 || versions[len(versions)-1].Rev != rev {
		t.Fatal(ages)
	}
	if oldest := time.Duration(now-versions[0].Time) * time.Millisecond; oldest < 14*24*time.Hour {
		t.Fatalf("the oldest is %s old: %v", oldest, ages)
	}
}

// Saves by hand have places of their own: the clock does not push them out, nor does pressing Ctrl+S all the time.
func TestCyoaProjectsMine(t *testing.T) {
	start := time.Date(2026, 1, 1, 8, 0, 0, 0, time.UTC)
	var versions []cpVersion
	rev := 0
	save := func(at time.Time, mine bool) int {
		rev++
		versions = cpThin(versions, cpVersion{Rev: rev, Time: at.UnixMilli(), Mine: mine})
		if len(versions) > cpMost {
			t.Fatalf("%d versions", len(versions))
		}
		return rev
	}
	mine := func() (out []int) {
		for _, v := range versions {
			if v.Mine {
				out = append(out, v.Rev)
			}
		}
		return out
	}
	first, second := save(start, true), save(start.Add(time.Hour+time.Minute), true)
	for minute := range 20 * 24 * 20 { // twenty days, every three minutes
		save(start.Add(2*time.Hour+time.Duration(3*minute)*time.Minute), false)
	}
	if got := fmt.Sprint(mine()); got != fmt.Sprint([]int{first, second}) {
		t.Fatal(got)
	}
	if len(versions) != cpMost {
		t.Fatalf("%d versions, there is room for %d", len(versions), cpMost)
	}
	later := start.AddDate(0, 1, 0)
	for minute := range 10 { // a habit: ten saves within ten minutes are one
		rev = save(later.Add(time.Duration(minute)*time.Minute), true)
	}
	if got := fmt.Sprint(mine()); got != fmt.Sprint([]int{first, second, rev}) {
		t.Fatal(got)
	}
	save(later.Add(time.Hour), false)
	if got := fmt.Sprint(mine()); got != fmt.Sprint([]int{first, second, rev - 1}) {
		t.Fatal(got)
	}
	sizes := map[string]int64{"a": 30 << 20}
	heavy := []cpVersion{{Rev: 1, Pics: []string{"a"}, Mine: true}, {Rev: 2, Bytes: 20 << 20}, {Rev: 3, Bytes: 1}, {Rev: 4}}
	if got := cpLighten(heavy, sizes); len(got) != 3 || got[0].Rev != 1 || got[1].Rev != 3 {
		t.Fatalf("%+v", got)
	}
}

func TestCyoaProjectsOldWeight(t *testing.T) {
	sizes := map[string]int64{"now": 90 << 20, "a": 15 << 20, "b": 30 << 20}
	versions := []cpVersion{{Rev: 1, Bytes: 1, Pics: []string{"b"}}, {Rev: 2, Bytes: 1, Pics: []string{"a", "now"}}, {Rev: 3, Bytes: 1, Pics: []string{"a"}}, {Rev: 4, Bytes: 20 << 20, Pics: []string{"now"}}}
	if got := cpLighten(versions, sizes); len(got) != 3 || got[0].Rev != 2 {
		t.Fatalf("%+v", got)
	}
	if got := cpLighten(versions[3:], sizes); len(got) != 1 {
		t.Fatal("the current one went")
	}
}

func TestCyoaProjectsLimits(t *testing.T) {
	b, ann, _ := cpTestApp(t)
	ann.Set("hosting_max_games", 1)
	ann.Set("hosting_max_upload_mb", 1)
	if err := b.app.Save(ann); err != nil {
		t.Fatal(err)
	}
	key := cpKeyFor(t, ann)
	small, smallData := cpPic(avifHead, 700<<10)
	second, secondData := cpPic(avifHead, 701<<10)
	heavyPng, heavyPngData := cpPic(pngHead, cpMaxPlain)
	page, pageData := cpPic("<html><script>", 100)
	exe, exeData := cpPic("MZ\x90", 100)
	refused := b.put(key, map[string][]byte{small: smallData, second: secondData, heavyPng: heavyPngData, page: pageData, exe: exeData, strings.Repeat("a", 32): smallData[:500]})
	if len(refused) != 4 || refused[heavyPng] != "heavy" || refused[page] != "type" || refused[exe] != "type" || refused[strings.Repeat("a", 32)] != "damaged" {
		t.Fatal(refused)
	}
	if code, res := b.save(key, cpGame, cpMeta{Pics: []string{small, second}}, "{}"); code != 413 || res["code"] != "too_big" {
		t.Fatalf("over the weight: %d %v", code, res)
	}
	if code, res := b.save(key, cpGame, cpMeta{Pics: []string{small}}, "{}"); code != 200 {
		t.Fatalf("within the weight: %d %v", code, res)
	}
	if code, res := b.save(key, "another-game", cpMeta{}, "{}"); code != 403 || res["code"] != "too_many" {
		t.Fatalf("a second game: %d %v", code, res)
	}
	for _, bad := range []string{"x", "a%2Fb-aaaaaaaa", "aaaaaaaa'"} {
		if code, _ := b.save(key, bad, cpMeta{}, "{}"); code == 200 {
			t.Fatalf("saved as %q", bad)
		}
	}
	if code, _ := b.save(key, cpGame, cpMeta{Base: 1, Pics: []string{"../../x"}}, "{}"); code != 400 {
		t.Fatalf("a bad hash: %d", code)
	}
	// A day of uploads that end up in no project is bounded too.
	if _, err := b.app.DB().Update(cpPicsCol, dbx.Params{"size": defaultDailyUploadBytes, "created": types.NowDateTime()}, dbx.HashExp{"hash": second}).Execute(); err != nil {
		t.Fatal(err)
	}
	h, data := cpPic(avifHead, 10)
	var form bytes.Buffer
	w := multipart.NewWriter(&form)
	f, _ := w.CreateFormFile("pic", h)
	_, _ = f.Write(data)
	w.Close()
	if code, _ := b.do("POST", "/pics/put", key, w.FormDataContentType(), form.Bytes()); code != 429 {
		t.Fatalf("over the day: %d", code)
	}
}
