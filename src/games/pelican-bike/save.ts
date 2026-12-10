import type { GameStorage } from '../../core/game-types';
import { COASTS, coastOf, LEVELS, ORDER } from './levels';
import type { StageBest } from './sim';

/**
 * Where Pelican Pedal keeps its progress, shared by the game (index.ts) and its account adapter
 * (progress-adapter.ts) so the two cannot drift apart. Nothing here draws or makes a sound.
 *
 * - `stages`, `storm`: one best per stage, indexed by stage id (the position in LEVELS, which COASTS and the
 *   ghost keys also use), for the normal ride and the storm remix.
 * - `hiscore`: the best score of a run.
 * - `legacyChain`: decided once per device, see `stageOpen`.
 */
export const STAGES_KEY = 'stages', STORM_KEY = 'storm', HISCORE_KEY = 'hiscore', LEGACY_KEY = 'legacyChain';
export type Book = (StageBest | null)[];

const whole = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(max, Math.floor(v)) : 0);
/** One stored best, or null when it is not one. Missing counts (a save from before medals) read as 0. */
export function parseBest(raw: unknown): StageBest | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Partial<Record<keyof StageBest, unknown>>;
  if (typeof b.time !== 'number' || !Number.isFinite(b.time) || b.time < 0) return null;
  return { time: b.time, fish: whole(b.fish, 9999), stars: whole(b.stars, 3), medals: whole(b.medals, 7) & 7 };
}
/** A book of bests, one slot per stage, whatever was stored. */
export function readBook(storage: GameStorage, key: string): Book {
  let stored: unknown = null;
  try { stored = storage.get<unknown>(key, null); } catch { /* unreadable: an empty book */ }
  return LEVELS.map((_l, i) => (Array.isArray(stored) ? parseBest(stored[i]) : null));
}
export function readHiScore(storage: GameStorage): number {
  let v: unknown = 0;
  try { v = storage.get<unknown>(HISCORE_KEY, 0); } catch { /* unreadable */ }
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
}
/** The device's old-chain decision, or null when it has not been made yet. */
export function readLegacy(storage: GameStorage): boolean | null {
  let v: unknown = null;
  try { v = storage.get<unknown>(LEGACY_KEY, null); } catch { /* unreadable */ }
  return typeof v === 'boolean' ? v : null;
}
/** The decision the game makes the first time it loads a save: did it already have progress on the original four stages? */
export const legacyFrom = (bests: readonly (StageBest | null | undefined)[]) => bests.slice(0, 4).some(Boolean);

/**
 * A stage is open once it has been ridden, or the stage before it in play order has. For a save that already had
 * progress on the original four stages before the coasts arrived (`legacy`), those four also keep opening along the
 * old straight 1-2-3-4 chain, so nobody loses a stage they could play before.
 */
export function stageOpen(id: number, bests: readonly (StageBest | null | undefined)[], legacy = false): boolean {
  if (bests[id]) return true;
  const pos = ORDER.indexOf(id);
  if (pos === 0) return true;
  if (pos > 0 && bests[ORDER[pos - 1]]) return true;
  return legacy && id > 0 && id <= 3 && !!bests[id - 1];
}
/** A coast's storm remixes open together once all three of its stages are cleared. */
export function stormOpen(id: number, bests: readonly (StageBest | null | undefined)[]): boolean {
  return (COASTS[coastOf(id)]?.stages ?? []).every((k) => !!bests[k]);
}
/** The stage the title screen opens on: the first open stage not ridden yet, else the last open one. */
export function resumeStage(bests: readonly (StageBest | null | undefined)[], legacy = false): number {
  const open = (id: number) => stageOpen(id, bests, legacy);
  return ORDER.find((id) => open(id) && !bests[id]) ?? ORDER.filter(open).pop() ?? 0;
}
