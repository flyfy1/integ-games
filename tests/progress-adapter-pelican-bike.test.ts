import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameServices } from '../src/core/game-types';
import { LIMITS, fitToLimits, isUnit, unitRecord, utf8Bytes, type GameProgress, type ProgressRecord } from '../src/core/progress';
import { KEEPALIVE_BYTES, ProgressStore } from '../src/core/progress-sync';
import pelicanBike from '../src/games/pelican-bike';
import { encode, ghostKey, newRecorder, record, stageHash } from '../src/games/pelican-bike/ghost';
import { COASTS, LEVELS, ORDER, stormPar } from '../src/games/pelican-bike/levels';
import adapter, { fastestOf, stageTotals, stageUnit } from '../src/games/pelican-bike/progress-adapter';
import { readBook, resumeStage, stageOpen, stormOpen } from '../src/games/pelican-bike/save';
import { createSim, noInput, STEP, stepSim, type Sim, type StageBest } from '../src/games/pelican-bike/sim';
import { adapterContract, memoryStorage, type MemoryStorage } from './fixtures/adapter-contract';
import { flagRecord } from '../src/games/_shared/progress-kit';
import { FakeStorage } from './fixtures/progress-world';

const stamp = (records: ProgressRecord[]) => records.map((item) => ({ ...item, updatedAt: 5000, firstClearedAt: item.status === 2 ? 4000 : 0 }));
function services(storage: MemoryStorage, extra: Partial<GameServices> = {}): GameServices {
  return { storage, sound: { muted: true, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() }, random: () => 0.5, reportScore: vi.fn(), reportComplete: vi.fn(), isReducedMotion: true, ...extra };
}
type Handle = { state: string; sel: number; storm: boolean; stars: number; hiScore: number; bests: (StageBest | null)[]; stormBests: (StageBest | null)[]; legacyChain: boolean; open(id: number): boolean; stormOpen(id: number): boolean };
const raf = globalThis.requestAnimationFrame;
afterEach(() => { globalThis.requestAnimationFrame = raf; document.body.replaceChildren(); });

/** The game mounted on a storage, with its frame loop in the test's hands. */
function mount(storage: MemoryStorage, extra: Partial<GameServices> = {}) {
  let frame: FrameRequestCallback = () => undefined;
  globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) => { frame = callback; return 1; }) as typeof requestAnimationFrame;
  const host = document.createElement('div'); document.body.append(host);
  const controller = pelicanBike.mount(host, services(storage, extra));
  const root = host.firstElementChild as HTMLElement;
  let now = performance.now();
  const key = (code: string) => { for (const type of ['keydown', 'keyup']) window.dispatchEvent(new KeyboardEvent(type, { code, key: code === 'Space' ? ' ' : code, bubbles: true, cancelable: true })); };
  return {
    root, controller, key,
    handle: (root as unknown as { __pelican: Handle }).__pelican,
    sim: () => (root as unknown as { __sim: Sim }).__sim,
    tick(seconds: number) { for (let i = 0; i < Math.ceil(seconds / 0.04); i++) { now += 40; frame(now); } },
    close() { controller.destroy(); host.remove(); }
  };
}

type Ride = { id: number; storm?: boolean; time: number; fish: number; stars: number };
/**
 * Clear stages with the game's own code: open the game, pick the stage on the title screen, start it, put the
 * rider at the lighthouse with a given clock and catch, and let the game finish the stage and write its save
 * (bests, medals, ghost, high score). The game is reopened for every ride, as a player coming back would.
 */
