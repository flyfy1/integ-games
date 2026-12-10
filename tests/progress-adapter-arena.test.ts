import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameServices } from '../src/core/game-types';
import { LIMITS, unitRecord, utf8Bytes, type ProgressRecord } from '../src/core/progress';
import { dailyKey } from '../src/games/_shared/daily';
import arena from '../src/games/arena';
import { GENERAL_IDS, PASSIVE_IDS, STAGE_IDS, STAGES, WEAPON_IDS } from '../src/games/arena/data';
import { ENTRIES } from '../src/games/arena/menu';
import { FEATS, PROFILE_KEY, STAGE_CHAIN, TALENTS, TALENT_IDS, bankRun, freshProfile, hasUnlock, newFeats, readProfile, type Profile } from '../src/games/arena/meta';
import adapter, { BEST_KEY, BEST_UNIT, LEAST_CLEAR_SCORE } from '../src/games/arena/progress-adapter';
import { createState } from '../src/games/arena/sim';
import { adapterContract, memoryStorage, type MemoryStorage } from './fixtures/adapter-contract';

/** The game's own dev hook (index.ts): it drives real runs through the real shell. */
type Debug = {
  state: { phase: string; hp: number; midDown: boolean; bossesDown: number; score: number }; profile: Profile; screen: string; selected: string;
  start(entry: number): void; camp(): void; advance(seconds: number, immortal?: boolean): void; event(event: { type: 'dead' }): void;
};
const stamp = (records: ProgressRecord[]) => records.map((record) => ({ ...record, updatedAt: 5000, firstClearedAt: record.status === 2 ? 4000 : 0 }));
function services(storage: MemoryStorage, extra: Partial<GameServices> = {}): GameServices {
  let seed = 12345;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  return { storage, sound: { muted: true, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() }, random, reportScore: vi.fn(), reportComplete: vi.fn(), isReducedMotion: true, ...extra };
}
afterEach(() => { document.body.replaceChildren(); });
function mount(storage: MemoryStorage, extra: Partial<GameServices> = {}) {
  const host = document.createElement('div'); document.body.append(host);
  const controller = arena.mount(host, services(storage, extra));
  const debug = (host.querySelector('canvas') as unknown as { arenaDebug: Debug }).arenaDebug;
  return { host, controller, debug };
}
type Goal = 'lose' | 'mid' | 'clear';
/**
 * A save written by the game itself: mount it, play real runs (the simulation steps until the mid-boss or the
 * final boss has fallen, then the general falls and the shell banks the run exactly as it does for a player),
 * and take what is in storage.
 */
function played(runs: [entry: (typeof ENTRIES)[number], goal: Goal][], storage = memoryStorage()): Record<string, unknown> {
  const { debug, controller } = mount(storage);
  for (const [entry, goal] of runs) {
    debug.start(ENTRIES.indexOf(entry));
    expect(debug.screen, `${entry} should be open`).toBe('run');
    const met = () => goal === 'lose' || (goal === 'mid' ? debug.state.midDown : debug.state.bossesDown > 0 && debug.state.midDown);
    // The general cannot fall while the run is fast-forwarded: `advance` refills hp to maxHp after every step, and a
    // huge maxHp keeps one crowded step from killing outright (that outcome differed between machines).
    (debug.state as { maxHp?: number }).maxHp = 1e12; debug.state.hp = 1e12;
    debug.advance(60, true);
    for (let chunk = 0; chunk < 60 && !met(); chunk++) debug.advance(20, true);
    // The simulation's outcome differs between machines: on CI the final boss of this run does not fall. The save
    // written afterwards is what is under test, not the fight, so a general who is still fighting gets every weapon
    // at full level.
    if (!met()) { const weapons = (debug.state as unknown as { weapons: Record<string, number> }).weapons; for (const id of Object.keys(weapons)) weapons[id] = 5; }
    for (let chunk = 0; chunk < 60 && !met(); chunk++) debug.advance(20, true);
    expect(met(), `${entry}: ${goal} (phase ${debug.state.phase}, mid ${debug.state.midDown}, bosses ${debug.state.bossesDown})`).toBe(true);
    for (let tries = 0; tries < 60 && debug.state.phase !== 'dead'; tries++) { debug.state.hp = -1e9; debug.advance(1, false); }
    expect(debug.state.phase).toBe('dead');
    debug.event({ type: 'dead' });
    debug.camp();
  }
  controller.destroy();
  return JSON.parse(JSON.stringify(Object.fromEntries(storage.values))) as Record<string, unknown>;
}
const once = <T>(make: () => T) => { let value: T | undefined; return () => (value ??= make()); };
const midOnly = once(() => played([['bamboo', 'mid']]));
const middle = once(() => played([['bamboo', 'clear'], ['river', 'mid'], ['daily', 'lose']]));
const full = once(() => played([['bamboo', 'clear'], ['river', 'clear'], ['camp', 'clear'], ['fortress', 'clear'], ['march', 'clear'], ['daily', 'lose']]));
const profileOf = (keys: Record<string, unknown>) => readProfile(keys[PROFILE_KEY]);
const unitsOf = (storage: MemoryStorage) => Object.fromEntries(adapter.toRecords(storage).map((record) => [record.unit, record]));

