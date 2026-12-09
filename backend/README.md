# Integ Games backend

Small Go + SQLite service for Integ Auth login, authenticated best scores, the public overall leaderboard, a generic in-memory room relay for online party games (Shove Pond), and anonymous per-level puzzle statistics (Frost Glide).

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
