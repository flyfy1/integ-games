import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameServices } from '../src/core/game-types';
import { LIMITS, mergeRecord, unitRecord, utf8Bytes, type ProgressRecord } from '../src/core/progress';
import midnightKitchen from '../src/games/midnight-kitchen';
import { AFTER_HOURS, AFTER_HOURS_STARS, CHALLENGES, DEFENDER_LIST, ENDLESS_LEVEL, ENEMY_LIST, LEVEL_LIST, LEVELS, META_UPGRADES, PUZZLES, RECIPES, STARTING_DEFENDERS, levelById, ownedAt } from '../src/games/midnight-kitchen/data';
import adapter from '../src/games/midnight-kitchen/progress-adapter';
import { SAVE_KEY, SAVE_VERSION, allStars, applyChallenge, applyOutcome, buyUpgrade, continueLevelId, defaultSave, isUnlocked, loadSave, migrate, respecValue, totalStars, writeSave, type Outcome, type Save } from '../src/games/midnight-kitchen/save';
import { SCENES } from '../src/games/midnight-kitchen/story';
import { adapterContract, memoryStorage, type MemoryStorage } from './fixtures/adapter-contract';
import { flagRecord } from '../src/games/_shared/progress-kit';
import { createI18n } from '../src/games/midnight-kitchen/i18n';

/**
 * Midnight Kitchen's progress adapter. Every save below is made by the game's own code: `applyOutcome` /
 * `applyChallenge` fold a finished night in exactly as the shell does, `writeSave` stores it, and one is captured
 * from a mounted game that wins its first night.
 */
const stamp = (records: ProgressRecord[]) => records.map(record => ({ ...record, updatedAt: 5000, firstClearedAt: record.status === 2 ? 4000 : 0 }));
const outcome = (patch: Partial<Outcome> = {}): Outcome => ({ won: true, flawless: false, bonus: false, time: 150, score: 0, wave: 5, recipes: [], enemiesSeen: ['ant'], defendersUsed: ['burner', 'pepper'], ...patch });
const night = (save: Save, id: string, patch: Partial<Outcome> = {}) => {
  expect(isUnlocked(save, id), `${id} must be open to be played`).toBe(true);
  return applyOutcome(save, levelById(id)!, outcome(patch));
};
const challenge = (save: Save, id: string) => applyChallenge(save, LEVELS[id], outcome());
const stored = (save: Save, more: Record<string, unknown> = {}): Record<string, unknown> => { const storage = memoryStorage(); writeSave(storage, save); return { ...Object.fromEntries(storage.values), ...more }; };
const DAILY = { lastKey: '2026-12-09', streak: 2, bestStreak: 5, played: 11, scores: { '2026-12-09': 1840 } };

/** Three nights in: one plain, one flawless, one with the bonus; a challenge and a Chef win; an upgrade bought. */
function early(): Save {
  const save = defaultSave();
  save.lang = 'zh'; save.settings.music = 0.25; save.difficulty = 'gentle';
  night(save, 'c1-1', { time: 95.5 });
  night(save, 'c1-2', { flawless: true, time: 140 });
  night(save, 'c1-3', { bonus: true, time: 171.25, difficulty: 'chef' });
  challenge(save, 'c1-1');
  night(save, 'p1'); night(save, 'p2');
  applyOutcome(save, ENDLESS_LEVEL, outcome({ won: false, score: 4200, wave: 9 }));
  expect(buyUpgrade(save, META_UPGRADES.find(upgrade => upgrade.costs[0] <= save.crumbs && (!upgrade.defender || save.owned.includes(upgrade.defender)))!)).toBe(true);
  return save;
}
/** Another device: further along the campaign, but with worse results on the early nights; an After Hours night won. */
function further(): Save {
  const save = defaultSave();
  for (const level of LEVEL_LIST.slice(0, 8)) night(save, level.id, { time: 200, flawless: level.id === 'c1-1' });
  night(save, 'ah-1', { flawless: true, bonus: true, time: 88 }); night(save, 'ah-2', { time: 120 });
  night(save, 'p1');
  challenge(save, 'c1-4');
  applyOutcome(save, ENDLESS_LEVEL, outcome({ won: false, score: 900, wave: 14 }));
  applyOutcome(save, ENDLESS_LEVEL, outcome({ won: false, score: 600, wave: 3 }));
  return save;
}
/** Everything there is: every star, challenge, Chef win and puzzle, the whole Cookbook, every scene and upgrade. */
function everything(): Save {
  const save = defaultSave();
  for (const level of LEVEL_LIST) { night(save, level.id, { flawless: true, bonus: true, difficulty: 'chef', time: 123.456789 }); challenge(save, level.id); }
  for (const level of AFTER_HOURS) night(save, level.id, { flawless: true, bonus: true, difficulty: 'chef', time: 234.56789 });
  for (const puzzle of PUZZLES) night(save, puzzle.level.id);
  applyOutcome(save, ENDLESS_LEVEL, outcome({ won: false, score: 987654, wave: 142, recipes: Object.keys(RECIPES), enemiesSeen: ENEMY_LIST.map(enemy => enemy.id), defendersUsed: DEFENDER_LIST.map(defender => defender.id) }));
  save.crumbs = 1e7;
  for (const upgrade of META_UPGRADES) while (buyUpgrade(save, upgrade)) { /* to the top */ }
  save.scenes = Object.keys(SCENES);
  for (const level of [...LEVEL_LIST, ...AFTER_HOURS]) for (let i = 0; i < 12; i++) save.coach.seen.push(`${level.id}:${i}`);
  save.coach.seen = save.coach.seen.slice(0, 400);
  for (const level of [...LEVEL_LIST, ...AFTER_HOURS]) save.losses[level.id] = 99;
  save.loadout = save.owned.slice(0, 6); save.w = 999_999_998;
  return save;
}

