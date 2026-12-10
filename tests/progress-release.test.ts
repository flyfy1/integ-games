/**
 * Account progress, the loose ends closed before release (docs/PROGRESS_SYNC.md):
 * - what a game keeps on the device for its player goes with that player when another account signs in
 *   (Shove Pond's old `save`, which the game would otherwise move into the next account's progress);
 * - the name a game gives its "continue" unit is kept with the records, so the home page shows "Hole 3" without
 *   loading game code;
 * - Pad Pals' "skipped past" units do not make the summary say nonsense.
 * (That a flag on a level is not a level is checked for every adapter by tests/fixtures/adapter-contract.ts.)
 */
import { describe, expect, it } from 'vitest';
import type { ProgressAdapter } from '../src/core/game-types';
import { summarize, unitRecord } from '../src/core/progress';
import shoveAdapter from '../src/games/shove-pond/progress-adapter';
import { migrateSave, readName, readSave } from '../src/games/shove-pond/save';
import padPalsAdapter from '../src/games/pad-pals/progress-adapter';
import { ALL_LEVELS, LEVELS, starKey } from '../src/games/pad-pals/levels';
import { memoryStorage } from './fixtures/adapter-contract';
import { FakeStorage, createWorld, hopAdapter, HOP_LEVELS } from './fixtures/progress-world';

const ANN = { id: 1, name: 'Ann' }, BEN = { id: 2, name: 'Ben' };
const VALUE = (slug: string, key: string) => `integ-games:v1:game:${slug}:${key}`;
const cleared = (game: { records: { unit: string; kind: string; status: number }[] } | undefined) => (game?.records ?? []).filter((record) => record.kind === 'level' && record.status === 2).map((record) => record.unit).sort();

