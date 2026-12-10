import type { GameStorage, ProgressAdapter } from '../../core/game-types';
import type { ProgressRecord } from '../../core/progress';
import { absorbDaily, bestOf, clearedFlags, clearedUnits, countOf, dailyRecord, flagRecord, unitRecord } from '../_shared/progress-kit';
import { dailyStorageKey } from '../_shared/daily';
import { COUNTRIES, type Region } from './countries';
import { NAMES_ZH, REGION_ZH } from './names-zh';
import { ATLAS_KEY, BEST_IDS, EXAM_PASS, JOURNEY, JOURNEY_KEY, MODES, REVIEW_KEY, STOPS, bestKey, isCountryCode, journeyRegion, nextStop, readBest, readCodes, readJourney, type Mode } from './save';

/**
 * Geo Quiz in the account (docs/PROGRESS_ADAPTERS.md).
 *
 * Levels (18) and the atlas (at most 371 units):
 * - the Journey, one unit per stop: 'europe-1', 'europe-2', 'europe-3' … 'oceania-3' (the continent's name in
 *   lower case with dashes, then the stop). Stops 1 and 2 are cleared by finishing them; stop 3 is the exam: it
 *   carries the best exam score (right answers out of ten, higher is better), is "started" once it was tried and
 *   cleared, with one star (the passport stamp), once it was passed. The save keeps a counter per continent, so
 *   absorbing raises it to the furthest cleared stop; a continent opens when the one before is stamped.
 * - the atlas, one unit per country and kind once it was answered right: 'capital:FR', 'flag:FR', 'shape:FR'
 *   (155 + 155 + 61 at most; `mode` records: a collection, not levels). This is what makes two devices' atlases
 *   add up instead of one replacing the other.
 *
 * Modes: the best score of each classic play ('capital', 'flag', 'shape', 'mix') and scored challenge ('blitz',
 * 'survival', 'type', and 'daily-score' for the Daily Ten), and 'daily' for the Daily Ten's longest streak and
 * number of days played.
 *
 * Riding in their keys as they are (newest wins): `lang`, the classic round in progress (`save`), today's daily
 * result line (`daily-ten-last`), the running daily streak, and the review list (`review`: countries missed and
 * not yet put right; a country that arrives in the atlas here is taken off it, as a right answer does).
 */
const DAILY = 'ten';
const slug = (region: Region) => region.toLowerCase().replace(/ /g, '-');
const stopUnit = (region: Region, stop: number) => `${slug(region)}-${stop + 1}`;
const atlasUnit = (mode: Mode, iso: string) => `${mode}:${iso}`;
/** 'daily' is the streak record of the shared daily kit, so the Daily Ten's best score goes by another name. */
const bestUnit = (id: string) => (id === 'daily' ? 'daily-score' : id);
/**
 * The few words `label` needs, as i18n.ts has them (that file loads the outlines with data.ts, so they are
 * repeated here; tests/progress-labels.test.ts holds them to the game's own tables). The stops without their
 * subtitle ("Stop 1 · Arrive"), the plays by their names, the kinds by their short names.
 */
export const STOP_NAMES: readonly (readonly [string, string])[] = [['Stop 1', '第一站'], ['Stop 2', '第二站'], ['Exam', '考试']];
export const PLAY_NAMES: Record<string, readonly [string, string]> = {
  capital: ['Guess the capital', '猜首都'], flag: ['Guess the flag', '猜国旗'], shape: ['Guess the outline', '猜轮廓'], mix: ['World tour', '环球之旅'],
  blitz: ['Blitz 60', '六十秒快答'], survival: ['Survival', '三条命'], type: ['Type the capital', '拼写首都'],
  daily: ['Daily Ten', '每日十题'], 'daily-score': ['Daily Ten · best', '每日十题 · 最高分']
};
export const KIND_NAMES: Record<Mode, readonly [string, string]> = { capital: ['capital', '首都'], flag: ['flag', '国旗'], shape: ['outline', '轮廓'] };

