import { adjacent, applyMove, emptyCells, initialState, isWon, legalMoves, rainCell } from './rules';
import type { Move, Puzzle, State } from './types';

/**
 * Plus Pals solver. Every move shrinks (scissors + rain drops, number of pals) in that order, so the states form a small
 * graph without loops and the distance to a win is a plain memoised recursion. States are canonicalised first:
 * without `adjacency` only the numbers matter (not the cells or ids), and with no scissors and no rain left a pal bigger than
 * every hungry monster can never be used again and is dropped. The memo is shared by `solve`, `par`, `isStuck`,
 * `hintFrom` and the grading helpers, so asking after every move costs a map lookup.
 */

const STUCK = -1;
const memo = new Map<string, number>();
const MEMO_LIMIT = 60_000;

/** Two states with the same key play out the same. */
export function stateKey(s: State): string {
  const wants: number[] = [];
  for (const m of s.monsters) if (!m.fed) wants.push(m.want);
  wants.sort((a, b) => a - b);
  const top = wants.length ? wants[wants.length - 1] : 0;
  const rain = s.rain ?? 0, extra = s.scissors + rain, wet = rain ? `r${rain}` : '';
  const live = extra > 0 ? s.pieces : s.pieces.filter(p => p.value <= top);
  if (s.adjacency) {
    const cells = live.map(p => p.cell * 32 + p.value).sort((a, b) => a - b);
    return `A${s.cols}x${s.rows}c${s.cap}s${s.scissors}${wet}|${cells.join(',')}|${wants.join(',')}`;
  }
  const values = live.map(p => p.value).sort((a, b) => a - b);
  const free = extra > 0 ? Math.min(extra, s.cols * s.rows - s.pieces.length) : 0;
  return `F${s.cap}s${s.scissors}${wet}e${free}|${values.join(',')}|${wants.join(',')}`;
}

/**
 * The moves worth searching: `legalMoves` minus twins that lead to the same canonical state (the same number
 * twice, a merge the other way round when cells do not matter, a cut onto another empty cell).
 */
function searchMoves(s: State): Move[] {
  if (s.adjacency) {
    const seen = new Set<string>();
    return legalMoves(s).filter(m => {
      if (m.t !== 'feed') return true;
      const k = `${m.piece}`;
      if (seen.has(k)) return false;
      seen.add(k); return true;
    });
  }
  const out: Move[] = [];
  const firstOf = new Map<number, number>();
  const twice = new Set<number>();
  for (const p of s.pieces) { if (firstOf.has(p.value)) twice.add(p.value); else firstOf.set(p.value, p.id); }
  const values = [...firstOf.keys()].sort((a, b) => a - b);
  for (const v of values) { const m = s.monsters.find(x => !x.fed && x.want === v); if (m) out.push({ t: 'feed', piece: firstOf.get(v)!, monster: m.id }); }
  for (let i = 0; i < values.length; i += 1) for (let j = i; j < values.length; j += 1) {
    const a = values[i], b = values[j];
    if (a + b > s.cap) break;
    if (i === j) {
      if (!twice.has(a)) continue;
      const pair = s.pieces.filter(p => p.value === a);
      out.push({ t: 'merge', a: pair[0].id, b: pair[1].id });
    } else out.push({ t: 'merge', a: firstOf.get(a)!, b: firstOf.get(b)! });
  }
  if (s.scissors > 0) {
    const cell = emptyCells(s)[0];
    if (cell !== undefined) for (const v of values) for (let left = 1; left * 2 <= v; left += 1) out.push({ t: 'split', piece: firstOf.get(v)!, left, cell });
  }
  if (s.rain) { const cell = rainCell(s); if (cell !== null) out.push({ t: 'rain', cell }); }
  return out;
}

const next = (s: State, m: Move): State => {
  const r = applyMove(s, m);
  if (!r.ok) throw new Error(`plus-pals solver: illegal move ${JSON.stringify(m)}`);
  return r.state;
};

/** Fewest moves to a win from here, or -1 when no line wins any more. */
export function distance(s: State): number {
  if (isWon(s)) return 0;
  const key = stateKey(s);
  const known = memo.get(key);
  if (known !== undefined) return known;
  let best = STUCK;
  let have = s.rain ?? 0, need = 0;
  for (const p of s.pieces) have += p.value;
  for (const m of s.monsters) if (!m.fed) need += m.want;
  if (have >= need) {
    for (const m of searchMoves(s)) {
      const d = distance(next(s, m));
      if (d !== STUCK && (best === STUCK || d + 1 < best)) best = d + 1;
    }
  }
  if (memo.size >= MEMO_LIMIT) memo.clear();
  memo.set(key, best);
  return best;
}

/** A shortest winning line from any state (feeds before merges before cuts when there is a choice); null when stuck. */
export function solve(state: State): Move[] | null {
  let d = distance(state);
  if (d === STUCK) return null;
  const line: Move[] = [];
  let s = state;
  while (d > 0) {
    const m = searchMoves(s).find(x => distance(next(s, x)) === d - 1);
    if (!m) return null;
    line.push(m); s = next(s, m); d -= 1;
  }
  return line;
}

