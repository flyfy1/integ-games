import type { ProgressAdapter } from '../../core/game-types';
import type { ProgressRecord } from '../../core/progress';
import { bestOf, clearedUnits, unitRecord } from '../_shared/progress-kit';
import { LEVELS } from './levels';
import { SAVE_KEY, readSave, resumeLevel } from './save';

/**
 * Tide Bell in the account (docs/PROGRESS_ADAPTERS.md). Units: every solved level under its own id ('1-1' …)
 * with its best move count (lower is better) and the game's own stars: 1 for solved, 2 for solved in par. A
 * level is open when it or the one before it is solved, so raising `best` unlocks what follows. The language
 * rides in the `save` key as it is.
 */
/** Moves written for a level the account says is solved without saying in how many (never the case for records
 *  this adapter made): solved, clearly not in par. */
const UNKNOWN_MOVES = 999;

const adapter: ProgressAdapter = {
  progressKeys: [SAVE_KEY],
  // 'daily-cove' holds today's generated cove (a cache any device can draw again). The daily kit's streak record
  // for mode 'cove' lands on the same key and the two overwrite each other, so there is no streak to sync yet.
  deviceKeys: ['daily-cove'],

  toRecords(storage) {
    const save = readSave(storage), records: ProgressRecord[] = [];
    for (const level of LEVELS) {
      const moves = save.best[level.id];
      if (moves !== undefined) records.push(unitRecord(level.id, { stars: moves <= level.par ? 2 : 1, best: moves, better: 'low' }));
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
      const told = bestOf(record, 'low');
      // Nothing beats par, so a smaller number is not a result of this level as it is today.
      const moves = told !== undefined && told > 0 ? Math.max(level.par, Math.floor(told)) : record.stars >= 2 ? level.par : UNKNOWN_MOVES;
      const mine = save.best[level.id];
      if (mine === undefined || moves < mine) { save.best[level.id] = moves; rose = true; }
      // A solved level has shown its ghost hint, exactly as a win here records it.
      if (!save.ghosts.includes(level.id)) { save.ghosts.push(level.id); rose = true; }
    }
    if (rose) storage.set(SAVE_KEY, save);
  },

  /** A level by its id and its own name: "1-2 · Driftwood" / "1-2 · 浮木". */
  label(unit, lang) {
    const level = LEVELS.find((item) => item.id === unit);
    return level ? `${level.id} · ${level.name[lang === 'zh' ? 'zh' : 'en']}` : undefined;
  },

  resumeUnit(storage) { return resumeLevel(readSave(storage)).id; }
};

export default adapter;
