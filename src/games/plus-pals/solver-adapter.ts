import { applyMove, adjacent, emptyCells, initialState, isWon } from './rules';
import type { Move, Puzzle, State } from './types';

/**
 * The shell's only door to the solver. TEMPORARY body: a breadth-first search over `applyMove` (states are tiny).
 * The Lead points `hintFor` and `isStuck` at the brain's solver.ts when merging; `shortestFrom` and `parOf` are
 * built on `hintFor`, so they follow along.
 */
const NODE_LIMIT = 30_000;

function keyOf(s: State): string {
  const fed = s.monsters.map(m => `${m.want}${m.fed ? 'x' : 'o'}`).join('');
  const pieces = s.adjacency
    ? s.pieces.map(p => `${p.cell}:${p.value}`).sort().join(',')
    : s.pieces.map(p => p.value).sort((a, b) => a - b).join(',');
  return `${pieces}|${fed}|${s.scissors}`;
}

/** Legal moves worth trying, with look-alikes (same values, where cells do not matter) tried once. */
function candidates(s: State): Move[] {
  const out: Move[] = [], seen = new Set<string>();
  const once = (k: string) => (s.adjacency ? true : seen.has(k) ? false : (seen.add(k), true));
  for (const p of s.pieces) {
    const m = s.monsters.find(x => !x.fed && x.want === p.value);
    if (m && once(`f${p.value}`)) out.push({ t: 'feed', piece: p.id, monster: m.id });
  }
  for (const a of s.pieces) for (const b of s.pieces) {
    if (a === b || a.value + b.value > s.cap) continue;
    if (s.adjacency) { if (adjacent(s, a.cell, b.cell)) out.push({ t: 'merge', a: a.id, b: b.id }); continue; }
    if (once(`m${Math.min(a.value, b.value)}+${Math.max(a.value, b.value)}`)) out.push({ t: 'merge', a: a.id, b: b.id });
  }
  if (s.scissors > 0) {
    const empty = emptyCells(s);
    const cells = s.adjacency ? empty : empty.slice(0, 1);
    for (const p of s.pieces) for (let left = 1; left < p.value; left += 1) {
      if (!s.adjacency && (left > p.value - left || !once(`s${p.value}:${left}`))) continue;
      for (const cell of cells) out.push({ t: 'split', piece: p.id, left, cell });
    }
  }
  return out;
}

/** Not enough dumpling left for the hungry monsters: no line can win. */
const starved = (s: State) => s.pieces.reduce((n, p) => n + p.value, 0) < s.monsters.reduce((n, m) => n + (m.fed ? 0 : m.want), 0);

type Answer = { first: Move | null; length: number } | 'none' | 'unknown';
const cache = new Map<string, Answer>();

function solve(start: State): Answer {
  if (isWon(start)) return { first: null, length: 0 };
  // The answer names piece ids, so the cache key is the exact position, not the look-alike key the search uses.
  const key = `${start.cols}x${start.rows}c${start.cap}${start.adjacency ? 'a' : ''}|${start.pieces.map(p => `${p.id}:${p.value}@${p.cell}`).join(',')}|${start.monsters.map(m => `${m.id}:${m.want}${m.fed ? 'x' : 'o'}`).join(',')}|${start.scissors}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let answer: Answer = 'none';
  if (!starved(start)) {
    const seen = new Set<string>([keyOf(start)]);
    let frontier: { s: State; first: Move | null }[] = [{ s: start, first: null }];
    let depth = 0, nodes = 0;
    search: while (frontier.length) {
      depth += 1;
      const next: typeof frontier = [];
      for (const node of frontier) {
        for (const move of candidates(node.s)) {
          const r = applyMove(node.s, move);
          if (!r.ok) continue;
          const first = node.first ?? move;
          if (isWon(r.state)) { answer = { first, length: depth }; break search; }
          if (starved(r.state)) continue;
          const k = keyOf(r.state);
          if (seen.has(k)) continue;
          seen.add(k);
          if ((nodes += 1) > NODE_LIMIT) { answer = 'unknown'; break search; }
          next.push({ s: r.state, first });
        }
      }
      frontier = next;
    }
  }
  if (cache.size > 400) cache.clear();
  cache.set(key, answer);
  return answer;
}

/** The first move of a shortest winning line from here; null when there is none (or the position is already won). */
export function hintFor(state: State): Move | null {
  const a = solve(state);
  return typeof a === 'object' ? a.first : null;
}

/** True only when it is certain that no line wins from here. */
export function isStuck(state: State): boolean {
  return !isWon(state) && solve(state) === 'none';
}

/** Fewest moves to win from here, by following hints; null when stuck. */
export function shortestFrom(state: State): number | null {
  let s = state, n = 0;
  while (!isWon(s)) {
    const move = hintFor(s);
    if (!move || n > 99) return null;
    const r = applyMove(s, move);
    if (!r.ok) return null;
    s = r.state; n += 1;
  }
  return n;
}
/** Par of a generated puzzle (campaign levels carry their own). */
export const parOf = (puzzle: Puzzle): number | null => shortestFrom(initialState(puzzle));
