import { describe, expect, it } from 'vitest';
import { adjacent, applyMove, emptyCells, initialState, isWon, legalMoves } from '../src/games/plus-pals/rules';
import { countMoves, countSolutions, distance, hintFrom, isStuck, naiveWins, par, solve, stateKey } from '../src/games/plus-pals/solver';
import type { Move, Puzzle, State } from '../src/games/plus-pals/types';
import { bruteDistance, play, rng } from './plus-pals-helpers';

const puzzle = (over: Partial<Puzzle> = {}): Puzzle => ({
  cols: 3, rows: 2, pieces: [{ value: 1, cell: 0 }, { value: 2, cell: 1 }, { value: 3, cell: 4 }], monsters: [3, 3], cap: 10, adjacency: false, scissors: 0, ...over
});

const why = (s: State, m: Move) => { const r = applyMove(s, m); return r.ok ? 'ok' : r.why; };

describe('plus pals rules', () => {
  it('sets up ids, monsters and counters from a puzzle', () => {
    const s = initialState(puzzle({ scissors: 2 }));
    expect(s.pieces).toEqual([{ id: 1, value: 1, cell: 0 }, { id: 2, value: 2, cell: 1 }, { id: 3, value: 3, cell: 4 }]);
    expect(s.monsters).toEqual([{ id: 1, want: 3, fed: false }, { id: 2, want: 3, fed: false }]);
    expect([s.moves, s.nextId, s.scissors]).toEqual([0, 4, 2]);
    expect(emptyCells(s)).toEqual([2, 3, 5]);
  });

  it('merges a onto b: the sum keeps b\'s id and cell, and the old state is untouched', () => {
    const s = initialState(puzzle());
    const n = play(s, { t: 'merge', a: 1, b: 2 });
    expect(n.pieces).toEqual([{ id: 2, value: 3, cell: 1 }, { id: 3, value: 3, cell: 4 }]);
    expect(n.moves).toBe(1);
    expect(s.pieces).toHaveLength(3);
    expect(play(s, { t: 'merge', a: 2, b: 1 }).pieces[0]).toEqual({ id: 1, value: 3, cell: 0 });
  });

  it('refuses merges that are not real, too big, or not neighbours', () => {
    const s = initialState(puzzle({ cap: 5 }));
    expect(why(s, { t: 'merge', a: 1, b: 1 })).toBe('invalid');
    expect(why(s, { t: 'merge', a: 1, b: 9 })).toBe('invalid');
    expect(why(s, { t: 'merge', a: 2, b: 3 })).toBe('ok');
    expect(why(play(s, { t: 'merge', a: 1, b: 2 }), { t: 'merge', a: 2, b: 3 })).toBe('too-big');
    const near = initialState(puzzle({ adjacency: true }));
    expect(why(near, { t: 'merge', a: 1, b: 2 })).toBe('ok');
    expect(why(near, { t: 'merge', a: 2, b: 3 })).toBe('ok');
    expect(why(near, { t: 'merge', a: 1, b: 3 })).toBe('not-adjacent');
  });

  it('knows neighbours: not diagonals, and not across the end of a row', () => {
    const s = initialState(puzzle());
    expect(adjacent(s, 0, 1)).toBe(true);
    expect(adjacent(s, 1, 4)).toBe(true);
    expect(adjacent(s, 0, 4)).toBe(false);
    expect(adjacent(s, 2, 3)).toBe(false);
    expect(adjacent(s, 0, 0)).toBe(false);
  });

  it('feeds only the exact number, once per monster, and nothing is lost on a refusal', () => {
    const s = initialState(puzzle({ monsters: [2, 3] }));
    expect(why(s, { t: 'feed', piece: 1, monster: 1 })).toBe('too-few');
    expect(why(s, { t: 'feed', piece: 3, monster: 1 })).toBe('too-many');
    expect(why(s, { t: 'feed', piece: 7, monster: 1 })).toBe('invalid');
    expect(why(s, { t: 'feed', piece: 1, monster: 7 })).toBe('invalid');
    const n = play(s, { t: 'feed', piece: 2, monster: 1 });
    expect(n.pieces.map(p => p.id)).toEqual([1, 3]);
    expect(n.monsters[0].fed).toBe(true);
    expect(isWon(n)).toBe(false);
    expect(why(n, { t: 'feed', piece: 3, monster: 1 })).toBe('already-fed');
    expect(isWon(play(n, { t: 'feed', piece: 3, monster: 2 }))).toBe(true);
    expect(s.pieces).toHaveLength(3);
  });

  it('cuts a pal in two: the left part stays, the rest lands on an empty cell with a new id', () => {
    const s = initialState(puzzle({ pieces: [{ value: 5, cell: 0 }, { value: 1, cell: 1 }], scissors: 1 }));
    const n = play(s, { t: 'split', piece: 1, left: 2, cell: 5 });
    expect(n.pieces).toEqual([{ id: 1, value: 2, cell: 0 }, { id: 2, value: 1, cell: 1 }, { id: 3, value: 3, cell: 5 }]);
    expect([n.scissors, n.nextId, n.moves]).toEqual([0, 4, 1]);
    expect(why(n, { t: 'split', piece: 1, left: 1, cell: 2 })).toBe('no-scissors');
    for (const bad of [{ left: 0, cell: 5 }, { left: 5, cell: 5 }, { left: 2.5, cell: 5 }, { left: 2, cell: 1 }, { left: 2, cell: 6 }, { left: 2, cell: -1 }]) expect(why(s, { t: 'split', piece: 1, ...bad })).toBe('bad-split');
    expect(why(s, { t: 'split', piece: 2, left: 1, cell: 5 })).toBe('bad-split');
    expect(why(s, { t: 'split', piece: 9, left: 1, cell: 5 })).toBe('invalid');
  });

  it('legalMoves is exactly the set of moves applyMove accepts', () => {
    const cases = [puzzle(), puzzle({ cap: 5 }), puzzle({ adjacency: true }), puzzle({ scissors: 1 }), puzzle({ adjacency: true, scissors: 1, pieces: [{ value: 4, cell: 0 }, { value: 2, cell: 1 }, { value: 3, cell: 5 }] })];
    for (const p of cases) {
      const s = initialState(p);
      const all: Move[] = [];
      for (const a of s.pieces) {
        for (const b of s.pieces) all.push({ t: 'merge', a: a.id, b: b.id });
        for (const m of s.monsters) all.push({ t: 'feed', piece: a.id, monster: m.id });
        for (let left = 0; left <= a.value; left += 1) for (let cell = 0; cell < s.cols * s.rows; cell += 1) all.push({ t: 'split', piece: a.id, left, cell });
      }
      const accepted = all.filter(m => applyMove(s, m).ok).map(m => JSON.stringify(m)).sort();
      expect(legalMoves(s).map(m => JSON.stringify(m)).sort()).toEqual(accepted);
    }
  });
});