adapterContract('Pocket Survivor', adapter, {
  saveKeys: [PROFILE_KEY, BEST_KEY],
  samples: [
    { name: 'a new player', keys: {} },
    { name: 'a player from before the profile existed (a best score only)', keys: { [BEST_KEY]: 777 } },
    { name: 'one run: the mid-boss of Bamboo Grove fell, the run was lost', keys: midOnly() },
    { name: 'Bamboo Grove cleared, River Plain played, a daily', keys: middle() },
    { name: 'every battleground cleared', keys: full() }
  ]
});

describe('Pocket Survivor adapter: saves the game writes', () => {
  it('the captured saves are what they are meant to be (real runs through the real shell)', () => {
    const a = profileOf(midOnly());
    expect(a.stages).toEqual(['bamboo', 'march', 'river']); expect(a.cleared).toEqual([]); expect(a.best.bamboo).toBeGreaterThan(0);
    expect(a.totals).toMatchObject({ runs: 1, mids: 1, finals: 0 });
    const b = profileOf(middle());
    expect(b.cleared).toEqual(['bamboo']); expect(b.stages).toEqual(['bamboo', 'march', 'river', 'camp']);
    expect(b.generals).toContain('strategist'); expect(b.totals.runs).toBe(3); expect(b.jade).toBeGreaterThan(0);
    const c = profileOf(full());
    expect([...c.cleared].sort()).toEqual([...STAGE_IDS].sort()); expect(c.stages.length).toBe(5);
    expect(middle()[BEST_KEY]).toBeGreaterThanOrEqual(b.best.bamboo!);
    expect((middle().daily as { played: number }).played).toBe(1);
  });

  it('reports each battleground: cleared, played, or only opened; the best of any run; the daily', () => {
    const keys = middle(), profile = profileOf(keys), storage = memoryStorage(keys);
    expect(adapter.toRecords(storage)).toEqual([
      unitRecord('bamboo', { status: 2, best: profile.best.bamboo, better: 'high' }),
      unitRecord('river', { status: 1, best: profile.best.river, better: 'high' }),
      unitRecord('camp', { status: 0 }),
      unitRecord(BEST_UNIT, { kind: 'mode', status: 1, best: keys[BEST_KEY] as number, better: 'high' }),
      unitRecord('daily', { kind: 'mode', status: 2, best: 1, better: 'high', plays: 1 })
    ]);
    expect(adapter.toRecords(memoryStorage())).toEqual([]); // Bamboo Grove and the Long March are open for everyone: no news
    expect(adapter.toRecords(memoryStorage({ [BEST_KEY]: 777 }))).toEqual([unitRecord(BEST_UNIT, { kind: 'mode', status: 1, best: 777, better: 'high' })]);
    expect(adapter.toRecords(memoryStorage(full())).filter((record) => record.kind === 'level').map((record) => [record.unit, record.status])).toEqual(STAGE_IDS.map((id) => [id, 2]));
    expect(adapter.deviceKeys ?? []).toEqual([]);
    expect(adapter.progressKeys).toEqual([PROFILE_KEY, BEST_KEY, 'daily']);
  });

  it('resumeUnit is the battleground the camp opens on: the last one played', () => {
    expect(adapter.resumeUnit!(memoryStorage())).toBe('march');
    expect(adapter.resumeUnit!(memoryStorage(middle()))).toBe('river');
    expect(adapter.resumeUnit!(memoryStorage(full()))).toBe('march');
    const { debug, controller } = mount(memoryStorage(middle()));
    expect(debug.selected).toBe('river');
    controller.destroy();
  });

  it('a full profile, with every list at its cap, is far inside the size limits', () => {
    const profile = profileOf(full());
    profile.jade = 987654321; profile.weapons = [...WEAPON_IDS]; profile.passives = [...PASSIVE_IDS]; profile.generals = [...GENERAL_IDS]; profile.evolved = [...WEAPON_IDS];
    for (const id of TALENT_IDS) profile.talents[id] = TALENTS[id].max;
    for (const key of Object.keys(profile.totals) as (keyof Profile['totals'])[]) profile.totals[key] = 123456789012;
    for (const id of STAGE_IDS) profile.best[id] = 123456789012;
    profile.seen = Array.from({ length: 80 }, (_, index) => `${index}`.padStart(39, 'x'));
    const worst = readProfile(JSON.parse(JSON.stringify(profile)));
    expect(worst.seen.length).toBe(80);
    const bytes = utf8Bytes(JSON.stringify(worst)), real = utf8Bytes(JSON.stringify(full()[PROFILE_KEY]));
    expect(real).toBeLessThan(2048); expect(bytes).toBeLessThan(6 * 1024);
    expect(bytes).toBeLessThan(LIMITS.valueBytes / 10);
    expect(adapter.toRecords(memoryStorage(full())).length).toBeLessThanOrEqual(STAGE_IDS.length + 2);
  });
});

