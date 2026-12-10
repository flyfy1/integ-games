import type { ProgressAdapter } from '../../core/game-types';
import type { ProgressRecord } from '../../core/progress';
import { bestOf, clearedFlags, clearedUnits, countOf, flagRecord, unitRecord } from '../_shared/progress-kit';
import { COOP_STAGE_COUNT } from './maps';
import { BEST_KEY, CAMPAIGN_KEY, nextStage, readBest, readCampaign } from './save';

/**
 * Tank Clash in the account (docs/PROGRESS_ADAPTERS.md).
 *
 * Levels: the twelve co-op stages, 'stage-1' … 'stage-12' (the save knows them by position only), with their
 * stars (1–3: cleared, Eagle never hit, under par; the game keeps the count). The Hard crown is a flag of its
 * own, so it is a unit of its own (a `mode` record, not counted as a level): 'stage-3:hard', cleared when the stage was cleared on Hard. Stages 7–12 open
 * when the stage before has a star, so raising the stars unlocks what follows.
 *
 * Mode 'score': the best score the game shows (key `best`).
 *
 * Riding in their keys as they are (newest wins): the run in progress (`campaign.resume`: stage, score, field
 * upgrades, boss checkpoint), and the lobby choices `mode`, `teamSetup`, `difficulty`, `p1Chassis`, `p2Chassis`,
 * `lang`.
 *
 * `button-maps` is controller calibration: this game only reads it (and under its own name it is always empty),
 * so it is device state.
 */
const stageUnit = (index: number) => `stage-${index + 1}`, crownUnit = (index: number) => `stage-${index + 1}:hard`;

const adapter: ProgressAdapter = {
  progressKeys: [CAMPAIGN_KEY, BEST_KEY],
  deviceKeys: ['button-maps'],

  toRecords(storage) {
    const campaign = readCampaign(storage), best = readBest(storage), records: ProgressRecord[] = [];
    const open = campaign.resume ? campaign.resume.stageIndex : -1;
    for (let i = 0; i < COOP_STAGE_COUNT; i++) {
      if (campaign.stars[i] > 0) records.push(unitRecord(stageUnit(i), { stars: campaign.stars[i] }));
      else if (i === open) records.push(unitRecord(stageUnit(i), { status: 1 })); // the run in progress stands here
      if (campaign.crowns[i]) records.push(flagRecord(crownUnit(i)));
    }
    if (best > 0) records.push(unitRecord('score', { kind: 'mode', status: 1, best, better: 'high' }));
    return records;
  },

  absorb(storage, records) {
    const campaign = readCampaign(storage), cleared = clearedUnits(records), flags = clearedFlags(records);
    let rose = false;
    for (let i = 0; i < COOP_STAGE_COUNT; i++) {
      const stage = cleared.get(stageUnit(i)), crown = flags.has(crownUnit(i));
      // A Hard clear is a clear: it brings the stage's first star with it.
      const stars = stage ? Math.max(1, countOf(stage.stars, 3)) : crown ? 1 : 0;
      if (campaign.stars[i] < stars) { campaign.stars[i] = stars; rose = true; }
      if (crown && !campaign.crowns[i]) { campaign.crowns[i] = true; rose = true; }
    }
    if (rose) storage.set(CAMPAIGN_KEY, campaign);
    const score = Array.isArray(records) ? records.find((record) => record && record.unit === 'score' && record.kind === 'mode') : undefined;
    const best = Math.min(1e12, bestOf(score, 'high') ?? 0);
    if (best > readBest(storage)) storage.set(BEST_KEY, best);
  },

  /** A stage by its number, as the HUD counts them ("Stage 3" / "第 3 关"); its Hard crown adds the difficulty's name. */
  label(unit, lang) {
    const zh = lang === 'zh';
    if (unit === 'score') return zh ? '最高分' : 'Best score';
    for (let i = 0; i < COOP_STAGE_COUNT; i++) {
      const stage = zh ? `第 ${i + 1} 关` : `Stage ${i + 1}`;
      if (stageUnit(i) === unit) return stage;
      if (crownUnit(i) === unit) return `${stage} · ${zh ? '困难' : 'Hard'}`;
    }
    return undefined;
  },

  /** The stage the lobby opens on. */
  resumeUnit(storage) { return stageUnit(nextStage(readCampaign(storage))); }
};

export default adapter;