function ride(storage: MemoryStorage, rides: Ride[], extra: Partial<GameServices> = {}) {
  for (const run of rides) {
    const game = mount(storage, extra), { handle } = game;
    if (handle.storm) game.key('KeyT');
    for (let guard = 0; handle.sel !== run.id && guard < 30; guard++) game.key(ORDER.indexOf(handle.sel) < ORDER.indexOf(run.id) ? 'ArrowRight' : 'ArrowLeft');
    expect(handle.sel, `stage ${run.id} can be picked`).toBe(run.id);
    if (run.storm) { game.key('KeyT'); expect(handle.storm, `storm remix of ${run.id} is open`).toBe(true); }
    game.key('Space');
    expect(handle.state).toBe('playing');
    const sim = game.sim();
    sim.time = run.time; sim.fishGot = run.fish; sim.starGot = run.stars; sim.P.x = sim.goal.x;
    game.tick(0.2);
    expect(handle.state).toBe('levelclear');
    game.close();
  }
}
const keysOf = (storage: MemoryStorage) => Object.fromEntries(storage.values) as Record<string, unknown>;
const saveFrom = (rides: Ride[]) => { const storage = memoryStorage(); ride(storage, rides); return keysOf(storage); };

const par = (id: number) => LEVELS[id].par;
// ---- Saves written by the game itself.
const FIRST = saveFrom([{ id: 0, time: 71.3, fish: 12, stars: 1 }]);
const MIDDLE = saveFrom([
  { id: 0, time: par(0) - 2.5, fish: stageTotals(0).fish, stars: 3 }, { id: 4, time: par(4) + 9, fish: 20, stars: 2 }, { id: 5, time: par(5) - 0.5, fish: 5, stars: 0 },
  { id: 1, time: 80, fish: stageTotals(1).fishMedal, stars: 1 }, { id: 0, storm: true, time: stormPar(0) + 4, fish: 30, stars: 3 }, { id: 4, time: par(4) + 20, fish: 31, stars: 1 }
]);
const FULL = saveFrom([
  ...ORDER.map((id) => ({ id, time: par(id) - 3, fish: stageTotals(id).fish, stars: 3 })),
  ...ORDER.map((id) => ({ id, storm: true, time: stormPar(id) - 1, fish: stageTotals(id).fish, stars: 3 }))
]);
// ---- Saves of older versions, which the game still accepts: before the coasts (four stages, no `legacyChain`),
// and before medals (a best was a time and a catch).
const BEFORE_COASTS = { hiscore: 4200, stages: [{ time: 31.2, fish: 40, stars: 3, medals: 7 }, { time: 62.5, fish: 18, stars: 1, medals: 0 }] };
const BEFORE_MEDALS = { hiscore: 900, stages: [{ time: 44.4, fish: 21 }, null, 'x'] };

adapterContract('Pelican Pedal', adapter, {
  saveKeys: ['stages', 'storm', 'hiscore'],
  samples: [
    { name: 'a new player', keys: {} },
    { name: 'a first slow clear', keys: FIRST },
    { name: 'a save from before the coasts', keys: BEFORE_COASTS },
    { name: 'a save from before medals', keys: BEFORE_MEDALS },
    { name: 'a coast and a bit, one storm remix', keys: MIDDLE },
    { name: 'everything cleared with every medal', keys: FULL }
  ]
});

