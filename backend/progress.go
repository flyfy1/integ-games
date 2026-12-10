package main

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"sync"
	"time"
	"unicode/utf8"
)

// Account progress (docs/PROGRESS_SYNC.md): per signed-in user and game, structured records (one per unit of the
// game) and the game's own save keys as opaque JSON text. A PUT carries a device's whole view of one game; the
// server merges it with what it has and answers with the result, so the one call is upload and download.
//
// The merge (mergeRecord, mergeKey, mergeResume, mergeGame) is pure: no database, no clock. The browser has the
// same functions in TypeScript and both run the cases in tests/fixtures/progress-merge.json.
//
// Nothing here logs a session token, a key value or a record. A key value is checked to be JSON text and is
// otherwise never looked into.

const (
	progressMaxBody      = 512 << 10 // bytes of one PUT body
	progressMaxRecords   = 2000      // records per game
	progressMaxKeys      = 200       // key entries per game, tombstones included
	progressMaxKeyName   = 64        // UTF-16 code units, what String.length counts in the browser
	progressMaxValue     = 64 << 10  // UTF-8 bytes of one value
	progressMaxKeysTotal = 256 << 10 // UTF-8 bytes of all values of a game together
	progressMaxGames     = 200       // games per account
	progressMaxUnit      = 48
	progressMaxStars     = 99
	progressMaxPlays     = 1_000_000_000
	progressMaxBest      = 1e12
	progressMaxEpoch     = 1<<53 - 1 // the largest integer a browser holds exactly
	progressRatePerUser  = 60        // PUTs per window per user
	progressRateWindow   = time.Minute
	progressClockSkew    = 5 * time.Minute     // a client timestamp later than now + this is pulled back to it
	progressTombstoneTTL = 90 * 24 * time.Hour // a removed key is remembered this long
)

