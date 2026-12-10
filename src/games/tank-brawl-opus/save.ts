/** Where Tank Brawl keeps what it remembers, read the same way by the game and by its progress adapter. */
import type { GameStorage } from '../../core/game-types';
import { validCareer, type Career } from './career';
import { TOUR, tourUnlocked } from './tour';

export const CAREER_KEY = 'career', SETTINGS_KEY = 'settings';

export function readCareer(storage: GameStorage): Career {
  try { return validCareer(storage.get<unknown>(CAREER_KEY, null)); } catch { return validCareer(null); }
}
/** The stored settings as a plain object (anything else reads as none). */
export function rawSettings(storage: GameStorage): Record<string, unknown> {
  let raw: unknown = null;
  try { raw = storage.get<unknown>(SETTINGS_KEY, null); } catch { /* unreadable: none */ }
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
}
export const validStop = (value: unknown): number => (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < TOUR.length ? value : 0);
/** The stop the tour map opens on: the one last selected, or stop 1 when that one is not open (yet). */
export const tourCursor = (tour: readonly number[], stop: unknown): number => { const index = validStop(stop); return tourUnlocked(tour, index) ? index : 0; };
/** The first stop not won yet, -1 when the tour is finished. */
export const tourFrontier = (tour: readonly number[]): number => tour.findIndex((stars) => !(stars > 0));
