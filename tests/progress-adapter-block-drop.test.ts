import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasProgressAdapter, loadProgressAdapter } from '../src/core/catalog';
import type { GameServices } from '../src/core/game-types';
import { unitRecord, type ProgressRecord } from '../src/core/progress';
import blockDrop from '../src/games/block-drop';
import { DIG_PUZZLES } from '../src/games/block-drop/modes';
import adapter from '../src/games/block-drop/progress-adapter';
import { digOpen, readDigStars, readSprint, readUltra } from '../src/games/block-drop/save';
import { adapterContract, memoryStorage, type MemoryStorage } from './fixtures/adapter-contract';

const stamp = (records: ProgressRecord[]) => records.map((record) => ({ ...record, updatedAt: 5000, firstClearedAt: record.status === 2 ? 4000 : 0 }));
const N = DIG_PUZZLES.length;
const starList = (first: number[]) => DIG_PUZZLES.map((_, i) => first[i] ?? 0);
const press = (root: Element, key: string) => { root.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); root.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true })); };
const live: { destroy(): void }[] = [];
const unmount = () => { for (const ctl of live.splice(0)) ctl.destroy(); document.body.replaceChildren(); };
afterEach(unmount);
function mount(storage: MemoryStorage, extra: Partial<GameServices> = {}) {
  const host = document.createElement('div'); document.body.append(host);
  let n = 5;
  const services: GameServices = { storage, sound: { muted: true, play: vi.fn(), stop: vi.fn(), setMuted: vi.fn() }, random: () => { n = (1664525 * n + 1013904223) >>> 0; return n / 2 ** 32; }, reportScore: vi.fn(), reportComplete: vi.fn(), isReducedMotion: true, ...extra };
  const ctl = blockDrop.mount(host, services);
  live.push(ctl);
  const frame = vi.mocked(requestAnimationFrame).mock.calls.at(-1)![0];
  let t = performance.now();
  const run = (frames: number, step = 50) => { for (let i = 0; i < frames; i++) { t += step; frame(t); } };
  return { host, canvas: host.querySelector('canvas')!, panel: host.querySelector<HTMLElement>('[role=dialog]')!, bar: host.querySelector<HTMLElement>('[data-mode-bar]')!, run };
}

/** Saves the cabinet itself wrote: a Marathon run to the top, then Dig 1 solved for three stars and "Next puzzle". */
function playedKeys(): Record<string, unknown> {
  const storage = memoryStorage();
  let m = mount(storage);
  for (let i = 0; i < 60; i++) press(m.canvas, ' ');
  m.run(10);
  unmount();
  storage.set('mode', 'dig'); storage.set('dig-index', 0); // (what choosing Dig 1 in the menu stores)
  m = mount(storage);
  press(m.canvas, 'ArrowUp'); press(m.canvas, 'ArrowLeft'); press(m.canvas, ' ');
  m.run(10);
  m.panel.querySelector<HTMLElement>('[data-next]')!.click();
  unmount();
  return Object.fromEntries(storage.values);
}
const played = playedKeys();
const daily = { lastKey: '2026-12-09', streak: 2, bestStreak: 4, played: 9, scores: { '2026-12-09': 3100 } };
const middle = {
  mode: 'sprint', 'dig-index': 6, 'dig-stars': starList([3, 2, 1, 0, 2, 1, 1]), 'block-drop-best': 12_400,
  sprint: { best: 95_300, marks: Array.from({ length: 40 }, (_, i) => Math.round(95_300 * (i + 1) / 40)) }, ultra: { best: 4200, trace: Array.from({ length: 121 }, (_, i) => i * 35) },
  daily, 'daily-trace': { key: '2026-12-09', best: 3100, trace: [0, 100, 3100] }
};
const everything = { mode: 'dig', 'dig-index': N - 1, 'dig-stars': starList(Array(N).fill(3)), 'block-drop-best': 250_000, sprint: { best: 41_000, marks: [] }, ultra: { best: 30_000, trace: [] }, daily: { ...daily, bestStreak: 60, played: 200 } };

adapterContract('Block Drop', adapter, {
  saveKeys: ['dig-stars', 'block-drop-best', 'sprint', 'ultra', 'daily'],
  samples: [
    { name: 'a new player', keys: {} },
    { name: 'a Marathon run and Dig 1, played in the cabinet', keys: played },
    { name: 'some of everything', keys: middle },
    { name: 'a save from before the modes: only the best score', keys: { 'block-drop-best': 880 } },
    { name: 'everything', keys: everything }
  ]
});

