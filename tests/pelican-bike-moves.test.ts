import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { GameServices } from '../src/core/game-types';
import { actionsFor, gamepadProfiles, heldKeys } from '../src/games/_shared/gamepad-bridge';
import type { PadState } from '../src/games/_shared/gamepad-kit';
import pelicanBike from '../src/games/pelican-bike';
import { cueFor, readCues, type Move } from '../src/games/pelican-bike/cues';
import { decode, encode, newRecorder, poseAt, record, stageHash } from '../src/games/pelican-bike/ghost';
import { LEVELS } from '../src/games/pelican-bike/levels';
import adapter from '../src/games/pelican-bike/progress-adapter';
import { createSim, noInput, POUCH_FISH, STEP, stepSim, type Input, type Sim } from '../src/games/pelican-bike/sim';
import { PH, T } from '../src/games/pelican-bike/theme';
import { memoryStorage } from './fixtures/adapter-contract';
import baseline from './fixtures/pelican-bike-baseline.json';
import old from './fixtures/old-saves/pelican-bike.json';

function run(s: Sim, seconds: number, set: Partial<Input> = {}, press = false) {
  const inp: Input = { ...noInput(), ...set };
  for (let i = 0; i < Math.round(seconds / STEP); i++) { inp.jumpPressed = press && i === 0; stepSim(s, inp, STEP); }
}
const kinds = (s: Sim) => s.events.map((e) => e.k);
/** A rider in open air over flat ground (stage 1-1, before the first crate), flap already spent. */
function inAir(opts: { dive?: boolean; full?: boolean } = {}) {
  const s = createSim(0, 0, { dive: opts.dive ?? true });
  run(s, 0.3); s.events = [];
  Object.assign(s.P, { x: 300, y: 150, vx: 0, vy: 50, ground: false, coyote: 0, jumps: 2, burst: !!opts.full });
  return s;
}
const tileAt = (s: Sim, ch: string, solo = false) => {
  for (let c = 0; c < s.cols; c++) for (let r = 1; r < 13; r++) if (s.grid[r][c] === ch && (!solo || s.grid[r][c + 1] === ch) && s.grid[r - 1][c] === '.') return { r, c };
  throw new Error(ch);
};
function mount(keys: Record<string, unknown>) {
  const storage = memoryStorage();
  for (const [k, v] of Object.entries(keys)) storage.set(k, v as never);
  const set = vi.spyOn(storage, 'set');
  const services: GameServices = { storage, sound: { muted: true, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() }, random: () => 0.5, reportScore: vi.fn(), reportComplete: vi.fn(), isReducedMotion: true };
  const host = document.createElement('div'), controller = pelicanBike.mount(host, services);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const h = (host.firstElementChild as any).__pelican;
  return { h, set, close: () => controller.destroy() };
}

describe('pelican-bike: rides and saves from before the new moves', () => {
  it('replays 24 recorded clears (12 stages, 12 storm remixes) to the same finish and the same ghost, never using a new move', () => {
    expect(baseline.rides).toHaveLength(24);
    for (const ride of baseline.rides) {
      const s = createSim(ride.lv, 0, { storm: ride.storm, dive: true }), rec = newRecorder(), inp = noInput();
      let prev = false;
      for (const ch of ride.acts) {
        const a = Number(ch); inp.left = a >= 6; inp.right = a < 4; inp.jump = a % 2 === 1; inp.turbo = a === 2 || a === 3;
        for (let i = 0; i < 12 && !s.cleared; i++) { inp.jumpPressed = i === 0 && inp.jump && !prev; stepSim(s, inp, STEP); if (!s.cleared) record(rec, s.time, s.P); }
        prev = inp.jump;
      }
      const name = `${LEVELS[ride.lv].nameEn}${ride.storm ? ' storm' : ''}`;
      expect({ time: s.time, score: s.score, fish: s.fishGot, stars: s.starGot, hits: s.hits, cleared: s.cleared }, name).toEqual(ride.end);
      expect(createHash('sha256').update(encode(rec, stageHash(ride.lv, ride.storm), s.time).d).digest('hex'), name).toBe(ride.ghost);
      expect(kinds(s).filter((k) => k === 'burst' || k === 'dive'), name).toEqual([]);
    }
  });

  it('shows every old save as before: bests, medals, open stages, chain; its ghosts play the same', () => {
    for (const [name, was] of Object.entries(baseline.saves)) {
      const keys = (old.saves as unknown as Record<string, { keys: Record<string, unknown> }>)[name].keys;
      const { h, set, close } = mount(keys);
      expect({ sel: h.sel, stars: h.stars, hiScore: h.hiScore, bests: h.bests, stormBests: h.stormBests, legacyChain: h.legacyChain, open: LEVELS.map((_l, i) => h.open(i)), stormOpen: LEVELS.map((_l, i) => h.stormOpen(i)) }, name)
        .toEqual({ sel: was.sel, stars: was.stars, hiScore: was.hiScore, bests: was.bests, stormBests: was.stormBests, legacyChain: was.legacyChain, open: was.open, stormOpen: was.stormOpen });
      const ridden = was.bests.some(Boolean);
      expect(h.state, name).toBe(ridden ? 'title' : 'playing');
      expect(h.done, name).toEqual(ridden ? ['ride', 'jump', 'flap', 'glide', 'sprint'] : []);
      expect(set.mock.calls.map((c) => c[0]).filter((k) => k !== 'legacyChain'), name).toEqual([]);
      for (const [key, poses] of Object.entries(was.ghosts)) {
        const storm = key[6] === 's', lv = Number(key.slice(storm ? 7 : 6)), tr = decode(keys[key], stageHash(lv, storm))!;
        expect([0, 3.21, 9.87, 20.05, 999].map((t) => poseAt(tr, t)), `${name} ${key}`).toEqual(poses);
      }
      close();
    }
    expect(adapter.progressKeys).not.toContain('cues');
    expect(adapter.deviceKeys).toContain('cues');
  });
});

