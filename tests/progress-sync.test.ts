import { describe, expect, it } from 'vitest';
import type { ProgressAdapter } from '../src/core/game-types';
import { LIMITS, emptyGame, validateGame, type GameProgress, type ProgressRecord } from '../src/core/progress';
import { BACKOFF_MAX_MS, KEEPALIVE_BYTES, OLD_TIME, OPEN_WAIT_MS, ProgressStore, PUSH_DEBOUNCE_MS, SIGN_IN_PARALLEL, TOMBSTONE_MS, valueKey } from '../src/core/progress-sync';
import { storageFor } from '../src/core/services';
import { FakeStorage, createWorld, hopAdapter, savedStars } from './fixtures/progress-world';

const ANN = { id: 1, name: 'Ann' }, BEN = { id: 2, name: 'Ben' };
const VALUE = (slug: string, key: string) => `integ-games:v1:game:${slug}:${key}`;
const record = (unit: string, fields: Partial<ProgressRecord> = {}): ProgressRecord => ({ unit, kind: 'level', status: 2, stars: 3, plays: 1, firstClearedAt: 5, updatedAt: 5, ...fields });
const units = (game: { records: ProgressRecord[] } | undefined, kind = 'level') => (game?.records ?? []).filter((r) => r.kind === kind && r.status === 2).map((r) => r.unit).sort();

// ============================================================================================ the local store
describe('local store: stamps on every game write, values where they always were', () => {
  it('keeps values under the old keys, so old saves and direct readers keep working', () => {
    const storage = new FakeStorage(), store = new ProgressStore({ storage: () => storage, now: () => 1000 });
    const game = store.gameStorage('hop');
    game.set('save', { stars: { L1: 3 } });
    expect(storage.getItem(VALUE('hop', 'save'))).toBe('{"stars":{"L1":3}}');
    expect(valueKey('hop', 'save')).toBe(VALUE('hop', 'save'));
    expect(game.get('save', null)).toEqual({ stars: { L1: 3 } });
    expect(game.get('nothing', 7)).toBe(7);
    storage.setItem(VALUE('hop', 'bad'), '{not json');
    expect(game.get('bad', 'fallback')).toBe('fallback');
    expect(store.keysView('hop').save).toEqual({ t: 1000, v: '{"stars":{"L1":3}}' });
  });
  it('is what the shell hands every game (storageFor), with the same key naming', () => {
    storageFor('game:stamp-probe').set('k', 1);
    expect(localStorage.getItem(VALUE('stamp-probe', 'k'))).toBe('1');
    expect(localStorage.getItem('integ-games:ps1:t:stamp-probe:k')).toContain('"t"');
    storageFor('shell').set('probe', 1);
    expect(localStorage.getItem('integ-games:ps1:t:shell:probe')).toBeNull(); // only game scopes are stamped
    storageFor('game:stamp-probe').remove('k'); localStorage.removeItem('integ-games:v1:shell:probe');
  });
  it('never stamps or sends device keys: the shell\'s list, a game\'s own, and nothing they say comes in', () => {
    const storage = new FakeStorage(), store = new ProgressStore({ storage: () => storage, now: () => 1000 });
    store.gameStorage('hop').set('seed', 42);
    store.gameStorage('pad-pals').set('button-maps', { a: [1] });
    store.setDeviceKeys('hop', ['cache']);
    store.gameStorage('hop').set('cache', 'big');
    store.gameStorage('hop').set('save', 1);
    expect(Object.keys(store.keysView('hop'))).toEqual(['save']);
    expect(store.keysView('pad-pals')).toEqual({});
    expect(store.slugs()).toEqual(['hop']); // a game with device keys only holds no progress
    expect(storage.getItem(VALUE('hop', 'seed'))).toBe('42');
    const local = store.localGame('hop');
    store.applyFinal('hop', { ...local, keys: { ...local.keys, seed: { t: 9e12, v: '7' }, cache: { t: 9e12, gone: true } } }, local);
    expect(storage.getItem(VALUE('hop', 'seed'))).toBe('42');
    expect(storage.getItem(VALUE('hop', 'cache'))).toBe('"big"');
  });
  it('stamps what was already on the device once, with the fixed old time, and turns the shell\'s bests into records', () => {
    const storage = new FakeStorage();
    storage.setItem(VALUE('hop', 'save'), '{"stars":{"L1":2}}');
    storage.setItem(VALUE('snake', 'snake-best'), '120');
    storage.setItem(VALUE('hop', 'seed'), '5');
    storage.setItem('integ-games:v1:shell:best:snake', '120');
    storage.setItem('integ-games:v1:shell:best:hop', '0');
    let now = 5000;
    const store = new ProgressStore({ storage: () => storage, now: () => now });
    expect(store.keysView('hop').save.t).toBe(OLD_TIME); // even before the pass has run
    store.stampExisting();
    expect(store.meta().stamped).toBe(true);
    expect(store.keysView('hop')).toEqual({ save: { t: OLD_TIME, v: '{"stars":{"L1":2}}' } });
    expect(store.keysView('snake')['snake-best'].t).toBe(OLD_TIME);
    expect(store.readGame('snake').records).toEqual([{ unit: '', kind: 'game', status: 1, stars: 0, best: 120, better: 'high', plays: 0, firstClearedAt: 0, updatedAt: OLD_TIME }]);
    expect(store.readGame('hop').records).toEqual([]);
    expect(store.isDirty('hop')).toBe(false);
    // After the pass, a key that turns up without a stamp was written behind our back (an old tab): it is new.
    storage.setItem(VALUE('hop', 'late'), '1');
    now = 6000; store.stampExisting();
    expect(store.keysView('hop').late).toEqual({ t: 6000, v: '1' });
    expect(store.isDirty('hop')).toBe(true);
  });
  it('notices a value changed behind its back (digest mismatch) and treats it as written now', () => {
    const storage = new FakeStorage(); let now = 1000;
    const store = new ProgressStore({ storage: () => storage, now: () => now });
    store.gameStorage('hop').set('save', 1);
    storage.setItem(VALUE('hop', 'save'), '2'); // an old bundle in another tab
    now = 9000;
    expect(store.keysView('hop').save).toEqual({ t: 9000, v: '2' });
    expect(store.keysView('hop').save).toEqual({ t: 9000, v: '2' }); // and it stays that
  });
  it('does not move the stamp when the same value is written again', () => {
    const storage = new FakeStorage(); let now = 1000, writes = 0;
    const store = new ProgressStore({ storage: () => storage, now: () => now });
    store.onWrite(() => { writes += 1; });
    store.gameStorage('hop').set('save', { a: 1 });
    now = 2000; store.gameStorage('hop').set('save', { a: 1 });
    expect(store.keysView('hop').save.t).toBe(1000); expect(writes).toBe(1);
    store.gameStorage('hop').set('save', { a: 2 });
    expect(store.keysView('hop').save.t).toBe(2000); expect(writes).toBe(2);
  });
  it('a local write is always newer than what it replaces, even when the clock went backwards', () => {
    const storage = new FakeStorage(); let now = 50_000;
    const store = new ProgressStore({ storage: () => storage, now: () => now });
    store.gameStorage('hop').set('save', 1);
    now = 10; store.gameStorage('hop').set('save', 2);
    expect(store.keysView('hop').save).toEqual({ t: 50_001, v: '2' });
    store.gameStorage('hop').remove('save');
    expect(store.keysView('hop').save).toEqual({ t: 50_002, gone: true });
  });
  it('remembers a removal as a tombstone, not one for a key that was never there, and forgets it after 90 days', () => {
    const storage = new FakeStorage(); let now = 1_000_000_000_000;
    const store = new ProgressStore({ storage: () => storage, now: () => now });
    const game = store.gameStorage('hop');
    game.remove('never');
    expect(store.keysView('hop')).toEqual({});
    game.set('run', { x: 1 }); now += 10; game.remove('run');
    expect(store.keysView('hop')).toEqual({ run: { t: 1_000_000_000_010, gone: true } });
    expect(storage.getItem(VALUE('hop', 'run'))).toBeNull();
    game.set('other', undefined as unknown as number); // JSON has no undefined: the key is simply absent
    expect(storage.getItem(VALUE('hop', 'other'))).toBeNull();
    now += TOMBSTONE_MS + 1;
    expect(store.keysView('hop')).toEqual({});
  });
  it('a value that vanished without remove() is never reported as removed', () => {
    const storage = new FakeStorage(), store = new ProgressStore({ storage: () => storage, now: () => 1000 });
    store.gameStorage('hop').set('save', 1);
    storage.removeItem(VALUE('hop', 'save'));
    expect(store.keysView('hop')).toEqual({});
  });
  it('storage full: the write does not happen, the old value and its stamp stay, nothing throws', () => {
    const storage = new FakeStorage(); let now = 1000;
    const store = new ProgressStore({ storage: () => storage, now: () => now });
    const game = store.gameStorage('hop');
    game.set('save', { stars: { L1: 1 } });
    storage.quota = storage.used() + 10;
    now = 2000;
    expect(() => game.set('save', { stars: { L1: 1, L2: 2, L3: 3, L4: 3, L5: 3 }, theme: 'a much longer value' })).not.toThrow();
    expect(game.get('save', null)).toEqual({ stars: { L1: 1 } });
    expect(store.keysView('hop').save).toEqual({ t: 1000, v: '{"stars":{"L1":1}}' });
    // room for the value but not for its stamp: the value is noticed at the next reading
    storage.quota = Infinity; game.set('save', 5);
    expect(store.keysView('hop').save.v).toBe('5');
  });
  it('private mode (localStorage throws on every access): games get fallbacks, nothing throws, nothing syncs', async () => {
    const world = createWorld(), storage = new FakeStorage();
    storage.broken = true;
    const tab = world.device(storage).tab();
    const game = tab.storage('hop');
    expect(() => { game.set('save', 1); game.remove('save'); }).not.toThrow();
    expect(game.get('save', 'fallback')).toBe('fallback');
    expect(tab.store.slugs()).toEqual([]); expect(tab.store.summaries()).toEqual([]);
    tab.signIn(ANN);
    const played = await tab.play();
    played.clear('L1'); played.leave();
    await world.advance(10_000);
    tab.sync.noteScore('hop', 5); tab.sync.resetProgress('hop');
    expect(await tab.sync.forgetGame('hop')).toBe(false);
    expect(world.puts()).toEqual([]);
    expect(tab.sync.status().state).toBe('stale'); // signed in, but this browser cannot hold whose data it is
  });
  it('a damaged local store reads as defaults; the saves themselves are untouched and their levels come back', async () => {
    const world = createWorld(), device = world.device(), tab = device.tab();
    const played = await tab.play(); played.clear('L1'); played.clear('L2', 2); played.leave();
    for (const key of [...device.storage.map.keys()]) if (key.startsWith('integ-games:ps1:')) device.storage.map.set(key, '{{{ not json');
    const fresh = device.tab();
    expect(fresh.store.meta()).toEqual({ stamped: true, owner: null, hint: 0 }); // (the pass ran again and stamped what had no readable stamp)
    expect(fresh.store.readGame('hop')).toMatchObject({ epoch: 0, records: [] });
    expect(savedStars(fresh.storage('hop'))).toEqual({ L1: 3, L2: 2 });
    const again = await fresh.play();
    expect(again.cleared).toEqual(['L1', 'L2']);
    expect(units(fresh.store.readGame('hop'))).toEqual(['L1', 'L2']);
    // partly valid data keeps its valid part
    device.storage.map.set('integ-games:ps1:g:hop', JSON.stringify({ epoch: 'x', records: [record('L3'), { unit: 'bad unit' }, 7], resume: { unit: 5 }, serverAt: 'no' }));
    expect(fresh.store.readGame('hop')).toEqual({ epoch: 0, records: [record('L3')], serverAt: 0, syncedAt: 0, derived: false });
  });
});

