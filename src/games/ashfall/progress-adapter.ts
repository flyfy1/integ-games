import type { GameStorage, ProgressAdapter } from '../../core/game-types';
import type { ProgressRecord } from '../../core/progress';
import { bestOf, unitRecord } from '../_shared/progress-kit';
import { MARKS, MODES, MUTATORS, loadRecords, medalFor, recordMark, recordTime, rushTargets, stageTargets, type Records } from './challenge.js';
import { loadBest, loadProgress, loadResume, readStorage, saveBest, saveProgress } from './progress.js';

/**
 * Ashfall in the account (docs/PROGRESS_ADAPTERS.md). The save format is the game's and is not touched: every
 * read goes through the game's own loaders (`progress.js`, `challenge.js`; Normal also folds in the two legacy
 * keys) and every write through its own writers, which only ever add a stage, keep the faster time or keep the
 * higher score. Each difficulty is a campaign of its own, so every unit starts with the difficulty.
 *
 *   'normal:7'        level  cleared in the campaign (status 2) or only timed (status 1); `best` = time-attack
 *                            seconds (lower is better), `stars` = its medal 0..3
 *   'normal:7:glass'  mode   stage 7 cleared with a modifier (the mark on the stage card): glass, double, noshot
 *   'normal:rush-0'   mode   boss rush of an act (0..4, the game's own slot): `best` = seconds, `stars` = medal
 *   'normal:run-3'    mode   best score of a campaign run started from stage 3 and finished at XX
 *
 * A run in progress (`ashfall-resume-v3-<d>`: next stage, score, forge ranks) is not level progress: it rides
 * on its key, newest wins, and is what the title's "Continue run" reads. Difficulty and language ride too.
 *
 * This file must stay light (the shell loads it without the game): no `levels.js`, no `game.js`.
 */
export const DIFFICULTY_IDS = ['easy', 'normal', 'hard'] as const;
export const STAGE_IDS = Array.from({ length: 20 }, (_, i) => i + 1);
export const ACT_IDS = [0, 1, 2, 3, 4];
/** The four stages of an act, as `levels.js` groups them (checked against LEVELS in the adapter's test). */
export const actStages = (act: number): number[] => STAGE_IDS.filter((id) => Math.floor((id - 1) / 4) === act);
const MARK_IDS = Object.keys(MARKS) as (keyof typeof MARKS)[];
const NO_RECORDS: Records = { times: {}, rush: {}, marks: {} };
/** The stage numerals and the difficulty names as `campaign.js` has them (it loads the art, so they are repeated
 *  here; tests/progress-labels.test.ts holds them to the game's own). */
export const NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX'];
export const DIFFICULTY_NAMES: Record<string, readonly [string, string]> = { easy: ['Easy', '简单'], normal: ['Normal', '普通'], hard: ['Hard', '困难'] };

const cleared = (storage: GameStorage, difficulty: string): Set<number> => { try { return loadProgress(storage, difficulty); } catch { return new Set(); } };
const challenge = (storage: GameStorage, difficulty: string): Records => { try { return loadRecords(storage, difficulty); } catch { return NO_RECORDS; } };
const runBest = (storage: GameStorage, id: number, difficulty: string): number => { try { return loadBest(storage, id, difficulty); } catch { return 0; } };
const savedRun = (storage: GameStorage, difficulty: string) => { try { return loadResume(storage, difficulty); } catch { return null; } };
/** A time as the game stores one: tenths of a second, above zero and under ten hours. Anything else is no time. */
function seconds(record: ProgressRecord | undefined): number | undefined {
  const told = bestOf(record, 'low');
  if (told === undefined) return undefined;
  const time = Math.round(told * 10) / 10;
  return time > 0 && time < 36000 ? time : undefined;
}

