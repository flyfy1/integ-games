import type { ProgressAdapter } from '../../core/game-types';
import type { ProgressRecord } from '../../core/progress';
import { absorbDaily, bestOf, clearedFlags, clearedUnits, countOf, dailyRecord, flagRecord, unitRecord } from '../_shared/progress-kit';
import { LEVELS } from './data/levels';
import { EN, ZH } from './i18n';
import { SAVE_KEY, loadSave, nextLevel, nightUnlocked, writeSave, type LevelRecord } from './save';

/**
 * Lantern Works in the account (docs/PROGRESS_ADAPTERS.md).
 *
 * Units, per delivered level (the level's own id, '1-1' … '4-5'):
 * - '1-1': cleared, `stars` = how many of its three stars are held, `best` = fewest beats (lower is better);
 * - '1-1:tidy', '1-1:swift': the Tidy and the Swift star. They are independent of each other (one build is
 *   small, another is fast), so each is a unit of its own (a flag: a `mode` record, not counted as a level): a
 *   count could not say which one a device holds;
 * - '1-1:parts' (a mode record, never "cleared"): fewest parts, the level's second best (lower is better).
 * The level being built (the continue target with parts on its floor) is reported as started.
 * Modes: 'night' (Night Shift: best score, shifts worked) and 'daily' (the Daily Order: longest streak, days).
 *
 * A level is open when the one before it is delivered and Night Shift opens with 1-5, both worked out from the
 * stars, so raising the stars is all an unlock needs. Night Shift and the Daily Order are raised only on a save
 * in which Night Shift is open. Builds, settings, language and speed ride in the `save` key as they are (newest
 * wins); the whole key stays far below the 64 KB a synced value may have (tests/progress-adapter-lantern-works).
 */
const TIDY = ':tidy', SWIFT = ':swift', PARTS = ':parts';
/** A stored best as a record may carry it: a positive whole number of sane size, else nothing. */
const sane = (value: number | null): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= 1e9 ? Math.floor(value) : undefined);
/** The most parts a level's tray holds: no build, so no best, has more. */
const trayTotal = (tray: Partial<Record<string, number>>) => Object.values(tray).reduce<number>((sum, n) => sum + (n ?? 0), 0);

const adapter: ProgressAdapter = {
  progressKeys: [SAVE_KEY, 'daily'],

  toRecords(storage) {
    const save = loadSave(storage), records: ProgressRecord[] = [], next = nextLevel(save);
    for (const level of LEVELS) {
      const rec = save.levels[level.id];
      if (rec?.stars[0]) {
        const beats = sane(rec.bestBeats), parts = sane(rec.bestParts);
        records.push(unitRecord(level.id, { stars: rec.stars.filter(Boolean).length, ...(beats === undefined ? {} : { best: beats, better: 'low' as const }) }));
        if (rec.stars[1]) records.push(flagRecord(level.id + TIDY));
        if (rec.stars[2]) records.push(flagRecord(level.id + SWIFT));
        if (parts !== undefined) records.push(unitRecord(level.id + PARTS, { kind: 'mode', status: 1, best: parts, better: 'low' }));
      } else if (next === level && rec?.build?.length) records.push(unitRecord(level.id, { status: 1 }));
    }
    const best = countOf(save.night.best, 1e9), shifts = countOf(save.night.shifts, 1e9);
    if (best > 0 || shifts > 0) records.push(unitRecord('night', { kind: 'mode', status: 1, best, better: 'high', plays: shifts }));
    const daily = dailyRecord(storage);
    if (daily) records.push(daily);
    return records;
  },

  absorb(storage, records) {
    try {
      if (!Array.isArray(records)) return;
      const save = loadSave(storage), cleared = clearedUnits(records), flags = clearedFlags(records);
      const find = (unit: string) => records.find((record) => record && typeof record === 'object' && record.unit === unit);
      let rose = false;
      for (const level of LEVELS) {
        const main = cleared.get(level.id), mine = save.levels[level.id];
        // The stars and bests of a level nobody delivered mean nothing: the game cannot hold them.
        if (!main && !mine?.stars[0]) continue;
        const rec: LevelRecord = mine ?? { stars: [false, false, false], bestParts: null, bestBeats: null };
        if (!rec.stars[0]) { rec.stars[0] = true; rose = true; }
        if (flags.has(level.id + TIDY) && !rec.stars[1]) { rec.stars[1] = true; rose = true; }
        if (flags.has(level.id + SWIFT) && !rec.stars[2]) { rec.stars[2] = true; rose = true; }
        // A delivery with no usable number stays a delivery without a best, which the game shows as it is.
        const beats = sane(bestOf(main, 'low') ?? null);
        if (beats !== undefined && (rec.bestBeats === null || beats < rec.bestBeats)) { rec.bestBeats = beats; rose = true; }
        const parts = sane(bestOf(find(level.id + PARTS), 'low') ?? null);
        if (parts !== undefined && parts <= trayTotal(level.tray) && (rec.bestParts === null || parts < rec.bestParts)) { rec.bestParts = parts; rose = true; }
        save.levels[level.id] = rec;
      }
      const open = nightUnlocked(save);
      if (open) {
        const night = find('night');
        if (night && night.kind === 'mode') {
          const best = countOf(bestOf(night, 'high'), 1e9), shifts = countOf(night.plays, 1e9);
          if (best > save.night.best) { save.night.best = best; rose = true; }
          if (shifts > save.night.shifts) { save.night.shifts = shifts; rose = true; }
        }
      }
      if (rose) writeSave(storage, save);
      if (open) absorbDaily(storage, records);
    } catch { /* a save or records this unreadable are left alone */ }
  },

  /**
   * A level as its win card names it ("1-2 · Fold"); its Tidy and Swift stars and its fewest parts add the word
   * the game has for them ("1-2 · Tidy"); Night Shift and the Daily Order by their titles.
   */
  label(unit, lang) {
    if (typeof unit !== 'string') return undefined;
    const zh = lang === 'zh', table = zh ? ZH : EN;
    if (unit === 'night') return table['night.title'];
    if (unit === 'daily') return table['daily.title'];
    const [id, flag, ...rest] = unit.split(':'), level = LEVELS.find((item) => item.id === id);
    if (!level || rest.length) return undefined;
    if (flag === undefined) return `${level.id} · ${level.name[zh ? 'zh' : 'en']}`;
    const word = `:${flag}` === TIDY ? (zh ? '省料' : 'Tidy') : `:${flag}` === SWIFT ? (zh ? '快手' : 'Swift') : `:${flag}` === PARTS ? (zh ? '零件' : 'Parts') : undefined;
    return word ? `${level.id} · ${word}` : undefined;
  },

  /** Where the title's big button goes: the first open level not delivered yet (none once the campaign is done). */
  resumeUnit(storage) { return nextLevel(loadSave(storage))?.id; }
};

export default adapter;