describe('Shove Pond: an old save (progress and a typed name in the key `save`) on a browser two accounts use', () => {
  const NAME = 'Zofrog';
  const OLD = { v: 1, lang: 'en', school: 5, puzzles: ['corner'], ladder: 1, name: NAME, matches: 4, wins: 1, best: 5 };
  const adapters = { 'shove-pond': shoveAdapter, hop: hopAdapter };
  const everythingSent = (world: ReturnType<typeof createWorld>) => JSON.stringify([world.calls, [...world.server.games.values()].map((games) => [...games.entries()])]);
  /** A page load: a new engine on the same browser. The game's adapter is not known until something loads it. */
  const page = (device: ReturnType<ReturnType<typeof createWorld>['device']>) => device.tab(adapters);
  /** The game is opened and mounted: the exchange, then the game's own move of the old key. */
  async function openAndMount(tab: ReturnType<typeof page>) {
    const session = tab.sync.open('shove-pond', shoveAdapter);
    await session.ready();
    migrateSave(tab.storage('shove-pond'));
    return session;
  }

  it('signed in before this shipped: the first page load sends the old save\'s progress as records, never the key or the name', async () => {
    const world = createWorld(), disk = new FakeStorage();
    disk.setItem(VALUE('shove-pond', 'save'), JSON.stringify(OLD));
    const tab = page(world.device(disk));
    tab.signIn(ANN);
    await tab.sync.syncAll(); await world.advance(10_000);
    expect(cleared(world.server.stored(ANN.id, 'shove-pond'))).toEqual(['ladder-1', 'lesson-brace', 'lesson-hop', 'lesson-lead', 'lesson-line', 'lesson-shove', 'puzzle-corner']);
    expect(Object.keys(world.server.stored(ANN.id, 'shove-pond')!.keys)).toEqual([]);
    expect(everythingSent(world)).not.toContain(NAME);
    expect(JSON.parse(disk.getItem(VALUE('shove-pond', 'save'))!)).toEqual(OLD); // untouched until the game itself moves it
  });

  it.each([
    ['the first account never opened the game, and nothing had loaded its adapter', false],
    ['the first account\'s page had exchanged the game (its adapter was loaded, `save` known as a device key)', true]
  ])('a second account does not inherit the first one\'s old save: %s', async (_name, exchanged) => {
    const world = createWorld(), disk = new FakeStorage(), device = world.device(disk);
    disk.setItem(VALUE('shove-pond', 'save'), JSON.stringify(OLD));
    disk.setItem(VALUE('shove-pond', 'seed'), '7');
    let tab = page(device);
    tab.signIn(ANN);
    if (exchanged) { await tab.sync.syncAll(); await world.advance(10_000); }
    else world.down = true; // Ann's page never reached the account
    tab.signOut();
    world.down = false;
    if (!exchanged) tab = page(device);

    // Ben signs in on the same browser and opens the game for the first time.
    tab.signIn(BEN);
    expect(disk.getItem(VALUE('shove-pond', 'save')), 'the old save went aside with Ann').toBeNull();
    expect(disk.getItem(VALUE('shove-pond', 'seed'))).toBe('7'); // the machine's own key stays
    await tab.sync.syncAll();
    const bens = await openAndMount(tab);
    expect(readSave(tab.storage('shove-pond'))).toMatchObject({ school: 0, puzzles: [], ladder: 0, best: 0 });
    expect(readName(tab.storage('shove-pond'))).toBeUndefined();
    tab.storage('shove-pond').set('pond', { ...readSave(tab.storage('shove-pond')), school: 1 }); // Ben clears the first lesson
    bens.close(); await world.advance(10_000);
    expect(cleared(world.server.stored(BEN.id, 'shove-pond'))).toEqual(['lesson-hop']);
    expect(JSON.stringify(world.server.stored(BEN.id, 'shove-pond'))).not.toContain('puzzle-corner');
    expect(everythingSent(world)).not.toContain(NAME);

    // Ann comes back (a new page): her old save is where it was, and the game moves it as it always would.
    tab.signOut();
    tab = page(device);
    tab.signIn(ANN);
    expect(JSON.parse(disk.getItem(VALUE('shove-pond', 'save'))!)).toEqual(OLD);
    await tab.sync.syncAll();
    const anns = await openAndMount(tab);
    expect(readSave(tab.storage('shove-pond'))).toMatchObject({ school: 5, puzzles: ['corner'], ladder: 1, best: 5, matches: 4, wins: 1 });
    expect(readName(tab.storage('shove-pond'))).toBe(NAME);
    anns.close(); await world.advance(10_000);
    expect(cleared(world.server.stored(ANN.id, 'shove-pond'))).toEqual(['ladder-1', 'lesson-brace', 'lesson-hop', 'lesson-lead', 'lesson-line', 'lesson-shove', 'puzzle-corner']);
    expect(cleared(world.server.stored(BEN.id, 'shove-pond'))).toEqual(['lesson-hop']);
    expect(everythingSent(world)).not.toContain(NAME);

    // ...and Ben's copy, with nothing of Ann's in it, is back when he is.
    tab.signOut(); tab = page(device); tab.signIn(BEN);
    expect(readSave(tab.storage('shove-pond'))).toMatchObject({ school: 1, puzzles: [], ladder: 0 });
    expect(readName(tab.storage('shove-pond'))).toBeUndefined();
  });

  it('"Forget" takes the old save too: the game cannot bring the forgotten progress back from it', async () => {
    const world = createWorld(), disk = new FakeStorage();
    disk.setItem(VALUE('shove-pond', 'save'), JSON.stringify(OLD));
    const tab = page(world.device(disk));
    tab.signIn(ANN);
    await tab.sync.syncAll(); await world.advance(10_000);
    expect(await tab.sync.forgetGame('shove-pond')).toBe(true);
    expect(disk.getItem(VALUE('shove-pond', 'save'))).toBeNull();
    const session = await openAndMount(tab);
    expect(readSave(tab.storage('shove-pond'))).toMatchObject({ school: 0, puzzles: [], ladder: 0 });
    session.close(); await world.advance(10_000);
    expect(world.server.stored(ANN.id, 'shove-pond')).toMatchObject({ epoch: 1, records: [] });
  });
});

