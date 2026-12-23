import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasProgressAdapter, loadProgressAdapter } from '../src/core/catalog';
import type { GameServices } from '../src/core/game-types';
import { unitRecord, type ProgressRecord } from '../src/core/progress';
import merge2048 from '../src/games/merge-2048';
import adapter from '../src/games/merge-2048/progress-adapter';
import { optimum } from '../src/games/merge-2048/puzzle-search';
import { MOVE_PUZZLES } from '../src/games/merge-2048/puzzles';
import { puzzleOpen, readPuzzleStars } from '../src/games/merge-2048/save';
import { adapterContract, memoryStorage, type MemoryStorage } from './fixtures/adapter-contract';

const stamp = (records: ProgressRecord[]) => records.map((record) => ({ ...record, updatedAt: 5000, firstClearedAt: record.status === 2 ? 4000 : 0 }));
const N = MOVE_PUZZLES.length;
const starList = (first: number[]) => MOVE_PUZZLES.map((_, i) => first[i] ?? 0);
const arrow = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' } as const;
const live: (() => void)[] = [];
const unmount = () => { for (const done of live.splice(0)) done(); document.body.replaceChildren(); };
afterEach(unmount);
function mount(storage: MemoryStorage, extra: Partial<GameServices> = {}) {
  let n = 5;
  const services: GameServices = { storage, sound: { muted: true, setMuted: () => undefined, stop: () => undefined, play: () => undefined }, random: () => { n = (1664525 * n + 1013904223) >>> 0; return n / 2 ** 32; }, reportScore: vi.fn(), reportComplete: vi.fn(), isReducedMotion: true, ...extra };
  const host = document.createElement('div'); document.body.append(host);
  const controller = merge2048.mount(host, services);
  live.push(() => controller.destroy());
  const press = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  const click = (selector: string) => host.querySelector<HTMLElement>(selector)!.click();
  const text = (selector: string) => host.querySelector(selector)!.textContent!;
  return { host, press, click, text };
}

