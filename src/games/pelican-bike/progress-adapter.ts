import type { GameStorage, ProgressAdapter } from '../../core/game-types';
import type { ProgressRecord } from '../../core/progress';
import { bestOf, clearedUnits, countOf, unitRecord } from '../_shared/progress-kit';
import { buildRows, LEVELS, ORDER, stormPar } from './levels';
import { HISCORE_KEY, LEGACY_KEY, legacyFrom, readBook, readHiScore, readLegacy, resumeStage, STAGES_KEY, STORM_KEY, stormOpen, type Book } from './save';
import type { StageBest } from './sim';

/**
 * Pelican Pedal in the account (docs/PROGRESS_ADAPTERS.md).
 *
 * Units. The save knows a stage by its position in LEVELS and the title screen by a label worked out from its
 * coast ("1-2"); either can move. So every stage carries a fixed `id` of its own in levels.ts ('breezy-dunes'),
 * and that is the unit: `<id>` for the normal ride and `storm-<id>` for the storm remix. Each carries the best time in
 * seconds (lower is better) and the stars found (0–3). Two things of a stage do not fit one record:
 * - `…:fish`, the most fish caught in one ride (higher is better); cleared when the fish medal is held;
 * - `…:par`, cleared when the par-time medal is held. It is its own flag because the stored time is rounded to a
 *   tenth and the medal is judged on the exact time.
 * The star medal (all three stars) is the same thing as three stars and follows from them.
 * Modes: `score`, the best score of a run; `old-chain`, what this account's devices decided about the stage
 * chain of saves that predate the coasts (see `stageOpen`): cleared for "yes", started for "no". The decision
 * itself (`legacyChain`) is made per device and is not synced; the record, where "yes" wins, keeps every device
 * of an account on the same answer.
 *
 * Everything else rides on the keys as it is, newest wins: `look` (the wardrobe choice, re-checked against the
 * stars every time it is read) and the ghosts of the best rides (`ghost:<id>`, `ghost:s<id>`).
 */
const stageUnit = (id: number, storm: boolean) => `${storm ? 'storm-' : ''}${LEVELS[id].id}`;
const SCORE_UNIT = 'score', CHAIN_UNIT = 'old-chain';
/** A time for a stage the account says is cleared without saying how fast (never the case for this adapter's own records). */
const UNKNOWN_TIME = 999.9;
/** Far above any run (a coast of three stages is worth some tens of thousands). */
const MAX_SCORE = 1e6;

type Totals = { fish: number; fishMedal: number; stars: number };
const totalsCache: (Totals | undefined)[] = [];
/** What a stage holds: counted from its tiles, as the simulation does when it builds the stage. */
export function stageTotals(id: number): Totals {
  let t = totalsCache[id];
  if (!t) {
    const all = buildRows(id).join('');
    const fish = all.split('o').length - 1, stars = all.split('*').length - 1;
    t = totalsCache[id] = { fish, fishMedal: Math.ceil(fish * 0.9), stars };
  }
  return t;
}
const parOf = (id: number, storm: boolean) => (storm ? stormPar(id) : LEVELS[id].par);
/** No ride is this quick: par is under twice a perfect sprint on every stage (tests/pelican-bike-levels.test.ts). */
export const fastestOf = (id: number) => Math.round(LEVELS[id].par * 4) / 10;

function bookRecords(book: Book, storm: boolean, out: ProgressRecord[]) {
  for (const id of ORDER) {
    const b = book[id];
    if (!b) continue;
    const unit = stageUnit(id, storm);
    out.push(unitRecord(unit, { stars: Math.min(3, b.stars), best: b.time, better: 'low' }));
    out.push(unitRecord(`${unit}:fish`, { status: b.medals & 4 ? 2 : 1, best: b.fish, better: 'high' }));
    if (b.medals & 1) out.push(unitRecord(`${unit}:par`));
  }
}