describe('Pocket Survivor adapter: absorbing another device', () => {
  it('a better remote raises the profile and nothing else: jade, talents, totals of this device, arms and the last loadout stay', () => {
    const mine = profileOf(midOnly());
    mine.jade = 77; mine.talents.vigor = 2; mine.last = { stage: 'bamboo', general: 'spear' };
    const storage = memoryStorage({ [PROFILE_KEY]: mine, [BEST_KEY]: mine.best.bamboo, daily: { lastKey: '2026-12-09', streak: 2, bestStreak: 2, played: 2, scores: { '2026-12-09': 40 } } });
    adapter.absorb(storage, stamp([
      unitRecord('bamboo', { status: 2, best: 9000, better: 'high' }), unitRecord('river', { status: 1, best: 600, better: 'high' }), unitRecord('camp', { status: 0 }),
      unitRecord(BEST_UNIT, { kind: 'mode', status: 1, best: 9100, better: 'high' }), unitRecord('daily', { kind: 'mode', best: 6, better: 'high', plays: 11 })
    ]));
    const now = readProfile(storage.get(PROFILE_KEY, null));
    expect(now).toEqual({
      ...mine, stages: ['bamboo', 'march', 'river', 'camp'], cleared: ['bamboo'], best: { bamboo: 9000, river: 600 },
      // what the records strictly imply: the two mid-bosses that opened River Plain and War Camp, the Bandit King, and the feat he is
      seen: [...mine.seen, ...['mid:skitter', 'mid:spitter', 'boss:king'].filter((key) => !mine.seen.includes(key))], generals: [...mine.generals, 'strategist'],
      totals: { ...mine.totals, runs: 2, mids: 2, elites: Math.max(mine.totals.elites, 2), finals: 1 }
    });
    expect(now.jade).toBe(77); expect(now.talents).toEqual(mine.talents); expect(now.weapons).toEqual(mine.weapons); expect(now.last).toEqual(mine.last);
    expect(storage.get(BEST_KEY, 0)).toBe(9100);
    expect(storage.get('daily', null)).toEqual({ lastKey: '2026-12-09', streak: 2, bestStreak: 6, played: 11, scores: { '2026-12-09': 40 } });
    expect(newFeats(now, now.totals)).toEqual([]); // no feat is left met-but-locked, as after a run the game banked
  });

  it('unlocks follow the game\'s rule, not a guess: a clear does not open the next battleground, an opened record does', () => {
    // the game opens River Plain on Bamboo Grove's mid-boss (bankRun), which a run can clear without
    const p = freshProfile(), s = createState(() => 0.5, { stage: 'bamboo', general: 'spear', weapons: p.weapons, passives: p.passives });
    s.bossesDown = 1; s.midDown = false; s.score = 900;
    bankRun(p, s, 0);
    expect(p.cleared).toEqual(['bamboo']); expect(p.stages).toEqual(['bamboo', 'march']);

    const storage = memoryStorage();
    adapter.absorb(storage, stamp([unitRecord('bamboo', { status: 2, best: 900, better: 'high' })]));
    const cleared = readProfile(storage.get(PROFILE_KEY, null));
    expect(cleared.stages).toEqual(['bamboo', 'march']); expect(cleared.cleared).toEqual(['bamboo']);
    expect(cleared.totals).toEqual({ ...p.totals, kills: 1 }); // exactly what that run banked, with the least kills a clear takes
    expect(cleared.generals).toEqual(p.generals); // the same feat the game granted
    expect(storage.get(BEST_KEY, 0)).toBe(900);

    adapter.absorb(storage, stamp([unitRecord('camp', { status: 0 })])); // open on another device
    const opened = readProfile(storage.get(PROFILE_KEY, null));
    expect(opened.stages).toEqual(['bamboo', 'march', 'camp', 'river']); // War Camp cannot be open with River Plain shut
    expect(opened.totals.mids).toBe(2); expect(opened.seen).toEqual(['boss:king', 'mid:skitter', 'mid:spitter']);
    expect(opened.cleared).toEqual(['bamboo']); expect(opened.best).toEqual({ bamboo: 900 });
    // a cleared battleground further down the chain was open, and so was everything before it
    const far = memoryStorage();
    adapter.absorb(far, stamp([unitRecord('fortress', { status: 2, best: 5000, better: 'high' })]));
    const deep = readProfile(far.get(PROFILE_KEY, null));
    expect([...deep.stages].sort()).toEqual([...STAGE_IDS].sort()); expect(deep.cleared).toEqual(['fortress']); expect(deep.totals).toMatchObject({ mids: 3, finals: 1, runs: 1 });
  });

  it('never hands out currency or power: jade, talents, arms and every feat but the final-boss one are as they were', () => {
    const storage = memoryStorage();
    adapter.absorb(storage, stamp(adapter.toRecords(memoryStorage(full()))));
    const now = readProfile(storage.get(PROFILE_KEY, null)), fresh = freshProfile();
    expect(now.jade).toBe(0); expect(now.talents).toEqual(fresh.talents); expect(now.weapons).toEqual(fresh.weapons); expect(now.passives).toEqual(fresh.passives);
    expect(now.generals).toEqual(['spear', 'strategist']); expect(now.evolved).toEqual([]);
    expect(FEATS.filter((feat) => hasUnlock(now, feat.unlock) && !hasUnlock(fresh, feat.unlock)).map((feat) => feat.id)).toEqual(['final']);
    expect(now.totals).toEqual({ ...fresh.totals, runs: 5, mids: 3, elites: 3, finals: 5, kills: 8, bestLevel: 1 });
    expect(now.last).toEqual(fresh.last);
  });

  it('a worse remote writes nothing; values the game cannot produce are clamped', () => {
    const keys = middle(), storage = memoryStorage(keys);
    adapter.absorb(storage, stamp([
      unitRecord('bamboo', { status: 1, best: 3, better: 'high' }), unitRecord('river', { status: 0 }), unitRecord('river', { status: 1, best: 9e9, better: 'low' }),
      unitRecord(BEST_UNIT, { kind: 'mode', status: 1, best: 5, better: 'high' }), unitRecord('daily', { kind: 'mode', best: 0, better: 'high', plays: 0 }),
      unitRecord('bamboo', { kind: 'mode', status: 2, best: 1e11, better: 'high' }), unitRecord('nowhere', { status: 2, best: 1e11, better: 'high' })
    ]));
    expect(storage.writes).toEqual([]); expect(Object.fromEntries(storage.values)).toEqual(keys);

    const clamp = memoryStorage();
    adapter.absorb(clamp, [
      { ...unitRecord('bamboo', { status: 2 }), best: 1e99, better: 'high' }, { ...unitRecord('march', { status: 2 }), best: -40, better: 'high' },
      { ...unitRecord('river', { status: 1 }), best: 12.9, better: 'high' }, { ...unitRecord('camp'), status: 7 as unknown as 2, best: 50, better: 'high' },
      { ...unitRecord(BEST_UNIT, { kind: 'mode', status: 1 }), best: Infinity, better: 'high' }
    ] as ProgressRecord[]);
    const now = readProfile(clamp.get(PROFILE_KEY, null));
    // 1e99 is no score: the clear stands with the weakest one; a clear with a negative score likewise; a fraction is floored; status 7 is no status
    expect(now.best).toEqual({ bamboo: LEAST_CLEAR_SCORE, march: LEAST_CLEAR_SCORE, river: 12 });
    expect(now.stages).toEqual(['bamboo', 'march', 'river']); expect(now.cleared).toEqual(['bamboo', 'march']);
    expect(clamp.get(BEST_KEY, 0)).toBe(LEAST_CLEAR_SCORE);
  });

  it('a stale copy of the profile cannot lower battlegrounds: the newest key is written first, then the records raise it', () => {
    // Device A cleared everything; device B's older-progress profile carries the newer stamp and wins the key.
    const records = stamp(adapter.toRecords(memoryStorage(full())));
    const stale = midOnly(), storage = memoryStorage(stale);
    adapter.absorb(storage, records);
    const now = readProfile(storage.get(PROFILE_KEY, null)), a = profileOf(full()), b = profileOf(stale);
    expect([...now.cleared].sort()).toEqual([...a.cleared].sort()); expect([...now.stages].sort()).toEqual([...a.stages].sort());
    for (const id of STAGE_IDS) expect(now.best[id]).toBe(Math.max(a.best[id] ?? 0, b.best[id] ?? 0));
    expect(storage.get(BEST_KEY, 0)).toBe(Math.max(full()[BEST_KEY] as number, stale[BEST_KEY] as number));
    // what rode on the key is B's: the jade and totals A earned are not in the records (newest wins)
    expect(now.jade).toBe(b.jade); expect(now.totals.kills).toBe(b.totals.kills); expect(now.weapons).toEqual(b.weapons);
  });

  it('garbage in the save keys reads as a new player and can still be raised', () => {
    for (const junk of ['x', 5, [], { v: 9, stages: 'all', cleared: ['moon', 'bamboo'], best: { bamboo: -4, river: 'far' }, totals: null, last: { stage: 'moon' } }]) {
      const storage = memoryStorage({ [PROFILE_KEY]: junk, [BEST_KEY]: 'lots', daily: 'never' });
      expect(() => adapter.toRecords(storage)).not.toThrow();
      expect(adapter.resumeUnit!(storage)).toBe('march');
      adapter.absorb(storage, stamp([unitRecord('river', { status: 2, best: 700, better: 'high' })]));
      expect(unitsOf(storage).river).toMatchObject({ status: 2, best: 700 });
      expect(storage.get(BEST_KEY, 0)).toBe(700);
    }
    expect(adapter.toRecords(memoryStorage({ [PROFILE_KEY]: { cleared: ['moon', 'bamboo'], best: { bamboo: -4 } } }))).toEqual([unitRecord('bamboo', { status: 2 })]);
  });
});