/** Saves the game itself wrote: some moves on the classic and the 3×3 board, then Move puzzle 1 solved at par and "Next puzzle". */
function playedKeys(): Record<string, unknown> {
  const storage = memoryStorage({ mode: 'classic' }), g = mount(storage);
  for (let i = 0; i < 12; i++) for (const key of ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown']) g.press(key);
  g.click('[data-mode="small"]');
  for (const key of ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) g.press(key);
  g.click('[data-modes] [data-mode="puzzle"]'); g.click('[data-puzzle="0"]');
  for (const d of optimum(MOVE_PUZZLES[0], MOVE_PUZZLES[0].par)!.line) g.press(arrow[d]);
  g.click('[data-m48="next"]');
  unmount();
  return Object.fromEntries(storage.values);
}
const played = playedKeys();
const daily = { lastKey: '2026-12-09', streak: 3, bestStreak: 5, played: 12, scores: { '2026-12-09': 1840 } };
const board = { board: [[2, 4, 8, 16], [0, 0, 2, 4], [0, 0, 0, 2], [0, 0, 0, 0]], score: 96, won: false, undos: 1, peak: 16, rec: 5200, prev: null };
const middle = { mode: 'stones', 'puzzle-index': 6, 'puzzle-stars': starList([3, 2, 1, 0, 2, 1, 1]), best: 5200, 'best-3': 310, 'best-5': 14_000, 'best-stones': 2100, 'best-tile': 512, save: board, daily };
const everything = { mode: 'puzzle', 'puzzle-index': N - 1, 'puzzle-stars': starList(Array(N).fill(3)), best: 180_000, 'best-3': 2000, 'best-5': 900_000, 'best-stones': 60_000, 'best-powers': 70_000, 'best-tile': 8192, 'best-tile-powers': 4096, daily: { ...daily, bestStreak: 90, played: 300 } };

adapterContract('2048 Merge', adapter, {
  saveKeys: ['puzzle-stars', 'best', 'best-3', 'best-5', 'best-stones', 'best-powers', 'best-tile', 'best-tile-powers', 'daily'],
  samples: [
    { name: 'a new player', keys: {} },
    { name: 'two boards and Move puzzle 1, played in the game', keys: played },
    { name: 'some of everything', keys: middle },
    { name: 'a save from before the modes: one board, a best and a best tile', keys: { save: board, best: 5200, 'best-tile': 512 } },
    { name: 'everything', keys: everything }
  ]
});

describe('2048 Merge adapter', () => {
  it('is wired to the module and found by the shell', async () => {
    expect(merge2048.progress).toBe(adapter);
    expect(hasProgressAdapter('merge-2048')).toBe(true);
    expect(await loadProgressAdapter('merge-2048')).toBe(adapter);
    expect(adapter.progressKeys).toEqual(['puzzle-stars', 'best', 'best-3', 'best-5', 'best-stones', 'best-powers', 'best-tile', 'best-tile-powers', 'daily']);
    expect(adapter.deviceKeys ?? []).toEqual([]);
  });

  it('reads what the game wrote: Move puzzle 1 with three stars, puzzle 2 opened, a best per board played and the largest classic tile', () => {
    expect(played['puzzle-stars']).toEqual(starList([3])); expect(played.mode).toBe('puzzle'); expect(played['puzzle-index']).toBe(1);
    const best = played.best as number, small = played['best-3'] as number, tile = played['best-tile'] as number;
    expect(best).toBeGreaterThan(0); expect(small).toBeGreaterThan(0); expect(tile).toBeGreaterThanOrEqual(8);
    expect(played.save).toBeDefined(); expect(played['save-3']).toBeDefined();
    expect(adapter.toRecords(memoryStorage(played))).toEqual([
      unitRecord('puzzle-1', { stars: 3 }), unitRecord('puzzle-2', { status: 0 }),
      unitRecord('classic', { kind: 'mode', status: 1, best, better: 'high' }), unitRecord('small', { kind: 'mode', status: 1, best: small, better: 'high' }),
      unitRecord('classic-tile', { kind: 'mode', status: 1, best: tile, better: 'high' })
    ]);
    expect(adapter.resumeUnit!(memoryStorage(played))).toBe('puzzle-2');
  });

  it('reads every kind of progress: puzzles with stars, a record per board with its best, the daily', () => {
    expect(adapter.toRecords(memoryStorage(middle))).toEqual([
      unitRecord('puzzle-1', { stars: 3 }), unitRecord('puzzle-2', { stars: 2 }), unitRecord('puzzle-3', { stars: 1 }), unitRecord('puzzle-5', { stars: 2 }), unitRecord('puzzle-6', { stars: 1 }), unitRecord('puzzle-7', { stars: 1 }),
      unitRecord('classic', { kind: 'mode', status: 1, best: 5200, better: 'high' }), unitRecord('small', { kind: 'mode', status: 1, best: 310, better: 'high' }),
      unitRecord('large', { kind: 'mode', status: 1, best: 14_000, better: 'high' }), unitRecord('stones', { kind: 'mode', status: 1, best: 2100, better: 'high' }),
      unitRecord('classic-tile', { kind: 'mode', status: 1, best: 512, better: 'high' }), unitRecord('daily', { kind: 'mode', best: 5, better: 'high', plays: 12 })
    ]);
  });

  it('a better remote raises each key it covers and nothing else: the board in progress, the mode and today\'s streak stay', () => {
    const storage = memoryStorage(middle);
    adapter.absorb(storage, stamp([
      unitRecord('puzzle-2', { stars: 3 }), unitRecord('puzzle-4', { stars: 1 }), unitRecord('puzzle-8', { stars: 2 }), unitRecord('puzzle-9', { status: 1, stars: 3 }), unitRecord('puzzle-1', { stars: 1 }),
      unitRecord('classic', { kind: 'mode', status: 1, best: 9000, better: 'high' }), unitRecord('small', { kind: 'mode', status: 1, best: 100, better: 'high' }), unitRecord('large', { kind: 'mode', status: 1, best: 14_001, better: 'high' }),
      unitRecord('classic-tile', { kind: 'mode', status: 1, best: 1024, better: 'high' }), unitRecord('daily', { kind: 'mode', best: 9, better: 'high', plays: 30 })
    ]));
    expect(Object.fromEntries(storage.values)).toEqual({ ...middle, 'puzzle-stars': starList([3, 3, 1, 1, 2, 1, 1, 2]), best: 9000, 'best-5': 14_001, 'best-tile': 1024, daily: { ...daily, bestStreak: 9, played: 30 } });
    expect([...storage.writes].sort()).toEqual(['best', 'best-5', 'best-tile', 'daily', 'puzzle-stars']);
  });

  it('unlocks follow: the puzzle after a newly starred one is open', () => {
    const storage = memoryStorage({ 'puzzle-stars': starList([1, 1, 1]) });
    const open = () => { const stars = readPuzzleStars(storage); return MOVE_PUZZLES.map((_, i) => i).filter((i) => puzzleOpen(i, stars)).map((i) => i + 1); };
    expect(open()).toEqual([1, 2, 3, 4]);
    adapter.absorb(storage, stamp([unitRecord('puzzle-4', { stars: 2 }), unitRecord('puzzle-5', { stars: 1 })]));
    expect(open()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('a worse remote writes nothing', () => {
    const storage = memoryStorage(middle);
    adapter.absorb(storage, stamp([
      unitRecord('puzzle-1', { stars: 1 }), unitRecord('puzzle-2', { stars: 0 }), unitRecord('puzzle-4', { status: 1, stars: 3 }),
      unitRecord('classic', { kind: 'mode', status: 1, best: 5199, better: 'high' }), unitRecord('stones', { kind: 'mode', status: 1, best: 2100, better: 'high' }),
      unitRecord('classic-tile', { kind: 'mode', status: 1, best: 256, better: 'high' }), unitRecord('daily', { kind: 'mode', best: 1, better: 'high', plays: 1 })
    ]));
    expect(storage.writes).toEqual([]); expect(Object.fromEntries(storage.values)).toEqual(middle);
  });

  it('clamps what the game cannot produce: stars to three, scores to whole numbers, the tile to a power of two a board can hold', () => {
    const storage = memoryStorage();
    adapter.absorb(storage, stamp([
      unitRecord('puzzle-1', { stars: 99 }), unitRecord('puzzle-2', { stars: 0 }), unitRecord('puzzle-31', { stars: 3 }), unitRecord('puzzle-0', { stars: 3 }), unitRecord('puzzle-3', { kind: 'mode', stars: 3 }),
      unitRecord('classic', { kind: 'mode', best: 1e12, better: 'high' }), unitRecord('small', { kind: 'mode', best: 77.9, better: 'high' }), unitRecord('large', { kind: 'mode', best: 500, better: 'low' }),
      unitRecord('stones', { kind: 'level', best: 500, better: 'high' }), unitRecord('classic-tile', { kind: 'mode', best: 1000, better: 'high' })
    ]));
    expect(Object.fromEntries(storage.values)).toEqual({ 'puzzle-stars': starList([3, 1]), best: 1e9, 'best-3': 77, 'best-tile': 512 });
    adapter.absorb(storage, stamp([unitRecord('classic-tile', { kind: 'mode', best: 1e12, better: 'high' })]));
    expect(storage.get('best-tile', 0)).toBe(131_072);
  });

  it('reads odd saves through the game\'s readers', () => {
    const storage = memoryStorage({ 'puzzle-stars': [3, 'x', 7, -2, 1.9], best: '900', 'best-3': -4, 'best-tile': 300, mode: 'nonsense', 'puzzle-index': 99 });
    expect(adapter.toRecords(storage)).toEqual([unitRecord('puzzle-1', { stars: 3 }), unitRecord('puzzle-3', { stars: 3 }), unitRecord('puzzle-5', { stars: 1 }), unitRecord('classic-tile', { kind: 'mode', status: 1, best: 256, better: 'high' })]);
    expect(adapter.resumeUnit!(storage)).toBe('classic');
  });

  it('resumeUnit: the Powers board for a new player, the board last played, the Move puzzle last chosen', () => {
    expect(adapter.resumeUnit!(memoryStorage())).toBe('powers');
    expect(adapter.resumeUnit!(memoryStorage({ save: board }))).toBe('classic');
    expect(adapter.resumeUnit!(memoryStorage({ best: 40 }))).toBe('classic');
    expect(adapter.resumeUnit!(memoryStorage(middle))).toBe('stones');
    expect(adapter.resumeUnit!(memoryStorage(everything))).toBe(`puzzle-${N}`);
  });

  it('"continue" in the game itself: a second device that absorbed the account opens on the same puzzle, and the picker and each board show the same stars and bests', () => {
    const first = memoryStorage({ ...middle, mode: 'puzzle', 'puzzle-index': 7 });
    // The account carries the records and the keys; the newest copy of each key arrives first, then the adapter raises them.
    const second = memoryStorage({ mode: 'puzzle', 'puzzle-index': 7, 'puzzle-stars': starList([1]), best: 50 });
    adapter.absorb(second, stamp(adapter.toRecords(first)));
    const g = mount(second);
    expect(g.text('[data-score]')).toBe(`0/${MOVE_PUZZLES[7].moves}`); // straight into puzzle 8
    g.click('[data-modes] [data-mode="puzzle"]');
    expect(g.text('[data-panel]')).toContain(`★ 10/${N * 3}`);
    const cells = [...g.host.querySelectorAll<HTMLButtonElement>('[data-puzzle]')];
    expect(cells.map((cell) => (cell.querySelector('small')!.textContent!.match(/★/g) ?? []).length)).toEqual(starList([3, 2, 1, 0, 2, 1, 1]));
    expect(cells.filter((cell) => !cell.disabled).map((cell) => Number(cell.dataset.puzzle) + 1)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(cells[7].classList.contains('is-current')).toBe(true);
    for (const [mode, best] of [['classic', 5200], ['small', 310], ['large', 14_000], ['stones', 2100]] as const) {
      g.click(`[data-modes] [data-mode="${mode}"]`);
      expect(g.text('[data-best]').replace(/\D/g, ''), mode).toBe(String(best));
    }
  });
});