/** Fewest moves (merges + feeds + cuts + drops) that win the puzzle; -1 when it cannot be won. */
export const par = (p: Puzzle): number => distance(initialState(p));

/** True when the level is not won and no line from here wins: time to pulse the undo button. */
export const isStuck = (s: State): boolean => !isWon(s) && distance(s) === STUCK;

/** The next move of a shortest winning line; null when the state is won or stuck. */
export function hintFrom(s: State): Move | null {
  const d = distance(s);
  if (d <= 0) return null;
  return searchMoves(s).find(x => distance(next(s, x)) === d - 1) ?? null;
}

/** True when this (legal) move keeps a win possible. */
export function keepsWin(s: State, m: Move): boolean {
  const r = applyMove(s, m);
  return r.ok && distance(r.state) !== STUCK;
}

export type MoveCount = {
  /** Different things the player can do (moves that lead to the same position count once). */
  legal: number;
  /** Of those, the ones after which the level can still be won. */
  winning: number;
  /** Of those, the ones on a shortest line. */
  best: number;
};

/** How forgiving a position is: how many of the different moves from here still win. */
export function countMoves(s: State): MoveCount {
  const d = distance(s);
  const seen = new Map<string, number>();
  for (const m of legalMoves(s)) { const n = next(s, m); const k = stateKey(n); if (!seen.has(k)) seen.set(k, distance(n)); }
  let winning = 0, best = 0;
  for (const v of seen.values()) { if (v !== STUCK) winning += 1; if (d > 0 && v === d - 1) best += 1; }
  return { legal: seen.size, winning, best };
}

/** How many different shortest winning lines there are (lines through the same positions count once). */
export function countSolutions(s: State): number {
  const count = new Map<string, number>();
  const walk = (q: State): number => {
    const d = distance(q);
    if (d === STUCK) return 0;
    if (d === 0) return 1;
    const key = stateKey(q);
    const known = count.get(key);
    if (known !== undefined) return known;
    const seen = new Set<string>();
    let n = 0;
    for (const m of legalMoves(q)) {
      const r = next(q, m); const k = stateKey(r);
      if (seen.has(k)) continue;
      seen.add(k);
      if (distance(r) === d - 1) n += walk(r);
    }
    count.set(key, n);
    return n;
  };
  return walk(s);
}

/** Left to right, then top to bottom: the order a child who "just starts on the left" sees the pals in. */
const leftFirst = (s: State) => [...s.pieces].sort((a, b) => (a.cell % s.cols) - (b.cell % s.cols) || a.cell - b.cell);

/**
 * The move of a player who does not think: feed a monster if any pal fits, else push the leftmost pal onto the
 * next pal to its right that the rules allow. Never cuts. Null when it has nothing left to try.
 */
export function naiveMove(s: State): Move | null {
  const order = leftFirst(s);
  for (const p of order) { const m = s.monsters.find(x => !x.fed && x.want === p.value); if (m) return { t: 'feed', piece: p.id, monster: m.id }; }
  for (let i = 0; i < order.length; i += 1) for (let j = i + 1; j < order.length; j += 1) {
    const a = order[i], b = order[j];
    if (a.value + b.value > s.cap) continue;
    if (s.adjacency && !adjacent(s, a.cell, b.cell)) continue;
    return { t: 'merge', a: a.id, b: b.id };
  }
  return null;
}

/** Does the "merge the two leftmost" player clear the puzzle? Levels after world 1 should mostly say no. */
export function naiveWins(p: Puzzle): boolean {
  let s = initialState(p);
  for (let i = 0; i < 64 && !isWon(s); i += 1) {
    const m = naiveMove(s);
    if (!m) return false;
    s = next(s, m);
  }
  return isWon(s);
}

export type Analysis = {
  par: number;
  first: MoveCount;
  /** Different positions the player can reach, and how many of them are dead ends. */
  states: number; dead: number;
  /** Different shortest winning lines. */
  lines: number;
  naive: boolean;
  /** True when the level cannot be won without cutting (always false when it has no scissors). */
  needsScissors: boolean;
};

/** Everything the grading script and the generator want to know about a puzzle. */
export function analyze(p: Puzzle): Analysis {
  const start = initialState(p);
  const seen = new Set<string>([stateKey(start)]);
  const queue = [start];
  let dead = 0;
  for (let i = 0; i < queue.length && queue.length < 50_000; i += 1) {
    const s = queue[i];
    if (isWon(s)) continue;
    if (distance(s) === STUCK) dead += 1;
    for (const m of searchMoves(s)) { const n = next(s, m); const k = stateKey(n); if (!seen.has(k)) { seen.add(k); queue.push(n); } }
  }
  return {
    par: distance(start), first: countMoves(start), states: queue.length, dead, lines: countSolutions(start), naive: naiveWins(p),
    needsScissors: p.scissors > 0 && par({ ...p, scissors: 0 }) === STUCK
  };
}