describe('pelican-bike: the pouch', () => {
  it('fills on the fourth fish in a row, empties on a hit', () => {
    const s = createSim(0);
    run(s, 6, { right: true });
    expect(s.fishGot).toBeGreaterThanOrEqual(POUCH_FISH);
    expect(s.P.burst).toBe(true);
    expect(kinds(s).filter((k) => k === 'pouch').length).toBe(1);
    const crab = s.enemies.find((e) => e.type === 'crab')!;
    Object.assign(s.P, { x: crab.x - 10, y: crab.y + crab.h - PH, vy: 0, ground: true, inv: 0 });
    run(s, STEP * 2);
    expect(s.hits).toBe(1);
    expect(s.P.burst).toBe(false);
  });

  it('is spent only by a press that had nothing left to do, and costs no energy', () => {
    const s = createSim(0);
    run(s, 0.3); s.P.burst = true;
    run(s, 0.25, { jump: true }, true); expect(s.P.burst).toBe(true); // hop
    run(s, 0.05); run(s, 0.1, { jump: true }, true); expect(s.P.burst).toBe(true); expect(s.P.jumps).toBe(2); // flap
    run(s, 0.05); const energy = s.P.stamina;
    run(s, STEP, { jump: true }, true); // pouch
    expect(s.P.burst).toBe(false);
    expect(s.P.vy).toBeLessThan(-580);
    expect(s.P.stamina).toBe(energy);
    run(s, 0.1); expect(s.P.vy).toBeLessThan(-420); // a tap is not cut short
  });

  it('leaves a press just before landing to the next hop', () => {
    const s = inAir({ full: true });
    s.P.y = 440 - PH - 12; s.P.vy = 200;
    run(s, STEP, { jump: true }, true); run(s, 0.1, { jump: true });
    expect(kinds(s)).toContain('jump');
    expect(s.P.burst).toBe(true);
  });
});

