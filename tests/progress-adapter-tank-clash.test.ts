import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameServices } from '../src/core/game-types';
import { summarize, unitRecord, type ProgressRecord } from '../src/core/progress';
import tankClash from '../src/games/tank-clash';
import type { ArenaState } from '../src/games/tank-clash/engine';
import { COOP_STAGE_COUNT } from '../src/games/tank-clash/maps';
import adapter from '../src/games/tank-clash/progress-adapter';
import { loadCampaign, nextStage, stageUnlocked, type CampaignSave } from '../src/games/tank-clash/save';
import { adapterContract, memoryStorage, type MemoryStorage } from './fixtures/adapter-contract';
import { flagRecord } from '../src/games/_shared/progress-kit';

const stamp = (records: ProgressRecord[]) => records.map((record) => ({ ...record, updatedAt: 5000, firstClearedAt: record.status === 2 ? 4000 : 0, plays: record.status === 2 ? Math.max(1, record.plays) : record.plays }));
const fill = <T,>(values: T[], rest: T): T[] => Array.from({ length: COOP_STAGE_COUNT }, (_, i) => values[i] ?? rest);
const campaign = (stars: number[], crowns: boolean[] = [], resume: CampaignSave['resume'] = null): CampaignSave => ({ v: 1, stars: fill(stars, 0), crowns: fill(crowns, false), resume });
const run = (stageIndex: number, more: Partial<NonNullable<CampaignSave['resume']>> = {}): NonNullable<CampaignSave['resume']> => ({ stageIndex, score: 4200, perks: { armour: 1, dash: 2 }, loop: 0, difficulty: 'normal', teamSetup: '1p-ai', ...more });
const lobby = { lang: 'en', mode: 'coop', teamSetup: '1p-solo', difficulty: 'hard', p1Chassis: 'titan', p2Chassis: 'vanguard' };

adapterContract('Tank Clash', adapter, {
  saveKeys: ['campaign', 'best'],
  samples: [
    { name: 'a new player', keys: {} },
    { name: 'duels only', keys: { mode: 'duel', best: 900 } },
    { name: 'one stage cleared, the next one started', keys: { ...lobby, best: 2100, campaign: campaign([2], [], run(1, { score: 2100 })) } },
    { name: 'half way, two Hard crowns, stuck at a boss checkpoint', keys: { ...lobby, best: 15300.5, campaign: campaign([3, 1, 2, 0, 3, 1, 1], [true, false, false, false, true], run(8 - 1, { difficulty: 'hard', checkpoint: { wave: ['boss-behemoth', 'scout'], score: 9000 } })) } },
    { name: 'everything, crowned', keys: { ...lobby, best: 88000, campaign: campaign(fill([], 3), fill([], true)) } }
  ]
});

type Hook = { getState(): ArenaState; getScreen(): string; getCampaign(): CampaignSave; startBattle(): void; setConfig(patch: Record<string, unknown>): void; action(id: string): void; step(frames?: number): void };
const hook = () => (globalThis as unknown as { __tankClash: Hook }).__tankClash;
function mount(storage: MemoryStorage) {
  let seed = 0x1234;
  const services: GameServices = { storage, sound: { muted: true, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() }, random: () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 2 ** 32; }, reportScore: vi.fn(), reportComplete: vi.fn(), isReducedMotion: true };
  const host = document.createElement('div'); document.body.append(host);
  return { host, controller: tankClash.mount(host, services) };
}
/** Win the stage being played, the way tests/tank-clash-campaign.test.ts does: no enemies left to come, none alive. */
function clearCurrentStage() {
  const s = hook().getState();
  s.enemiesRemainingToSpawn = []; s.spawnWarnings = [];
  for (const tank of s.tanks) if (tank.team === 3) tank.alive = false;
  hook().step(2); hook().step(80);
}
afterEach(() => { document.body.replaceChildren(); });

