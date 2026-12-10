/**
 * The release check for account progress (docs/PROGRESS_SYNC.md): a returning player's save, written by the build
 * that is in production today, meets the new build. Nothing may be lost or lowered, signed out or signed in, and
 * the progress must reach the account and the player's other devices.
 *
 * The saves are in `tests/fixtures/old-saves/<slug>.json`: what production (`main`) writes for each of the 18
 * games with a progress adapter, a few levels in and far along, plus the older shapes production still reads, and
 * one score game without an adapter (Snake). Each file says where its saves come from and states, from the old
 * game's own rules, which levels the save has cleared (`expect`), so the adapters are checked against the game and
 * not against themselves.
 *
 * Scenarios, per save:
 *  A  signed out: the new build opens the game. No request, every stored value byte-identical, the records hold
 *     the whole old progress and carry the old stamp.
 *  B  then the player signs in to an empty account: the device keeps everything, and the account receives every
 *     record, every save key that is not device state, and the shell's remembered best.
 *  C  a second, empty device signs in: it gets the progress.
 *  D  two devices with different old saves of one game sign in one after the other (both orders): both devices and
 *     the account end with the union, and nothing is lowered anywhere.
 *
 * Time, timers, storage and the server are the ones of `fixtures/progress-world.ts`: nothing here waits for real time.
 */
import { describe, expect, it } from 'vitest';
import type { GameStorage, ProgressAdapter } from '../src/core/game-types';
import { mergeRecord, recordProblem, type GameProgress, type ProgressRecord } from '../src/core/progress';
import { OLD_TIME } from '../src/core/progress-sync';
import { migrateSave as openShovePond } from '../src/games/shove-pond/save';
import { FakeStorage, createWorld } from './fixtures/progress-world';

// ------------------------------------------------------------------------------------------------ the fixtures
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
/** `newBuild`: where the value sits once the new game has mounted and run its own migration (Shove Pond). */
type Setting = { key: string; path: (string | number)[]; value: Json; newBuild?: { key: string; path: (string | number)[] } };
type OldSave = {
  note?: string;
  /** `integ-games:v1:shell:best:<slug>`: what production's shell remembered from `reportScore`. */
  shellBest?: number;
  /** Key → the value production passed to `services.storage.set`. */
  keys: Record<string, Json>;
  expect?: { cleared?: string[]; stars?: Record<string, number>; best?: Record<string, number>; notCovered?: string; settings?: Setting[] };
};
type Fixture = { slug: string; source: string | Record<string, string>; saves: Record<string, OldSave> };

const FIXTURES = Object.values(import.meta.glob<Fixture>('./fixtures/old-saves/*.json', { eager: true, import: 'default' })).sort((a, b) => (a.slug < b.slug ? -1 : 1));
const ADAPTERS: Record<string, ProgressAdapter> = Object.fromEntries(
  Object.entries(import.meta.glob<ProgressAdapter>('../src/games/*/progress-adapter.ts', { eager: true, import: 'default' })).map(([path, adapter]) => [path.split('/').slice(-2)[0], adapter])
);
/** The score game without an adapter. */
const PLAIN = 'snake';

/**
 * What a game's own code does to an old save when the new build mounts it, where that is a documented migration.
 * Shove Pond moves `save` to `pond` (progress and settings) and `name` (the typed frog name, this device only).
 * `moves` are the keys the migration is allowed to change.
 */
const MOUNT: Record<string, { run(storage: GameStorage): void; moves: string[] }> = {
  'shove-pond': { run: openShovePond, moves: ['save', 'pond', 'name'] }
};

/**
 * Checks that fail today because of the product, not the test: `<slug>/<save>/<scenario>` → what is wrong. They run
 * as `it.fails`, so the suite turns red the day one of them is fixed (then delete the line). Each is in the report.
 */