describe('pelican-bike: the dive', () => {
  it('needs learning, a fresh press and air under the wheels', () => {
    const never = inAir({ dive: false }), plain = inAir({ dive: false });
    run(never, 0.2, { down: true }); run(plain, 0.2);
    expect(never.P.y).toBe(plain.P.y);
    const s = createSim(0, 0, { dive: true });
    run(s, 0.3); run(s, 0.1, { down: true }); run(s, 0.3, { down: true, jump: true }, true); run(s, 0.2, { down: true });
    expect(kinds(s)).not.toContain('dive'); // carried up from the ground
    run(s, STEP); run(s, STEP, { down: true });
    expect(kinds(s)).toContain('dive');
    expect(s.P.vy).toBe(900);
  });

  it('smashes the crate below and goes on down, then keeps the wheels planted for a moment', () => {
    const s = inAir(), { r, c } = tileAt(s, 'B', true);
    Object.assign(s.P, { x: c * T + 20, y: r * T - PH - 90 });
    run(s, 0.3, { down: true });
    expect([s.grid[r][c], s.grid[r][c + 1]]).toEqual(['.', '.']);
    expect(kinds(s)).toEqual(expect.arrayContaining(['dive', 'crate', 'thud']));
    expect(s.P.y + PH).toBeGreaterThanOrEqual((r + 1) * T);
    const t = inAir(); run(t, STEP, { down: true }); while (t.P.diving) run(t, STEP);
    run(t, STEP, { jump: true }, true); expect(t.P.ground).toBe(true);
    run(t, 0.14, { jump: true }); expect(t.P.vy).toBeLessThan(-200);
  });

  it('stops on planks; down and jump together still slips through them', () => {
    const at = (s: Sim) => { const { r, c } = tileAt(s, '=', true); Object.assign(s.P, { x: c * T + 10, y: r * T - PH - 60 }); return r; };
    const s = inAir(), r = at(s);
    run(s, 0.3, { down: true }); expect(s.P.y + PH).toBe(r * T);
    const p = inAir(); at(p);
    run(p, 1.2, { down: true, jump: true });
    expect(kinds(p)).not.toContain('dive');
    expect(p.P.y + PH).toBeGreaterThan(r * T + 20);
  });

  it('bounces higher off a crab than a stomp, and a jellyfish still stings', () => {
    const hit = (dive: boolean) => {
      const s = inAir(), crab = s.enemies.find((e) => e.type === 'crab')!;
      Object.assign(s.P, { x: crab.x, y: crab.y - PH - 60, vy: 300 });
      for (let i = 0; i < 60 && !crab.dead; i++) run(s, STEP, { down: dive });
      expect(crab.dead).toBe(true);
      return s.P.vy;
    };
    expect(hit(true)).toBe(-620); expect(hit(false)).toBe(-390);
    const s = createSim(1, 0, { dive: true }), jelly = s.enemies.find((e) => e.type === 'jelly')!;
    Object.assign(jelly, { state: 'jump', y: 300, vy: 0 });
    Object.assign(s.P, { x: jelly.x, y: 300 - PH - 30, vy: 100, ground: false, coyote: 0, jumps: 2, inv: 0, wasDown: false });
    run(s, 0.1, { down: true });
    expect(s.hits).toBe(1); expect(s.P.diving).toBe(false);
  });

  it('a spring throws a diver much higher; a flap pulls out of a dive', () => {
    const top = (down: boolean) => {
      const s = createSim(1, 0, { dive: true }), sp = s.springs[0];
      Object.assign(s.P, { x: sp.x, y: sp.y - PH - 60, vy: 50, ground: false, coyote: 0, jumps: 2, wasDown: false });
      let y = 999; for (let i = 0; i < 120; i++) { run(s, STEP, { down }); if (kinds(s).includes('spring')) y = Math.min(y, s.P.y); }
      return y;
    };
    expect(top(true)).toBeLessThan(top(false) - 100);
    const s = inAir(); s.P.jumps = 1;
    run(s, 0.03, { down: true }); expect(s.P.diving).toBe(true);
    run(s, STEP, { jump: true }, true); expect(s.P.diving).toBe(false); expect(s.P.vy).toBeLessThan(-400);
  });
});

describe('pelican-bike: button pictures and the controller', () => {
  it('shows one move at a time, each until it has been done', () => {
    const done = new Set<Move>(), s = createSim(0);
    run(s, 0.2);
    expect(cueFor(s, done, 0)?.move).toBe('ride');
    done.add('ride'); expect(cueFor(s, done, 0)).toBeNull();
    s.P.burst = true; expect(cueFor(s, done, 0)).toEqual({ move: 'burst', press: 1 });
    const air = inAir({ full: true }); air.P.jumps = 1;
    expect(cueFor(air, done, 0.1)?.move).toBe('flap');
    air.P.jumps = 2; expect(cueFor(air, done, 0.1)).toEqual({ move: 'burst', press: 3 });
    done.add('burst').add('flap'); expect(cueFor(air, done, 0.4)?.move).toBe('glide');
    expect(readCues(memoryStorage(), true).has('sprint')).toBe(true);
    expect(readCues(memoryStorage(), false).size).toBe(0);
  });

  it('a stick has to be pushed well down to dive; the d-pad always works; other games are untouched', () => {
    const profile = gamepadProfiles['pelican-bike'];
    const down = (x: number, y: number, hy = 0, firm = true) => heldKeys(profile, { x, y, hx: 0, hy, rx: 0, ry: 0, buttons: [], justPressed: [], dirPressed: null, btn: false, pressed: false } as PadState, false, firm).has('ArrowDown');
    expect([down(0, 0.55), down(0, 0.75), down(0.75, 0.6), down(0.8, 0.6), down(0, 0.9), down(0.4, 0.9), down(0, 1, 1), down(0.7071, 0.7071, 1)]).toEqual([false, false, false, false, true, true, true, true]);
    expect(down(0, 0.55, 0, false)).toBe(true);
    expect(actionsFor('pelican-bike').some((a) => a.key === 'ArrowDown')).toBe(true);
  });
});