describe('Tank Clash adapter', () => {
  it('reports stages with their stars, Hard crowns as units of their own, the stage of the run in progress, and the best score', () => {
    const storage = memoryStorage({ ...lobby, best: 15300, campaign: campaign([3, 1, 0, 0, 2], [true, false, false, true], run(2)) });
    expect(adapter.toRecords(storage)).toEqual([
      unitRecord('stage-1', { stars: 3 }), flagRecord('stage-1:hard'), unitRecord('stage-2', { stars: 1 }), unitRecord('stage-3', { status: 1 }), flagRecord('stage-4:hard'), unitRecord('stage-5', { stars: 2 }),
      unitRecord('score', { kind: 'mode', status: 1, best: 15300, better: 'high' })
    ]);
    expect(adapter.progressKeys).toEqual(['campaign', 'best']);
    expect(adapter.deviceKeys).toEqual(['button-maps']);
  });

  it('resumeUnit is the stage the lobby opens on: the run in progress, else the first stage without a star', () => {
    expect(adapter.resumeUnit!(memoryStorage())).toBe('stage-1');
    expect(adapter.resumeUnit!(memoryStorage({ campaign: campaign([3, 2, 0, 1]) }))).toBe('stage-3');
    expect(adapter.resumeUnit!(memoryStorage({ campaign: campaign([3, 2, 0, 1], [], run(4)) }))).toBe('stage-5');
    expect(adapter.resumeUnit!(memoryStorage({ campaign: campaign([3, 2], [], run(9)) }))).toBe('stage-1'); // a run on a stage that is not open: the lobby falls back
    expect(adapter.resumeUnit!(memoryStorage({ campaign: campaign(fill([], 3)) }))).toBe('stage-1');
    expect(nextStage(campaign(fill([1, 1, 1, 1, 1, 1, 1, 0], 0)))).toBe(7);
  });

  it('a better remote raises the campaign: stars, crowns and the best go up, later stages unlock; the run in progress and the lobby choices stay', () => {
    const mine = campaign([1, 0, 0, 0, 0, 2], [], run(1));
    const storage = memoryStorage({ ...lobby, best: 800, campaign: mine });
    adapter.absorb(storage, stamp([
      unitRecord('stage-1', { stars: 3 }), unitRecord('stage-2', { stars: 0 }), unitRecord('stage-3', { status: 1, stars: 3 }), unitRecord('stage-6', { stars: 1 }), unitRecord('stage-7', { stars: 2 }),
      flagRecord('stage-4:hard'), flagRecord('stage-1:hard', { status: 1 }), unitRecord('stage-13', { stars: 3 }), unitRecord('score', { kind: 'mode', status: 1, best: 4321 })
    ]));
    const now = loadCampaign(storage.get('campaign', null));
    expect(now).toEqual(campaign([3, 1, 0, 1, 0, 2, 2], [false, false, false, true], run(1))); // a clear with no stars is one star; a Hard clear is a clear; "started" is nothing
    expect(storage.get('best', 0)).toBe(4321);
    expect([6, 7, 8].map((i) => stageUnlocked(now, i))).toEqual([true, true, false]);
    expect(storage.writes).toEqual(['campaign', 'best']);
    expect(Object.fromEntries([...storage.values].filter(([key]) => key !== 'campaign' && key !== 'best'))).toEqual(lobby);
  });

  it('never lowers: fewer stars, a missing crown, a lower best write nothing; impossible values are clamped', () => {
    const keys = { ...lobby, best: 5000, campaign: campaign([3, 2], [true], run(2)) };
    const storage = memoryStorage(keys);
    adapter.absorb(storage, stamp([unitRecord('stage-1', { stars: 1 }), unitRecord('stage-2', { stars: 2 }), unitRecord('stage-3', { status: 0 }), unitRecord('score', { kind: 'mode', status: 1, best: 10 }), unitRecord('score', { kind: 'level', best: 9e9 }), flagRecord('stage-2:hard', { status: 1 }), { ...flagRecord('stage-2:hard'), kind: 'game' as const }]));
    expect(Object.fromEntries(storage.values)).toEqual(keys); expect(storage.writes).toEqual([]);
    adapter.absorb(storage, stamp([unitRecord('stage-2', { stars: 99 }), unitRecord('score', { kind: 'mode', status: 1, best: 9e15 })]));
    expect(loadCampaign(storage.get('campaign', null)).stars[1]).toBe(3);
    expect(storage.get('best', 0)).toBe(1e12);
  });

  it('a Hard crown is a flag, not a level; one stored as a level record (before flags were modes) is still taken', () => {
    const records = adapter.toRecords(memoryStorage({ campaign: campaign([2], [true]) }));
    expect(records.find((record) => record.unit === 'stage-1:hard')?.kind).toBe('mode');
    expect(summarize({ records })).toMatchObject({ units: 1, cleared: 1, stars: 2 });
    const storage = memoryStorage({ campaign: campaign([1]) });
    adapter.absorb(storage, stamp([unitRecord('stage-1', { stars: 1 }), unitRecord('stage-1:hard')]));
    expect(loadCampaign(storage.get('campaign', null)).crowns[0]).toBe(true);
  });

  it('a real save: the game clears a stage on Hard, and a second device continues from it', () => {
    const first = memoryStorage({ teamSetup: '1p-solo', difficulty: 'hard' });
    const a = mount(first);
    hook().startBattle();
    expect(adapter.toRecords(first)).toEqual([unitRecord('stage-1', { status: 1 })]); // the run stands on stage 1
    clearCurrentStage();
    expect(hook().getScreen()).toBe('results');
    a.controller.destroy();
    const saved = first.get<CampaignSave | null>('campaign', null)!;
    expect(saved).toEqual(loadCampaign(saved)); // what the game writes is what its parser reads
    expect(saved.stars[0]).toBe(3); expect(saved.crowns[0]).toBe(true); expect(saved.resume?.stageIndex).toBe(1);
    const best = first.get('best', 0);
    expect(best).toBeGreaterThan(0);
    const records = adapter.toRecords(first);
    expect(records).toEqual([unitRecord('stage-1', { stars: 3 }), flagRecord('stage-1:hard'), unitRecord('stage-2', { status: 1 }), unitRecord('score', { kind: 'mode', status: 1, best, better: 'high' })]);

    // The second device has its own, newer campaign key (it lost stage 1 once): the stars still arrive.
    const second = memoryStorage({ campaign: campaign([], [], null) });
    adapter.absorb(second, stamp(records));
    const b = mount(second);
    expect(hook().getCampaign()).toEqual(campaign([3], [true]));
    expect(hook().getState().stageIndex).toBe(1); // the lobby opens on stage 2
    expect(b.host.querySelector('.tc-camp')!.textContent).toContain('3 / 36');
    hook().action('stage-prev');
    expect(b.host.querySelector('.tc-camp')!.textContent).toContain('★★★ 👑');
    b.controller.destroy();
  });

  it('"continue" in the game itself: the run in progress travels in the key, and the lobby offers the same Continue', () => {
    const first = memoryStorage({ ...lobby, best: 15300, campaign: campaign([3, 1, 2, 2, 3, 1, 1], [true], run(7, { difficulty: 'hard', teamSetup: '1p-solo' })) });
    // what a sync does: the newest copy of each key first, then absorb
    const second = memoryStorage(Object.fromEntries(first.values));
    second.set('campaign', campaign([1], [], run(7, { difficulty: 'hard', teamSetup: '1p-solo' }))); // (a stale copy of the stars)
    adapter.absorb(second, stamp(adapter.toRecords(first)));
    const { host, controller } = mount(second);
    expect(hook().getCampaign().stars.slice(0, 8)).toEqual([3, 1, 2, 2, 3, 1, 1, 0]);
    expect(hook().getState().stageIndex).toBe(7);
    expect(host.querySelector('[data-id="continue"]')!.textContent).toContain('stage 8');
    expect(host.querySelector('.tc-camp')!.textContent).toContain('13 / 36');
    expect(host.querySelector('.tc-overlay')!.textContent).toContain('Stage 9 opens when you clear stage 8');
    hook().action('continue');
    expect(hook().getState().stageIndex).toBe(7); expect(hook().getState().difficulty).toBe('hard'); expect(hook().getState().perks).toEqual({ armour: 1, dash: 2 });
    controller.destroy();
  });

  it('older and broken saves: short arrays, wrong types, a run on a stage that does not exist', () => {
    const storage = memoryStorage({ best: 'lots', campaign: { stars: [2, '3', 9, -1, null], crowns: [1, 0, 'yes'], resume: { stageIndex: 99 } } });
    expect(adapter.toRecords(storage)).toEqual([unitRecord('stage-1', { stars: 2 }), flagRecord('stage-1:hard'), unitRecord('stage-2', { stars: 3 }), unitRecord('stage-3', { stars: 3 }), flagRecord('stage-3:hard')]);
    adapter.absorb(storage, stamp([unitRecord('stage-4', { stars: 2 })]));
    expect(storage.get('campaign', null)).toEqual(campaign([2, 3, 3, 2], [true, false, true])); // written in the current shape
  });
});
