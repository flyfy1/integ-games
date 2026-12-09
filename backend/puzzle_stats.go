package main

import (
	"encoding/json"
	"net/http"
	"regexp"
	"sort"
	"sync"
	"time"
)

// Anonymous per-level puzzle statistics. A browser posts one "start" and one "clear" per level; the owner reads
// the aggregates to see how hard each level really is. A row holds the game, the level and the counters and
// nothing else: no IP address, user agent, cookie or account. The per-IP rate limit below lives in memory only
// and is never written to the database or the log.

const (
	puzzleMaxRequest   = 2048
	puzzleRatePerIP    = 120 // requests per window per address, POST and GET together
	puzzleRateWindow   = time.Minute
	puzzleRateMaxIPs   = 20000 // addresses tracked at once; past this the table is cleared
	puzzleMaxPerEvent  = 5000  // rows kept per (game, level, event): at most 10,000 per (game, level)
	puzzleMaxLevels    = 200   // distinct levels kept per game
	puzzleMaxMoves     = 100_000
	puzzleMaxMS        = 86_400_000
	puzzleMaxPar       = 1000
	puzzleMaxCounter   = 100_000
	puzzleSchemaObject = "puzzle_events_lookup"
)

// puzzleGames is separate from validGames on purpose: validGames gates POST /api/scores, and a puzzle game
// that reports level statistics does not thereby get a leaderboard score.
var puzzleGames = map[string]bool{"frost-glide": true}

var puzzleLevelID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,40}$`)

const puzzleSchema = `CREATE TABLE IF NOT EXISTS puzzle_events(id INTEGER PRIMARY KEY AUTOINCREMENT, game TEXT NOT NULL, level TEXT NOT NULL, event TEXT NOT NULL, par INTEGER NOT NULL, moves INTEGER NOT NULL, ms INTEGER NOT NULL, hints INTEGER NOT NULL, undos INTEGER NOT NULL, resets INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ` + puzzleSchemaObject + ` ON puzzle_events(game, level, event);`

type puzzleWindow struct {
	start time.Time
	count int
}

type puzzleStats struct {
	mu        sync.Mutex
	write     sync.Mutex // one insert at a time: the pool has no busy timeout, so parallel writers would fail
	hits      map[string]*puzzleWindow
	swept     time.Time
	now       func() time.Time
	rate      int
	perEvent  int
	maxLevels int
}

func newPuzzleStats() *puzzleStats {
	return &puzzleStats{hits: map[string]*puzzleWindow{}, now: time.Now, rate: puzzleRatePerIP, perEvent: puzzleMaxPerEvent, maxLevels: puzzleMaxLevels}
}

// allow counts one request against the address's fixed window. Rejected requests are not counted, so a client
// that backs off for the rest of the window is let in again when it ends.
func (p *puzzleStats) allow(ip string) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	now := p.now()
	if now.Sub(p.swept) >= puzzleRateWindow {
		for k, w := range p.hits {
			if now.Sub(w.start) >= puzzleRateWindow {
				delete(p.hits, k)
			}
		}
		p.swept = now
	}
	w := p.hits[ip]
	if w == nil || now.Sub(w.start) >= puzzleRateWindow {
		if w == nil && len(p.hits) >= puzzleRateMaxIPs {
			p.hits = map[string]*puzzleWindow{}
		}
		w = &puzzleWindow{start: now}
		p.hits[ip] = w
	}
	if w.count >= p.rate {
		return false
	}
	w.count++
	return true
}

func (s *server) puzzleLimited(w http.ResponseWriter, r *http.Request) bool {
	if s.puzzle.allow(clientIP(r)) {
		return false
	}
	w.Header().Set("Retry-After", "60")
	problem(w, http.StatusTooManyRequests, "too many requests")
	return true
}

func (s *server) puzzleEvent(w http.ResponseWriter, r *http.Request) {
	if s.puzzleLimited(w, r) {
		return
	}
	var in struct {
		Game   string `json:"game"`
		Level  string `json:"level"`
		Event  string `json:"event"`
		Par    int64  `json:"par"`
		Moves  int64  `json:"moves"`
		MS     int64  `json:"ms"`
		Hints  int64  `json:"hints"`
		Undos  int64  `json:"undos"`
		Resets int64  `json:"resets"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, puzzleMaxRequest)).Decode(&in); err != nil {
		problem(w, 400, "invalid puzzle event")
		return
	}
	within := func(v, max int64) bool { return v >= 0 && v <= max }
	switch {
	case !puzzleGames[in.Game]:
		problem(w, 400, "invalid game")
		return
	case !puzzleLevelID.MatchString(in.Level):
		problem(w, 400, "invalid level")
		return
	case in.Event != "start" && in.Event != "clear":
		problem(w, 400, "invalid event")
		return
	case !within(in.Par, puzzleMaxPar) || !within(in.Moves, puzzleMaxMoves) || !within(in.MS, puzzleMaxMS) || !within(in.Hints, puzzleMaxCounter) || !within(in.Undos, puzzleMaxCounter) || !within(in.Resets, puzzleMaxCounter):
		problem(w, 400, "invalid numbers")
		return
	}
	if in.Event == "start" {
		in.Moves, in.MS, in.Hints, in.Undos, in.Resets = 0, 0, 0, 0, 0
	}
	// One statement checks both caps and inserts, so concurrent posts cannot overshoot. A row over a cap is
	// dropped and still answered 204: the sender has nothing useful to do with a failure.
	s.puzzle.write.Lock()
	_, err := s.db.Exec(`INSERT INTO puzzle_events(game,level,event,par,moves,ms,hints,undos,resets,created_at)
SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9,?10
WHERE (SELECT COUNT(*) FROM puzzle_events WHERE game=?1 AND level=?2 AND event=?3) < ?11
AND (EXISTS(SELECT 1 FROM puzzle_events WHERE game=?1 AND level=?2) OR (SELECT COUNT(DISTINCT level) FROM puzzle_events WHERE game=?1) < ?12)`,
		in.Game, in.Level, in.Event, in.Par, in.Moves, in.MS, in.Hints, in.Undos, in.Resets, time.Now().UnixMilli(), s.puzzle.perEvent, s.puzzle.maxLevels)
	s.puzzle.write.Unlock()
	if err != nil {
		problem(w, 500, "could not save puzzle event")
		return
	}
	w.WriteHeader(204)
}

