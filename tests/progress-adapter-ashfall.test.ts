import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameController } from '../src/core/game-types';
import { LIMITS, unitRecord, utf8Bytes, type ProgressRecord } from '../src/core/progress';
import ashfall from '../src/games/ashfall';
import { loadRecords, medalFor, rushTargets, stageTargets } from '../src/games/ashfall/challenge.js';
import { createAshfall } from '../src/games/ashfall/game.js';
import { LEVELS } from '../src/games/ashfall/levels.js';
import { loadBest, loadProgress, loadResume } from '../src/games/ashfall/progress.js';
import adapter, { ACT_IDS, DIFFICULTY_IDS, STAGE_IDS, actStages } from '../src/games/ashfall/progress-adapter';
import { adapterContract, memoryStorage, type MemoryStorage } from './fixtures/adapter-contract';

/**
 * Ashfall's adapter. The saves below are not typed by hand: the game itself is mounted on a storage and driven
 * through its debug handle (the way tests/ashfall-campaign.test.ts and ashfall-challenge.test.ts do it), and
 * what it wrote is what the adapter is given.
 */
type State = Record<string, any>;
type Keys = Record<string, unknown>;
const stamp = (records: ProgressRecord[]) => records.map((record) => ({ ...record, updatedAt: 5000, firstClearedAt: record.status === 2 ? 4000 : 0 }));
const keysOf = (storage: MemoryStorage): Keys => JSON.parse(JSON.stringify(Object.fromEntries(storage.values)));

// ---------------------------------------------------------------------------------------------- driving the game
let frames: FrameRequestCallback[] = [];
const flush = () => { for (let i = 0; i < 4; i++) { const queue = frames; frames = []; queue.forEach((frame) => frame(performance.now())); } };
let controller: GameController | undefined;
function boot(storage: MemoryStorage, query = 'ashfall-level=1'): State {
  globalThis.requestAnimationFrame = ((frame: FrameRequestCallback) => frames.push(frame)) as typeof requestAnimationFrame;
  history.replaceState({}, '', `/play/ashfall?ashfall-debug&${query}`);
  const host = document.createElement('div'); document.body.append(host);
  controller = createAshfall(host, { storage, sound: { muted: true, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() }, random: () => 0.5, reportScore: vi.fn(), reportComplete: vi.fn(), isReducedMotion: true });
  const handle = (globalThis as any).__ashfall as State; handle.manual(true);
  return handle;
}
function quit() { controller?.destroy(); controller = undefined; document.body.replaceChildren(); frames = []; history.replaceState({}, '', '/'); }
/** Fell the guardian of the stage in play (the shot the game's own tests use). */
function slay(d: State) {
  d.warp(d.level.ARENA.trigger + 70); d.step(240); d.enemies.forEach((enemy: State) => { enemy.dead = true; });
  Object.assign(d.boss, { phase: 2, armor: 0, hp: 1, state: 'idle', cd: 100 });
  Object.assign(d.player, { x: d.boss.x - 160, y: d.boss.y, face: 1, ammo: 4, shootCd: 0, invuln: true });
  const challenge = d.challenge, mutator = challenge?.mutator;
  if (challenge) challenge.mutator = 'none'; // the finishing shot must land even in a no-shotgun replay
  d.press('shoot'); d.step(10);
  if (challenge) challenge.mutator = mutator;
  d.step(600);
}
const select = (control: string, value: string) => { const el = document.querySelector(`select[data-control=${control}]`) as HTMLSelectElement; el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); };
const click = (control: string) => (document.querySelector(`[data-control=${control}]`) as HTMLButtonElement).click();
const card = (id: number) => document.querySelector(`[data-level="${id}"]`)!.textContent ?? '';

/** A campaign run from `from`, clearing `count` stages; left at the forge interlude (or the final victory). */
function campaign(storage: MemoryStorage, from: number, count: number, query = ''): void {
  const d = boot(storage, `ashfall-level=${from}${query}`); d.start();
  for (let i = 0; i < count; i++) { d.g.score += 100; slay(d); if (i < count - 1) d.continue(); }
  quit();
}
/** Stage 4 on Hard: cleared in the campaign, then a time attack, a glass replay, and the boss rush of act 0. */
function challenges(storage: MemoryStorage): void {
  campaign(storage, 4, 1, '&difficulty=hard');
  const d = boot(storage, 'ashfall-level=4&difficulty=hard');
  select('mode', 'time'); click('start'); flush(); slay(d);
  click('menu'); select('mode', 'time'); select('mutator', 'glass'); click('start'); flush(); slay(d);
  click('menu'); select('mode', 'rush'); click('start'); flush();
  for (const _ of actStages(0)) { slay(d); flush(); }
  expect(d.g.mode).toBe('victory');
  quit();
}

