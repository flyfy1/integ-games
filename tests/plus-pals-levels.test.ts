import { describe, expect, it } from 'vitest';
import { LEVELS, WORLDS, levelById, levelsOfWorld, nextLevelId, teachOf } from '../src/games/plus-pals/levels';
import { initialState, isWon } from '../src/games/plus-pals/rules';
import { analyze, hintFrom, isStuck, naiveWins, par, solve } from '../src/games/plus-pals/solver';
import type { LevelDef } from '../src/games/plus-pals/types';
import { bruteDistance, play } from './plus-pals-helpers';

/** What each world may contain: biggest number, most pals, most monsters. */
const WORLD_RULES = [
  { cap: 5, pals: 4, monsters: 1 },
  { cap: 10, pals: 4, monsters: 2 },
  { cap: 10, pals: 5, monsters: 2 },
  { cap: 10, pals: 5, monsters: 2 },
  { cap: 20, pals: 6, monsters: 3 }
];

/**
 * A level's shape with the cell names taken away. Without neighbours-only the cells mean nothing, so the numbers
 * are enough; with it, the layout counts, up to sliding, turning and flipping the board.
 */
function signature(l: LevelDef): string {
  const head = `${l.cap}|${[...l.monsters].sort((a, b) => a - b)}|${l.scissors}|${l.rain ?? 0}`;
  if (!l.adjacency) return `${head}|free|${l.pieces.map(p => p.value).sort((a, b) => a - b)}`;
  const pts = l.pieces.map(p => ({ x: p.cell % l.cols, y: Math.floor(p.cell / l.cols), v: p.value }));
  const views: string[] = [];
  for (let turn = 0; turn < 8; turn += 1) {
    const moved = pts.map(({ x, y, v }) => { let a = x, b = y; if (turn & 1) a = -a; if (turn & 2) b = -b; if (turn & 4) [a, b] = [b, a]; return { a, b, v }; });
    const minA = Math.min(...moved.map(m => m.a)), minB = Math.min(...moved.map(m => m.b));
    views.push(moved.map(m => `${m.a - minA},${m.b - minB}=${m.v}`).sort().join(' '));
  }
  // The room for a cut piece to land in is part of the puzzle too.
  return `${head}|near|${l.scissors ? `${Math.min(l.cols, l.rows)}x${Math.max(l.cols, l.rows)}|` : ''}${views.sort()[0]}`;
}

