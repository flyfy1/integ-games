/**
 * What Tank Clash keeps of the co-op campaign, read the same way by the game and by its progress adapter. No
 * engine, drawing or sound in here: the shell loads this with the adapter, without the game.
 */
import type { GameStorage } from '../../core/game-types';
import type { PerkSet } from './engine';
import { COOP_STAGE_COUNT } from './maps';
import type { Difficulty, EnemyArchetype, TeamSetup } from './types';

export const CAMPAIGN_KEY = 'campaign', BEST_KEY = 'best';
export const DIFFICULTIES: readonly Difficulty[] = ['easy', 'normal', 'hard'];
export const COOP_TEAMS: readonly TeamSetup[] = ['1p-ai', '1p-solo', '2p'];
/** Stages 1-6 were always freely selectable; later stages open by clearing the one before. */
export const FREE_STAGES = 6;

export interface ResumeSave {
  stageIndex: number;
  score: number;
  perks: PerkSet;
  loop: number;
  difficulty: Difficulty;
  teamSetup: TeamSetup;
  /** Set once a boss stage reaches its first boss: Continue starts right there. */
  checkpoint?: { wave: EnemyArchetype[]; score: number };
}

export interface CampaignSave {
  v: 1;
  /** Best stars (0-3) per co-op stage. */
  stars: number[];
  /** Stages cleared on Hard. */
  crowns: boolean[];
  resume: ResumeSave | null;
}

export function loadCampaign(raw: unknown): CampaignSave {
  const fresh: CampaignSave = { v: 1, stars: Array(COOP_STAGE_COUNT).fill(0), crowns: Array(COOP_STAGE_COUNT).fill(false), resume: null };
  if (!raw || typeof raw !== 'object') return fresh;
  const r = raw as Partial<CampaignSave>;
  const stars = Array.isArray(r.stars) ? r.stars : [], crowns = Array.isArray(r.crowns) ? r.crowns : [];
  for (let i = 0; i < COOP_STAGE_COUNT; i++) {
    const st = Number(stars[i] ?? 0);
    fresh.stars[i] = Number.isFinite(st) ? Math.max(0, Math.min(3, Math.floor(st))) : 0;
    fresh.crowns[i] = Boolean(crowns[i]);
  }
  const res = r.resume;
  if (res && typeof res === 'object' && Number.isInteger(res.stageIndex) && res.stageIndex >= 0 && res.stageIndex < COOP_STAGE_COUNT) {
    fresh.resume = {
      stageIndex: res.stageIndex,
      score: Math.max(0, Number(res.score) || 0),
      perks: res.perks && typeof res.perks === 'object' ? res.perks : {},
      loop: Math.max(0, Number(res.loop) || 0),
      difficulty: DIFFICULTIES.includes(res.difficulty) ? res.difficulty : 'normal',
      teamSetup: COOP_TEAMS.includes(res.teamSetup) ? res.teamSetup : '1p-ai',
      checkpoint:
        res.checkpoint && Array.isArray(res.checkpoint.wave) && res.checkpoint.wave.length > 0
          ? { wave: res.checkpoint.wave, score: Math.max(0, Number(res.checkpoint.score) || 0) }
          : undefined
    };
  }
  return fresh;
}

export function stageUnlocked(campaign: CampaignSave, stageIndex: number): boolean {
  return stageIndex < FREE_STAGES || (campaign.stars[stageIndex - 1] ?? 0) > 0;
}

/** The stage the lobby opens on: the run in progress (what Continue resumes), else the first stage without a star. */
export function nextStage(campaign: CampaignSave): number {
  const index = campaign.resume ? campaign.resume.stageIndex : campaign.stars.findIndex((stars) => !(stars > 0));
  return index >= 0 && index < COOP_STAGE_COUNT && stageUnlocked(campaign, index) ? index : 0;
}

export function readCampaign(storage: GameStorage): CampaignSave {
  try { return loadCampaign(storage.get<unknown>(CAMPAIGN_KEY, null)); } catch { return loadCampaign(null); }
}
/** The best score kept by the game (any mode). */
export function readBest(storage: GameStorage): number {
  let raw: unknown = 0;
  try { raw = storage.get<unknown>(BEST_KEY, 0); } catch { /* unreadable: none */ }
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.min(1e12, raw) : 0;
}
