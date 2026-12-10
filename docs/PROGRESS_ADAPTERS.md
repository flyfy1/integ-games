# Adding a progress adapter to a game

Every game's `services.storage` keys already follow the signed-in player (per key, newest wins), and every game
already has a whole-game record (best score, plays) kept by the shell. A game with levels, stages, puzzles or
holes also needs an **adapter**, so that two devices that both cleared levels offline keep all of them: levels
become *records*, which merge by "the better of both" instead of "the newer copy".

Contract: `docs/PROGRESS_SYNC.md`. Reference adapters: `src/games/plus-pals/progress-adapter.ts` (stars per
level, two modes) and `src/games/tide-bell/progress-adapter.ts` (best moves per level, a device key). Per-game
notes on where each game keeps its levels: the audit table the Lead holds (`games-audit.md`).

## What you write

1. `src/games/<slug>/progress-adapter.ts`, default-exporting a `ProgressAdapter` (`src/core/game-types.ts`).
   It must not import the game's `index.ts` or anything heavy (rendering, audio, three.js): the shell loads this
   file on the home page when a signed-in player's games are exchanged. Import the level list and the save
   parser only. If the save's type and parser live inside `index.ts`, move them to a small `save.ts` first
   (Tide Bell did this) and make `index.ts` use it, so the adapter and the game cannot drift apart.
2. In the game's `index.ts`: `import progressAdapter from './progress-adapter'` and `progress: progressAdapter`
   on the module. (A test checks the file and the field come together.)
3. If the game has a "reset progress" action: call `services.resetProgress?.()` **first**, then clear the save as
   before. Without it the reset is undone by the next sync (the records still say the levels are cleared).
4. `tests/<slug>-progress.test.ts` (or a block in `tests/progress-adapters.test.ts`) with the checklist below.

## The six members

```ts
const adapter: ProgressAdapter = {
  progressKeys: ['save'],            // keys toRecords/absorb cover
  deviceKeys: ['daily-cove'],        // keys that must never be synced (optional)
  toRecords(storage) { … },          // save → records. Pure: reads only.
  absorb(storage, records) { … },    // merged records → raise the save. Never lowers. Writes only if something rose.
  resumeUnit(storage) { … },         // the unit "continue" opens (optional)
  label(unit, lang) { … }            // the game's own name for a unit, 'en' and 'zh'
};
```

**Units.** One record per level under a stable id: at most 48 characters of `[A-Za-z0-9._:-]`. Use the game's
own level ids when they fit (`'1-1'`). When levels are known by position only, name them `'<thing>-<n>'`
(`'hole-7'`) and remember that inserting a level later renumbers them: prefer an id stored with the level. Ids
with spaces need a slug. Modes get `kind: 'mode'` (`'endless'`, `'daily'`). Do not emit unit `''`: the
whole-game record is the shell's.

**`toRecords`.** Build records with `unitRecord(unit, { status, stars, best, better, kind, plays })` from
`src/games/_shared/progress-kit.ts`. `status`: 2 cleared, 1 started, 0 seen. `stars`: 0–99, merged by "larger".
`best` with `better: 'high' | 'low'` when the unit has a number (moves, strokes, time in ms, score). Leave the
times at 0: the sync engine notices what changed and stamps it. Tolerate a missing or garbage save (go through
the game's own tolerant parser).

**`absorb`.** For each cleared record of a level the game knows: raise the save to it (more stars, a better
best, cleared when it was not). Everything else in the save (settings, last level, currencies) is left alone.
Then, **only if something rose**, write the save once. Rules:

- Never lower anything, whatever the records say. A record that is worse than the save changes nothing.
- No write when nothing rose. Every write is pushed to the account; an adapter that always writes is a bug (the
  contract test catches it).
- Unlocks must follow. If the game derives unlocks from clears (most do), raising the clears is enough. If it
  stores them separately (a counter, an `open` index), raise that too, exactly as a real clear would.
- Do what a real clear does to the save, nothing more: no rewards, no currency, no cut-scene flags unless the
  game cannot open the next level without them.
- Records are untrusted input: unknown units, missing `best`, `stars: 1e9`, the wrong `better`. Use
  `clearedUnits`, `bestOf`, `countOf` from the kit, clamp to what the game can produce, never throw.
- A cleared record with no usable number still clears the level: write the weakest valid result.

**Independent flags** (three separate star conditions, a "hard mode" crown): `stars` merges as a number, so a
count works only when the flags are nested (each implies the one before). Otherwise give each flag its own unit
(`'1-1:tidy'`, `'stage-3:hard'`) with status 2, built with `flagRecord(unit)` and read back with
`clearedFlags(records)` (both in the kit). A flag is a `mode` record, never a `level` record: the account counts
`level` records as "levels cleared", and a level with three flags is one level. The same goes for a second best
of a level (`'1-1:parts'`, `'dawn-beach:fish'`: `flagRecord(unit, { status: 1, best, better })`) and for entries
of a collection (`'capital:FR'`). The contract test refuses a level record named `<a level>:<something>`.

**`label`.** What a player reads on the home page's Continue row and in "My progress" instead of the unit id:
`label('hole-3', 'en')` → `'Hole 3'`, `label('hole-3', 'zh')` → `'第 3 洞'`. Use the game's own words (its level
names, its i18n tables), keep it short (the card is narrow at 360 px), answer for every unit `resumeUnit` and
`toRecords` can give, and return `undefined` for a unit the game does not know; never throw. It runs from this
file alone, so it must not pull in more of the game than the adapter already imports. The shell keeps the answer
on the device, so it is called when records change, not on every paint. `tests/progress-labels.test.ts` checks
every adapter.