adapterContract('Midnight Kitchen', adapter, {
  saveKeys: [SAVE_KEY],
  samples: [
    { name: 'a new player', keys: {} },
    { name: 'a fresh save written by the game (a language picked, nothing won)', keys: stored({ ...defaultSave(), lang: 'en' }) },
    { name: 'three nights in, with a challenge, a Chef win, two puzzles and an endless run', keys: stored(early(), { daily: DAILY }) },
    { name: 'another device: further along, weaker early nights, After Hours', keys: stored(further()) },
    { name: 'everything won', keys: stored(everything(), { daily: { ...DAILY, bestStreak: 40, played: 77 } }) }
  ]
});

describe('Midnight Kitchen adapter: records', () => {
  it('lists every won night with its stars and best time, each flag as its own unit, puzzles, endless and the daily', () => {
    const storage = memoryStorage(stored(early(), { daily: DAILY }));
    expect(adapter.toRecords(storage)).toEqual([
      unitRecord('c1-1', { stars: 1, best: 95.5, better: 'low' }), flagRecord('c1-1:challenge'),
      unitRecord('c1-2', { stars: 2, best: 140, better: 'low' }), flagRecord('c1-2:flawless'),
      unitRecord('c1-3', { stars: 2, best: 171.25, better: 'low' }), flagRecord('c1-3:bonus'), flagRecord('c1-3:chef'),
      unitRecord('p1'), unitRecord('p2'),
      unitRecord('endless', { kind: 'mode', status: 1, best: 4200, better: 'high', plays: 1 }),
      unitRecord('endless:wave', { kind: 'mode', status: 1, best: 9, better: 'high' }),
      unitRecord('daily', { kind: 'mode', status: 2, best: 5, better: 'high', plays: 11 })
    ]);
    expect(adapter.progressKeys).toEqual(['save', 'daily']);
    expect(adapter.deviceKeys ?? []).toEqual([]);
  });

  it('uses the game\'s own ids: 25 nights, 10 After Hours nights, 12 puzzles, and never more than the account takes', () => {
    const records = adapter.toRecords(memoryStorage(stored(everything(), { daily: DAILY })));
    const units = records.map(record => record.unit);
    expect(units.filter(unit => /^c\d-\d$/.test(unit))).toEqual(LEVEL_LIST.map(level => level.id));
    expect(units.filter(unit => /^ah-\d+$/.test(unit))).toEqual(AFTER_HOURS.map(level => level.id));
    expect(units.filter(unit => /^p\d+$/.test(unit))).toEqual(PUZZLES.map(puzzle => puzzle.level.id));
    expect(units.filter(unit => unit.endsWith(':challenge'))).toEqual(Object.keys(CHALLENGES).map(id => `${id}:challenge`));
    expect(units.filter(unit => unit.endsWith(':chef'))).toHaveLength(35);
    expect(units.filter(unit => unit.endsWith(':flawless'))).toHaveLength(35);
    expect(records.length).toBe(35 * 4 + 25 + 12 + 3);
    expect(records.length).toBeLessThan(LIMITS.recordsPerGame);
    expect(records.filter(record => record.kind === 'level').reduce((sum, record) => sum + record.stars, 0)).toBe(35 * 3);
  });

  it('a full save stays far inside the size limits', () => {
    const keys = stored(everything(), { daily: { ...DAILY, scores: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`2026-11-${String(i + 1).padStart(2, '0')}`, 123456])) } });
    const sizes = Object.values(keys).map(value => utf8Bytes(JSON.stringify(value)));
    expect(Math.max(...sizes)).toBeLessThan(16 * 1024); // measured: about 9 KB
    expect(sizes.reduce((a, b) => a + b, 0)).toBeLessThan(LIMITS.keysBytes / 8);
    expect(Math.max(...sizes)).toBeLessThan(LIMITS.valueBytes / 4);
  });

  it('reads old saves through the game\'s own migration: the v1 prototype, and v2/v3 without the v4 lists', () => {
    const v1 = memoryStorage({ save: { version: 1, stars: { 'c1-1': 3, 'c1-2': 1, 'c1-3': 0 }, coins: 120, unlocked: ['burner', 'pepper', 'dough', 'egg'], lang: 'zh' } });
    expect(adapter.toRecords(v1)).toEqual([unitRecord('c1-1', { stars: 3 }), flagRecord('c1-1:flawless'), flagRecord('c1-1:bonus'), unitRecord('c1-2', { stars: 1 })]);
    expect(adapter.resumeUnit!(v1)).toBe('c1-3');
    const v3 = memoryStorage({ save: { v: 3, crumbs: 60, owned: ['burner', 'pepper', 'dough'], levels: { 'c1-1': { win: true, flawless: true, bonus: false, bestTime: 77 }, 'c1-2': { win: false } }, endless: { bestScore: 0, bestWave: 0, runs: 0 } } });
    expect(adapter.toRecords(v3)).toEqual([unitRecord('c1-1', { stars: 2, best: 77, better: 'low' }), flagRecord('c1-1:flawless')]);
    expect(v1.writes).toEqual([]); expect(v3.writes).toEqual([]);

    // Raising an old save writes the current version, with everything the migration kept.
    adapter.absorb(v1, stamp([unitRecord('c1-3', { stars: 1, best: 99, better: 'low' })]));
    const raised = v1.get<Record<string, unknown>>('save', {});
    expect(raised.v).toBe(SAVE_VERSION);
    expect(raised).toMatchObject({ crumbs: 120, lang: 'zh', chefWins: [], puzzles: [], challenges: [] });
    expect(loadSave(v1).levels['c1-3']).toEqual({ win: true, flawless: false, bonus: false, bestTime: 99 });
    expect(migrate(raised)).toEqual(loadSave(v1));
  });

  it('a save with flags the game could not have set reports only what holds together', () => {
    const save = defaultSave();
    save.challenges = ['c1-1', 'ah-1', 'nope']; save.chefWins = ['c2-2']; save.puzzles = ['p9', 'c1-1'];
    save.levels = { 'c9-9': { win: true, flawless: true, bonus: true, bestTime: 5 } };
    const storage = memoryStorage({ save });
    expect(adapter.toRecords(storage)).toEqual([unitRecord('p9')]);
  });
});

