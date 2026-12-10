import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasProgressAdapter, loadProgressAdapter } from '../src/core/catalog';
import type { GameServices } from '../src/core/game-types';
import { unitRecord, type ProgressRecord } from '../src/core/progress';
import fruitMerge from '../src/games/fruit-merge';
import { JAR_PUZZLES, JAR_SKINS } from '../src/games/fruit-merge/modes';
import adapter from '../src/games/fruit-merge/progress-adapter';
import { puzzleOpen, readDiscovered, readPuzzleStars } from '../src/games/fruit-merge/save';
import { MAX_DROP_TIER, TOP_TIER } from '../src/games/fruit-merge/sim';
import { adapterContract, memoryStorage, type MemoryStorage } from './fixtures/adapter-contract';

const stamp = (records: ProgressRecord[]) => records.map((record) => ({ ...record, updatedAt: 5000, firstClearedAt: record.status === 2 ? 4000 : 0 }));
const N = JAR_PUZZLES.length;
const starList = (first: number[]) => JAR_PUZZLES.map((_, i) => first[i] ?? 0);
/** The solver's drop positions per jar (canvas x of each drop), as the game's own puzzle test uses them. */
const SOLUTIONS = JSON.parse(readFileSync(`${process.cwd()}/tests/fixtures/fruit-merge-jar-solutions.json`, 'utf8')) as number[][];
const live: { destroy(): void }[] = [];
const unmount = () => { for (const ctl of live.splice(0)) ctl.destroy(); document.body.replaceChildren(); };
afterEach(unmount);
function mount(storage: MemoryStorage, extra: Partial<GameServices> = {}) {
  let n = 9;
  const services: GameServices = { storage, sound: { muted: true, play: vi.fn(), stop: vi.fn(), setMuted: vi.fn() }, random: () => { n = (1664525 * n + 1013904223) >>> 0; return n / 2 ** 32; }, reportScore: vi.fn(), reportComplete: vi.fn(), isReducedMotion: true, ...extra };
  const host = document.createElement('div'); document.body.append(host);
  live.push(fruitMerge.mount(host, services));
  const frame = vi.mocked(requestAnimationFrame).mock.calls.at(-1)![0];
  let t = performance.now();
  const run = (seconds: number) => { for (let i = 0; i < seconds * 20; i++) { t += 50; frame(t); } };
  const canvas = host.querySelector('canvas')!;
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 360, height: 580, right: 360, bottom: 580, x: 0, y: 0, toJSON: () => ({}) });
  const key = (k: string) => { canvas.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); canvas.dispatchEvent(new KeyboardEvent('keyup', { key: k, bubbles: true })); };
  const dropAt = (x: number) => { for (const type of ['pointerdown', 'pointerup']) canvas.dispatchEvent(Object.assign(new MouseEvent(type, { clientX: x, clientY: 100, bubbles: true }), { pointerId: 1, pointerType: 'mouse' })); run(3); };
  const click = (selector: string) => host.querySelector<HTMLElement>(selector)!.click();
  return { host, run, key, dropAt, click };
}

/** Saves the game itself wrote: a dozen classic drops, then Jar 1 solved with the solver's drop and "Next jar". */
function playedKeys(): Record<string, unknown> {
  const storage = memoryStorage();
  let g = mount(storage);
  for (let i = 0; i < 12; i++) { g.key(' '); g.run(0.7); }
  unmount();
  storage.set('mode', 'puzzle'); storage.set('puzzle-index', 0); // (what choosing Jar 1 in the menu stores)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); // the result card comes up on a timer, after the celebration
  try {
    g = mount(storage);
    g.run(0.2);
    for (const x of SOLUTIONS[0]) g.dropAt(x);
    vi.advanceTimersByTime(3000);
    g.click('[data-fo-next]');
    unmount();
  } finally { vi.useRealTimers(); }
  return Object.fromEntries(storage.values);
}
const played = playedKeys();
const daily = { lastKey: '2026-12-09', streak: 2, bestStreak: 6, played: 14, scores: { '2026-12-09': 730 } };
const middle = { mode: 'daily', 'puzzle-index': 6, 'puzzle-stars': starList([3, 2, 1, 0, 2, 1, 1]), 'fruit-merge-best': 2480, 'fruit-merge-discovered': 7, skin: JAR_SKINS[1].id, 'mission-cursor': 4, daily };
const everything = { mode: 'puzzle', 'puzzle-index': N - 1, 'puzzle-stars': starList(Array(N).fill(3)), 'fruit-merge-best': 99_000, 'fruit-merge-discovered': TOP_TIER, skin: JAR_SKINS[JAR_SKINS.length - 1].id, daily: { ...daily, bestStreak: 80, played: 200 } };