const TIE = 'two old saves carry the same old stamp, so the larger text wins the key and what only the other copy held is gone';
const KNOWN: Record<string, string> = {
  // A game without an adapter: its own "BEST" key goes from 310 to 70 on the device that had 310 ('70' > '310' as text).
  'snake/full+few/D-own-best': TIE,
  'snake/few+full/D-own-best': TIE,
  // Frost Glide: the fuller device's `stats` (tries, times, first clears, levels only started) are replaced by the old 10-level save, which has none.
  'frost-glide/full+v1-10-levels/D-own': TIE,
  'frost-glide/full+v1-10-levels-three/D-own': TIE,
  // Shove Pond: the fuller device's matches played go from 41 to 6 (the best score is kept through the record).
  'shove-pond/few+full/D-own': TIE,
  // Tide Bell 4-2 was redrawn with par 5 → 6. A save from before holds best 5: the adapter reports 2 stars where
  // the game's own menu shows 1 (its rule is best === par), and after a merge with another device the 5 becomes 6.
  'tide-bell/pre-par-change/reads': 'a best under today\'s par reads as 2 stars; the game itself shows 1',
  'tide-bell/full+pre-par-change/D': 'a best of 5 on 4-2 (under today\'s par of 6) is raised to 6 on the device that held it',
  'tide-bell/full+pre-par-change/D-own': 'a best of 5 on 4-2 (under today\'s par of 6) is raised to 6 on the device that held it'
};

// ---------------------------------------------------------------------------------------------------- helpers
const ANN = { id: 7, name: 'Ann' };
const V1 = 'integ-games:v1:';
const valueKey = (slug: string, key: string) => `${V1}game:${slug}:${key}`;
const bestKey = (slug: string) => `${V1}shell:best:${slug}`;
const text = (value: Json) => JSON.stringify(value);

type World = ReturnType<typeof createWorld>;
type Device = { storage: FakeStorage; tab: ReturnType<ReturnType<World['device']>['tab']>; reload(): void };

/** A browser. `reload()` is a page load: a new store and a new engine on the same localStorage, as `src/main.ts` builds them. */
function device(world: World, storage = new FakeStorage()): Device {
  const browser = world.device(storage);
  const out: Device = { storage, tab: browser.tab(ADAPTERS), reload() { out.tab = browser.tab(ADAPTERS); if (browser.session.token) out.tab.sync.setUser({ id: ANN.id }); } };
  return out;
}
/** What production left in localStorage: the game's keys, the shell's best and its recent list. No `ps1` bookkeeping. */
function oldStorage(slug: string, save: OldSave): FakeStorage {
  const storage = new FakeStorage();
  for (const [key, value] of Object.entries(save.keys)) storage.setItem(valueKey(slug, key), text(value));
  if (save.shellBest) storage.setItem(bestKey(slug), text(save.shellBest));
  storage.setItem(`${V1}shell:recent`, text([slug]));
  return storage;
}
/** Everything production wrote (`integ-games:v1:*`), as stored. */
const v1 = (storage: FakeStorage) => Object.fromEntries([...storage.map].filter(([key]) => key.startsWith(V1)).sort(([a], [b]) => (a < b ? -1 : 1)));
const gameValues = (storage: FakeStorage, slug: string) => { const prefix = valueKey(slug, ''); return Object.fromEntries([...storage.map].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key.slice(prefix.length), value])); };
const without = (values: Record<string, string>, keys: string[]) => Object.fromEntries(Object.entries(values).filter(([key]) => !keys.some((name) => key === name || key.endsWith(`:${name}`))));

type Units = Map<string, ProgressRecord>;
const byUnit = (records: readonly ProgressRecord[]): Units => new Map(records.map((record) => [record.unit, record]));
/** The save as the adapter reads it, on a storage nothing else has touched. */
function pureRecords(slug: string, save: OldSave): Units {
  const adapter = ADAPTERS[slug];
  const storage: GameStorage = { get: <T>(key: string, fallback: T) => (key in save.keys ? JSON.parse(text(save.keys[key])) as T : fallback), set() { throw new Error('toRecords wrote'); }, remove() { throw new Error('toRecords removed'); } };
  return byUnit(adapter ? adapter.toRecords(storage) : []);
}
/** What a device holds of a game: the adapter's reading of its save, and the shell's whole-game record. */
function held(d: Device, slug: string): Units {
  const adapter = ADAPTERS[slug], out = byUnit(adapter ? adapter.toRecords(d.tab.storage(slug)) : []);
  const whole = d.tab.store.readGame(slug).records.find((record) => record.unit === '');
  if (whole) out.set('', whole);
  return out;
}
const account = (world: World, slug: string): GameProgress | undefined => world.server.stored(ANN.id, slug);
const onAccount = (world: World, slug: string): Units => byUnit(account(world, slug)?.records ?? []);
/** The shell's best as the whole-game record production's `shell:best` becomes. */
const withShellBest = (units: Units, save: OldSave): Units => {
  const out = new Map(units);
  if (save.shellBest) out.set('', { unit: '', kind: 'game', status: 1, stars: 0, best: Math.round(save.shellBest), better: 'high', plays: 0, firstClearedAt: 0, updatedAt: 0 });
  return out;
};
/** Per unit: cleared if either cleared, the larger stars, the better best. */
function union(a: Units, b: Units): Units {
  const out = new Map(a);
  for (const [unit, record] of b) out.set(unit, out.has(unit) ? mergeRecord(out.get(unit)!, record) : record);
  return out;
}
const show = (record: ProgressRecord) => `status ${record.status}, stars ${record.stars}, best ${record.best ?? '-'}${record.best === undefined ? '' : ` (${record.better})`}, plays ${record.plays}`;
/**
 * Where `now` is worse than `old`: a unit gone, a lower status, fewer stars, a worse or lost best. With
 * `clearedOnly`, only the units `old` cleared are looked at (a game may gate what else it takes by its own rules).
 * With `earned`, a unit that was only seen or started, with no stars and no best, is not looked at: "the player
 * opened this level once" stays in the account's records and is not written into another device's save.
 */
