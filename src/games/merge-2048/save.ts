import type { GameStorage } from '../../core/game-types';
import { MOVE_PUZZLES } from './puzzles';

/**
 * What 2048 Merge keeps between visits, read through tolerant readers shared by the game (index.ts) and the
 * progress adapter (progress-adapter.ts):
 *
 * - `mode`, `puzzle-index`: the board and Move puzzle the game opens in.
 * - `puzzle-stars`: stars per Move puzzle (0–3), by the puzzle's place in MOVE_PUZZLES.
 * - `best-powers`, `best-tile-powers`: the best score and largest tile of the Powers board. The tile also says which ability
 *   cards were seen; `ricochet`: its hidden trick was found.
 * - `best`, `best-3`, `best-5`, `best-stones`: the best score per board; `best-tile`: the largest tile on the classic board.
 * - `save`, `save-3`, `save-5`, `save-stones`, `save-daily`, `save-powers`: the board in progress per mode.
 * - `daily`: the shared daily kit.
 */
export type ModeId = 'powers' | 'classic' | 'small' | 'large' | 'stones' | 'daily' | 'puzzle';
export const MODE_ORDER: readonly ModeId[] = ['powers', 'classic', 'small', 'large', 'stones', 'daily', 'puzzle'];
export const MODE_KEY = 'mode', PUZZLE_INDEX_KEY = 'puzzle-index', PUZZLE_STARS_KEY = 'puzzle-stars', BEST_TILE_KEY = 'best-tile';
export const POWERS_SAVE_KEY = 'save-powers', POWERS_TILE_KEY = 'best-tile-powers', RICOCHET_KEY = 'ricochet';
/** The boards that keep a best score, and the key each keeps it under. */
export const BEST_KEYS = { classic: 'best', small: 'best-3', large: 'best-5', stones: 'best-stones', powers: 'best-powers' } as const;
export type ScoredMode = keyof typeof BEST_KEYS;
export const SCORED_MODES = Object.keys(BEST_KEYS) as ScoredMode[];

const get = (storage: GameStorage, key: string): unknown => { try { return storage.get<unknown>(key, null); } catch { return null; } };

export function readMode(storage: GameStorage): ModeId {
  const saved = get(storage, MODE_KEY);
  // Someone who has never played a classic board starts on Powers; everyone else stays where they were.
  if (saved == null && get(storage, 'save') == null && readNumber(storage, BEST_KEYS.classic) === 0) return 'powers';
  return (MODE_ORDER as readonly unknown[]).includes(saved) ? saved as ModeId : 'classic';
}
export function readPuzzleIndex(storage: GameStorage): number {
  return Math.min(MOVE_PUZZLES.length - 1, Math.max(0, Math.floor(Number(get(storage, PUZZLE_INDEX_KEY))) || 0));
}
/** Stars per Move puzzle, one entry for every puzzle. */
export function readPuzzleStars(storage: GameStorage): number[] {
  const raw = get(storage, PUZZLE_STARS_KEY), list = Array.isArray(raw) ? raw as unknown[] : [];
  return MOVE_PUZZLES.map((_, i) => Math.max(0, Math.min(3, Math.floor(Number(list[i])) || 0)));
}
/** Puzzles open three at a time: each one earned (any star) opens the next. */
export const puzzleOpen = (i: number, stars: readonly number[]) => i < 3 || stars[i - 1] > 0 || stars[i] > 0;
/** A stored best (score or tile) as a number, 0 when there is none. */
export function readNumber(storage: GameStorage, key: string): number {
  const value = get(storage, key);
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}
