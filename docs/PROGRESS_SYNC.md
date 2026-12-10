# Account progress for every game

Goal: a signed-in player's progress follows their account. Open any game on any device and it continues where
they stopped. It works for every game in the catalog without each game knowing about the server, and level-based
games are recorded level by level in one structure shared by all games.

Not signed in: everything works as before, on this device only. Signing in merges this device's progress into the
account; nothing local is thrown away.

## Two things are stored per (user, game)

1. **Records**: one small structured row per *unit* of a game. This is the unified structure. It merges without
   conflicts, so two devices can both make progress offline and nothing is lost.
2. **Save keys**: the game's own `services.storage` keys, as opaque JSON. This carries everything else (settings,
   a run in progress, wardrobes, streaks) so a game resumes exactly, with no per-game work. Merged per key,
   newest wins.

Level progress lives in the records; a game that has levels reads them back into its own save through a small
adapter (below), so the per-key "newest wins" rule can never lose a cleared level.

### Record

```ts
type ProgressRecord = {
  /** Unit id inside the game: a level ('1-1', 'hole-7'), a mode ('daily', 'endless'), a flag or second best of a
   *  level ('1-1:tidy', 'stage-3:hard'), or '' for the whole game. */
  unit: string;
  /** 'level': a level in its own right, and nothing else. 'mode': everything else a game reports (a mode, a flag
   *  on a level, a collection entry). 'game': the whole-game record. See "What counts as a level". */
  kind: 'level' | 'mode' | 'game';
  /** 0 seen/opened, 1 started (a move was made), 2 cleared. */
  status: 0 | 1 | 2;
  /** Stars or medals earned, 0 when the game has none. */
  stars: number;
  /** Best result and which way is better. Absent when the unit has no number. */
  best?: number;
  better?: 'high' | 'low';
  /** Times the unit was finished or a round ended. */
  plays: number;
  /** ms since epoch. firstClearedAt is 0 until cleared. */
  firstClearedAt: number;
  updatedAt: number;
};
```

Limits: `unit` ≤ 48 chars of `[A-Za-z0-9._:-]`; at most 2,000 records per game; `stars` 0–99; `best` a finite
number with |best| ≤ 1e12; `plays` ≤ 1e9.

Merge of two records with the same unit (commutative, associative, idempotent; the server and the client use the
same rules and the same test vectors in `tests/fixtures/progress-merge.json`):

- `status`, `stars`, `plays`, `updatedAt`: the larger.
- `best`: the better one by `better`; if only one side has `best`, that one. If the two sides disagree on `better`
  (a game changed its mind), the side with the larger `updatedAt` wins `best` and `better` together.
- `firstClearedAt`: the smaller non-zero value.
- `kind`: from the side with the larger `updatedAt`.

### What counts as a level

One rule, the same on the server (`summary` in `GET /api/progress`), in the client (`summarize` in
`src/core/progress.ts`) and in the in-memory test server; the cases in `tests/fixtures/progress-summary.json` are
run against all three.

- "Levels" are the game's `kind: 'level'` records, each counted once: `units` is how many there are, `cleared`
  how many have status 2, `stars` the sum of their stars. A game with no level records counts its whole-game
  record (`kind: 'game'`) instead. `mode` records are never counted and their stars are never added.
- So a `level` record must be a level in its own right. Anything else a game hangs on a level is a `mode` record,
  named `<level>:<what>`: an independent flag (`1-1:tidy`, `c1-1:flawless`, `stage-3:hard`, `dawn-beach:par`), a
  second best (`1-1:parts`, `dawn-beach:fish`), an entry of a collection (`capital:FR`). Adapters build these with
  `flagRecord` (`src/games/_shared/progress-kit.ts`); the adapter contract test refuses a level record whose id
  is another level's id followed by `:`. Without this, a level with three flags counted as four levels cleared.
