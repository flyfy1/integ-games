package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"math/rand"
	"net/http"
	"net/http/httptest"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf16"
)

// ---------------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------------

// progressNow is the server clock in these tests, so timestamps in bodies can be written against it.
var progressNow = time.UnixMilli(1_700_001_000_000)

const (
	progressMinute = int64(60_000)
	progressDay    = int64(86_400_000)
)

// progressServer has a fixed clock and a rate limit high enough that only the rate-limit test meets it.
func progressServer(t *testing.T) *server {
	t.Helper()
	s := testServer(t)
	s.progress = newProgressSync()
	s.progress.rate = 1 << 30
	s.progress.now = func() time.Time { return progressNow }
	return s
}

// progressUser creates a user with a session and returns the session token.
func progressUser(t *testing.T, s *server, name string) string {
	t.Helper()
	res, err := s.db.Exec(`INSERT INTO users(subject,email,display_name,created_at) VALUES(?,?,?,?)`, "sub-"+name, name+"@example.com", name, time.Now().UnixMilli())
	if err != nil {
		t.Fatal(err)
	}
	uid, _ := res.LastInsertId()
	if _, err := s.db.Exec(`INSERT INTO sessions(token,user_id,expires_at) VALUES(?,?,?)`, "token-"+name, uid, time.Now().Add(time.Hour).UnixMilli()); err != nil {
		t.Fatal(err)
	}
	return "token-" + name
}

func progressDo(s *server, method, path, token, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	if token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}
	w := httptest.NewRecorder()
	s.routes().ServeHTTP(w, r)
	return w
}

func progressDecode(t *testing.T, w *httptest.ResponseRecorder) gameProgress {
	t.Helper()
	if w.Code != 200 {
		t.Fatalf("status %d: %s", w.Code, w.Body.String())
	}
	var g gameProgress
	if err := json.Unmarshal(w.Body.Bytes(), &g); err != nil {
		t.Fatal(err)
	}
	return g
}

func progressPut(t *testing.T, s *server, token, game, body string) gameProgress {
	t.Helper()
	return progressDecode(t, progressDo(s, http.MethodPut, "/api/progress/"+game, token, body))
}

func progressGet(t *testing.T, s *server, token, game string) gameProgress {
	t.Helper()
	return progressDecode(t, progressDo(s, http.MethodGet, "/api/progress/"+game, token, ""))
}

// progressJSON is the canonical text of a game's progress without the server's updatedAt: records sorted by
// unit, keys in name order.
func progressJSON(g gameProgress) string {
	g = mergeGame(g, gameProgress{Epoch: g.Epoch})
	b, err := json.Marshal(g)
	if err != nil {
		panic(err)
	}
	return string(b)
}

func progressSame(t *testing.T, what string, got, want gameProgress) {
	t.Helper()
	if g, w := progressJSON(got), progressJSON(want); g != w {
		t.Fatalf("%s:\n got %s\nwant %s", what, g, w)
	}
}

func progressParse(t *testing.T, body string) gameProgress {
	t.Helper()
	var g gameProgress
	if err := json.Unmarshal([]byte(body), &g); err != nil {
		t.Fatal(err)
	}
	return g
}

func progressBody(g gameProgress) string {
	b, err := json.Marshal(g)
	if err != nil {
		panic(err)
	}
	return string(b)
}

func progressCount(t *testing.T, s *server, table, where string, args ...any) int {
	t.Helper()
	var n int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM `+table+` WHERE `+where, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func progressValue(v string) progressKey { return progressKey{T: 1000, V: &v} }

// progressLimit asserts a 413 that names the limit.
func progressLimit(t *testing.T, w *httptest.ResponseRecorder, limit string, max int64) {
	t.Helper()
	var out struct {
		Error string `json:"error"`
		Limit string `json:"limit"`
		Max   int64  `json:"max"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil || w.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("want 413 %s, got status %d: %.200s", limit, w.Code, w.Body.String())
	}
	if out.Limit != limit || out.Max != max || !strings.Contains(out.Error, limit) {
		t.Fatalf("want limit %s max %d, got %+v", limit, max, out)
	}
}

// ---------------------------------------------------------------------------------------------------------------
// The pure merge
// ---------------------------------------------------------------------------------------------------------------

type progressCase struct {
	Name string       `json:"name"`
	A    gameProgress `json:"a"`
	B    gameProgress `json:"b"`
	Want gameProgress `json:"want"`
}

func progressFixture(t *testing.T) []progressCase {
	t.Helper()
	raw, err := os.ReadFile("../tests/fixtures/progress-merge.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []progressCase
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}
	if len(cases) < 25 {
		t.Fatalf("only %d fixture cases", len(cases))
	}
	return cases
}

// The cases shared with the TypeScript client: want is merge(a, b) and merge(b, a), and merging want with
// either input again changes nothing.
func TestProgressMergeFixture(t *testing.T) {
	seen := map[string]bool{}
	for _, c := range progressFixture(t) {
		t.Run(c.Name, func(t *testing.T) {
			if c.Name == "" || seen[c.Name] {
				t.Fatalf("name %q is empty or used twice", c.Name)
			}
			seen[c.Name] = true
			if !sort.SliceIsSorted(c.Want.Records, func(i, j int) bool { return c.Want.Records[i].Unit < c.Want.Records[j].Unit }) {
				t.Fatal("want.records is not sorted by unit")
			}
			for side, g := range map[string]gameProgress{"a": c.A, "b": c.B, "want": c.Want} {
				if g.UpdatedAt != 0 {
					t.Fatalf("%s.updatedAt is %d, want 0", side, g.UpdatedAt)
				}
				// Every side is something the API accepts, unchanged: no fixture leans on input the
				// server would refuse or rewrite.
				got, err := decodeProgress([]byte(progressBody(g)), 1<<52)
				if err != nil {
					t.Fatalf("%s is not valid progress: %v", side, err)
				}
				progressSame(t, side+" after validation", got, g)
				progressSame(t, "merge("+side+", "+side+")", mergeGame(g, g), g)
			}
			progressSame(t, "merge(a, b)", mergeGame(c.A, c.B), c.Want)
			progressSame(t, "merge(b, a)", mergeGame(c.B, c.A), c.Want)
			progressSame(t, "merge(want, a)", mergeGame(c.Want, c.A), c.Want)
			progressSame(t, "merge(b, want)", mergeGame(c.B, c.Want), c.Want)
		})
	}
}

// progressRandom draws from tiny value sets so that ties and equal units are the common case, not the rare one.
// With oneBetter every record of a unit agrees on which way is better, as records of a real game do.
func progressRandom(r *rand.Rand, oneBetter bool) gameProgress {
	g := gameProgress{Keys: map[string]progressKey{}}
	if r.Intn(4) == 0 {
		g.Epoch = int64(r.Intn(3))
	}
	for i, unit := range []string{"", "a", "b-1"} {
		if r.Intn(3) == 0 {
			continue
		}
		rec := progressRecord{Unit: unit, Kind: []string{"level", "mode", "game"}[r.Intn(3)], Status: int64(r.Intn(3)), Stars: int64(r.Intn(3)), Plays: int64(r.Intn(3)), FirstClearedAt: int64(r.Intn(3)), UpdatedAt: int64(r.Intn(3))}
		if r.Intn(3) > 0 {
			best := []float64{-1, 0, 1.5, 2, 7}[r.Intn(5)]
			rec.Best, rec.Better = &best, []string{"high", "low"}[r.Intn(2)]
			if oneBetter {
				rec.Better = []string{"high", "low"}[i%2]
			}
		}
		g.Records = append(g.Records, rec)
	}
	for _, name := range []string{"k", "m"} {
		switch r.Intn(4) {
		case 0:
		case 1:
			g.Keys[name] = progressKey{T: int64(r.Intn(3)), Gone: true}
		default:
			v := []string{`1`, `10`, `"\uff5e"`, `"\U0001F600"`}[r.Intn(4)]
			g.Keys[name] = progressKey{T: int64(r.Intn(3)), V: &v}
		}
	}
	if r.Intn(3) > 0 {
		g.Resume = &progressResume{Unit: []string{"", "a", "b-1"}[r.Intn(3)], T: int64(r.Intn(3))}
	}
	return g
}

func TestProgressMergeIsCommutativeIdempotentAndAbsorbing(t *testing.T) {
	r := rand.New(rand.NewSource(20261210))
	for i := 0; i < 20000; i++ {
		a, b := progressRandom(r, false), progressRandom(r, false)
		ab := mergeGame(a, b)
		if got := mergeGame(b, a); progressJSON(got) != progressJSON(ab) {
			t.Fatalf("not commutative:\n a %s\n b %s\nab %s\nba %s", progressJSON(a), progressJSON(b), progressJSON(ab), progressJSON(got))
		}
		if got := mergeGame(a, a); progressJSON(got) != progressJSON(a) {
			t.Fatalf("not idempotent:\n a %s\naa %s", progressJSON(a), progressJSON(got))
		}
		// What a sync does: a device merges the server's answer, which already holds the device's view.
		for _, side := range []gameProgress{a, b} {
			if got := mergeGame(side, ab); progressJSON(got) != progressJSON(ab) {
				t.Fatalf("merging an input again changed the result:\n a %s\n b %s\nab %s\ngot %s", progressJSON(a), progressJSON(b), progressJSON(ab), progressJSON(got))
			}
		}
	}
}