const adapter: ProgressAdapter = {
  progressKeys: [
    ...DIFFICULTY_IDS.flatMap((d) => [`ashfall-campaign-v3-${d}`, `ashfall-bests-v3-${d}`, `ashfall-times-v1-${d}`, `ashfall-rush-v1-${d}`, `ashfall-marks-v1-${d}`]),
    // Read only: what a player of the three-stage game had cleared (folded into Normal by `loadProgress`).
    'ashfall-progress-v2', 'ashfall-level2'
  ],
  // Written on every mount to find out whether this browser can save at all.
  deviceKeys: ['ashfall-save-probe'],

  toRecords(storage) {
    const records: ProgressRecord[] = [];
    for (const d of DIFFICULTY_IDS) {
      const done = cleared(storage, d), book = challenge(storage, d), next = savedRun(storage, d)?.level;
      for (const id of STAGE_IDS) {
        const time = book.times[id];
        if (done.has(id) || time) records.push(unitRecord(`${d}:${id}`, { status: done.has(id) ? 2 : 1, ...(time ? { stars: medalFor(time, stageTargets(id)), best: time, better: 'low' as const } : {}) }));
        else if (next === id) records.push(unitRecord(`${d}:${id}`, { status: 0 })); // where the saved run goes on
        // A modifier can only be chosen on a cleared stage, so a mark without the clear is not a state of the game.
        if (done.has(id)) for (const mark of book.marks[id] ?? []) records.push(unitRecord(`${d}:${id}:${mark}`, { kind: 'mode' }));
      }
      for (const act of ACT_IDS) {
        const time = book.rush[act];
        if (time) records.push(unitRecord(`${d}:rush-${act}`, { kind: 'mode', stars: medalFor(time, rushTargets(actStages(act))), best: time, better: 'low' }));
      }
      for (const id of STAGE_IDS) {
        const score = runBest(storage, id, d);
        if (score > 0) records.push(unitRecord(`${d}:run-${id}`, { kind: 'mode', best: score, better: 'high' }));
      }
    }
    return records;
  },

  absorb(storage, records) {
    if (!Array.isArray(records)) return;
    const byUnit = new Map<string, ProgressRecord>();
    for (const record of records) if (record && typeof record === 'object' && typeof record.unit === 'string') byUnit.set(record.unit, record);
    const level = (unit: string) => { const record = byUnit.get(unit); return record?.kind === 'level' ? record : undefined; };
    const mode = (unit: string) => { const record = byUnit.get(unit); return record?.kind === 'mode' ? record : undefined; };
    try {
      for (const d of DIFFICULTY_IDS) {
        // Campaign clears: add the stages the account has, as a boss kill does (`saveProgress`).
        const done = cleared(storage, d), before = done.size;
        for (const id of STAGE_IDS) if (level(`${d}:${id}`)?.status === 2) done.add(id);
        if (done.size > before) saveProgress(storage, d, done);
        // Time attack and boss rush: `recordTime` keeps the faster time and writes only when it is faster.
        const book = challenge(storage, d);
        for (const id of STAGE_IDS) {
          const time = seconds(level(`${d}:${id}`)), mine = book.times[id];
          if (time !== undefined && (!mine || time < mine)) recordTime(storage, d, 'time', id, time);
        }
        for (const act of ACT_IDS) {
          const time = seconds(mode(`${d}:rush-${act}`)), mine = book.rush[act];
          if (time !== undefined && (!mine || time < mine)) recordTime(storage, d, 'rush', act, time);
        }
        // Marks, only on stages that are cleared (the game offers modifiers nowhere else).
        for (const id of STAGE_IDS) if (done.has(id)) for (const mark of MARK_IDS) {
          if (mode(`${d}:${id}:${mark}`)?.status === 2 && !(book.marks[id] ?? []).includes(mark)) recordMark(storage, d, id, mark);
        }
        // Run scores: `saveBest` keeps the higher one but always writes, so ask first. A score the game could not
        // hold (over 1e9) is not taken.
        for (const id of STAGE_IDS) {
          const score = bestOf(mode(`${d}:run-${id}`), 'high');
          if (score !== undefined && score > 0 && score <= 1e9 && score > runBest(storage, id, d)) saveBest(storage, id, score, d);
        }
      }
    } catch { /* a storage that refuses: the save stays as it was */ }
  },

  /**
   * A stage as its card names it ("Level VII" / "第 VII 关"), with the difficulty when it is not Normal ("Level VII ·
   * Hard"); a mark, a boss rush and a run score say which one ("Level VII · Glass", "Boss rush · Act 2",
   * "Campaign run · III").
   */
  label(unit, lang) {
    if (typeof unit !== 'string') return undefined;
    const i = lang === 'zh' ? 1 : 0, [d, what, mark, ...rest] = unit.split(':');
    if (!Object.prototype.hasOwnProperty.call(DIFFICULTY_NAMES, d) || what === undefined || rest.length) return undefined;
    const tail = d === 'normal' ? '' : ` · ${DIFFICULTY_NAMES[d][i]}`;
    const stageOf = (text: string) => STAGE_IDS.find((id) => String(id) === text);
    const level = (id: number) => (i ? `第 ${NUMERALS[id - 1]} 关` : `Level ${NUMERALS[id - 1]}`);
    const stage = stageOf(what);
    if (stage !== undefined) {
      if (mark === undefined) return level(stage) + tail;
      if (!(MARK_IDS as readonly string[]).includes(mark)) return undefined;
      // The modifier's name without its explanation ("Glass · one hit fells you").
      const full = `${level(stage)} · ${MUTATORS[mark as keyof typeof MARKS][i].split(' · ')[0]}${tail}`;
      return full.length > 32 ? full.replace(/^Level /, '') : full;
    }
    if (mark !== undefined) return undefined;
    const act = ACT_IDS.find((id) => `rush-${id}` === what);
    if (act !== undefined) return `${MODES.rush[i].split(' · ')[0]} · ${i ? `第 ${act + 1} 章` : `Act ${act + 1}`}${tail}`;
    const from = what.startsWith('run-') ? stageOf(what.slice(4)) : undefined;
    if (from !== undefined) return `${MODES.campaign[i]} · ${i ? level(from) : NUMERALS[from - 1]}${tail}`;
    return undefined;
  },

  /** The stage the title's "Continue run" opens: the next stage of the run saved on the chosen difficulty. */
  resumeUnit(storage) {
    let d: string;
    try { d = readStorage<unknown>(storage, 'ashfall-difficulty', 'normal') as string; } catch { d = 'normal'; }
    if (!(DIFFICULTY_IDS as readonly string[]).includes(d)) d = 'normal';
    const run = savedRun(storage, d);
    return run ? `${d}:${run.level}` : undefined;
  }
};

export default adapter;
