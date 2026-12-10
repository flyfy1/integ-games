import type { ProgressAdapter } from '../../core/game-types';
import type { ProgressRecord } from '../../core/progress';
import { absorbDaily, bestOf, clearedUnits, countOf, dailyRecord, unitRecord } from '../_shared/progress-kit';
import { JAR_PUZZLES } from './modes';
import { BEST_KEY, DISCOVERED_KEY, PUZZLE_STARS_KEY, readBest, readDiscovered, readMode, readPuzzleIndex, readPuzzleStars } from './save';
import { MAX_DROP_TIER, TOP_TIER } from './sim';

/**
 * Fruit Orbit (fruit-merge) in the account (docs/PROGRESS_ADAPTERS.md).
 *
 * Levels: the Jar puzzles as 'jar-1' … 'jar-20' with their stars (1–3). The game knows a puzzle by its place in
 * the list only (its own `puzzle-stars` save is a list by position too), so a puzzle inserted in the middle later
 * would renumber both; new puzzles belong at the end. A puzzle is open when it or the one before it has a star,
 * so raising the stars unlocks what follows.
 *
 * Modes: 'classic' with the best score, 'discovered' with the largest fruit ever made (its tier, 5 … 10: it opens
 * the jar skins, so it must not go back), 'daily' with the longest streak and the dailies played.
 *
 * The mode and puzzle the game opens in, the jar skin and the place in the mission pool ride as keys, newest wins.
 */
const unitOf = (index: number) => `jar-${index + 1}`;
const MAX_SCORE = 1e9;
/** The modes as the game's menu names them (index.ts; tests/progress-labels.test.ts holds them to it). */
export const MODE_LABELS: Record<string, readonly [string, string]> = { classic: ['Classic', '经典'], daily: ['Daily jar', '每日一罐'], discovered: ['Biggest fruit', '最大的水果'] };
const mode = (records: readonly ProgressRecord[], unit: string) => (Array.isArray(records) ? records.find((record) => record && record.unit === unit && record.kind === 'mode') : undefined);

const adapter: ProgressAdapter = {
  progressKeys: [PUZZLE_STARS_KEY, BEST_KEY, DISCOVERED_KEY, 'daily'],

  toRecords(storage) {
    const records: ProgressRecord[] = [], stars = readPuzzleStars(storage);
    const opened = readMode(storage) === 'puzzle' ? readPuzzleIndex(storage) : -1;
    JAR_PUZZLES.forEach((_, i) => {
      if (stars[i] > 0) records.push(unitRecord(unitOf(i), { stars: stars[i] }));
      else if (i === opened) records.push(unitRecord(unitOf(i), { status: 0 }));
    });
    const best = Math.min(MAX_SCORE, Math.floor(readBest(storage))), discovered = readDiscovered(storage);
    if (best > 0) records.push(unitRecord('classic', { kind: 'mode', status: 1, best, better: 'high' }));
    if (discovered > MAX_DROP_TIER) records.push(unitRecord('discovered', { kind: 'mode', status: discovered >= TOP_TIER ? 2 : 1, best: discovered, better: 'high' }));
    const daily = dailyRecord(storage);
    if (daily) records.push(daily);
    return records;
  },

  absorb(storage, records) {
    const cleared = clearedUnits(records), stars = readPuzzleStars(storage);
    let rose = false;
    JAR_PUZZLES.forEach((_, i) => {
      const record = cleared.get(unitOf(i));
      if (!record) return;
      const told = Math.max(1, countOf(record.stars, 3));
      if (told > stars[i]) { stars[i] = told; rose = true; }
    });
    if (rose) storage.set(PUZZLE_STARS_KEY, stars);

    const best = Math.min(MAX_SCORE, countOf(bestOf(mode(records, 'classic'), 'high')));
    if (best > readBest(storage)) storage.set(BEST_KEY, best);

    const discovered = countOf(bestOf(mode(records, 'discovered'), 'high'), TOP_TIER);
    if (discovered > readDiscovered(storage)) storage.set(DISCOVERED_KEY, discovered);

    absorbDaily(storage, records);
  },

  /** A Jar puzzle as the game's own readout names it ("Jar 4 · Peach stack"); a mode as the menu names it. */
  label(unit, lang) {
    const i = lang === 'zh' ? 1 : 0, index = JAR_PUZZLES.findIndex((_, at) => unitOf(at) === unit);
    if (index >= 0) return `${i ? '罐子' : 'Jar'} ${index + 1} · ${JAR_PUZZLES[index].name[i]}`;
    return typeof unit === 'string' && Object.prototype.hasOwnProperty.call(MODE_LABELS, unit) ? MODE_LABELS[unit][i] : undefined;
  },

  /** Where the game opens: the Jar puzzle last chosen, or the mode last played. */
  resumeUnit(storage) { const last = readMode(storage); return last === 'puzzle' ? unitOf(readPuzzleIndex(storage)) : last; }
};

export default adapter;
