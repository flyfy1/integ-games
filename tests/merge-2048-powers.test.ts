import { afterEach, describe, expect, it, vi } from 'vitest';
import game from '../src/games/merge-2048';
import type { GameServices } from '../src/core/game-types';
import { seededRandom } from '../src/core/services';
import { resolveMove, tilesFromBoard, type Board, type Cell, type Direction } from '../src/games/merge-2048/logic';
import { PIN_CHARGE, pinAfterMove, resolveMoveChained, resolvePowerMove, sweptTiles } from '../src/games/merge-2048/powers';

const ids = () => { let id = 1; return () => id++; };
const row = (cells: number[]): Board => [cells, [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
const chained = (board: Board, direction: Direction = 'left', pin: Cell | null = null) => { const next = ids(); return resolveMoveChained(tilesFromBoard(board, next), direction, next, 4, pin); };

describe('Powers rules', () => {
  it('chains along a line, one link at a time', () => {
    expect(chained(row([2, 2, 4, 8])).board[0]).toEqual([16, 0, 0, 0]);
    expect(chained(row([8, 4, 2, 2])).board[0]).toEqual([16, 0, 0, 0]);
    expect(chained(row([2, 2, 2, 2])).board[0]).toEqual([8, 0, 0, 0]);
    expect(chained(row([4, 2, 2, 8])).board[0]).toEqual([16, 0, 0, 0]);
    const r = chained(row([2, 2, 4, 8]));
    expect([r.chain, r.gained, r.stages.map((s) => s.tiles.map((t) => t.value))]).toEqual([3, 28, [[4, 4, 8], [8, 8], [16]]]);
  });

  it('is the classic slide until the game has made a 16', () => {
    const random = seededRandom(3);
    for (let i = 0; i < 200; i++) {
      const board = Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => (random() < .4 ? 0 : 2 ** (1 + Math.floor(random() * 3)))));
      for (const d of ['up', 'down', 'left', 'right'] as const) {
        const a = ids(), b = ids(), plain = resolveMove(tilesFromBoard(board, a), d, a), power = resolvePowerMove(tilesFromBoard(board, b), d, b, 8, { x: 0, y: 0 });
        expect([power.board, power.gained, power.changed]).toEqual([plain.board, plain.gained, plain.changed]);
      }
    }
  });

  it('a pinned tile is a wall, takes an equal tile in, and is spent by the move', () => {
    const pin = { x: 2, y: 0 };
    expect(chained(row([0, 2, 64, 4]), 'left', pin).board[0]).toEqual([2, 0, 64, 4]);
    expect(chained(row([0, 2, 64, 64]), 'left', pin).board[0]).toEqual([2, 0, 128, 0]);
    expect(pinAfterMove({ pin, charge: PIN_CHARGE }, 64, 1)).toEqual({ pin: null, charge: 0, ricochet: false });
    expect(pinAfterMove({ pin: null, charge: 3 }, 64, 0).charge).toBe(4);
    const back = chained(row([0, 8, 4, 4]), 'left', { x: 1, y: 0 });
    expect(back.board[0]).toEqual([0, 16, 0, 0]);
    expect(pinAfterMove({ pin: { x: 1, y: 0 }, charge: PIN_CHARGE }, 64, back.pinChain)).toEqual({ pin: null, charge: PIN_CHARGE, ricochet: true });
  });

  it('sweeps only the smallest tier, only after three links, only from 256', () => {
    const r = chained([[4, 4, 8, 16], [2, 64, 2, 0], [0, 0, 0, 4], [0, 0, 0, 0]]);
    expect(sweptTiles(r.tiles, r.links, 128)).toEqual([]);
    expect(sweptTiles(r.tiles, r.links, 256).map((t) => t.value)).toEqual([2, 2]);
    const two = chained([[4, 4, 8, 0], [2, 64, 2, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
    expect(sweptTiles(two.tiles, two.links, 256)).toEqual([]);
  });
});

let done: (() => void) | undefined;
afterEach(() => { done?.(); done = undefined; vi.restoreAllMocks(); vi.useRealTimers(); });
function cabinet(seed: Record<string, unknown> = {}, reduced = true) {
  const values = new Map<string, unknown>(Object.entries(seed));
  const services: GameServices = {
    storage: { get: <T>(key: string, fallback: T) => (values.has(key) ? values.get(key) as T : fallback), set: (key, value) => { values.set(key, JSON.parse(JSON.stringify(value))); }, remove: (key) => { values.delete(key); } },
    sound: { muted: true, setMuted: () => undefined, stop: () => undefined, play: () => undefined },
    random: seededRandom(4), reportScore: vi.fn(), reportComplete: vi.fn(), isReducedMotion: reduced
  };
  const host = document.createElement('div'); document.body.append(host);
  const controller = game.mount(host, services); done = () => { controller.destroy(); host.remove(); };
  const press = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  return { values, services, host, controller, press, save: () => values.get('save-powers') as { board: Board; pin: Cell | null; pinCharge: number; score: number }, card: () => host.querySelector<HTMLElement>('[data-find]')! };
}

describe('Powers cabinet', () => {
  it('a new player starts on Powers; the first 16 shows the chain card, and closing it does not move the board', () => {
    let now = 1000; vi.spyOn(performance, 'now').mockImplementation(() => now);
    const g = cabinet();
    expect(g.host.querySelector('[data-mode="powers"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(g.values.size).toBe(0);
    for (let i = 0; i < 80 && g.card().hidden; i++) g.press(['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp'][i % 4]);
    expect(g.card().textContent).toContain('Chain');
    const before = JSON.stringify(g.save());
    g.press('ArrowLeft'); expect(g.card().hidden).toBe(false);
    now += 1000; g.press('ArrowLeft');
    expect(g.card().hidden).toBe(true); expect(JSON.stringify(g.save())).toBe(before);
    expect(g.services.reportScore).not.toHaveBeenCalled();
    expect(g.values.has('best')).toBe(false); expect(g.values.has('best-tile')).toBe(false); expect(g.values.get('best-tile-powers')).toBe(16);
  });

  it('the sweep card never traps the game: Esc closes it without pausing, a pause leaves it closable, and it goes by itself', () => {
    vi.useFakeTimers();
    const near = { mode: 'powers', 'best-tile-powers': 128, 'save-powers': { board: [[128, 128, 8, 4], [4, 16, 2, 0], [2, 0, 0, 0], [0, 0, 0, 0]], score: 1500, peak: 128 } };
    // The shell listens on the window before any game mounts, and pauses on an Esc nobody claimed.
    const shellPause = vi.fn(), shell = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) shellPause(); };
    window.addEventListener('keydown', shell);
    const esc = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    try {
      let g = cabinet(near); g.press('ArrowLeft');
      expect(g.card().textContent).toContain('Sweep');
      const board = JSON.stringify(g.save().board);
      esc(); expect(g.card().hidden).toBe(false); // too soon to have been seen, but still not a pause
      vi.advanceTimersByTime(800); esc();
      expect(g.card().hidden).toBe(true); expect(shellPause).not.toHaveBeenCalled(); expect(JSON.stringify(g.save().board)).toBe(board);
      done!(); g = cabinet(near); g.press('ArrowLeft'); g.controller.pause();
      vi.advanceTimersByTime(8000); expect(g.card().hidden).toBe(true);
      const stuck = Object.fromEntries(g.values); done!(); g = cabinet(stuck);
      expect(g.card().hidden).toBe(true); g.press('ArrowDown'); expect(JSON.stringify(g.save().board)).not.toBe(board);
      // The card sits inside the board's own stacking context, below the shell's pause overlay.
      expect(document.getElementById('merge-2048-style')!.textContent).toMatch(/\.m48-table\{isolation:isolate/);
    } finally { window.removeEventListener('keydown', shell); }
  });

  it('a save from before Powers opens as it was and writes nothing', () => {
    const save = { board: row([2, 4, 8, 16]), score: 96, undos: 1 };
    const g = cabinet({ save, best: 5200 });
    expect(g.host.querySelector('[data-mode="classic"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(g.host.querySelector('[data-score]')!.textContent).toBe('96');
    expect([...g.values.keys()]).toEqual(['save', 'best']);
    expect(g.host.querySelector('.is-new')?.getAttribute('data-mode')).toBe('powers');
    g.host.querySelector<HTMLElement>('[data-mode="powers"]')!.click();
    expect(g.host.querySelector('.is-new')).toBeNull(); expect(g.values.get('save')).toEqual(save); expect(g.values.get('best')).toBe(5200);
  });

  it('pins and unpins without spending a move, survives a reload, holds for one move, and undo brings the pin back', () => {
    const save = { board: [[64, 0, 0, 0], [2, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], score: 300, peak: 64, undos: 2 };
    let g = cabinet({ mode: 'powers', 'save-powers': save, 'best-tile-powers': 64 });
    g.press('p'); g.press('Enter'); expect(g.save().pin).toEqual({ x: 0, y: 0 }); expect(g.save().board).toEqual(save.board);
    g.press('p'); g.press('Enter'); expect(g.save().pin).toBeNull();
    g.press('p'); g.press('Enter');
    const stored = Object.fromEntries(g.values); done!(); g = cabinet(stored);
    expect(g.host.querySelectorAll('.is-pinned')).toHaveLength(1);
    g.press('ArrowRight');
    expect(g.save().board[0][0]).toBe(64); expect(g.save().board[1][3]).toBe(2); expect(g.save()).toMatchObject({ pin: null, pinCharge: 0 });
    g.press('p'); expect(g.host.querySelector('[data-status]')!.textContent).toContain('12 moves');
    const after = Object.fromEntries(g.values); done!(); g = cabinet(after);
    g.press('u'); expect(g.save()).toMatchObject({ pin: { x: 0, y: 0 }, pinCharge: 12, board: save.board });
  });

  it('a new swipe during a chain skips to its end instead of waiting', () => {
    vi.useFakeTimers();
    const g = cabinet({ mode: 'powers', 'save-powers': { board: row([2, 2, 4, 8]), score: 0, peak: 16 }, 'best-tile-powers': 16 }, false);
    g.press('ArrowLeft'); vi.advanceTimersByTime(160);
    expect(g.host.querySelectorAll('.merge-tile')).toHaveLength(3);
    const score = g.save().board; g.press('ArrowRight');
    expect(g.save().board).not.toEqual(score);
    vi.advanceTimersByTime(150); expect(g.host.querySelectorAll('.tile-16')).toHaveLength(1);
  });
});
