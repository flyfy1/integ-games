import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameServices } from '../src/core/game-types';
import { unitRecord, type ProgressRecord } from '../src/core/progress';
import game from '../src/games/tank-brawl-opus';
import { botLevels, earnedHats, emptyCareer, recordCoopRun, recordSoloMatch, recordTourStop, validCareer, type Career } from '../src/games/tank-brawl-opus/career';
import adapter from '../src/games/tank-brawl-opus/progress-adapter';
import { TOUR, tourUnlocked } from '../src/games/tank-brawl-opus/tour';
import { adapterContract, memoryStorage, type MemoryStorage } from './fixtures/adapter-contract';

const stamp = (records: ProgressRecord[]) => records.map((record) => ({ ...record, updatedAt: 5000, firstClearedAt: record.status === 2 ? 4000 : 0, plays: record.status === 2 ? Math.max(1, record.plays) : record.plays }));
/** Careers as the game's own recording functions leave them. */
const tour = (stars: number[], from: Career = emptyCareer()) => stars.reduce((career, count, stop) => recordTourStop(career, stop, count).career, from);
const early = recordSoloMatch(tour([3, 1]), 0, true, 370).career;
let middle = tour([3, 2, 1, 3, 2]);
for (const [skill, won, score] of [[0, true, 370], [0, true, 300], [1, true, 640], [2, false, 200], [2, true, 990]] as const) middle = recordSoloMatch(middle, skill, won, score).career;
middle = recordCoopRun(recordCoopRun(middle, 4, 2100).career, 7, 5300).career;
let full = tour(Array(TOUR.length).fill(3));
for (let skill = 0; skill < 4; skill++) full = recordSoloMatch(full, skill, true, 500 * (skill + 1)).career;
full = recordCoopRun(full, 14, 20500).career;
const settings = (more: Record<string, unknown> = {}) => ({ mode: 'tour', players: 1, skill: 0, arena: 'shuffle', target: 3, hat: 'none', stop: 0, ...more });

adapterContract('Tank Brawl', adapter, {
  saveKeys: ['career', 'settings'],
  samples: [
    { name: 'a new player', keys: {} },
    { name: 'a couch pair who only play versus', keys: { settings: settings({ mode: 'versus', players: 2 }), career: { ...emptyCareer(), matches: 6 } } },
    { name: 'two stops and one bot in', keys: { settings: settings({ stop: 2 }), career: early } },
    { name: 'mid-tour, three bots beaten, co-op records', keys: { settings: settings({ stop: 5, mode: 'coop', hat: 'cowboy' }), career: middle } },
    { name: 'everything won', keys: { settings: settings({ stop: 11, skill: 3, hat: 'party' }), career: full } }
  ]
});

function drive(storage: MemoryStorage, extra: Partial<GameServices> = {}) {
  let queued: FrameRequestCallback | undefined, now = 0, seed = 5;
  globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) => { queued = callback; return 1; }) as typeof requestAnimationFrame;
  const services: GameServices = { storage, sound: { muted: true, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() }, random: () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 2 ** 32; }, reportScore: vi.fn(), reportComplete: vi.fn(), isReducedMotion: true, ...extra };
  const controller = game.mount(document.createElement('div'), services);
  type Node = { number: string; stars: number; locked: boolean };
  type Handle = { state(): { screen: string; settings: { stop: number; mode: string; hat: string }; career: Career; tourStop: number }; overlay(): { kind: string; cursor: number; nodes: Node[]; record?: string; subtitle?: string } };
  const handle = (globalThis as unknown as { __tankBrawl: Handle }).__tankBrawl;
  const frames = (count: number) => { for (let i = 0; i < count; i++) { now += 1000 / 60; queued!(now); } };
  const press = async (code: string) => { dispatchEvent(new KeyboardEvent('keydown', { code })); frames(1); await Promise.resolve(); dispatchEvent(new KeyboardEvent('keyup', { code })); frames(1); await Promise.resolve(); frames(1); };
  const until = (screen: string, limit = 60 * 400) => { let count = 0; while (handle.state().screen !== screen && count++ < limit) frames(1); expect(handle.state().screen).toBe(screen); };
  return { handle, frames, press, until, finish: () => controller.destroy() };
}
const raf = globalThis.requestAnimationFrame;
afterEach(() => { globalThis.requestAnimationFrame = raf; });