const NEW: Keys = {};
const TWO_IN = (() => { const storage = memoryStorage(); campaign(storage, 1, 2); return keysOf(storage); })();
const CHALLENGER = (() => { const storage = memoryStorage({ 'ashfall-language': 'zh' }); challenges(storage); return keysOf(storage); })();
const LEGACY = { 'ashfall-level2': true, 'ashfall-progress-v2': { version: 2, cleared: [3, 99, '2'] } };
const WHOLE = (() => { const storage = memoryStorage(LEGACY); campaign(storage, 1, 20); campaign(storage, 18, 3); return keysOf(storage); })();
const EVERYTHING: Keys = (() => {
  const storage = memoryStorage();
  for (const d of DIFFICULTY_IDS) {
    storage.set(`ashfall-campaign-v3-${d}`, { version: 3, cleared: STAGE_IDS });
    storage.set(`ashfall-bests-v3-${d}`, Object.fromEntries(STAGE_IDS.map((id) => [id, 123456 + id])));
    storage.set(`ashfall-times-v1-${d}`, Object.fromEntries(STAGE_IDS.map((id) => [id, 61.5 + id])));
    storage.set(`ashfall-rush-v1-${d}`, Object.fromEntries(ACT_IDS.map((act) => [act, 140.2 + act])));
    storage.set(`ashfall-marks-v1-${d}`, Object.fromEntries(STAGE_IDS.map((id) => [id, ['glass', 'double', 'noshot']])));
  }
  return keysOf(storage);
})();

afterEach(() => { quit(); vi.clearAllMocks(); });

it('the saves used below are the game\'s own', () => {
  expect(TWO_IN['ashfall-campaign-v3-normal']).toEqual({ version: 3, cleared: [1, 2] });
  expect(TWO_IN['ashfall-resume-v3-normal']).toMatchObject({ version: 3, difficulty: 'normal', level: 3, start: 1 });
  expect(CHALLENGER['ashfall-campaign-v3-hard']).toEqual({ version: 3, cleared: [4] });
  expect(Object.keys(CHALLENGER['ashfall-times-v1-hard'] as object)).toEqual(['4']);
  expect(CHALLENGER['ashfall-marks-v1-hard']).toEqual({ 4: ['glass'] });
  expect(Object.keys(CHALLENGER['ashfall-rush-v1-hard'] as object)).toEqual(['0']);
  expect((WHOLE['ashfall-campaign-v3-normal'] as { cleared: number[] }).cleared.sort((a, b) => a - b)).toEqual(STAGE_IDS);
  expect(WHOLE['ashfall-resume-v3-normal']).toBeNull();
  const bests = WHOLE['ashfall-bests-v3-normal'] as Record<string, number>;
  expect(Object.keys(bests)).toHaveLength(20); expect(bests[1]).toBeGreaterThan(0); expect(bests[18]).toBeGreaterThan(0); expect(bests[2]).toBe(0);
});

adapterContract('Ashfall', adapter, {
  saveKeys: ['ashfall-campaign-v3-normal', 'ashfall-bests-v3-normal', 'ashfall-times-v1-normal', 'ashfall-rush-v1-normal', 'ashfall-marks-v1-normal', 'ashfall-campaign-v3-hard', 'ashfall-progress-v2'],
  samples: [
    { name: 'a new player', keys: NEW },
    { name: 'two stages cleared, a run in progress', keys: TWO_IN },
    { name: 'hard: a stage cleared, timed, marked, and a boss rush', keys: CHALLENGER },
    { name: 'the whole campaign on normal, with the old three-stage keys', keys: WHOLE },
    { name: 'everything on every difficulty', keys: EVERYTHING }
  ]
});