func TestProgressMergeIsAssociative(t *testing.T) {
	r := rand.New(rand.NewSource(7))
	for i := 0; i < 20000; i++ {
		a, b, c := progressRandom(r, true), progressRandom(r, true), progressRandom(r, true)
		left, right := mergeGame(mergeGame(a, b), c), mergeGame(a, mergeGame(b, c))
		if progressJSON(left) != progressJSON(right) {
			t.Fatalf("not associative:\n a %s\n b %s\n c %s\n(ab)c %s\na(bc) %s", progressJSON(a), progressJSON(b), progressJSON(c), progressJSON(left), progressJSON(right))
		}
	}
}

// The one place the order of merging shows: copies of a unit that disagree on `better` (the game changed its
// mind). "The newer side wins best and better together" cannot be associative, because a merged record no
// longer knows how old its best is. This pins the behaviour so a change to it is noticed; every device still
// ends on the server's answer, which the absorbing test above covers.
func TestProgressMergeOrderShowsOnlyWhenBetterDisagrees(t *testing.T) {
	rec := func(best float64, better string, at int64) gameProgress {
		return gameProgress{Records: []progressRecord{{Unit: "u", Kind: "mode", Best: &best, Better: better, UpdatedAt: at}}}
	}
	a, b, c := rec(10, "high", 1), rec(5, "low", 2), rec(3, "high", 3)
	left, right := mergeGame(mergeGame(a, b), c), mergeGame(a, mergeGame(b, c))
	if got := *left.Records[0].Best; got != 3 || left.Records[0].Better != "high" {
		t.Fatalf("(ab)c best %v %s, want 3 high", got, left.Records[0].Better)
	}
	if got := *right.Records[0].Best; got != 10 || right.Records[0].Better != "high" {
		t.Fatalf("a(bc) best %v %s, want 10 high", got, right.Records[0].Better)
	}
}

func TestProgressMergeSharesNothingWithItsInputs(t *testing.T) {
	best, v := 5.0, `"x"`
	a := gameProgress{Records: []progressRecord{{Unit: "u", Kind: "level", Best: &best, Better: "high"}}, Keys: map[string]progressKey{"k": {T: 1, V: &v}}, Resume: &progressResume{Unit: "u", T: 1}}
	out := mergeGame(a, gameProgress{})
	*out.Records[0].Best, *out.Keys["k"].V, out.Resume.T = 99, "changed", 99
	delete(out.Keys, "k")
	if best != 5 || v != `"x"` || a.Resume.T != 1 || len(a.Keys) != 1 {
		t.Fatalf("the merge result aliases its input: %v %q %+v %d", best, v, a.Resume, len(a.Keys))
	}
}

func TestCompareUTF16MatchesCodeUnitOrder(t *testing.T) {
	want := func(a, b string) int {
		x, y := utf16.Encode([]rune(a)), utf16.Encode([]rune(b))
		for i := 0; i < len(x) && i < len(y); i++ {
			if x[i] != y[i] {
				if x[i] < y[i] {
					return -1
				}
				return 1
			}
		}
		return len(x) - len(y)
	}
	sign := func(n int) int {
		switch {
		case n < 0:
			return -1
		case n > 0:
			return 1
		}
		return 0
	}
	alphabet := []rune{'a', 'b', 0x7f, 0x4e2d, 0xd7ff, 0xe000, 0xff5e, 0xffff, 0x10000, 0x1f600, 0x10ffff}
	r := rand.New(rand.NewSource(3))
	word := func() string {
		out := make([]rune, r.Intn(4))
		for i := range out {
			out[i] = alphabet[r.Intn(len(alphabet))]
		}
		return string(out)
	}
	for i := 0; i < 20000; i++ {
		a, b := word(), word()
		if got := compareUTF16(a, b); got != sign(want(a, b)) {
			t.Fatalf("compareUTF16(%q, %q) = %d, want %d", a, b, got, sign(want(a, b)))
		}
	}
	// Byte order and code-unit order disagree here; the browser's answer is the one that counts.
	if compareUTF16("\uff5e", "\U0001F600") != 1 || !("\uff5e" < "\U0001F600") {
		t.Fatal("U+FF5E must sort after U+1F600 by code unit, although before it by byte")
	}
	if utf16Len("a中\U0001F600") != 4 {
		t.Fatalf("utf16Len = %d, want 4", utf16Len("a中\U0001F600"))
	}
}

// ---------------------------------------------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------------------------------------------

const progressSample = `{"epoch":0,"records":[
 {"unit":"1-1","kind":"level","status":2,"stars":3,"best":12.5,"better":"low","plays":4,"firstClearedAt":1700000000000,"updatedAt":1700000500000},
 {"unit":"","kind":"game","status":1,"stars":0,"best":950,"better":"high","plays":9,"firstClearedAt":0,"updatedAt":1700000600000}],
 "keys":{"save":{"t":1700000500000,"v":"{\"level\":2,\"name\":\"\u4e2d\"}"},"old-slot":{"t":1700000400000,"gone":true}},
 "resume":{"unit":"1-2","t":1700000600000},"updatedAt":0}`

func TestProgressNeedsASession(t *testing.T) {
	s := progressServer(t)
	token := progressUser(t, s, "ann")
	if _, err := s.db.Exec(`INSERT INTO sessions(token,user_id,expires_at) SELECT 'expired',user_id,? FROM sessions WHERE token=?`, time.Now().Add(-time.Minute).UnixMilli(), token); err != nil {
		t.Fatal(err)
	}
	for _, route := range [][2]string{{"GET", "/api/progress"}, {"GET", "/api/progress/snake"}, {"PUT", "/api/progress/snake"}, {"DELETE", "/api/progress/snake"}, {"DELETE", "/api/progress"}} {
		for _, bad := range []string{"", "nonsense", "expired"} {
			w := progressDo(s, route[0], route[1], bad, progressSample)
			if w.Code != http.StatusUnauthorized || !strings.Contains(w.Body.String(), `"error"`) {
				t.Fatalf("%s %s with token %q: status %d: %s", route[0], route[1], bad, w.Code, w.Body.String())
			}
		}
	}
	if n := progressCount(t, s, "progress_games", "1=1"); n != 0 {
		t.Fatalf("%d games stored without a session", n)
	}
	// The same routes with the session work.
	if w := progressDo(s, "GET", "/api/progress", token, ""); w.Code != 200 || strings.TrimSpace(w.Body.String()) != `{"games":{}}` {
		t.Fatalf("list: status %d: %s", w.Code, w.Body.String())
	}
}

func TestProgressGetIsEmptyBeforeAnythingIsStored(t *testing.T) {
	s := progressServer(t)
	token := progressUser(t, s, "ann")
	w := progressDo(s, "GET", "/api/progress/snake", token, "")
	if w.Code != 200 || strings.TrimSpace(w.Body.String()) != `{"epoch":0,"records":[],"keys":{},"updatedAt":0}` {
		t.Fatalf("status %d: %s", w.Code, w.Body.String())
	}
	if w.Header().Get("Content-Type") != "application/json" || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("headers %v", w.Header())
	}
	// Pushing an empty view stores nothing either.
	w = progressDo(s, "PUT", "/api/progress/snake", token, `{"epoch":0,"records":[],"keys":{}}`)
	if w.Code != 200 || strings.TrimSpace(w.Body.String()) != `{"epoch":0,"records":[],"keys":{},"updatedAt":0}` {
		t.Fatalf("empty put: status %d: %s", w.Code, w.Body.String())
	}
	if w := progressDo(s, "PUT", "/api/progress/snake", token, `{}`); w.Code != 200 {
		t.Fatalf("{} put: status %d: %s", w.Code, w.Body.String())
	}
	if n := progressCount(t, s, "progress_games", "1=1"); n != 0 {
		t.Fatalf("%d games stored for empty pushes", n)
	}
}

func TestProgressPutThenGetRoundTrips(t *testing.T) {
	s := progressServer(t)
	token := progressUser(t, s, "ann")
	want := progressParse(t, progressSample)
	put := progressPut(t, s, token, "plus-pals", progressSample)
	progressSame(t, "put answer", put, want)
	if put.UpdatedAt != progressNow.UnixMilli() {
		t.Fatalf("updatedAt %d, want the server's now %d", put.UpdatedAt, progressNow.UnixMilli())
	}
	got := progressGet(t, s, token, "plus-pals")
	progressSame(t, "get", got, want)
	if got.UpdatedAt != put.UpdatedAt {
		t.Fatalf("get updatedAt %d, put %d", got.UpdatedAt, put.UpdatedAt)
	}
	// The value comes back byte for byte, and records come back sorted by unit.
	if v := *got.Keys["save"].V; v != `{"level":2,"name":"中"}` {
		t.Fatalf("value %q", v)
	}
	if got.Records[0].Unit != "" || got.Records[1].Unit != "1-1" || *got.Records[1].Best != 12.5 {
		t.Fatalf("records %+v", got.Records)
	}
	if !got.Keys["old-slot"].Gone || got.Keys["old-slot"].V != nil {
		t.Fatalf("tombstone %+v", got.Keys["old-slot"])
	}
	// Another game of the same user is separate.
	progressSame(t, "another game", progressGet(t, s, token, "snake"), gameProgress{})
}

