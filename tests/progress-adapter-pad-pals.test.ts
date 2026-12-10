import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameServices } from '../src/core/game-types';
import { unitRecord, type ProgressRecord } from '../src/core/progress';
import { SHELL_DEVICE_KEYS_BY_GAME } from '../src/core/progress-sync';
import game from '../src/games/pad-pals';
import { ALL_LEVELS, COMBO_LEVELS, DIFFICULTIES, LEVELS, PARTY_LEVELS, emptyProgress, isMastered, isOpen, parseProgress, recordResult, starCount, stickerCount, type Difficulty, type Progress } from '../src/games/pad-pals/levels';
import adapter from '../src/games/pad-pals/progress-adapter';
import { adapterContract, memoryStorage, type MemoryStorage } from './fixtures/adapter-contract';

const stamp = (records: ProgressRecord[]) => records.map((record) => ({ ...record, updatedAt: 5000, firstClearedAt: record.status === 2 ? 4000 : 0, plays: record.status === 2 ? Math.max(1, record.plays) : record.plays }));
const level = (id: string) => ALL_LEVELS.find((item) => item.id === id)!;
/** Saves as the game's own `recordResult` builds them: [level id, difficulty, stars (0 = a skip)]. */
const played = (results: [string, Difficulty, number][], from: Progress = emptyProgress()) => results.reduce((progress, [id, d, stars]) => recordResult(progress, level(id), d, stars), from);
const early = played([['hello', 0, 3], ['two', 0, 0], ['mole', 0, 2], ['tug', 0, 1]]); // "two" was skipped
const middle = played([...LEVELS.slice(0, 8).map((item, i): [string, Difficulty, number] => [item.id, 0, (i % 3) + 1]), ['hello', 1, 2], ['two', 2, 3], ['maze', 0, 0], ['carry', 1, 3]]);
const bunnyOnly = played([['hello', 1, 3], ['two', 1, 2]]); // never played on Chick
let full = emptyProgress();
for (const d of DIFFICULTIES) for (const item of [...LEVELS, ...COMBO_LEVELS, ...PARTY_LEVELS]) full = recordResult(full, item, d, 3);
const journeyDone = played([...LEVELS.map((item): [string, Difficulty, number] => [item.id, 0, 1]), ['rocket', 0, 0]]); // World 5 open, first combo skipped
const remix = { lastKey: '2026-12-09', streak: 2, bestStreak: 5, played: 7, scores: { '2026-12-09': 3 } };

adapterContract('Pad Pals', adapter, {
  saveKeys: ['progress'],
  samples: [
    { name: 'a new player', keys: {} },
    { name: 'three levels in, one of them skipped, a party game', keys: { progress: early, difficulty: 0, lang: 'en' } },
    { name: 'Bunny only', keys: { progress: bunnyOnly, difficulty: 1 } },
    { name: 'mid-journey on two difficulties, with a remix streak and pictures', keys: { progress: middle, difficulty: 1, lang: 'zh', 'daily-remix': remix, scenes: [[['🦊', 100, 200]], [], []], 'scene-bg': 1, 'button-maps': { twin: [2, 1, 0, 3] } } },
    { name: 'journey done, into World 5', keys: { progress: journeyDone, difficulty: 0 } },
    { name: 'everything, three stars everywhere', keys: { progress: full, difficulty: 2, 'daily-remix': { ...remix, bestStreak: 30, played: 44 } } }
  ]
});

type View = { screen: string; level: string; difficulty: number; stars: number; stickers: number; cursor: string; progress: Progress; cells: { id: string; open: boolean; stars: number }[] };
function mount(storage: MemoryStorage) {
  let queued: ((dt: number) => void) | undefined, now = 0;
  globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) => { queued = callback; return 1; }) as typeof requestAnimationFrame;
  const services: GameServices = { storage, sound: { muted: true, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() }, random: () => 0.5, reportScore: vi.fn(), reportComplete: vi.fn(), isReducedMotion: true };
  const host = document.createElement('div'); document.body.append(host);
  const controller = game.mount(host, services), root = host.querySelector<HTMLElement>('[data-pad-pals]')!;
  const frames = (count: number) => { for (let i = 0; i < count; i++) { now += 1000 / 60; queued!(now); } };
  // (the input kit forgets a tap in a microtask, so a press needs the awaits)
  const press = async (code: string) => { dispatchEvent(new KeyboardEvent('keydown', { code })); frames(1); await Promise.resolve(); dispatchEvent(new KeyboardEvent('keyup', { code })); frames(1); await Promise.resolve(); frames(1); };
  return { root, controller, frames, press, view: () => (root as unknown as { __padPals: { view(): View } }).__padPals.view() };
}
const raf = globalThis.requestAnimationFrame;
afterEach(() => { globalThis.requestAnimationFrame = raf; document.body.replaceChildren(); });