describe('Ashfall adapter', () => {
  it('knows the game\'s difficulties, stages and acts without loading the game', () => {
    boot(memoryStorage()); // the title's difficulty list is the game's DIFFICULTIES
    expect([...document.querySelectorAll<HTMLOptionElement>('select[data-control=difficulty] option')].map((option) => option.value).sort()).toEqual([...DIFFICULTY_IDS].sort());
    quit();
    expect(STAGE_IDS).toEqual(LEVELS.map((level) => level.id));
    for (const act of ACT_IDS) expect(actStages(act)).toEqual(LEVELS.filter((level) => level.act === act).map((level) => level.id));
    expect(new Set(LEVELS.map((level) => level.act)).size).toBe(ACT_IDS.length);
    const source = readFileSync('src/games/ashfall/progress-adapter.ts', 'utf8');
    expect(source.match(/from '\.\/[^']+'/g)).toEqual(["from './challenge.js'", "from './progress.js'"]); // nothing that draws or sounds
    for (const file of ['progress.js', 'challenge.js']) expect(readFileSync(`src/games/ashfall/${file}`, 'utf8').match(/^import .*$/gm) ?? []).toEqual(file === 'challenge.js' ? ["import { readStorage, writeStorage } from './progress.js';"] : []);
  });

  it('reports what the game saved: clears, the saved run\'s next stage, times with medals, marks, rush and run scores', () => {
    expect(adapter.toRecords(memoryStorage(TWO_IN))).toEqual([unitRecord('normal:1'), unitRecord('normal:2'), unitRecord('normal:3', { status: 0 })]);

    const time = (CHALLENGER['ashfall-times-v1-hard'] as Record<string, number>)[4], rush = (CHALLENGER['ashfall-rush-v1-hard'] as Record<string, number>)[0];
    expect(adapter.toRecords(memoryStorage(CHALLENGER))).toEqual([
      unitRecord('hard:4', { stars: medalFor(time, stageTargets(4)), best: time, better: 'low' }),
      unitRecord('hard:4:glass', { kind: 'mode' }),
      unitRecord('hard:5', { status: 0 }),
      unitRecord('hard:rush-0', { kind: 'mode', stars: medalFor(rush, rushTargets([1, 2, 3, 4])), best: rush, better: 'low' })
    ]);

    const bests = WHOLE['ashfall-bests-v3-normal'] as Record<string, number>;
    expect(adapter.toRecords(memoryStorage(WHOLE))).toEqual([
      ...STAGE_IDS.map((id) => unitRecord(`normal:${id}`)),
      unitRecord('normal:run-1', { kind: 'mode', best: bests[1], better: 'high' }), unitRecord('normal:run-18', { kind: 'mode', best: bests[18], better: 'high' })
    ]);
  });

  it('reads a hand-written save through the game\'s loaders: old keys count on normal only, a time without a clear is "started", junk is skipped', () => {
    const storage = memoryStorage({
      ...LEGACY,
      'ashfall-campaign-v3-normal': { version: 3, cleared: [7, 0, 21, 'x'] },
      'ashfall-campaign-v3-easy': { version: 3, cleared: [2] },
      'ashfall-times-v1-normal': { 7: 55.5, 9: 500, 30: 12, 8: -1 },
      'ashfall-marks-v1-normal': { 7: ['noshot', 'bogus', 'noshot'], 9: ['glass'] },
      'ashfall-rush-v1-easy': { 4: 200, 5: 100 },
      'ashfall-bests-v3-easy': { 2: 900, 3: 'x', 4: -5 }
    });
    expect(adapter.toRecords(storage)).toEqual([
      unitRecord('easy:2'),
      unitRecord('easy:rush-4', { kind: 'mode', stars: medalFor(200, rushTargets([17, 18, 19, 20])), best: 200, better: 'low' }),
      unitRecord('easy:run-2', { kind: 'mode', best: 900, better: 'high' }),
      unitRecord('normal:1'), unitRecord('normal:3'),
      unitRecord('normal:7', { stars: 3, best: 55.5, better: 'low' }), unitRecord('normal:7:noshot', { kind: 'mode' }),
      unitRecord('normal:9', { status: 1, stars: 0, best: 500, better: 'low' }) // timed, never cleared: its mark is not a state of the game
    ]);
    expect(medalFor(55.5, stageTargets(7))).toBe(3); expect(medalFor(500, stageTargets(9))).toBe(0);
    expect(storage.writes).toEqual([]);
  });

  it('a better remote raises the save through the game\'s own writers; the run in progress, difficulty and language are untouched', () => {
    const mine = { ...TWO_IN, 'ashfall-difficulty': 'normal', 'ashfall-language': 'zh', 'ashfall-times-v1-normal': { 1: 200 } };
    const storage = memoryStorage(mine);
    adapter.absorb(storage, stamp([
      unitRecord('normal:1', { stars: 3, best: 120.04, better: 'low' }), unitRecord('normal:3'), unitRecord('normal:4', { status: 1, best: 80, better: 'low' }),
      unitRecord('normal:5', { status: 1 }), unitRecord('normal:3:double', { kind: 'mode' }), unitRecord('normal:1:glass', { kind: 'mode' }),
      unitRecord('normal:rush-2', { kind: 'mode', best: 150.26, better: 'low' }), unitRecord('normal:run-1', { kind: 'mode', best: 43210, better: 'high' }),
      unitRecord('hard:20'), unitRecord('hard:20:noshot', { kind: 'mode' })
    ]));
    expect(keysOf(storage)).toEqual({
      ...mine,
      'ashfall-campaign-v3-normal': { version: 3, cleared: [1, 2, 3] },
      'ashfall-times-v1-normal': { 1: 120, 4: 80 },
      'ashfall-rush-v1-normal': { 2: 150.3 },
      'ashfall-marks-v1-normal': { 1: ['glass'], 3: ['double'] },
      'ashfall-bests-v3-normal': { ...Object.fromEntries(STAGE_IDS.map((id) => [id, 0])), 1: 43210 },
      'ashfall-campaign-v3-hard': { version: 3, cleared: [20] },
      'ashfall-marks-v1-hard': { 20: ['noshot'] }
    });
    expect(storage.values.get('ashfall-resume-v3-normal')).toEqual(TWO_IN['ashfall-resume-v3-normal']);
    // and the game's own loaders read it all back
    expect([...loadProgress(storage, 'normal')]).toEqual([1, 2, 3]);
    expect(loadRecords(storage, 'normal')).toEqual({ times: { 1: 120, 4: 80 }, rush: { 2: 150.3 }, marks: { 1: ['glass'], 3: ['double'] } });
    expect(loadBest(storage, 1, 'normal')).toBe(43210);
    expect(loadResume(storage, 'normal')?.level).toBe(3);
  });

  it('what absorb writes is what the game writes: the same keys and the same shapes as a save the game made itself', () => {
    const shape = (value: unknown): unknown => (Array.isArray(value) ? value.map(shape).filter((item, i, all) => all.indexOf(item) === i).sort() : value && typeof value === 'object' ? JSON.stringify(Object.keys(value).sort().map((key) => [/^\d+$/.test(key) ? 'n' : key, shape((value as Keys)[key])]).filter((entry, i, all) => all.findIndex((other) => JSON.stringify(other) === JSON.stringify(entry)) === i)) : typeof value);
    for (const [from, d] of [[CHALLENGER, 'hard'], [WHOLE, 'normal']] as const) {
      const storage = memoryStorage();
      adapter.absorb(storage, stamp(adapter.toRecords(memoryStorage(from))));
      const made = keysOf(storage);
      for (const [key, value] of Object.entries(made)) { expect(from, key).toHaveProperty(key); expect(shape(value), key).toEqual(shape(from[key])); }
      // every family of progress came across (all but the run in progress and the probe, which are not records)
      for (const family of ['campaign-v3', 'bests-v3', 'times-v1', 'rush-v1', 'marks-v1']) if (`ashfall-${family}-${d}` in from) expect(made).toHaveProperty(`ashfall-${family}-${d}`);
      expect(loadRecords(storage, d)).toEqual(loadRecords(memoryStorage(from), d));
      expect([...loadProgress(storage, d)].sort()).toEqual([...loadProgress(memoryStorage(from), d)].sort());
      for (const id of STAGE_IDS) expect(loadBest(storage, id, d)).toBe(loadBest(memoryStorage(from), id, d));
    }
  });

  it('never lowers: a slower time, a lower score, an uncleared record and records it already has write nothing', () => {
    const storage = memoryStorage(EVERYTHING);
    adapter.absorb(storage, stamp([
      unitRecord('normal:1', { status: 0 }), unitRecord('normal:2', { best: 900, better: 'low' }), unitRecord('normal:rush-0', { kind: 'mode', best: 999, better: 'low' }),
      unitRecord('normal:run-1', { kind: 'mode', best: 5, better: 'high' }), unitRecord('normal:3:glass', { kind: 'mode' }), unitRecord('easy:4')
    ]));
    expect(storage.writes).toEqual([]); expect(keysOf(storage)).toEqual(EVERYTHING);
  });

  it('takes nothing the game could not have saved', () => {
    const storage = memoryStorage({ 'ashfall-campaign-v3-normal': { version: 3, cleared: [1] }, 'ashfall-times-v1-normal': { 1: 90 }, 'ashfall-bests-v3-normal': { 1: 500 } });
    const before = keysOf(storage);
    adapter.absorb(storage, stamp([
      unitRecord('normal:1', { best: 0, better: 'low' }), unitRecord('normal:1', { best: 0.04, better: 'low' }), unitRecord('normal:2', { status: 1, best: -3, better: 'low' }),
      unitRecord('normal:3', { status: 1, best: 36000, better: 'low' }), unitRecord('normal:4', { status: 1, best: 50, better: 'high' }), // the wrong direction is no time
      unitRecord('normal:0'), unitRecord('normal:21'), unitRecord('normal:1.5'), unitRecord('nightmare:1'), unitRecord('normal:01'),
      unitRecord('normal:5:glass', { kind: 'mode' }), // a mark on a stage that is not cleared
      unitRecord('normal:1:bogus', { kind: 'mode' }), unitRecord('normal:1:glass', { kind: 'mode', status: 1 }), unitRecord('normal:1:double'), // a mark is a mode record
      unitRecord('normal:rush-5', { kind: 'mode', best: 100, better: 'low' }), unitRecord('normal:rush-1', { kind: 'level', best: 100, better: 'low' }),
      unitRecord('normal:run-1', { kind: 'mode', best: 1e12, better: 'high' }), unitRecord('normal:run-2', { kind: 'mode', best: -4, better: 'high' }), unitRecord('normal:run-21', { kind: 'mode', best: 9, better: 'high' })
    ]));
    expect(keysOf(storage)).toEqual(before); expect(storage.writes).toEqual([]);
    // a cleared record with no usable time still clears the stage, and takes no time
    adapter.absorb(storage, stamp([unitRecord('normal:2', { stars: 99, best: Number.NaN, better: 'low' })]));
    expect(keysOf(storage)).toEqual({ ...before, 'ashfall-campaign-v3-normal': { version: 3, cleared: [1, 2] } });
    // the smallest time the game keeps is a tenth of a second
    adapter.absorb(storage, stamp([unitRecord('normal:2', { best: 0.06, better: 'low' })]));
    expect(storage.values.get('ashfall-times-v1-normal')).toEqual({ 1: 90, 2: 0.1 });
  });

  it('resumeUnit is the next stage of the run saved on the chosen difficulty, and nothing when no run is saved', () => {
    expect(adapter.resumeUnit!(memoryStorage())).toBeUndefined();
    expect(adapter.resumeUnit!(memoryStorage(TWO_IN))).toBe('normal:3');
    expect(adapter.resumeUnit!(memoryStorage(WHOLE))).toBeUndefined(); // the run reached XX: the game offers Start only
    expect(adapter.resumeUnit!(memoryStorage({ ...TWO_IN, 'ashfall-difficulty': 'hard' }))).toBeUndefined();
    expect(adapter.resumeUnit!(memoryStorage(CHALLENGER))).toBeUndefined(); // difficulty came from the URL: the stored choice is still normal
    expect(adapter.resumeUnit!(memoryStorage({ ...CHALLENGER, 'ashfall-difficulty': 'hard' }))).toBe('hard:5');
    expect(adapter.resumeUnit!(memoryStorage({ ...TWO_IN, 'ashfall-difficulty': 'bogus' }))).toBe('normal:3');
    for (const junk of [42, 'x', [], { version: 3, difficulty: 'normal', level: 3, start: 9, run: {} }, { version: 3, difficulty: 'easy', level: 3, start: 1 }]) {
      const storage = memoryStorage({ 'ashfall-resume-v3-normal': junk, 'ashfall-difficulty': junk });
      expect(adapter.resumeUnit!(storage)).toBeUndefined(); expect(adapter.toRecords(storage)).toEqual([]);
    }
  });

  it('the probe is device state, and the run in progress is an ordinary key (newest wins), not level progress', () => {
    expect(adapter.deviceKeys).toEqual(['ashfall-save-probe']);
    expect(adapter.progressKeys).toHaveLength(17);
    for (const d of DIFFICULTY_IDS) expect(adapter.progressKeys).not.toContain(`ashfall-resume-v3-${d}`);
    expect(ashfall.progress).toBe(adapter);
  });

  it('a full save on every difficulty is far inside the account\'s limits', () => {
    const records = adapter.toRecords(memoryStorage(EVERYTHING));
    expect(records).toHaveLength(3 * (20 + 60 + 5 + 20)); expect(records.length).toBeLessThan(LIMITS.recordsPerGame);
    const sizes = Object.values({ ...EVERYTHING, ...Object.fromEntries(DIFFICULTY_IDS.map((d) => [`ashfall-resume-v3-${d}`, WHOLE['ashfall-resume-v3-normal'] ?? TWO_IN['ashfall-resume-v3-normal']])) }).map((value) => utf8Bytes(JSON.stringify(value)));
    expect(Math.max(...sizes)).toBeLessThan(2048); expect(sizes.reduce((sum, size) => sum + size, 0)).toBeLessThan(16 * 1024);
    for (const record of records) expect(record.unit.length).toBeLessThanOrEqual(48);
  });

  it('"continue" in the game itself: a second device that took the account\'s records and keys shows the same stage cards and the same Continue run', () => {
    // Device A: stage 4 on hard with a time, a mark and a rush (CHALLENGER), then a normal run of two stages (TWO_IN).
    const first = memoryStorage({ ...CHALLENGER, ...TWO_IN, 'ashfall-difficulty': 'hard', 'ashfall-language': 'en' });
    // Device B gets the records through absorb and the other keys (run in progress, difficulty, language) as the key sync delivers them.
    const second = memoryStorage({ 'ashfall-difficulty': 'hard', 'ashfall-language': 'en', 'ashfall-resume-v3-hard': CHALLENGER['ashfall-resume-v3-hard'], 'ashfall-resume-v3-normal': TWO_IN['ashfall-resume-v3-normal'] });
    adapter.absorb(second, stamp(adapter.toRecords(first)));
    const there = boot(first, 'ashfall-level=4'), cardA = card(4), buttonA = document.querySelector('[data-control=resume]')!.textContent;
    expect(there.difficulty).toBe('hard'); quit();
    const here = boot(second, 'ashfall-level=4');
    expect(here.difficulty).toBe('hard');
    expect(card(4)).toBe(cardA);
    expect(card(4)).toContain('CLEARED ✓'); expect(card(4)).toContain('◇'); expect(card(4)).toMatch(/\d:\d\d/); expect(card(3)).toContain('OPEN');
    expect(document.querySelector('[data-control=resume]')!.textContent).toBe(buttonA);
    expect(buttonA).toBe('CONTINUE RUN · LEVEL V');
    // the unlock that follows a clear: modifiers are offered on the cleared stage only
    select('mode', 'time');
    const glass = () => document.querySelector<HTMLOptionElement>('select[data-control=mutator] option[value=glass]')!;
    expect(glass().disabled).toBe(false);
    expect(document.querySelector('.af-quick')!.textContent).toContain('BEST'); // the time-attack best of stage 4
    click('level-3'); expect(glass().disabled).toBe(true);
    // the other difficulty came across as well
    select('mode', 'campaign'); select('difficulty', 'normal'); click('act-0');
    expect(card(1)).toContain('CLEARED ✓'); expect(card(2)).toContain('CLEARED ✓'); expect(card(3)).toContain('OPEN');
    expect(document.querySelector('[data-control=resume]')!.textContent).toBe('CONTINUE RUN · LEVEL III');
    click('resume'); flush();
    expect(here.g.level).toBe(3); expect(here.runStartLevelId).toBe(1); expect(here.g.mode).toBe('play');
  });

  it('the game reads its save when it is mounted, not when its module is loaded', () => {
    const storage = memoryStorage();
    boot(storage); expect(card(1)).toContain('OPEN'); quit();
    adapter.absorb(storage, stamp([unitRecord('normal:1'), unitRecord('normal:run-1', { kind: 'mode', best: 777, better: 'high' })]));
    boot(storage);
    expect(card(1)).toContain('CLEARED ✓'); expect(document.querySelector('.af-quick')!.textContent).toContain('BEST 777');
  });
});
