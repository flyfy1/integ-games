/**
 * What Geo Quiz (slug capital-quiz) keeps between visits, and the pure rules of the continent Journey. No
 * question building and no outlines in here (it needs the country list only): the shell loads this with the
 * progress adapter, without the game.
 */
import type { GameStorage } from '../../core/game-types';
import { COUNTRIES, type Region } from './countries';

/** capital: country -> capital; flag: flag -> country; shape: outline -> country. */
export type Mode = 'capital' | 'flag' | 'shape';
export const MODES: readonly Mode[] = ['capital', 'flag', 'shape'];

// ---------------------------------------------------------------------------------------------------------------
// Journey: six continents, two stops and an exam each.

export const JOURNEY: readonly Region[] = ['Europe', 'North America', 'South America', 'Asia', 'Africa', 'Oceania'];
export const STOPS = 3;
/** The exam is the last stop of a continent and must be passed with this many right out of ten. */
export const EXAM_PASS = 8;
export const isExam = (stop: number) => stop === STOPS - 1;

/** Per continent: how many stops are cleared (0..3, 3 = stamped) and the best exam score in right answers. */
export type Journey = { cleared: Partial<Record<Region, number>>; bestExam: Partial<Record<Region, number>> };
export const emptyJourney = (): Journey => ({ cleared: {}, bestExam: {} });
export function cleanJourney(raw: unknown): Journey {
  const out = emptyJourney(), src = (raw && typeof raw === 'object' ? raw : {}) as Partial<Journey>;
  for (const r of JOURNEY) {
    const c = src.cleared?.[r], b = src.bestExam?.[r];
    if (typeof c === 'number' && Number.isFinite(c)) out.cleared[r] = Math.max(0, Math.min(STOPS, Math.floor(c)));
    if (typeof b === 'number' && Number.isFinite(b)) out.bestExam[r] = Math.max(0, Math.min(10, Math.floor(b)));
  }
  return out;
}
export const stampCount = (j: Journey) => JOURNEY.filter((r) => (j.cleared[r] ?? 0) >= STOPS).length;
/** A continent opens once the one before it is stamped. */
export const continentOpen = (j: Journey, region: Region) => { const i = JOURNEY.indexOf(region); return i <= 0 || (j.cleared[JOURNEY[i - 1]] ?? 0) >= STOPS; };
/** The next stop to play on an open continent (stops are taken in order; a stamped continent can replay its exam). */
export const nextStop = (j: Journey, region: Region) => Math.min(STOPS - 1, j.cleared[region] ?? 0);
/** Finishing a stop: the two travel stops clear on finishing, the exam only at EXAM_PASS right answers or more. */
export function recordStop(j: Journey, region: Region, stop: number, correct: number): { journey: Journey; passed: boolean; stamped: boolean } {
  const passed = !isExam(stop) || correct >= EXAM_PASS;
  const before = j.cleared[region] ?? 0, cleared = passed ? Math.max(before, stop + 1) : before;
  const bestExam = isExam(stop) ? { ...j.bestExam, [region]: Math.max(j.bestExam[region] ?? 0, correct) } : j.bestExam;
  return { journey: { cleared: { ...j.cleared, [region]: cleared }, bestExam }, passed, stamped: cleared >= STOPS && before < STOPS };
}

// ---------------------------------------------------------------------------------------------------------------
// Storage keys.

export const JOURNEY_KEY = 'journey', ATLAS_KEY = 'atlas', REVIEW_KEY = 'review';
/** Best score of a classic play or a challenge. The capital mode keeps the original key so old bests carry over. */
export const bestKey = (id: string) => (id === 'capital' ? 'capital-quiz-best' : `capital-quiz-best-${id}`);
/** Everything that has a best of its own: the four classic plays and the challenges that are scored. */
export const BEST_IDS = ['capital', 'flag', 'shape', 'mix', 'daily', 'blitz', 'survival', 'type'] as const;

export function readJourney(storage: GameStorage): Journey {
  try { return cleanJourney(storage.get<unknown>(JOURNEY_KEY, null)); } catch { return emptyJourney(); }
}
export function readBest(storage: GameStorage, id: string): number {
  let raw: unknown = 0;
  try { raw = storage.get<unknown>(bestKey(id), 0); } catch { /* unreadable: none */ }
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.min(1e12, raw) : 0;
}

const KNOWN_ISO = new Set(COUNTRIES.map((c) => c.iso));
export const isCountryCode = (iso: unknown): iso is string => typeof iso === 'string' && KNOWN_ISO.has(iso);
/**
 * A stored atlas (or review list) as lists of country codes per kind, with anything that is not a country of the
 * bank dropped. The game's own `cleanAtlas` (logic.ts) is stricter for outlines: it also needs the outline to
 * exist, which this file cannot know without loading them.
 */
export function readCodes(storage: GameStorage, key: string): Record<Mode, string[]> {
  let raw: unknown = null;
  try { raw = storage.get<unknown>(key, null); } catch { /* unreadable: none */ }
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<Mode, unknown>>;
  const out: Record<Mode, string[]> = { capital: [], flag: [], shape: [] };
  for (const mode of MODES) { const list = src[mode]; if (Array.isArray(list)) out[mode] = [...new Set(list.filter(isCountryCode))]; }
  return out;
}

/** The continent the Journey continues on: the first open one that is not stamped yet. */
export const journeyRegion = (j: Journey): Region | undefined => JOURNEY.find((r) => continentOpen(j, r) && (j.cleared[r] ?? 0) < STOPS);