describe('plus pals solver', () => {
  it('finds a shortest line that really wins', () => {
    const s = initialState(puzzle());
    const line = solve(s)!;
    expect(line).toHaveLength(3);
    expect(isWon(line.reduce(play, s))).toBe(true);
    expect(par(puzzle())).toBe(3);
    expect(solve(line.reduce(play, s))).toEqual([]);
  });

  it('sees a dead end, and gives no hint there or after the win', () => {
    const s = initialState(puzzle());
    const bad = play(s, { t: 'merge', a: 1, b: 3 });
    expect(isStuck(bad)).toBe(true);
    expect(solve(bad)).toBeNull();
    expect(hintFrom(bad)).toBeNull();
    expect(isStuck(s)).toBe(false);
    const won = solve(s)!.reduce(play, s);
    expect(isStuck(won)).toBe(false);
    expect(hintFrom(won)).toBeNull();
    expect(par(puzzle({ monsters: [9, 9] }))).toBe(-1);
  });

  it('a hint is always a legal move that brings the win one step closer', () => {
    const s0 = initialState(puzzle({ pieces: [{ value: 5, cell: 0 }, { value: 8, cell: 1 }, { value: 6, cell: 2 }, { value: 10, cell: 3 }, { value: 7, cell: 5 }], monsters: [11, 12, 13], cap: 20, scissors: 1 }));
    let s = s0;
    for (let d = distance(s); d > 0; d -= 1) {
      const h = hintFrom(s)!;
      s = play(s, h);
      expect(distance(s)).toBe(d - 1);
    }
    expect(isWon(s)).toBe(true);
  });

  it('counts different first moves once: the two 2s are the same choice, and so is a merge the other way round', () => {
    const p = puzzle({ pieces: [{ value: 1, cell: 0 }, { value: 2, cell: 1 }, { value: 2, cell: 2 }], monsters: [4], cap: 5 });
    expect(countMoves(initialState(p))).toEqual({ legal: 2, winning: 1, best: 1 });
    expect(countSolutions(initialState(p))).toBe(1);
    // With neighbours-only, which pal moves matters: 5 onto 2 strands the 3.
    const near = puzzle({ cols: 2, rows: 2, pieces: [{ value: 5, cell: 0 }, { value: 2, cell: 1 }, { value: 3, cell: 2 }], monsters: [10], adjacency: true });
    expect(countMoves(initialState(near))).toEqual({ legal: 4, winning: 2, best: 2 });
  });

  it('treats positions that differ only in where the pals sit as the same, unless neighbours matter', () => {
    const a = initialState(puzzle()), b = initialState(puzzle({ pieces: [{ value: 3, cell: 5 }, { value: 2, cell: 0 }, { value: 1, cell: 3 }] }));
    expect(stateKey(a)).toBe(stateKey(b));
    expect(stateKey(initialState(puzzle({ adjacency: true })))).not.toBe(stateKey({ ...b, adjacency: true }));
  });

  it('the leftmost-first player wins a free level and loses one that needs a choice', () => {
    expect(naiveWins(puzzle({ pieces: [{ value: 1, cell: 0 }, { value: 2, cell: 2 }], monsters: [3] }))).toBe(true);
    expect(naiveWins(puzzle({ pieces: [{ value: 1, cell: 0 }, { value: 4, cell: 1 }, { value: 2, cell: 2 }], monsters: [3], cap: 5 }))).toBe(false);
  });

  it('agrees with a brute-force search on 400 random small puzzles of every kind', () => {
    const r = rng(7);
    const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
    let solvable = 0;
    for (let i = 0; i < 400; i += 1) {
      const cols = int(2, 3), rows = int(1, 2), cap = [5, 10, 20][int(0, 2)];
      const cells = Array.from({ length: cols * rows }, (_, c) => c).sort(() => r() - 0.5).slice(0, int(1, Math.min(4, cols * rows)));
      const p: Puzzle = {
        cols, rows, cap, adjacency: r() < 0.5, scissors: r() < 0.4 ? int(1, 2) : 0,
        pieces: cells.map(cell => ({ value: int(1, Math.max(2, cap / 2)), cell })),
        monsters: Array.from({ length: int(1, 3) }, () => int(1, cap))
      };
      const want = bruteDistance(initialState(p));
      expect(par(p), JSON.stringify(p)).toBe(want);
      if (want > 0) { solvable += 1; expect(isWon(solve(initialState(p))!.reduce(play, initialState(p)))).toBe(true); }
    }
    expect(solvable).toBeGreaterThan(60);
  });
});