describe('the name of the "continue" unit is kept with the records', () => {
  const named: ProgressAdapter = { ...hopAdapter, label: (unit, lang) => (HOP_LEVELS.includes(unit) ? (lang === 'zh' ? `第 ${unit.slice(1)} 关` : `Level ${unit.slice(1)}`) : undefined) };

  it('playing names it; the home page reads it from this device and loads no game code for it', async () => {
    const world = createWorld(), device = world.device();
    const tab = device.tab({ hop: named });
    const game = await tab.play(); game.clear('L1'); game.clear('L2'); game.leave(); await world.advance(1);
    expect(tab.store.summaries()).toMatchObject([{ slug: 'hop', lastUnit: 'L3', label: { en: 'Level 3', zh: '第 3 关' }, cleared: 2, counted: 'level' }]);
    // The next page load: the summary has the name, and nothing asks for the adapter.
    let loads = 0;
    const next = device.tab(new Proxy({}, { get: () => { loads += 1; return named; } }) as Record<string, ProgressAdapter>);
    expect(next.store.summaries()[0].label).toEqual({ en: 'Level 3', zh: '第 3 关' });
    expect(loads).toBe(0);
  });

  it('it is display only: never sent, and writing it does not make the game "changed"', async () => {
    const world = createWorld(), tab = world.device().tab({ hop: named });
    tab.signIn(ANN);
    const game = await tab.play(); game.clear('L1'); game.leave(); await world.advance(10_000);
    expect(tab.store.isDirty('hop')).toBe(false);
    expect(tab.store.summaries()[0].label?.en).toBe('Level 2');
    for (const call of world.calls) { expect(call.body ?? '').not.toContain('Level 2'); expect(call.body ?? '').not.toContain('"label"'); }
    expect(JSON.stringify(world.server.stored(ANN.id, 'hop'))).not.toContain('label');
  });

  it('progress that arrives from the account is named when it is merged (the exchange has the adapter)', async () => {
    const world = createWorld();
    const a = world.device().tab({ hop: named }), b = world.device().tab({ hop: named });
    a.signIn(ANN);
    const game = await a.play(); game.clear('L1'); game.clear('L2'); game.clear('L3'); game.leave(); await world.advance(10_000);
    b.signIn(ANN);
    await b.sync.syncAll();
    expect(b.store.summaries()).toMatchObject([{ slug: 'hop', lastUnit: 'L4', label: { en: 'Level 4', zh: '第 4 关' } }]);
  });

  it('a save from before names existed has none until the page asks: one small adapter load, then it is kept', async () => {
    const world = createWorld(), disk = new FakeStorage(), device = world.device(disk);
    const old = device.tab({ hop: hopAdapter }); // the adapter as it was: no `label`
    const game = await old.play(); game.clear('L1'); game.leave(); await world.advance(1);
    expect(old.store.summaries()[0]).toMatchObject({ lastUnit: 'L2', label: { en: '', zh: '' } }); // asked, and the game had no name
    // Wipe that answer to stand for a device that was never asked.
    const raw = JSON.parse(disk.getItem('integ-games:ps1:g:hop')!); delete raw.label; disk.setItem('integ-games:ps1:g:hop', JSON.stringify(raw));
    const tab = device.tab({ hop: named });
    expect(tab.store.summaries()[0].label).toBeUndefined();
    expect(await tab.sync.labelGames(['hop'])).toBe(true);
    expect(tab.store.summaries()[0].label).toEqual({ en: 'Level 2', zh: '第 2 关' });
    expect(await tab.sync.labelGames(['hop'])).toBe(false); // nothing new: the page does not repaint again
    expect(tab.store.isDirty('hop')).toBe(old.store.isDirty('hop'));
    expect(await tab.sync.labelGames(['no-such-game', 'snake'])).toBe(false);
  });

  it('a player coming back with a save from before records existed: the page reads it once, with the old stamp, and shows where they are', async () => {
    const world = createWorld(), disk = new FakeStorage();
    disk.setItem(VALUE('hop', 'save'), JSON.stringify({ stars: { L1: 3, L2: 2 }, theme: 'night' }));
    const tab = world.device(disk).tab({ hop: named });
    expect(tab.store.summaries()).toMatchObject([{ slug: 'hop', derived: false, units: 0, lastUnit: '' }]);
    expect(await tab.sync.labelGames(['hop'])).toBe(true);
    expect(tab.store.summaries()).toMatchObject([{ slug: 'hop', derived: true, cleared: 2, stars: 5, lastUnit: 'L3', label: { en: 'Level 3', zh: '第 3 关' }, lastAt: 1 }]); // not "just played"
    expect(tab.sync.hintDue()).toBe(false); // old progress does not ask for a sign-in
    expect(JSON.parse(disk.getItem(VALUE('hop', 'save'))!)).toEqual({ stars: { L1: 3, L2: 2 }, theme: 'night' });
    expect(await tab.sync.labelGames(['hop'])).toBe(false);
    expect(world.calls).toEqual([]); // a guest: nothing is sent
  });

  it('an adapter whose label throws or answers nonsense leaves the unit nameless, and nothing breaks', async () => {
    const world = createWorld();
    const broken: ProgressAdapter = { ...hopAdapter, label: () => { throw new Error('no'); } };
    const odd: ProgressAdapter = { ...hopAdapter, label: () => 7 as unknown as string };
    for (const adapter of [broken, odd]) {
      const tab = world.device().tab({ hop: adapter });
      const game = await tab.play(); game.clear('L1'); game.leave(); await world.advance(1);
      expect(tab.store.summaries()[0]).toMatchObject({ lastUnit: 'L2', label: { en: '', zh: '' } });
    }
  });

  it('a reset drops the name with the records', async () => {
    const world = createWorld(), tab = world.device().tab({ hop: named });
    const game = await tab.play(); game.clear('L1');
    await world.advance(5000);
    tab.sync.resetProgress('hop'); tab.storage('hop').remove('save');
    game.leave(); await world.advance(1);
    const left = tab.store.readGame('hop');
    expect(left.records).toEqual([]);
    expect(left.label === undefined || left.label.unit !== 'L2').toBe(true);
  });
});

