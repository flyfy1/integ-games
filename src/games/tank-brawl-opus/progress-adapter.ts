import type { ProgressAdapter } from '../../core/game-types';
import type { ProgressRecord } from '../../core/progress';
import { bestOf, clearedUnits, countOf, unitRecord } from '../_shared/progress-kit';
import { BOT_IDS, BOT_LEVELS, TOUR_STOPS, type Career } from './career';
import { CAREER_KEY, SETTINGS_KEY, rawSettings, readCareer, tourCursor, tourFrontier } from './save';

/**
 * Tank Brawl in the account (docs/PROGRESS_ADAPTERS.md).
 *
 * Levels: the twelve Solo Tour stops, 'tour-1' … 'tour-12' (the save knows them by position only), with their
 * stars (1–3); and the four rungs of the bot ladder, 'bot-easy', 'bot-normal', 'bot-hard', 'bot-boss', cleared
 * once that bot was beaten, `plays` = matches won against it. A stop opens when the one before it has a star,
 * the Boss when Hard was beaten, and every hat is worked out from stars and wins: raising those is the whole job.
 *
 * Modes: 'solo' (best solo-versus match score), 'streak' (longest win streak), 'coop' (most waves cleared) and
 * 'coop-score' (best co-op score).
 *
 * Riding in the `career` key as they are (newest wins): the running streak, the count of matches and the
 * five-line co-op board. `settings` (mode, players, bot, arena, hat, the tour map's cursor) syncs as a key too;
 * the one thing done to it here is moving the cursor on when it stood on a stop that another device has won,
 * exactly as winning that stop here would have moved it.
 */
const MODES: readonly { unit: string; field: 'soloBest' | 'bestStreak' | 'bestWave' | 'bestScore' }[] = [
  { unit: 'solo', field: 'soloBest' }, { unit: 'streak', field: 'bestStreak' }, { unit: 'coop', field: 'bestWave' }, { unit: 'coop-score', field: 'bestScore' }
];
const MOST = 1e9;
/** The bots and the modes as the game's menu names them (`skillName` and `modeName` in index.ts, which draws the
 *  game and cannot be loaded here; tests/progress-labels.test.ts holds these to it). */
export const BOT_NAMES: readonly (readonly [string, string])[] = [['Easy', '简单'], ['Normal', '普通'], ['Hard', '困难'], ['Boss', '魔王']];
export const MODE_LABELS: Record<string, readonly [string, string]> = {
  solo: ['Versus · best score', '对战 · 最高分'], streak: ['Versus · win streak', '对战 · 连胜'],
  coop: ['Co-op Waves', '合作闯关'], 'coop-score': ['Co-op Waves · score', '合作闯关 · 得分']
};
const tourUnit = (stop: number) => `tour-${stop + 1}`;
const touring = (career: Career, settings: Record<string, unknown>) => settings.mode === 'tour' || career.tour.some((stars) => stars > 0);

const adapter: ProgressAdapter = {
  progressKeys: [CAREER_KEY, SETTINGS_KEY],

  toRecords(storage) {
    const career = readCareer(storage), settings = rawSettings(storage), records: ProgressRecord[] = [];
    const cursor = touring(career, settings) ? tourCursor(career.tour, settings.stop) : -1;
    for (let stop = 0; stop < TOUR_STOPS; stop++) {
      if (career.tour[stop] > 0) records.push(unitRecord(tourUnit(stop), { stars: career.tour[stop] }));
      else if (stop === cursor) records.push(unitRecord(tourUnit(stop), { status: 0 }));
    }
    for (let level = 0; level < BOT_LEVELS; level++) if (career.botWins[level] > 0) records.push(unitRecord(`bot-${BOT_IDS[level]}`, { plays: Math.min(MOST, career.botWins[level]) }));
    for (const mode of MODES) if (career[mode.field] > 0) records.push(unitRecord(mode.unit, { kind: 'mode', status: 1, best: Math.min(MOST, career[mode.field]), better: 'high' }));
    return records;
  },

  absorb(storage, records) {
    const career = readCareer(storage), cleared = clearedUnits(records);
    const frontier = tourFrontier(career.tour);
    let rose = false;
    for (let stop = 0; stop < TOUR_STOPS; stop++) {
      const record = cleared.get(tourUnit(stop));
      if (!record) continue;
      const stars = Math.max(1, countOf(record.stars, 3));
      if (career.tour[stop] < stars) { career.tour[stop] = stars; rose = true; }
    }
    for (let level = 0; level < BOT_LEVELS; level++) {
      const record = cleared.get(`bot-${BOT_IDS[level]}`);
      if (!record) continue;
      const wins = Math.max(1, countOf(record.plays, MOST));
      if (career.botWins[level] < wins) { career.botWins[level] = wins; rose = true; }
    }
    for (const mode of MODES) {
      const record = Array.isArray(records) ? records.find((item) => item && item.unit === mode.unit && item.kind === 'mode') : undefined;
      const best = countOf(bestOf(record, 'high'), MOST);
      if (best > career[mode.field]) { career[mode.field] = best; rose = true; }
    }
    if (!rose) return;
    // Anything above took at least one finished match (the Cap hat asks for one).
    if (career.matches < 1) career.matches = 1;
    storage.set(CAREER_KEY, career);
    // The tour map's cursor follows a win: if it stood on the first stop not won and that stop is won now, it
    // moves to the stop that is next today.
    const settings = rawSettings(storage), next = tourFrontier(career.tour);
    if (frontier >= 0 && next >= 0 && career.tour[frontier] > 0 && tourCursor(career.tour, settings.stop) === frontier) storage.set(SETTINGS_KEY, { ...settings, stop: next });
  },

  /** A Solo Tour stop by its number, as the tour map counts them ("Tour · Stop 4"); a bot by its name; a best by its mode. */
  label(unit, lang) {
    if (typeof unit !== 'string') return undefined;
    const i = lang === 'zh' ? 1 : 0;
    for (let stop = 0; stop < TOUR_STOPS; stop++) if (tourUnit(stop) === unit) return i ? `巡回赛 · 第 ${stop + 1} 站` : `Tour · Stop ${stop + 1}`;
    const bot = BOT_IDS.findIndex((id) => `bot-${id}` === unit);
    if (bot >= 0) return i ? `${BOT_NAMES[bot][1]}电脑` : `${BOT_NAMES[bot][0]} bot`;
    return Object.prototype.hasOwnProperty.call(MODE_LABELS, unit) ? MODE_LABELS[unit][i] : undefined;
  },

  /** The stop the tour map opens on. Nothing for someone who has only ever played versus or co-op. */
  resumeUnit(storage) {
    const career = readCareer(storage), settings = rawSettings(storage);
    return touring(career, settings) ? tourUnit(tourCursor(career.tour, settings.stop)) : undefined;
  }
};

export default adapter;