/** Raise one book to the records. Returns whether anything rose. `allowed` says which stages may be cleared at all. */
function raiseBook(book: Book, storm: boolean, records: readonly ProgressRecord[], cleared: Map<string, ProgressRecord>, allowed: (id: number) => boolean): boolean {
  let rose = false;
  for (const id of ORDER) {
    const unit = stageUnit(id, storm), record = cleared.get(unit);
    if (record && allowed(id)) {
      const told = bestOf(record, 'low');
      const time = told !== undefined && told > 0 ? Math.max(fastestOf(id), told) : UNKNOWN_TIME;
      const mine = book[id];
      if (!mine) { book[id] = { time, fish: 0, stars: 0, medals: 0 }; rose = true; }
      else if (time < mine.time) { mine.time = time; rose = true; }
    }
    const best: StageBest | null = book[id];
    if (!best) continue; // fish, stars and medals belong to a cleared stage
    const totals = stageTotals(id);
    let counted = false;
    if (record) {
      const stars = countOf(record.stars, totals.stars);
      if (stars > best.stars) { best.stars = stars; counted = true; }
    }
    const fishRecord = records.find((item) => item && typeof item === 'object' && item.unit === `${unit}:fish` && item.kind === 'level');
    if (fishRecord) {
      // The fish medal says "nine in ten of them", even when the count itself did not arrive.
      const fish = Math.max(countOf(bestOf(fishRecord, 'high'), totals.fish), fishRecord.status === 2 ? totals.fishMedal : 0);
      if (fish > best.fish) { best.fish = fish; counted = true; }
    }
    // The two medals that are a matter of counting, exactly as a ride that reached these counts would have set them.
    if (counted) { best.medals |= (totals.stars > 0 && best.stars >= totals.stars ? 2 : 0) | (best.fish >= totals.fishMedal ? 4 : 0); rose = true; }
    if (cleared.has(`${unit}:par`) && !(best.medals & 1)) {
      // The par medal means a ride within par: the best time is at least that good.
      best.medals |= 1; best.time = Math.min(best.time, parOf(id, storm)); rose = true;
    }
  }
  return rose;
}

function read(storage: GameStorage) {
  return { bests: readBook(storage, STAGES_KEY), storm: readBook(storage, STORM_KEY), hi: readHiScore(storage), legacy: readLegacy(storage) };
}

const adapter: ProgressAdapter = {
  progressKeys: [STAGES_KEY, STORM_KEY, HISCORE_KEY],
  // Decided once per device from the save it found there: a device that had nothing must not tell one with an
  // old save "no" just by being newer. What was decided travels as the 'old-chain' record instead.
  deviceKeys: [LEGACY_KEY],

  toRecords(storage) {
    const save = read(storage), records: ProgressRecord[] = [];
    bookRecords(save.bests, false, records);
    bookRecords(save.storm, true, records);
    if (save.hi > 0) records.push(unitRecord(SCORE_UNIT, { kind: 'mode', status: 1, best: Math.min(MAX_SCORE, Math.round(save.hi)), better: 'high' }));
    if (save.legacy !== null) records.push(unitRecord(CHAIN_UNIT, { kind: 'mode', status: save.legacy ? 2 : 1 }));
    return records;
  },

  absorb(storage, records) {
    if (!Array.isArray(records)) return;
    const save = read(storage), cleared = clearedUnits(records);
    const stagesRose = raiseBook(save.bests, false, records, cleared, () => true);
    // A storm remix is ridden only after its coast is finished: one whose coast is not (records that do not
    // belong together) is left out rather than written into a save the game could not have made.
    const stormRose = raiseBook(save.storm, true, records, cleared, (id) => stormOpen(id, save.bests));
    if (stagesRose) storage.set(STAGES_KEY, save.bests);
    if (stormRose) storage.set(STORM_KEY, save.storm);

    const score = records.find((item) => item && typeof item === 'object' && item.unit === SCORE_UNIT && item.kind === 'mode');
    const hi = countOf(bestOf(score, 'high'), MAX_SCORE);
    if (hi > save.hi) storage.set(HISCORE_KEY, hi);

    // The old stage chain, decided per device (`legacyChain`) and carried as the 'old-chain' record: cleared when
    // a device of the account decided "yes", merely present when one decided "no".
    // - Yes here too when the account says yes, or when a stage of the old chain is cleared while the stage
    //   before it in today's order is not (only the old chain opens that) on a device that said no or in an
    //   account that has decided.
    // - A device that has not decided yet holds, by now, the account's stages (the keys are written before this
    //   runs), and the game would take them for a save from before the coasts. When the account has decided and
    //   nothing above says yes, the answer is no. Without an account decision the game decides at mount, as ever.
    const chain = records.filter((item) => item && typeof item === 'object' && item.unit === CHAIN_UNIT && item.kind === 'mode');
    const decided = chain.length > 0, told = chain.some((item) => item.status === 2);
    const holes = [1, 2, 3].some((id) => !!save.bests[id] && !save.bests[ORDER[ORDER.indexOf(id) - 1]]);
    if (told || (holes && (save.legacy === false || decided))) { if (save.legacy !== true) storage.set(LEGACY_KEY, true); }
    else if (save.legacy === null && decided && legacyFrom(save.bests)) storage.set(LEGACY_KEY, false);
  },

  /** The stage the title screen opens on. */
  resumeUnit(storage) {
    const save = read(storage);
    return stageUnit(resumeStage(save.bests, save.legacy ?? legacyFrom(save.bests)), false);
  }
};

export { stageUnit };
export default adapter;