func TestProgressSameBodyTwiceChangesNothing(t *testing.T) {
	s := progressServer(t)
	token := progressUser(t, s, "ann")
	first := progressPut(t, s, token, "plus-pals", progressSample)
	progressNow = progressNow.Add(time.Hour)
	defer func() { progressNow = progressNow.Add(-time.Hour) }()
	second := progressPut(t, s, token, "plus-pals", progressSample)
	progressSame(t, "second answer", second, first)
	if second.UpdatedAt != first.UpdatedAt {
		t.Fatalf("updatedAt moved from %d to %d although nothing changed", first.UpdatedAt, second.UpdatedAt)
	}
	// An older view of the same game changes nothing either.
	older := progressPut(t, s, token, "plus-pals", `{"epoch":0,"records":[{"unit":"1-1","kind":"level","status":1,"stars":1,"plays":1,"firstClearedAt":0,"updatedAt":5}],"keys":{"save":{"t":5,"v":"0"}},"resume":{"unit":"1-1","t":5}}`)
	if older.UpdatedAt != first.UpdatedAt {
		t.Fatalf("updatedAt moved for an older view")
	}
	// A real change moves it.
	third := progressPut(t, s, token, "plus-pals", `{"epoch":0,"records":[{"unit":"1-2","kind":"level","status":1,"stars":0,"plays":0,"firstClearedAt":0,"updatedAt":5}],"keys":{}}`)
	if third.UpdatedAt != progressNow.UnixMilli() || len(third.Records) != 3 {
		t.Fatalf("updatedAt %d records %d after a change", third.UpdatedAt, len(third.Records))
	}
}

func TestProgressRejectsBadGameNames(t *testing.T) {
	s := progressServer(t)
	token := progressUser(t, s, "ann")
	for _, game := range []string{"Snake", "-snake", "sn_ake", "sn.ake", strings.Repeat("a", 41), "%E4%B8%AD"} {
		for _, method := range []string{"GET", "PUT", "DELETE"} {
			if w := progressDo(s, method, "/api/progress/"+game, token, `{}`); w.Code != 400 || !strings.Contains(w.Body.String(), "invalid game") {
				t.Fatalf("%s %s: status %d: %s", method, game, w.Code, w.Body.String())
			}
		}
	}
	for _, game := range []string{"a", "0", "frost-glide", "merge-2048", strings.Repeat("a", 40), "a-"} {
		if w := progressDo(s, "PUT", "/api/progress/"+game, token, `{}`); w.Code != 200 {
			t.Fatalf("PUT %s: status %d: %s", game, w.Code, w.Body.String())
		}
	}
}

func TestProgressOfTwoUsersIsSeparate(t *testing.T) {
	s := progressServer(t)
	ann, bob := progressUser(t, s, "ann"), progressUser(t, s, "bob")
	progressPut(t, s, ann, "plus-pals", progressSample)
	progressSame(t, "bob before", progressGet(t, s, bob, "plus-pals"), gameProgress{})
	bobs := `{"epoch":3,"records":[{"unit":"9-9","kind":"level","status":1,"stars":0,"plays":0,"firstClearedAt":0,"updatedAt":7}],"keys":{"save":{"t":7,"v":"\"bob\""}}}`
	progressSame(t, "bob's put answer", progressPut(t, s, bob, "plus-pals", bobs), progressParse(t, bobs))
	progressSame(t, "ann after bob's put", progressGet(t, s, ann, "plus-pals"), progressParse(t, progressSample))
	if w := progressDo(s, "GET", "/api/progress", bob, ""); !strings.Contains(w.Body.String(), `"lastUnit":"9-9"`) || strings.Contains(w.Body.String(), "1-1") {
		t.Fatalf("bob's list: %s", w.Body.String())
	}
	// Deleting one user's data leaves the other's.
	if w := progressDo(s, "DELETE", "/api/progress", bob, ""); w.Code != 204 {
		t.Fatalf("delete: %d", w.Code)
	}
	progressSame(t, "ann after bob's delete", progressGet(t, s, ann, "plus-pals"), progressParse(t, progressSample))
}

func TestProgressTwoDevicesMerge(t *testing.T) {
	s := progressServer(t)
	token := progressUser(t, s, "ann")
	// The fixture's times run from 0 to 2023, so no server clock leaves all of them alone: this test keeps
	// tombstones for a century and has its own test for forgetting them.
	s.progress.ttl = 100 * 365 * 24 * time.Hour
	for _, c := range progressFixture(t) {
		// Each fixture case is two devices: after both push, in either order, the account holds want, and
		// the second push is answered with it.
		for i, order := range [][2]gameProgress{{c.A, c.B}, {c.B, c.A}} {
			game := "g" + strconv.Itoa(i)
			if w := progressDo(s, "DELETE", "/api/progress/"+game, token, ""); w.Code != 204 {
				t.Fatal(w.Code)
			}
			progressPut(t, s, token, game, progressBody(order[0]))
			progressSame(t, c.Name+": answer to the second device", progressPut(t, s, token, game, progressBody(order[1])), c.Want)
			progressSame(t, c.Name+": stored", progressGet(t, s, token, game), c.Want)
			// The first device syncs again and now has the same.
			progressSame(t, c.Name+": first device again", progressPut(t, s, token, game, progressBody(order[0])), c.Want)
		}
	}
}

func TestProgressResetByEpoch(t *testing.T) {
	s := progressServer(t)
	token := progressUser(t, s, "ann")
	old := progressParse(t, progressSample)
	progressPut(t, s, token, "plus-pals", progressSample)
	// The game's reset button: epoch + 1 and an empty view.
	reset := progressPut(t, s, token, "plus-pals", `{"epoch":1,"records":[],"keys":{}}`)
	progressSame(t, "after reset", reset, gameProgress{Epoch: 1})
	if reset.UpdatedAt != progressNow.UnixMilli() {
		t.Fatalf("updatedAt %d", reset.UpdatedAt)
	}
	if n := progressCount(t, s, "progress_records", "1=1") + progressCount(t, s, "progress_keys", "1=1"); n != 0 {
		t.Fatalf("%d rows left after a reset", n)
	}
	if n := progressCount(t, s, "progress_games", "epoch=1 AND resume_unit IS NULL"); n != 1 {
		t.Fatalf("game row after reset: %d", n)
	}
	// Another device that has not heard of the reset pushes its old progress: it gets the reset back and
	// nothing of it is stored.
	progressSame(t, "stale device", progressPut(t, s, token, "plus-pals", progressBody(old)), gameProgress{Epoch: 1})
	progressSame(t, "stored", progressGet(t, s, token, "plus-pals"), gameProgress{Epoch: 1})
	// Progress made after the reset merges as usual, and a second reset replaces it and the keys with what
	// the resetting device sends.
	after := `{"epoch":1,"records":[{"unit":"1-1","kind":"level","status":2,"stars":1,"plays":1,"firstClearedAt":50,"updatedAt":50}],"keys":{"save":{"t":50,"v":"1"},"hat":{"t":50,"v":"2"}},"resume":{"unit":"1-1","t":50}}`
	progressSame(t, "after the reset", progressPut(t, s, token, "plus-pals", after), progressParse(t, after))
	again := `{"epoch":2,"records":[{"unit":"1-2","kind":"level","status":1,"stars":0,"plays":0,"firstClearedAt":0,"updatedAt":10}],"keys":{"save":{"t":10,"v":"0"}}}`
	progressSame(t, "second reset", progressPut(t, s, token, "plus-pals", again), progressParse(t, again))
	progressSame(t, "second reset stored", progressGet(t, s, token, "plus-pals"), progressParse(t, again))
}