- The rule is about `kind`, not about the id: a level id may itself contain a colon (Ashfall's `normal:2` is
  stage 2 on Normal, Pad Pals' `hello:0` is a level on the first difficulty) and those are levels.
- A flag that was stored as a `level` record before this rule is still read as held (`clearedFlags` takes both
  kinds); the first refresh on any device rewrites it as `mode`, and `kind` merges "newer side wins".
- The server needed no change for this: it has always counted by `kind`.

### Game progress (what the API carries)

```ts
type GameProgress = {
  /** Reset counter. "Reset progress" in a game adds 1. A side with a larger epoch replaces the other side entirely
   *  (records, keys and resume); equal epochs merge. This is how a reset survives a max-merge. */
  epoch: number;
  records: ProgressRecord[];
  /** Save keys. `v` is the JSON text the game stored; `t` when it was written (ms). A removed key is kept as
   *  `{ t, gone: true }` so the removal wins over an older value. Per key: larger `t` wins; on a tie a value beats
   *  `gone`, and between two values the larger string (plain code-unit comparison) wins, so both sides agree. */
  keys: Record<string, { t: number; v?: string; gone?: true }>;
  /** Where "continue" should go: the unit the player was last in and when. Larger `t` wins. */
  resume?: { unit: string; t: number };
  /** Server time of the last change to anything above (set by the server). */
  updatedAt: number;
};
```

Limits: key name ≤ 64 chars; one value ≤ 64 KB; all keys of a game ≤ 256 KB; at most 200 keys per game. A push
that breaks a limit is refused as a whole with 413 and a JSON error naming the limit; the client then keeps
working locally and says so in the account menu (it does not retry in a loop).

Keys that are device state, not progress, are never sent: the shell keeps a deny-list (for example `seed`,
gamepad button maps) and a game adapter can add its own.

## API (games-api.integ.life, signed-in users only, same Bearer session as `/api/me`)

- `GET /api/progress` → `{ "games": { "<slug>": { "epoch", "updatedAt", "resume", "summary": { "cleared", "units", "stars", "lastUnit" } } } }`.
  For the home page's "continue" row and the account's progress list. No records, no keys.
- `GET /api/progress/{game}` → `GameProgress` (all zero/empty when nothing is stored yet).
- `PUT /api/progress/{game}` with a `GameProgress` (the client's whole current view of that game; `updatedAt` is
  ignored) → the merged `GameProgress`. The server merges with what it has by the rules above and stores the
  result. Sending the same body twice changes nothing. This one call is both "upload" and "download".
- `DELETE /api/progress/{game}` → 204. Forgets the game for this account (account-level "delete my data"; a
  game's own reset button uses `epoch`, not this).
- `DELETE /api/progress` → 204. Forgets everything for this account.

`{game}` must match `^[a-z0-9][a-z0-9-]{0,39}$`; the server does not keep a list of games, so a new game needs no
backend change. At most 200 games per account. Rate: 60 PUTs per minute per user (429 with `Retry-After`).
Bodies ≤ 512 KB. 401 without a valid session. CORS as the rest of the API. Timestamps from clients are clamped to
"server now + 5 min" so a wrong clock cannot pin a key forever.

## Clarifications (added with the backend; the rules above are unchanged)

These settle what the text above leaves open. The server implements them and the shared fixture pins them, so the
client must do the same.

Merge ties and order:

- "Plain code-unit comparison" is JavaScript's `<` on strings: UTF-16 code units. It is not UTF-8 byte order
  (the two differ between a character above U+FFFF and one in U+E000–U+FFFF); the server compares the same way.
- `kind` when both sides have the same `updatedAt`: the larger `kind` string (`mode` > `level` > `game`).
- `best` when the sides disagree on `better` and have the same `updatedAt`: the side whose `better` is the larger
  string (`low`) wins `best` and `better` together.
- `resume` when both sides have the same `t`: the larger `unit` string.
- `best` and `better` travel together. A record with `best` must have `better` (the server answers 400
  otherwise); a `better` without `best` means nothing and is dropped.
- The record merge is commutative and idempotent always, and associative as long as every copy of a unit agrees
  on `better`. When copies disagree (the game changed its mind) the "newer side wins" rule depends on the order
  of merging: a merged record keeps the larger `updatedAt` but not the age of its `best`. Example with
  (best, better, updatedAt): a = (10, high, 1), b = (5, low, 2), c = (3, high, 3) gives 3 for (a·b)·c and 10 for
  a·(b·c). It does no harm to the sync: every device merges the server's answer, and merging a result with any of
  its inputs again changes nothing, so all devices end on what the server holds. Associativity tests on generated
  data must give each unit one `better`.

The fixture `tests/fixtures/progress-merge.json`: an array of `{ name, a, b, want }` where `want` is merge(a, b)
and merge(b, a). `records` in `want` are sorted by `unit` (code-unit order); sort a merge result the same way
before comparing, and compare `keys` as a map. The top-level `updatedAt` is 0 on all three and is not part of the
merge. Every `a`, `b` and `want` is a body the API accepts unchanged.

What the server accepts:

- Counters and times (`epoch`, `status`, `stars`, `plays`, `firstClearedAt`, `updatedAt`, `t`) are integers;
  `best` may be a fraction. A negative counter or time, or one too large to be an integer, is refused with 400.
  `epoch` may be at most 2^53 − 1. A time later than server now + 5 min is stored as now + 5 min; it is not an
  error.
- `v` must be a string holding JSON text (what `JSON.stringify` returns); anything else is refused with 400. A key
  entry has exactly one of `v` and `gone: true`.
- A `unit` that breaks its rule (length or alphabet) is a malformed body: 400, like any field out of its range.
  413 is for sizes and counts, and its body is `{ "error": string, "limit": name, "max": number }` with `limit`
  one of `body_bytes`, `records_per_game`, `keys_per_game`, `key_name_chars`, `key_value_bytes`,
  `keys_total_bytes`, `games_per_account`.
- How the limits count: a key name in UTF-16 code units (`name.length`, may be 0); a value in UTF-8 bytes of `v`;
  "all keys of a game" is the sum of the values' bytes; a `gone` entry counts as one of the 200 keys. The
  per-game limits apply to the body and to the merged result that would be stored, so a push within the limits
  can still be refused when the account already holds other records or keys of that game.
- A unit that appears twice in one body is merged with itself by the record rules.
- The rate limit is a fixed window of one minute per user starting at the user's first push; `Retry-After` is the
  number of seconds until it ends.

What the server answers and keeps:

- `updatedAt` moves only when a push changes what is stored. A game whose merged state is empty at epoch 0 is not
  stored and is not listed.
- When the stored `epoch` is larger than the pushed one, the answer is the stored state and the device must
  replace its own with it (records, keys and resume), as the merge rule says.
- Tombstones: a `gone` key whose `t` is more than 90 days before server now is dropped from the merged result
  (after it has done its work in that merge) and so from the answer. A device should drop its own that old as
  well, or simply keep what the server answers. A device that was away longer than that and still holds the old
  value will bring the key back.
- The summary in `GET /api/progress` counts the game's `kind: 'level'` records when it has any, otherwise its
  `kind: 'game'` records; `mode` records are never counted ("What counts as a level" above). `units` is how many
  are counted, `cleared` how many of them have status 2, `stars` their sum, `lastUnit` the counted unit with the
  largest `updatedAt` (the larger unit on a tie; `''` when nothing is counted). `resume` is left out when the game
  has none. The client's `summarize` gives the same four numbers from the same records; its `lastUnit` prefers
  `resume.unit` when there is one (the server sends `resume` next to the summary instead).
- `DELETE` forgets what the server holds. A device that still has the game locally will upload it again with its
  next push, so "forget" in the client must clear the local copy (on that device) as well; other devices that
  still hold it will bring it back when they next sync. If a forget must stick across devices, it needs a rule
  this contract does not have yet.

## Client

- `src/core/progress.ts`: the types above, the pure merge (`mergeRecord`, `mergeGame`), validation and limits.
- `src/core/progress-sync.ts`: local store + sync engine.
  - Local store: records, key stamps, epoch and resume are kept per game in localStorage for everyone, signed in
    or not (so "continue" works for guests too). `storageFor('game:<slug>')` writes go through it so each key gets
    its `t`; values stay where they are today (`integ-games:v1:game:<slug>:<key>`), so existing saves keep working
    and a game that reads localStorage directly still sees its data.
  - First run after this ships: existing keys of every game are stamped with one fixed old time (1) so that
    whatever the account already has from a newer device wins per key, while keys only this device has are kept.
  - Opening a game while signed in: load the module, `PUT` this device's view, write the merged result into
    local storage (through the game's adapter), then mount. Wait at most 2.5 s; on timeout or offline mount with
    local data and sync in the background. A merged result that arrives after the game is mounted is NOT applied
    under the running game: it is kept and applied the next time the game is opened (records and keys the
    running game has not touched may be applied at once only if the adapter says it is safe; default no).
  - While playing: a debounced push (3 s after the last storage write or record change), a push on `pagehide` /
    `visibilitychange: hidden` with `keepalive`, and on leaving the game.
  - Sign in: every game with local data is pushed (merged) in the background, a few at a time.
  - Sign out: local data stays on the device (it is this browser's guest data again).
  - A different account signs in on the same browser: the first account's local data is set aside under that
    account's id and never merged into the second account; the second account starts from its server data. If the
    first account signs in again, its data comes back from the set-aside copy merged with the server.
  - Guest data and the first sign-in: the guest data on this device is merged into the account that signs in.
- Records without game code: the shell already hears `reportScore`, `reportComplete` and `reportEnd` from every
  game. From these it keeps one `kind: 'game'` record with `unit: ''` (best score high, plays, status started /
  cleared when `reportComplete(1)`), so every game, even one with no levels and no adapter, shows up in the
  account with a best and a last-played time.
- Level games add an adapter on the game module:

```ts
type ProgressAdapter = {
  /** Read the game's own save (through the storage it is given) and list its units. Pure, no side effects. */
  toRecords(storage: GameStorage): ProgressRecord[];
  /** Raise the game's own save so it includes these (already merged) records: unlock what they clear, keep the
   *  better stars/bests. Must never lower anything in the save. Runs before mount. */
  absorb(storage: GameStorage, records: readonly ProgressRecord[]): void;
  /** The unit "continue" should open, read from the save (for example the last level played). */
  resumeUnit?(storage: GameStorage): string | undefined;
  /** The game's own name for a unit, for the shell to show: "Hole 3" / "第 3 洞". */
  label?(unit: string, lang: 'en' | 'zh'): string | undefined;
  /** Keys in this game's storage that must not be synced. */
  deviceKeys?: readonly string[];
  /** Keys that hold level progress, i.e. what toRecords/absorb cover. On a merge the per-key newest-wins result
   *  is written first, then `absorb` raises it, so a stale copy of such a key can never lower progress. */
  progressKeys?: readonly string[];
};
// GameModule gains: progress?: ProgressAdapter
```

  A game's own "reset progress" calls a new optional service `services.resetProgress?.()`, which bumps the epoch,
  clears the game's records and lets the game clear its own keys.
- Shell UI: a "Continue" row on the home page (most recent games with where the player is, in the game's own
  words, for example "Plus Pals · Level 2-3 · ★ 14"), a sync line in the account menu ("Saved to your account · just now" / "Saved on this
  device only: sign in to keep it" / an error state), and a "My progress" list per game with a per-game "forget"
  action. zh and en. No nagging: the sign-in hint appears once after a first cleared level and in the account
  menu, never as a modal over a game (many players are small children).

## Client notes (added with the client; the API and the merge rules are unchanged)

What `src/core/progress-sync.ts` does where the text above is silent. Each choice is the one that is safest for
the player's data.

Local store:

- A key's stamp also holds a digest of the value. A value whose digest does not match (or that has no stamp
  after the one-time stamping ran) was written by something else, such as a tab still running the old bundle: it
  is treated as written now. Before the one-time stamping has run, an unstamped value counts as the fixed old
  time (1).
- A local write is always newer than what it replaces (`t` = max(now, previous `t` + 1)), so a clock that jumped
  back cannot make a new save lose to its own older copy. Writing the same value again does not move its stamp
  and pushes nothing.
- Only `storage.remove()` makes a `gone` entry. A value that is simply missing (cleared by the browser, by hand)
  is never reported as removed: the account's copy comes back instead. Removing a key that never existed makes no
  entry. `gone` entries older than 90 days are dropped, as on the server.
- When localStorage refuses a write (full, private mode), the game's value and its stamp stay as they were and
  nothing throws. A local store that cannot be parsed reads as empty; the game's own values are untouched and an
  adapter game's records are rebuilt from its save.
- The first time an adapter reads a save that predates sync, its records get the fixed old time (1), not "now":
  old progress does not pose as just played and does not trigger the sign-in hint.
- The shell's remembered best scores (`shell` scope, `best:<slug>`) become each game's `kind: 'game'` record in
  the same one-time pass, so they reach the account.

Exchange:

- Adapters live in `src/games/<slug>/progress-adapter.ts` (default export, also set as `module.progress`), so an
  exchange away from the game's page (sign-in, page load) loads the adapter without the game. A game is never
  pushed before the shell knows whether it has an adapter (its `deviceKeys` must be known first).
- Page load while signed in: one `GET /api/progress` after the first paint, then only the games that have
  unconfirmed local changes are pushed and only the games whose `updatedAt` changed are fetched, three at a time.
  A game with nothing local is read with `GET`, not `PUT`.
- The 2.5 s wait before mount counts from the moment the game's module is loaded. On a phone the exchange runs
  while the start screen is up; a reply that arrives before the player taps is applied.
- "Running" covers every tab of the browser: a reply for a game that is open in another tab is kept, not
  applied. The claim is given up on `pagehide` and expires after 150 s without renewal (a crashed tab).
- A reply kept for the next open is stored (`integ-games:ps1:p:<slug>`); nothing of it, records included, is
  applied while the game runs. At the next open it is merged with the local copy, then the adapter absorbs.
- After the adapter raised a save during an exchange, the raised save is pushed once more, and only once.
- `keepalive` is used on `pagehide` / hidden only when the body is under 60 KB (browsers refuse larger keepalive
  bodies); a larger one is sent as an ordinary request.
- `resume` is not recorded for a game nobody has played. It is for the shell's display ("Plus Pals · 2-3"); a
  game takes its own "continue" target from its save, which the adapter has raised.
- Limits: a value over 64 KB, keys beyond the 200 newest, or the largest values beyond 256 KB in all are left
  out of the push and stay on the device; everything else of the game still syncs. After a 413 the game is not
  sent again until its body is smaller than the one refused (400/422: not again in this session). A missing
  endpoint (404), a 5xx, a reply that is not JSON and a request that takes over 15 s all count as "offline":
  retries wait 5 s, 10 s, 20 s … up to 5 min, and writes made meanwhile add no requests of their own. 429 waits
  for `Retry-After` (60 s when absent, 10 min at most), then tries once.
- The whole-game record: status "started" from the first real input of a round, `best` from `reportScore`,
  `plays` from `reportEnd`, "cleared" only on exactly `reportComplete(1)` (many games pass a level number or a
  fraction to `reportComplete`, which says nothing about the whole game).
- Device keys the shell knows without an adapter (the machine's own): `seed` (every game), `button-maps` (Pad
  Pals, Tank Clash), `ashfall-save-probe` (Ashfall).
- Pushes always carry every synced key of the game (the server merges per key, so sending only the changed keys
  would be possible; it is not done: a reset, a forget and an account that lost data all need the whole view, and
  the bodies are small now that the one large save is off them). Pelican Pedal's ghosts (a replay of the best ride
  per stage, 5–15 KB each, 100–200 KB for a finished save) are device keys for that reason: with them every push
  of that game was over the 60 KB a closing page may send, so the last push of a session could be dropped. Times,
  stars and medals follow the account as records; the replay stays on the device it was ridden on.

Accounts:

- After signing out, the data on the device still belongs to the account that was signed in. It stays playable,
  and whatever is played as a guest after that goes to that account when it signs in again. Only a browser on
  which nobody ever signed in holds true guest data (merged into the first account that signs in). Without this
  rule a second account would inherit the first one's leftovers.
- Setting an account's data aside copies first and removes the live copy only when every copy was written. When
  there is no room, games the account already holds in full are let go (they come back from the server) and only
  the unsynced ones are kept; when even that does not fit, nothing is moved, nothing is merged into the new
  account, sync stays off for it on this browser, and the account menu says so.
- Device keys come in two sorts. The machine's own (the shell's list: `seed`, controller calibration
  `button-maps`, Ashfall's write probe) stay where they are whoever plays. The ones a game's adapter lists are
  never sent either, but they are the player's: a replay, a typed name, a cached puzzle, an old save the game has
  not moved yet. They go aside with the account (stored as they are in the set-aside copy and put back when the
  account returns, where nothing took their place) and "Forget" removes them. Left in place, the game would
  read them back as the next player's: Shove Pond would move the first account's old `save` into the second
  account's progress, and a forgotten game would be rebuilt from it. A game with such data always counts as
  "unsynced" when room is short.
- A tab that finds the live data handed to another account (a sign-in in another tab) stops writing its game's
  saves and stops sending; the menu asks for a reload. The shell reloads such a tab by itself when no game is open.
- A reply that arrives after the user changed (sign-out, another account, a 401) is dropped. A 401 ends the
  session locally with no retry; local play goes on.

Reset and forget:

- `services.resetProgress()` starts the new epoch and drops the game's records, "continue" point and the shell's
  remembered best; the game then clears its own keys. Keys the game does not clear stay, under the new epoch. The
  push goes out 0.3 s later so it carries the cleared keys. A reset replaces everything of that game, so a game
  with a daily streak clears that too (Lantern Works, Midnight Kitchen: the streak is progress, and its record is
  dropped with the others); both say so where they ask for confirmation, and that a logged-in player's other
  devices are reset as well. Another device that played before it learned of the
  reset loses that play at its next sync (the larger epoch replaces it entirely).
- "Forget" and "Forget everything" in "My progress" do not use `DELETE` (a device that still held the game would
  upload it again). Signed in, they are a reset: the local copy is cleared and a new, empty epoch is pushed, so
  every other device replaces its copy at its next sync; if the account turns out to be at a later epoch, the
  client goes one past it. "Forget everything" first asks `GET /api/progress` so that games only the account
  holds are included, and does nothing when that fails. Signed out, only this device's copy is cleared and no
  epoch is started: a guest must not be able to empty an account they sign in to later. The `DELETE` endpoints
  stay for account data removal and are not called by the UI. A forgotten game leaves a row with an epoch and
  nothing else on the server.

Shell UI: the shell is English; new strings follow the one bilingual mechanism it already has (`tr(en, zh)` by
`navigator.language`, as the controller panel and the share text do). The Continue row and "My progress" are
built from this device's records only (the server's `summary` is not used), so they work signed out and cost no
request; the old "Continue playing" rail is replaced, and games played before records existed still appear, from
the shell's recent list. "My progress" is the home page with `?view=progress`.

Names of units: the shell never shows a raw unit id ("normal:2", "jnmtzl"). Each adapter has
`label(unit, lang)`, which answers in the game's own words in English and Chinese ("Stage II", "第 12 关",
"Hole 3"). The engine asks it whenever it has the adapter in hand anyway (a refresh from the save, a merge) and
keeps the answer for the "continue" unit next to the game's records on the device (`label` in
`integ-games:ps1:g:<slug>`; display only: never sent, and it does not mark the game as changed). The home page
reads that and loads no adapter. Only a unit nobody has named yet (records made before this existed, or put back
from a set-aside copy) makes the page load that game's adapter file, after the paint, once, for the games it is
showing; until the name arrives the line shows the stars or the best without it. A unit the game has no name for
shows nothing. The line itself: the unit's name, then "★ n" (stars of the levels), else "Best n" (the whole-game
best), else "n cleared" (levels), else "Completed" (a game without levels that reported itself complete).

## Privacy

Only game progress is stored: unit ids, numbers, times and the game's own save keys. No free text from the player
is added by this feature. `DELETE /api/progress` removes it all.

One game holds text the player typed: Shove Pond's frog name (at most 14 characters). It is never sent:

- The game keeps progress and settings in the key `pond` (synced) and the name in the key `name`, a device key.
- Before account progress existed both sat together in the key `save`. That key is a device key now, so it can
  never be sent, name and all. The adapter reads through to it, so its progress reaches the account as records
  (no keys, no name) at the first exchange, which for a signed-in player is the first page load after this ships;
  the game moves its contents to `pond` and `name` the next time it is opened, and removes it. Until the game is
  opened, the language and the match counters in an old `save` are on that device only.
- `save` and `name` are the player's device data: they are set aside with the account when another account signs
  in on the same browser and removed by "Forget" (see "Accounts"). So a second account's first open of the game
  finds no old save to move, and a first account that never opened the game after this shipped gets its old save
  back when it signs in again.
