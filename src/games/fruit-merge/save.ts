import type { GameStorage } from '../../core/game-types';
import { JAR_PUZZLES, type FruitMode } from './modes';
import { MAX_DROP_TIER, TOP_TIER } from './sim';

/**
 * What Fruit Orbit keeps between visits, read through tolerant readers shared by the game (index.ts) and the
 * progress adapter (progress-adapter.ts):
 *
 * - `mode`, `puzzle-index`: the mode and Jar puzzle the game opens in.
 * - `puzzle-stars`: stars per Jar puzzle (0–3), by the puzzle's place in JAR_PUZZLES.
 * - `fruit-merge-best`: the classic best score (written by the arcade kit).
 * - `fruit-merge-discovered`: the largest fruit ever made in classic or daily play; it opens the jar skins.
 * - `skin`, `mission-cursor`: the jar skin chosen and the place in the mission pool.
 * - `daily`: the shared daily kit.
 */
export const MODE_KEY = 'mode', PUZZLE_INDEX_KEY = 'puzzle-index', PUZZLE_STARS_KEY = 'puzzle-stars', BEST_KEY = 'fruit-merge-best', DISCOVERED_KEY = 'fruit-merge-discovered';

const get = (storage: GameStorage, key: string): unknown => { try { return storage.get<unknown>(key, null); } catch { return null; } };

export function readMode(storage: GameStorage): FruitMode {
  const saved = get(storage, MODE_KEY);
  return saved === 'daily' || saved === 'puzzle' ? saved : 'classic';
}
export function readPuzzleIndex(storage: GameStorage): number {
  return Math.min(JAR_PUZZLES.length - 1, Math.max(0, Math.floor(Number(get(storage, PUZZLE_INDEX_KEY))) || 0));
}
/** Stars per Jar puzzle, one entry for every puzzle. */
export function readPuzzleStars(storage: GameStorage): number[] {
  const raw = get(storage, PUZZLE_STARS_KEY), list = Array.isArray(raw) ? raw as unknown[] : [];
  return JAR_PUZZLES.map((_, i) => Math.max(0, Math.min(3, Math.floor(Number(list[i])) || 0)));
}
/** Puzzles open three at a time: each one earned (any star) opens the next. */
export const puzzleOpen = (i: number, stars: readonly number[]) => i < 3 || stars[i - 1] > 0 || stars[i] > 0;
export function readBest(storage: GameStorage): number {
  const value = get(storage, BEST_KEY);
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}
/** The largest fruit tier made so far: never below the largest tier that can be dropped, never above the top one. */
export function readDiscovered(storage: GameStorage): number {
  const value = get(storage, DISCOVERED_KEY);
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(TOP_TIER, Math.max(MAX_DROP_TIER, Math.floor(value))) : MAX_DROP_TIER;
}