func TestProgressDeleteOneGameAndAll(t *testing.T) {
	s := progressServer(t)
	ann, bob := progressUser(t, s, "ann"), progressUser(t, s, "bob")
	for _, game := range []string{"plus-pals", "snake", "frost-glide"} {
		progressPut(t, s, ann, game, progressSample)
	}
	progressPut(t, s, bob, "snake", progressSample)
	w := progressDo(s, "DELETE", "/api/progress/snake", ann, "")
	if w.Code != 204 || w.Body.Len() != 0 {
		t.Fatalf("delete one: status %d body %q", w.Code, w.Body.String())
	}
	progressSame(t, "deleted game", progressGet(t, s, ann, "snake"), gameProgress{})
	progressSame(t, "kept game", progressGet(t, s, ann, "plus-pals"), progressParse(t, progressSample))
	progressSame(t, "bob's game of the same name", progressGet(t, s, bob, "snake"), progressParse(t, progressSample))
	if n := progressCount(t, s, "progress_records", "game='snake'") + progressCount(t, s, "progress_keys", "game='snake'") + progressCount(t, s, "progress_games", "game='snake'"); n != 2+2+1 {
		t.Fatalf("%d snake rows left, want bob's 5", n)
	}
	// Deleting what is not there is still 204.
	if w := progressDo(s, "DELETE", "/api/progress/snake", ann, ""); w.Code != 204 {
		t.Fatalf("delete again: %d", w.Code)
	}
	// A deleted game starts over at epoch 0: this is "forget", not a reset.
	progressSame(t, "after forget", progressPut(t, s, ann, "snake", `{"epoch":0,"records":[],"keys":{"a":{"t":1,"v":"1"}}}`), progressParse(t, `{"epoch":0,"records":[],"keys":{"a":{"t":1,"v":"1"}}}`))

	if w := progressDo(s, "DELETE", "/api/progress", ann, ""); w.Code != 204 || w.Body.Len() != 0 {
		t.Fatalf("delete all: status %d body %q", w.Code, w.Body.String())
	}
	if w := progressDo(s, "GET", "/api/progress", ann, ""); strings.TrimSpace(w.Body.String()) != `{"games":{}}` {
		t.Fatalf("list after delete all: %s", w.Body.String())
	}
	for _, table := range []string{"progress_games", "progress_records", "progress_keys"} {
		if n := progressCount(t, s, table, "user_id=(SELECT user_id FROM sessions WHERE token=?)", ann); n != 0 {
			t.Fatalf("%d rows of ann left in %s", n, table)
		}
	}
	progressSame(t, "bob after ann deleted all", progressGet(t, s, bob, "snake"), progressParse(t, progressSample))
	// The account and its scores are not progress and stay.
	if n := progressCount(t, s, "users", "1=1"); n != 2 {
		t.Fatalf("%d users", n)
	}
}

func TestProgressRejectsMalformedBodies(t *testing.T) {
	s := progressServer(t)
	token := progressUser(t, s, "ann")
	rec := func(fields string) string {
		base := map[string]any{"unit": "1-1", "kind": "level", "status": 1, "stars": 0, "plays": 0, "firstClearedAt": 0, "updatedAt": 5}
		var over map[string]any
		if err := json.Unmarshal([]byte(fields), &over); err != nil {
			t.Fatal(err)
		}
		for k, v := range over {
			if v == nil {
				delete(base, k)
			} else {
				base[k] = v
			}
		}
		b, _ := json.Marshal(map[string]any{"epoch": 0, "records": []any{base}, "keys": map[string]any{}})
		return string(b)
	}
	key := func(entry string) string { return `{"epoch":0,"records":[],"keys":{"save":` + entry + `}}` }
	for name, body := range map[string]string{
		"empty body":              ``,
		"not JSON":                `{"epoch":`,
		"an array":                `[]`,
		"null":                    `null`,
		"a string":                `"SECRET-hello"`,
		"trailing text":           `{"epoch":0} SECRET`,
		"epoch below zero":        `{"epoch":-1}`,
		"epoch a fraction":        `{"epoch":1.5}`,
		"epoch absurd":            `{"epoch":9007199254740992}`,
		"epoch a string":          `{"epoch":"1"}`,
		"records not a list":      `{"records":{}}`,
		"record null":             `{"records":[null]}`,
		"keys not an object":      `{"keys":[]}`,
		"unit with a space":       rec(`{"unit":"1 1"}`),
		"unit with a slash":       rec(`{"unit":"SECRET/1"}`),
		"unit not ASCII":          rec(`{"unit":"关卡"}`),
		"unit of 49 chars":        rec(`{"unit":"` + strings.Repeat("a", 49) + `"}`),
		"kind missing":            rec(`{"kind":null}`),
		"kind unknown":            rec(`{"kind":"SECRET"}`),
		"status 3":                rec(`{"status":3}`),
		"status below zero":       rec(`{"status":-1}`),
		"status a fraction":       rec(`{"status":1.5}`),
		"stars 100":               rec(`{"stars":100}`),
		"stars below zero":        rec(`{"stars":-1}`),
		"plays over 1e9":          rec(`{"plays":1000000001}`),
		"plays below zero":        rec(`{"plays":-1}`),
		"plays absurd":            rec(`{"plays":1e30}`),
		"best over 1e12":          rec(`{"best":1000000000001,"better":"high"}`),
		"best under -1e12":        rec(`{"best":-1000000000001,"better":"low"}`),
		"best not finite":         `{"records":[{"unit":"1-1","kind":"level","best":1e999,"better":"high"}]}`,
		"best a string":           rec(`{"best":"12","better":"high"}`),
		"best without better":     rec(`{"best":12}`),
		"better unknown":          rec(`{"best":12,"better":"SECRET"}`),
		"better unknown, no best": rec(`{"better":"sideways"}`),
		"firstClearedAt negative": rec(`{"firstClearedAt":-5}`),
		"updatedAt negative":      rec(`{"updatedAt":-5}`),
		"updatedAt absurd":        rec(`{"updatedAt":1e40}`),
		"key null":                key(`null`),
		"key without v or gone":   key(`{"t":5}`),
		"key with v and gone":     key(`{"t":5,"v":"1","gone":true}`),
		"key gone false, no v":    key(`{"t":5,"gone":false}`),
		"key gone not a bool":     key(`{"t":5,"gone":"yes"}`),
		"key v not a string":      key(`{"t":5,"v":{"level":2}}`),
		"key v not JSON":          key(`{"t":5,"v":"SECRET{level"}`),
		"key v empty":             key(`{"t":5,"v":""}`),
		"key v two JSON values":   key(`{"t":5,"v":"1 2"}`),
		"key t negative":          key(`{"t":-1,"v":"1"}`),
		"key t a fraction":        key(`{"t":1.5,"v":"1"}`),
		"resume unit bad":         `{"resume":{"unit":"a b","t":5}}`,
		"resume t negative":       `{"resume":{"unit":"a","t":-5}}`,
		"resume not an object":    `{"resume":"1-1"}`,
	} {
		w := progressDo(s, "PUT", "/api/progress/snake", token, body)
		if w.Code != 400 || !strings.Contains(w.Body.String(), `"error":"invalid`) {
			t.Errorf("%s: status %d: %s", name, w.Code, w.Body.String())
		}
		// The answer names the field, never what was sent.
		if strings.Contains(w.Body.String(), "SECRET") {
			t.Errorf("%s: the error repeats the input: %s", name, w.Body.String())
		}
	}
	if n := progressCount(t, s, "progress_games", "1=1"); n != 0 {
		t.Fatalf("%d games stored from malformed bodies", n)
	}
	// One bad record refuses the whole push: the good key next to it is not stored.
	w := progressDo(s, "PUT", "/api/progress/snake", token, `{"records":[{"unit":"1-1","kind":"level","stars":100}],"keys":{"save":{"t":5,"v":"1"}}}`)
	if w.Code != 400 || progressCount(t, s, "progress_keys", "1=1") != 0 {
		t.Fatalf("partial store: status %d", w.Code)
	}
}

func TestProgressAcceptsTheEdgesAndIgnoresUnknownFields(t *testing.T) {
	s := progressServer(t)
	token := progressUser(t, s, "ann")
	body := `{"epoch":9007199254740991,"device":"SECRET","updatedAt":"whatever","records":[
 {"unit":"` + strings.Repeat("a", 48) + `","kind":"level","status":2,"stars":99,"best":1e12,"better":"high","plays":1000000000,"firstClearedAt":1,"updatedAt":2,"extra":{"x":1}},
 {"unit":"A.z_0:-","kind":"mode","status":0,"stars":0,"best":-1000000000000,"better":"low","plays":0,"firstClearedAt":0,"updatedAt":0},
 {"unit":"b","kind":"game","better":"low"},
 {"unit":"c","kind":"level","best":-0.0,"better":"low"}],
 "keys":{"":{"t":0,"v":"null"},"k":{"t":1,"v":" [1, 2] ","note":"x"},"g":{"t":1700000999999,"gone":true},"f":{"t":1,"v":"1","gone":false}},
 "resume":{"unit":"","t":0,"more":1}}`
	got := progressPut(t, s, token, "snake", body)
	if got.Epoch != 9007199254740991 || len(got.Records) != 4 || len(got.Keys) != 4 || got.Resume == nil || got.Resume.Unit != "" {
		t.Fatalf("got %s", progressJSON(got))
	}
	out := progressJSON(progressGet(t, s, token, "snake"))
	for _, want := range []string{
		`"best":1000000000000,"better":"high","plays":1000000000`,
		`"best":-1000000000000,"better":"low"`,
		`{"unit":"b","kind":"game","status":0,"stars":0,"plays":0,"firstClearedAt":0,"updatedAt":0}`, // better without best is dropped
		`{"unit":"c","kind":"level","status":0,"stars":0,"best":0,"better":"low"`,                    // -0 is 0
		`"k":{"t":1,"v":" [1, 2] "}`,                                                                 // the value is kept as text, spaces and all
		`"f":{"t":1,"v":"1"}`,
		`"g":{"t":1700000999999,"gone":true}`,
		`"":{"t":0,"v":"null"}`,
	} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %s in %s", want, out)
		}
	}
	if strings.Contains(out, "SECRET") || strings.Contains(out, "extra") || strings.Contains(out, "note") {
		t.Fatalf("unknown fields were kept: %s", out)
	}
	// A unit sent twice in one body is merged, not refused.
	twice := progressPut(t, s, token, "mines", `{"records":[{"unit":"x","kind":"level","status":2,"stars":1},{"unit":"x","kind":"level","status":1,"stars":3}]}`)
	if len(twice.Records) != 1 || twice.Records[0].Status != 2 || twice.Records[0].Stars != 3 {
		t.Fatalf("a unit sent twice: %+v", twice.Records)
	}
}