adapterContract('Fruit Orbit (fruit-merge)', adapter, {
  saveKeys: ['puzzle-stars', 'fruit-merge-best', 'fruit-merge-discovered', 'daily'],
  samples: [
    { name: 'a new player', keys: {} },
    { name: 'a classic run and Jar 1, played in the game', keys: played },
    { name: 'some of everything', keys: middle },
    { name: 'a save from before the modes: the best and the largest fruit', keys: { 'fruit-merge-best': 610, 'fruit-merge-discovered': 6 } },
    { name: 'everything', keys: everything }
  ]
});

describe('Fruit Orbit adapter', () => {
  it('is wired to the module and found by the shell', async () => {
    expect(fruitMerge.progress).toBe(adapter);
    expect(hasProgressAdapter('fruit-merge')).toBe(true);
    expect(await loadProgressAdapter('fruit-merge')).toBe(adapter);
    expect(adapter.progressKeys).toEqual(['puzzle-stars', 'fruit-merge-best', 'fruit-merge-discovered', 'daily']);
    expect(adapter.deviceKeys ?? []).toEqual([]);
  });

  it('reads what the game wrote: Jar 1 with three stars, Jar 2 opened, the classic best', () => {
    expect(played['puzzle-stars']).toEqual(starList([3])); expect(played.mode).toBe('puzzle'); expect(played['puzzle-index']).toBe(1);
    const best = played['fruit-merge-best'] as number;
    expect(best).toBeGreaterThan(0);
    const discovered = readDiscovered(memoryStorage(played));
    expect(adapter.toRecords(memoryStorage(played))).toEqual([
      unitRecord('jar-1', { stars: 3 }), unitRecord('jar-2', { status: 0 }), unitRecord('classic', { kind: 'mode', status: 1, best, better: 'high' }),
      ...(discovered > MAX_DROP_TIER ? [unitRecord('discovered', { kind: 'mode', status: 1, best: discovered, better: 'high' })] : [])
    ]);
    expect(adapter.resumeUnit!(memoryStorage(played))).toBe('jar-2');
  });

  it('reads every kind of progress: jars with stars, the classic best, the largest fruit, the daily', () => {
    expect(adapter.toRecords(memoryStorage(middle))).toEqual([
      unitRecord('jar-1', { stars: 3 }), unitRecord('jar-2', { stars: 2 }), unitRecord('jar-3', { stars: 1 }), unitRecord('jar-5', { stars: 2 }), unitRecord('jar-6', { stars: 1 }), unitRecord('jar-7', { stars: 1 }),
      unitRecord('classic', { kind: 'mode', status: 1, best: 2480, better: 'high' }), unitRecord('discovered', { kind: 'mode', status: 1, best: 7, better: 'high' }),
      unitRecord('daily', { kind: 'mode', best: 6, better: 'high', plays: 14 })
    ]);
    expect(adapter.toRecords(memoryStorage(everything)).find((record) => record.unit === 'discovered')).toEqual(unitRecord('discovered', { kind: 'mode', best: TOP_TIER, better: 'high' }));
  });

  it('a better remote raises each key it covers and nothing else: mode, skin, missions and today\'s streak stay', () => {
    const storage = memoryStorage(middle);
    adapter.absorb(storage, stamp([
      unitRecord('jar-2', { stars: 3 }), unitRecord('jar-4', { stars: 1 }), unitRecord('jar-8', { stars: 2 }), unitRecord('jar-9', { status: 1, stars: 3 }), unitRecord('jar-1', { stars: 1 }),
      unitRecord('classic', { kind: 'mode', status: 1, best: 4000, better: 'high' }), unitRecord('discovered', { kind: 'mode', status: 1, best: 9, better: 'high' }), unitRecord('daily', { kind: 'mode', best: 9, better: 'high', plays: 30 })
    ]));
    expect(Object.fromEntries(storage.values)).toEqual({ ...middle, 'puzzle-stars': starList([3, 3, 1, 1, 2, 1, 1, 2]), 'fruit-merge-best': 4000, 'fruit-merge-discovered': 9, daily: { ...daily, bestStreak: 9, played: 30 } });
    expect([...storage.writes].sort()).toEqual(['daily', 'fruit-merge-best', 'fruit-merge-discovered', 'puzzle-stars']);
  });

  it('unlocks follow: the jar after a newly starred one is open, and a larger fruit opens its jar skins', () => {
    const storage = memoryStorage({ 'puzzle-stars': starList([1, 1, 1]) });
    const open = () => { const stars = readPuzzleStars(storage); return JAR_PUZZLES.map((_, i) => i).filter((i) => puzzleOpen(i, stars)).map((i) => i + 1); };
    expect(open()).toEqual([1, 2, 3, 4]);
    adapter.absorb(storage, stamp([unitRecord('jar-4', { stars: 2 }), unitRecord('jar-5', { stars: 1 }), unitRecord('discovered', { kind: 'mode', status: 1, best: TOP_TIER, better: 'high' })]));
    expect(open()).toEqual([1, 2, 3, 4, 5, 6]);
    const g = mount(storage);
    g.click('[data-fo=menu]');
    expect([...g.host.querySelectorAll<HTMLButtonElement>('[data-skin]')].every((button) => !button.disabled)).toBe(true);
  });

  it('a worse remote writes nothing', () => {
    const storage = memoryStorage(middle);
    adapter.absorb(storage, stamp([
      unitRecord('jar-1', { stars: 1 }), unitRecord('jar-2', { stars: 0 }), unitRecord('jar-4', { status: 1, stars: 3 }),
      unitRecord('classic', { kind: 'mode', status: 1, best: 2479, better: 'high' }), unitRecord('discovered', { kind: 'mode', status: 1, best: 6, better: 'high' }), unitRecord('daily', { kind: 'mode', best: 1, better: 'high', plays: 1 })
    ]));
    expect(storage.writes).toEqual([]); expect(Object.fromEntries(storage.values)).toEqual(middle);
  });

  it('clamps what the game cannot produce: stars to three, the fruit to the top tier, the score to a whole number', () => {
    const storage = memoryStorage();
    adapter.absorb(storage, stamp([
      unitRecord('jar-1', { stars: 99 }), unitRecord('jar-2', { stars: 0 }), unitRecord('jar-21', { stars: 3 }), unitRecord('jar-0', { stars: 3 }), unitRecord('jar-3', { kind: 'mode', stars: 3 }),
      unitRecord('classic', { kind: 'mode', best: 77.9, better: 'high' }), unitRecord('discovered', { kind: 'mode', best: 500, better: 'high' })
    ]));
    expect(Object.fromEntries(storage.values)).toEqual({ 'puzzle-stars': starList([3, 1]), 'fruit-merge-best': 77, 'fruit-merge-discovered': TOP_TIER });
    const low = memoryStorage({ 'fruit-merge-best': 10 });
    adapter.absorb(low, stamp([unitRecord('discovered', { kind: 'mode', best: 3, better: 'high' }), unitRecord('classic', { kind: 'mode', best: 5000, better: 'low' }), unitRecord('classic', { kind: 'level', best: 5000, better: 'high' })]));
    expect(low.writes).toEqual([]); // a fruit that can be dropped is no discovery; a best pointing the wrong way is not a score
  });

  it('reads odd saves through the game\'s readers', () => {
    const storage = memoryStorage({ 'puzzle-stars': [3, 'x', 7, -2, 1.9], 'fruit-merge-best': '900', 'fruit-merge-discovered': 99, mode: 'nonsense', 'puzzle-index': 99 });
    expect(adapter.toRecords(storage)).toEqual([unitRecord('jar-1', { stars: 3 }), unitRecord('jar-3', { stars: 3 }), unitRecord('jar-5', { stars: 1 }), unitRecord('discovered', { kind: 'mode', best: TOP_TIER, better: 'high' })]);
    expect(adapter.resumeUnit!(storage)).toBe('classic');
  });

  it('resumeUnit: classic for a new player, the mode last played, the Jar puzzle last chosen', () => {
    expect(adapter.resumeUnit!(memoryStorage())).toBe('classic');
    expect(adapter.resumeUnit!(memoryStorage(middle))).toBe('daily');
    expect(adapter.resumeUnit!(memoryStorage(everything))).toBe(`jar-${N}`);
  });

  it('"continue" in the game itself: a second device that absorbed the account opens on the same jar and its menus show the same stars and best', () => {
    const first = memoryStorage({ ...middle, mode: 'puzzle', 'puzzle-index': 7 });
    // The account carries the records and the keys; the newest copy of each key arrives first, then the adapter raises them.
    const second = memoryStorage({ mode: 'puzzle', 'puzzle-index': 7, 'puzzle-stars': starList([1]), 'fruit-merge-best': 50 });
    adapter.absorb(second, stamp(adapter.toRecords(first)));
    const g = mount(second);
    expect(g.host.querySelector('[data-fo=menu]')!.textContent).toContain('8'); // straight into Jar 8
    g.click('[data-fo=menu]');
    const detail = (mode: string) => g.host.querySelector<HTMLElement>(`[data-mode="${mode}"]`)!.textContent!;
    expect(detail('classic')).toContain('Best 2480'); expect(detail('puzzle')).toContain(`★ 10/${N * 3}`);
    expect([...g.host.querySelectorAll<HTMLButtonElement>('[data-skin]')].map((button) => button.disabled)).toEqual(JAR_SKINS.map((skin) => skin.unlock > 7));
    g.click('[data-mode=puzzle]');
    const cells = [...g.host.querySelectorAll<HTMLButtonElement>('[data-puzzle]')];
    const gold = (cell: HTMLElement) => { const first = cell.querySelector('span')?.firstChild; return first?.nodeType === Node.TEXT_NODE ? first.textContent!.length : 0; };
    expect(cells.map(gold)).toEqual(starList([3, 2, 1, 0, 2, 1, 1]));
    expect(cells.filter((cell) => !cell.disabled).map((cell) => Number(cell.dataset.puzzle) + 1)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});