describe('Pelican Pedal: the saves the game writes', () => {
  it('the captured saves are what the game\'s own finish line stores', () => {
    expect(FIRST).toMatchObject({ legacyChain: false, stages: [{ time: 71.3, fish: 12, stars: 1, medals: 0 }, ...Array(11).fill(null)] });
    expect(typeof FIRST.hiscore).toBe('number');
    expect(Object.keys(FIRST).sort()).toEqual(['cues', 'ghost:0', 'hiscore', 'legacyChain', 'stages']);
    const stages = MIDDLE.stages as (StageBest | null)[], storm = MIDDLE.storm as (StageBest | null)[];
    expect(stages[0]).toEqual({ time: par(0) - 2.5, fish: stageTotals(0).fish, stars: 3, medals: 7 });
    expect(stages[4]).toEqual({ time: par(4) + 9, fish: 31, stars: 2, medals: 0 }); // two rides: the best of each
    expect(stages[5]).toEqual({ time: par(5) - 0.5, fish: 5, stars: 0, medals: 1 });
    expect(stages[1]).toEqual({ time: 80, fish: stageTotals(1).fishMedal, stars: 1, medals: 4 });
    expect(storm[0]).toEqual({ time: stormPar(0) + 4, fish: 30, stars: 3, medals: 2 });
    expect((FULL.stages as StageBest[]).every((best) => best.medals === 7) && (FULL.storm as StageBest[]).every((best) => best.medals === 7)).toBe(true);
    expect(Object.keys(FULL).filter((name) => name.startsWith('ghost:')).length).toBe(24);
  });
  it('every stage has a fixed id that works as a unit, and the adapter counts a stage as the simulation does', () => {
    const ids = LEVELS.map((level) => level.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) { expect(isUnit(`storm-${id}:fish`), id).toBe(true); expect(id.startsWith('storm-') || id.includes(':') || id === 'score' || id === 'old-chain').toBe(false); }
    // The first four are the original stages; these names are in players' accounts and must not change.
    expect(ids).toEqual(['dawn-beach', 'sunset-cliffs', 'moonlit-bay', 'stormlight-reef', 'breezy-dunes', 'rolling-tide', 'rickety-wharf', 'gull-raid', 'tidepool-terraces', 'spring-tide', 'gale-point', 'the-last-gull']);
    LEVELS.forEach((_level, id) => {
      for (const storm of [false, true]) { const sim = createSim(id, 0, { storm }); expect(stageTotals(id)).toEqual({ fish: sim.fishTot, stars: sim.starTot, fishMedal: Math.ceil(sim.fishTot * 0.9) }); }
      expect(fastestOf(id)).toBeLessThan(stormPar(id) / 1.2); // well under any time that earns even the storm par medal
    });
  });
});