func progressManyRecords(from, n int) gameProgress {
	g := gameProgress{Keys: map[string]progressKey{}}
	for i := from; i < from+n; i++ {
		g.Records = append(g.Records, progressRecord{Unit: fmt.Sprintf("u%04d", i), Kind: "level", Status: 1, UpdatedAt: 5})
	}
	return g
}

func progressManyKeys(from, n int, value string) gameProgress {
	g := gameProgress{Keys: map[string]progressKey{}}
	for i := from; i < from+n; i++ {
		g.Keys[fmt.Sprintf("k%04d", i)] = progressValue(value)
	}
	return g
}

func TestProgressRecordAndKeyCountLimits(t *testing.T) {
	s := progressServer(t)
	token := progressUser(t, s, "ann")
	// In one body.
	progressLimit(t, progressDo(s, "PUT", "/api/progress/snake", token, progressBody(progressManyRecords(0, 2001))), "records_per_game", 2000)
	progressLimit(t, progressDo(s, "PUT", "/api/progress/snake", token, progressBody(progressManyKeys(0, 201, "1"))), "keys_per_game", 200)
	tombs := progressManyKeys(0, 100, "1")
	for i := 0; i < 101; i++ {
		tombs.Keys["gone"+strconv.Itoa(i)] = progressKey{T: progressNow.UnixMilli(), Gone: true}
	}
	progressLimit(t, progressDo(s, "PUT", "/api/progress/snake", token, progressBody(tombs)), "keys_per_game", 200)
	if n := progressCount(t, s, "progress_games", "1=1"); n != 0 {
		t.Fatalf("a refused push stored %d games", n)
	}
	// Exactly at the limit is fine.
	full := progressManyRecords(0, 2000)
	full.Keys = progressManyKeys(0, 200, "1").Keys
	if got := progressPut(t, s, token, "snake", progressBody(full)); len(got.Records) != 2000 || len(got.Keys) != 200 {
		t.Fatalf("at the limit: %d records %d keys", len(got.Records), len(got.Keys))
	}
	// Across pushes: what the merge would store is over the limit, so the push is refused as a whole.
	more := progressManyRecords(2000, 1)
	more.Resume = &progressResume{Unit: "u2000", T: 9}
	progressLimit(t, progressDo(s, "PUT", "/api/progress/snake", token, progressBody(more)), "records_per_game", 2000)
	progressLimit(t, progressDo(s, "PUT", "/api/progress/snake", token, progressBody(progressManyKeys(200, 1, "1"))), "keys_per_game", 200)
	stored := progressGet(t, s, token, "snake")
	if len(stored.Records) != 2000 || len(stored.Keys) != 200 || stored.Resume != nil {
		t.Fatalf("after refused pushes: %d records %d keys resume %v", len(stored.Records), len(stored.Keys), stored.Resume)
	}
	// Changing records and keys that are already there still works at the limit.
	change := progressManyRecords(0, 1)
	change.Records[0].Status = 2
	change.Keys = progressManyKeys(0, 1, "2").Keys
	change.Keys["k0000"] = progressKey{T: 2000, V: change.Keys["k0000"].V}
	if got := progressPut(t, s, token, "snake", progressBody(change)); got.Records[0].Status != 2 || *got.Keys["k0000"].V != "2" {
		t.Fatalf("change at the limit was lost")
	}
}

func TestProgressKeySizeLimits(t *testing.T) {
	s := progressServer(t)
	token := progressUser(t, s, "ann")
	text := func(bytes int) string { return `"` + strings.Repeat("a", bytes-2) + `"` }
	one := func(name, v string) string {
		return progressBody(gameProgress{Keys: map[string]progressKey{name: progressValue(v)}})
	}
	// One value: 64 KB is fine, a byte more is not. Bytes are UTF-8 bytes.
	if got := progressPut(t, s, token, "snake", one("big", text(64<<10))); len(*got.Keys["big"].V) != 64<<10 {
		t.Fatalf("a 64 KB value was not stored whole")
	}
	progressLimit(t, progressDo(s, "PUT", "/api/progress/snake", token, one("big2", text(64<<10+1))), "key_value_bytes", 64<<10)
	progressLimit(t, progressDo(s, "PUT", "/api/progress/snake", token, one("cjk", `"`+strings.Repeat("中", 21845)+`"`)), "key_value_bytes", 64<<10)
	// A key name: 64 UTF-16 code units, as the browser counts.
	progressPut(t, s, token, "mines", one(strings.Repeat("n", 64), "1"))
	progressPut(t, s, token, "mines", one(strings.Repeat("中", 64), "1"))
	progressPut(t, s, token, "mines", one(strings.Repeat("\U0001F600", 32), "1"))
	progressLimit(t, progressDo(s, "PUT", "/api/progress/mines", token, one(strings.Repeat("n", 65), "1")), "key_name_chars", 64)
	progressLimit(t, progressDo(s, "PUT", "/api/progress/mines", token, one(strings.Repeat("\U0001F600", 33), "1")), "key_name_chars", 64)
	// A tombstone's name is held to the same limit.
	progressLimit(t, progressDo(s, "PUT", "/api/progress/mines", token, `{"keys":{"`+strings.Repeat("n", 65)+`":{"t":1,"gone":true}}}`), "key_name_chars", 64)
	// All values of a game: 256 KB, in one body ...
	progressLimit(t, progressDo(s, "PUT", "/api/progress/sudoku", token, progressBody(progressManyKeys(0, 5, text(60<<10)))), "keys_total_bytes", 256<<10)
	if n := progressCount(t, s, "progress_games", "game='sudoku'"); n != 0 {
		t.Fatal("a refused push was stored")
	}
	// ... exactly 256 KB is fine ...
	if got := progressPut(t, s, token, "sudoku", progressBody(progressManyKeys(0, 4, text(64<<10)))); len(got.Keys) != 4 {
		t.Fatalf("256 KB of values: %d keys", len(got.Keys))
	}
	// ... and across pushes: one more byte in a new key is refused and what is stored stays.
	progressLimit(t, progressDo(s, "PUT", "/api/progress/sudoku", token, one("extra", "1")), "keys_total_bytes", 256<<10)
	if got := progressGet(t, s, token, "sudoku"); len(got.Keys) != 4 {
		t.Fatalf("%d keys after a refused push", len(got.Keys))
	}
	// Replacing a value by a smaller one, or removing a key, makes room again.
	shrink := gameProgress{Keys: map[string]progressKey{"k0000": {T: progressNow.UnixMilli(), Gone: true}, "extra": progressValue("1")}}
	if got := progressPut(t, s, token, "sudoku", progressBody(shrink)); len(got.Keys) != 5 || !got.Keys["k0000"].Gone {
		t.Fatalf("shrinking: %d keys", len(got.Keys))
	}
}

func TestProgressBodyLimit(t *testing.T) {
	s := progressServer(t)
	token := progressUser(t, s, "ann")
	pad := func(total int) string {
		const frame = `{"epoch":0,"records":[],"keys":{"a":{"t":1,"v":"1"}},"pad":""}`
		return strings.Replace(frame, `"pad":""`, `"pad":"`+strings.Repeat("x", total-len(frame))+`"`, 1)
	}
	if body := pad(512 << 10); len(body) != 512<<10 {
		t.Fatalf("test body is %d bytes", len(body))
	}
	if got := progressPut(t, s, token, "snake", pad(512<<10)); len(got.Keys) != 1 {
		t.Fatalf("a 512 KB body was not accepted")
	}
	progressLimit(t, progressDo(s, "PUT", "/api/progress/mines", token, pad(512<<10+1)), "body_bytes", 512<<10)
	progressLimit(t, progressDo(s, "PUT", "/api/progress/mines", token, pad(3<<20)), "body_bytes", 512<<10)
	if n := progressCount(t, s, "progress_games", "game='mines'"); n != 0 {
		t.Fatal("an oversized body was stored")
	}
}

