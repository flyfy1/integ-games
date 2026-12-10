import type { GameStorage } from '../../core/game-types';
import { isLang, type Lang } from './i18n';
import { LEVELS, levelById, type LevelDef } from './levels';

/** Tide Bell's save: best moves per cleared level, the ghost hints already shown, the last level opened. */
export type Save = { v: 1; best: Record<string, number>; ghosts: string[]; last?: string; lang?: Lang };
export const SAVE_KEY = 'save';

/** Tolerant read: unknown levels and anything that is not a number are dropped. */
export function readSave(storage: GameStorage): Save {
  const raw = storage.get<Partial<Save> | null>(SAVE_KEY, null);
  const best: Record<string, number> = {};
  if (raw && typeof raw.best === 'object' && raw.best) for (const [k, v] of Object.entries(raw.best)) if (typeof v === 'number' && levelById(k)) best[k] = v;
  return { v: 1, best, ghosts: Array.isArray(raw?.ghosts) ? raw!.ghosts.filter(g => typeof g === 'string') : [], last: typeof raw?.last === 'string' && levelById(raw.last) ? raw.last : undefined, lang: isLang(raw?.lang) ? raw!.lang : undefined };
}

/** The level the game opens with: the last one opened if it is still unsolved, else the first unsolved one. */
export function resumeLevel(save: Save): LevelDef {
  const last = levelById(save.last ?? '');
  if (last && save.best[last.id] === undefined) return last;
  return LEVELS.find(l => save.best[l.id] === undefined) ?? LEVELS[0];
}
