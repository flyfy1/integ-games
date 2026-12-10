import type { ProgressAdapter } from '../../core/game-types';
import type { ProgressRecord } from '../../core/progress';
import { bestOf, clearedUnits, countOf, unitRecord } from '../_shared/progress-kit';
import { HOLES } from './holes';
import { createI18n } from './i18n';
import { SAVE_KEY, loadSave, nextHole } from './save';

/**
 * Pebble Putt in the account (docs/PROGRESS_ADAPTERS.md). Units: every holed hole as 'hole-<id>' (the id stored
 * with the hole, 1 … 18) with its fewest strokes (lower is better) and its stars. The three stars are nested
 * (holed, holed within par, hole in one), so their count says which ones are held. A hole is open when the one
 * before it is holed, so raising the holes unlocks what follows and moves the title's play button.
 *
 * Language, the sound and motion settings and the party set-up ride in the `save` key as they are (newest wins).
 */
export const unitOf = (id: number) => `hole-${id}`;
/** Strokes no record is taken to mean more than. */
const MAX_STROKES = 99;

const adapter: ProgressAdapter = {
  progressKeys: [SAVE_KEY],

  toRecords(storage) {
    const save = loadSave(storage), records: ProgressRecord[] = [];
    for (const hole of HOLES) {
      const rec = save.holes[hole.id];
      if (!rec) continue;
      const [holed, par, ace] = rec.stars;
      if (holed) records.push(unitRecord(unitOf(hole.id), { stars: ace ? 3 : par ? 2 : 1, best: Math.min(MAX_STROKES, Math.max(1, Math.round(rec.best))), better: 'low' }));
      else records.push(unitRecord(unitOf(hole.id), { status: 1 }));
    }
    return records;
  },

  absorb(storage, records) {
    const save = loadSave(storage), cleared = clearedUnits(records);
    let rose = false;
    for (const hole of HOLES) {
      const record = cleared.get(unitOf(hole.id));
      if (!record) continue;
      const told = bestOf(record, 'low'), count = countOf(record.stars, 3);
      // With no usable number: what the stars say (an ace is 1, par is par), else holed one over par.
      const strokes = told !== undefined && told >= 1 ? Math.min(MAX_STROKES, Math.floor(told)) : count >= 3 ? 1 : count === 2 ? hole.par : hole.par + 1;
      const stars = Math.max(1, count, strokes === 1 ? 3 : strokes <= hole.par ? 2 : 1);
      const mine = save.holes[hole.id];
      const next = {
        best: mine && mine.stars[0] ? Math.min(mine.best, strokes) : strokes,
        stars: [true, stars >= 2 || !!mine?.stars[1], stars >= 3 || !!mine?.stars[2]] as [boolean, boolean, boolean]
      };
      if (!mine || mine.best !== next.best || mine.stars.some((on, i) => on !== next.stars[i])) { save.holes[hole.id] = next; rose = true; }
    }
    if (rose) storage.set(SAVE_KEY, save);
  },

  /** A hole as the game's own readout names it: "Hole 3 · Lean" / "第 3 洞 · 斜坡". */
  label(unit, lang) {
    const hole = HOLES.find((item) => unitOf(item.id) === unit);
    if (!hole) return undefined;
    const i18n = createI18n(lang === 'zh' ? 'zh' : 'en');
    return `${i18n.t('hud.hole', { n: hole.id })} · ${i18n.tr(hole.name)}`;
  },

  /** The hole the title's play button opens; none once every hole is holed (the button then opens the map). */
  resumeUnit(storage) { const hole = nextHole(loadSave(storage)); return hole ? unitOf(hole.id) : undefined; }
};

export default adapter;