describe('Pelican Pedal adapter', () => {
  it('reports each cleared stage with its time (lower is better) and stars, the catch and the par medal beside it, the best score and the old chain', () => {
    const storage = memoryStorage({
      stages: [{ time: 38.5, fish: 50, stars: 3, medals: 3 }, null, null, null, { time: 60.1, fish: stageTotals(4).fishMedal, stars: 2, medals: 4 }],
      storm: [{ time: 33, fish: 9, stars: 0, medals: 1 }], hiscore: 5120, legacyChain: true, look: { hat: 'straw', paint: 'red', trail: 'none' }, 'ghost:0': { v: 1 }
    });
    expect(adapter.toRecords(storage)).toEqual([
      unitRecord('dawn-beach', { stars: 3, best: 38.5, better: 'low' }), flagRecord('dawn-beach:fish', { status: 1, best: 50, better: 'high' }), flagRecord('dawn-beach:par'),
      unitRecord('breezy-dunes', { stars: 2, best: 60.1, better: 'low' }), flagRecord('breezy-dunes:fish', { status: 2, best: stageTotals(4).fishMedal, better: 'high' }),
      unitRecord('storm-dawn-beach', { stars: 0, best: 33, better: 'low' }), flagRecord('storm-dawn-beach:fish', { status: 1, best: 9, better: 'high' }), flagRecord('storm-dawn-beach:par'),
      unitRecord('score', { kind: 'mode', status: 1, best: 5120, better: 'high' }), unitRecord('old-chain', { kind: 'mode' }) // decided: yes
    ]);
    expect(adapter.progressKeys).toEqual(['stages', 'storm', 'hiscore']);
    expect(adapter.deviceKeys).toEqual(['legacyChain', 'cues', ...LEVELS.flatMap((_, id) => [`ghost:${id}`, `ghost:s${id}`])]);
    expect(adapter.toRecords(memoryStorage({ ...BEFORE_MEDALS }))).toEqual([
      unitRecord('dawn-beach', { stars: 0, best: 44.4, better: 'low' }), flagRecord('dawn-beach:fish', { status: 1, best: 21, better: 'high' }), unitRecord('score', { kind: 'mode', status: 1, best: 900, better: 'high' })
    ]);
  });

  it('a better remote raises the save: time, stars, catch and medals as a ride would have left them; the look and the ghosts are untouched', () => {
    const mine = { stages: [{ time: 55, fish: 10, stars: 1, medals: 0 }], hiscore: 800, legacyChain: false, look: { hat: 'cap', paint: 'sunset', trail: 'none' }, 'ghost:0': { v: 1, h: 'x', time: 55, d: '1,2,0', sp: [] } };
    const storage = memoryStorage(mine);
    adapter.absorb(storage, stamp([
      unitRecord('dawn-beach', { stars: 3, best: 37.9, better: 'low' }), flagRecord('dawn-beach:fish', { status: 2, best: stageTotals(0).fish, better: 'high' }), flagRecord('dawn-beach:par'),
      unitRecord('breezy-dunes', { stars: 2, best: 66.6, better: 'low' }), flagRecord('breezy-dunes:fish', { status: 1, best: 17, better: 'high' }),
      unitRecord('rolling-tide', { status: 1, stars: 3, best: 20, better: 'low' }), // started is not cleared
      unitRecord('score', { kind: 'mode', status: 1, best: 6400, better: 'high' })
    ]));
    const stages = [{ time: 37.9, fish: stageTotals(0).fish, stars: 3, medals: 7 }, null, null, null, { time: 66.6, fish: 17, stars: 2, medals: 0 }, ...Array(7).fill(null)];
    expect(keysOf(storage)).toEqual({ ...mine, stages, hiscore: 6400 });
    expect(storage.writes.sort()).toEqual(['hiscore', 'stages']);
    // Unlocks follow, by the game's own rules.
    const bests = readBook(storage, 'stages');
    expect(ORDER.filter((id) => stageOpen(id, bests, false))).toEqual([0, 4, 5]);
    expect(resumeStage(bests, false)).toBe(5);
    expect(adapter.resumeUnit!(storage)).toBe('rolling-tide');
    expect(stormOpen(0, bests)).toBe(false);
  });

  it('a worse remote writes nothing', () => {
    const storage = memoryStorage(MIDDLE);
    adapter.absorb(storage, stamp([
      unitRecord('dawn-beach', { stars: 1, best: 90, better: 'low' }), flagRecord('dawn-beach:fish', { status: 1, best: 2, better: 'high' }),
      unitRecord('breezy-dunes', { stars: 2, best: par(4) + 9, better: 'low' }), unitRecord('storm-dawn-beach', { stars: 0, best: 300, better: 'low' }),
      unitRecord('rolling-tide', { stars: 0 }), // cleared, no time told: the save's own is better
      unitRecord('score', { kind: 'mode', status: 1, best: 3, better: 'high' })
    ]));
    expect(storage.writes).toEqual([]);
    expect(keysOf(storage)).toEqual(MIDDLE);
  });

  it('clamps what the game cannot produce, and leaves out what does not belong together', () => {
    const storage = memoryStorage({ legacyChain: false });
    adapter.absorb(storage, stamp([
      unitRecord('dawn-beach', { stars: 99, best: 0.5, better: 'low' }), flagRecord('dawn-beach:fish', { status: 1, best: 1e9, better: 'high' }),
      unitRecord('breezy-dunes', { stars: 1 }), // cleared, nothing more known
      unitRecord('rolling-tide', { stars: 2, best: 50, better: 'high' }), flagRecord('rolling-tide:par'), // the wrong direction is no time; the medal still is one
      unitRecord('storm-sunset-cliffs', { stars: 3, best: 30, better: 'low' }), // a storm remix whose coast is not finished
      flagRecord('gull-raid:par'), flagRecord('gull-raid:fish', { status: 2, best: 40, better: 'high' }), // medals of a stage nobody cleared
      unitRecord('no-such-stage', { stars: 3, best: 10, better: 'low' }), unitRecord('score', { kind: 'mode', status: 1, best: 1e12, better: 'high' })
    ]));
    const stages = readBook(storage, 'stages');
    expect(stages[0]).toEqual({ time: fastestOf(0), fish: stageTotals(0).fish, stars: 3, medals: 6 }); // no par medal without its record
    expect(stages[4]).toEqual({ time: 999.9, fish: 0, stars: 1, medals: 0 });
    expect(stages[5]).toEqual({ time: par(5), fish: 0, stars: 2, medals: 1 });
    expect(stages.filter(Boolean).length).toBe(3);
    expect(storage.values.has('storm')).toBe(false);
    expect(storage.get('hiscore', 0)).toBe(1e6);
    for (const item of adapter.toRecords(storage)) expect(item.unit.startsWith('gull-raid')).toBe(false);
    // The storm remix arrives once its coast does.
    adapter.absorb(storage, stamp([unitRecord('storm-dawn-beach', { stars: 3, best: 30, better: 'low' })]));
    expect(readBook(storage, 'storm')[0]).toEqual({ time: 30, fish: 0, stars: 3, medals: 2 });
  });

  it('resumeUnit is the stage the title screen opens on: a new player, the middle, everything cleared', () => {
    expect(adapter.resumeUnit!(memoryStorage())).toBe('dawn-beach');
    expect(adapter.resumeUnit!(memoryStorage(FIRST))).toBe('breezy-dunes');
    expect(adapter.resumeUnit!(memoryStorage(MIDDLE))).toBe('rickety-wharf');
    expect(adapter.resumeUnit!(memoryStorage(FULL))).toBe('the-last-gull');
    expect(adapter.resumeUnit!(memoryStorage(BEFORE_COASTS))).toBe('breezy-dunes'); // the game will call this save an old one
    for (const keys of [{}, FIRST, MIDDLE, FULL, BEFORE_COASTS]) {
      const storage = memoryStorage(keys), game = mount(storage);
      expect(stageUnit(game.handle.sel, false)).toBe(adapter.resumeUnit!(storage));
      game.close();
    }
  });
});

