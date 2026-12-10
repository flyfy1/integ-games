import type { ProgressAdapter } from '../../core/game-types';
import type { ProgressRecord } from '../../core/progress';
import { absorbDaily, bestOf, clearedUnits, countOf, dailyRecord, unitRecord } from '../_shared/progress-kit';
import { DIG_PUZZLES, MODE_NAMES, type ModeId } from './modes';
import { BEST_KEY, DAILY_TRACE_KEY, DIG_STARS_KEY, SPRINT_KEY, ULTRA_KEY, readBest, readDigIndex, readDigStars, readMode, readSprint, readUltra } from './save';

/**
 * Block Drop in the account (docs/PROGRESS_ADAPTERS.md).
 *
 * Levels: the Dig puzzles as 'dig-1' … 'dig-20' with their stars (1–3). The game knows a puzzle by its place in
 * the list only (its own `dig-stars` save is a list by position too), so a puzzle inserted in the middle later
 * would renumber both; new puzzles belong at the end. A puzzle is open when it or the one before it has a star,
 * so raising the stars unlocks what follows.
 *
 * Modes: 'marathon' (best score, higher is better), 'sprint' (fastest 40 lines in ms, lower is better), 'ultra'
 * (best two-minute score), 'daily' (longest streak and dailies played). Zen keeps nothing.
 *
 * The pace lines stored next to the Sprint and Ultra bests (line times, score per second) belong to one run and
 * are not in the records: a best raised from the account comes without one, and the game draws none until the
 * best is beaten here. `mode` and `dig-index` (where the cabinet opens) ride as keys, newest wins.
 * `daily-trace` is today's pace line, of no use tomorrow: it stays on the device.
 */
const unitOf = (index: number) => `dig-${index + 1}`;
/** No Sprint is faster than this (40 lines take a hundred pieces), and no score is larger than that. */
const MIN_SPRINT_MS = 10_000, MAX_SPRINT_MS = 24 * 3600 * 1000, MAX_SCORE = 1e9;
const mode = (records: readonly ProgressRecord[], unit: string) => (Array.isArray(records) ? records.find((record) => record && record.unit === unit && record.kind === 'mode') : undefined);

const adapter: ProgressAdapter = {
  progressKeys: [DIG_STARS_KEY, BEST_KEY, SPRINT_KEY, ULTRA_KEY, 'daily'],
  deviceKeys: [DAILY_TRACE_KEY],

  toRecords(storage) {
    const records: ProgressRecord[] = [], stars = readDigStars(storage);
    const opened = readMode(storage) === 'dig' ? readDigIndex(storage) : -1;
    DIG_PUZZLES.forEach((_, i) => {
      if (stars[i] > 0) records.push(unitRecord(unitOf(i), { stars: stars[i] }));
      else if (i === opened) records.push(unitRecord(unitOf(i), { status: 0 }));
    });
    const marathon = Math.min(MAX_SCORE, Math.floor(readBest(storage))), sprint = readSprint(storage).best, ultra = Math.min(MAX_SCORE, Math.floor(readUltra(storage).best));
    if (marathon > 0) records.push(unitRecord('marathon', { kind: 'mode', status: 1, best: marathon, better: 'high' }));
    if (sprint !== null) records.push(unitRecord('sprint', { kind: 'mode', status: 2, best: Math.min(MAX_SPRINT_MS, Math.max(1, Math.round(sprint))), better: 'low' }));
    if (ultra > 0) records.push(unitRecord('ultra', { kind: 'mode', status: 2, best: ultra, better: 'high' }));
    const daily = dailyRecord(storage);
    if (daily) records.push(daily);
    return records;
  },

  absorb(storage, records) {
    const cleared = clearedUnits(records), stars = readDigStars(storage);
    let rose = false;
    DIG_PUZZLES.forEach((_, i) => {
      const record = cleared.get(unitOf(i));
      if (!record) return;
      const told = Math.max(1, countOf(record.stars, 3));
      if (told > stars[i]) { stars[i] = told; rose = true; }
    });
    if (rose) storage.set(DIG_STARS_KEY, stars);

    const marathon = Math.min(MAX_SCORE, countOf(bestOf(mode(records, 'marathon'), 'high')));
    if (marathon > readBest(storage)) storage.set(BEST_KEY, marathon);

    const fastest = bestOf(mode(records, 'sprint'), 'low'), sprint = readSprint(storage).best;
    if (fastest !== undefined && fastest > 0) {
      const ms = Math.min(MAX_SPRINT_MS, Math.max(MIN_SPRINT_MS, Math.round(fastest)));
      if (sprint === null || ms < sprint) storage.set(SPRINT_KEY, { best: ms, marks: [] });
    }

    const ultra = Math.min(MAX_SCORE, countOf(bestOf(mode(records, 'ultra'), 'high')));
    if (ultra > readUltra(storage).best) storage.set(ULTRA_KEY, { best: ultra, trace: [] });

    absorbDaily(storage, records);
  },

  /** A Dig puzzle as the cabinet's mode button names it ("Dig 4 · Two wells"); a mode by its own name. */
  label(unit, lang) {
    const i = lang === 'zh' ? 1 : 0, index = DIG_PUZZLES.findIndex((_, at) => unitOf(at) === unit);
    if (index >= 0) return `${i ? '挖掘' : 'Dig'} ${index + 1} · ${DIG_PUZZLES[index].name[i]}`;
    return typeof unit === 'string' && unit !== 'dig' && Object.prototype.hasOwnProperty.call(MODE_NAMES, unit) ? MODE_NAMES[unit as ModeId][i] : undefined;
  },

  /** Where the cabinet opens: the Dig puzzle last chosen, or the mode last played. */
  resumeUnit(storage) { const last = readMode(storage); return last === 'dig' ? unitOf(readDigIndex(storage)) : last; }
};

export default adapter;
