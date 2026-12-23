import { applyMove, isWon, legalMoves } from '../src/games/plus-pals/rules';
import type { Move, State } from '../src/games/plus-pals/types';

/** Shared by the Plus Pals tests: a seeded rng, a move player, and a second solver to check the real one against. */
export const play = (s: State, m: Move): State => { const r = applyMove(s, m); if (!r.ok) throw new Error(`refused: ${r.why}`); return r.state; };

/** mulberry32. */
export function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** A second, deliberately dumb solver (no canonical states, no pruning) to hold the real one to. */
export function bruteDistance(start: State): number {
  const key = (s: State) => `${s.pieces.map(p => `${p.cell}:${p.value}`).sort().join(',')}|${s.monsters.map(m => (m.fed ? 'x' : m.want)).join(',')}|${s.scissors}|${s.rain ?? 0}`;
  let frontier = [start];
  const seen = new Set([key(start)]);
  for (let depth = 0; frontier.length; depth += 1) {
    const nextFrontier: State[] = [];
    for (const s of frontier) {
      if (isWon(s)) return depth;
      for (const m of legalMoves(s)) { const n = play(s, m); const k = key(n); if (!seen.has(k)) { seen.add(k); nextFrontier.push(n); } }
    }
    frontier = nextFrontier;
  }
  return -1;
}