function lowered(now: Units, old: Units, options: { clearedOnly?: boolean; plays?: boolean; earned?: boolean } = {}): string[] {
  const out: string[] = [];
  for (const before of old.values()) {
    if (options.clearedOnly && before.status !== 2) continue;
    if (options.earned && before.status !== 2 && before.stars === 0 && before.best === undefined) continue;
    const after = now.get(before.unit), name = before.unit === '' ? '(whole game)' : before.unit;
    if (!after) { out.push(`${name}: gone (was ${show(before)})`); continue; }
    const worse = after.status < before.status || after.stars < before.stars || (options.plays && after.plays < before.plays)
      || (before.best !== undefined && (after.best === undefined || after.better !== before.better || (before.better === 'low' ? after.best > before.best : after.best < before.best)));
    if (worse) out.push(`${name}: ${show(before)} → ${show(after)}`);
  }
  return out;
}
/** The values of an old save's fields that are not progress (language, sound, currencies), where the fixture lists them. */
function settingsLost(d: Device, slug: string, save: OldSave, moved?: (setting: Setting) => Setting | undefined): string[] {
  const out: string[] = [];
  for (const listed of save.expect?.settings ?? []) {
    const setting = moved ? moved(listed) : listed;
    if (!setting) continue;
    const raw = d.storage.getItem(valueKey(slug, setting.key));
    let value: Json | undefined = raw === null ? undefined : JSON.parse(raw) as Json;
    for (const step of setting.path) value = value !== null && typeof value === 'object' ? (value as Record<string, Json>)[step as string] : undefined;
    if (text(value ?? null) !== text(setting.value) || value === undefined) out.push(`${setting.key}${setting.path.map((step) => `.${step}`).join('')}: ${text(setting.value)} → ${value === undefined ? 'gone' : text(value)}`);
  }
  return out;
}
/** Shove Pond after its own migration: the settings that sat in `save` sit in `pond`; the name sits in `name`. */
const afterMount = (slug: string) => (setting: Setting): Setting | undefined => {
  if (setting.newBuild) return { key: setting.newBuild.key, path: setting.newBuild.path, value: setting.value };
  if (slug !== 'shove-pond' || setting.key !== 'save') return setting;
  if (setting.path.length === 0) return undefined;
  return setting.path[0] === 'name' ? { key: 'name', path: [], value: setting.value } : { ...setting, key: 'pond' };
};
/**
 * Device keys an adapter writes itself when it absorbs records. Pelican Bike's `legacyChain` says whether this
 * player's stages opened under the old chain rule; a merge with another device can settle it either way.
 */
const ADAPTER_OWNED: Record<string, string[]> = { 'pelican-bike': ['legacyChain'] };