var (
	progressGameSlug = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,39}$`)
	progressUnitID   = regexp.MustCompile(`^[A-Za-z0-9._:-]{0,` + strconv.Itoa(progressMaxUnit) + `}$`)
)

// The tables hang off users, so removing a user removes their progress (where foreign keys are enforced; the
// DELETE routes do not rely on that and delete from each table). Every query goes through a primary key, except
// the summary, which uses progress_records_kind to find a game's level records and its newest one.
// progress_keys keeps a rowid because its values can be tens of kilobytes.
const progressSchema = `CREATE TABLE IF NOT EXISTS progress_games(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, game TEXT NOT NULL, epoch INTEGER NOT NULL, resume_unit TEXT, resume_t INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, PRIMARY KEY(user_id, game)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS progress_records(user_id INTEGER NOT NULL, game TEXT NOT NULL, unit TEXT NOT NULL, kind TEXT NOT NULL, status INTEGER NOT NULL, stars INTEGER NOT NULL, best REAL, better TEXT, plays INTEGER NOT NULL, first_cleared_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(user_id, game, unit), FOREIGN KEY(user_id, game) REFERENCES progress_games(user_id, game) ON DELETE CASCADE) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS progress_records_kind ON progress_records(user_id, game, kind, updated_at);
CREATE TABLE IF NOT EXISTS progress_keys(user_id INTEGER NOT NULL, game TEXT NOT NULL, name TEXT NOT NULL, t INTEGER NOT NULL, v TEXT, PRIMARY KEY(user_id, game, name), FOREIGN KEY(user_id, game) REFERENCES progress_games(user_id, game) ON DELETE CASCADE);
`

// ---------------------------------------------------------------------------------------------------------------
// Types and the pure merge
// ---------------------------------------------------------------------------------------------------------------

type progressRecord struct {
	Unit           string   `json:"unit"`
	Kind           string   `json:"kind"`
	Status         int64    `json:"status"`
	Stars          int64    `json:"stars"`
	Best           *float64 `json:"best,omitempty"`
	Better         string   `json:"better,omitempty"`
	Plays          int64    `json:"plays"`
	FirstClearedAt int64    `json:"firstClearedAt"`
	UpdatedAt      int64    `json:"updatedAt"`
}

// progressKey is a value (V set) or a tombstone (Gone). V is the JSON text the game stored, kept as text.
type progressKey struct {
	T    int64   `json:"t"`
	V    *string `json:"v,omitempty"`
	Gone bool    `json:"gone,omitempty"`
}

type progressResume struct {
	Unit string `json:"unit"`
	T    int64  `json:"t"`
}

type gameProgress struct {
	Epoch     int64                  `json:"epoch"`
	Records   []progressRecord       `json:"records"`
	Keys      map[string]progressKey `json:"keys"`
	Resume    *progressResume        `json:"resume,omitempty"`
	UpdatedAt int64                  `json:"updatedAt"`
}

// compareUTF16 orders two strings the way JavaScript's < does: by UTF-16 code units. That differs from Go's
// byte order only between a character above U+FFFF (a surrogate pair, 0xD800..0xDFFF) and one in
// U+E000..U+FFFF, and both sides of a sync must pick the same winner there too.
func compareUTF16(a, b string) int {
	for len(a) > 0 && len(b) > 0 {
		ra, na := utf8.DecodeRuneInString(a)
		rb, nb := utf8.DecodeRuneInString(b)
		if ra != rb {
			// Different characters: the first code unit decides, unless both are surrogate pairs, where
			// code point order and code unit order agree.
			if (ra >= 0x10000) != (rb >= 0x10000) {
				ra, rb = firstUnit(ra), firstUnit(rb)
			}
			if ra < rb {
				return -1
			}
			return 1
		}
		a, b = a[na:], b[nb:]
	}
	switch {
	case len(a) < len(b):
		return -1
	case len(a) > len(b):
		return 1
	}
	return 0
}

func firstUnit(r rune) rune {
	if r >= 0x10000 {
		return 0xD800 + (r-0x10000)>>10
	}
	return r
}

func utf16Len(s string) int {
	n := 0
	for _, r := range s {
		n++
		if r >= 0x10000 {
			n++
		}
	}
	return n
}

// mergeRecord joins two records of the same unit. Where the newer side decides (kind, and best/better when the
// two disagree on better) and both have the same updatedAt, the larger string wins, so the order of the
// arguments never matters.
func mergeRecord(a, b progressRecord) progressRecord {
	out := progressRecord{
		Unit:      a.Unit,
		Kind:      a.Kind,
		Status:    max(a.Status, b.Status),
		Stars:     max(a.Stars, b.Stars),
		Plays:     max(a.Plays, b.Plays),
		UpdatedAt: max(a.UpdatedAt, b.UpdatedAt),
	}
	if b.UpdatedAt > a.UpdatedAt || (b.UpdatedAt == a.UpdatedAt && b.Kind > a.Kind) {
		out.Kind = b.Kind
	}
	switch {
	case a.FirstClearedAt == 0:
		out.FirstClearedAt = b.FirstClearedAt
	case b.FirstClearedAt == 0:
		out.FirstClearedAt = a.FirstClearedAt
	default:
		out.FirstClearedAt = min(a.FirstClearedAt, b.FirstClearedAt)
	}
	best := func(v float64, better string) {
		out.Best, out.Better = &v, better
	}
	switch {
	case a.Best == nil && b.Best == nil:
	case a.Best == nil:
		best(*b.Best, b.Better)
	case b.Best == nil:
		best(*a.Best, a.Better)
	case a.Better == b.Better:
		if a.Better == "low" {
			best(math.Min(*a.Best, *b.Best), a.Better)
		} else {
			best(math.Max(*a.Best, *b.Best), a.Better)
		}
	case b.UpdatedAt > a.UpdatedAt || (b.UpdatedAt == a.UpdatedAt && b.Better > a.Better):
		best(*b.Best, b.Better)
	default:
		best(*a.Best, a.Better)
	}
	return out
}

// mergeKey: the larger t wins; on a tie a value beats a tombstone and the larger of two values wins.
func mergeKey(a, b progressKey) progressKey {
	w := a
	switch {
	case b.T > a.T:
		w = b
	case b.T < a.T:
	case a.Gone:
		w = b
	case b.Gone:
	case compareUTF16(*b.V, *a.V) > 0:
		w = b
	}
	if w.Gone {
		return progressKey{T: w.T, Gone: true}
	}
	v := *w.V
	return progressKey{T: w.T, V: &v}
}

// mergeResume: the larger t wins; on a tie the larger unit.
func mergeResume(a, b *progressResume) *progressResume {
	w := a
	if a == nil || (b != nil && (b.T > a.T || (b.T == a.T && b.Unit > a.Unit))) {
		w = b
	}
	if w == nil {
		return nil
	}
	c := *w
	return &c
}

// mergeGame joins two views of one game. The larger epoch replaces the other side entirely; equal epochs merge.
// The result shares nothing with its arguments, has its records sorted by unit, and has updatedAt 0: that field
// is the server's, set when the result is stored.
func mergeGame(a, b gameProgress) gameProgress {
	if a.Epoch != b.Epoch {
		if a.Epoch < b.Epoch {
			a = b
		}
		b = gameProgress{Epoch: a.Epoch}
	}
	out := gameProgress{Epoch: a.Epoch, Records: []progressRecord{}, Keys: map[string]progressKey{}, Resume: mergeResume(a.Resume, b.Resume)}
	units := map[string]progressRecord{}
	for _, list := range [][]progressRecord{a.Records, b.Records} {
		for _, r := range list {
			if have, ok := units[r.Unit]; ok {
				units[r.Unit] = mergeRecord(have, r)
			} else {
				units[r.Unit] = mergeRecord(r, r)
			}
		}
	}
	for _, r := range units {
		out.Records = append(out.Records, r)
	}
	sort.Slice(out.Records, func(i, j int) bool { return out.Records[i].Unit < out.Records[j].Unit })
	for _, keys := range []map[string]progressKey{a.Keys, b.Keys} {
		for name, k := range keys {
			if have, ok := out.Keys[name]; ok {
				out.Keys[name] = mergeKey(have, k)
			} else {
				out.Keys[name] = mergeKey(k, k)
			}
		}
	}
	return out
}

func progressRecordEqual(a, b progressRecord) bool {
	if (a.Best == nil) != (b.Best == nil) || (a.Best != nil && *a.Best != *b.Best) {
		return false
	}
	a.Best, b.Best = nil, nil
	return a == b
}

func progressKeyEqual(a, b progressKey) bool {
	if a.T != b.T || a.Gone != b.Gone || (a.V == nil) != (b.V == nil) {
		return false
	}
	return a.V == nil || *a.V == *b.V
}

// progressEqual compares everything but updatedAt. Both sides must have their records sorted by unit.
func progressEqual(a, b gameProgress) bool {
	if a.Epoch != b.Epoch || len(a.Records) != len(b.Records) || len(a.Keys) != len(b.Keys) || (a.Resume == nil) != (b.Resume == nil) {
		return false
	}
	if a.Resume != nil && *a.Resume != *b.Resume {
		return false
	}
	for i := range a.Records {
		if !progressRecordEqual(a.Records[i], b.Records[i]) {
			return false
		}
	}
	for name, k := range a.Keys {
		if other, ok := b.Keys[name]; !ok || !progressKeyEqual(k, other) {
			return false
		}
	}
	return true
}

// ---------------------------------------------------------------------------------------------------------------
// Reading a PUT body
// ---------------------------------------------------------------------------------------------------------------

// progressLimitError is a size or count limit that was broken: answered 413 with the limit's name.
type progressLimitError struct {
	limit string
	max   int64
}

func (e *progressLimitError) Error() string {
	return fmt.Sprintf("over the limit %s (max %d)", e.limit, e.max)
}

func overLimit(limit string, max int64) error { return &progressLimitError{limit, max} }

// checkProgressSize applies the per-game count and size limits. It runs on what a client sent and again on the
// merged result, which is what would be stored.
func checkProgressSize(g gameProgress) error {
	if len(g.Records) > progressMaxRecords {
		return overLimit("records_per_game", progressMaxRecords)
	}
	if len(g.Keys) > progressMaxKeys {
		return overLimit("keys_per_game", progressMaxKeys)
	}
	total := 0
	for _, k := range g.Keys {
		if k.V != nil {
			total += len(*k.V)
		}
	}
	if total > progressMaxKeysTotal {
		return overLimit("keys_total_bytes", progressMaxKeysTotal)
	}
	return nil
}

// decodeProgress reads and checks a PUT body. A plain error is a malformed body (400) and never quotes what was
// sent; a *progressLimitError is a broken limit (413). Timestamps later than now + 5 min are pulled back to it.
// Unknown fields, the top-level updatedAt among them, are ignored.
func decodeProgress(body []byte, now int64) (gameProgress, error) {
	var in struct {
		Epoch   int64                  `json:"epoch"`
		Records []progressRecord       `json:"records"`
		Keys    map[string]progressKey `json:"keys"`
		Resume  *progressResume        `json:"resume"`
	}
	if t := bytes.TrimSpace(body); len(t) == 0 || t[0] != '{' {
		return gameProgress{}, errors.New("invalid progress: a JSON object is expected")
	}
	if err := json.Unmarshal(body, &in); err != nil {
		return gameProgress{}, errors.New("invalid progress: not the expected JSON")
	}
	latest := now + progressClockSkew.Milliseconds()
	stamp := func(t *int64) bool {
		if *t < 0 {
			return false
		}
		*t = min(*t, latest)
		return true
	}
	if in.Epoch < 0 || in.Epoch > progressMaxEpoch {
		return gameProgress{}, errors.New("invalid epoch")
	}
	if len(in.Records) > progressMaxRecords {
		return gameProgress{}, overLimit("records_per_game", progressMaxRecords)
	}
	if len(in.Keys) > progressMaxKeys {
		return gameProgress{}, overLimit("keys_per_game", progressMaxKeys)
	}
	for i := range in.Records {
		r := &in.Records[i]
		switch {
		case !progressUnitID.MatchString(r.Unit):
			return gameProgress{}, errors.New("invalid record: unit")
		case r.Kind != "level" && r.Kind != "mode" && r.Kind != "game":
			return gameProgress{}, errors.New("invalid record: kind")
		case r.Status < 0 || r.Status > 2:
			return gameProgress{}, errors.New("invalid record: status")
		case r.Stars < 0 || r.Stars > progressMaxStars:
			return gameProgress{}, errors.New("invalid record: stars")
		case r.Plays < 0 || r.Plays > progressMaxPlays:
			return gameProgress{}, errors.New("invalid record: plays")
		case r.Better != "" && r.Better != "high" && r.Better != "low":
			return gameProgress{}, errors.New("invalid record: better")
		case r.Best != nil && r.Better == "":
			return gameProgress{}, errors.New("invalid record: best needs better")
		case r.Best != nil && !(math.Abs(*r.Best) <= progressMaxBest):
			return gameProgress{}, errors.New("invalid record: best")
		case !stamp(&r.FirstClearedAt) || !stamp(&r.UpdatedAt):
			return gameProgress{}, errors.New("invalid record: time")
		}
		if r.Best == nil {
			r.Better = "" // a direction without a number says nothing
		} else if *r.Best == 0 {
			*r.Best = 0 // -0 and 0 are one value
		}
	}
	for name, k := range in.Keys {
		switch {
		case utf16Len(name) > progressMaxKeyName:
			return gameProgress{}, overLimit("key_name_chars", progressMaxKeyName)
		case k.Gone == (k.V != nil):
			return gameProgress{}, errors.New("invalid key: exactly one of v and gone is expected")
		case !stamp(&k.T):
			return gameProgress{}, errors.New("invalid key: time")
		case k.V != nil && len(*k.V) > progressMaxValue:
			return gameProgress{}, overLimit("key_value_bytes", progressMaxValue)
		case k.V != nil && !json.Valid([]byte(*k.V)):
			return gameProgress{}, errors.New("invalid key: v is not JSON text")
		}
		in.Keys[name] = k
	}
	if in.Resume != nil && (!progressUnitID.MatchString(in.Resume.Unit) || !stamp(&in.Resume.T)) {
		return gameProgress{}, errors.New("invalid resume")
	}
	g := gameProgress{Epoch: in.Epoch, Records: in.Records, Keys: in.Keys, Resume: in.Resume}
	if err := checkProgressSize(g); err != nil {
		return gameProgress{}, err
	}
	// Merging with nothing gives the canonical form: one record per unit (a unit sent twice is merged), sorted.
	return mergeGame(g, gameProgress{Epoch: g.Epoch}), nil
}

// dropOldTombstones forgets removed keys whose removal is older than the cutoff.
func dropOldTombstones(keys map[string]progressKey, cutoff int64) {
	for name, k := range keys {
		if k.Gone && k.T < cutoff {
			delete(keys, name)
		}
	}
}

// ---------------------------------------------------------------------------------------------------------------
// Rate limit and transactions
// ---------------------------------------------------------------------------------------------------------------

type progressWindow struct {
	start time.Time
	count int
}

type progressSync struct {
	mu    sync.Mutex
	hits  map[int64]*progressWindow
	swept time.Time
	write sync.Mutex // progress writers queue here instead of polling SQLite's write lock
	now   func() time.Time
	rate  int
	ttl   time.Duration // how long a removed key is remembered
}

func newProgressSync() *progressSync {
	return &progressSync{hits: map[int64]*progressWindow{}, now: time.Now, rate: progressRatePerUser, ttl: progressTombstoneTTL}
}

// allow counts one PUT against the user's fixed window. A refused request is not counted; retry is the number
// of seconds until the window ends.
func (p *progressSync) allow(user int64) (ok bool, retry int) {
	p.mu.Lock()
	defer p.mu.Unlock()
	now := p.now()
	if d := now.Sub(p.swept); d >= progressRateWindow || d < 0 {
		for k, w := range p.hits {
			if d := now.Sub(w.start); d >= progressRateWindow || d < 0 {
				delete(p.hits, k)
			}
		}
		p.swept = now
	}
	w := p.hits[user]
	if d := now.Sub(p.startOf(w, now)); w == nil || d >= progressRateWindow || d < 0 {
		w = &progressWindow{start: now}
		p.hits[user] = w
	}
	if w.count >= p.rate {
		left := w.start.Add(progressRateWindow).Sub(now)
		return false, max(1, int(math.Ceil(left.Seconds())))
	}
	w.count++
	return true, 0
}

func (p *progressSync) startOf(w *progressWindow, now time.Time) time.Time {
	if w == nil {
		return now
	}
	return w.start
}

type progressQuerier interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

// inTx runs fn in one transaction on one connection. A writing transaction takes SQLite's write lock at BEGIN
// (IMMEDIATE), so what fn reads cannot change before it writes: two devices pushing at the same moment are
// merged one after the other. A reading transaction sees one snapshot.
func (p *progressSync) inTx(ctx context.Context, db *sql.DB, writing bool, fn func(q progressQuerier) error) error {
	begin := "BEGIN"
	if writing {
		p.write.Lock()
		defer p.write.Unlock()
		begin = "BEGIN IMMEDIATE"
	}
	conn, err := db.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()
	if _, err := conn.ExecContext(ctx, begin); err != nil {
		return err
	}
	done := false
	defer func() {
		if !done {
			_, _ = conn.ExecContext(context.Background(), "ROLLBACK")
		}
	}()
	if err := fn(conn); err != nil {
		return err
	}
	if _, err := conn.ExecContext(ctx, "COMMIT"); err != nil {
		return err
	}
	done = true
	return nil
}

// ---------------------------------------------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------------------------------------------

// loadProgress reads one game of one user; found is false (and the result all zero and empty) when nothing is
// stored.
func loadProgress(ctx context.Context, q progressQuerier, user int64, game string) (g gameProgress, found bool, err error) {
	g = gameProgress{Records: []progressRecord{}, Keys: map[string]progressKey{}}
	var unit sql.NullString
	var t int64
	err = q.QueryRowContext(ctx, `SELECT epoch,resume_unit,resume_t,updated_at FROM progress_games WHERE user_id=? AND game=?`, user, game).Scan(&g.Epoch, &unit, &t, &g.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return g, false, nil
	}
	if err != nil {
		return g, false, err
	}
	if unit.Valid {
		g.Resume = &progressResume{Unit: unit.String, T: t}
	}
	rows, err := q.QueryContext(ctx, `SELECT unit,kind,status,stars,best,better,plays,first_cleared_at,updated_at FROM progress_records WHERE user_id=? AND game=? ORDER BY unit`, user, game)
	if err != nil {
		return g, false, err
	}
	defer rows.Close()
	for rows.Next() {
		var r progressRecord
		var best sql.NullFloat64
		var better sql.NullString
		if err := rows.Scan(&r.Unit, &r.Kind, &r.Status, &r.Stars, &best, &better, &r.Plays, &r.FirstClearedAt, &r.UpdatedAt); err != nil {
			return g, false, err
		}
		if best.Valid {
			r.Best, r.Better = &best.Float64, better.String
		}
		g.Records = append(g.Records, r)
	}
	if err := rows.Err(); err != nil {
		return g, false, err
	}
	rows.Close()
	keys, err := q.QueryContext(ctx, `SELECT name,t,v FROM progress_keys WHERE user_id=? AND game=?`, user, game)
	if err != nil {
		return g, false, err
	}
	defer keys.Close()
	for keys.Next() {
		var name string
		var k progressKey
		var v sql.NullString
		if err := keys.Scan(&name, &k.T, &v); err != nil {
			return g, false, err
		}
		if v.Valid {
			k.V = &v.String
		} else {
			k.Gone = true
		}
		g.Keys[name] = k
	}
	return g, true, keys.Err()
}

// saveProgress brings the stored rows of one game from old to next, writing only what differs.
func saveProgress(ctx context.Context, q progressQuerier, user int64, game string, old, next gameProgress) error {
	var unit any
	var t int64
	if next.Resume != nil {
		unit, t = next.Resume.Unit, next.Resume.T
	}
	// The game row goes first: the other two tables refer to it. It is updated in place, never replaced, so
	// the rows hanging off it stay.
	if _, err := q.ExecContext(ctx, `INSERT INTO progress_games(user_id,game,epoch,resume_unit,resume_t,updated_at) VALUES(?,?,?,?,?,?)
ON CONFLICT(user_id,game) DO UPDATE SET epoch=excluded.epoch,resume_unit=excluded.resume_unit,resume_t=excluded.resume_t,updated_at=excluded.updated_at`, user, game, next.Epoch, unit, t, next.UpdatedAt); err != nil {
		return err
	}
	had := map[string]progressRecord{}
	for _, r := range old.Records {
		had[r.Unit] = r
	}
	for _, r := range next.Records {
		prev, ok := had[r.Unit]
		delete(had, r.Unit)
		if ok && progressRecordEqual(prev, r) {
			continue
		}
		var best, better any
		if r.Best != nil {
			best, better = *r.Best, r.Better
		}
		if _, err := q.ExecContext(ctx, `INSERT INTO progress_records(user_id,game,unit,kind,status,stars,best,better,plays,first_cleared_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(user_id,game,unit) DO UPDATE SET kind=excluded.kind,status=excluded.status,stars=excluded.stars,best=excluded.best,better=excluded.better,plays=excluded.plays,first_cleared_at=excluded.first_cleared_at,updated_at=excluded.updated_at`,
			user, game, r.Unit, r.Kind, r.Status, r.Stars, best, better, r.Plays, r.FirstClearedAt, r.UpdatedAt); err != nil {
			return err
		}
	}
	for gone := range had { // only after a reset: a larger epoch replaced the records
		if _, err := q.ExecContext(ctx, `DELETE FROM progress_records WHERE user_id=? AND game=? AND unit=?`, user, game, gone); err != nil {
			return err
		}
	}
	for name, k := range next.Keys {
		if prev, ok := old.Keys[name]; ok && progressKeyEqual(prev, k) {
			continue
		}
		var v any
		if k.V != nil {
			v = *k.V
		}
		if _, err := q.ExecContext(ctx, `INSERT INTO progress_keys(user_id,game,name,t,v) VALUES(?,?,?,?,?)
ON CONFLICT(user_id,game,name) DO UPDATE SET t=excluded.t,v=excluded.v`, user, game, name, k.T, v); err != nil {
			return err
		}
	}
	for name := range old.Keys { // a reset, or a tombstone old enough to forget
		if _, ok := next.Keys[name]; !ok {
			if _, err := q.ExecContext(ctx, `DELETE FROM progress_keys WHERE user_id=? AND game=? AND name=?`, user, game, name); err != nil {
				return err
			}
		}
	}
	return nil
}

// ---------------------------------------------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------------------------------------------

func (s *server) progressRoutes(m *http.ServeMux) {
	if s.progress == nil {
		s.progress = newProgressSync()
	}
	m.Handle("GET /api/progress", s.requireUser(http.HandlerFunc(s.progressList)))
	m.Handle("DELETE /api/progress", s.requireUser(http.HandlerFunc(s.progressForget)))
	m.Handle("GET /api/progress/{game}", s.requireUser(http.HandlerFunc(s.progressGet)))
	m.Handle("PUT /api/progress/{game}", s.requireUser(http.HandlerFunc(s.progressPut)))
	m.Handle("DELETE /api/progress/{game}", s.requireUser(http.HandlerFunc(s.progressForget)))
}

// progressFailed answers 500. The log line carries the operation and the database error, never request data.
func progressFailed(w http.ResponseWriter, op string, err error) {
	log.Printf("progress %s: %v", op, err)
	problem(w, 500, "could not "+op+" progress")
}

func progressGameOf(w http.ResponseWriter, r *http.Request) (string, bool) {
	game := r.PathValue("game")
	if !progressGameSlug.MatchString(game) {
		problem(w, 400, "invalid game")
		return "", false
	}
	return game, true
}

type progressSummary struct {
	Cleared  int64  `json:"cleared"`
	Units    int64  `json:"units"`
	Stars    int64  `json:"stars"`
	LastUnit string `json:"lastUnit"`
}

type progressListed struct {
	Epoch     int64           `json:"epoch"`
	UpdatedAt int64           `json:"updatedAt"`
	Resume    *progressResume `json:"resume,omitempty"`
	Summary   progressSummary `json:"summary"`
}

// progressSummarySQL counts, per game of one user, the level records when the game has any and its whole-game
// records (kind 'game') otherwise. lastUnit is the counted record changed last (the larger unit on a tie).
const progressSummarySQL = `SELECT g.game, g.epoch, g.updated_at, g.resume_unit, g.resume_t,
  COUNT(r.unit), COALESCE(SUM(r.status=2),0), COALESCE(SUM(r.stars),0),
  COALESCE((SELECT l.unit FROM progress_records l WHERE l.user_id=g.user_id AND l.game=g.game AND l.kind=c.kind ORDER BY l.updated_at DESC, l.unit DESC LIMIT 1),'')
FROM progress_games g
JOIN (SELECT p.game, CASE WHEN EXISTS(SELECT 1 FROM progress_records x WHERE x.user_id=p.user_id AND x.game=p.game AND x.kind='level') THEN 'level' ELSE 'game' END AS kind
      FROM progress_games p WHERE p.user_id=?1) c ON c.game=g.game
LEFT JOIN progress_records r ON r.user_id=g.user_id AND r.game=g.game AND r.kind=c.kind
WHERE g.user_id=?1
GROUP BY g.game`

func (s *server) progressList(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.QueryContext(r.Context(), progressSummarySQL, current(r).ID)
	if err != nil {
		progressFailed(w, "load", err)
		return
	}
	defer rows.Close()
	games := map[string]progressListed{}
	for rows.Next() {
		var game string
		var g progressListed
		var unit sql.NullString
		var t int64
		if err := rows.Scan(&game, &g.Epoch, &g.UpdatedAt, &unit, &t, &g.Summary.Units, &g.Summary.Cleared, &g.Summary.Stars, &g.Summary.LastUnit); err != nil {
			progressFailed(w, "load", err)
			return
		}
		if unit.Valid {
			g.Resume = &progressResume{Unit: unit.String, T: t}
		}
		games[game] = g
	}
	if err := rows.Err(); err != nil {
		progressFailed(w, "load", err)
		return
	}
	writeJSON(w, 200, map[string]any{"games": games})
}

func (s *server) progressGet(w http.ResponseWriter, r *http.Request) {
	game, ok := progressGameOf(w, r)
	if !ok {
		return
	}
	var g gameProgress
	err := s.progress.inTx(r.Context(), s.db, false, func(q progressQuerier) (err error) {
		g, _, err = loadProgress(r.Context(), q, current(r).ID, game)
		return err
	})
	if err != nil {
		progressFailed(w, "load", err)
		return
	}
	writeJSON(w, 200, g)
}

func (s *server) progressPut(w http.ResponseWriter, r *http.Request) {
	user := current(r).ID
	if ok, retry := s.progress.allow(user); !ok {
		w.Header().Set("Retry-After", strconv.Itoa(retry))
		problem(w, http.StatusTooManyRequests, "too many requests")
		return
	}
	game, ok := progressGameOf(w, r)
	if !ok {
		return
	}
	tooLarge := func(e *progressLimitError) {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]any{"error": e.Error(), "limit": e.limit, "max": e.max})
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, progressMaxBody))
	if err != nil {
		var big *http.MaxBytesError
		if errors.As(err, &big) {
			tooLarge(&progressLimitError{"body_bytes", progressMaxBody})
		} else {
			problem(w, 400, "invalid progress: the body could not be read")
		}
		return
	}
	now := s.progress.now().UnixMilli()
	in, err := decodeProgress(body, now)
	var limit *progressLimitError
	if errors.As(err, &limit) {
		tooLarge(limit)
		return
	}
	if err != nil {
		problem(w, 400, err.Error())
		return
	}
	// A push sent as the page goes away (keepalive) must still be stored if the connection drops meanwhile.
	ctx := context.WithoutCancel(r.Context())
	var out gameProgress
	err = s.progress.inTx(ctx, s.db, true, func(q progressQuerier) error {
		stored, found, err := loadProgress(ctx, q, user, game)
		if err != nil {
			return err
		}
		cutoff := now - s.progress.ttl.Milliseconds()
		out = mergeGame(stored, in)
		dropOldTombstones(out.Keys, cutoff)
		out.UpdatedAt = stored.UpdatedAt
		// What is stored, less the tombstones that would be forgotten on a write: if the merge adds nothing
		// to that, nothing is written and updatedAt stays, so the same body twice changes nothing.
		kept := mergeGame(stored, gameProgress{Epoch: stored.Epoch})
		dropOldTombstones(kept.Keys, cutoff)
		if progressEqual(kept, out) {
			return nil
		}
		if err := checkProgressSize(out); err != nil {
			return err
		}
		if !found {
			var games int
			if err := q.QueryRowContext(ctx, `SELECT COUNT(*) FROM progress_games WHERE user_id=?`, user).Scan(&games); err != nil {
				return err
			}
			if games >= progressMaxGames {
				return overLimit("games_per_account", progressMaxGames)
			}
		}
		out.UpdatedAt = now
		return saveProgress(ctx, q, user, game, stored, out)
	})
	if errors.As(err, &limit) {
		tooLarge(limit)
		return
	}
	if err != nil {
		progressFailed(w, "save", err)
		return
	}
	writeJSON(w, 200, out)
}

// progressForget serves both DELETE routes: one game, or (no {game} in the route) everything of the account.
func (s *server) progressForget(w http.ResponseWriter, r *http.Request) {
	user := current(r).ID
	where, args := "user_id=?", []any{user}
	if r.Pattern != "DELETE /api/progress" {
		game, ok := progressGameOf(w, r)
		if !ok {
			return
		}
		where, args = "user_id=? AND game=?", []any{user, game}
	}
	ctx := context.WithoutCancel(r.Context())
	err := s.progress.inTx(ctx, s.db, true, func(q progressQuerier) error {
		for _, table := range []string{"progress_records", "progress_keys", "progress_games"} {
			if _, err := q.ExecContext(ctx, `DELETE FROM `+table+` WHERE `+where, args...); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		progressFailed(w, "delete", err)
		return
	}
	w.WriteHeader(204)
}
