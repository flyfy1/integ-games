import type { GameStorage, ProgressAdapter } from '../../core/game-types';
import type { ProgressRecord } from '../../core/progress';
import { absorbDaily, countOf, dailyRecord, unitRecord } from '../_shared/progress-kit';
import { dailyStorageKey } from '../_shared/daily';
import { t, type Key } from './i18n';
import { ALL_LEVELS, COMBO_LEVELS, DIFFICULTIES, LEVELS, bestStars, comboFrontier, combosOpen, journeyFrontier, levelStars, parseProgress, starKey, type Difficulty, type Level, type Progress } from './levels';

/**
 * Pad Pals in the account (docs/PROGRESS_ADAPTERS.md).
 *
 * Levels: every level on every difficulty under the name the save itself uses, 'hello:0' … 'race:2' (20 levels
 * × Chick 0, Bunny 1, Tiger 2 = at most 60 units), cleared with its stars (1–3). Stickers, trophies and the
 * score are all worked out from the stars.
 *
 * What is open is kept apart from the stars in this game (`open` for the journey, `combo` for World 5), because
 * a level can be skipped: the skip opens the next level and leaves no star. So two more things are said with the
 * Chick unit of a level that has no Chick star:
 *   status 1: the player is past it (skipped, or cleared on a harder difficulty only): the level after it is open;
 *   status 0: it is the newest open level (the one the map's cursor waits on).
 * `absorb` raises `open` and `combo` to what the records prove, exactly as a clear or a skip here would have.
 *
 * Mode 'remix': the daily Surprise Remix (longest streak, remixes finished: one gift sticker each).
 *
 * Riding in their keys as they are (newest wins): `difficulty`, `lang`, the running remix streak, and the
 * sticker scenes `scenes` / `scene-bg` (a picture made on one device replaces the other device's; they do not
 * blend). `button-maps` is controller calibration and stays on the device.
 */
const PROGRESS_KEY = 'progress', DIFFICULTY_KEY = 'difficulty', REMIX = 'remix';
const read = (storage: GameStorage): Progress => { try { return parseProgress(storage.get<unknown>(PROGRESS_KEY, null)); } catch { return parseProgress(null); } };
const difficultyOf = (storage: GameStorage): Difficulty => { try { const d = storage.get<unknown>(DIFFICULTY_KEY, 0); return (DIFFICULTIES as readonly unknown[]).includes(d) ? d as Difficulty : 0; } catch { return 0; } };

/** What the records say about one level: its stars per difficulty, and whether it was cleared, skipped or seen. */
function told(byUnit: Map<string, ProgressRecord>, level: Level) {
  let passed = false, seen = false;
  const stars = DIFFICULTIES.map((d) => {
    const record = byUnit.get(starKey(level.id, d));
    if (!record) return 0;
    seen = true;
    if (record.status === 1 || record.status === 2) passed = true;
    return record.status === 2 ? Math.max(1, countOf(record.stars, 3)) : 0;
  });
  return { stars, passed, seen };
}

const adapter: ProgressAdapter = {
  progressKeys: [PROGRESS_KEY, dailyStorageKey(REMIX)],
  deviceKeys: ['button-maps'],

  toRecords(storage) {
    const progress = read(storage), records: ProgressRecord[] = [];
    const journey = journeyFrontier(progress), combo = comboFrontier(progress), comboOpen = combosOpen(progress) ? progress.combo ?? 0 : -1;
    for (const level of ALL_LEVELS) {
      for (const d of DIFFICULTIES) { const stars = bestStars(progress, level.id, d); if (stars > 0) records.push(unitRecord(starKey(level.id, d), { stars })); }
      if (bestStars(progress, level.id, 0) > 0) continue;
      const index = LEVELS.indexOf(level), bonus = COMBO_LEVELS.indexOf(level);
      // Passed with no Chick star: skipped, or cleared on a harder difficulty only.
      if (index < 0 && bonus < 0) continue; // party games are always open
      const passed = levelStars(progress, level.id) > 0 || (index >= 0 ? index < progress.open : bonus < comboOpen);
      // (a brand-new save says nothing: its first level is open on every device anyway)
      const newest = (level === journey && progress.open > 0) || (level === combo && comboOpen > 0);
      if (passed) records.push(unitRecord(starKey(level.id, 0), { status: 1 }));
      else if (newest) records.push(unitRecord(starKey(level.id, 0), { status: 0 }));
    }
    const daily = dailyRecord(storage, REMIX, REMIX);
    if (daily) records.push(daily);
    return records;
  },

  absorb(storage, records) {
    const progress = read(storage), byUnit = new Map<string, ProgressRecord>();
    if (Array.isArray(records)) for (const record of records) if (record && typeof record === 'object' && record.kind === 'level' && typeof record.unit === 'string') byUnit.set(record.unit, record);
    let rose = false, open = progress.open, combo = progress.combo ?? 0;
    for (const level of ALL_LEVELS) {
      const { stars, passed, seen } = told(byUnit, level);
      DIFFICULTIES.forEach((d) => { if (bestStars(progress, level.id, d) < stars[d]) { progress.stars[starKey(level.id, d)] = stars[d]; rose = true; } });
      const index = LEVELS.indexOf(level), bonus = COMBO_LEVELS.indexOf(level);
      if (index >= 0 && seen) open = Math.max(open, Math.min(LEVELS.length - 1, passed ? index + 1 : index));
      if (bonus >= 0 && seen) combo = Math.max(combo, Math.min(COMBO_LEVELS.length - 1, passed ? bonus + 1 : bonus));
    }
    if (open > progress.open) { progress.open = open; rose = true; }
    if (combo > (progress.combo ?? 0)) { progress.combo = combo; rose = true; }
    if (rose) storage.set(PROGRESS_KEY, progress);
    absorbDaily(storage, records, REMIX, REMIX);
  },

  /** A level by its own name, with the difficulty's name when it is not Chick ("Frog Pond", "Frog Pond · Tiger"). */
  label(unit, lang) {
    if (typeof unit !== 'string') return undefined;
    const l = lang === 'zh' ? 'zh' : 'en';
    if (unit === REMIX) return t(l, 'remix.title');
    const level = ALL_LEVELS.find((item) => unit.startsWith(`${item.id}:`)), d = level ? DIFFICULTIES.find((item) => starKey(level.id, item) === unit) : undefined;
    if (!level || d === undefined) return undefined;
    const name = t(l, `level.${level.id}` as Key);
    return d === 0 ? name : `${name} · ${t(l, `diff.${d}`)}`;
  },

  /** The level the map's cursor waits on, on the difficulty that is chosen: the journey's newest, then World 5's. */
  resumeUnit(storage) {
    const progress = read(storage), next = journeyFrontier(progress) ?? comboFrontier(progress);
    return next ? starKey(next.id, difficultyOf(storage)) : undefined;
  }
};

export default adapter;