describe('Midnight Kitchen adapter: absorb', () => {
  it('a better remote raises the save exactly: nights, flags, best times, the fourth star and Chef wins; nothing is paid and nothing else moves', () => {
    const mine = early(), before = JSON.parse(JSON.stringify(mine)) as Save;
    const storage = memoryStorage(stored(mine));
    adapter.absorb(storage, stamp(adapter.toRecords(memoryStorage(stored(further(), { daily: DAILY })))));
    const save = loadSave(storage);
    expect(save.levels).toEqual({
      'c1-1': { win: true, flawless: true, bonus: false, bestTime: 95.5 },   // their flawless, my faster time
      'c1-2': { win: true, flawless: true, bonus: false, bestTime: 140 },
      'c1-3': { win: true, flawless: false, bonus: true, bestTime: 171.25 },
      ...Object.fromEntries(LEVEL_LIST.slice(3, 8).map(level => [level.id, { win: true, flawless: false, bonus: false, bestTime: 200 }])),
      'ah-1': { win: true, flawless: true, bonus: true, bestTime: 88 }, 'ah-2': { win: true, flawless: false, bonus: false, bestTime: 120 }
    });
    expect(save.challenges).toEqual(['c1-1', 'c1-4']);
    expect(save.chefWins).toEqual(['c1-3']);
    expect(save.puzzles).toEqual(['p1', 'p2']);
    expect(save.endless).toEqual({ bestScore: 4200, bestWave: 14, runs: 2 });
    // The defenders those nights hand over came with them, into the hand and the Cookbook.
    expect(save.owned).toEqual(ownedAt(LEVEL_LIST[8].id));
    expect(save.cookbook.defenders).toEqual(expect.arrayContaining(save.owned));
    // Currency and everything bought with it are exactly as they were: no reward for an absorbed night.
    expect(save.crumbs).toBe(before.crumbs);
    expect(save.upgrades).toEqual(before.upgrades);
    expect(respecValue(save, META_UPGRADES)).toBe(respecValue(before, META_UPGRADES));
    expect(save).toMatchObject({ lang: 'zh', difficulty: 'gentle', loadout: before.loadout, scenes: before.scenes, coach: before.coach, losses: before.losses, speed: before.speed });
    expect(save.settings).toEqual(before.settings);
    expect(save.cookbook.recipes).toEqual(before.cookbook.recipes); expect(save.cookbook.enemies).toEqual(before.cookbook.enemies);
    expect(save.v).toBe(SAVE_VERSION);
    expect(storage.writes).toEqual(['save', 'daily']); // one write of the save; the daily's longest streak
    expect(storage.get('daily', null)).toMatchObject({ bestStreak: 5, played: 11, streak: 0, lastKey: null });
  });

  it('unlocks follow, by the game\'s own rules: the next night, After Hours by stars, the next puzzle, Endless and the Daily', () => {
    const storage = memoryStorage();
    adapter.absorb(storage, stamp(adapter.toRecords(memoryStorage(stored(further())))));
    const save = loadSave(storage);
    expect(isUnlocked(save, LEVEL_LIST[8].id)).toBe(true); expect(isUnlocked(save, LEVEL_LIST[9].id)).toBe(false);
    expect(continueLevelId(save)).toBe(LEVEL_LIST[8].id);
    expect(allStars(save)).toBe(allStars(further()));
    expect(AFTER_HOURS.filter(level => isUnlocked(save, level.id)).map(level => level.id)).toEqual(AFTER_HOURS.filter(level => isUnlocked(further(), level.id)).map(level => level.id));
    expect(isUnlocked(save, 'p2')).toBe(true); expect(isUnlocked(save, 'p3')).toBe(false);
    expect(save.levels['c1-3']?.win).toBe(true); // Endless and Daily doors
    expect(save.crumbs).toBe(0); expect(save.upgrades).toEqual({});
  });

  it('never takes a step the game could not: no night without the one before it, no After Hours without its stars, no flag without its night', () => {
    const storage = memoryStorage(stored(early()));
    const before = JSON.stringify(Object.fromEntries(storage.values));
    adapter.absorb(storage, stamp([
      unitRecord('c1-5', { stars: 3, best: 60, better: 'low' }), flagRecord('c1-5:flawless'), flagRecord('c1-5:challenge'), flagRecord('c1-5:chef'), // c1-4 is not won
      unitRecord('c3-1', { stars: 3 }), unitRecord('ah-9', { stars: 3 }), flagRecord('ah-9:flawless'),                                                 // 36 stars needed
      unitRecord('p4'), unitRecord('p12'),                                                                                                          // p3 is not solved
      flagRecord('ah-1:challenge'), flagRecord('c1-1:nonsense'), unitRecord('endless', { kind: 'level', best: 1e9, better: 'high' })
    ]));
    expect(JSON.stringify(Object.fromEntries(storage.values))).toBe(before);
    expect(storage.writes).toEqual([]);

    // Endless and the Daily stay shut on a save that has not won the third night.
    const fresh = memoryStorage();
    adapter.absorb(fresh, stamp([unitRecord('c1-1'), unitRecord('endless', { kind: 'mode', status: 1, best: 5000, better: 'high', plays: 4 }), unitRecord('endless:wave', { kind: 'mode', status: 1, best: 30, better: 'high' }), unitRecord('daily', { kind: 'mode', best: 9, better: 'high', plays: 20 })]));
    expect(loadSave(fresh).endless).toEqual({ bestScore: 0, bestWave: 0, runs: 0 });
    expect(loadSave(fresh).levels).toEqual({ 'c1-1': { win: true, flawless: false, bonus: false, bestTime: null } });
    expect(fresh.values.has('daily')).toBe(false);

    // An After Hours night whose stars only add up once the campaign's flags are in: it opens in the same pass.
    const chain = memoryStorage();
    adapter.absorb(chain, stamp([unitRecord('c1-1', { stars: 3 }), flagRecord('c1-1:flawless'), flagRecord('c1-1:bonus'), unitRecord('ah-1', { stars: 3 }), flagRecord('ah-1:flawless'), flagRecord('ah-1:bonus'), unitRecord('ah-2', { stars: 1 })]));
    expect(AFTER_HOURS_STARS['ah-2']).toBe(6);
    expect(Object.keys(loadSave(chain).levels)).toEqual(['c1-1', 'ah-1', 'ah-2']);
    expect(allStars(loadSave(chain))).toBe(7);
  });

  it('a worse remote writes nothing; values out of range are clamped to the save\'s own ceilings or ignored', () => {
    const storage = memoryStorage(stored(early(), { daily: DAILY }));
    adapter.absorb(storage, stamp([
      unitRecord('c1-1', { stars: 1, best: 300, better: 'low' }), unitRecord('c1-2', { stars: 1 }), unitRecord('c1-3', { status: 1, stars: 3, best: 1, better: 'low' }),
      unitRecord('c1-2', { stars: 3, best: 10, better: 'high' }), // the wrong direction is no time at all
      unitRecord('endless', { kind: 'mode', status: 1, best: 10, better: 'high', plays: 1 }), unitRecord('endless:wave', { kind: 'mode', status: 1, best: 2, better: 'high' }),
      unitRecord('daily', { kind: 'mode', best: 1, better: 'high', plays: 1 })
    ]));
    expect(storage.writes).toEqual([]);

    adapter.absorb(storage, stamp([
      unitRecord('c1-1', { stars: 99, best: 0.0001, better: 'low' }), unitRecord('c1-2', { stars: 99, best: -5, better: 'low' }),
      unitRecord('endless', { kind: 'mode', status: 1, best: 1e12, better: 'high', plays: 1e9 }), unitRecord('endless:wave', { kind: 'mode', status: 1, best: 1e12, better: 'high' })
    ]));
    const save = loadSave(storage);
    expect(save.levels['c1-1']).toEqual({ win: true, flawless: false, bonus: false, bestTime: 0.0001 }); // stars are not flags: 99 stars set neither flawless nor bonus
    expect(save.levels['c1-2'].bestTime).toBe(140);
    expect(save.endless).toEqual({ bestScore: 1e9, bestWave: 9999, runs: 1e6 }); // the save's own ceilings
    expect(migrate(storage.get('save', null))).toEqual(save);
  });

  it('a won record with no usable time still wins the night, with no time (as the game\'s own v1 saves have it)', () => {
    const storage = memoryStorage();
    adapter.absorb(storage, stamp([unitRecord('c1-1', { stars: 2 })]));
    expect(loadSave(storage).levels['c1-1']).toEqual({ win: true, flawless: false, bonus: false, bestTime: null });
    expect(loadSave(storage).owned).toEqual([...STARTING_DEFENDERS, ...LEVELS['c1-1'].unlocks!]);
    adapter.absorb(storage, stamp([unitRecord('c1-1', { stars: 2, best: 80, better: 'low' })]));
    expect(loadSave(storage).levels['c1-1'].bestTime).toBe(80);
  });

  it('two devices that both played offline end on the same nights whichever save key wins', () => {
    const a = stored(early()), b = stored(further());
    const byUnit = new Map<string, ProgressRecord>();
    for (const record of stamp([...adapter.toRecords(memoryStorage(a)), ...adapter.toRecords(memoryStorage(b))])) byUnit.set(record.unit, byUnit.has(record.unit) ? mergeRecord(byUnit.get(record.unit)!, record) : record);
    const merged = [...byUnit.values()];
    const levels = [a, b].map(keys => { const storage = memoryStorage(keys); adapter.absorb(storage, merged); return loadSave(storage); });
    expect(levels[0].levels).toEqual(levels[1].levels);
    expect(levels[0].levels['c1-1']).toEqual({ win: true, flawless: true, bonus: false, bestTime: 95.5 });
    for (const key of ['challenges', 'chefWins', 'puzzles'] as const) expect([...levels[0][key]].sort()).toEqual([...levels[1][key]].sort());
    expect(levels[0].endless).toEqual(levels[1].endless);
    expect(totalStars(levels[0])).toBe(totalStars(levels[1]));
    // What is newest-wins only: each keeps the crumbs and upgrades of the save key it started from.
    expect(levels[0].crumbs).toBe(early().crumbs); expect(levels[1].crumbs).toBe(further().crumbs);
  });

  it('resumeUnit is the title button\'s target: the first night, the next open night, Endless once the campaign is done', () => {
    expect(adapter.resumeUnit!(memoryStorage())).toBe('c1-1');
    expect(adapter.resumeUnit!(memoryStorage(stored(early())))).toBe('c1-4');
    expect(adapter.resumeUnit!(memoryStorage(stored(further())))).toBe(LEVEL_LIST[8].id);
    expect(adapter.resumeUnit!(memoryStorage(stored(everything())))).toBe('endless');
  });
});

