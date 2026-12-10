import type { GameStorage, ProgressAdapter } from '../../core/game-types';
import type { ProgressRecord } from '../../core/progress';
import { absorbDaily, bestOf, dailyRecord, unitRecord } from '../_shared/progress-kit';
import { ENEMIES, STAGES, STAGE_IDS, type StageId } from './data';
import { FEATS, PROFILE_KEY, STAGE_CHAIN, hasUnlock, readProfile, type Profile } from './meta';

/**
 * Pocket Survivor in the account (docs/PROGRESS_ADAPTERS.md).
 *
 * Units: each battleground under its own id ('bamboo', 'river', 'camp', 'fortress', 'march') as a level, with
 * its best score (higher is better): status 2 when its final boss fell, 1 when it was played, 0 when it is open
 * but not played yet. A battleground is opened by beating the mid-boss of the one before it, which is not the
 * same as clearing that one (the final boss can fall while the mid-boss still stands, and the mid-boss can fall
 * in a run that is then lost), so "open" travels as the existence of the record, whatever its status.
 * 'best-run' is the best score of any run (the `arena-best` key), 'daily' the longest daily streak.
 *
 * Jade, talents, lifetime totals, the arms and generals unlocked by feats, the collection and the last loadout
 * ride in the `arena-profile` key as they are (newest wins). `absorb` adds only what a battleground's record
 * strictly implies in the game's own rules (`bankRun` in meta.ts): see `settle`.
 */
export const BEST_KEY = 'arena-best';
export const BEST_UNIT = 'best-run';
/** A run that fells a final boss scores at least the boss itself. */
export const LEAST_CLEAR_SCORE = ENEMIES.warden.score;
const MAX_SCORE = 1e12;

const read = (storage: GameStorage): Profile => { try { return readProfile(storage.get<unknown>(PROFILE_KEY, null)); } catch { return readProfile(null); } };
const readBest = (storage: GameStorage): number => {
  try { const value = storage.get<unknown>(BEST_KEY, 0); return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.min(MAX_SCORE, value) : 0; } catch { return 0; }
};
/** A record's score as the game counts one (a whole number above 0), or 0 when it holds none it could have made. */
const scoreOf = (record: ProgressRecord): number => { const told = bestOf(record, 'high'); return told !== undefined && told >= 1 && told <= MAX_SCORE ? Math.floor(told) : 0; };
const isStage = (unit: unknown): unit is StageId => typeof unit === 'string' && (STAGE_IDS as readonly string[]).includes(unit);
/** The battleground the camp screen opens on: the one last played. */
export const resumeStage = (profile: Profile): StageId => profile.last.stage;

/**
 * What the opened and cleared battlegrounds strictly imply, as a run banked by the game would have left it:
 * every battleground before an open one in the chain is open and its mid-boss was met and beaten; a cleared one
 * has met and beaten its final boss, which is the feat that unlocks the Fan Strategist. Lifetime totals are
 * raised to the least they can be (never above), nothing else is granted: no jade, no talents, no other feat.
 */
function settle(profile: Profile): void {
  const see = (key: string) => { if (!profile.seen.includes(key) && profile.seen.length < 80) profile.seen.push(key); };
  let mids = 0;
  for (let index = STAGE_CHAIN.length - 1; index >= 1; index--) {
    if (!profile.stages.includes(STAGE_CHAIN[index])) continue;
    for (let before = 1; before < index; before++) if (!profile.stages.includes(STAGE_CHAIN[before])) profile.stages.push(STAGE_CHAIN[before]);
    mids = index;
    break;
  }
  for (let index = 0; index < mids; index++) see(`mid:${STAGES[STAGE_CHAIN[index]].mid.kind}`);
  for (const stage of profile.cleared) see(`boss:${STAGES[stage].boss}`);
  const totals = profile.totals, finals = profile.cleared.length, played = STAGE_IDS.filter((id) => (profile.best[id] ?? 0) > 0).length;
  totals.mids = Math.max(totals.mids, mids);
  totals.finals = Math.max(totals.finals, finals);
  totals.elites = Math.max(totals.elites, mids);
  totals.kills = Math.max(totals.kills, mids + finals);
  totals.runs = Math.max(totals.runs, played);
  if (totals.runs > 0) totals.bestLevel = Math.max(totals.bestLevel, 1); // a general starts at level 1
  const final = FEATS.find((feat) => feat.id === 'final');
  if (final && final.unlock.kind === 'general' && final.progress(totals) >= final.goal && !hasUnlock(profile, final.unlock)) profile.generals.push(final.unlock.id);
}

const adapter: ProgressAdapter = {
  progressKeys: [PROFILE_KEY, BEST_KEY, 'daily'],

  toRecords(storage) {
    const profile = read(storage), records: ProgressRecord[] = [];
    for (const stage of STAGE_IDS) {
      const best = Math.min(MAX_SCORE, profile.best[stage] ?? 0), cleared = profile.cleared.includes(stage);
      const score = best > 0 ? { best, better: 'high' as const } : {};
      if (cleared) records.push(unitRecord(stage, { status: 2, ...score }));
      else if (best > 0) records.push(unitRecord(stage, { status: 1, ...score }));
      // Bamboo Grove and the Long March are open from the start: only an opened one is news.
      else if (STAGE_CHAIN.indexOf(stage) > 0 && profile.stages.includes(stage)) records.push(unitRecord(stage, { status: 0 }));
    }
    const best = readBest(storage);
    if (best > 0) records.push(unitRecord(BEST_UNIT, { kind: 'mode', status: 1, best, better: 'high' }));
    const daily = dailyRecord(storage);
    if (daily) records.push(daily);
    return records;
  },

  absorb(storage, records) {
    const list: readonly ProgressRecord[] = Array.isArray(records) ? records : [];
    const profile = read(storage);
    let rose = false, bestRun = 0;
    for (const record of list) {
      if (!record || typeof record !== 'object') continue;
      if (record.kind === 'mode' && record.unit === BEST_UNIT) { bestRun = Math.max(bestRun, scoreOf(record)); continue; }
      if (record.kind !== 'level' || !isStage(record.unit)) continue;
      if (record.status !== 0 && record.status !== 1 && record.status !== 2) continue;
      const stage = record.unit;
      if (!profile.stages.includes(stage)) { profile.stages.push(stage); rose = true; }
      if (record.status === 0) continue;
      let score = scoreOf(record);
      if (record.status === 2 && !profile.cleared.includes(stage)) {
        score = Math.max(score, LEAST_CLEAR_SCORE); // a clear with no usable score: the weakest one there is
        profile.cleared.push(stage); rose = true;
      }
      if (score > (profile.best[stage] ?? 0)) { profile.best[stage] = score; rose = true; }
    }
    if (rose) {
      settle(profile);
      storage.set(PROFILE_KEY, profile);
      // The best of any run is never below the best on a battleground.
      for (const stage of STAGE_IDS) bestRun = Math.max(bestRun, profile.best[stage] ?? 0);
    }
    if (bestRun > readBest(storage)) storage.set(BEST_KEY, bestRun);
    absorbDaily(storage, records);
  },

  /** A battleground by its own name; the Daily as the camp screen titles it (menu.ts). */
  label(unit, lang) {
    const zh = lang === 'zh';
    if (isStage(unit)) return zh ? STAGES[unit].zh : STAGES[unit].name;
    if (unit === BEST_UNIT) return zh ? '最佳战绩' : 'Best run';
    if (unit === 'daily') return zh ? '每日战役' : 'Daily Battle';
    return undefined;
  },

  resumeUnit(storage) { return resumeStage(read(storage)); }
};

export default adapter;