func TestProgressGamesPerAccountLimit(t *testing.T) {
	s := progressServer(t)
	ann, bob := progressUser(t, s, "ann"), progressUser(t, s, "bob")
	body := `{"records":[{"unit":"","kind":"game","status":1}]}`
	for i := 0; i < 200; i++ {
		progressPut(t, s, ann, "game-"+strconv.Itoa(i), body)
	}
	progressLimit(t, progressDo(s, "PUT", "/api/progress/one-more", ann, body), "games_per_account", 200)
	if n := progressCount(t, s, "progress_games", "1=1"); n != 200 {
		t.Fatalf("%d games stored", n)
	}
	// Games already there still sync, an empty push to a new game is not a new game, and the limit is per
	// account.
	if got := progressPut(t, s, ann, "game-7", `{"records":[{"unit":"","kind":"game","status":2}]}`); got.Records[0].Status != 2 {
		t.Fatal("an existing game no longer syncs at the limit")
	}
	if w := progressDo(s, "PUT", "/api/progress/one-more", ann, `{}`); w.Code != 200 {
		t.Fatalf("empty push at the limit: %d", w.Code)
	}
	progressPut(t, s, bob, "one-more", body)
	// Forgetting a game makes room.
	if w := progressDo(s, "DELETE", "/api/progress/game-3", ann, ""); w.Code != 204 {
		t.Fatal(w.Code)
	}
	progressPut(t, s, ann, "one-more", body)
	var list struct {
		Games map[string]json.RawMessage `json:"games"`
	}
	if err := json.Unmarshal(progressDo(s, "GET", "/api/progress", ann, "").Body.Bytes(), &list); err != nil || len(list.Games) != 200 {
		t.Fatalf("list has %d games (%v)", len(list.Games), err)
	}
}

func TestProgressRateLimit(t *testing.T) {
	s := progressServer(t)
	ann, bob := progressUser(t, s, "ann"), progressUser(t, s, "bob")
	if newProgressSync().rate != 60 {
		t.Fatalf("default rate %d, want 60 per minute", newProgressSync().rate)
	}
	s.progress.rate = 3
	now := progressNow
	s.progress.now = func() time.Time { return now }
	for i := 0; i < 3; i++ {
		// A refused or malformed push counts like any other.
		if w := progressDo(s, "PUT", "/api/progress/snake", ann, []string{progressSample, `nonsense`, `{}`}[i]); w.Code == 429 {
			t.Fatalf("push %d was limited", i)
		}
	}
	now = now.Add(20 * time.Second)
	for i := 0; i < 3; i++ {
		w := progressDo(s, "PUT", "/api/progress/snake", ann, `{"keys":{"late":{"t":1,"v":"1"}}}`)
		if w.Code != http.StatusTooManyRequests || w.Header().Get("Retry-After") != "40" || !strings.Contains(w.Body.String(), `"error"`) {
			t.Fatalf("status %d Retry-After %q: %s", w.Code, w.Header().Get("Retry-After"), w.Body.String())
		}
	}
	// Nothing of a limited push is stored; reading and deleting are not limited; other users are not affected.
	if got := progressGet(t, s, ann, "snake"); got.Keys["late"].V != nil {
		t.Fatal("a limited push was stored")
	}
	if w := progressDo(s, "GET", "/api/progress", ann, ""); w.Code != 200 {
		t.Fatalf("list while limited: %d", w.Code)
	}
	if w := progressDo(s, "PUT", "/api/progress/snake", bob, `{}`); w.Code != 200 {
		t.Fatalf("another user: %d", w.Code)
	}
	now = now.Add(39500 * time.Millisecond)
	if w := progressDo(s, "PUT", "/api/progress/snake", ann, `{}`); w.Code != 429 || w.Header().Get("Retry-After") != "1" {
		t.Fatalf("half a second before the window ends: status %d Retry-After %q", w.Code, w.Header().Get("Retry-After"))
	}
	// The window ends a minute after its first push; refused pushes did not extend it.
	now = now.Add(500 * time.Millisecond)
	for i := 0; i < 3; i++ {
		if w := progressDo(s, "PUT", "/api/progress/snake", ann, `{}`); w.Code != 200 {
			t.Fatalf("after the window, push %d: status %d", i, w.Code)
		}
	}
	if w := progressDo(s, "PUT", "/api/progress/snake", ann, `{}`); w.Code != 429 {
		t.Fatalf("fourth push of the new window: %d", w.Code)
	}
	// Windows of users who went away are dropped.
	now = now.Add(time.Hour)
	progressDo(s, "PUT", "/api/progress/snake", bob, `{}`)
	if len(s.progress.hits) != 1 {
		t.Fatalf("%d rate windows kept", len(s.progress.hits))
	}
}

func TestProgressClampsTimestampsFromTheFuture(t *testing.T) {
	s := progressServer(t)
	token := progressUser(t, s, "ann")
	now := progressNow.UnixMilli()
	latest := now + 5*progressMinute
	body := fmt.Sprintf(`{"records":[
 {"unit":"far","kind":"level","status":2,"firstClearedAt":%d,"updatedAt":%d},
 {"unit":"near","kind":"level","status":2,"firstClearedAt":%d,"updatedAt":%d}],
 "keys":{"far":{"t":%d,"v":"\"wrong clock\""},"near":{"t":%d,"v":"1"},"gone":{"t":9007199254740991,"gone":true}},
 "resume":{"unit":"far","t":%d}}`, now+progressDay, now+365*progressDay, latest, latest-1, now+progressDay, latest-1, now+progressDay)
	got := progressPut(t, s, token, "snake", body)
	if r := got.Records[0]; r.Unit != "far" || r.FirstClearedAt != latest || r.UpdatedAt != latest {
		t.Fatalf("far record %+v, want both times %d", r, latest)
	}
	if r := got.Records[1]; r.FirstClearedAt != latest || r.UpdatedAt != latest-1 {
		t.Fatalf("near record %+v: times within five minutes must be kept", r)
	}
	if got.Keys["far"].T != latest || got.Keys["near"].T != latest-1 || got.Keys["gone"].T != latest || got.Resume.T != latest {
		t.Fatalf("keys %+v resume %+v", got.Keys, got.Resume)
	}
	if n := progressCount(t, s, "progress_keys", "t>?", latest) + progressCount(t, s, "progress_records", "updated_at>? OR first_cleared_at>?", latest, latest) + progressCount(t, s, "progress_games", "resume_t>?", latest); n != 0 {
		t.Fatalf("%d stored times are later than now + 5 min", n)
	}
	// So a wrong clock cannot pin a key: ten minutes later, a device with a right clock writes it and wins.
	progressNow = progressNow.Add(10 * time.Minute)
	defer func() { progressNow = progressNow.Add(-10 * time.Minute) }()
	after := progressPut(t, s, token, "snake", fmt.Sprintf(`{"keys":{"far":{"t":%d,"v":"\"right clock\""}},"resume":{"unit":"near","t":%d}}`, progressNow.UnixMilli(), progressNow.UnixMilli()))
	if *after.Keys["far"].V != `"right clock"` || after.Resume.Unit != "near" {
		t.Fatalf("the clamped key still wins: %s", progressJSON(after))
	}
}

func TestProgressForgetsTombstonesAfterNinetyDays(t *testing.T) {
	s := progressServer(t)
	token := progressUser(t, s, "ann")
	now := progressNow.UnixMilli()
	old, fresh := now-90*progressDay-1, now-90*progressDay
	body := fmt.Sprintf(`{"keys":{"old-gone":{"t":%d,"gone":true},"fresh-gone":{"t":%d,"gone":true},"old-value":{"t":%d,"v":"1"}}}`, old, fresh, old)
	got := progressPut(t, s, token, "snake", body)
	if _, ok := got.Keys["old-gone"]; ok || !got.Keys["fresh-gone"].Gone || got.Keys["old-value"].V == nil || len(got.Keys) != 2 {
		t.Fatalf("keys %+v: only the tombstone older than 90 days goes; an old value stays", got.Keys)
	}
	if n := progressCount(t, s, "progress_keys", "1=1"); n != 2 {
		t.Fatalf("%d key rows", n)
	}
	// An old tombstone still does its job in the push that carries it: it removes the older value, and then
	// neither is kept.
	older := fmt.Sprintf(`{"keys":{"save":{"t":%d,"v":"1"}}}`, old-1000)
	progressPut(t, s, token, "mines", older)
	got = progressPut(t, s, token, "mines", fmt.Sprintf(`{"keys":{"save":{"t":%d,"gone":true}}}`, old))
	if len(got.Keys) != 0 || progressCount(t, s, "progress_keys", "game='mines'") != 0 {
		t.Fatalf("keys %+v", got.Keys)
	}
	// A stored tombstone that grows old is dropped by the next write, and a push that changes nothing else
	// does not count as a change.
	progressNow = progressNow.Add(24 * time.Hour)
	defer func() { progressNow = progressNow.Add(-24 * time.Hour) }()
	same := progressPut(t, s, token, "snake", body)
	if _, ok := same.Keys["fresh-gone"]; ok || same.UpdatedAt != now {
		t.Fatalf("keys %+v updatedAt %d (want %d)", same.Keys, same.UpdatedAt, now)
	}
	changed := progressPut(t, s, token, "snake", `{"keys":{"new":{"t":5,"v":"1"}}}`)
	if changed.UpdatedAt != progressNow.UnixMilli() || progressCount(t, s, "progress_keys", "game='snake'") != 2 || progressCount(t, s, "progress_keys", "v IS NULL") != 0 {
		t.Fatalf("after a write: updatedAt %d, keys %+v", changed.UpdatedAt, changed.Keys)
	}
}

