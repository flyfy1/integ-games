package main

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// puzzleServer has a rate limit high enough that only the rate-limit test meets it.
func puzzleServer(t *testing.T) *server {
	t.Helper()
	s := testServer(t)
	s.puzzle = newPuzzleStats()
	s.puzzle.rate = 1 << 30
	return s
}

func puzzlePost(s *server, body string, headers ...string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(http.MethodPost, "/api/puzzle-stats", strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	for i := 0; i+1 < len(headers); i += 2 {
		r.Header.Set(headers[i], headers[i+1])
	}
	w := httptest.NewRecorder()
	s.routes().ServeHTTP(w, r)
	return w
}

func puzzleGet(t *testing.T, s *server) []puzzleLevelStats {
	t.Helper()
	w := httptest.NewRecorder()
	s.routes().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/puzzle-stats?game=frost-glide", nil))
	if w.Code != 200 {
		t.Fatalf("summary status %d: %s", w.Code, w.Body.String())
	}
	var out []puzzleLevelStats
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func puzzleMust(t *testing.T, s *server, body string) {
	t.Helper()
	if w := puzzlePost(s, body); w.Code != http.StatusNoContent {
		t.Fatalf("post %s: status %d: %s", body, w.Code, w.Body.String())
	}
}

func puzzleClear(level string, moves, ms, hints, undos, resets int) string {
	return fmt.Sprintf(`{"game":"frost-glide","level":%q,"event":"clear","par":7,"moves":%d,"ms":%d,"hints":%d,"undos":%d,"resets":%d}`, level, moves, ms, hints, undos, resets)
}

func puzzleRows(t *testing.T, s *server, where string) int {
	t.Helper()
	var n int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM puzzle_events WHERE ` + where).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestPuzzleStatsStoresStartAndClearWithoutASession(t *testing.T) {
	s := puzzleServer(t)
	// No Authorization header, then a meaningless one: neither matters.
	w := puzzlePost(s, `{"game":"frost-glide","level":"1x9k2a","event":"start","par":7}`)
	if w.Code != http.StatusNoContent || w.Body.Len() != 0 {
		t.Fatalf("start: status %d body %q", w.Code, w.Body.String())
	}
	w = puzzlePost(s, puzzleClear("1x9k2a", 9, 41000, 1, 2, 3), "Authorization", "Bearer nonsense")
	if w.Code != http.StatusNoContent || w.Body.Len() != 0 {
		t.Fatalf("clear: status %d body %q", w.Code, w.Body.String())
	}
	// A start carries no play counters, whatever the client sent along.
	puzzleMust(t, s, `{"game":"frost-glide","level":"1x9k2a","event":"start","par":7,"moves":55,"ms":66,"hints":1,"undos":1,"resets":1}`)
	if n := puzzleRows(t, s, `event='start' AND par=7 AND moves=0 AND ms=0 AND hints=0 AND undos=0 AND resets=0 AND created_at>0`); n != 2 {
		t.Fatalf("start rows %d, want 2", n)
	}
	if n := puzzleRows(t, s, `event='clear' AND par=7 AND moves=9 AND ms=41000 AND hints=1 AND undos=2 AND resets=3`); n != 1 {
		t.Fatalf("clear rows %d, want 1", n)
	}
	got := puzzleGet(t, s)
	want := puzzleLevelStats{Level: "1x9k2a", Par: 7, Starts: 2, Clears: 1, AvgMoves: 9, MedianMoves: 9, AvgMS: 41000, MedianMS: 41000, AvgHints: 1, AvgUndos: 2, AvgResets: 3}
	if len(got) != 1 || got[0] != want {
		t.Fatalf("summary %+v, want %+v", got, want)
	}
}

func TestPuzzleStatsStoresNoIdentifier(t *testing.T) {
	s := puzzleServer(t)
	w := puzzlePost(s, puzzleClear("a", 1, 1, 0, 0, 0), "CF-Connecting-IP", "203.0.113.77", "User-Agent", "TellTaleBrowser/9", "Cookie", "sid=telltale", "Authorization", "Bearer telltale")
	if w.Code != http.StatusNoContent {
		t.Fatalf("status %d", w.Code)
	}
	rows, err := s.db.Query(`SELECT name FROM pragma_table_info('puzzle_events') ORDER BY cid`)
	if err != nil {
		t.Fatal(err)
	}
	var cols []string
	for rows.Next() {
		var c string
		_ = rows.Scan(&c)
		cols = append(cols, c)
	}
	rows.Close()
	if got := strings.Join(cols, ","); got != "id,game,level,event,par,moves,ms,hints,undos,resets,created_at" {
		t.Fatalf("columns %s", got)
	}
	var game, level, event string
	var nums [7]int64
	if err := s.db.QueryRow(`SELECT game,level,event,par,moves,ms,hints,undos,resets,created_at FROM puzzle_events`).Scan(&game, &level, &event, &nums[0], &nums[1], &nums[2], &nums[3], &nums[4], &nums[5], &nums[6]); err != nil {
		t.Fatal(err)
	}
	if all := fmt.Sprint(game, level, event, nums); strings.Contains(all, "203.0.113") || strings.Contains(strings.ToLower(all), "telltale") {
		t.Fatalf("row carries an identifier: %s", all)
	}
	if w.Header().Get("Set-Cookie") != "" {
		t.Fatal("response sets a cookie")
	}
}

func TestPuzzleStatsRejectsInvalidInput(t *testing.T) {
	s := puzzleServer(t)
	ok := map[string]any{"game": "frost-glide", "level": "abc", "event": "clear", "par": 7, "moves": 9, "ms": 1000, "hints": 0, "undos": 0, "resets": 0}
	with := func(k string, v any) string {
		m := map[string]any{}
		for key, val := range ok {
			m[key] = val
		}
		if v == nil {
			delete(m, k)
		} else {
			m[k] = v
		}
		raw, _ := json.Marshal(m)
		return string(raw)
	}
	bad := map[string]string{
		"empty body":          ``,
		"not json":            `{"game":`,
		"array":               `[]`,
		"missing game":        with("game", nil),
		"unknown game":        with("game", "nope"),
		"leaderboard game":    with("game", "snake"),
		"missing level":       with("level", nil),
		"empty level":         with("level", ""),
		"long level":          with("level", strings.Repeat("a", 41)),
		"level with space":    with("level", "a b"),
		"level with slash":    with("level", "a/b"),
		"level with newline":  with("level", "abc\n"),
		"level not ascii":     with("level", "关卡"),
		"level as number":     with("level", 3),
		"missing event":       with("event", nil),
		"unknown event":       with("event", "finish"),
		"event wrong case":    with("event", "Clear"),
		"negative par":        with("par", -1),
		"par too big":         with("par", 1001),
		"negative moves":      with("moves", -1),
		"moves too big":       with("moves", 100001),
		"negative ms":         with("ms", -1),
		"ms too big":          with("ms", 86400001),
		"negative hints":      with("hints", -1),
		"hints too big":       with("hints", 100001),
		"negative undos":      with("undos", -1),
		"undos too big":       with("undos", 100001),
		"negative resets":     with("resets", -1),
		"resets too big":      with("resets", 100001),
		"fractional moves":    with("moves", 1.5),
		"moves as string":     with("moves", "9"),
		"ms beyond int64":     strings.Replace(with("ms", 1), `"ms":1`, `"ms":99999999999999999999`, 1),
		"start with bad par":  `{"game":"frost-glide","level":"abc","event":"start","par":-3}`,
		"start with bad move": `{"game":"frost-glide","level":"abc","event":"start","par":3,"moves":-1}`,
		"oversized body":      `{"game":"frost-glide","level":"abc","event":"start","par":3,"pad":"` + strings.Repeat("x", puzzleMaxRequest) + `"}`,
	}
	for name, body := range bad {
		w := puzzlePost(s, body)
		var p map[string]string
		_ = json.Unmarshal(w.Body.Bytes(), &p)
		if w.Code != http.StatusBadRequest || p["error"] == "" {
			t.Errorf("%s: status %d body %q, want 400 with an error", name, w.Code, w.Body.String())
		}
	}
	if n := puzzleRows(t, s, `1=1`); n != 0 {
		t.Fatalf("%d rows stored from invalid input", n)
	}
	// The limits themselves are accepted.
	for _, body := range []string{
		with("level", strings.Repeat("Z", 40)), with("level", "a_B-9"), with("par", 0), with("par", 1000),
		with("moves", 0), with("moves", 100000), with("ms", 86400000), with("hints", 100000), with("undos", 100000), with("resets", 100000),
		`{"game":"frost-glide","level":"abc","event":"start","par":3,"later_field":true}`,
	} {
		puzzleMust(t, s, body)
	}

	for _, path := range []string{"/api/puzzle-stats", "/api/puzzle-stats?game=", "/api/puzzle-stats?game=snake", "/api/puzzle-stats?game=nope"} {
		w := httptest.NewRecorder()
		s.routes().ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
		if w.Code != http.StatusBadRequest {
			t.Errorf("GET %s: status %d, want 400", path, w.Code)
		}
	}
}

func TestPuzzleStatsLeavesScoresAlone(t *testing.T) {
	s := puzzleServer(t)
	result, _ := s.db.Exec(`INSERT INTO users(subject,email,display_name,created_at) VALUES('subject','player@example.com','player',1)`)
	uid, _ := result.LastInsertId()
	_, _ = s.db.Exec(`INSERT INTO sessions(token,user_id,expires_at) VALUES('session',?,?)`, uid, time.Now().Add(time.Hour).UnixMilli())
	r := httptest.NewRequest(http.MethodPost, "/api/scores", strings.NewReader(`{"game":"frost-glide","score":10}`))
	r.Header.Set("Authorization", "Bearer session")
	w := httptest.NewRecorder()
	s.routes().ServeHTTP(w, r)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("a puzzle game was accepted as a score: status %d", w.Code)
	}
}

func TestPuzzleStatsAggregates(t *testing.T) {
	s := puzzleServer(t)
	if got := puzzleGet(t, s); got == nil || len(got) != 0 {
		t.Fatalf("empty summary %#v, want []", got)
	}
	w := httptest.NewRecorder()
	s.routes().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/puzzle-stats?game=frost-glide", nil))
	if strings.TrimSpace(w.Body.String()) != "[]" {
		t.Fatalf("empty summary body %q, want []", w.Body.String())
	}

	start := func(level string, par int) string {
		return fmt.Sprintf(`{"game":"frost-glide","level":%q,"event":"start","par":%d}`, level, par)
	}
	// "odd": three clears, posted out of order. "even": four clears. "none": starts only. "solo": a clear with no start.
	for _, body := range []string{
		start("odd", 7), start("odd", 7), start("odd", 7), start("odd", 7), start("odd", 7),
		puzzleClear("odd", 30, 9000, 3, 6, 0), puzzleClear("odd", 10, 1000, 0, 0, 3), puzzleClear("odd", 11, 2000, 0, 1, 0),
		start("even", 7), start("even", 7),
		puzzleClear("even", 40, 500, 0, 0, 0), puzzleClear("even", 10, 100, 1, 0, 0), puzzleClear("even", 13, 400, 0, 0, 0), puzzleClear("even", 20, 201, 0, 2, 1),
		start("none", 4), start("none", 5),
		puzzleClear("solo", 8, 800, 0, 0, 0),
		// The level was retuned from par 9 to par 7: the newest row decides, here a clear that reads before the starts.
		start("retuned", 9), start("retuned", 9), puzzleClear("retuned", 8, 800, 0, 0, 0),
	} {
		puzzleMust(t, s, body)
	}
	got := puzzleGet(t, s)
	want := []puzzleLevelStats{
		{Level: "even", Par: 7, Starts: 2, Clears: 4, AvgMoves: 20.75, MedianMoves: 16.5, AvgMS: 300.25, MedianMS: 300.5, AvgHints: 0.25, AvgUndos: 0.5, AvgResets: 0.25},
		{Level: "none", Par: 5, Starts: 2, Clears: 0},
		{Level: "odd", Par: 7, Starts: 5, Clears: 3, AvgMoves: 17, MedianMoves: 11, AvgMS: 4000, MedianMS: 2000, AvgHints: 1, AvgUndos: 7.0 / 3, AvgResets: 1},
		{Level: "retuned", Par: 7, Starts: 2, Clears: 1, AvgMoves: 8, MedianMoves: 8, AvgMS: 800, MedianMS: 800},
		{Level: "solo", Par: 7, Starts: 0, Clears: 1, AvgMoves: 8, MedianMoves: 8, AvgMS: 800, MedianMS: 800},
	}
	if len(got) != len(want) {
		t.Fatalf("summary has %d levels, want %d: %+v", len(got), len(want), got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("level %d:\n got %+v\nwant %+v", i, got[i], want[i])
		}
	}

	// Every field is present as a number, also for a level nobody has cleared.
	w = httptest.NewRecorder()
	s.routes().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/puzzle-stats?game=frost-glide", nil))
	if ct := w.Header().Get("Content-Type"); ct != "application/json" {
		t.Fatalf("content type %q", ct)
	}
	var raw []map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &raw); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"par", "starts", "clears", "avg_moves", "median_moves", "avg_ms", "median_ms", "avg_hints", "avg_undos", "avg_resets"} {
		if v, isNumber := raw[1][key].(float64); !isNumber || (key != "par" && key != "starts" && v != 0) {
			t.Errorf("level without clears: %s = %#v", key, raw[1][key])
		}
	}
	if len(raw[1]) != 11 || raw[1]["level"] != "none" {
		t.Errorf("level without clears: %#v", raw[1])
	}
}

func TestMedian(t *testing.T) {
	for _, test := range []struct {
		in   []int64
		want float64
	}{{nil, 0}, {[]int64{5}, 5}, {[]int64{9, 1}, 5}, {[]int64{2, 1}, 1.5}, {[]int64{3, 1, 2}, 2}, {[]int64{4, 1, 3, 2}, 2.5}, {[]int64{7, 7, 7, 1, 9}, 7}} {
		if got := median(append([]int64{}, test.in...)); got != test.want {
			t.Errorf("median(%v) = %v, want %v", test.in, got, test.want)
		}
	}
}

func TestPuzzleStatsSummaryHandlesAFullLevel(t *testing.T) {
	s := puzzleServer(t)
	tx, err := s.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	const n = 40000
	for i := 0; i < n; i++ {
		// moves 1..n in a scrambled order (7919 is coprime with n).
		if _, err := tx.Exec(`INSERT INTO puzzle_events(game,level,event,par,moves,ms,hints,undos,resets,created_at) VALUES('frost-glide',?,'clear',7,?,?,0,0,0,1)`, fmt.Sprintf("L%d", i%8), (i*7919)%n+1, i); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	began := time.Now()
	got := puzzleGet(t, s)
	if took := time.Since(began); took > 5*time.Second {
		t.Fatalf("summary over %d rows took %s", n, took)
	}
	clears := 0
	for _, l := range got {
		clears += l.Clears
	}
	if len(got) != 8 || clears != n {
		t.Fatalf("%d levels, %d clears", len(got), clears)
	}
}

func TestPuzzleStatsRateLimitPerAddress(t *testing.T) {
	s := testServer(t)
	s.puzzle = newPuzzleStats()
	s.puzzle.rate = 5
	now := time.Unix(1_800_000_000, 0)
	s.puzzle.now = func() time.Time { return now }
	body := `{"game":"frost-glide","level":"abc","event":"start","par":3}`
	for i := 0; i < 5; i++ {
		if w := puzzlePost(s, body, "CF-Connecting-IP", "203.0.113.9"); w.Code != http.StatusNoContent {
			t.Fatalf("request %d: status %d", i, w.Code)
		}
	}
	w := puzzlePost(s, body, "CF-Connecting-IP", "203.0.113.9")
	if w.Code != http.StatusTooManyRequests || w.Header().Get("Retry-After") == "" || !strings.Contains(w.Body.String(), `"error"`) {
		t.Fatalf("over the limit: status %d headers %v body %q", w.Code, w.Header(), w.Body.String())
	}
	// Reads share the budget, and an invalid request spends from it too.
	r := httptest.NewRequest(http.MethodGet, "/api/puzzle-stats?game=frost-glide", nil)
	r.Header.Set("CF-Connecting-IP", "203.0.113.9")
	w = httptest.NewRecorder()
	s.routes().ServeHTTP(w, r)
	if w.Code != http.StatusTooManyRequests {
		t.Fatalf("read over the limit: status %d", w.Code)
	}
	// Another address is unaffected; so is a request with no edge header, keyed by its socket address.
	if w := puzzlePost(s, body, "CF-Connecting-IP", "198.51.100.4"); w.Code != http.StatusNoContent {
		t.Fatalf("other address: status %d", w.Code)
	}
	if w := puzzlePost(s, body); w.Code != http.StatusNoContent {
		t.Fatalf("no edge header: status %d", w.Code)
	}
	if n := puzzleRows(t, s, `1=1`); n != 7 {
		t.Fatalf("%d rows, want 7", n)
	}
	// The window ends and the first address is let in again; stale entries are swept.
	now = now.Add(puzzleRateWindow)
	if w := puzzlePost(s, body, "CF-Connecting-IP", "203.0.113.9"); w.Code != http.StatusNoContent {
		t.Fatalf("after the window: status %d", w.Code)
	}
	if len(s.puzzle.hits) != 1 {
		t.Fatalf("%d addresses still tracked, want 1", len(s.puzzle.hits))
	}
	for i := 0; i < 4; i++ {
		puzzlePost(s, `nonsense`, "CF-Connecting-IP", "203.0.113.9")
	}
	if w := puzzlePost(s, body, "CF-Connecting-IP", "203.0.113.9"); w.Code != http.StatusTooManyRequests {
		t.Fatalf("invalid requests did not count: status %d", w.Code)
	}
}

func TestPuzzleStatsRateLimitTableIsBounded(t *testing.T) {
	p := newPuzzleStats()
	for i := 0; i < puzzleRateMaxIPs+50; i++ {
		if !p.allow(fmt.Sprintf("ip-%d", i)) {
			t.Fatalf("address %d refused", i)
		}
	}
	if len(p.hits) > puzzleRateMaxIPs {
		t.Fatalf("%d addresses tracked, cap %d", len(p.hits), puzzleRateMaxIPs)
	}
}

func TestPuzzleStatsRowCaps(t *testing.T) {
	s := puzzleServer(t)
	s.puzzle.perEvent = 3
	s.puzzle.maxLevels = 2
	start := func(level string) string {
		return fmt.Sprintf(`{"game":"frost-glide","level":%q,"event":"start","par":3}`, level)
	}
	// Past the cap a post is still answered 204 and silently dropped.
	for i := 0; i < 6; i++ {
		puzzleMust(t, s, start("a"))
	}
	if n := puzzleRows(t, s, `level='a' AND event='start'`); n != 3 {
		t.Fatalf("%d start rows, want 3", n)
	}
	// Starts filling up do not crowd out clears: each event has its own allowance.
	for i := 0; i < 5; i++ {
		puzzleMust(t, s, puzzleClear("a", 10+i, 1000, 0, 0, 0))
	}
	if n := puzzleRows(t, s, `level='a'`); n != 6 {
		t.Fatalf("%d rows for the level, want 6", n)
	}
	// A third distinct level is dropped; the two known levels still take rows.
	puzzleMust(t, s, start("b"))
	puzzleMust(t, s, start("c"))
	puzzleMust(t, s, puzzleClear("c", 1, 1, 0, 0, 0))
	puzzleMust(t, s, start("b"))
	if n := puzzleRows(t, s, `level='c'`); n != 0 {
		t.Fatalf("%d rows for a level past the level cap", n)
	}
	if n := puzzleRows(t, s, `level='b'`); n != 2 {
		t.Fatalf("%d rows for level b, want 2", n)
	}
	got := puzzleGet(t, s)
	if len(got) != 2 || got[0].Starts != 3 || got[0].Clears != 3 || got[0].MedianMoves != 11 {
		t.Fatalf("summary after caps: %+v", got)
	}
}

func TestPuzzleStatsCORSMatchesOtherRoutes(t *testing.T) {
	s := puzzleServer(t)
	s.rooms = newRoomHub()
	corsHeaders := []string{"Access-Control-Allow-Origin", "Access-Control-Allow-Headers", "Access-Control-Allow-Methods", "Access-Control-Allow-Credentials", "Vary"}
	preflight := func(path, origin string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodOptions, path, nil)
		r.Header.Set("Origin", origin)
		r.Header.Set("Access-Control-Request-Method", "POST")
		r.Header.Set("Access-Control-Request-Headers", "content-type")
		w := httptest.NewRecorder()
		s.routes().ServeHTTP(w, r)
		return w
	}
	for _, origin := range []string{"https://games.integ.life", "http://localhost:5173", "https://evil.example"} {
		mine, theirs := preflight("/api/puzzle-stats", origin), preflight("/api/rooms", origin)
		if mine.Code != http.StatusNoContent || mine.Code != theirs.Code {
			t.Fatalf("%s: preflight status %d, rooms %d", origin, mine.Code, theirs.Code)
		}
		for _, h := range corsHeaders {
			if mine.Header().Get(h) != theirs.Header().Get(h) {
				t.Errorf("%s: %s = %q, rooms has %q", origin, h, mine.Header().Get(h), theirs.Header().Get(h))
			}
		}
	}
	w := preflight("/api/puzzle-stats", "https://games.integ.life")
	if w.Header().Get("Access-Control-Allow-Origin") != "https://games.integ.life" || !strings.Contains(w.Header().Get("Access-Control-Allow-Headers"), "Content-Type") || !strings.Contains(w.Header().Get("Access-Control-Allow-Methods"), "POST") {
		t.Fatalf("preflight from the site: %v", w.Header())
	}
	if w := preflight("/api/puzzle-stats", "https://evil.example"); w.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatalf("preflight from elsewhere was allowed: %v", w.Header())
	}
	if n := puzzleRows(t, s, `1=1`); n != 0 {
		t.Fatalf("a preflight stored %d rows", n)
	}

	body := `{"game":"frost-glide","level":"abc","event":"start","par":3}`
	w = puzzlePost(s, body, "Origin", "https://games.integ.life")
	if w.Code != http.StatusNoContent || w.Header().Get("Access-Control-Allow-Origin") != "https://games.integ.life" || w.Header().Get("Vary") != "Origin" {
		t.Fatalf("post from the site: status %d headers %v", w.Code, w.Header())
	}
	if w.Header().Get("Access-Control-Allow-Credentials") != "" || w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("post from the site: headers %v", w.Header())
	}
	// A failure is readable by the site too.
	if w := puzzlePost(s, `{}`, "Origin", "https://games.integ.life"); w.Code != 400 || w.Header().Get("Access-Control-Allow-Origin") != "https://games.integ.life" {
		t.Fatalf("invalid post from the site: status %d headers %v", w.Code, w.Header())
	}
	// Like the other routes, a foreign origin is served but gets no CORS grant, so its page cannot read the reply.
	if w := puzzlePost(s, body, "Origin", "https://evil.example"); w.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatalf("post from elsewhere was granted CORS: %v", w.Header())
	}
	r := httptest.NewRequest(http.MethodGet, "/api/puzzle-stats?game=frost-glide", nil)
	r.Header.Set("Origin", "https://games.integ.life")
	w = httptest.NewRecorder()
	s.routes().ServeHTTP(w, r)
	if w.Code != 200 || w.Header().Get("Access-Control-Allow-Origin") != "https://games.integ.life" {
		t.Fatalf("get from the site: status %d headers %v", w.Code, w.Header())
	}
}

func TestMigrateAddsPuzzleEventsToAnExistingDatabase(t *testing.T) {
	path := t.TempDir() + "/games.db"
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	// The schema a production database has today, with data in it.
	if _, err := db.Exec(`CREATE TABLE users(id INTEGER PRIMARY KEY AUTOINCREMENT, subject TEXT NOT NULL UNIQUE, email TEXT NOT NULL, display_name TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE TABLE scores(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, game_slug TEXT NOT NULL, best_score INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(user_id, game_slug));
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE INDEX scores_rank ON scores(best_score DESC);
INSERT INTO users(subject,email,display_name,created_at) VALUES('subject','player@example.com','player',1);
INSERT INTO scores(user_id,game_slug,best_score,updated_at) VALUES(1,'snake',120,1);`); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 3; i++ {
		if err := migrate(db); err != nil {
			t.Fatalf("migrate run %d: %v", i+1, err)
		}
		if i == 0 {
			if _, err := db.Exec(`INSERT INTO puzzle_events(game,level,event,par,moves,ms,hints,undos,resets,created_at) VALUES('frost-glide','abc','clear',3,4,5,0,0,0,1)`); err != nil {
				t.Fatal(err)
			}
		}
	}
	var score, events, tables, indexes int
	_ = db.QueryRow(`SELECT best_score FROM scores WHERE game_slug='snake'`).Scan(&score)
	_ = db.QueryRow(`SELECT COUNT(*) FROM puzzle_events`).Scan(&events)
	_ = db.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='puzzle_events'`).Scan(&tables)
	_ = db.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name=? AND tbl_name='puzzle_events'`, puzzleSchemaObject).Scan(&indexes)
	if score != 120 || events != 1 || tables != 1 || indexes != 1 {
		t.Fatalf("after migrating: score %d, events %d, tables %d, indexes %d", score, events, tables, indexes)
	}

	// The summary reads through the index rather than scanning and sorting the table.
	rows, err := db.Query(`EXPLAIN QUERY PLAN SELECT id,level,event,par,moves,ms,hints,undos,resets FROM puzzle_events WHERE game='frost-glide' ORDER BY level,event,id`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	plan := ""
	for rows.Next() {
		var a, b, c int
		var detail string
		_ = rows.Scan(&a, &b, &c, &detail)
		plan += detail + "; "
	}
	if !strings.Contains(plan, puzzleSchemaObject) || strings.Contains(plan, "TEMP B-TREE") {
		t.Fatalf("summary query does not use the index: %s", plan)
	}
}

func TestPuzzleStatsConcurrentPostsAllLandAndRespectTheCap(t *testing.T) {
	s := puzzleServer(t)
	s.puzzle.perEvent = 150
	ts := httptest.NewServer(s.routes())
	t.Cleanup(ts.Close)
	const workers, each = 20, 10
	codes := make(chan int, workers*each)
	for i := 0; i < workers; i++ {
		go func() {
			for j := 0; j < each; j++ {
				res, err := http.Post(ts.URL+"/api/puzzle-stats", "application/json", strings.NewReader(`{"game":"frost-glide","level":"abc","event":"start","par":3}`))
				if err != nil {
					codes <- -1
					continue
				}
				res.Body.Close()
				codes <- res.StatusCode
			}
		}()
	}
	for i := 0; i < workers*each; i++ {
		if code := <-codes; code != http.StatusNoContent {
			t.Fatalf("concurrent post: status %d", code)
		}
	}
	if n := puzzleRows(t, s, `1=1`); n != 150 {
		t.Fatalf("%d rows, want exactly the cap of 150", n)
	}
}
