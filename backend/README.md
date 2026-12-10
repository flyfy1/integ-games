# Integ Games backend

Small Go + SQLite service for Integ Auth login, authenticated best scores, the public overall leaderboard, a generic in-memory room relay for online party games (Shove Pond), anonymous per-level puzzle statistics (Frost Glide), and account progress for every game.

## Configuration

- `GAMES_ADDR` (default `127.0.0.1:8104`)
- `GAMES_DB_PATH` (default `games.db`)
- `GAMES_FRONTEND_URI` (default `https://games.integ.life/`)
- `INTEG_AUTH_ISSUER` (default `https://auth.integ.life`)
- `INTEG_AUTH_CLIENT_ID`
- `INTEG_AUTH_CLIENT_SECRET`
- `INTEG_AUTH_REDIRECT_URI` (production: `https://games-api.integ.life/api/auth/integ/callback`)
- `GAMES_EXTRA_ORIGINS` (optional, comma separated): extra browser origins for local development, e.g. `http://127.0.0.1:5231`

The production Auth client must use the exact callback above. The API allows browser requests only from `https://games.integ.life`.

The database is opened with a 5 s busy timeout and foreign keys on for every connection. The schema is brought up to date on every start with `CREATE ... IF NOT EXISTS` only, so a new binary starts on an existing database file and leaves its tables and rows alone.

## Local verification

```sh
go test ./...
GAMES_ADDR=127.0.0.1:8104 GAMES_DB_PATH=/tmp/integ-games.db go run .
```

## Room relay (`rooms.go`)

Guest rooms for online party games; no account needed and nothing is written to SQLite.

- `GET /api/rooms` → `{"relay":"rooms/v1"}`: the client's availability probe (an older binary answers 404).
- `POST /api/rooms` `{name}` → `{code, seat, token, now, log}`; `POST /api/rooms/{code}/join` `{name, token?}` (a known token returns the same seat).
- `GET /api/rooms/{code}/events?seat=&token=&after=` is the SSE stream: the log after `after` / `Last-Event-ID`, then live entries, a heartbeat every 20 s, and unlogged signals (`hello`, `presence`, `sealed`, `emote`).
- `POST /api/rooms/{code}/msg` `{seat, token, kind, body, round, ms}` with `kind` `msg` (logged), `open` (start a sealed round with a deadline; first opener wins), `seal` (held until every connected seat has sealed that round or the deadline passes, then revealed in one `reveal` entry), `emote` (not logged).
- Caps: 8 seats, 2 KB bodies, 20 messages/s per seat, 200 rooms, 12 new rooms per IP per 10 min (`CF-Connecting-IP`), 5,000 log entries; rooms idle for 10 min are dropped. Rooms live in memory, so a restart ends them and clients finish against bots.

## Puzzle statistics (`puzzle_stats.go`)

Anonymous per-level numbers that show how hard each puzzle level really is. No account is needed and none is read.

- `POST /api/puzzle-stats` with `{"game":"frost-glide","level":"<id>","event":"start"|"clear","par":7,"moves":9,"ms":41000,"hints":0,"undos":2,"resets":0}` → `204` with no body. A `start` needs only `game`, `level`, `event` and `par`; its other counters are stored as 0 whatever was sent. Invalid input → `400` `{"error":"..."}`. Unknown JSON fields are ignored.
- `GET /api/puzzle-stats?game=frost-glide` → a JSON array ordered by level id (string order, not play order), one object per level seen: `{"level","par","starts","clears","avg_moves","median_moves","avg_ms","median_ms","avg_hints","avg_undos","avg_resets"}`. Averages and medians are over `clear` events and are 0 when there are none; a median over an even count is the mean of the two middle values, so it can end in `.5`. `par` is the one on the level's newest event. No levels yet → `[]`; a missing or unknown `game` → `400`. The route is public: the numbers are aggregate and anonymous.
- Validation: `game` must be in `puzzleGames` (its own list, separate from `validGames`, which gates `/api/scores`); `level` is 1–40 characters of `[A-Za-z0-9_-]`; `par` 0–1000, `moves` 0–100,000, `ms` 0–86,400,000, `hints` / `undos` / `resets` 0–100,000, all integers; the body is capped at 2 KB.
- Limits: 120 requests per minute per address for the two routes together (`429` with `Retry-After: 60`); 5,000 rows per game, level and event, so at most 10,000 per level; 200 distinct levels per game. An event past a row cap is answered `204` and dropped.
- Privacy: a row in `puzzle_events` is `game, level, event, par, moves, ms, hints, undos, resets, created_at` and nothing else. No IP address, user agent, cookie, account, session or device identifier is stored, and events from one player cannot be linked to each other. The rate limit keys on the client address (`CF-Connecting-IP`, like the room relay) in memory only: it is never written to the database or the log, entries are dropped a minute after their window starts, and a restart clears them.
- Reading it: `npx vite-node scripts/frost-glide-stats.ts -- <base>` prints the aggregate in play order (see "Measuring real difficulty" in `docs/frost-glide-levels.md`). `ms` is active time on the level up to the first clear, thinking before the first slide included.
- Browser clients: send `fetch` with `Content-Type: application/json` and no credentials. Cross-origin use follows the rest of the API (only the origins listed under Configuration).