func TestProgressConcurrentPutsLoseNothing(t *testing.T) {
	s := progressServer(t)
	token := progressUser(t, s, "ann")
	bob := progressUser(t, s, "bob")
	h := s.routes()
	const devices, pushes = 12, 6
	do := func(method, path, tok, body string) int {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Authorization", "Bearer "+tok)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w.Code
	}
	var wg sync.WaitGroup
	fail := make(chan string, 1000)
	for d := 0; d < devices; d++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for p := 0; p < pushes; p++ {
				// Each push adds a unit and a key of its own and raises a shared unit and a shared key.
				n := d*pushes + p
				body := fmt.Sprintf(`{"records":[{"unit":"own-%d","kind":"level","status":2,"stars":1,"plays":1,"firstClearedAt":5,"updatedAt":5},
 {"unit":"shared","kind":"level","status":1,"stars":%d,"best":%d,"better":"high","plays":%d,"updatedAt":%d}],
 "keys":{"own-%d":{"t":5,"v":"%d"},"shared":{"t":%d,"v":"%d"}},"resume":{"unit":"own-%d","t":%d}}`, n, n, n, n, n, n, n, n, n, n, n)
				if code := do("PUT", "/api/progress/plus-pals", token, body); code != 200 {
					fail <- fmt.Sprintf("put %d: status %d", n, code)
				}
			}
		}()
	}
	// Meanwhile: other writers on the same database, and readers.
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for p := 0; p < 10; p++ {
				if code := do("POST", "/api/scores", bob, fmt.Sprintf(`{"game":"snake","score":%d}`, i*10+p)); code != 204 {
					fail <- fmt.Sprintf("score: status %d", code)
				}
				if code := do("PUT", "/api/progress/snake", bob, fmt.Sprintf(`{"keys":{"k%d":{"t":%d,"v":"1"}}}`, i, p)); code != 200 {
					fail <- fmt.Sprintf("bob put: status %d", code)
				}
				if code := do("GET", "/api/progress/plus-pals", token, ""); code != 200 {
					fail <- fmt.Sprintf("get: status %d", code)
				}
				if code := do("GET", "/api/progress", token, ""); code != 200 {
					fail <- fmt.Sprintf("list: status %d", code)
				}
			}
		}()
	}
	wg.Wait()
	close(fail)
	for msg := range fail {
		t.Error(msg)
	}
	got := progressGet(t, s, token, "plus-pals")
	total := devices * pushes
	if len(got.Records) != total+1 || len(got.Keys) != total+1 {
		t.Fatalf("%d records and %d keys, want %d of each: a concurrent push was lost", len(got.Records), len(got.Keys), total+1)
	}
	last := strconv.Itoa(total - 1)
	for _, r := range got.Records {
		if r.Unit == "shared" && (r.Stars != int64(total-1) || *r.Best != float64(total-1) || r.Plays != int64(total-1)) {
			t.Fatalf("shared record %+v best %v, want the largest of every push", r, *r.Best)
		}
	}
	if *got.Keys["shared"].V != last || got.Resume.Unit != "own-"+last {
		t.Fatalf("shared key %q resume %+v, want the newest", *got.Keys["shared"].V, got.Resume)
	}
	if got := progressGet(t, s, bob, "snake"); len(got.Keys) != 4 {
		t.Fatalf("bob has %d keys, want 4", len(got.Keys))
	}
}

