import { applyMove, legalMoves } from './rules';
import { distance, hintFrom, isStuck } from './solver';
import type { Move, State } from './types';

/**
 * Versus bot. Pure: the caller owns the board, the clock and the undo. Ask for a plan, play its steps one by one
 * (waiting `delay` ms before each), then ask again from the new state.
 *
 *   easy   — slow; now and then pushes two wrong pals together, looks at it, and takes it back
 *   normal — steady; sometimes takes a longer but still winning road
 *   hard   — always a shortest line, short pauses
 */
export type BotLevel = 'easy' | 'normal' | 'hard';
export type BotStep = { t: 'move'; move: Move; delay: number } | { t: 'undo'; delay: number };

/** Think time before a move, in ms: [shortest, longest]. */
export const BOT_DELAY: Record<BotLevel, [number, number]> = { easy: [2600, 4200], normal: [1500, 2500], hard: [650, 1050] };
/** How often the easy bot fumbles a merge, and how often the normal bot wanders off the shortest line. */
const FUMBLE = 0.35, WANDER = 0.2;

const wait = (rng: () => number, level: BotLevel) => { const [lo, hi] = BOT_DELAY[level]; return Math.round(lo + rng() * (hi - lo)); };

/**
 * The bot's next steps from `state`: usually one move; for the easy bot sometimes a wrong merge and its undo.
 * Empty when the puzzle is won. If the state is a dead end (only possible when someone else moved the bot's
 * pieces), the plan is a single undo.
 */
export function botPlan(state: State, level: BotLevel, rng: () => number): BotStep[] {
  const d = distance(state);
  if (d === 0) return [];
  if (isStuck(state)) return [{ t: 'undo', delay: wait(rng, level) }];
  const best = hintFrom(state);
  if (!best) return [];
  if (level === 'easy' && rng() < FUMBLE) {
    // A merge that ruins the puzzle; it is taken back straight away, so it only costs time.
    const wrong = legalMoves(state).filter(m => { if (m.t !== 'merge') return false; const r = applyMove(state, m); return r.ok && isStuck(r.state); });
    if (wrong.length) return [{ t: 'move', move: wrong[Math.floor(rng() * wrong.length)], delay: wait(rng, level) }, { t: 'undo', delay: Math.round(900 + rng() * 700) }];
  }
  if (level === 'normal' && rng() < WANDER) {
    const longer = legalMoves(state).filter(m => { if (m.t === 'split') return false; const r = applyMove(state, m); if (!r.ok) return false; const n = distance(r.state); return n >= d; });
    if (longer.length) return [{ t: 'move', move: longer[Math.floor(rng() * longer.length)], delay: wait(rng, level) }];
  }
  return [{ t: 'move', move: best, delay: wait(rng, level) }];
}

/** Total think time of a bot that never fumbles, for pacing a race: par moves at the level's middle delay. */
export const botPace = (level: BotLevel, parMoves: number) => Math.round(parMoves * (BOT_DELAY[level][0] + BOT_DELAY[level][1]) / 2);