describe('Midnight Kitchen adapter: in the game itself', () => {
  const raf = globalThis.requestAnimationFrame, caf = globalThis.cancelAnimationFrame;
  afterEach(() => { globalThis.requestAnimationFrame = raf; globalThis.cancelAnimationFrame = caf; document.body.replaceChildren(); });
  function mount(storage: MemoryStorage, extra: Partial<GameServices> = {}) {
    let pending: FrameRequestCallback | null = null, now = 0;
    globalThis.requestAnimationFrame = (callback => { pending = callback; return 1; }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = (() => { pending = null; }) as typeof cancelAnimationFrame;
    const host = document.createElement('div'); document.body.append(host);
    const services: GameServices = { storage, sound: { muted: true, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() }, random: () => 0.5, reportScore: vi.fn(), reportComplete: vi.fn(), isReducedMotion: true, ...extra };
    const controller = midnightKitchen.mount(host, services);
    const root = host.querySelector<HTMLElement>('[data-midnight-kitchen]')!;
    const frames = (count: number) => { for (let i = 0; i < count; i++) { const callback = pending; if (!callback) return; pending = null; now += 16; callback(now); } };
    const click = (selector: string) => { const button = root.querySelector<HTMLButtonElement>(selector); expect(button, selector).not.toBeNull(); button!.click(); };
    const debug = () => (root as unknown as { __mk: { session: { sim: { heat: number; wave: number; totalWaves: number; nextWave: unknown; pending: unknown[] } } | null; save: Save } }).__mk;
    return { root, controller, frames, click, debug };
  }

  it('a save captured from a real first night (mounted game, the sim run to its win) gives the records a second device needs', () => {
    const first = memoryStorage();
    const game = mount(first);
    game.click('[data-action=play]');
    if (game.root.dataset.state === 'dialogue') game.click('[data-action=skip]');
    const sim = game.debug().session!.sim;
    sim.heat = 500; sim.wave = sim.totalWaves - 1; sim.nextWave = null; sim.pending = [];
    game.frames(160);
    expect(game.root.dataset.state).toBe('results');
    game.controller.destroy();
    const records = adapter.toRecords(first), time = loadSave(first).levels['c1-1'].bestTime!;
    expect(records).toEqual([unitRecord('c1-1', { stars: 3, best: time, better: 'low' }), flagRecord('c1-1:flawless'), flagRecord('c1-1:bonus')]);
    expect(time).toBeGreaterThan(0);

    const second = memoryStorage();
    adapter.absorb(second, stamp(records));
    expect(loadSave(second).levels).toEqual(loadSave(first).levels);
    expect(loadSave(second).owned).toEqual(loadSave(first).owned);
    expect(loadSave(second).crumbs).toBe(0); expect(loadSave(first).crumbs).toBeGreaterThan(0);
    first.writes.length = 0;
    adapter.absorb(first, stamp(records));
    expect(first.writes).toEqual([]);
  });

  it('"continue": a second device that absorbed the account shows the same nights and stars, and its Continue opens the same next night', () => {
    const first = memoryStorage(stored(further()));
    const second = memoryStorage({ save: { ...defaultSave(), lang: 'en' } });
    adapter.absorb(second, stamp(adapter.toRecords(first)));
    const game = mount(second);
    const next = LEVEL_LIST[8];
    expect(game.root.dataset.state).toBe('title');
    const play = game.root.querySelector('[data-action=play]')!;
    expect(play.textContent).toContain('Continue'); expect(play.textContent).toContain(next.name.en);
    expect(game.root.querySelector<HTMLButtonElement>('[data-action=endless]')!.disabled).toBe(false);
    game.click('[data-action=chapters]');
    const node = (id: string) => game.root.querySelector<HTMLButtonElement>(`[data-level=${id}]`)!;
    game.click('[data-chapter="1"]');
    expect(node('c1-1').getAttribute('aria-label')).toContain('2/3 ★'); expect(node('c1-2').getAttribute('aria-label')).toContain('1/3 ★');
    expect(node('c1-4').querySelector('[data-chef-star]')).not.toBeNull(); expect(node('c1-1').querySelector('[data-chef-star]')).toBeNull();
    expect(game.root.querySelector('[data-chapter="1"]')!.textContent).toContain('★ 6/15');
    game.click('[data-chapter="2"]');
    expect(node('c2-3').getAttribute('aria-label')).toContain('1/3 ★');
    expect(node(next.id).disabled).toBe(false); expect(node(next.id).classList.contains('current')).toBe(true);
    expect(node(LEVEL_LIST[9].id).disabled).toBe(true);
    expect(game.root.querySelector<HTMLButtonElement>('[data-action=daily]')!.disabled).toBe(false);
    expect(game.root.querySelector<HTMLButtonElement>('[data-action=puzzles]')!.disabled).toBe(false);
    // The hand on the next night's briefing has the defenders the absorbed nights handed over.
    expect(game.debug().save.owned).toEqual(ownedAt(next.id));
    game.controller.destroy();
  });

  it('"Reset progress" asks twice, then tells the account first and clears the save and the daily streak; language and sound stay', () => {
    const mine = early(); mine.lang = 'en';
    const storage = memoryStorage(stored(mine, { daily: DAILY }));
    const seen: string[] = [];
    const reset = vi.fn(() => { seen.push(JSON.stringify(storage.get('save', null))); });
    const game = mount(storage, { resetProgress: reset });
    game.click('[data-action=settings]');
    game.click('[data-action=reset]');
    expect(reset).not.toHaveBeenCalled(); // armed, not done
    // What is lost is listed next to the button, the daily streak included, and that a logged-in player's other devices follow.
    expect(game.root.textContent).toContain(createI18n('en').t('settings.resetHint')); expect(game.root.textContent).toContain(createI18n('en').t('settings.resetWarn'));
    for (const lang of ['en', 'zh'] as const) { const i18n = createI18n(lang); expect(i18n.t('settings.resetHint')).toContain(i18n.t('daily.door')); expect(i18n.t('settings.resetHint')).toMatch(lang === 'en' ? /streak/ : /连胜/); expect(i18n.t('settings.resetWarn')).toMatch(lang === 'en' ? /other devices/ : /其他设备/); }
    expect(loadSave(storage).levels['c1-1']?.win).toBe(true);
    game.click('[data-action=reset]');
    expect(reset).toHaveBeenCalledTimes(1);
    expect(seen[0]).toContain('"c1-1":{"win":true'); // called first: the save was still whole
    const save = loadSave(storage);
    expect(save.levels).toEqual({}); expect(save.crumbs).toBe(0); expect(save.challenges).toEqual([]);
    expect(save.lang).toBe('en'); expect(save.settings.music).toBe(0.25);
    expect(storage.values.has('daily')).toBe(false);
    expect(adapter.toRecords(storage)).toEqual([]);
    expect(game.root.dataset.state).toBe('title');
    game.controller.destroy();
  });
});