// ================================================================================================== guests
describe('a guest (never signed in)', () => {
  it('gets records, a "continue" point and the whole-game record from local play, with no request at all', async () => {
    const world = createWorld(), tab = world.device().tab();
    const game = await tab.play();
    tab.sync.noteStarted('hop');
    game.clear('L1', 2);
    tab.sync.noteScore('hop', 2); tab.sync.noteComplete('hop', 0.2); tab.sync.noteEnd('hop');
    await world.advance(PUSH_DEBOUNCE_MS + 1);
    const local = tab.store.readGame('hop');
    expect(local.records.find((r) => r.unit === 'L1')).toMatchObject({ kind: 'level', status: 2, stars: 2, plays: 1, firstClearedAt: world.now - 1, updatedAt: world.now - 1 });
    expect(local.records.find((r) => r.unit === '')).toMatchObject({ kind: 'game', status: 1, best: 2, better: 'high', plays: 1 });
    expect(local.resume?.unit).toBe('L2');
    expect(tab.store.summaries()).toEqual([expect.objectContaining({ slug: 'hop', cleared: 1, units: 1, stars: 2, lastUnit: 'L2', best: 2 })]);
    game.leave();
    await world.advance(60_000);
    expect(world.calls).toEqual([]);
    expect(tab.sync.status().state).toBe('local');
  });
  it('the whole-game record: best is the highest score, plays count round ends, cleared only on reportComplete(1)', async () => {
    const world = createWorld(), tab = world.device().tab({});
    await tab.play('snake');
    tab.sync.noteScore('snake', 40); tab.sync.noteScore('snake', 25); tab.sync.noteScore('snake', NaN);
    tab.sync.noteEnd('snake'); tab.sync.noteEnd('snake');
    tab.sync.noteComplete('snake', 3); tab.sync.noteComplete('snake');
    expect(tab.store.readGame('snake').records).toEqual([expect.objectContaining({ unit: '', status: 1, best: 40, plays: 2, firstClearedAt: 0 })]);
    world.now += 500;
    tab.sync.noteComplete('snake', 1);
    expect(tab.store.readGame('snake').records[0]).toMatchObject({ status: 2, firstClearedAt: world.now, updatedAt: world.now });
    tab.sync.noteScore('elsewhere', 9); // a game that is not open is not touched
    expect(tab.store.slugs()).toEqual(['snake']);
  });
  it('is told once, after the first level ever cleared, that signing in keeps it; old saves read for the first time do not count', async () => {
    const world = createWorld(), device = world.device();
    device.storage.setItem(VALUE('hop', 'save'), '{"stars":{"L1":3}}'); // cleared long before sync existed
    const tab = device.tab();
    let hints = 0; tab.sync.onHint(() => { hints += 1; });
    const game = await tab.play();
    await world.advance(PUSH_DEBOUNCE_MS + 1);
    expect(tab.store.readGame('hop').records[0]).toMatchObject({ unit: 'L1', updatedAt: OLD_TIME, firstClearedAt: OLD_TIME });
    expect(hints).toBe(0); expect(tab.sync.hintDue()).toBe(false);
    game.clear('L2');
    await world.advance(PUSH_DEBOUNCE_MS + 1);
    expect(hints).toBe(1); expect(tab.sync.hintDue()).toBe(true);
    tab.sync.hintShown();
    game.clear('L3');
    await world.advance(PUSH_DEBOUNCE_MS + 1);
    expect(hints).toBe(1); expect(tab.sync.hintDue()).toBe(false);
    expect(device.tab().sync.hintDue()).toBe(false); // remembered on the device
  });
  it('no hint for someone who is signed in', async () => {
    const world = createWorld(), tab = world.device().tab();
    tab.signIn(ANN);
    const game = await tab.play(); game.clear('L1');
    await world.advance(PUSH_DEBOUNCE_MS + 1);
    expect(tab.sync.hintDue()).toBe(false);
  });
});

