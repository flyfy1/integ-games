import type { GameStorage } from '../../core/game-types';
import { DIG_PUZZLES, type ModeId } from './modes';

/**
 * What Block Drop keeps between visits, one small key each, read through tolerant readers shared by the cabinet
 * (index.ts) and the progress adapter (progress-adapter.ts):
 *
 * - `mode`, `dig-index`: the mode and Dig puzzle the cabinet opens in.
 * - `dig-stars`: stars per Dig puzzle (0–3), by the puzzle's place in DIG_PUZZLES.
 * - `block-drop-best`: the Marathon best score.
 * - `sprint`: the fastest Sprint (ms) with the times of its 40 lines; `ultra`: the Ultra best with its score per second.
 * - `daily` (the shared daily kit) and `daily-trace` (today's best Daily run, for the pace line).
 */
export const MODES: readonly ModeId[] = ['marathon', 'sprint', 'ultra', 'zen', 'daily', 'dig'];
export const MODE_KEY = 'mode', DIG_INDEX_KEY = 'dig-index', DIG_STARS_KEY = 'dig-stars', BEST_KEY = 'block-drop-best', SPRINT_KEY = 'sprint', ULTRA_KEY = 'ultra', DAILY_TRACE_KEY = 'daily-trace';

export type SprintRecord = { best: number | null; marks: number[] };
export type TraceRecord = { best: number; trace: number[] };
export type DailyTrace = { key: string; best: number; trace: number[] };

const get = (storage: GameStorage, key: string): unknown => { try { return storage.get<unknown>(key, null); } catch { return null; } };
const positive = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);
const numbers = (value: unknown): number[] => (Array.isArray(value) ? value.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)) : []);
const object = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});

export function readMode(storage: GameStorage): ModeId {
  const saved = get(storage, MODE_KEY);
  return (MODES as readonly unknown[]).includes(saved) ? saved as ModeId : 'marathon';
}
export function readDigIndex(storage: GameStorage): number {
  return Math.min(DIG_PUZZLES.length - 1, Math.max(0, Math.floor(Number(get(storage, DIG_INDEX_KEY))) || 0));
}
/** Stars per Dig puzzle, one entry for every puzzle. */
export function readDigStars(storage: GameStorage): number[] {
  const raw = get(storage, DIG_STARS_KEY), list = Array.isArray(raw) ? raw as unknown[] : [];
  return DIG_PUZZLES.map((_, i) => Math.max(0, Math.min(3, Math.floor(Number(list[i])) || 0)));
}
/** Puzzles open three at a time: each one earned (any star) opens the next. */
export const digOpen = (i: number, stars: readonly number[]) => i < 3 || stars[i - 1] > 0 || stars[i] > 0;
export const readBest = (storage: GameStorage) => positive(get(storage, BEST_KEY));
export function readSprint(storage: GameStorage): SprintRecord {
  const raw = object(get(storage, SPRINT_KEY));
  return { best: positive(raw.best) || null, marks: numbers(raw.marks) };
}
export function readUltra(storage: GameStorage): TraceRecord {
  const raw = object(get(storage, ULTRA_KEY));
  return { best: positive(raw.best), trace: numbers(raw.trace) };
}
export function readDailyTrace(storage: GameStorage, dayKey: string): DailyTrace {
  const raw = object(get(storage, DAILY_TRACE_KEY));
  return raw.key === dayKey ? { key: dayKey, best: positive(raw.best), trace: numbers(raw.trace) } : { key: dayKey, best: 0, trace: [] };
}