**`resumeUnit`.** The unit the game itself would open on "continue" (the first uncleared level, or the last
one opened if it is still uncleared). It is what the home page shows ("Plus Pals · 2-3"). The game does not get
it back: it derives its own continue target from the save, which `absorb` has raised. Make both use one function
(Tide Bell: `resumeLevel(save)`).

**`deviceKeys`.** Keys that are this device's business: a cached generated puzzle, a replay, a "migration done"
flag, an old save key the game still reads. They are never sent and never overwritten by a sync. Settings
(language, sound, difficulty) are *not* device keys: let them sync. Free text typed by the player must not be
synced: keep it in a device key. These keys are still the player's: when another account signs in on the same
browser they are set aside with the rest of the first account's data, and "Forget" removes them. (Controller
calibration and write probes are the machine's own and stay put; the shell lists those itself, in
`SHELL_DEVICE_KEYS_BY_GAME`.) Key names must be listed one by one: for a family of keys (`ghost:<n>`) build the
list from the level table.

**`progressKeys`.** The keys your `toRecords`/`absorb` read and write. The sync writes the newest copy of each
key first and runs `absorb` after it, so an older-but-newer-stamped copy can never lower levels.

**Daily streaks** from `_shared/daily.ts`: `dailyRecord(storage, mode)` in `toRecords` and
`absorbDaily(storage, records, mode)` in `absorb` carry the longest streak and the number of dailies; add the
daily key to `progressKeys`. The running streak and the day's scores stay newest-wins.

## Things that bite

- **Storage stays synchronous.** `storage.get` right after `storage.set` returns the new value, as before.
- **Size.** One value over 64 KB is not synced (the rest of the game is); 256 KB for all keys of a game, 200
  keys. Replays, ghosts and per-level builds are the usual suspects: make them device keys if they are large and
  can be done without on another device. Every push carries all synced keys of the game, and a push made while
  the page closes is only sure to leave when its body is under 60 KB: keep the synced keys of a game well below
  that (Pelican Pedal's ghosts are device keys for this reason).
- **A run in progress** (a board mid-game) syncs as an opaque key, newest wins. That is usually what the player
  wants; if it can be large or is written every second, consider a device key.
- **Save versions.** If the game migrates old saves on load, the adapter must read through the same migration
  (use the same parser), and `absorb` must write the current version only.
- **`reportComplete(1)`** means "the whole game is complete" to the shell's whole-game record. Passing a level
  number or a fraction there is harmless.

## Tests each adapter needs

`tests/fixtures/adapter-contract.ts` gives the generic ones. Call it with saves the game really writes:

```ts
adapterContract('My Game', adapter, {
  saveKeys: ['save'],
  samples: [
    { name: 'a new player', keys: {} },
    { name: 'a few levels in', keys: { save: { … } } },
    { name: 'everything cleared', keys: { save: { … } } }
  ]
});
```

It checks, for every sample: records are valid and one per unit; reading writes nothing; **absorbing its own
records changes nothing and writes nothing** (round trip); absorbing nothing or worse records changes nothing;
absorbing any sample into any other never lowers a unit, clears what the source cleared, and is the same done
twice; junk records and junk saves do not throw and leave valid records.

Add the game's own:

- [ ] `toRecords` on a hand-written save gives exactly the records you expect (units, stars, best, better, kind).
- [ ] A better remote raises the save: assert the exact save afterwards, and that settings and other fields are
      untouched.
- [ ] Unlocks follow: with the game's own unlock function, the level after a newly cleared one is open.
- [ ] A worse remote (fewer stars, a worse best) writes nothing.
- [ ] Values the game cannot produce are clamped (more stars than exist, a best better than possible).
- [ ] `resumeUnit` for: a new player, the middle, everything cleared.
- [ ] Mount the game on a storage that absorbed another device's records: the menu shows the same cleared
      levels and stars, and the play/continue button points at the same next level.
- [ ] If there is a reset button: it calls `services.resetProgress` once, before the save is cleared, and only
      after the player confirmed.
- [ ] Device keys: listed, and not in `progressKeys`.
- [ ] `label`: a name in en and zh for every level, mode and `resumeUnit`; `undefined` for an unknown unit.
- [ ] The whole suite still passes: `npm run typecheck`, `npx vitest run`, and the game's e2e spec if it has one.

Try it against a server by hand: `npx vite-node scripts/progress-mock-server.ts` (the API on 127.0.0.1:8104,
where `npm run dev` looks), then in the browser console `localStorage.setItem('integ-games:session', 'dev-1')`
and reload: you are signed in as "Player 1". A second browser profile with the same token is your second device;
`dev-2` is another account.