type puzzleLevelStats struct {
	Level       string  `json:"level"`
	Par         int64   `json:"par"`
	Starts      int     `json:"starts"`
	Clears      int     `json:"clears"`
	AvgMoves    float64 `json:"avg_moves"`
	MedianMoves float64 `json:"median_moves"`
	AvgMS       float64 `json:"avg_ms"`
	MedianMS    float64 `json:"median_ms"`
	AvgHints    float64 `json:"avg_hints"`
	AvgUndos    float64 `json:"avg_undos"`
	AvgResets   float64 `json:"avg_resets"`
}

func (s *server) puzzleSummary(w http.ResponseWriter, r *http.Request) {
	if s.puzzleLimited(w, r) {
		return
	}
	game := r.URL.Query().Get("game")
	if !puzzleGames[game] {
		problem(w, 400, "invalid game")
		return
	}
	// One read in index order (no sort), so counts, averages and medians all describe the same snapshot.
	// The par reported for a level is the one on its newest row: a retuned level shows its current par.
	rows, err := s.db.Query(`SELECT id,level,event,par,moves,ms,hints,undos,resets FROM puzzle_events WHERE game=? ORDER BY level,event,id`, game)
	if err != nil {
		problem(w, 500, "could not load puzzle stats")
		return
	}
	defer rows.Close()
	out := []puzzleLevelStats{}
	var cur *puzzleLevelStats
	var moves, ms []int64
	var newest, sumMoves, sumMS, sumHints, sumUndos, sumResets int64
	flush := func() {
		if cur == nil {
			return
		}
		if n := float64(cur.Clears); n > 0 {
			cur.AvgMoves, cur.AvgMS = float64(sumMoves)/n, float64(sumMS)/n
			cur.AvgHints, cur.AvgUndos, cur.AvgResets = float64(sumHints)/n, float64(sumUndos)/n, float64(sumResets)/n
			cur.MedianMoves, cur.MedianMS = median(moves), median(ms)
		}
		out = append(out, *cur)
	}
	for rows.Next() {
		var level, event string
		var id, par, mv, t, hints, undos, resets int64
		if err := rows.Scan(&id, &level, &event, &par, &mv, &t, &hints, &undos, &resets); err != nil {
			problem(w, 500, "could not load puzzle stats")
			return
		}
		if cur == nil || cur.Level != level {
			flush()
			cur, newest = &puzzleLevelStats{Level: level}, 0
			moves, ms = moves[:0], ms[:0]
			sumMoves, sumMS, sumHints, sumUndos, sumResets = 0, 0, 0, 0, 0
		}
		if id > newest {
			cur.Par, newest = par, id
		}
		if event == "start" {
			cur.Starts++
			continue
		}
		cur.Clears++
		moves, ms = append(moves, mv), append(ms, t)
		sumMoves, sumMS, sumHints, sumUndos, sumResets = sumMoves+mv, sumMS+t, sumHints+hints, sumUndos+undos, sumResets+resets
	}
	if err := rows.Err(); err != nil {
		problem(w, 500, "could not load puzzle stats")
		return
	}
	flush()
	writeJSON(w, 200, out)
}

// median sorts v in place; with an even count it is the mean of the two middle values, so it can end in .5.
func median(v []int64) float64 {
	n := len(v)
	if n == 0 {
		return 0
	}
	sort.Slice(v, func(i, j int) bool { return v[i] < v[j] })
	if n%2 == 1 {
		return float64(v[n/2])
	}
	return float64(v[n/2-1]+v[n/2]) / 2
}
