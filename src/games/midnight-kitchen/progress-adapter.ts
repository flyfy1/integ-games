import type { ProgressAdapter } from '../../core/game-types';
import type { ProgressRecord } from '../../core/progress';
import { absorbDaily, bestOf, clearedFlags, clearedUnits, countOf, dailyRecord, flagRecord, unitRecord } from '../_shared/progress-kit';
import { AFTER_HOURS, challengeOf, DEFENDERS, ENDLESS_LEVEL, ENDLESS_UNLOCK, LEVEL_LIST, PUZZLES } from './data';
import { createI18n } from './i18n';
import { campaignComplete, continueLevelId, isUnlocked, loadSave, SAVE_KEY, starsOf, writeSave, type Save } from './save';
import type { LevelDef } from './types';

/**
 * Midnight Kitchen in the account (docs/PROGRESS_ADAPTERS.md).
 *
 * Units, all under the game's own ids:
 * - every won night, campaign (`c1-1` … `c5-5`) and After Hours (`ah-1` … `ah-10`): its stars (1–3) and its best
 *   time in seconds (lower is better);
 * - the flags of a night, which do not imply each other, one unit each (`mode` records, not counted as levels): `<id>:flawless`, `<id>:bonus` (the second
 *   and third star), `<id>:challenge` (Chef's Challenge, the fourth star, campaign nights only) and `<id>:chef`
 *   (won on Chef difficulty);
 * - every solved Chef's Table puzzle (`p1` … `p12`);
 * - modes: `endless` (best score, runs as plays), `endless:wave` (best wave), `daily` (longest streak).
 *
 * `absorb` only ever takes a step the game itself could have taken: a night is won only when it is open (the
 * night before it is won; an After Hours night has its stars; a puzzle follows the solved one before it), a won
 * night brings the defenders it unlocks (the game stores them), and nothing is paid: crumbs, upgrades, the
 * Cookbook, story scenes and settings stay exactly as the `save` key has them (newest wins).
 */
const FLAGS = ['flawless', 'bonus', 'challenge', 'chef'] as const;
const NIGHTS: readonly LevelDef[] = [...LEVEL_LIST, ...AFTER_HOURS];
const ENDLESS = ENDLESS_LEVEL.id, ENDLESS_WAVE = `${ENDLESS}:wave`;
const won = (save: Save, id: string): boolean => !!save.levels[id]?.win;
const modeRecord = (records: readonly ProgressRecord[], unit: string): ProgressRecord | undefined =>
  (Array.isArray(records) ? records.find(record => record && typeof record === 'object' && record.unit === unit && record.kind === 'mode') : undefined);

