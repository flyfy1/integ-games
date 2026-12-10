/**
 * Small helpers for a game's progress adapter (`src/games/<slug>/progress-adapter.ts`, how-to in
 * docs/PROGRESS_ADAPTERS.md).
 */
import type { GameStorage } from '../../core/game-types';
import { unitRecord, type ProgressRecord } from '../../core/progress';
import { dailyStorageKey, readDaily } from './daily';

export { unitRecord };

/** The cleared units among merged records, by unit id. Anything that is not a well-formed cleared record is skipped. */
export function clearedUnits(records: readonly ProgressRecord[], kind: 'level' | 'mode' = 'level'): Map<string, ProgressRecord> {
  const out = new Map<string, ProgressRecord>();
  if (!Array.isArray(records)) return out;
  for (const record of records) if (record && typeof record === 'object' && record.kind === kind && record.status === 2 && typeof record.unit === 'string') out.set(record.unit, record);
  return out;
}
/**
 * A flag on a level (a second star condition, a "hard mode" crown), a second best of a level, or an entry of a
 * collection: something that is not a level in its own right. It is a `mode` record, so the account's "levels
 * cleared" counts levels only (docs/PROGRESS_SYNC.md, "What counts as a level"). Name it `<level>:<flag>`.
 */
export function flagRecord(unit: string, fields: { status?: 0 | 1 | 2; best?: number; better?: 'high' | 'low'; plays?: number } = {}): ProgressRecord {
  return unitRecord(unit, { ...fields, kind: 'mode' });
}
/** The flags that are held (status 2), by unit id. A flag stored as a `level` record (before flags were modes) counts too. */
export function clearedFlags(records: readonly ProgressRecord[]): Set<string> {
  const out = new Set<string>();
  if (!Array.isArray(records)) return out;
  for (const record of records) if (record && typeof record === 'object' && (record.kind === 'mode' || record.kind === 'level') && record.status === 2 && typeof record.unit === 'string') out.add(record.unit);
  return out;
}
/** A record's `best` when it is a usable number in the expected direction, else undefined. */
export function bestOf(record: ProgressRecord | undefined, better: 'high' | 'low'): number | undefined {
  return record && record.better === better && typeof record.best === 'number' && Number.isFinite(record.best) ? record.best : undefined;
}
/** A whole count from a record field (stars, plays), 0 for anything else. */
export function countOf(value: unknown, max = Number.MAX_SAFE_INTEGER): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.min(max, Math.floor(value)) : 0;
}

/**
 * The shared daily kit (`_shared/daily.ts`) as one mode record: longest streak as `best`, dailies completed as
 * `plays`. The streak itself, the last date and the scores stay in the key (newest wins).
 */
export function dailyRecord(storage: GameStorage, mode = '', unit = 'daily'): ProgressRecord | undefined {
  const daily = readDaily(storage, mode);
  const played = countOf(daily.played), longest = Math.max(countOf(daily.bestStreak), countOf(daily.streak));
  if (played === 0 && longest === 0) return undefined;
  return unitRecord(unit, { kind: 'mode', status: 2, best: longest, better: 'high', plays: Math.max(played, 1) });
}
/** Raise the daily kit's longest streak and count of dailies to the merged record. Writes only when something rises. */
export function absorbDaily(storage: GameStorage, records: readonly ProgressRecord[], mode = '', unit = 'daily'): void {
  const record = Array.isArray(records) ? records.find((item) => item && item.unit === unit && item.kind === 'mode') : undefined;
  if (!record) return;
  const daily = readDaily(storage, mode);
  const longest = Math.max(daily.bestStreak, countOf(bestOf(record, 'high'))), played = Math.max(daily.played, countOf(record.plays));
  if (longest === daily.bestStreak && played === daily.played) return;
  storage.set(dailyStorageKey(mode), { ...daily, bestStreak: longest, played });
}