const isDeviceKey = (slug: string, key: string) => key === 'seed' || (ADAPTERS[slug]?.deviceKeys ?? []).includes(key) || (slug === 'pad-pals' && key === 'button-maps') || (slug === 'ashfall' && key === 'ashfall-save-probe');
/** Text of this save that must never leave the device: what its device keys hold, and what the player typed. */
function privateTexts(slug: string, save: OldSave): string[] {
  const out: string[] = [];
  for (const [key, value] of Object.entries(save.keys)) {
    if (!isDeviceKey(slug, key)) continue;
    const raw = text(value);
    if (raw.length >= 12 && !(MOUNT[slug]?.moves ?? []).includes(key)) out.push(raw); // (a key the game itself moves to a synced key is not private as a whole)
    if (slug === 'shove-pond' && value && typeof value === 'object' && !Array.isArray(value) && typeof value.name === 'string' && value.name.trim()) out.push(value.name.trim());
    if (slug === 'shove-pond' && key === 'name' && typeof value === 'string') out.push(value);
  }
  return out;
}
/** Everything that left the devices or sits on the server, searched for device keys and private text. */
function leaks(world: World, slug: string, saves: OldSave[]): string[] {
  const out: string[] = [];
  const sent = world.calls.map((call) => call.body ?? '').join('\n') + '\n' + JSON.stringify([...world.server.games.values()].map((games) => [...games.entries()]));
  for (const save of saves) for (const secret of privateTexts(slug, save)) if (sent.includes(secret) || sent.includes(JSON.stringify(secret).slice(1, -1))) out.push(`left the device: ${secret.slice(0, 60)}`);
  const deviceKeys = new Set(saves.flatMap((save) => Object.keys(save.keys)).filter((key) => isDeviceKey(slug, key)));
  for (const key of [...(ADAPTERS[slug]?.deviceKeys ?? []), 'seed']) deviceKeys.add(key);
  for (const call of world.calls) {
    if (!call.body || call.path !== `/api/progress/${slug}`) continue;
    for (const key of Object.keys((JSON.parse(call.body) as GameProgress).keys)) if (deviceKeys.has(key)) out.push(`device key sent: ${key}`);
  }
  for (const key of Object.keys(account(world, slug)?.keys ?? {})) if (deviceKeys.has(key)) out.push(`device key on the account: ${key}`);
  if (slug === 'shove-pond') for (const key of Object.keys(account(world, slug)?.keys ?? {})) if (key !== 'pond') out.push(`Shove Pond key on the account: ${key}`);
  if (slug === 'pelican-bike' && /"ghost:/.test(sent)) out.push('a Pelican Bike ghost key left the device');
  return [...new Set(out)];
}
/** The device keys of a save are on the device exactly as they were. */
function deviceKeysTouched(d: Device, slug: string, save: OldSave, allowed: string[] = []): string[] {
  const out: string[] = [];
  for (const [key, value] of Object.entries(save.keys)) {
    if (!isDeviceKey(slug, key) || allowed.includes(key)) continue;
    const raw = d.storage.getItem(valueKey(slug, key));
    if (raw !== text(value)) out.push(`${key}: ${raw === null ? 'removed' : 'changed'}`);
  }
  return out;
}

/** Open the game as the shell does, let the game's own load-time migration run if it has one, and leave. */
async function visit(world: World, d: Device, slug: string, mount = true): Promise<void> {
  const opened = d.tab.sync.open(slug, ADAPTERS[slug]);
  await opened.ready();
  if (mount) MOUNT[slug]?.run(d.tab.storage(slug));
  opened.close();
  await world.advance(10_000);
}
/** Sign in (the page comes back from the login as a fresh load), then the background exchange with the account. */
async function signIn(world: World, d: Device): Promise<void> {
  d.reload();
  d.tab.signIn(ANN);
  await d.tab.sync.syncAll();
  await world.advance(10_000);
}
/** A later visit of a signed-in device: page load, background exchange, open the game, leave. */
async function comeBack(world: World, d: Device, slug: string): Promise<void> {
  d.reload();
  await d.tab.sync.syncAll();
  await world.advance(10_000);
  await visit(world, d, slug);
}
const quiet = (world: World, d: Device, slug: string): string[] => {
  const out: string[] = [];
  if (d.tab.store.isDirty(slug)) out.push('the device still has changes the account has not confirmed');
  const state = d.tab.sync.status().state;
  if (state !== 'saved' && state !== 'idle') out.push(`sync state is ${state}`);
  const refused = world.server.log.filter((entry) => entry.status >= 400 || entry.status === 0).map((entry) => `${entry.method} ${entry.path} → ${entry.status}`);
  return [...out, ...refused];
};
/** The account holds exactly this device's synced save keys (and none of its device keys). */
function keysOnAccount(world: World, d: Device, slug: string): string[] {
  const out: string[] = [], stored = account(world, slug)?.keys ?? {}, local = gameValues(d.storage, slug);
  for (const [key, raw] of Object.entries(local)) {
    if (isDeviceKey(slug, key)) { if (stored[key]) out.push(`${key}: a device key is on the account`); continue; }
    if (!stored[key] || stored[key].gone) out.push(`${key}: not on the account`);
    else if (stored[key].v !== raw) out.push(`${key}: the account holds another value`);
  }
  for (const key of Object.keys(stored)) if (!(key in local) && !stored[key].gone) out.push(`${key}: on the account but not on the device`);
  return out;
}
const run = (id: string, title: string, body: () => Promise<void>) => (KNOWN[id] ? it.fails : it)(KNOWN[id] ? `${title} [KNOWN PRODUCT ISSUE: ${KNOWN[id]}]` : title, body);

// ------------------------------------------------------------------------------------------------- coverage
describe('old saves: the table covers every game with an adapter, and a score game without one', () => {
  it('has a fixture for each of the 18 adapters and for Snake', () => {
    expect(Object.keys(ADAPTERS).sort()).toEqual(['ant-raid', 'arena', 'ashfall', 'block-drop', 'capital-quiz', 'frost-glide', 'fruit-merge', 'lantern-works', 'merge-2048', 'midnight-kitchen', 'pad-pals', 'pebble-putt', 'pelican-bike', 'plus-pals', 'shove-pond', 'tank-brawl-opus', 'tank-clash', 'tide-bell']);
    expect(FIXTURES.map((fixture) => fixture.slug)).toEqual([...Object.keys(ADAPTERS), PLAIN].sort());
    expect(ADAPTERS[PLAIN]).toBeUndefined();
  });
  it.each(FIXTURES)('$slug: a "few levels in" and a "far along" save, both real, the lesser one not a subset where the game allows', (fixture) => {
    expect(JSON.stringify(fixture.source).length, 'says where its saves come from').toBeGreaterThan(40);
    expect(Object.keys(fixture.saves)).toEqual(expect.arrayContaining(['few', 'full']));
    for (const save of Object.values(fixture.saves)) expect(Object.keys(save.keys).length).toBeGreaterThan(0);
    if (!ADAPTERS[fixture.slug]) return;
    const few = pureRecords(fixture.slug, fixture.saves.few), full = pureRecords(fixture.slug, fixture.saves.full);
    const cleared = (units: Units) => [...units.values()].filter((record) => record.status === 2).length;
    expect(cleared(full)).toBeGreaterThan(cleared(few));
    expect(cleared(few)).toBeGreaterThan(0);
  });
});

// ------------------------------------------------------------------------------------------- the scenarios
describe.each(FIXTURES)('old saves: $slug', (fixture) => {
  const slug = fixture.slug, adapter: ProgressAdapter | undefined = ADAPTERS[slug];
  const saves = Object.entries(fixture.saves).map(([name, save]) => ({ name, save }));
  const moves = MOUNT[slug]?.moves ?? [];

  describe.each(saves)('save "$name"', ({ name, save }) => {
    const before = pureRecords(slug, save), start = withShellBest(before, save);

    if (adapter) run(`${slug}/${name}/reads`, 'the adapter reads the whole old progress: every level the old game shows as cleared, with its stars and bests', async () => {
      for (const record of before.values()) expect(recordProblem(record), JSON.stringify(record)).toBeNull();
      const expected = save.expect ?? {};
      if (expected.cleared) expect([...before.values()].filter((record) => record.status === 2).map((record) => record.unit).sort()).toEqual([...expected.cleared].sort());
      const stars = Object.fromEntries(Object.keys(expected.stars ?? {}).map((unit) => [unit, before.get(unit)?.stars]));
      expect(stars).toEqual(expected.stars ?? {});
      const best = Object.fromEntries(Object.keys(expected.best ?? {}).map((unit) => [unit, before.get(unit)?.best]));
      expect(best).toEqual(expected.best ?? {});
      // (a fixture without `expect` would check nothing here)
      expect(expected.cleared, 'the fixture states what the save cleared').toBeDefined();
    });

    run(`${slug}/${name}/A`, 'A. signed out: the new build opens the game and nothing is changed, lost or sent', async () => {
      const world = createWorld(), storage = oldStorage(slug, save), original = v1(storage);
      const d = device(world, storage);
      expect(v1(storage), 'starting the new build rewrote a stored value').toEqual(original);
      await visit(world, d, slug, false);
      expect(v1(storage), 'opening the game (engine and adapter alone) rewrote a stored value').toEqual(original);
      expect(world.calls, 'a signed-out visitor makes no request').toEqual([]);
      expect(lowered(held(d, slug), start, { plays: true })).toEqual([]);
      expect(lowered(start, held(d, slug)), 'the save reads higher than before').toEqual([]);
      // The engine's own copy of the records holds the same, stamped as old: not "just played", and no sign-in hint.
      const local = d.tab.store.readGame(slug).records;
      expect(lowered(byUnit(local), start)).toEqual([]);
      expect(local.filter((record) => record.updatedAt !== OLD_TIME).map((record) => record.unit), 'old progress poses as just played').toEqual([]);
      expect(d.tab.sync.hintDue()).toBe(false);
      expect(settingsLost(d, slug, save)).toEqual([]);
      // A second visit, after a reload, is as quiet as the first.
      d.reload();
      await visit(world, d, slug, false);
      expect(v1(storage)).toEqual(original);
      // The game's own documented migration (when it mounts), and nothing else, may move keys.
      if (!MOUNT[slug]) return;
      await visit(world, d, slug);
      expect(without(v1(storage), moves)).toEqual(without(original, moves));
      expect(lowered(held(d, slug), start, { plays: true })).toEqual([]);
      expect(settingsLost(d, slug, save, afterMount(slug))).toEqual([]);
      expect(world.calls).toEqual([]);
    });

    run(`${slug}/${name}/B`, 'B. then signed in to an empty account: the device keeps everything and the account receives it', async () => {
      const world = createWorld(), storage = oldStorage(slug, save), original = v1(storage);
      const d = device(world, storage);
      await visit(world, d, slug, false);
      // Signing in: the background exchange alone (the game is not opened).
      await signIn(world, d);
      expect(v1(storage), 'signing in to an empty account rewrote a stored value').toEqual(original);
      expect(lowered(held(d, slug), start, { plays: true })).toEqual([]);
      expect(lowered(onAccount(world, slug), start), 'not on the account after signing in').toEqual([]);
      expect(lowered(start, onAccount(world, slug)), 'the account holds more than the save').toEqual([]);
      expect(keysOnAccount(world, d, slug)).toEqual([]);
      expect(leaks(world, slug, [save])).toEqual([]);
      expect(quiet(world, d, slug)).toEqual([]);
      // Old values go up with the old stamp, so a copy the account gets from a device that played since wins.
      expect(Object.entries(account(world, slug)?.keys ?? {}).filter(([, key]) => key.t !== OLD_TIME).map(([key]) => key)).toEqual([]);
      if (save.shellBest) expect(onAccount(world, slug).get('')).toMatchObject({ unit: '', kind: 'game', best: Math.round(save.shellBest), better: 'high' });
      // Then the game is opened (with its own load-time migration, if it has one) and left.
      await visit(world, d, slug);
      expect(without(v1(storage), moves), 'opening the game signed in rewrote a stored value').toEqual(without(original, moves));
      expect(lowered(held(d, slug), start, { plays: true })).toEqual([]);
      expect(lowered(onAccount(world, slug), start)).toEqual([]);
      expect(lowered(start, onAccount(world, slug)), 'the account holds more than the save').toEqual([]);
      expect(keysOnAccount(world, d, slug)).toEqual([]);
      expect(settingsLost(d, slug, save, afterMount(slug))).toEqual([]);
      expect(deviceKeysTouched(d, slug, save, moves)).toEqual([]);
      expect(leaks(world, slug, [save])).toEqual([]);
      expect(quiet(world, d, slug)).toEqual([]);
      // Coming back later changes nothing more, here or on the account.
      const settled = v1(storage), stored = JSON.stringify(account(world, slug));
      await comeBack(world, d, slug);
      expect(v1(storage)).toEqual(settled);
      expect(JSON.stringify(account(world, slug)), 'a visit with nothing new changed the account').toBe(stored);
    });

    run(`${slug}/${name}/C`, 'C. a second, empty device signs in to that account and gets the progress', async () => {
      const world = createWorld(), storage = oldStorage(slug, save), original = v1(storage);
      const first = device(world, storage);
      await visit(world, first, slug, false);
      await signIn(world, first);
      await visit(world, first, slug);
      const second = device(world);
      await signIn(world, second);
      await visit(world, second, slug);
      // Every level the save cleared is cleared on the second device, with stars and bests at least as good …
      expect(lowered(held(second, slug), start, { clearedOnly: true }), 'cleared on the first device, not on the second').toEqual([]);
      // … and so is everything else the adapter lists (modes, started levels, bests).
      expect(lowered(held(second, slug), start), 'held by the first device, not by the second').toEqual([]);
      expect(lowered(start, held(second, slug)), 'the second device holds more than the save').toEqual([]);
      // The synced keys arrived as they are on the account; device keys did not travel.
      const arrived = gameValues(second.storage, slug), stored = account(world, slug)?.keys ?? {};
      expect(Object.keys(stored).filter((key) => !stored[key].gone && arrived[key] !== stored[key].v), 'a key differs between the account and the second device').toEqual([]);
      expect(Object.keys(save.keys).filter((key) => isDeviceKey(slug, key) && !(ADAPTER_OWNED[slug] ?? []).includes(key) && key in arrived), 'a device key travelled').toEqual([]);
      if (!adapter) for (const [key, value] of Object.entries(save.keys)) if (!isDeviceKey(slug, key)) expect(arrived[key], key).toBe(text(value));
      if (save.shellBest) {
        expect(held(second, slug).get('')).toMatchObject({ kind: 'game', best: Math.round(save.shellBest), better: 'high' });
        expect(second.tab.store.summaries().find((summary) => summary.slug === slug)?.best, 'the best the home page shows on the second device').toBe(Math.round(save.shellBest));
      }
      expect(leaks(world, slug, [save])).toEqual([]);
      expect(quiet(world, second, slug)).toEqual([]);
      // The first device, back later, has lost nothing to the second one, and neither has the account.
      await comeBack(world, first, slug);
      expect(without(v1(storage), moves), 'the first device was rewritten by the second device\'s visit').toEqual(without(original, moves));
      expect(lowered(held(first, slug), start, { plays: true })).toEqual([]);
      expect(lowered(onAccount(world, slug), start)).toEqual([]);
      expect(settingsLost(first, slug, save, afterMount(slug))).toEqual([]);
      expect(deviceKeysTouched(first, slug, save, moves)).toEqual([]);
      expect(leaks(world, slug, [save])).toEqual([]);
      expect(quiet(world, first, slug)).toEqual([]);
    });
  });

  // D: the account already holds one old save (from another device); a device with a different one signs in.
  const pairs = [
    { more: 'full', less: 'few', title: 'the account holds the fuller save, a device with the lesser one signs in' },
    { more: 'few', less: 'full', title: 'the account holds the lesser save, a device with the fuller one signs in' },
    ...saves.filter(({ name }) => name !== 'few' && name !== 'full').map(({ name }) => ({ more: 'full', less: name, title: `the account holds the fuller save, a device with the "${name}" save signs in` }))
  ];
  describe.each(pairs)('D. $title', ({ more, less }) => {
    const onAccountFirst = fixture.saves[more], arriving = fixture.saves[less];
    const a = withShellBest(pureRecords(slug, onAccountFirst), onAccountFirst), b = withShellBest(pureRecords(slug, arriving), arriving), both = union(a, b);

    run(`${slug}/${more}+${less}/D`, 'both devices and the account end with the union; nothing is lowered on either side', async () => {
      const world = createWorld();
      const first = device(world, oldStorage(slug, onAccountFirst)), second = device(world, oldStorage(slug, arriving));
      await visit(world, first, slug, false);
      await signIn(world, first);
      await visit(world, first, slug);
      expect(lowered(onAccount(world, slug), a)).toEqual([]);
      // The second device played signed out on the new build first, as a returning player would.
      await visit(world, second, slug, false);
      await signIn(world, second);
      await visit(world, second, slug);
      expect(lowered(held(second, slug), b, { earned: true }), 'the arriving device lost something of its own').toEqual([]);
      expect(lowered(held(second, slug), a, { clearedOnly: true }), 'cleared on the account, not on the arriving device').toEqual([]);
      expect(lowered(held(second, slug), both, { earned: true }), 'the arriving device does not hold the union').toEqual([]);
      expect(lowered(onAccount(world, slug), both), 'the account does not hold the union').toEqual([]);
      expect(deviceKeysTouched(second, slug, arriving, [...moves, ...(ADAPTER_OWNED[slug] ?? [])])).toEqual([]);
      expect(quiet(world, second, slug)).toEqual([]);
      // The device that was there first comes back.
      await comeBack(world, first, slug);
      expect(lowered(held(first, slug), a, { earned: true }), 'the first device lost something of its own').toEqual([]);
      expect(lowered(held(first, slug), both, { earned: true }), 'the first device does not hold the union').toEqual([]);
      expect(lowered(onAccount(world, slug), both), 'the account lost part of the union').toEqual([]);
      expect(deviceKeysTouched(first, slug, onAccountFirst, [...moves, ...(ADAPTER_OWNED[slug] ?? [])])).toEqual([]);
      expect(quiet(world, first, slug)).toEqual([]);
      // And once more round: everything has settled on the same progress.
      await comeBack(world, second, slug);
      await comeBack(world, first, slug);
      expect(lowered(held(second, slug), both, { earned: true })).toEqual([]);
      expect(lowered(held(first, slug), both, { earned: true })).toEqual([]);
      expect(lowered(held(first, slug), held(second, slug), { earned: true }), 'the two devices differ').toEqual([]);
      expect(lowered(held(second, slug), held(first, slug), { earned: true }), 'the two devices differ').toEqual([]);
      const synced = (d: Device) => Object.fromEntries(Object.entries(gameValues(d.storage, slug)).filter(([key]) => !isDeviceKey(slug, key)));
      expect(synced(first), 'the two devices hold different synced keys').toEqual(synced(second));
      expect(keysOnAccount(world, first, slug)).toEqual([]);
      expect(leaks(world, slug, [onAccountFirst, arriving])).toEqual([]);
      const stored = JSON.stringify(account(world, slug)), values = [v1(first.storage), v1(second.storage)];
      await comeBack(world, second, slug);
      await comeBack(world, first, slug);
      expect(JSON.stringify(account(world, slug)), 'the devices keep changing the account').toBe(stored);
      expect([v1(first.storage), v1(second.storage)], 'the devices keep changing each other').toEqual(values);
    });

    // Beyond what was earned: levels only started, and how often each was played. Two old saves are equally old
    // (both carry the old stamp), so which copy of a save key survives is decided by comparing the texts; the
    // adapter then raises the survivor to the union of the records, but what only the other copy held is gone.
    if (adapter) run(`${slug}/${more}+${less}/D-own`, 'neither device loses what only its own save held: started levels and play counts', async () => {
      const world = createWorld();
      const first = device(world, oldStorage(slug, onAccountFirst)), second = device(world, oldStorage(slug, arriving));
      await signIn(world, first); await visit(world, first, slug);
      await signIn(world, second); await visit(world, second, slug);
      await comeBack(world, first, slug);
      expect([...lowered(held(first, slug), a, { plays: true }).map((line) => `first device: ${line}`), ...lowered(held(second, slug), b, { plays: true }).map((line) => `arriving device: ${line}`)]).toEqual([]);
    });

    // A score game without an adapter keeps its best in its own key: per key the newer copy wins, and two old
    // saves are equally old. The key the game shows as "BEST" must not go down on the device that had the higher one.
    if (!adapter) run(`${slug}/${more}+${less}/D-own-best`, 'a score game\'s own best key is not lowered on the device that held the higher one', async () => {
      const world = createWorld();
      const first = device(world, oldStorage(slug, onAccountFirst)), second = device(world, oldStorage(slug, arriving));
      await signIn(world, first); await visit(world, first, slug);
      await signIn(world, second); await visit(world, second, slug);
      await comeBack(world, first, slug);
      const problems: string[] = [];
      for (const [d, save] of [[first, onAccountFirst], [second, arriving]] as const) for (const [key, value] of Object.entries(save.keys)) {
        if (isDeviceKey(slug, key) || typeof value !== 'number') continue;
        const now = Number(JSON.parse(d.storage.getItem(valueKey(slug, key)) ?? 'null'));
        if (!(now >= value)) problems.push(`${key}: ${value} → ${now}`);
      }
      expect(problems).toEqual([]);
    });
  });
});