const adapter: ProgressAdapter = {
  progressKeys: [JOURNEY_KEY, ATLAS_KEY, REVIEW_KEY, dailyStorageKey(DAILY), ...BEST_IDS.map(bestKey)],

  toRecords(storage) {
    const journey = readJourney(storage), atlas = readCodes(storage, ATLAS_KEY), records: ProgressRecord[] = [];
    for (const region of JOURNEY) {
      const cleared = journey.cleared[region] ?? 0, exam = journey.bestExam[region];
      for (let stop = 0; stop < STOPS - 1; stop++) if (stop < cleared) records.push(unitRecord(stopUnit(region, stop)));
      if (cleared >= STOPS) records.push(unitRecord(stopUnit(region, STOPS - 1), { stars: 1, best: exam ?? EXAM_PASS, better: 'high' }));
      else if (exam !== undefined) records.push(unitRecord(stopUnit(region, STOPS - 1), { status: 1, best: exam, better: 'high' }));
    }
    for (const mode of MODES) for (const iso of atlas[mode]) records.push(flagRecord(atlasUnit(mode, iso)));
    for (const id of BEST_IDS) { const best = readBest(storage, id); if (best > 0) records.push(unitRecord(bestUnit(id), { kind: 'mode', status: 1, best, better: 'high' })); }
    const daily = dailyRecord(storage, DAILY);
    if (daily) records.push(daily);
    return records;
  },

  absorb(storage, records) {
    const cleared = clearedUnits(records), all = new Map<string, ProgressRecord>();
    if (Array.isArray(records)) for (const record of records) if (record && typeof record === 'object' && typeof record.unit === 'string') all.set(record.unit, record);

    // The Journey: the stop counter and the best exam of each continent.
    const journey = readJourney(storage);
    let rose = false;
    for (const region of JOURNEY) {
      const before = journey.cleared[region] ?? 0;
      let stops = before;
      for (let stop = 0; stop < STOPS; stop++) if (cleared.has(stopUnit(region, stop))) stops = Math.max(stops, stop + 1);
      const record = all.get(stopUnit(region, STOPS - 1));
      // An exam that gets passed by this was passed with EXAM_PASS or more, whatever the record says.
      const told = record?.kind === 'level' ? Math.min(10, countOf(bestOf(record, 'high'))) : 0, exam = stops >= STOPS && before < STOPS ? Math.max(EXAM_PASS, told) : told;
      if (stops > before) { journey.cleared[region] = stops; rose = true; }
      if (exam > (journey.bestExam[region] ?? 0)) { journey.bestExam[region] = exam; rose = true; }
    }
    if (rose) storage.set(JOURNEY_KEY, journey);

    // The atlas: every country the account has, added to this device's; it leaves the review list as on a right answer.
    const atlas = readCodes(storage, ATLAS_KEY), review = readCodes(storage, REVIEW_KEY);
    let grew = false, reviewed = false;
    for (const mode of MODES) for (const unit of clearedFlags(records)) {
      if (!unit.startsWith(`${mode}:`)) continue;
      const iso = unit.slice(mode.length + 1);
      if (!isCountryCode(iso) || atlas[mode].includes(iso)) continue;
      atlas[mode].push(iso); grew = true;
      if (review[mode].includes(iso)) { review[mode] = review[mode].filter((code) => code !== iso); reviewed = true; }
    }
    if (grew) storage.set(ATLAS_KEY, atlas);
    if (reviewed) storage.set(REVIEW_KEY, review);

    // Bests.
    for (const id of BEST_IDS) {
      const record = all.get(bestUnit(id)), best = record?.kind === 'mode' ? Math.min(1e12, bestOf(record, 'high') ?? 0) : 0;
      if (best > readBest(storage, id)) storage.set(bestKey(id), best);
    }
    absorbDaily(storage, records, DAILY);
  },

  /**
   * A Journey stop by its continent and the passport's own word for the stop ("Europe · Stop 2", "Asia · Exam");
   * a best score by the name of its play; an atlas entry by its country and kind ("France · flag").
   */
  label(unit, lang) {
    if (typeof unit !== 'string') return undefined;
    const i = lang === 'zh' ? 1 : 0;
    for (const region of JOURNEY) for (let stop = 0; stop < STOPS; stop++) {
      if (stopUnit(region, stop) === unit) return `${i ? REGION_ZH[region] : region} · ${STOP_NAMES[stop][i]}`;
    }
    if (Object.prototype.hasOwnProperty.call(PLAY_NAMES, unit)) return PLAY_NAMES[unit][i];
    const [mode, iso, ...rest] = unit.split(':');
    if (rest.length || !(MODES as readonly string[]).includes(mode) || !isCountryCode(iso)) return undefined;
    const country = i ? NAMES_ZH[iso]?.[0] : undefined;
    return `${country ?? COUNTRIES.find((entry) => entry.iso === iso)?.country ?? iso} · ${KIND_NAMES[mode as Mode][i]}`;
  },

  /** Where the Journey goes on: the next stop of the first open continent that is not stamped. */
  resumeUnit(storage: GameStorage) {
    const journey = readJourney(storage), region = journeyRegion(journey);
    return region ? stopUnit(region, nextStop(journey, region)) : undefined;
  }
};

export default adapter;
