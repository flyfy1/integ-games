import type { ProgressAdapter } from '../../core/game-types';
import type { ProgressRecord } from '../../core/progress';
import { bestOf, clearedUnits, countOf, unitRecord } from '../_shared/progress-kit';
import { createI18n } from './i18n';
import { LEVELS, levelById, levelCode } from './levels';
import { resumeLevel } from './progress';
import { starsFor } from './rules';
import { MAX_MOVES, SAVE_KEY, readSave } from './save';

/**
 * Frost Glide in the account (docs/PROGRESS_ADAPTERS.md). Units: every cleared level under the game's own level
 * id (a hash of its rows, 'jnmtzl': the same id the save is keyed by, so moving a level to another chapter keeps
 * its record) with its fewest moves (lower is better) and the game's stars (3 at par, 2 within par × 1.5, else 1).
 * A level that was tried and not cleared is "started", the one last opened is "seen". Unlocks, the chapter stars
 * and the level the game opens on are all worked out from `best`, so raising `best` is the whole job.
 *
 * The per-level stats (time, hints, undos, the "already reported" flags) and the language ride in the `save` key
 * as they are, newest wins. A level cleared on another device arrives without stats, which the game already knows
 * as "cleared before stats existed": nothing is counted or reported for it here.
 */
/** Moves written for a level the account says is cleared without saying in how many: cleared, one star. */
const UNKNOWN_MOVES = 999;

const adapter: ProgressAdapter = {
  progressKeys: [SAVE_KEY],

  toRecords(storage) {
    const save = readSave(storage), records: ProgressRecord[] = [];
    for (const level of LEVELS) {
      const moves = save.best[level.id];
      if (moves !== undefined) records.push(unitRecord(level.id, { stars: starsFor(moves, level.par), best: moves, better: 'low' }));
      else if ((save.stats[level.id]?.attempts ?? 0) > 0) records.push(unitRecord(level.id, { status: 1 }));
      else if (save.last === level.id) records.push(unitRecord(level.id, { status: 0 }));
    }
    return records;
  },

  absorb(storage, records) {
    const save = readSave(storage), cleared = clearedUnits(records);
    let rose = false;
    for (const level of LEVELS) {
      const record = cleared.get(level.id);
      if (!record) continue;
      const told = bestOf(record, 'low'), stars = countOf(record.stars, 3);
      // Par is the shortest solution, so a smaller number is not a result of this level as it is today.
      const moves = told !== undefined && told > 0 ? Math.min(MAX_MOVES, Math.max(level.par, Math.floor(told)))
        : stars >= 3 ? level.par : stars === 2 ? Math.ceil(level.par * 1.5) : Math.max(UNKNOWN_MOVES, level.par * 2);
      const mine = save.best[level.id];
      if (mine === undefined || moves < mine) { save.best[level.id] = moves; rose = true; }
    }
    if (rose) storage.set(SAVE_KEY, save);
  },

  /** A level as the menu names it: its chapter-position code and its name ("3-4 · Turnabout"), or "Level 3-4". */
  label(unit, lang) {
    const level = typeof unit === 'string' ? levelById(unit) : undefined;
    if (!level) return undefined;
    const l = lang === 'zh' ? 'zh' : 'en', code = levelCode(level), name = level.name?.[l];
    return name ? `${code} · ${name}` : createI18n(l).t('levelN', { code });
  },

  /** The level the game opens on: the first one still to clear. */
  resumeUnit(storage) { return resumeLevel(readSave(storage).best, LEVELS).id; }
};

export default adapter;
