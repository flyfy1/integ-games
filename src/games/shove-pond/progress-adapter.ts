import type { ProgressAdapter } from '../../core/game-types';
import type { ProgressRecord } from '../../core/progress';
import { bestOf, clearedUnits, countOf, unitRecord } from '../_shared/progress-kit';
import { LESSONS, PUZZLES } from './levels';
import { LADDER_STEPS, LEGACY_SAVE_KEY, NAME_KEY, SAVE_KEY, ladderUnit, lessonUnit, puzzleUnit, raiseSave, readSave, resumeUnit } from './save';

/**
 * Shove Pond in the account (docs/PROGRESS_ADAPTERS.md).
 *
 * Levels, by the game's own ids: the five Tadpole School lessons ('lesson-hop' … 'lesson-line'), the ten Pond
 * Puzzles ('puzzle-corner' … 'puzzle-rush') and the three steps of the Bot Ladder ('ladder-1' … 'ladder-3').
 * No stars and no per-level number: a level is cleared or it is not. The save keeps the lessons and the ladder
 * as counters, so absorbing raises each counter to the furthest cleared one. Mode 'match': the best score in a
 * match, `plays` = matches played.
 *
 * Language and the match/win counters ride in the `pond` key (newest wins).
 *
 * Never sent: `name` (the frog name the player typed) and `save` (the key that used to hold the name together
 * with the progress, see save.ts).
 */
const MOST_POINTS = 9999;

const adapter: ProgressAdapter = {
  progressKeys: [SAVE_KEY],
  deviceKeys: [NAME_KEY, LEGACY_SAVE_KEY],

  toRecords(storage) {
    const save = readSave(storage), records: ProgressRecord[] = [];
    LESSONS.forEach((lesson, index) => { if (index < save.school) records.push(unitRecord(lessonUnit(lesson.id))); });
    for (const puzzle of PUZZLES) if (save.puzzles.includes(puzzle.id)) records.push(unitRecord(puzzleUnit(puzzle.id)));
    for (let step = 1; step <= save.ladder; step++) records.push(unitRecord(ladderUnit(step)));
    if (save.best > 0) records.push(unitRecord('match', { kind: 'mode', status: 1, best: Math.min(MOST_POINTS, save.best), better: 'high', plays: save.matches }));
    return records;
  },

  absorb(storage, records) {
    const save = readSave(storage), cleared = clearedUnits(records);
    let school = 0, ladder = 0;
    LESSONS.forEach((lesson, index) => { if (cleared.has(lessonUnit(lesson.id))) school = index + 1; });
    for (let step = 1; step <= LADDER_STEPS; step++) if (cleared.has(ladderUnit(step))) ladder = step;
    const match = Array.isArray(records) ? records.find((record) => record && record.unit === 'match' && record.kind === 'mode') : undefined;
    const rose = raiseSave(save, { school, ladder, puzzles: PUZZLES.filter((puzzle) => cleared.has(puzzleUnit(puzzle.id))).map((puzzle) => puzzle.id), best: countOf(bestOf(match, 'high'), MOST_POINTS) });
    if (rose) storage.set(SAVE_KEY, save);
  },

  resumeUnit(storage) { return resumeUnit(readSave(storage)); }
};

export default adapter;