// ============================================================================================ opening a game
describe('opening a game while signed in', () => {
  async function accountWith(world: ReturnType<typeof createWorld>, stars: Record<string, number>, theme = 'night') {
    const other = world.device().tab(); other.signIn(ANN);
    const game = await other.play();
    for (const [id, n] of Object.entries(stars)) game.clear(id, n);
    game.theme(theme); game.leave();
    await world.advance(1);
    world.calls.length = 0;
    return other;
  }
  it('exchanges before mount: the game starts with the account\'s levels, stars, settings and "continue" point', async () => {
    const world = createWorld();
    await accountWith(world, { L1: 3, L2: 2 });
    await world.advance(60_000);
    const tab = world.device().tab(); tab.signIn(ANN);
    const game = await tab.play();
    expect(world.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /api/progress/hop']); // nothing local to send: a plain read
    expect(game.save).toEqual({ stars: { L1: 3, L2: 2 }, theme: 'night' });
    expect(tab.store.readGame('hop').resume?.unit).toBe('L3');
    expect(tab.sync.status().state).toBe('saved');
  });
  it('merges both ways: a stale save key can never lower progress, and what only this device had reaches the account', async () => {
    const world = createWorld();
    const tab = world.device().tab();
    const offline = await tab.play(); offline.clear('L4', 1); offline.clear('L1', 1); offline.leave(); // as a guest, earlier
    await world.advance(60_000);
    await accountWith(world, { L1: 3, L2: 2 }); // the account's save key is newer and knows nothing of L4
    tab.signIn(ANN);
    const game = await tab.play();
    expect(game.save).toEqual({ stars: { L1: 3, L2: 2, L4: 1 }, theme: 'night' });
    await world.advance(PUSH_DEBOUNCE_MS + 1);
    expect(units(world.server.stored(ANN.id, 'hop'))).toEqual(['L1', 'L2', 'L4']);
    expect(JSON.parse(world.server.stored(ANN.id, 'hop')!.keys.save.v!)).toEqual({ stars: { L1: 3, L2: 2, L4: 1 }, theme: 'night' }); // the raised save was sent once more
    const before = world.puts('hop').length;
    await world.advance(60_000);
    expect(world.puts('hop').length).toBe(before); // and then it is quiet
  });
  it('waits at most 2.5 s: then mounts with local data, and the late merge is NOT applied under the running game', async () => {
    const world = createWorld();
    await accountWith(world, { L1: 3, L2: 3, L3: 3 });
    const tab = world.device().tab();
    const local = await tab.play(); local.clear('L1', 1); local.leave(); // as a guest, before signing in
    tab.signIn(ANN);
    world.held = true;
    const opened = tab.sync.open('hop', hopAdapter);
    let mounted = false;
    void opened.ready().then(() => { mounted = true; });
    await world.advance(OPEN_WAIT_MS - 1);
    expect(mounted).toBe(false);
    await world.advance(1);
    expect(mounted).toBe(true);
    const running = savedStars(tab.storage('hop'));
    await world.release(); // the answer arrives under the running game
    expect(savedStars(tab.storage('hop'))).toEqual(running);
    expect(tab.store.pending('hop')).toBeDefined();
    expect(units(tab.store.readGame('hop'))).toEqual(['L1']);
    // The game plays on and saves its own copy; nothing of the merge is lost for that.
    tab.storage('hop').set('save', { stars: { L1: 3, L4: 2 } });
    await world.advance(PUSH_DEBOUNCE_MS + 1);
    opened.close(); await world.advance(1);
    // Next open: the kept merge is applied before mount, even with no network at all.
    world.down = true;
    const next = await tab.play();
    expect(next.save.stars).toEqual({ L1: 3, L2: 3, L3: 3, L4: 2 });
    expect(tab.store.pending('hop')).toBeUndefined();
  });
  it('offline or a dead server: mounts at once with local data and says so', async () => {
    const world = createWorld(), tab = world.device().tab(); tab.signIn(ANN);
    world.down = true;
    const game = await tab.play();
    expect(game.save.stars).toEqual({});
    expect(tab.sync.status().state).toBe('offline');
    const hung = createWorld(), other = hung.device().tab(); other.signIn(ANN);
    hung.hung = true;
    let mounted = false;
    void other.sync.open('hop', hopAdapter).ready().then(() => { mounted = true; });
    await hung.advance(OPEN_WAIT_MS);
    expect(mounted).toBe(true);
  });
  it('a start gate: the exchange runs while the player looks at the start button, and the wait counts from the open', async () => {
    const world = createWorld();
    await accountWith(world, { L1: 3 });
    const tab = world.device().tab(); tab.signIn(ANN);
    const opened = tab.sync.open('hop', hopAdapter);
    await world.advance(10_000); // the player has not tapped yet; the answer may be applied: nothing is running
    expect(savedStars(tab.storage('hop'))).toEqual({ L1: 3 });
    let mounted = false;
    void opened.ready().then(() => { mounted = true; });
    await world.settle();
    expect(mounted).toBe(true);
  });
  it('an adapter that throws stops nothing', async () => {
    const world = createWorld();
    const broken: ProgressAdapter = { toRecords() { throw new Error('boom'); }, absorb() { throw new Error('boom'); }, resumeUnit() { throw new Error('boom'); } };
    const tab = world.device().tab({ hop: broken }); tab.signIn(ANN);
    const opened = tab.sync.open('hop', broken);
    await expect(opened.ready()).resolves.toBeUndefined();
    tab.storage('hop').set('save', 1);
    await world.advance(PUSH_DEBOUNCE_MS + 1);
    opened.close(); await world.advance(1);
    expect(world.server.stored(ANN.id, 'hop')!.keys.save.v).toBe('1');
  });
  it('an adapter that writes every time it absorbs does not make the client push for ever', async () => {
    const world = createWorld();
    let n = 0;
    const restless: ProgressAdapter = { toRecords: () => [], absorb(storage) { n += 1; storage.set('save', { n }); } };
    const tab = world.device().tab({ hop: restless }); tab.signIn(ANN);
    tab.storage('hop').set('save', { n: 0 });
    await tab.sync.syncAll();
    await world.advance(120_000);
    expect(world.puts('hop').length).toBeLessThanOrEqual(2);
  });
});

// ================================================================================================= pushing
describe('while playing', () => {
  it('pushes 3 s after the last write, once for a burst, and nothing when nothing changed', async () => {
    const world = createWorld(), tab = world.device().tab(); tab.signIn(ANN);
    const game = await tab.play();
    world.calls.length = 0;
    game.clear('L1'); await world.advance(2000);
    game.clear('L2'); await world.advance(2000);
    game.theme('day');
    expect(world.puts()).toEqual([]);
    await world.advance(PUSH_DEBOUNCE_MS - 1); expect(world.puts()).toEqual([]);
    await world.advance(1);
    expect(world.puts('hop').length).toBe(1);
    expect(units(world.server.stored(ANN.id, 'hop'))).toEqual(['L1', 'L2']);
    game.theme('day'); // the same value again
    await world.advance(60_000);
    expect(world.puts('hop').length).toBe(1);
    expect(tab.store.isDirty('hop')).toBe(false);
    expect(validateGame(JSON.parse(world.puts('hop')[0].body!))).toEqual({ ok: true });
  });
  it('a record change alone (a score, a round end) is pushed too', async () => {
    const world = createWorld(), tab = world.device().tab({}); tab.signIn(ANN);
    await tab.play('snake');
    tab.sync.noteScore('snake', 77); tab.sync.noteEnd('snake');
    await world.advance(PUSH_DEBOUNCE_MS + 1);
    expect(world.server.stored(ANN.id, 'snake')!.records).toEqual([expect.objectContaining({ unit: '', kind: 'game', best: 77, plays: 1 })]);
  });
  it('page hidden or closed: pushes at once with keepalive (when the body is small enough for it)', async () => {
    const world = createWorld(), tab = world.device().tab(); tab.signIn(ANN);
    const game = await tab.play();
    world.calls.length = 0;
    game.clear('L1');
    tab.sync.flush(true);
    await world.settle();
    expect(world.puts('hop').map((c) => c.keepalive)).toEqual([true]);
    expect(units(world.server.stored(ANN.id, 'hop'))).toEqual(['L1']);
    tab.sync.flush(true); await world.settle();
    expect(world.puts('hop').length).toBe(1); // nothing new to send
    tab.storage('hop').set('blob', 'x'.repeat(KEEPALIVE_BYTES));
    tab.sync.flush(true); await world.settle();
    expect(world.puts('hop')[1].keepalive).toBe(false); // too big for a keepalive request: sent the ordinary way
  });
  it('leaving the game pushes; an answer that arrives after leaving is applied (nothing is running any more)', async () => {
    const world = createWorld();
    const tab = world.device().tab(); tab.signIn(ANN);
    const game = await tab.play(); // opened before the other device played: knows nothing of L5
    const other = world.device().tab(); other.signIn(ANN);
    const theirs = await other.play(); theirs.clear('L5', 2); theirs.leave(); await world.advance(1);
    game.clear('L1');
    world.held = true; world.calls.length = 0;
    game.leave(); await world.settle();
    expect(world.puts('hop').length).toBe(1);
    expect(savedStars(tab.storage('hop'))).toEqual({ L1: 3 });
    await world.release();
    expect(savedStars(tab.storage('hop'))).toEqual({ L1: 3, L5: 2 });
    expect(tab.store.pending('hop')).toBeUndefined();
  });
  it('left and opened again while the push is in flight: the answer lands before the new mount, or is kept; never under it', async () => {
    const world = createWorld();
    const tab = world.device().tab(); tab.signIn(ANN);
    const game = await tab.play();
    const other = world.device().tab(); other.signIn(ANN);
    const theirs = await other.play(); theirs.clear('L5', 2); theirs.leave(); await world.advance(1);
    game.clear('L1');
    world.held = true;
    game.leave(); await world.settle();
    const opened = tab.sync.open('hop', hopAdapter);
    let mounted = false; void opened.ready().then(() => { mounted = true; });
    await world.advance(OPEN_WAIT_MS);
    expect(mounted).toBe(true);
    const atMount = savedStars(tab.storage('hop'));
    await world.release(); await world.advance(1);
    expect(savedStars(tab.storage('hop'))).toEqual(atMount);
    opened.close(); await world.advance(1);
    expect((await tab.play()).save.stars).toEqual({ L1: 3, L5: 2 });
  });
});

// ============================================================================================ two devices
describe('two devices, one account', () => {
  it('both play offline, both keep everything: levels union, best stars win', async () => {
    const world = createWorld();
    const a = world.device().tab(), b = world.device().tab();
    a.signIn(ANN); b.signIn(ANN);
    world.down = true;
    const onA = await a.play(), onB = await b.play();
    onA.clear('L1', 1); onA.clear('L2', 3); await world.advance(5000);
    onB.clear('L1', 3); onB.clear('L3', 2); onB.theme('b-theme'); await world.advance(5000);
    onA.leave(); onB.leave();
    world.down = false;
    await world.advance(BACKOFF_MAX_MS);
    await a.sync.syncAll(); await b.sync.syncAll(); await a.sync.syncAll(); await world.advance(1);
    for (const tab of [a, b]) {
      const game = await tab.play();
      expect(game.save).toEqual({ stars: { L1: 3, L2: 3, L3: 2 }, theme: 'b-theme' });
      game.leave();
    }
    expect(units(world.server.stored(ANN.id, 'hop'))).toEqual(['L1', 'L2', 'L3']);
  });
  it('a reset on one device empties the other at its next sync, and is not undone by the other\'s older progress', async () => {
    const world = createWorld();
    const a = world.device().tab(), b = world.device().tab();
    a.signIn(ANN); b.signIn(ANN);
    const onA = await a.play(); onA.clear('L1'); onA.clear('L2'); onA.theme('kept'); onA.leave(); await world.advance(1);
    const onB = await b.play(); expect(onB.cleared).toEqual(['L1', 'L2']);
    onB.leave(); await world.advance(1000);
    b.storage('hop').set('extra', 'only on b'); // written after the last push: the account never saw it
    // the game's own reset on A: resetProgress first, then the game clears its keys and keeps its settings
    const again = await a.play();
    a.sync.noteScore('hop', 6);
    a.sync.resetProgress('hop');
    again.save = { stars: {}, theme: 'kept' }; a.storage('hop').set('save', again.save);
    await world.advance(1000);
    expect(world.server.stored(ANN.id, 'hop')).toMatchObject({ epoch: 1, records: [] });
    expect(a.store.readGame('hop')).toMatchObject({ epoch: 1, records: [] });
    expect(a.store.shellBest('hop')).toBe(0);
    again.leave();
    const reopened = await b.play();
    expect(reopened.save).toEqual({ stars: {}, theme: 'kept' });
    expect(b.store.readGame('hop')).toMatchObject({ epoch: 1, records: [] });
    expect(b.storage('hop').get('extra', null)).toBeNull(); // the larger epoch replaced everything, keys too
    reopened.clear('L1', 1); reopened.leave(); await world.advance(1);
    expect((await a.play()).save.stars).toEqual({ L1: 1 }); // and play goes on from the new epoch
  });
  it('a device that was away during a reset loses what it played before syncing: the larger epoch wins entirely', async () => {
    const world = createWorld();
    const a = world.device().tab(), b = world.device().tab();
    a.signIn(ANN); b.signIn(ANN);
    world.down = true;
    const onB = await b.play(); onB.clear('L4'); onB.leave();
    world.down = false;
    const onA = await a.play(); a.sync.resetProgress('hop'); a.storage('hop').set('save', { stars: {} }); await world.advance(1000); onA.leave();
    b.storage('hop').set('cache', 'device state stays');
    expect((await b.play()).save.stars).toEqual({});
    expect(b.storage('hop').get('cache', null)).toBe('device state stays');
  });
  it('a reset that storage had no room to record is not forgotten', async () => {
    const world = createWorld(), device = world.device(), tab = device.tab(); tab.signIn(ANN);
    const game = await tab.play(); game.clear('L1'); game.theme('x'.repeat(200)); await world.advance(PUSH_DEBOUNCE_MS + 1);
    device.storage.quota = device.storage.used() - 30;
    tab.sync.resetProgress('hop');
    game.save = { stars: {} }; tab.storage('hop').set('save', game.save); // the game clears its keys: room again
    device.storage.quota = Infinity;
    await world.advance(1000);
    expect(tab.store.readGame('hop')).toMatchObject({ epoch: 1, records: [] });
    expect(world.server.stored(ANN.id, 'hop')).toMatchObject({ epoch: 1, records: [] });
  });
});

// ================================================================================================ accounts
describe('signing in, out, and a second account', () => {
  async function guestPlays(tab: ReturnType<ReturnType<ReturnType<typeof createWorld>['device']>['tab']>, slugs: string[]) {
    for (const slug of slugs) { tab.storage(slug).set(`${slug}-best`, 10); }
    const game = await tab.play(); game.clear('L1', 2); game.leave();
  }
  it('the first sign-in merges the guest data into the account: every game with local data is pushed, a few at a time', async () => {
    const world = createWorld(), tab = world.device().tab();
    await guestPlays(tab, ['snake', 'mines', 'flap', 'knife', 'stack', 'drive', 'runner']);
    const theirs = world.device().tab(); theirs.signIn(ANN);
    const earlier = await theirs.play(); earlier.clear('L3', 1); earlier.leave(); await world.advance(1);
    world.calls.length = 0; world.maxInFlight = 0;
    tab.signIn(ANN);
    expect(world.calls).toEqual([]); // setUser itself only touches localStorage
    world.held = true;
    const all = tab.sync.syncAll();
    await world.settle(); await world.release();
    for (let i = 0; i < 10; i += 1) { world.held = true; await world.settle(); await world.release(); }
    await all;
    expect(world.calls[0]).toMatchObject({ method: 'GET', path: '/api/progress' });
    expect([...new Set(world.puts().map((c) => c.path.replace('/api/progress/', '')))].sort()).toEqual(['drive', 'flap', 'hop', 'knife', 'mines', 'runner', 'snake', 'stack']);
    expect(world.maxInFlight).toBeLessThanOrEqual(SIGN_IN_PARALLEL);
    expect(units(world.server.stored(ANN.id, 'hop'))).toEqual(['L1', 'L3']);
    expect(savedStars(tab.storage('hop'))).toEqual({ L1: 2, L3: 1 }); // and the account's side came back, through the adapter
    world.calls.length = 0;
    await tab.sync.syncAll();
    expect(world.calls.map((c) => c.method)).toEqual(['GET']); // nothing changed since: one request, no pushes
  });
  it('a later page load fetches only what changed in the account', async () => {
    const world = createWorld(), device = world.device(), tab = device.tab();
    await guestPlays(tab, ['snake']); tab.signIn(ANN); await tab.sync.syncAll();
    const other = world.device().tab({}); other.signIn(ANN);
    await other.play('mines'); other.sync.noteScore('mines', 9); await world.advance(PUSH_DEBOUNCE_MS + 1);
    world.calls.length = 0;
    const reloaded = device.tab(); reloaded.sync.setUser(ANN);
    await reloaded.sync.syncAll();
    expect(world.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /api/progress', 'GET /api/progress/mines']);
    expect(reloaded.store.summaries().find((s) => s.slug === 'mines')).toMatchObject({ best: 9 });
  });
  it('signing out keeps everything on the device and stops all requests; signing in again carries on', async () => {
    const world = createWorld(), tab = world.device().tab(); tab.signIn(ANN);
    const game = await tab.play(); game.clear('L1'); await world.advance(PUSH_DEBOUNCE_MS + 1); game.leave();
    tab.signOut();
    world.calls.length = 0;
    const guest = await tab.play(); expect(guest.cleared).toEqual(['L1']);
    guest.clear('L2'); guest.leave();
    await world.advance(600_000);
    expect(world.calls).toEqual([]);
    expect(tab.sync.status().state).toBe('local');
    tab.signIn(ANN); await tab.sync.syncAll();
    expect(units(world.server.stored(ANN.id, 'hop'))).toEqual(['L1', 'L2']);
  });
  it('signing out in the middle of a push: the late answer changes nothing', async () => {
    const world = createWorld();
    const tab = world.device().tab(); tab.signIn(ANN);
    const game = await tab.play();
    const other = world.device().tab(); other.signIn(ANN);
    const theirs = await other.play(); theirs.clear('L5'); theirs.leave(); await world.advance(1);
    game.clear('L1');
    world.held = true;
    game.leave(); await world.settle();
    tab.signOut();
    const snapshot = JSON.stringify([...tab.store.allKeys().sort().map((key) => [key, tab.store.read(key)])]);
    await world.release(); await world.advance(60_000);
    expect(JSON.stringify([...tab.store.allKeys().sort().map((key) => [key, tab.store.read(key)])])).toBe(snapshot);
    expect(savedStars(tab.storage('hop'))).toEqual({ L1: 3 });
    expect(tab.store.isDirty('hop')).toBe(true); // still to be confirmed, for when Ann signs in again
  });
  it('a different account on the same browser: the first account\'s data is set aside, never merged; it comes back for its owner', async () => {
    const world = createWorld(), device = world.device(), tab = device.tab();
    tab.signIn(ANN);
    const ann = await tab.play(); ann.clear('L1'); ann.clear('L2'); await world.advance(PUSH_DEBOUNCE_MS + 1);
    world.down = true; ann.clear('L3'); ann.leave(); await world.advance(1); world.down = false; // L3 never reached the account
    tab.storage('hop').set('cache', 'device'); tab.storage('hop').set('seed', 9);
    tab.signOut();
    // Ben's account has its own progress from elsewhere
    const bens = world.device().tab(); bens.signIn(BEN);
    const elsewhere = await bens.play(); elsewhere.clear('L5', 1); elsewhere.leave(); await world.advance(1);
    world.calls.length = 0;
    tab.signIn(BEN);
    expect(tab.store.summaries()).toEqual([]);
    expect(tab.storage('hop').get('save', null)).toBeNull();
    // What the game kept on the device for Ann (never sent) is Ann's: it does not wait there for Ben. The machine's own keys stay.
    expect(tab.storage('hop').get('cache', null)).toBeNull();
    expect(tab.storage('hop').get('seed', null)).toBe(9);
    await tab.sync.syncAll();
    const ben = await tab.play();
    expect(ben.save.stars).toEqual({ L5: 1 });
    tab.storage('hop').set('cache', 'bens');
    ben.clear('L4', 2); ben.leave(); await world.advance(1);
    expect(units(world.server.stored(BEN.id, 'hop'))).toEqual(['L4', 'L5']);
    expect(world.calls.every((call) => call.token === 'mock-2')).toBe(true);
    for (const call of world.puts()) { expect(call.body).not.toContain('L2'); expect(call.body).not.toContain('L3'); }
    expect(units(world.server.stored(ANN.id, 'hop'))).toEqual(['L1', 'L2']);
    // Ann again: her set-aside copy (with the unsynced L3) merged with her account; none of Ben's
    tab.signOut(); tab.signIn(ANN);
    expect(savedStars(tab.storage('hop'))).toEqual({ L1: 3, L2: 3, L3: 3 });
    expect(tab.storage('hop').get('cache', null)).toBe('device');
    await tab.sync.syncAll();
    expect(units(world.server.stored(ANN.id, 'hop'))).toEqual(['L1', 'L2', 'L3']);
    for (const call of world.calls) expect(call.body ?? '').not.toContain('cache');
    expect((await tab.play()).save.stars).toEqual({ L1: 3, L2: 3, L3: 3 });
    // and Ben's is set aside in turn, intact
    tab.sync.open('hop', hopAdapter).close();
    tab.signOut(); tab.signIn(BEN);
    expect(savedStars(tab.storage('hop'))).toEqual({ L4: 2, L5: 1 });
    expect(tab.storage('hop').get('cache', null)).toBe('bens');
    expect(tab.storage('hop').get('seed', null)).toBe(9);
  });
  it('after signing out the data still belongs to that account: a guest playing on does not hand it to the next account', async () => {
    const world = createWorld(), tab = world.device().tab();
    tab.signIn(ANN);
    const ann = await tab.play(); ann.clear('L1'); ann.leave(); await world.advance(1);
    tab.signOut();
    const guest = await tab.play(); guest.clear('L2'); guest.leave();
    tab.signIn(BEN); await tab.sync.syncAll();
    expect(world.server.stored(BEN.id, 'hop')).toBeUndefined();
    expect(tab.store.summaries()).toEqual([]);
    tab.signOut(); tab.signIn(ANN); await tab.sync.syncAll();
    expect(units(world.server.stored(ANN.id, 'hop'))).toEqual(['L1', 'L2']);
  });
  it('no room to set an account\'s data aside: synced games are let go, unsynced ones kept; if even that fails nothing moves and nothing is merged', async () => {
    const world = createWorld(), device = world.device(), tab = device.tab();
    tab.signIn(ANN);
    tab.storage('mines').set('mines-best', 'm'.repeat(3000));
    tab.storage('snake').set('snake-best', 's'.repeat(3000));
    await tab.sync.syncAll();
    const game = await tab.play(); world.down = true; game.clear('L1'); game.leave(); await world.advance(1); world.down = false; // hop is unsynced
    tab.signOut();
    device.storage.quota = device.storage.used() + 1500; // room for hop's copy, not for the two big ones
    tab.signIn(BEN);
    expect(tab.sync.status().state).not.toBe('no-room');
    expect(tab.store.summaries()).toEqual([]);
    device.storage.quota = Infinity;
    tab.signOut(); tab.signIn(ANN);
    expect(savedStars(tab.storage('hop'))).toEqual({ L1: 3 });
    await tab.sync.syncAll(); // the two that were let go come back from the account
    expect(tab.storage('mines').get('mines-best', '')).toBe('m'.repeat(3000));
    expect(tab.storage('snake').get('snake-best', '')).toBe('s'.repeat(3000));
    // now nothing fits at all
    const again = await tab.play(); world.down = true; again.theme('t'.repeat(3000)); again.leave(); await world.advance(1); world.down = false;
    tab.signOut();
    device.storage.quota = device.storage.used() + 200;
    world.calls.length = 0;
    tab.signIn(BEN);
    expect(tab.sync.status().state).toBe('no-room');
    await tab.sync.syncAll();
    const local = await tab.play(); local.clear('L5'); local.leave();
    await world.advance(600_000);
    expect(world.calls).toEqual([]); // Ann's progress is still here, playable, and none of it goes to Ben
    expect(savedStars(tab.storage('hop'))).toMatchObject({ L1: 3, L5: 3 });
    expect(world.server.stored(BEN.id, 'hop')).toBeUndefined();
  });
});

// ================================================================================================ failures
describe('when the server says no, or nothing', () => {
  it('413: the game stays on this device, the menu says which, and it is not sent again until it is smaller', async () => {
    const world = createWorld(), tab = world.device().tab(); tab.signIn(ANN);
    const game = await tab.play();
    world.server.intercept = (request) => (request.method === 'PUT' ? { status: 413, headers: {}, body: JSON.stringify({ error: 'too large', limit: 'keys_total_bytes', max: 262144 }) } : undefined);
    tab.storage('hop').set('blob', 'x'.repeat(5000));
    await world.advance(PUSH_DEBOUNCE_MS + 1);
    expect(tab.sync.status()).toMatchObject({ state: 'too-big', games: ['hop'] });
    const sent = world.puts('hop').length;
    game.clear('L1'); await world.advance(PUSH_DEBOUNCE_MS + 1);
    game.clear('L2'); await world.advance(600_000);
    game.leave(); await world.advance(600_000);
    expect(world.puts('hop').length).toBe(sent); // no retry loop
    expect(savedStars(tab.storage('hop'))).toEqual({ L1: 3, L2: 3 }); // and it keeps working locally
    world.server.intercept = undefined;
    const back = await tab.play();
    expect(world.puts('hop').length).toBe(sent);
    tab.storage('hop').remove('blob'); // smaller now: worth another try
    await world.advance(PUSH_DEBOUNCE_MS + 1);
    expect(world.puts('hop').length).toBe(sent + 1);
    expect(tab.sync.status().state).toBe('saved');
    back.leave();
  });
  it('one value over 64 KB is left out and everything else of the game still syncs; the device keeps the big value', async () => {
    const world = createWorld(), tab = world.device().tab(); tab.signIn(ANN);
    const game = await tab.play(); game.clear('L1');
    tab.storage('hop').set('replay', 'x'.repeat(LIMITS.valueBytes + 10));
    await world.advance(PUSH_DEBOUNCE_MS + 1);
    const stored = world.server.stored(ANN.id, 'hop')!;
    expect(Object.keys(stored.keys)).toEqual(['save']); expect(units(stored)).toEqual(['L1']);
    expect(tab.storage('hop').get('replay', '').length).toBe(LIMITS.valueBytes + 10);
    game.leave(); await world.advance(1);
    expect((await tab.play()).storage.get('replay', '').length).toBe(LIMITS.valueBytes + 10);
  });
  it('429: waits as long as Retry-After says, then tries once', async () => {
    const world = createWorld(), tab = world.device().tab(); tab.signIn(ANN);
    const game = await tab.play();
    world.server.intercept = (request) => (request.method === 'PUT' ? { status: 429, headers: { 'Retry-After': '40' }, body: '{}' } : undefined);
    game.clear('L1'); await world.advance(PUSH_DEBOUNCE_MS + 1);
    expect(tab.sync.status().state).toBe('limited');
    const sent = world.puts().length;
    game.clear('L2'); await world.advance(30_000);
    expect(world.puts().length).toBe(sent);
    world.server.intercept = undefined;
    await world.advance(10_000);
    expect(units(world.server.stored(ANN.id, 'hop'))).toEqual(['L1', 'L2']);
    expect(tab.sync.status().state).toBe('saved');
  });
  it('the mock server enforces the real rate: the 61st push in a minute is refused with Retry-After', async () => {
    const world = createWorld(), token = world.server.signIn(ANN);
    const put = () => world.server.fetch('https://api.test/api/progress/hop', { method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(emptyGame()) });
    for (let i = 0; i < 60; i += 1) expect((await put()).status).toBe(200);
    const refused = await put();
    expect(refused.status).toBe(429); expect(Number(refused.headers.get('Retry-After'))).toBe(60);
    world.now += 60_000;
    expect((await put()).status).toBe(200);
  });
  it('no network: growing waits (5 s, 10 s, 20 s … capped at 5 min), a visible state, and it recovers by itself', async () => {
    const world = createWorld(), tab = world.device().tab(); tab.signIn(ANN);
    const game = await tab.play();
    world.down = true;
    game.clear('L1'); await world.advance(PUSH_DEBOUNCE_MS + 1);
    expect(tab.sync.status().state).toBe('offline');
    const times: number[] = []; let seen = world.calls.length; const start = world.now;
    for (let i = 0; i < 800; i += 1) { await world.advance(5000); if (world.calls.length > seen) { times.push(world.now - start); seen = world.calls.length; } }
    const gaps = times.map((t, i) => t - (times[i - 1] ?? 0));
    expect(gaps.slice(0, 6)).toEqual([5000, 10_000, 20_000, 40_000, 80_000, 160_000]);
    expect(Math.max(...gaps)).toBe(BACKOFF_MAX_MS);
    expect(times.length).toBeLessThan(25); // over an hour offline
    // writes while offline do not add requests of their own
    const before = world.calls.length;
    game.clear('L2'); await world.advance(PUSH_DEBOUNCE_MS + 1); game.clear('L3'); await world.advance(PUSH_DEBOUNCE_MS + 1);
    expect(world.calls.length - before).toBeLessThanOrEqual(1);
    world.down = false;
    await world.advance(BACKOFF_MAX_MS);
    expect(units(world.server.stored(ANN.id, 'hop'))).toEqual(['L1', 'L2', 'L3']);
    expect(tab.sync.status().state).toBe('saved');
    world.down = true; game.clear('L4'); await world.advance(PUSH_DEBOUNCE_MS + 1); world.down = false;
    tab.sync.retryNow(); await world.settle(); // "online" again: no need to wait
    expect(units(world.server.stored(ANN.id, 'hop'))).toContain('L4');
  });
  it('a server without the endpoints (404) or in trouble (500) is treated like no network, and so is a request that never answers', async () => {
    const world = createWorld(), tab = world.device().tab(); tab.signIn(ANN);
    world.server.intercept = () => ({ status: 404, headers: {}, body: 'not found' });
    tab.storage('hop').set('save', { stars: { L1: 1 } });
    await tab.sync.syncAll();
    expect(tab.sync.status().state).toBe('offline');
    const first = world.calls.length;
    await world.advance(4999); expect(world.calls.length).toBe(first);
    world.server.intercept = (request) => (request.path === '/api/progress' ? undefined : { status: 500, headers: {}, body: '' });
    await world.advance(1);
    expect(tab.sync.status().state).toBe('offline');
    world.server.intercept = undefined; world.hung = true;
    await world.advance(10_000); // the retry hangs …
    await world.advance(15_000); // … and is given up after 15 s
    expect(tab.sync.status().state).toBe('offline');
    world.hung = false;
    await world.advance(BACKOFF_MAX_MS);
    expect(units(world.server.stored(ANN.id, 'hop'))).toEqual(['L1']);
  });
  it('401: the session is over; no more requests, the shell is told, local play goes on', async () => {
    const world = createWorld(), tab = world.device().tab(); tab.signIn(ANN);
    const game = await tab.play();
    world.server.sessions.clear();
    game.clear('L1'); await world.advance(PUSH_DEBOUNCE_MS + 1);
    expect(tab.unauthorized.count).toBe(1);
    expect(tab.sync.signedIn()).toBe(false); expect(tab.sync.status().state).toBe('local');
    const sent = world.calls.length;
    game.clear('L2'); game.leave(); await world.advance(3_600_000);
    expect(world.calls.length).toBe(sent);
    expect(savedStars(tab.storage('hop'))).toEqual({ L1: 3, L2: 3 });
  });
  it('a garbage answer changes nothing locally', async () => {
    const world = createWorld(), tab = world.device().tab(); tab.signIn(ANN);
    const game = await tab.play(); game.clear('L1');
    world.server.intercept = () => ({ status: 200, headers: {}, body: '<html>proxy error</html>' });
    game.leave(); await world.advance(1);
    expect(savedStars(tab.storage('hop'))).toEqual({ L1: 3 }); expect(tab.store.isDirty('hop')).toBe(true);
    world.server.intercept = () => ({ status: 200, headers: {}, body: JSON.stringify({ epoch: 0, records: 'x', keys: { save: { t: 'soon', v: 5 } }, resume: 7 }) });
    await world.advance(BACKOFF_MAX_MS);
    expect(savedStars(tab.storage('hop'))).toEqual({ L1: 3 });
    expect(units(tab.store.readGame('hop'))).toEqual(['L1']);
  });
});

// ================================================================================================ two tabs
describe('two tabs of one browser', () => {
  it('the same game in both: a merge that reaches one tab is not written under the other; it waits for the next open', async () => {
    const world = createWorld();
    const other = world.device().tab(); other.signIn(ANN);
    const theirs = await other.play(); theirs.clear('L5', 2); theirs.theme('remote'); theirs.leave(); await world.advance(1);
    const device = world.device(), one = device.tab(), two = device.tab();
    one.signIn(ANN); two.sync.setUser(ANN);
    world.down = true;
    const first = await one.play(), second = await two.play();
    world.down = false; await world.advance(BACKOFF_MAX_MS * 2);
    first.clear('L1');
    first.leave(); await world.advance(1); // tab one is on the home page now and gets the account's answer
    expect(savedStars(two.storage('hop'))).toEqual({ L1: 3 }); // not L5: tab two is still running the game
    expect(one.store.pending('hop')).toBeDefined();
    second.clear('L2'); // tab two saves its own in-memory copy, as games do
    await world.advance(PUSH_DEBOUNCE_MS + 1);
    second.leave(); await world.advance(1);
    const reopened = await two.play();
    expect(reopened.save.stars).toEqual({ L1: 3, L2: 3, L5: 2 }); // nothing lost: levels are records
    expect(units(world.server.stored(ANN.id, 'hop'))).toEqual(['L1', 'L2', 'L5']);
  });
  it('a reloaded page does not mistake its own earlier self for another tab: pagehide gives the claim up', async () => {
    const world = createWorld();
    const other = world.device().tab(); other.signIn(ANN);
    const device = world.device(), before = device.tab(); before.signIn(ANN);
    await before.play();
    const theirs = await other.play(); theirs.clear('L5'); theirs.leave(); await world.advance(1);
    before.sync.flush(true, true); // pagehide of a reload: the game was never "left"
    const after = device.tab(); after.sync.setUser(ANN);
    expect((await after.play()).save.stars).toEqual({ L5: 3 });
    // and a page restored from the back/forward cache claims its game again
    before.sync.shown();
    expect(after.store.runningElsewhere('hop')).toBe(true);
  });
  it('a tab whose lease is stale (crashed) does not block merges for ever', async () => {
    const world = createWorld();
    const other = world.device().tab(); other.signIn(ANN);
    const theirs = await other.play(); theirs.clear('L5'); theirs.leave(); await world.advance(1);
    const device = world.device(), crashed = device.tab(), alive = device.tab();
    crashed.signIn(ANN); alive.sync.setUser(ANN);
    world.down = true; await crashed.play(); world.down = false; // … and its process dies: no close, no timers
    device.storage.map.set('integ-games:ps1:run:hop:tab1', String(world.now));
    world.now += 10 * 60_000;
    expect((await alive.play()).save.stars).toEqual({ L5: 3 });
  });
  it('another tab signs in as someone else: this tab stops writing and sending at once', async () => {
    const world = createWorld(), device = world.device(), old = device.tab(), fresh = device.tab();
    old.signIn(ANN);
    const game = await old.play(); game.clear('L1'); await world.advance(PUSH_DEBOUNCE_MS + 1);
    fresh.signIn(BEN); // the other tab: Ann's data is set aside, the session token is Ben's now
    world.calls.length = 0;
    game.clear('L2'); old.sync.noteScore('hop', 99); old.sync.resetProgress('hop');
    await world.advance(PUSH_DEBOUNCE_MS + 1);
    old.sync.flush(true); game.leave(); await world.advance(600_000);
    expect(world.calls).toEqual([]);
    expect(fresh.store.summaries()).toEqual([]); // nothing of Ann leaked into Ben's live data
    expect(fresh.storage('hop').get('save', null)).toBeNull();
    expect(old.sync.status().state).toBe('stale');
    expect(world.server.stored(BEN.id, 'hop')).toBeUndefined();
    fresh.signOut(); fresh.signIn(ANN);
    expect(savedStars(fresh.storage('hop'))).toEqual({ L1: 3 });
  });
});

// ============================================================================================== forgetting
describe('"forget" in the progress list', () => {
  it('signed in: a reset that reaches every device (a new empty epoch is pushed; DELETE is not used)', async () => {
    const world = createWorld();
    const a = world.device().tab(), b = world.device().tab();
    a.signIn(ANN); b.signIn(ANN);
    const onA = await a.play(); onA.clear('L1'); onA.theme('x'); a.sync.noteScore('hop', 3); onA.leave(); await world.advance(1);
    const onB = await b.play(); expect(onB.cleared).toEqual(['L1']); onB.leave(); await world.advance(1);
    a.storage('hop').set('cache', 'device'); a.storage('hop').set('seed', 4);
    world.calls.length = 0;
    expect(await a.sync.forgetGame('hop')).toBe(true);
    expect(world.calls.map((c) => c.method)).toEqual(['PUT']);
    expect(a.store.summaries()).toEqual([]);
    expect(a.storage('hop').get('save', null)).toBeNull();
    expect(a.storage('hop').get('cache', null)).toBeNull(); // what the game kept on the device for this player goes too
    expect(a.storage('hop').get('seed', null)).toBe(4); // the machine's own keys stay
    expect(world.server.stored(ANN.id, 'hop')).toMatchObject({ epoch: 1, records: [], keys: {} });
    expect((await b.play()).save).toEqual({ stars: {} }); // gone on the other device after it reopens
    expect(b.store.summaries().filter((s) => s.units > 0)).toEqual([]);
  });
  it('still sticks when the account had moved to a later epoch this device had not seen', async () => {
    const world = createWorld();
    const a = world.device().tab(), b = world.device().tab();
    a.signIn(ANN); b.signIn(ANN);
    const onA = await a.play(); onA.clear('L1'); onA.leave(); await world.advance(1);
    const onB = await b.play(); b.sync.resetProgress('hop'); b.storage('hop').set('save', { stars: {} }); await world.advance(1000);
    b.sync.resetProgress('hop'); await world.advance(1000); onB.clear('L2'); onB.leave(); await world.advance(1);
    expect(world.server.stored(ANN.id, 'hop')).toMatchObject({ epoch: 2 });
    expect(await a.sync.forgetGame('hop')).toBe(true);
    expect(world.server.stored(ANN.id, 'hop')).toMatchObject({ epoch: 3, records: [], keys: {} });
    expect(a.store.summaries()).toEqual([]);
  });
  it('offline: forgotten here at once, pushed when the network is back', async () => {
    const world = createWorld(), a = world.device().tab(), b = world.device().tab();
    a.signIn(ANN); b.signIn(ANN);
    const onA = await a.play(); onA.clear('L1'); onA.leave(); await world.advance(1);
    world.down = true;
    expect(await a.sync.forgetGame('hop')).toBe(true);
    expect(a.store.summaries()).toEqual([]);
    world.down = false;
    await world.advance(BACKOFF_MAX_MS);
    expect(world.server.stored(ANN.id, 'hop')).toMatchObject({ epoch: 1, records: [] });
    expect((await b.play()).save.stars).toEqual({});
  });
  it('signed out: only this device\'s copy is cleared, and no epoch is started (a guest cannot empty an account)', async () => {
    const world = createWorld();
    const theirs = world.device().tab(); theirs.signIn(ANN);
    const earlier = await theirs.play(); earlier.clear('L3'); earlier.leave(); await world.advance(1);
    const tab = world.device().tab();
    const guest = await tab.play(); guest.clear('L1'); guest.leave();
    expect(await tab.sync.forgetGame('hop')).toBe(true);
    expect(tab.store.slugs()).toEqual([]);
    expect(world.puts()).toHaveLength(1);
    tab.signIn(ANN); await tab.sync.syncAll();
    expect(units(world.server.stored(ANN.id, 'hop'))).toEqual(['L3']);
    expect(savedStars(tab.storage('hop'))).toEqual({ L3: 3 });
  });
  it('forget everything: every game here and every game only the account holds; not a running game', async () => {
    const world = createWorld();
    const other = world.device().tab({}); other.signIn(ANN);
    const mines = await other.play('mines'); other.sync.noteScore('mines', 5); await world.advance(PUSH_DEBOUNCE_MS + 1); mines.leave();
    const tab = world.device().tab(); tab.signIn(ANN);
    const game = await tab.play(); game.clear('L1');
    expect(await tab.sync.forgetEverything()).toBe(false); // a game is open
    expect(await tab.sync.forgetGame('hop')).toBe(false);
    game.leave(); await world.advance(1);
    tab.storage('snake').set('snake-best', 4); // never synced
    expect(await tab.sync.forgetEverything()).toBe(true);
    expect(tab.store.summaries()).toEqual([]);
    expect(world.server.stored(ANN.id, 'hop')).toMatchObject({ epoch: 1, records: [], keys: {} });
    expect(world.server.stored(ANN.id, 'mines')).toMatchObject({ epoch: 1, records: [], keys: {} });
    expect(world.calls.some((call) => call.method === 'DELETE')).toBe(false);
    await other.sync.syncAll();
    expect(other.store.summaries()).toEqual([]);
    world.down = true;
    expect(await tab.sync.forgetEverything()).toBe(false); // cannot ask the account what it holds: nothing is touched
  });
});

// ============================================================================================ the mock server
describe('the mock server answers like the real one', () => {
  const call = async (world: ReturnType<typeof createWorld>, method: string, path: string, body?: unknown, token = 'mock-1') => {
    const response = await world.server.fetch(`https://api.test${path}`, { method, headers: { Authorization: `Bearer ${token}` }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) });
    return { status: response.status, body: response.status === 204 ? undefined : await response.json().catch(() => undefined) as Record<string, unknown> };
  };
  const game = (fields: Partial<GameProgress> = {}): GameProgress => ({ ...emptyGame(), ...fields });
  it('401 without a session; one account never sees another\'s', async () => {
    const world = createWorld(); world.server.signIn(ANN); world.server.signIn(BEN);
    expect((await call(world, 'GET', '/api/progress', undefined, 'nobody')).status).toBe(401);
    await call(world, 'PUT', '/api/progress/hop', game({ records: [record('L1')] }));
    expect((await call(world, 'GET', '/api/progress/hop', undefined, 'mock-2')).body).toEqual(emptyGame());
    expect((await call(world, 'GET', '/api/progress', undefined, 'mock-2')).body).toEqual({ games: {} });
    expect((await call(world, 'GET', '/api/me', undefined, 'mock-2')).body).toEqual(BEN);
  });
  it('PUT merges and answers the merge; the same body twice changes nothing; updatedAt moves only on a change', async () => {
    const world = createWorld(); world.server.signIn(ANN);
    const first = await call(world, 'PUT', '/api/progress/hop', game({ records: [record('L1', { stars: 1 })], keys: { save: { t: 5, v: '1' } } }));
    expect(first.body).toMatchObject({ epoch: 0, updatedAt: world.now });
    world.now += 1000;
    const second = await call(world, 'PUT', '/api/progress/hop', game({ records: [record('L1', { stars: 3 }), record('L2')], keys: { save: { t: 4, v: '0' } } }));
    expect(units(second.body as unknown as GameProgress)).toEqual(['L1', 'L2']);
    expect((second.body!.keys as Record<string, unknown>).save).toEqual({ t: 5, v: '1' });
    expect(second.body!.updatedAt).toBe(world.now);
    world.now += 1000;
    const third = await call(world, 'PUT', '/api/progress/hop', game({ records: [record('L1', { stars: 3 }), record('L2')] }));
    expect(third.body).toEqual(second.body);
    const list = await call(world, 'GET', '/api/progress');
    expect(list.body).toEqual({ games: { hop: { epoch: 0, updatedAt: second.body!.updatedAt, summary: { cleared: 2, units: 2, stars: 6, lastUnit: 'L2' } } } });
  });
  it('refuses what the contract refuses: sizes with 413 and the limit\'s name, malformed bodies with 400', async () => {
    const world = createWorld(); world.server.signIn(ANN);
    expect((await call(world, 'PUT', '/api/progress/hop', game({ keys: { big: { t: 1, v: 'x'.repeat(LIMITS.valueBytes + 1) } } }))).body).toEqual({ error: expect.any(String), limit: 'key_value_bytes', max: LIMITS.valueBytes });
    expect((await call(world, 'PUT', '/api/progress/hop', 'x'.repeat(LIMITS.bodyBytes + 1))).body).toMatchObject({ limit: 'body_bytes' });
    expect((await call(world, 'PUT', '/api/progress/hop', game({ records: [record('bad unit')] }))).status).toBe(400);
    expect((await call(world, 'PUT', '/api/progress/hop', '{not json')).status).toBe(400);
    expect((await call(world, 'PUT', '/api/progress/Bad_Slug', game())).status).toBe(400);
    // limits count on the merged result too
    const half = (prefix: string) => game({ records: Array.from({ length: 1200 }, (_, i) => record(`${prefix}${i}`)) });
    expect((await call(world, 'PUT', '/api/progress/hop', half('a'))).status).toBe(200);
    expect((await call(world, 'PUT', '/api/progress/hop', half('b'))).body).toMatchObject({ limit: 'records_per_game', max: 2000 });
    expect(world.server.stored(ANN.id, 'hop')!.records).toHaveLength(1200);
  });
  it('clamps times from a wrong clock to now + 5 min, drops old tombstones, does not store an empty game, DELETE forgets', async () => {
    const world = createWorld(); world.server.signIn(ANN);
    const far = world.now + 10 * 24 * 3600_000;
    const answer = await call(world, 'PUT', '/api/progress/hop', game({ records: [record('L1', { updatedAt: far, firstClearedAt: far })], keys: { save: { t: far, v: '1' }, old: { t: 5, gone: true } }, resume: { unit: 'L2', t: far } }));
    const latest = world.now + 5 * 60_000;
    expect(answer.body).toMatchObject({ records: [{ updatedAt: latest, firstClearedAt: latest }], keys: { save: { t: latest, v: '1' } }, resume: { unit: 'L2', t: latest } });
    expect(Object.keys(answer.body!.keys as object)).toEqual(['save']);
    expect((await call(world, 'PUT', '/api/progress/empty', game())).body).toEqual(emptyGame());
    expect(Object.keys(((await call(world, 'GET', '/api/progress')).body!.games as object))).toEqual(['hop']);
    expect((await call(world, 'DELETE', '/api/progress/hop')).status).toBe(204);
    expect((await call(world, 'GET', '/api/progress/hop')).body).toEqual(emptyGame());
    await call(world, 'PUT', '/api/progress/hop', game({ epoch: 1 }));
    expect((await call(world, 'DELETE', '/api/progress')).status).toBe(204);
    expect((await call(world, 'GET', '/api/progress')).body).toEqual({ games: {} });
  });
});