describe('Pad Pals adapter', () => {
  it('reports each level per difficulty under the save\'s own names, a skip as "started", the newest open level as "seen", and the remix', () => {
    const storage = memoryStorage({ progress: played([['hello', 0, 3], ['hello', 2, 1], ['two', 0, 0], ['mole', 1, 2], ['tug', 1, 2]]), difficulty: 1, 'daily-remix': remix });
    expect(storage.get('progress', null)).toEqual({ stars: { 'hello:0': 3, 'hello:2': 1, 'mole:1': 2, 'tug:1': 2 }, open: 3 });
    expect(adapter.toRecords(storage)).toEqual([
      unitRecord('hello:0', { stars: 3 }), unitRecord('hello:2', { stars: 1 }),
      unitRecord('two:0', { status: 1 }), // skipped
      unitRecord('mole:1', { stars: 2 }), unitRecord('mole:0', { status: 1 }), // cleared on Bunny only: past it, no Chick star
      unitRecord('maze:0', { status: 0 }), // where the cursor waits
      unitRecord('tug:1', { stars: 2 }),
      unitRecord('remix', { kind: 'mode', status: 2, best: 5, better: 'high', plays: 7 })
    ]);
    expect(ALL_LEVELS.length * DIFFICULTIES.length).toBe(60);
    expect(adapter.toRecords(memoryStorage({ progress: full })).length).toBe(60);
    expect(adapter.progressKeys).toEqual(['progress', 'daily-remix']);
  });

  it('controller calibration is device state, for the shell and for the adapter; settings and pictures are not', () => {
    expect(adapter.deviceKeys).toEqual(['button-maps']);
    expect(SHELL_DEVICE_KEYS_BY_GAME['pad-pals']).toContain('button-maps');
    for (const key of ['difficulty', 'lang', 'scenes', 'scene-bg']) expect(adapter.deviceKeys).not.toContain(key);
  });

  it('resumeUnit: the level the cursor waits on, on the chosen difficulty; World 5 after the journey; nothing when all is done', () => {
    expect(adapter.resumeUnit!(memoryStorage())).toBe('hello:0');
    expect(adapter.resumeUnit!(memoryStorage({ progress: early, difficulty: 2 }))).toBe('maze:2');
    expect(adapter.resumeUnit!(memoryStorage({ progress: early, difficulty: 7 }))).toBe('maze:0');
    expect(adapter.resumeUnit!(memoryStorage({ progress: journeyDone }))).toBe('surf:0');
    expect(adapter.resumeUnit!(memoryStorage({ progress: full }))).toBeUndefined();
  });

  it('a better remote raises the save: stars per difficulty, and `open` / `combo` follow clears, skips and the newest level, as the game\'s own rules would', () => {
    const storage = memoryStorage({ progress: played([['hello', 0, 1]]), difficulty: 1, lang: 'zh', 'daily-remix': { ...remix, bestStreak: 1, played: 1 } });
    adapter.absorb(storage, stamp([
      unitRecord('hello:0', { stars: 3 }), unitRecord('hello:1', { stars: 2 }), unitRecord('two:0', { status: 1 }), unitRecord('mole:2', { stars: 0 }), unitRecord('maze:0', { status: 0 }),
      unitRecord('race:1', { stars: 3 }), unitRecord('nope:0', { stars: 3 }), unitRecord('hello:3', { stars: 3 }), unitRecord('remix', { kind: 'mode', best: 9, plays: 12 })
    ]));
    const progress = parseProgress(storage.get('progress', null));
    expect(progress).toEqual({ stars: { 'hello:0': 3, 'hello:1': 2, 'mole:2': 1, 'race:1': 3 }, open: 3 });
    expect(LEVELS.map((item) => isOpen(progress, item)).slice(0, 5)).toEqual([true, true, true, true, false]);
    expect(storage.get('difficulty', null)).toBe(1); expect(storage.get('lang', null)).toBe('zh');
    expect(storage.get('daily-remix', null)).toEqual({ ...remix, bestStreak: 9, played: 12 });
    expect(adapter.resumeUnit!(storage)).toBe('maze:1');
    // World 5: the robot's star opens it, a skipped combo opens the next
    adapter.absorb(storage, stamp([unitRecord('boss:1', { stars: 1 }), unitRecord('rocket:0', { status: 1 }), unitRecord('surf:0', { status: 0 })]));
    const later = parseProgress(storage.get('progress', null));
    expect(later.open).toBe(12); expect(later.combo).toBe(1);
    expect(COMBO_LEVELS.map((item) => isOpen(later, item))).toEqual([true, true, false, false]);
  });

  it('never lowers: fewer stars, an earlier frontier, a shorter streak write nothing; impossible values are clamped', () => {
    const keys = { progress: middle, difficulty: 1, 'daily-remix': remix };
    const storage = memoryStorage(keys);
    adapter.absorb(storage, stamp([unitRecord('hello:0', { stars: 1 }), unitRecord('two:0', { status: 0 }), unitRecord('mole:0', { status: 1 }), unitRecord('hello:1', { kind: 'mode', stars: 3 }), unitRecord('remix', { kind: 'mode', best: 1, plays: 1 })]));
    expect(Object.fromEntries(storage.values)).toEqual(keys); expect(storage.writes).toEqual([]);
    adapter.absorb(storage, stamp([unitRecord('hello:1', { stars: 99 }), unitRecord('disco:2', { stars: 1e9 })]));
    const progress = parseProgress(storage.get('progress', null));
    expect(progress.stars['hello:1']).toBe(3); expect(progress.stars['disco:2']).toBe(3);
    expect(progress.combo).toBe(3); // a cleared combo level has opened the rest up to the last
  });

  it('reads saves from before World 5 and broken ones through the game\'s own parser', () => {
    const old = memoryStorage({ progress: { stars: { 'hello:0': 2, 'boss:0': 1 }, open: 12 } }); // no `combo` field
    expect(parseProgress(old.get('progress', null))).toEqual({ stars: { 'hello:0': 2, 'boss:0': 1 }, open: 12 });
    adapter.absorb(old, stamp([unitRecord('rocket:1', { stars: 2 })]));
    expect(old.get('progress', null)).toEqual({ stars: { 'hello:0': 2, 'boss:0': 1, 'rocket:1': 2 }, open: 12, combo: 1 });
    expect(parseProgress({ stars: { 'hello:0': 'x', 'two:1': 9, 'gone:0': 3, 'mole:2': 0.4 }, open: 99.7, combo: -2 })).toEqual({ stars: { 'two:1': 3 }, open: 12, combo: 0 });
    expect(parseProgress({ stars: { 'maze:0': 2 }, open: Number.NaN })).toEqual({ stars: { 'maze:0': 2 }, open: 4 }); // a star proves the next level is open
    for (const junk of [null, 5, 'x', [], { stars: null, open: 1 }, { stars: {}, open: 'far' }]) expect(parseProgress(junk)).toEqual(emptyProgress());
  });

  it('a real save: the game itself skips a level and saves, and a second device has the same level open', async () => {
    const first = memoryStorage();
    const a = mount(first);
    await a.press('Space'); // title → map
    expect(a.view().screen).toBe('map'); expect(a.view().cursor).toBe('hello');
    await a.press('Space'); // start "hello"
    expect(a.view().screen).toBe('ready');
    a.root.querySelector<HTMLElement>('[data-pad=skip]')!.click();
    a.controller.destroy();
    expect(first.get('progress', null)).toEqual({ stars: {}, open: 1 });
    expect(adapter.toRecords(first)).toEqual([unitRecord('hello:0', { status: 1 }), unitRecord('two:0', { status: 0 })]);
    const second = memoryStorage();
    adapter.absorb(second, stamp(adapter.toRecords(first)));
    expect(second.get('progress', null)).toEqual({ stars: {}, open: 1 });
  });

  it('"continue" in the game itself: a second device that absorbed the account shows the same map and its cursor waits on the same level', async () => {
    const first = memoryStorage({ progress: middle, difficulty: 1, 'daily-remix': remix });
    const second = memoryStorage({ progress: played([['hello', 0, 1]]), difficulty: 1 }); // its own, newer copy of the key
    adapter.absorb(second, stamp(adapter.toRecords(first)));
    const mine = mount(first); const theirs = mine.view().cells; mine.controller.destroy();
    const run = mount(second);
    await run.press('Space');
    const view = run.view();
    expect(view.screen).toBe('map');
    expect(view.cursor).toBe('simon'); // eight levels cleared: the ninth is next
    expect(view.cells).toEqual(theirs);
    expect(view.cells.filter((cell) => cell.open).map((cell) => cell.id)).toEqual([...LEVELS.slice(0, 9).map((item) => item.id), ...PARTY_LEVELS.map((item) => item.id)]);
    expect(view.stars).toBe(starCount(middle)); expect(view.stickers).toBe(stickerCount(middle));
    expect(isMastered(view.progress, 0)).toBe(false);
    await run.press('Space'); // one press carries on the journey
    expect(run.view().level).toBe('simon'); expect(run.view().screen).toBe('ready');
    expect(adapter.resumeUnit!(second)).toBe('simon:1');
    run.controller.destroy();
  });
});