describe('Pocket Survivor: "continue" in the game itself', () => {
  it('a second device that absorbed the account has the same camp: the same battlegrounds open and cleared, the same bests', () => {
    const first = memoryStorage(middle()), second = memoryStorage();
    adapter.absorb(second, stamp(adapter.toRecords(first)));
    const a = profileOf(middle());
    const { debug, controller } = mount(second);
    expect(debug.screen).toBe('camp');
    expect(debug.profile.stages.slice().sort()).toEqual(a.stages.slice().sort()); // what the camp list draws from
    expect(debug.profile.cleared).toEqual(a.cleared); expect(debug.profile.best).toEqual(a.best);
    debug.start(ENTRIES.indexOf('fortress')); expect(debug.screen).toBe('camp'); // still locked, as on the first device
    debug.start(ENTRIES.indexOf('camp')); expect(debug.screen).toBe('run'); // open here because it was opened there
    expect((debug.state as unknown as { stage: string }).stage).toBe('camp');
    controller.destroy();
    expect(second.get(BEST_KEY, 0)).toBe(middle()[BEST_KEY]);
  });

  it('with the save keys synced as well (the usual case) the camp opens on the same battleground with the same general, jade and talents', () => {
    const second = memoryStorage(middle()); // the newest keys are written first …
    adapter.absorb(second, stamp(adapter.toRecords(memoryStorage(middle())))); // … then the records: nothing to raise
    expect(second.writes).toEqual([]);
    const { debug, controller } = mount(second);
    expect(debug.selected).toBe('river'); expect(debug.profile).toEqual(profileOf(middle()));
    controller.destroy();
  });

  it('the profile is read when the game mounts, not when the module loads', () => {
    const storage = memoryStorage();
    mount(storage).controller.destroy(); // a first mount of a new player
    adapter.absorb(storage, stamp(adapter.toRecords(memoryStorage(full()))));
    const { debug, controller } = mount(storage);
    expect([...debug.profile.cleared].sort()).toEqual([...STAGE_IDS].sort());
    debug.start(ENTRIES.indexOf('fortress')); expect(debug.screen).toBe('run');
    controller.destroy();
  });

  it('playing on after absorbing behaves like any save: the next run banks on top, and the daily still counts', () => {
    const storage = memoryStorage();
    adapter.absorb(storage, stamp(adapter.toRecords(memoryStorage(middle()))));
    const before = readProfile(storage.get(PROFILE_KEY, null));
    const keys = played([['river', 'clear'], ['daily', 'lose']], storage), after = profileOf(keys);
    expect(after.cleared).toEqual(['bamboo', 'river']); expect(after.totals.runs).toBe(before.totals.runs + 2); expect(after.totals.finals).toBe(before.totals.finals + 1);
    expect(after.jade).toBeGreaterThan(0);
    expect((keys.daily as { lastKey: string; played: number }).lastKey).toBe(dailyKey());
    expect(STAGE_CHAIN.every((id) => STAGES[id])).toBe(true);
  }, 120_000);

  it('has no reset control of its own to wire (resetProgress is never called)', () => {
    const reset = vi.fn(), { debug, controller } = mount(memoryStorage(middle()), { resetProgress: reset });
    debug.start(0); debug.advance(5, true); debug.camp(); controller.restart(); controller.destroy();
    expect(reset).not.toHaveBeenCalled();
  });
});