describe('plus pals campaign', () => {
  it('is 5 worlds of 8 levels with ids 1-1 … 5-8 in order', () => {
    expect(WORLDS.map(w => w.id)).toEqual([1, 2, 3, 4, 5]);
    expect(LEVELS).toHaveLength(40);
    expect(LEVELS.map(l => l.id)).toEqual(WORLDS.flatMap(w => Array.from({ length: 8 }, (_, i) => `${w.id}-${i + 1}`)));
    for (const w of WORLDS) expect(levelsOfWorld(w.id).map(l => l.world)).toEqual(Array(8).fill(w.id));
    expect(levelById('3-4')?.id).toBe('3-4');
    expect(levelById('9-9')).toBeUndefined();
    expect(nextLevelId('1-1')).toBe('1-2');
    expect(nextLevelId('2-8')).toBe('3-1');
    expect(nextLevelId('5-8')).toBeNull();
    expect(nextLevelId('nope')).toBeNull();
  });

  it.each(LEVELS.map(l => [l.id, l] as const))('%s is well formed, solvable, and its par is the true shortest win', (_id, l) => {
    expect(l.cols).toBeLessThanOrEqual(4);
    expect(l.rows).toBeLessThanOrEqual(3);
    const cells = l.pieces.map(p => p.cell);
    expect(new Set(cells).size).toBe(cells.length);
    for (const p of l.pieces) { expect(Number.isInteger(p.value) && p.value >= 1).toBe(true); expect(p.cell >= 0 && p.cell < l.cols * l.rows).toBe(true); }
    expect(l.monsters.length).toBeGreaterThanOrEqual(1);
    if (l.scissors > 0) expect(l.pieces.length).toBeLessThan(l.cols * l.rows);
    // The stored par, the solver, and a second brute-force search all agree.
    expect(l.par).toBeGreaterThanOrEqual(2);
    expect(l.par).toBe(par(l));
    expect(l.par).toBe(bruteDistance(initialState(l)));
    const start = initialState(l);
    const line = solve(start)!;
    expect(line).toHaveLength(l.par);
    expect(isWon(line.reduce(play, start))).toBe(true);
    expect(isStuck(start)).toBe(false);
    expect(hintFrom(start)).toEqual(line[0]);
  });

  it.each(LEVELS.map(l => [l.id, l] as const))('%s stays inside its world: numbers, pals, monsters, rules', (_id, l) => {
    const rule = WORLD_RULES[l.world - 1];
    expect(l.cap).toBe(rule.cap);
    expect(l.pieces.length).toBeLessThanOrEqual(rule.pals);
    expect(l.monsters.length).toBeLessThanOrEqual(rule.monsters);
    for (const p of l.pieces) expect(p.value).toBeLessThanOrEqual(rule.cap);
    for (const m of l.monsters) expect(m).toBeLessThanOrEqual(rule.cap);
    if (l.world < 4) expect(l.adjacency).toBe(false);
    if (l.world < 5) expect(l.scissors).toBe(['2-7', '3-5'].includes(l.id) ? 1 : 0); // an early taste, then world 5
    expect(l.rain ?? 0).toBe(({ '1-3': 1, '1-6': 1, '2-3': 2, '3-5': 1 } as Record<string, number>)[l.id] ?? 0);
    if (l.world === 4) expect(l.monsters.every(m => m === 10)).toBe(true);
    // A level with scissors needs them; otherwise the button would be a red herring.
    if (l.scissors > 0) expect(analyze(l).needsScissors).toBe(true);
  });

  it('brings in each idea where the design says, plainly, with a line to read aloud', () => {
    const first = (test: (l: LevelDef) => boolean) => LEVELS.find(test)?.id;
    expect(first(l => l.pieces.length > 2)).toBe('1-4');
    expect(first(l => l.monsters.length === 2)).toBe('2-7');
    expect(first(l => l.adjacency)).toBe('4-4');
    expect(first(l => !!l.rain)).toBe('1-3');
    expect(first(l => l.monsters.includes(10))).toBe('2-5');
    expect(first(l => l.scissors > 0)).toBe('2-7');
    expect(LEVELS.filter(l => l.teachFrom).map(l => `${l.id}<${teachOf(l)!.id}`)).toEqual(['2-5<4-1', '2-7<5-1']);
    expect(first(l => l.monsters.length === 3)).toBe('5-3');
    expect(LEVELS.filter(l => l.world === 5 && l.scissors > 0).slice(0, 2).every(l => !l.adjacency)).toBe(true);
    const taught = LEVELS.filter(l => l.teach).map(l => l.id);
    expect(taught).toEqual(['1-1', '1-4', '2-1', '2-4', '3-1', '4-1', '4-4', '5-1', '5-3']);
    for (const l of LEVELS) if (l.teach) { expect(l.teach.en.length).toBeGreaterThan(8); expect(l.teach.en.length).toBeLessThan(60); expect(l.teach.zh).toMatch(/[一-鿿]/); }
    // 1-1: two pals, one monster, one merge, one feed.
    expect([LEVELS[0].pieces.length, LEVELS[0].monsters.length, LEVELS[0].par]).toEqual([2, 1, 2]);
  });

  it('has no two levels that are the same puzzle with the cells renamed', () => {
    const seen = new Map<string, string>();
    for (const l of LEVELS) {
      const s = signature(l);
      expect(seen.get(s), `${l.id} repeats ${seen.get(s)}`).toBeUndefined();
      seen.set(s, l.id);
    }
  });

  it('world 1 is forgiving; from world 2 on every level without a teaching line has a wrong first move', () => {
    for (const l of LEVELS) {
      const a = analyze(l);
      if (l.world === 1) expect(a.first.winning * 3, l.id).toBeGreaterThanOrEqual(a.first.legal);
      else if (!l.teach && l.id !== '2-3') { // 2-3 is counting on: nothing there can go wrong
        expect(a.first.winning, l.id).toBeLessThan(a.first.legal);
        expect(naiveWins(l), `${l.id} is cleared by merging the two leftmost`).toBe(false);
      }
    }
    // The three opening levels cannot go wrong at all.
    for (const l of LEVELS.slice(0, 3)) expect(analyze(l).dead).toBe(0);
  });

  it('every world ends on a boss about as long as its longest level, and par never jumps by more than two', () => {
    for (const w of WORLDS) {
      const pars = levelsOfWorld(w.id).map(l => l.par - (l.rain ?? 0)); // a drop is one tap on the cloud, not a decision
      expect(pars[7], `world ${w.id}`).toBeGreaterThanOrEqual(Math.max(...pars) - 1);
      expect(pars[7], `world ${w.id}`).toBeGreaterThanOrEqual(pars[0]);
      for (let i = 1; i < 8; i += 1) expect(Math.abs(pars[i] - pars[i - 1]), `${w.id}-${i + 1}`).toBeLessThanOrEqual(2);
    }
  });
});