func TestProgressListSummarises(t *testing.T) {
	s := progressServer(t)
	ann, bob := progressUser(t, s, "ann"), progressUser(t, s, "bob")
	// A level game: only its level records are counted, although it also has a mode and a whole-game record
	// with more stars and newer times.
	progressPut(t, s, ann, "plus-pals", `{"epoch":2,"records":[
 {"unit":"1-1","kind":"level","status":2,"stars":3,"plays":4,"firstClearedAt":100,"updatedAt":100},
 {"unit":"1-2","kind":"level","status":2,"stars":2,"plays":1,"firstClearedAt":300,"updatedAt":300},
 {"unit":"1-3","kind":"level","status":1,"stars":0,"plays":0,"firstClearedAt":0,"updatedAt":300},
 {"unit":"2-1","kind":"level","status":0,"stars":0,"plays":0,"firstClearedAt":0,"updatedAt":200},
 {"unit":"daily","kind":"mode","status":2,"stars":50,"plays":9,"firstClearedAt":900,"updatedAt":900},
 {"unit":"","kind":"game","status":2,"stars":40,"best":5,"better":"high","plays":9,"firstClearedAt":950,"updatedAt":950}],
 "keys":{"save":{"t":950,"v":"{\"SECRET\":1}"}},"resume":{"unit":"1-3","t":940}}`)
	// A game with only the whole-game record: that one is reported.
	progressPut(t, s, ann, "snake", `{"records":[{"unit":"","kind":"game","status":2,"stars":0,"best":120,"better":"high","plays":7,"firstClearedAt":10,"updatedAt":20}]}`)
	// A game with modes and the whole-game record but no levels: the whole-game record again.
	progressPut(t, s, ann, "block-drop", `{"records":[
 {"unit":"all","kind":"game","status":1,"stars":4,"plays":7,"firstClearedAt":0,"updatedAt":20},
 {"unit":"endless","kind":"mode","status":2,"stars":9,"plays":7,"firstClearedAt":10,"updatedAt":90}],"resume":{"unit":"endless","t":90}}`)
	// A game with keys only, and one with only a mode: nothing to count.
	progressPut(t, s, ann, "mines", `{"keys":{"settings":{"t":1,"v":"{}"}}}`)
	progressPut(t, s, ann, "stack", `{"records":[{"unit":"zen","kind":"mode","status":2,"stars":3,"plays":1,"firstClearedAt":1,"updatedAt":1}]}`)
	progressPut(t, s, bob, "bobs-game", `{"records":[{"unit":"b","kind":"level","status":2,"stars":9}]}`)

	w := progressDo(s, "GET", "/api/progress", ann, "")
	if w.Code != 200 {
		t.Fatalf("status %d: %s", w.Code, w.Body.String())
	}
	var list struct {
		Games map[string]json.RawMessage `json:"games"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &list); err != nil {
		t.Fatal(err)
	}
	now := progressNow.UnixMilli()
	want := map[string]string{
		"plus-pals":  fmt.Sprintf(`{"epoch":2,"updatedAt":%d,"resume":{"unit":"1-3","t":940},"summary":{"cleared":2,"units":4,"stars":5,"lastUnit":"1-3"}}`, now),
		"snake":      fmt.Sprintf(`{"epoch":0,"updatedAt":%d,"summary":{"cleared":1,"units":1,"stars":0,"lastUnit":""}}`, now),
		"block-drop": fmt.Sprintf(`{"epoch":0,"updatedAt":%d,"resume":{"unit":"endless","t":90},"summary":{"cleared":0,"units":1,"stars":4,"lastUnit":"all"}}`, now),
		"mines":      fmt.Sprintf(`{"epoch":0,"updatedAt":%d,"summary":{"cleared":0,"units":0,"stars":0,"lastUnit":""}}`, now),
		"stack":      fmt.Sprintf(`{"epoch":0,"updatedAt":%d,"summary":{"cleared":0,"units":0,"stars":0,"lastUnit":""}}`, now),
	}
	if len(list.Games) != len(want) {
		t.Fatalf("%d games listed, want %d: %s", len(list.Games), len(want), w.Body.String())
	}
	for game, text := range want {
		if got := string(list.Games[game]); got != text {
			t.Errorf("%s:\n got %s\nwant %s", game, got, text)
		}
	}
	// No records and no keys in the list.
	if body := w.Body.String(); strings.Contains(body, "SECRET") || strings.Contains(body, "records") || strings.Contains(body, "keys") {
		t.Fatalf("the list carries records or keys: %s", body)
	}
	// lastUnit follows the newest level; on equal times the larger unit.
	progressPut(t, s, ann, "plus-pals", `{"epoch":2,"records":[{"unit":"2-1","kind":"level","status":2,"stars":1,"plays":1,"firstClearedAt":990,"updatedAt":990}]}`)
	w = progressDo(s, "GET", "/api/progress", ann, "")
	if !strings.Contains(w.Body.String(), `"summary":{"cleared":3,"units":4,"stars":6,"lastUnit":"2-1"}`) {
		t.Fatalf("after clearing 2-1: %s", w.Body.String())
	}
	// A reset empties the summary and keeps the game listed with its new epoch.
	progressPut(t, s, ann, "plus-pals", `{"epoch":3}`)
	w = progressDo(s, "GET", "/api/progress", ann, "")
	if !strings.Contains(w.Body.String(), fmt.Sprintf(`"plus-pals":{"epoch":3,"updatedAt":%d,"summary":{"cleared":0,"units":0,"stars":0,"lastUnit":""}}`, now)) {
		t.Fatalf("after a reset: %s", w.Body.String())
	}
}

func TestProgressCORSAllowsPutAndDelete(t *testing.T) {
	s := progressServer(t)
	for _, method := range []string{"PUT", "DELETE"} {
		r := httptest.NewRequest(http.MethodOptions, "/api/progress/snake", nil)
		r.Header.Set("Origin", "https://games.integ.life")
		r.Header.Set("Access-Control-Request-Method", method)
		r.Header.Set("Access-Control-Request-Headers", "authorization, content-type")
		w := httptest.NewRecorder()
		s.routes().ServeHTTP(w, r)
		if w.Code != http.StatusNoContent || !strings.Contains(w.Header().Get("Access-Control-Allow-Methods"), method) || w.Header().Get("Access-Control-Allow-Origin") != "https://games.integ.life" || !strings.Contains(w.Header().Get("Access-Control-Allow-Headers"), "Authorization") {
			t.Fatalf("preflight for %s: status %d headers %v", method, w.Code, w.Header())
		}
	}
	r := httptest.NewRequest(http.MethodOptions, "/api/progress/snake", nil)
	r.Header.Set("Origin", "https://elsewhere.example")
	w := httptest.NewRecorder()
	s.routes().ServeHTTP(w, r)
	if w.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatalf("another origin was allowed: %v", w.Header())
	}
}

// progressOldSchema is the schema as the binary before account progress created it (main.go migrate plus
// puzzleSchema at that commit), frozen here: the upgrade test starts from it.
const progressOldSchema = `PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT, subject TEXT NOT NULL UNIQUE, email TEXT NOT NULL, display_name TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS scores(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, game_slug TEXT NOT NULL, best_score INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(user_id, game_slug));
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS scores_rank ON scores(best_score DESC);
CREATE TABLE IF NOT EXISTS puzzle_events(id INTEGER PRIMARY KEY AUTOINCREMENT, game TEXT NOT NULL, level TEXT NOT NULL, event TEXT NOT NULL, par INTEGER NOT NULL, moves INTEGER NOT NULL, ms INTEGER NOT NULL, hints INTEGER NOT NULL, undos INTEGER NOT NULL, resets INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS puzzle_events_lookup ON puzzle_events(game, level, event);`

func TestProgressUpgradesAnOldDatabaseAndKeepsItsData(t *testing.T) {
	path := t.TempDir() + "/games.db"
	// The old binary: a plain open and the old schema, then some life.
	old, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	expires := time.Now().Add(time.Hour).UnixMilli()
	for _, stmt := range []string{
		progressOldSchema,
		`INSERT INTO users(subject,email,display_name,created_at) VALUES('s1','ann@example.com','ann',1),('s2','bob@example.com','bob',2)`,
		fmt.Sprintf(`INSERT INTO sessions(token,user_id,expires_at) VALUES('ann-session',1,%d),('bob-session',2,%d)`, expires, expires),
		`INSERT INTO scores(user_id,game_slug,best_score,updated_at) VALUES(1,'snake',120,5),(1,'mines',30,6),(2,'snake',77,7)`,
		`INSERT INTO puzzle_events(game,level,event,par,moves,ms,hints,undos,resets,created_at) VALUES('frost-glide','L1','start',7,0,0,0,0,0,8),('frost-glide','L1','clear',7,9,41000,0,2,0,9)`,
	} {
		if _, err := old.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}
	dump := func(db *sql.DB) string {
		var out []string
		for _, q := range []string{
			`SELECT id||'|'||subject||'|'||email||'|'||display_name||'|'||created_at FROM users ORDER BY id`,
			`SELECT token||'|'||user_id||'|'||expires_at FROM sessions ORDER BY token`,
			`SELECT user_id||'|'||game_slug||'|'||best_score||'|'||updated_at FROM scores ORDER BY user_id,game_slug`,
			`SELECT id||'|'||game||'|'||level||'|'||event||'|'||par||'|'||moves||'|'||ms||'|'||hints||'|'||undos||'|'||resets||'|'||created_at FROM puzzle_events ORDER BY id`,
			`SELECT type||'|'||name||'|'||sql FROM sqlite_master WHERE name NOT LIKE 'progress_%' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
		} {
			rows, err := db.Query(q)
			if err != nil {
				t.Fatal(err)
			}
			for rows.Next() {
				var line string
				if err := rows.Scan(&line); err != nil {
					t.Fatal(err)
				}
				out = append(out, line)
			}
			rows.Close()
		}
		return strings.Join(out, "\n")
	}
	before := dump(old)
	if strings.Count(before, "\n") < 12 {
		t.Fatalf("the old database is not what this test expects:\n%s", before)
	}
	if err := old.Close(); err != nil {
		t.Fatal(err)
	}

	// The new binary starts on that file, twice.
	for start := 1; start <= 2; start++ {
		db, err := openDB(path)
		if err != nil {
			t.Fatalf("start %d on the old database: %v", start, err)
		}
		if after := dump(db); after != before {
			t.Fatalf("start %d changed existing tables or rows:\nbefore\n%s\nafter\n%s", start, before, after)
		}
		s := &server{db: db, progress: newProgressSync()}
		s.progress.now = func() time.Time { return progressNow }
		// Old features still work on the old rows ...
		w := progressDo(s, "GET", "/api/leaderboard", "", "")
		if w.Code != 200 || !strings.Contains(w.Body.String(), `{"name":"ann","score":150,"games":2}`) || !strings.Contains(w.Body.String(), `{"name":"bob","score":77,"games":1}`) {
			t.Fatalf("leaderboard after upgrade: %s", w.Body.String())
		}
		if w := progressDo(s, "GET", "/api/puzzle-stats?game=frost-glide", "", ""); w.Code != 200 || !strings.Contains(w.Body.String(), `"starts":1,"clears":1`) {
			t.Fatalf("puzzle stats after upgrade: %s", w.Body.String())
		}
		if w := progressDo(s, "GET", "/api/me", "ann-session", ""); w.Code != 200 || !strings.Contains(w.Body.String(), `"name":"ann"`) {
			t.Fatalf("an old session after upgrade: status %d", w.Code)
		}
		// ... and the new one works for the old accounts. The second start finds the first start's progress.
		if start == 1 {
			progressSame(t, "before the first push", progressGet(t, s, "ann-session", "snake"), gameProgress{})
			progressPut(t, s, "ann-session", "snake", progressSample)
		}
		progressSame(t, "progress of an old account", progressGet(t, s, "ann-session", "snake"), progressParse(t, progressSample))
		progressSame(t, "another old account", progressGet(t, s, "bob-session", "snake"), gameProgress{})
		if err := db.Close(); err != nil {
			t.Fatal(err)
		}
	}
}

func TestProgressGoesWhenTheUserIsDeleted(t *testing.T) {
	s := progressServer(t)
	ann, bob := progressUser(t, s, "ann"), progressUser(t, s, "bob")
	progressPut(t, s, ann, "snake", progressSample)
	progressPut(t, s, ann, "mines", progressSample)
	progressPut(t, s, bob, "snake", progressSample)
	// On any pooled connection: openDB turns foreign keys on for each of them.
	for i := 0; i < 3; i++ {
		conn, err := s.db.Conn(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close()
		var on int
		if err := conn.QueryRowContext(context.Background(), `PRAGMA foreign_keys`).Scan(&on); err != nil || on != 1 {
			t.Fatalf("foreign keys on connection %d: %d (%v)", i, on, err)
		}
	}
	if _, err := s.db.Exec(`DELETE FROM users WHERE subject='sub-ann'`); err != nil {
		t.Fatal(err)
	}
	if g, r, k := progressCount(t, s, "progress_games", "1=1"), progressCount(t, s, "progress_records", "1=1"), progressCount(t, s, "progress_keys", "1=1"); g != 1 || r != 2 || k != 2 {
		t.Fatalf("after deleting ann: %d games %d records %d keys, want bob's 1, 2, 2", g, r, k)
	}
	progressSame(t, "bob", progressGet(t, s, bob, "snake"), progressParse(t, progressSample))
}

// The summary cases shared with the TypeScript client (tests/fixtures/progress-summary.json): what GET
// /api/progress counts as a level. Flags and second bests of a level are mode records and are never counted.
func TestProgressSummaryFixture(t *testing.T) {
	raw, err := os.ReadFile("../tests/fixtures/progress-summary.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name    string           `json:"name"`
		Records []progressRecord `json:"records"`
		Want    progressSummary  `json:"want"`
	}
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}
	if len(cases) < 6 {
		t.Fatalf("only %d fixture cases", len(cases))
	}
	for i, c := range cases {
		t.Run(c.Name, func(t *testing.T) {
			s := progressServer(t)
			token := progressUser(t, s, fmt.Sprintf("sum%d", i))
			body := progressBody(gameProgress{Records: c.Records, Keys: map[string]progressKey{}})
			if w := progressDo(s, "PUT", "/api/progress/hop", token, body); w.Code != 200 {
				t.Fatalf("PUT: %d %s", w.Code, w.Body.String())
			}
			w := progressDo(s, "GET", "/api/progress", token, "")
			var got struct {
				Games map[string]struct {
					Summary progressSummary `json:"summary"`
				} `json:"games"`
			}
			if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
				t.Fatal(err)
			}
			if len(c.Records) == 0 {
				if len(got.Games) != 0 {
					t.Fatalf("an empty game is listed: %s", w.Body.String())
				}
				return
			}
			if got.Games["hop"].Summary != c.Want {
				t.Fatalf("summary %+v, want %+v", got.Games["hop"].Summary, c.Want)
			}
		})
	}
}
