import type { ProgressAdapter } from '../../core/game-types';
import type { ProgressRecord } from '../../core/progress';
import { bestOf, clearedUnits, countOf, unitRecord } from '../_shared/progress-kit';
import { PUZZLES } from './puzzle/levels';
import { OLD_KEY, PUZZLE_KEY, loadPuzzle, nextUp, writePuzzle } from './puzzle/save';

/**
 * Crumb Raiders (ant-raid) in the account (docs/PROGRESS_ADAPTERS.md). Units: every puzzle under its own id
 * ('1-1' … '2-4'): cleared with its lowest scent cost (lower is better) and 1 star, or 2 when it was cleared
 * within par ("elegant", which implies cleared); a puzzle that was only failed is "started". A puzzle is open when
 * the one before it is won, so raising the wins unlocks what follows and moves the title's Continue button.
 *
 * The rest of the `puzzle` key rides as it is, newest wins: language, sound settings, the fail counts (they only
 * decide when the hint lights up), the rule cards and story scenes already seen, and the write counter.
 *
 * `save` is the old real-time campaign's key. The game only reads it once, for the language and the "your old
 * campaign was reset" notice, and its level ids collide with the puzzle ids: it stays on the device.
 */
/** Scent no record is taken to mean more than (a yard is 16 × 9 cells). */
const MAX_COST = 999;

const adapter: ProgressAdapter = {
  progressKeys: [PUZZLE_KEY],
  deviceKeys: [OLD_KEY],

  toRecords(storage) {
    const { save } = loadPuzzle(storage), records: ProgressRecord[] = [];
    for (const level of PUZZLES) {
      const rec = save.levels[level.id];
      if (!rec) continue;
      if (rec.win) records.push(unitRecord(level.id, { stars: rec.elegant ? 2 : 1, ...(rec.best === null ? {} : { best: Math.min(MAX_COST, rec.best), better: 'low' as const }) }));
      else records.push(unitRecord(level.id, { status: 1 }));
    }
    return records;
  },

  absorb(storage, records) {
    const { save } = loadPuzzle(storage), cleared = clearedUnits(records);
    let rose = false;
    for (const level of PUZZLES) {
      const record = cleared.get(level.id);
      if (!record) continue;
      const told = bestOf(record, 'low');
      // With no usable number: par when the record says "within par", else unknown (the game shows no cost in its menus).
      const starred = level.par !== undefined && countOf(record.stars) >= 2;
      const cost = told !== undefined && told >= 1 ? Math.min(MAX_COST, Math.floor(told)) : starred ? level.par! : null;
      const elegant = starred || (level.par !== undefined && cost !== null && cost <= level.par);
      const mine = save.levels[level.id] ?? { win: false, elegant: false, fails: 0, best: null };
      const best = cost === null ? mine.best : mine.best === null ? cost : Math.min(mine.best, cost);
      if (mine.win && (mine.elegant || !elegant) && mine.best === best) continue;
      save.levels[level.id] = { ...mine, win: true, elegant: mine.elegant || elegant, best };
      rose = true;
    }
    if (rose) writePuzzle(storage, save); // the game's own write (it counts its writes)
  },

  /** A puzzle as its result card names it: "1-2 · Round the Plate". */
  label(unit, lang) {
    const level = PUZZLES.find((puzzle) => puzzle.id === unit);
    return level ? `${level.id} · ${level.name[lang === 'zh' ? 'zh' : 'en']}` : undefined;
  },

  /** The puzzle the title's Continue button opens: the first open one not won yet (the last one when all are). */
  resumeUnit(storage) { return nextUp(loadPuzzle(storage).save); }
};

export default adapter;