const adapter: ProgressAdapter = {
  progressKeys: [SAVE_KEY, 'daily'],

  toRecords(storage) {
    const save = loadSave(storage), records: ProgressRecord[] = [];
    for (const { id } of NIGHTS) {
      const level = save.levels[id];
      if (!level?.win) continue;
      records.push(unitRecord(id, { stars: starsOf(level), ...(level.bestTime ? { best: level.bestTime, better: 'low' as const } : {}) }));
      if (level.flawless) records.push(flagRecord(`${id}:flawless`));
      if (level.bonus) records.push(flagRecord(`${id}:bonus`));
      if (challengeOf(id) && save.challenges.includes(id)) records.push(flagRecord(`${id}:challenge`));
      if (save.chefWins.includes(id)) records.push(flagRecord(`${id}:chef`));
    }
    for (const { level } of PUZZLES) if (save.puzzles.includes(level.id)) records.push(unitRecord(level.id));
    const endless = save.endless;
    if (endless.runs > 0 || endless.bestScore > 0) records.push(unitRecord(ENDLESS, { kind: 'mode', status: 1, best: endless.bestScore, better: 'high', plays: endless.runs }));
    if (endless.bestWave > 0) records.push(unitRecord(ENDLESS_WAVE, { kind: 'mode', status: 1, best: endless.bestWave, better: 'high' }));
    const daily = dailyRecord(storage);
    if (daily) records.push(daily);
    return records;
  },

  absorb(storage, records) {
    const save = loadSave(storage), cleared = clearedUnits(records), flags = clearedFlags(records);
    let rose = 0;
    /** What a first win writes, minus the pay: the night, and the defenders it hands over. */
    const win = (level: LevelDef) => {
      save.levels[level.id] = { win: true, flawless: false, bonus: false, bestTime: null };
      for (const id of level.unlocks ?? []) if (DEFENDERS[id] && !save.owned.includes(id)) {
        save.owned.push(id);
        if (!save.cookbook.defenders.includes(id)) save.cookbook.defenders.push(id);
      }
      rose++;
    };
    /** The flags and the best time of a night that is won (here or just now). */
    const raise = (level: LevelDef) => {
      const mine = save.levels[level.id], record = cleared.get(level.id);
      if (!mine?.win) return;
      for (const flag of FLAGS) {
        if (!flags.has(`${level.id}:${flag}`)) continue;
        if (flag === 'flawless' || flag === 'bonus') { if (!mine[flag]) { mine[flag] = true; rose++; } }
        else if (flag === 'challenge') { if (challengeOf(level.id) && !save.challenges.includes(level.id)) { save.challenges.push(level.id); rose++; } }
        else if (!save.chefWins.includes(level.id)) { save.chefWins.push(level.id); rose++; }
      }
      const told = bestOf(record, 'low');
      // The save takes any positive time (its own loader does); nothing in the game depends on a floor.
      if (told !== undefined && told > 0 && (mine.bestTime === null || told < mine.bestTime)) { mine.bestTime = told; rose++; }
    };

    // The campaign is a chain: a night is open once the one before it is won.
    for (const level of LEVEL_LIST) {
      if (cleared.has(level.id) && !won(save, level.id) && isUnlocked(save, level.id)) win(level);
      raise(level);
    }
    // After Hours nights open by the count of all stars, their own included: go round until nothing more opens.
    for (let before = -1; before !== rose;) {
      before = rose;
      for (const level of AFTER_HOURS) {
        if (cleared.has(level.id) && !won(save, level.id) && isUnlocked(save, level.id)) win(level);
        raise(level);
      }
    }
    // Chef's Table: the first puzzle opens with the second night, each next one with the puzzle before it.
    for (const { level } of PUZZLES) if (cleared.has(level.id) && !save.puzzles.includes(level.id) && isUnlocked(save, level.id)) { save.puzzles.push(level.id); rose++; }

    // Endless Night and the Daily Night open with the third night.
    const open = won(save, ENDLESS_UNLOCK);
    if (open) {
      const run = modeRecord(records, ENDLESS), wave = modeRecord(records, ENDLESS_WAVE);
      const score = countOf(bestOf(run, 'high'), 1e9), runs = countOf(run?.plays, 1e6), best = countOf(bestOf(wave, 'high'), 9999);
      if (score > save.endless.bestScore) { save.endless.bestScore = score; rose++; }
      if (runs > save.endless.runs) { save.endless.runs = runs; rose++; }
      if (best > save.endless.bestWave) { save.endless.bestWave = best; rose++; }
    }
    if (rose) writeSave(storage, save);
    if (open) absorbDaily(storage, records);
  },

  /**
   * A campaign night by its place and name ("2-3 · Fruit Flies", as the title's Continue button reads it), an After
   * Hours night and a Chef's Table puzzle by their door and name ("After Hours · Spoils"), a flag of a night by the
   * night's number and the game's word for the flag ("2-3 · Bonus star"); the modes by their own names.
   */
  label(unit, lang) {
    if (typeof unit !== 'string') return undefined;
    const i18n = createI18n(lang === 'zh' ? 'zh' : 'en'), { t, tr } = i18n;
    if (unit === ENDLESS) return tr(ENDLESS_LEVEL.name);
    if (unit === ENDLESS_WAVE) return `${tr(ENDLESS_LEVEL.name)} · ${t('hud.waves')}`;
    if (unit === 'daily') return t('daily.door');
    const [id, flag, ...rest] = unit.split(':');
    if (rest.length) return undefined;
    const puzzle = PUZZLES.find((item) => item.level.id === id)?.level;
    if (puzzle) return flag === undefined ? `${t('pz.title')} · ${tr(puzzle.name)}` : undefined;
    const campaign = LEVEL_LIST.find((level) => level.id === id), late = campaign ? undefined : AFTER_HOURS.find((level) => level.id === id);
    const night = campaign ?? late;
    if (!night) return undefined;
    if (flag === undefined) return `${campaign ? `${night.chapter}-${night.index}` : t('ah.title')} · ${tr(night.name)}`;
    if (!(FLAGS as readonly string[]).includes(flag) || (flag === 'challenge' && !challengeOf(id))) return undefined;
    const word = flag === 'flawless' ? t('results.star.flawless') : flag === 'bonus' ? t('loadout.bonus') : flag === 'challenge' ? t('ch.title') : t('diff.chef');
    return `${campaign ? `${night.chapter}-${night.index}` : `${t('ah.title')} ${night.index}`} · ${word}`;
  },

  /** What the title's big button opens: the first open night not yet won; Endless Night once every kitchen is safe. */
  resumeUnit(storage) {
    const save = loadSave(storage);
    return campaignComplete(save) ? ENDLESS : continueLevelId(save);
  }
};

export default adapter;
