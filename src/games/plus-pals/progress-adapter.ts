import type { GameStorage, ProgressAdapter } from '../../core/game-types';
import type { ProgressRecord } from '../../core/progress';
import { absorbDaily, bestOf, clearedUnits, countOf, dailyRecord, unitRecord } from '../_shared/progress-kit';
import { createI18n } from './i18n';
import { LEVELS } from './levels';
import { FINDS_KEY, SAVE_KEY, nextUnplayed, parseSave, type Save } from './progress';

/**
 * Plus Pals in the account (docs/PROGRESS_ADAPTERS.md). Units: every cleared level under its own id ('1-1' …
 * '5-8') with its stars (1–3), 'endless' with the longest run, 'daily' with the longest streak. Unlocks, stickers
 * and the play button are all worked out from the stars, so raising the stars is the whole job. Tier, language
 * and the helper switches ride in the `save` key as they are (newest wins).
 */
const read = (storage: GameStorage): Save => { try { return parseSave(storage.get<unknown>(SAVE_KEY, null)); } catch { return parseSave(null); } };

const adapter: ProgressAdapter = {
  progressKeys: [SAVE_KEY, 'daily'],
  deviceKeys: [FINDS_KEY],

  toRecords(storage) {
    const save = read(storage), records: ProgressRecord[] = [];
    for (const level of LEVELS) {
      const stars = save.stars[level.id];
      if (stars !== undefined) records.push(unitRecord(level.id, { stars }));
      else if (save.last === level.id) records.push(unitRecord(level.id, { status: 0 }));
    }
    if (save.endlessBest > 0) records.push(unitRecord('endless', { kind: 'mode', status: 1, best: save.endlessBest, better: 'high' }));
    const daily = dailyRecord(storage);
    if (daily) records.push(daily);
    return records;
  },

  absorb(storage, records) {
    const save = read(storage), cleared = clearedUnits(records);
    let rose = false;
    for (const level of LEVELS) {
      const record = cleared.get(level.id);
      if (!record) continue;
      const stars = Math.max(1, countOf(record.stars, 3));
      if ((save.stars[level.id] ?? 0) < stars) { save.stars[level.id] = stars; rose = true; }
    }
    const endless = Array.isArray(records) ? records.find((record) => record && record.unit === 'endless' && record.kind === 'mode') : undefined;
    const run = countOf(bestOf(endless, 'high'));
    if (run > save.endlessBest) { save.endlessBest = run; rose = true; }
    if (rose) storage.set(SAVE_KEY, save);
    absorbDaily(storage, records);
  },

  /** A level as the map reads it out ("Level 2-3" / "第 2-3 关"); Endless and the Daily by their own names. */
  label(unit, lang) {
    const { t } = createI18n(lang === 'zh' ? 'zh' : 'en');
    if (unit === 'endless') return t('endlessLabel');
    if (unit === 'daily') return t('daily');
    return LEVELS.some((level) => level.id === unit) ? t('levelLabel', { id: unit }) : undefined;
  },

  /** Where the big play button goes: the first level not cleared yet. */
  resumeUnit(storage) { return nextUnplayed(read(storage))?.id; }
};

export default adapter;