describe('Pelican Pedal: the old stage chain is this device\'s decision, and no device loses a stage over it', () => {
  it('a new device given an ordinary account decides "no" itself, so the account\'s stages are not taken for an old save', () => {
    // As the sync does it: the account's newest keys are written first, then the adapter is given the records.
    const second = memoryStorage({ stages: MIDDLE.stages, storm: MIDDLE.storm, hiscore: MIDDLE.hiscore });
    adapter.absorb(second, stamp(adapter.toRecords(memoryStorage(MIDDLE))));
    expect(second.writes).toEqual(['legacyChain']);
    expect(second.get('legacyChain', null)).toBe(false);
    const game = mount(second);
    expect(game.handle.legacyChain).toBe(false);
    expect(game.handle.open(2)).toBe(false); // Moonlit Bay waits for its coast, as on the first device
    game.close();
    expect(adapter.toRecords(second)).toContainEqual(unitRecord('old-chain', { kind: 'mode', status: 1 })); // decided: no
  });
  it('an account that has the old chain keeps it on every device, also on one that had already said "no"', () => {
    const first = memoryStorage(BEFORE_COASTS);
    mount(first).close(); // the game marks the old save
    expect(first.get('legacyChain', null)).toBe(true);
    const records = stamp(adapter.toRecords(first));
    expect(records.map((item) => item.unit)).toContain('old-chain');
    for (const keys of [{}, { legacyChain: false }, FIRST, { stages: BEFORE_COASTS.stages }]) {
      const second = memoryStorage(keys);
      adapter.absorb(second, records);
      expect(second.get('legacyChain', null)).toBe(true);
      const game = mount(second);
      expect(game.handle.open(2)).toBe(true); // stage 3 of the old chain, open on the first device, is open here
      expect(ORDER.filter((id) => game.handle.open(id))).toEqual(ORDER.filter((id) => stageOpen(id, readBook(first, 'stages'), true)));
      game.close();
    }
  });
  it('clears that only the old chain can explain turn it on, even when the flag itself never arrived', () => {
    const second = memoryStorage({ legacyChain: false });
    adapter.absorb(second, stamp(adapter.toRecords(memoryStorage(BEFORE_COASTS)))); // that save was never opened by this version: no 'old-chain' record
    expect(second.get('legacyChain', null)).toBe(true);
    const decidedNo = memoryStorage({ stages: BEFORE_COASTS.stages }); // the same clears, arriving in an account whose devices said "no"
    adapter.absorb(decidedNo, stamp([...adapter.toRecords(memoryStorage(BEFORE_COASTS)), unitRecord('old-chain', { kind: 'mode', status: 1 })]));
    expect(decidedNo.get('legacyChain', null)).toBe(true);
    // A device with an old save that has not decided, in an account that has not either, decides at mount, as before.
    const untouched = memoryStorage(BEFORE_COASTS);
    adapter.absorb(untouched, stamp(adapter.toRecords(untouched)));
    expect(untouched.writes).toEqual([]);
    const game = mount(untouched);
    expect(game.handle.legacyChain).toBe(true);
    game.close();
  });
});

