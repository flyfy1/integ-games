/**
 * What Shove Pond remembers, read the same way by the game and by its progress adapter.
 *
 * Progress and settings live in the `pond` key, which follows the account. The player's frog name is text they
 * typed, so it stays on this device in its own key `name` and is never sent (docs/PROGRESS_SYNC.md, Privacy).
 * Before account progress existed both sat together in the key `save`; that key is device state now (so it can
 * never be sent, name and all) and `migrateSave` moves its contents to the two new keys the next time the game
 * is opened. Until then `readSave` and `readName` read through to it.
 */
import type { GameStorage } from '../../core/game-types';
import { isLang, type Lang } from './i18n';
import { LESSONS, PUZZLES } from './levels';

export type Save = { v: 1; lang?: Lang; school: number; puzzles: string[]; ladder: number; matches: number; wins: number; best: number };
export const SAVE_KEY = 'pond', LEGACY_SAVE_KEY = 'save', NAME_KEY = 'name';
export const NAME_MAX = 14, LADDER_STEPS = 3;

type Raw = Record<string, unknown>;
const plain = (value: unknown): Raw | null => (value && typeof value === 'object' && !Array.isArray(value) ? value as Raw : null);
const count = (value: unknown, max = 1e9) => { const n = Number(value); return Number.isFinite(n) && n > 0 ? Math.min(max, Math.floor(n)) : 0; };
const peek = (storage: GameStorage, key: string): unknown => { try { return storage.get<unknown>(key, null); } catch { return null; } };

/** Storage can hold anything, so every field is rebuilt rather than trusted. A name in it is dropped. */
export function parseSave(value: unknown): Save {
  const raw = plain(value) ?? {};
  return {
    v: 1, lang: isLang(raw.lang) ? raw.lang : undefined,
    school: count(raw.school, LESSONS.length),
    puzzles: Array.isArray(raw.puzzles) ? [...new Set(raw.puzzles.filter((p): p is string => typeof p === 'string'))] : [],
    ladder: count(raw.ladder, LADDER_STEPS),
    matches: count(raw.matches), wins: count(raw.wins), best: count(raw.best)
  };
}
/** Pure: the current save, or the old `save` key while it has not been moved yet. */
export function readSave(storage: GameStorage): Save {
  return parseSave(plain(peek(storage, SAVE_KEY)) ?? peek(storage, LEGACY_SAVE_KEY));
}
const cleanName = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim().slice(0, NAME_MAX) : undefined);
/** Pure: this device's frog name. */
export function readName(storage: GameStorage): string | undefined {
  return cleanName(peek(storage, NAME_KEY)) ?? cleanName(plain(peek(storage, LEGACY_SAVE_KEY))?.name);
}
export function writeName(storage: GameStorage, name: string | undefined): void {
  const clean = cleanName(name);
  if (clean) storage.set(NAME_KEY, clean); else storage.remove(NAME_KEY);
}

/** Raise `save` to include what `other` has done. True when something rose. */
export function raiseSave(save: Save, other: Pick<Save, 'school' | 'puzzles' | 'ladder' | 'best'>): boolean {
  let rose = false;
  if (other.school > save.school) { save.school = other.school; rose = true; }
  for (const id of other.puzzles) if (!save.puzzles.includes(id)) { save.puzzles.push(id); rose = true; }
  if (other.ladder > save.ladder) { save.ladder = other.ladder; rose = true; }
  if (other.best > save.best) { save.best = other.best; rose = true; }
  return rose;
}

/**
 * Called when the game opens: move an old `save` to `pond` (progress, without the name) and `name` (this device
 * only). Nothing is lost: when an account copy of `pond` is already here, the old save's lessons, puzzles, ladder
 * steps and best are added to it. The old key is removed only once both new keys read back.
 */
export function migrateSave(storage: GameStorage): void {
  const legacy = plain(peek(storage, LEGACY_SAVE_KEY));
  if (!legacy) return;
  const name = cleanName(legacy.name);
  if (name && !cleanName(peek(storage, NAME_KEY))) storage.set(NAME_KEY, name);
  const current = plain(peek(storage, SAVE_KEY)), old = parseSave(legacy);
  if (!current) storage.set(SAVE_KEY, old);
  else { const save = parseSave(current); if (raiseSave(save, old)) storage.set(SAVE_KEY, save); }
  if (plain(peek(storage, SAVE_KEY)) && (!name || cleanName(peek(storage, NAME_KEY)))) storage.remove(LEGACY_SAVE_KEY);
}

export const lessonUnit = (id: string) => `lesson-${id}`, puzzleUnit = (id: string) => `puzzle-${id}`, ladderUnit = (step: number) => `ladder-${step}`;
/** The first puzzle not solved yet, -1 when all are. */
export const nextPuzzle = (save: Save): number => PUZZLES.findIndex((puzzle) => !save.puzzles.includes(puzzle.id));
/** What comes next for this player: the lesson the game opens on, then the first unsolved puzzle, then the ladder step. */
export function resumeUnit(save: Save): string | undefined {
  if (save.school < LESSONS.length) return lessonUnit(LESSONS[save.school].id);
  const puzzle = nextPuzzle(save);
  if (puzzle >= 0) return puzzleUnit(PUZZLES[puzzle].id);
  return save.ladder < LADDER_STEPS ? ladderUnit(save.ladder + 1) : undefined;
}