## Account progress (`progress.go`)

A signed-in player's progress per game, so a game continues where it stopped on any device. The contract (data model, merge rules, limits, client behaviour) is `docs/PROGRESS_SYNC.md`; this is the server side of it. All five routes need the same `Authorization: Bearer <session>` as `/api/me` and answer `401` `{"error":"login required"}` without it.

- `GET /api/progress` → `{"games":{"<slug>":{"epoch","updatedAt","resume"?,"summary":{"cleared","units","stars","lastUnit"}}}}`. No records and no keys. The summary is computed in SQL: it counts the game's `kind: "level"` records when it has any, and its `kind: "game"` records otherwise (a game with only the whole-game record reports that one; mode records are never counted). `cleared` is how many of them have `status` 2, `stars` their sum, `lastUnit` the one with the largest `updatedAt` (the larger unit on a tie, `""` when nothing is counted).
- `GET /api/progress/{game}` → the stored `GameProgress`: `{"epoch","records":[...],"keys":{...},"resume"?,"updatedAt"}`, records sorted by `unit`. Nothing stored → `{"epoch":0,"records":[],"keys":{},"updatedAt":0}`.
- `PUT /api/progress/{game}` with a `GameProgress` (the device's whole view; a top-level `updatedAt` and unknown fields are ignored) → `200` with the merged `GameProgress`, which is also what is now stored. Read, merge and write happen in one `BEGIN IMMEDIATE` transaction, so two devices pushing at the same moment are merged one after the other and neither loses anything. `updatedAt` is the server time of the last push that changed something: the same body twice, or an older view, changes nothing and writes nothing. A view with a smaller `epoch` than the stored one is answered with the stored state; a larger one replaces it.
- `DELETE /api/progress/{game}` → `204`, also when nothing was stored. `DELETE /api/progress` → `204`, everything of the account. Neither touches the account, its sessions or its scores. A device that still holds the game locally uploads it again on its next push; the client has to clear its local copy too.
- `{game}` must match `^[a-z0-9][a-z0-9-]{0,39}$` (`400` `{"error":"invalid game"}` otherwise). There is no list of games: a new game needs no backend change.
- Merge: `mergeRecord`, `mergeKey`, `mergeResume` and `mergeGame` are pure functions (no database, no clock) and run the cases in `tests/fixtures/progress-merge.json`, which the TypeScript client runs too. String ties are decided by UTF-16 code units (`compareUTF16`), as JavaScript's `<` does, not by Go's byte order.
- Validation (`400` `{"error":"invalid ..."}`, the whole push refused, the message names the field and never repeats what was sent): the body is one JSON object; `epoch` an integer 0–9007199254740991; a record's `unit` up to 48 characters of `[A-Za-z0-9._:-]`, `kind` one of `level` / `mode` / `game`, `status` 0–2, `stars` 0–99, `plays` 0–1,000,000,000, `best` a number with |best| ≤ 1e12 and only together with `better` (`high` / `low`; a `better` without `best` is dropped); a key entry has `t` and exactly one of `v` (a string holding JSON text) and `gone: true`; `resume.unit` like a record's unit. Counters and times are integers, and a negative one is refused. A time later than server now + 5 min is stored as now + 5 min. A unit sent twice in one body is merged.
- Limits (`413` `{"error":"...","limit":"<name>","max":<n>}`, the whole push refused): `body_bytes` 524,288; `records_per_game` 2,000; `keys_per_game` 200 (tombstones count); `key_name_chars` 64 (UTF-16 code units); `key_value_bytes` 65,536 and `keys_total_bytes` 262,144 (UTF-8 bytes of `v`); `games_per_account` 200. The per-game limits are applied to the body and again to the merged result, so a push that would grow the stored game past a limit is refused even when the body alone is within it.
- Rate: 60 PUTs per user per minute, counted in a fixed window that starts with the user's first push (`429` with `Retry-After` set to the seconds left in the window). Reads and deletes are not limited. The counters live in memory and a restart clears them.
- Tombstones: a `gone` key whose `t` is more than 90 days before server now is left out of the merged result and deleted on the next write. It still removes an older value in the push that carries it.
- Storage: `progress_games` (one row per user and game: `epoch`, `resume_unit`, `resume_t`, `updated_at`), `progress_records` (one row per unit) and `progress_keys` (one row per key; `v` NULL for a tombstone), all keyed by `(user_id, game, ...)`. `progress_games` refers to `users` and the other two to `progress_games`, each `ON DELETE CASCADE`. A game whose merged state is empty at epoch 0 gets no row.
- Privacy and logs: only what the contract lists is stored. A key value is checked to be JSON text and otherwise never parsed. The only log line is `progress <load|save|delete>: <database error>` on a `500`; tokens, key names and values, and records are never logged.
- Browser clients: `PUT` and `DELETE` are in `Access-Control-Allow-Methods`; send `Authorization` and `Content-Type: application/json`, no cookies.