describe('Tank Brawl adapter', () => {
  it('reports tour stops with their stars, the stop the map stands on, beaten bots with their wins, and the four bests', () => {
    const storage = memoryStorage({ settings: settings({ stop: 5 }), career: middle });
    expect(middle).toMatchObject({ tour: [3, 2, 1, 3, 2, 0, 0, 0, 0, 0, 0, 0], botWins: [2, 1, 1, 0], bestStreak: 3, streak: 1, soloBest: 990, bestWave: 7, bestScore: 5300, matches: 12 });
    expect(adapter.toRecords(storage)).toEqual([
      unitRecord('tour-1', { stars: 3 }), unitRecord('tour-2', { stars: 2 }), unitRecord('tour-3', { stars: 1 }), unitRecord('tour-4', { stars: 3 }), unitRecord('tour-5', { stars: 2 }), unitRecord('tour-6', { status: 0 }),
      unitRecord('bot-easy', { plays: 2 }), unitRecord('bot-normal', { plays: 1 }), unitRecord('bot-hard', { plays: 1 }),
      unitRecord('solo', { kind: 'mode', status: 1, best: 990, better: 'high' }), unitRecord('streak', { kind: 'mode', status: 1, best: 3, better: 'high' }),
      unitRecord('coop', { kind: 'mode', status: 1, best: 7, better: 'high' }), unitRecord('coop-score', { kind: 'mode', status: 1, best: 5300, better: 'high' })
    ]);
    expect(adapter.deviceKeys).toBeUndefined();
  });

  it('resumeUnit is the stop the tour map opens on; nothing for someone who never toured', () => {
    expect(adapter.resumeUnit!(memoryStorage())).toBeUndefined();
    expect(adapter.resumeUnit!(memoryStorage({ settings: settings({ mode: 'versus' }), career: { ...emptyCareer(), matches: 3 } }))).toBeUndefined();
    expect(adapter.resumeUnit!(memoryStorage({ settings: settings() }))).toBe('tour-1');
    expect(adapter.resumeUnit!(memoryStorage({ settings: settings({ stop: 5 }), career: middle }))).toBe('tour-6');
    expect(adapter.resumeUnit!(memoryStorage({ settings: settings({ stop: 9 }), career: middle }))).toBe('tour-1'); // a locked stop: the map falls back to stop 1
    expect(adapter.resumeUnit!(memoryStorage({ settings: settings({ stop: 1, mode: 'versus' }), career: middle }))).toBe('tour-2'); // replaying an old stop
    expect(adapter.resumeUnit!(memoryStorage({ settings: settings({ stop: 11 }), career: full }))).toBe('tour-12');
  });

  it('a better remote raises the career: stars, bot wins and bests go up, stops and the Boss unlock, hats follow; counters and settings stay', () => {
    const mine = recordSoloMatch(tour([1]), 0, false, 120).career; // one stop, one lost bot match
    const storage = memoryStorage({ settings: settings({ stop: 1, hat: 'cap', arena: 'rink' }), career: mine });
    adapter.absorb(storage, stamp([
      unitRecord('tour-1', { stars: 3 }), unitRecord('tour-2', { stars: 2 }), unitRecord('tour-3', { stars: 0 }), unitRecord('tour-5', { status: 1, stars: 3 }),
      unitRecord('bot-hard', { plays: 4 }), unitRecord('solo', { kind: 'mode', status: 1, best: 800 }), unitRecord('streak', { kind: 'mode', status: 1, best: 6 }), unitRecord('coop', { kind: 'mode', status: 1, best: 9 }), unitRecord('coop-score', { kind: 'mode', status: 1, best: 7000 })
    ]));
    const career = validCareer(storage.get('career', null));
    expect(career).toEqual({ ...mine, tour: [3, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0], botWins: [0, 0, 4, 0], soloBest: 800, bestStreak: 6, bestWave: 9, bestScore: 7000 }); // a clear with no stars is one star; "started" is nothing
    expect(career).toMatchObject({ matches: 2, streak: 0, board: [] });
    expect([0, 1, 2, 3, 4].map((stop) => tourUnlocked(career.tour, stop))).toEqual([true, true, true, true, false]);
    expect(botLevels(career)).toBe(4); // Hard beaten: the Boss is on the ladder
    expect(earnedHats(career).map((hat) => hat.id)).toEqual(['none', 'cap', 'top', 'sun', 'grad', 'cowboy']);
    // the cursor stood on stop 2, the first stop not won here; it is won now, so the map opens on stop 4
    expect(storage.get('settings', null)).toEqual(settings({ stop: 3, hat: 'cap', arena: 'rink' }));
    expect(adapter.resumeUnit!(storage)).toBe('tour-4');
  });

  it('leaves the cursor alone when the player was replaying an earlier stop, and the settings key unwritten', () => {
    const storage = memoryStorage({ settings: settings({ stop: 0 }), career: tour([1, 1]) });
    adapter.absorb(storage, stamp([unitRecord('tour-3', { stars: 2 })]));
    expect(storage.writes).toEqual(['career']);
    expect(adapter.resumeUnit!(storage)).toBe('tour-1');
  });

  it('never lowers: fewer stars, fewer wins, lower bests write nothing; impossible values are clamped', () => {
    const keys = { settings: settings({ stop: 5 }), career: middle };
    const storage = memoryStorage(keys);
    adapter.absorb(storage, stamp([unitRecord('tour-1', { stars: 1 }), unitRecord('tour-6', { status: 1, stars: 3 }), unitRecord('bot-easy', { plays: 1 }), unitRecord('bot-boss', { status: 1, plays: 9 }), unitRecord('solo', { kind: 'mode', status: 1, best: 10 }), unitRecord('coop', { kind: 'mode', status: 1, best: 1, better: 'low' }), unitRecord('streak', { kind: 'level', status: 2, best: 50 })]));
    expect(Object.fromEntries(storage.values)).toEqual(keys); expect(storage.writes).toEqual([]);
    adapter.absorb(storage, stamp([unitRecord('tour-2', { stars: 99 }), unitRecord('bot-easy', { plays: 1e12 }), unitRecord('solo', { kind: 'mode', status: 1, best: 1e12 })]));
    const career = validCareer(storage.get('career', null));
    expect(career.tour[1]).toBe(3); expect(career.botWins[0]).toBe(1e9); expect(career.soloBest).toBe(1e9);
  });

  it('a first absorb on a device that never played counts as one match, so the Cap is there with the rest', () => {
    const storage = memoryStorage();
    adapter.absorb(storage, stamp(adapter.toRecords(memoryStorage({ career: early, settings: settings({ stop: 2 }) }))));
    const career = validCareer(storage.get('career', null));
    expect(career).toMatchObject({ tour: early.tour, botWins: [1, 0, 0, 0], matches: 1, soloBest: 370 });
    expect(storage.get('settings', null)).toEqual({ stop: 2 });
  });

  it('reads a real save: a tour stop played by the game itself, then absorbed by a second device', async () => {
    const first = memoryStorage({ settings: { mode: 'tour', players: 2, skill: 0, arena: 'shuffle', target: 3 } });
    const run = drive(first);
    await run.press('Space'); await run.press('Space');
    run.until('over');
    run.finish();
    const saved = first.get<Career | null>('career', null)!;
    expect(saved).toEqual(validCareer(saved)); // what the game writes is what its parser reads
    expect(saved.matches).toBe(1);
    const records = adapter.toRecords(first);
    expect(records.filter((record) => record.unit.startsWith('tour-'))).toEqual(saved.tour[0] > 0 ? [unitRecord('tour-1', { stars: saved.tour[0] }), unitRecord('tour-2', { status: 0 })] : [unitRecord('tour-1', { status: 0 })]);
    const second = memoryStorage();
    adapter.absorb(second, stamp(records));
    expect(validCareer(second.get('career', null)).tour).toEqual(saved.tour);
  });

  it('"continue" in the game itself: a second device that absorbed the account shows the same tour map and stands on the same next stop', async () => {
    const first = memoryStorage({ settings: settings({ stop: 5 }), career: middle });
    const second = memoryStorage({ settings: settings({ hat: 'none' }) }); // its own, newer settings: the cursor still follows
    adapter.absorb(second, stamp(adapter.toRecords(first)));
    const run = drive(second);
    expect(run.handle.state().career.tour).toEqual(middle.tour);
    expect(run.handle.state().settings.stop).toBe(5);
    expect(run.handle.overlay().record).toContain('11 / 36');
    await run.press('Space'); // START in tour mode opens the map
    const map = run.handle.overlay();
    expect(map.kind).toBe('tour'); expect(map.cursor).toBe(5);
    expect(map.nodes.map((node) => node.stars)).toEqual(middle.tour);
    expect(map.nodes.map((node) => node.locked)).toEqual([false, false, false, false, false, false, true, true, true, true, true, true]);
    await run.press('Space'); // PLAY
    expect(run.handle.state().tourStop).toBe(5);
    run.finish();
  });

  it('garbage in either key reads as a new player', () => {
    for (const junk of [null, 'x', 7, [], { tour: 'x', botWins: { 0: 9 }, soloBest: -4 }, { tour: [9, -1, 'a'], stop: 99 }]) {
      const storage = memoryStorage({ career: junk, settings: junk });
      expect(() => adapter.toRecords(storage)).not.toThrow();
      expect(adapter.resumeUnit!(storage)).toBe(Array.isArray((junk as { tour?: unknown })?.tour) ? 'tour-1' : undefined);
    }
    expect(adapter.toRecords(memoryStorage({ career: { tour: [9, -1, 'a'] } }))).toEqual([unitRecord('tour-1', { stars: 3 })]); // an older, shorter save: the rest is rebuilt as not won
  });
});
