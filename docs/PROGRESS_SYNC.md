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
  /** Unit id inside the game: a level ('1-1', 'hole-7'), a mode ('daily', 'endless'), or '' for the whole game. */
  unit: string;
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
  `kind: 'game'` records; `mode` records are never counted. `units` is how many are counted, `cleared` how many of
  them have status 2, `stars` their sum, `lastUnit` the counted unit with the largest `updatedAt` (the larger
  unit on a tie; `''` when nothing is counted). `resume` is left out when the game has none.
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
- Shell UI: a "Continue" row on the home page (most recent games with where the player is, for example
  "Plus Pals · 2-3 · ★ 14"), a sync line in the account menu ("Saved to your account · just now" / "Saved on this
  device only: sign in to keep it" / an error state), and a "My progress" list per game with a per-game "forget"
  action. zh and en. No nagging: the sign-in hint appears once after a first cleared level and in the account
  menu, never as a modal over a game (many players are small children).

## Privacy

Only game progress is stored: unit ids, numbers, times and the game's own save keys. No free text from the player
is added by this feature. `DELETE /api/progress` removes it all.