describe('Block Drop adapter', () => {
  it('is wired to the module and found by the shell; today\'s pace line stays on the device', async () => {
    expect(blockDrop.progress).toBe(adapter);
    expect(hasProgressAdapter('block-drop')).toBe(true);
    expect(await loadProgressAdapter('block-drop')).toBe(adapter);
    expect(adapter.progressKeys).toEqual(['dig-stars', 'block-drop-best', 'sprint', 'ultra', 'daily']);
    expect(adapter.deviceKeys).toEqual(['daily-trace']);
  });

  it('reads what the cabinet wrote: Dig 1 with three stars, Dig 2 opened, the Marathon best', () => {
    expect(played['dig-stars']).toEqual(starList([3])); expect(played.mode).toBe('dig'); expect(played['dig-index']).toBe(1);
    const best = played['block-drop-best'] as number;
    expect(best).toBeGreaterThan(0);
    expect(adapter.toRecords(memoryStorage(played))).toEqual([
      unitRecord('dig-1', { stars: 3 }), unitRecord('dig-2', { status: 0 }), unitRecord('marathon', { kind: 'mode', status: 1, best, better: 'high' })
    ]);
    expect(adapter.resumeUnit!(memoryStorage(played))).toBe('dig-2');
  });

  it('reads every kind of progress: puzzles with stars, and one record per mode with its best and direction', () => {
    expect(adapter.toRecords(memoryStorage(middle))).toEqual([
      unitRecord('dig-1', { stars: 3 }), unitRecord('dig-2', { stars: 2 }), unitRecord('dig-3', { stars: 1 }), unitRecord('dig-5', { stars: 2 }), unitRecord('dig-6', { stars: 1 }), unitRecord('dig-7', { stars: 1 }),
      unitRecord('marathon', { kind: 'mode', status: 1, best: 12_400, better: 'high' }), unitRecord('sprint', { kind: 'mode', best: 95_300, better: 'low' }),
      unitRecord('ultra', { kind: 'mode', best: 4200, better: 'high' }), unitRecord('daily', { kind: 'mode', best: 4, better: 'high', plays: 9 })
    ]);
  });

  it('a better remote raises each key it covers and nothing else: stars, bests, the longest streak; mode, puzzle, today\'s streak and pace line stay', () => {
    const storage = memoryStorage(middle);
    adapter.absorb(storage, stamp([
      unitRecord('dig-2', { stars: 3 }), unitRecord('dig-4', { stars: 1 }), unitRecord('dig-8', { stars: 2 }), unitRecord('dig-9', { status: 1, stars: 3 }), unitRecord('dig-1', { stars: 1 }),
      unitRecord('marathon', { kind: 'mode', status: 1, best: 20_000, better: 'high' }), unitRecord('sprint', { kind: 'mode', best: 80_000, better: 'low' }),
      unitRecord('ultra', { kind: 'mode', best: 5000, better: 'high' }), unitRecord('daily', { kind: 'mode', best: 8, better: 'high', plays: 20 })
    ]));
    expect(Object.fromEntries(storage.values)).toEqual({
      ...middle, 'dig-stars': starList([3, 3, 1, 1, 2, 1, 1, 2]), 'block-drop-best': 20_000,
      sprint: { best: 80_000, marks: [] }, ultra: { best: 5000, trace: [] }, // a best from elsewhere comes without its pace line
      daily: { ...daily, bestStreak: 8, played: 20 }
    });
    expect([...storage.writes].sort()).toEqual(['block-drop-best', 'daily', 'dig-stars', 'sprint', 'ultra']);
  });

  it('unlocks follow: the puzzle after a newly starred one is open', () => {
    const storage = memoryStorage({ 'dig-stars': starList([1, 1, 1]) });
    const open = () => { const stars = readDigStars(storage); return DIG_PUZZLES.map((_, i) => i).filter((i) => digOpen(i, stars)).map((i) => i + 1); };
    expect(open()).toEqual([1, 2, 3, 4]);
    adapter.absorb(storage, stamp([unitRecord('dig-4', { stars: 2 }), unitRecord('dig-5', { stars: 1 })]));
    expect(open()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('a worse remote writes nothing', () => {
    const storage = memoryStorage(middle);
    adapter.absorb(storage, stamp([
      unitRecord('dig-1', { stars: 1 }), unitRecord('dig-2', { stars: 0 }), unitRecord('dig-4', { status: 1, stars: 3 }),
      unitRecord('marathon', { kind: 'mode', status: 1, best: 12_399, better: 'high' }), unitRecord('sprint', { kind: 'mode', best: 95_301, better: 'low' }),
      unitRecord('ultra', { kind: 'mode', best: 4200, better: 'high' }), unitRecord('daily', { kind: 'mode', best: 1, better: 'high', plays: 1 })
    ]));
    expect(storage.writes).toEqual([]); expect(Object.fromEntries(storage.values)).toEqual(middle);
  });

  it('clamps what the game cannot produce, and ignores bests pointing the wrong way', () => {
    const storage = memoryStorage();
    adapter.absorb(storage, stamp([
      unitRecord('dig-1', { stars: 99 }), unitRecord('dig-2', { stars: 0 }), unitRecord('dig-21', { stars: 3 }), unitRecord('dig-0', { stars: 3 }), unitRecord('dig-3', { kind: 'mode', stars: 3 }),
      unitRecord('marathon', { kind: 'mode', best: 1e12, better: 'high' }), unitRecord('sprint', { kind: 'mode', best: 3, better: 'low' }), unitRecord('ultra', { kind: 'mode', best: 77.9, better: 'low' })
    ]));
    expect(Object.fromEntries(storage.values)).toEqual({ 'dig-stars': starList([3, 1]), 'block-drop-best': 1e9, sprint: { best: 10_000, marks: [] } });
    const again = memoryStorage({ sprint: { best: 60_000, marks: [1, 2] } });
    adapter.absorb(again, stamp([unitRecord('sprint', { kind: 'mode', best: 60_000, better: 'high' }), unitRecord('sprint', { kind: 'level', best: 20_000, better: 'low' })]));
    expect(again.writes).toEqual([]);
  });

  it('reads odd saves through the cabinet\'s readers: short or junk star lists, a Sprint never finished', () => {
    const storage = memoryStorage({ 'dig-stars': [3, 'x', 7, -2, 1.9], sprint: { best: null, marks: [] }, ultra: { best: 0, trace: [] }, 'block-drop-best': '900', mode: 'nonsense', 'dig-index': 99 });
    expect(adapter.toRecords(storage)).toEqual([unitRecord('dig-1', { stars: 3 }), unitRecord('dig-3', { stars: 3 }), unitRecord('dig-5', { stars: 1 })]);
    expect(adapter.resumeUnit!(storage)).toBe('marathon');
    expect(readSprint(storage).best).toBeNull(); expect(readUltra(storage).best).toBe(0);
  });

  it('resumeUnit: Marathon for a new player, the mode last played, the Dig puzzle last chosen', () => {
    expect(adapter.resumeUnit!(memoryStorage())).toBe('marathon');
    expect(adapter.resumeUnit!(memoryStorage(middle))).toBe('sprint');
    expect(adapter.resumeUnit!(memoryStorage(everything))).toBe(`dig-${N}`);
  });

  it('"continue" in the game itself: a second device that absorbed the account opens on the same puzzle and its menus show the same stars and bests', () => {
    const first = memoryStorage({ ...middle, mode: 'dig', 'dig-index': 7 });
    // The account carries the records and the keys; the keys the adapter covers arrive first, then it raises them.
    const second = memoryStorage({ mode: 'dig', 'dig-index': 7, 'dig-stars': starList([1]), 'block-drop-best': 50 });
    adapter.absorb(second, stamp(adapter.toRecords(first)));
    const m = mount(second);
    expect(m.bar.textContent).toContain(`Dig 8 · ${DIG_PUZZLES[7].name[0]}`);
    press(m.canvas, 'm');
    const detail = (mode: string) => m.panel.querySelector<HTMLElement>(`[data-mode="${mode}"]`)!.textContent!;
    expect(detail('marathon')).toContain('Best 12400'); expect(detail('sprint')).toContain('Best 1:35.3'); expect(detail('ultra')).toContain('Best 4200'); expect(detail('dig')).toContain(`★ 10/${N * 3}`);
    m.panel.querySelector<HTMLElement>('[data-mode=dig]')!.click();
    const cells = [...m.panel.querySelectorAll<HTMLButtonElement>('[data-dig]')];
    const gold = (cell: HTMLElement) => { const first = cell.querySelector('span')?.firstChild; return first?.nodeType === Node.TEXT_NODE ? first.textContent!.length : 0; };
    expect(cells.map(gold)).toEqual(starList([3, 2, 1, 0, 2, 1, 1]));
    expect(cells.filter((cell) => !cell.disabled).map((cell) => Number(cell.dataset.dig) + 1)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('a Sprint best that came from the account is shown in the menu, without a pace line of its own', () => {
    const storage = memoryStorage({ mode: 'sprint', sprint: { best: 95_300, marks: [1000, 2000] } });
    adapter.absorb(storage, stamp([unitRecord('sprint', { kind: 'mode', best: 80_000, better: 'low' })]));
    expect(readSprint(storage)).toEqual({ best: 80_000, marks: [] }); // the slower run's line times are not passed off as this one's
    const m = mount(storage);
    m.run(120, 50); // through the count-in and into the run: nothing throws without line times
    press(m.canvas, 'm');
    expect(m.panel.querySelector<HTMLElement>('[data-mode=sprint]')!.textContent).toContain('Best 1:20.0');
  });
});