describe('Pelican Pedal: "continue" in the game itself', () => {
  it('a second device that absorbed the account opens on the same stage with the same stages open, stars, medals and best score', () => {
    for (const keys of [FIRST, MIDDLE, FULL]) {
      const firstStorage = memoryStorage(keys), first = mount(firstStorage);
      const want = { sel: first.handle.sel, open: ORDER.filter((id) => first.handle.open(id)), storm: ORDER.filter((id) => first.handle.stormOpen(id)), stars: first.handle.stars, bests: JSON.stringify(first.handle.bests), stormBests: JSON.stringify(first.handle.stormBests), hiScore: first.handle.hiScore };
      first.close();
      const secondStorage = memoryStorage({ look: { hat: 'cap', paint: 'red', trail: 'none' } });
      adapter.absorb(secondStorage, stamp(adapter.toRecords(firstStorage)));
      const second = mount(secondStorage), { handle } = second;
      expect({ sel: handle.sel, open: ORDER.filter((id) => handle.open(id)), storm: ORDER.filter((id) => handle.stormOpen(id)), stars: handle.stars, bests: JSON.stringify(handle.bests), stormBests: JSON.stringify(handle.stormBests), hiScore: handle.hiScore }).toEqual(want);
      expect(second.root.dataset.state ?? 'title').toBe('title');
      second.tick(0.1);
      expect(second.root.dataset.pelicanStage).toBe(String(want.sel + 1));
      // and the start button starts that stage
      second.key('Space');
      expect(handle.state).toBe('playing'); expect(second.sim().lv).toBe(want.sel);
      second.close();
    }
  });
  it('tells the shell the whole game is complete only when every stage is cleared, not after stage one', () => {
    const complete = vi.fn(), storage = memoryStorage();
    const clear = (id: number) => ride(storage, [{ id, time: par(id) - 3, fish: 0, stars: 0 }], { reportComplete: complete });
    clear(0);
    expect(complete).toHaveBeenLastCalledWith(1 / 12);
    for (const id of ORDER.slice(1)) clear(id);
    expect(complete.mock.calls.map(([value]) => Math.round(value * 12))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(complete.mock.calls.filter(([value]) => value === 1).length).toBe(1);
    expect(complete).toHaveBeenLastCalledWith(1);
  });
  it('reads its save when it is mounted, not when the module is loaded', () => {
    const storage = memoryStorage();
    mount(storage).close();
    adapter.absorb(storage, stamp(adapter.toRecords(memoryStorage(MIDDLE))));
    const game = mount(storage);
    expect(game.handle.sel).toBe(COASTS[1].stages[1]);
    game.close();
  });
});

describe('Pelican Pedal: ghosts stay on the device, so a push stays small', () => {
  /**
   * A ghost as the game records one: the real simulation ridden for `seconds`, sampled and packed by ghost.ts.
   * The rider hops and sprints along the stage and turns round short of the lighthouse, so the ride lasts the
   * whole time and is in motion throughout (the costly case: a rider standing still packs to almost nothing).
   */
  function ghostOf(id: number, storm: boolean, seconds: number) {
    const sim = createSim(id, 0, { storm }), rec = newRecorder(), input = { ...noInput(), right: true };
    for (let i = 0; i < seconds / STEP; i++) {
      if (sim.P.x > sim.goal.x - 900) { input.right = false; input.left = true; } else if (sim.P.x < 200) { input.right = true; input.left = false; }
      input.jump = i % 90 < 30; input.jumpPressed = i % 90 === 0; input.turbo = i % 400 < 150;
      stepSim(sim, input, STEP);
      record(rec, sim.time, sim.P);
    }
    return encode(rec, stageHash(id, storm), seconds);
  }
  const asGame = (keys: Record<string, unknown>): GameProgress => ({
    epoch: 0, updatedAt: 0, records: stamp(adapter.toRecords(memoryStorage(keys))),
    keys: Object.fromEntries(Object.entries(keys).filter(([name]) => !adapter.deviceKeys!.includes(name)).map(([name, value]) => [name, { t: 1000, v: JSON.stringify(value) }]))
  });

  it('every ghost key the game can write, for every stage and remix, is a device key', () => {
    for (let id = 0; id < LEVELS.length; id++) for (const storm of [false, true]) expect(adapter.deviceKeys, ghostKey(id, storm)).toContain(ghostKey(id, storm));
    expect(Object.keys(FULL).filter((name) => name.startsWith('ghost:')).every((name) => adapter.deviceKeys!.includes(name))).toBe(true);
  });
  it('a finished save with a ghost for every stage and remix (100 KB and more of rides) pushes a body a closing page can still send', () => {
    const keys: Record<string, unknown> = { ...FULL };
    let ghosts = 0;
    for (const id of ORDER) for (const storm of [false, true]) {
      const ghost = ghostOf(id, storm, par(id) * 2), bytes = utf8Bytes(JSON.stringify(ghost));
      keys[ghostKey(id, storm)] = ghost; ghosts += bytes;
    }
    expect(ghosts).toBeGreaterThan(100 * 1024); // the measurement means something: synced, this was the arcade's largest save
    const game = asGame(keys), fit = fitToLimits(game);
    expect(Object.keys(game.keys).some((name) => name.startsWith('ghost:'))).toBe(false);
    expect(fit.droppedKeys).toEqual([]); expect(fit.droppedRecords).toBe(0);
    expect(fit.game.records.length).toBe(24 * 3 + 2);
    const body = utf8Bytes(JSON.stringify(fit.game));
    expect(body).toBeLessThan(KEEPALIVE_BYTES / 2);
    if (process.env.PELICAN_DEBUG) console.log('ghost bytes', ghosts, 'push body', body);
  });
  it('through the store: ghosts are never in what is sent, a marathon ride included, and they are still on the device', () => {
    const local = new FakeStorage();
    const store = new ProgressStore({ storage: () => local, now: () => 5000 });
    store.setDeviceKeys('pelican-bike', adapter.deviceKeys);
    const storage = store.gameStorage('pelican-bike');
    for (const [name, value] of Object.entries(FULL)) storage.set(name, value);
    const marathon = ghostOf(3, false, 16 * 60);
    expect(utf8Bytes(JSON.stringify(marathon))).toBeGreaterThan(LIMITS.valueBytes);
    storage.set('ghost:3', marathon);
    const view = store.localGame('pelican-bike');
    expect(Object.keys(view.keys).sort()).toEqual(Object.keys(FULL).filter((name) => !adapter.deviceKeys!.includes(name)).sort());
    expect(fitToLimits(view).droppedKeys).toEqual([]);
    expect(storage.get<{ time: number } | null>('ghost:3', null)?.time).toBe(16 * 60);
    expect(storage.get('ghost:0', null)).toEqual(FULL['ghost:0']);
  });
});