describe('Pad Pals: "skipped past" (status 0/1 on the Chick unit) does not make the summary say nonsense', () => {
  it('a skipped level counts as touched, never as cleared, adds no stars, and "continue" is the level the map waits on', () => {
    const [first, second, third] = LEVELS;
    // Level 1 cleared on Chick with 2 stars, level 2 skipped, level 3 is the newest open one.
    const storage = memoryStorage({ progress: { stars: { [starKey(first.id, 0)]: 2 }, open: 2 }, difficulty: 0 });
    const records = padPalsAdapter.toRecords(storage);
    expect(records).toEqual([unitRecord(starKey(first.id, 0), { stars: 2 }), unitRecord(starKey(second.id, 0), { status: 1 }), unitRecord(starKey(third.id, 0), { status: 0 })]);
    const resume = padPalsAdapter.resumeUnit!(storage)!;
    expect(resume).toBe(starKey(third.id, 0));
    const summary = summarize({ records: records.map((record, index) => ({ ...record, updatedAt: 100 + index })), resume: { unit: resume, t: 200 } });
    expect(summary).toMatchObject({ counted: 'level', units: 3, cleared: 1, stars: 2, lastUnit: starKey(third.id, 0) });
    // Every unit this game can point "continue" at has a name a player can read, in both languages.
    for (const level of ALL_LEVELS) for (const lang of ['en', 'zh'] as const) {
      const label = padPalsAdapter.label?.(starKey(level.id, 0), lang);
      expect(label, `${level.id} ${lang}`).toBeTruthy();
      expect(label).not.toContain(':');
    }
  });
});
