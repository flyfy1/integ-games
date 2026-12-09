/**
 * Frost Glide progress: which levels are open, what comes next, and the star counts. Pure functions over the
 * `best` table of the save (level id -> fewest moves); the level list is a parameter so tests can bring their own.
 */
import { LEVELS, type LevelDef } from './levels';
import { starsFor } from './rules';

export type Best = Record<string, number>;
type Lv = Pick<LevelDef, 'id' | 'par'>;

/** How many uncleared levels may sit before a level that is still open: a stuck player can skip up to two. */
export const SKIP_LIMIT = 3;

/** A level is open if it is cleared, or fewer than three uncleared levels come before it in play order. */
export function unlockedIds(best: Best, levels: readonly Lv[] = LEVELS): Set<string> {
  const open = new Set<string>();
  let uncleared = 0;
  for (const l of levels) {
    const done = best[l.id] !== undefined;
    if (done || uncleared < SKIP_LIMIT) open.add(l.id);
    if (!done) uncleared++;
  }
  return open;
}

/** Where the game opens: the first uncleared level (it is always open); the first level when all are cleared. */
export function resumeLevel<T extends Lv>(best: Best, levels: readonly T[]): T {
  return levels.find(l => best[l.id] === undefined) ?? levels[0];
}

/** The level after this one in play order (chapter boundaries do not matter), or undefined after the last. */
export function nextLevel<T extends { index: number }>(lv: T, levels: readonly T[]): T | undefined {
  return lv.index < 0 ? undefined : levels[lv.index + 1];
}

export const starsOf = (best: Best, levels: readonly Lv[]) => levels.reduce((n, l) => n + (best[l.id] === undefined ? 0 : starsFor(best[l.id], l.par)), 0);
export const totalStars = (best: Best, levels: readonly Lv[] = LEVELS) => starsOf(best, levels);
export const clearedCount = (best: Best, levels: readonly Lv[] = LEVELS) => levels.reduce((n, l) => n + (best[l.id] === undefined ? 0 : 1), 0);
