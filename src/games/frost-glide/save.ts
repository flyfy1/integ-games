import type { GameStorage } from '../../core/game-types';
import { isLang, type Lang } from './i18n';
import { levelById } from './levels';
import { sanitizeStats, type Stats } from './stats';

/**
 * The Frost Glide save: one `save` key, read through one tolerant parser by the game (index.ts) and by its
 * progress adapter (progress-adapter.ts), so the two cannot drift apart.
 *
 * It is keyed by level id (a hash of the rows). `stats` was added later: a save without it reads as empty.
 */
export type Save = { v: 1; best: Record<string, number>; last?: string; lang?: Lang; stats: Stats };
export const SAVE_KEY = 'save';
/** More moves than any stored best is taken to mean (a junk number is cut to this). */
export const MAX_MOVES = 99_999;

export function readSave(storage: GameStorage): Save {
  let raw: Partial<Save> | null = null;
  try { raw = storage.get<Partial<Save> | null>(SAVE_KEY, null); } catch { /* unreadable: a new player */ }
  if (!raw || typeof raw !== 'object') raw = null;
  const best: Record<string, number> = {};
  if (raw && typeof raw.best === 'object' && raw.best) for (const [k, v] of Object.entries(raw.best)) if (typeof v === 'number' && v > 0 && levelById(k)) best[k] = Math.min(MAX_MOVES, v);
  return { v: 1, best, last: typeof raw?.last === 'string' && levelById(raw.last) ? raw.last : undefined, lang: isLang(raw?.lang) ? raw!.lang : undefined, stats: sanitizeStats(raw?.stats, id => !!levelById(id)) };
}
