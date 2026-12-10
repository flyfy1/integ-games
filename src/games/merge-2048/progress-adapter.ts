import type { ProgressAdapter } from '../../core/game-types';
import type { ProgressRecord } from '../../core/progress';
import { absorbDaily, bestOf, clearedUnits, countOf, dailyRecord, unitRecord } from '../_shared/progress-kit';
import { MOVE_PUZZLES } from './puzzles';
import { BEST_KEYS, BEST_TILE_KEY, PUZZLE_STARS_KEY, SCORED_MODES, readMode, readNumber, readPuzzleIndex, readPuzzleStars } from './save';

/**
 * 2048 Merge in the account (docs/PROGRESS_ADAPTERS.md).
 *
 * Levels: the Move puzzles as 'puzzle-1' … 'puzzle-30' with their stars (1–3). The game knows a puzzle by its
 * place in the list only (its own `puzzle-stars` save is a list by position too), so a puzzle inserted in the
 * middle later would renumber both; new puzzles belong at the end. A puzzle is open when it or the one before it
 * has a star, so raising the stars unlocks what follows.
 *
 * Modes: 'classic', 'small' (3×3), 'large' (5×5) and 'stones' with their best scores, 'classic-tile' with the
 * largest tile ever made on the classic board, 'daily' with the longest streak and the dailies played.
 *
 * The boards in progress (`save`, `save-3`, `save-5`, `save-stones`, `save-daily`), the mode and the puzzle the
 * game opens in ride as keys, newest wins: the device that moved last decides which board is on the table.
 */
const unitOf = (index: number) => `puzzle-${index + 1}`;
const TILE_UNIT = 'classic-tile';
/** The boards as the game's mode buttons name them (MODES in index.ts; tests/progress-labels.test.ts holds them to it). */
export const MODE_LABELS: Record<string, readonly [string, string]> = {
  classic: ['4×4', '4×4'], small: ['3×3', '3×3'], large: ['5×5', '5×5'], stones: ['Stones', '石块'], daily: ['Daily', '每日'],
  [TILE_UNIT]: ['4×4 · biggest tile', '4×4 · 最大方块']
};
/** No score is taken to be larger than this, and no tile larger than a 4×4 board can hold. */
const MAX_SCORE = 1e9, MAX_TILE = 131_072;
const mode = (records: readonly ProgressRecord[], unit: string) => (Array.isArray(records) ? records.find((record) => record && record.unit === unit && record.kind === 'mode') : undefined);
/** The largest power of two (from 2) not above a number, 0 below 2. */
const tileAtMost = (value: number) => (value >= 2 ? Math.min(MAX_TILE, 2 ** Math.floor(Math.log2(value))) : 0);

const adapter: ProgressAdapter = {
  progressKeys: [PUZZLE_STARS_KEY, ...SCORED_MODES.map((id) => BEST_KEYS[id]), BEST_TILE_KEY, 'daily'],

  toRecords(storage) {
    const records: ProgressRecord[] = [], stars = readPuzzleStars(storage);
    const opened = readMode(storage) === 'puzzle' ? readPuzzleIndex(storage) : -1;
    MOVE_PUZZLES.forEach((_, i) => {
      if (stars[i] > 0) records.push(unitRecord(unitOf(i), { stars: stars[i] }));
      else if (i === opened) records.push(unitRecord(unitOf(i), { status: 0 }));
    });
    for (const id of SCORED_MODES) {
      const best = Math.min(MAX_SCORE, Math.floor(readNumber(storage, BEST_KEYS[id])));
      if (best > 0) records.push(unitRecord(id, { kind: 'mode', status: 1, best, better: 'high' }));
    }
    const tile = tileAtMost(readNumber(storage, BEST_TILE_KEY));
    if (tile > 0) records.push(unitRecord(TILE_UNIT, { kind: 'mode', status: 1, best: tile, better: 'high' }));
    const daily = dailyRecord(storage);
    if (daily) records.push(daily);
    return records;
  },

  absorb(storage, records) {
    const cleared = clearedUnits(records), stars = readPuzzleStars(storage);
    let rose = false;
    MOVE_PUZZLES.forEach((_, i) => {
      const record = cleared.get(unitOf(i));
      if (!record) return;
      const told = Math.max(1, countOf(record.stars, 3));
      if (told > stars[i]) { stars[i] = told; rose = true; }
    });
    if (rose) storage.set(PUZZLE_STARS_KEY, stars);

    for (const id of SCORED_MODES) {
      const best = Math.min(MAX_SCORE, countOf(bestOf(mode(records, id), 'high')));
      if (best > readNumber(storage, BEST_KEYS[id])) storage.set(BEST_KEYS[id], best);
    }
    const tile = tileAtMost(bestOf(mode(records, TILE_UNIT), 'high') ?? 0);
    if (tile > readNumber(storage, BEST_TILE_KEY)) storage.set(BEST_TILE_KEY, tile);

    absorbDaily(storage, records);
  },

  /** A Move puzzle as its "solved" card numbers it ("Puzzle 7" / "第 7 题"); a board by the name on its mode button. */
  label(unit, lang) {
    const i = lang === 'zh' ? 1 : 0, index = MOVE_PUZZLES.findIndex((_, at) => unitOf(at) === unit);
    if (index >= 0) return i ? `第 ${index + 1} 题` : `Puzzle ${index + 1}`;
    return typeof unit === 'string' && Object.prototype.hasOwnProperty.call(MODE_LABELS, unit) ? MODE_LABELS[unit][i] : undefined;
  },

  /** Where the game opens: the Move puzzle last chosen, or the board last played. */
  resumeUnit(storage) { const last = readMode(storage); return last === 'puzzle' ? unitOf(readPuzzleIndex(storage)) : last; }
};

export default adapter;
