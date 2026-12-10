import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameServices } from '../src/core/game-types';
import { LIMITS, mergeRecord, unitRecord, utf8Bytes, type ProgressRecord } from '../src/core/progress';
import lanternWorks from '../src/games/lantern-works';
import { LEVELS, NIGHT_LEVEL } from '../src/games/lantern-works/data/levels';
import { dialOptions } from '../src/games/lantern-works/parts';
import adapter from '../src/games/lantern-works/progress-adapter';
import { defaultSave, isUnlocked, loadSave, nextLevel, nightUnlocked, recordWin, writeSave, type Save } from '../src/games/lantern-works/save';
import { parseScript, runScript } from '../src/games/lantern-works/script';
import { applyEdit, buildOf, createSim, starsOf, trayLeft } from '../src/games/lantern-works/sim';
import type { LevelDef, PartKind } from '../src/games/lantern-works/types';
import { adapterContract, memoryStorage, type MemoryStorage } from './fixtures/adapter-contract';
import { SOLUTIONS } from './lantern-works-solutions';
import { flagRecord } from '../src/games/_shared/progress-kit';
import { createI18n } from '../src/games/lantern-works/i18n';

const stamp = (records: ProgressRecord[]) => records.map((record) => ({ ...record, updatedAt: 5000, firstClearedAt: record.status === 2 ? 4000 : 0 }));
const DAILY = { lastKey: '2026-12-09', streak: 2, bestStreak: 5, played: 8, scores: { '2026-12-09': 140 } };

// ---- the mounted game, with a frame loop the test turns by hand
type Handle = { save: Save; screen: string; play: { sim: { status: string } } | null; openLevel(id: string): void; closeCard(): void; edit(e: unknown): unknown; run(): void; mapScreen(): void; titleScreen(): void };
const realRaf = globalThis.requestAnimationFrame;
afterEach(() => { globalThis.requestAnimationFrame = realRaf; vi.unstubAllGlobals(); document.body.replaceChildren(); });
function mount(storage: MemoryStorage, extra: Partial<GameServices> = {}) {
  let queued: FrameRequestCallback | null = null, now = 0;
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => { queued = cb; return 1; }) as typeof requestAnimationFrame;
  const host = document.createElement('div'); document.body.append(host);
  const services: GameServices = { storage, sound: { muted: true, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() }, random: () => 0.5, reportScore: vi.fn(), reportComplete: vi.fn(), isReducedMotion: true, ...extra };
  const controller = lanternWorks.mount(host, services);
  const root = host.firstElementChild as HTMLElement;
  const frames = (n: number) => { for (let i = 0; i < n && queued; i++) { const cb: FrameRequestCallback = queued; queued = null; now += 100; cb(now); } };
  return { root, controller, frames, handle: (root as unknown as { __lw: Handle }).__lw };
}
/** Play levels in the game itself, as a player would: place the reference build, press Run, watch it deliver. */
function playLevels(storage: MemoryStorage, plays: [id: string, solution: string][]): void {
  const game = mount(storage);
  for (const [id, solution] of plays) {
    game.handle.openLevel(id); game.handle.closeCard();
    for (const timed of parseScript(SOLUTIONS[id][solution])) { expect(timed.at, 'pick a solution without timed edits').toBe(0); game.handle.edit(timed.edit); }
    game.handle.run();
    for (let i = 0; i < 400 && !game.handle.save.levels[id]?.stars[0]; i++) game.frames(5);
    expect(game.handle.save.levels[id]?.stars[0], `${id} delivered`).toBe(true);
    game.handle.titleScreen();
  }
  game.controller.destroy(); document.body.replaceChildren();
}
/** A whole campaign as the reference solutions deliver it, folded into a save by the game's own functions. */
function campaignSave(upTo = LEVELS.length, pick: (names: string[]) => string = (names) => names[0]): Save {
  const save = defaultSave(); save.lang = 'en';
  for (const l of LEVELS.slice(0, upTo)) {
    const result = runScript(l, SOLUTIONS[l.id][pick(Object.keys(SOLUTIONS[l.id]))], 4000), stars = starsOf(result.sim);
    recordWin(save, l.id, [stars.delivered, stars.tidy, stars.swift], result.maxParts, result.wonAt!);
    save.levels[l.id].build = buildOf(result.sim);
  }
  return save;
}
const stored = (save: Save): unknown => { const storage = memoryStorage(); writeSave(storage, save); return storage.values.get('save'); };

// ---- saves the game really writes
const played = memoryStorage();
playLevels(played, [['1-1', 'straight'], ['1-2', 'over'], ['1-3', 'line']]);
const PLAYED = played.values.get('save') as Save;
const half = campaignSave(10); half.night = { best: 180, shifts: 4, build: half.levels['1-5'].build }; half.speed = 2; half.settings.glyphs = true;
const full = campaignSave(); full.night = { best: 420, shifts: 31 };

adapterContract('Lantern Works', adapter, {
  saveKeys: ['save'],
  samples: [
    { name: 'a new player', keys: {} },
    { name: 'three levels played in the game itself', keys: { save: PLAYED } },
    { name: 'half the campaign, Night Shift and a daily streak', keys: { save: stored(half), daily: DAILY } },
    { name: 'the whole campaign', keys: { save: stored(full), daily: { ...DAILY, bestStreak: 30, played: 44 } } }
  ]
});

describe('Lantern Works adapter', () => {
  it('a save written by playing the game: one record per delivered level with its stars, flags and both bests', () => {
    expect(PLAYED.v).toBe(1);
    expect(Object.keys(PLAYED.levels)).toEqual(['1-1', '1-2', '1-3']);
    const records = adapter.toRecords(memoryStorage({ save: PLAYED }));
    for (const id of ['1-1', '1-2', '1-3']) {
      const rec = PLAYED.levels[id], main = records.find((record) => record.unit === id)!;
      expect(rec.build!.length).toBeGreaterThan(0);
      expect(main).toEqual(unitRecord(id, { stars: rec.stars.filter(Boolean).length, best: rec.bestBeats!, better: 'low' }));
      expect(records.some((record) => record.unit === `${id}:tidy`)).toBe(rec.stars[1]);
      expect(records.some((record) => record.unit === `${id}:swift`)).toBe(rec.stars[2]);
      expect(records.find((record) => record.unit === `${id}:parts`)).toEqual(unitRecord(`${id}:parts`, { kind: 'mode', status: 1, best: rec.bestParts!, better: 'low' }));
    }
    expect(adapter.resumeUnit!(memoryStorage({ save: PLAYED }))).toBe('1-4');
  });

  it('reports a hand-written save exactly: level, Tidy and Swift as their own units, fewest parts, the level being built, Night Shift and the daily', () => {
    const save = { v: 1, lang: 'zh', levels: {
      '1-1': { stars: [true, true, false], bestParts: 6, bestBeats: 19 },
      '1-2': { stars: [true, false, true], bestParts: 11, bestBeats: 18 },
      '1-3': { stars: [true, false, false], bestParts: null, bestBeats: null }, // what the game's unlock hook writes
      '1-4': { stars: [false, false, false], bestParts: null, bestBeats: null, build: [{ kind: 'belt', x: 1, y: 1, dir: 0 }] },
      '2-1': { stars: [false, true, true], bestParts: 3, bestBeats: 3 } // never delivered: nothing to report
    }, night: { best: 75, shifts: 3 }, settings: { sfx: 0.8, music: 0.5, glyphs: false, reduced: false }, seen: [], speed: 1 };
    const storage = memoryStorage({ save, daily: DAILY });
    expect(adapter.toRecords(storage)).toEqual([
      unitRecord('1-1', { stars: 2, best: 19, better: 'low' }), flagRecord('1-1:tidy'), unitRecord('1-1:parts', { kind: 'mode', status: 1, best: 6, better: 'low' }),
      unitRecord('1-2', { stars: 2, best: 18, better: 'low' }), flagRecord('1-2:swift'), unitRecord('1-2:parts', { kind: 'mode', status: 1, best: 11, better: 'low' }),
      unitRecord('1-3', { stars: 1 }),
      unitRecord('1-4', { status: 1 }),
      unitRecord('night', { kind: 'mode', status: 1, best: 75, better: 'high', plays: 3 }),
      unitRecord('daily', { kind: 'mode', status: 2, best: 5, better: 'high', plays: 8 })
    ]);
    expect(adapter.progressKeys).toEqual(['save', 'daily']);
    expect(adapter.deviceKeys ?? []).toEqual([]);
  });

  it('a better remote raises the save and nothing else: stars, both bests, unlocks; builds, settings, language and speed stay', () => {
    const mine = campaignSave(2); mine.lang = 'zh'; mine.speed = 4; mine.settings = { sfx: 0.2, music: 0, glyphs: true, reduced: true }; mine.seen = ['x'];
    mine.levels['1-1'] = { ...mine.levels['1-1'], stars: [true, false, false], bestParts: 9, bestBeats: 30 };
    mine.levels['1-3'] = { stars: [false, false, false], bestParts: null, bestBeats: null, build: [{ kind: 'belt', x: 1, y: 1, dir: 0 }] };
    const storage = memoryStorage({ save: stored(mine), daily: { ...DAILY, bestStreak: 2, played: 2 } });
    const before = loadSave(storage);
    adapter.absorb(storage, stamp([
      unitRecord('1-1', { stars: 3, best: 16, better: 'low' }), flagRecord('1-1:tidy'), flagRecord('1-1:swift'), unitRecord('1-1:parts', { kind: 'mode', status: 1, best: 6, better: 'low' }),
      unitRecord('1-3', { stars: 2, best: 25, better: 'low' }), flagRecord('1-3:tidy'), unitRecord('1-3:parts', { kind: 'mode', status: 1, best: 7, better: 'low' }),
      unitRecord('1-4', { stars: 1 }), unitRecord('1-5', { stars: 1, best: 60, better: 'low' }), unitRecord('2-1', { status: 1 }),
      unitRecord('night', { kind: 'mode', status: 1, best: 90, better: 'high', plays: 6 }), unitRecord('daily', { kind: 'mode', best: 9, plays: 20 })
    ]));
    const save = loadSave(storage);
    expect(save.levels['1-1']).toEqual({ ...before.levels['1-1'], stars: [true, true, true], bestParts: 6, bestBeats: 16 });
    expect(save.levels['1-2']).toEqual(before.levels['1-2']);
    expect(save.levels['1-3']).toEqual({ stars: [true, true, false], bestParts: 7, bestBeats: 25, build: before.levels['1-3'].build }); // the build in progress is kept
    expect(save.levels['1-4']).toEqual({ stars: [true, false, false], bestParts: null, bestBeats: null }); // delivered, no number given
    expect(save.levels['1-5']).toEqual({ stars: [true, false, false], bestParts: null, bestBeats: 60 });
    expect(save.levels['2-1']).toBeUndefined(); // "started" is not "delivered"
    expect(save.night).toEqual({ best: 90, shifts: 6 });
    expect(save).toMatchObject({ v: 1, lang: 'zh', speed: 4, settings: { sfx: 0.2, music: 0, glyphs: true, reduced: true }, seen: ['x'] });
    expect(isUnlocked(save, '2-1')).toBe(true); expect(isUnlocked(save, '2-2')).toBe(false); expect(nightUnlocked(save)).toBe(true);
    expect(nextLevel(save)!.id).toBe('2-1'); expect(adapter.resumeUnit!(storage)).toBe('2-1');
    expect(storage.get('daily', null)).toEqual({ ...DAILY, bestStreak: 9, played: 20 });
    expect(storage.writes).toEqual(['save', 'daily']); // one write each
  });

  it('Tidy on one device and Swift on another: the account, and then both devices, hold both', () => {
    const base = { v: 1, lang: 'en', night: { best: 0, shifts: 0 }, settings: { sfx: 0.8, music: 0.5, glyphs: false, reduced: false }, seen: [], speed: 1 };
    const a = memoryStorage({ save: { ...base, levels: { '1-1': { stars: [true, true, false], bestParts: 6, bestBeats: 22 } } } });
    const b = memoryStorage({ save: { ...base, levels: { '1-1': { stars: [true, false, true], bestParts: 9, bestBeats: 15 } } } });
    const merged = new Map<string, ProgressRecord>();
    for (const record of [...stamp(adapter.toRecords(a)), ...stamp(adapter.toRecords(b))]) merged.set(record.unit, merged.has(record.unit) ? mergeRecord(merged.get(record.unit)!, record) : record);
    for (const storage of [a, b]) {
      adapter.absorb(storage, [...merged.values()]);
      expect(loadSave(storage).levels['1-1']).toEqual({ stars: [true, true, true], bestParts: 6, bestBeats: 15 });
    }
    expect(adapter.toRecords(a)).toEqual(adapter.toRecords(b));
    expect(adapter.toRecords(a)[0]).toEqual(unitRecord('1-1', { stars: 3, best: 15, better: 'low' }));
  });

  it('never lowers: fewer stars, slower and larger bests, a lower Night score write nothing', () => {
    const keys = { save: stored(half), daily: DAILY };
    const storage = memoryStorage(keys);
    adapter.absorb(storage, stamp([
      unitRecord('1-1', { stars: 1, best: 999, better: 'low' }), unitRecord('1-1:parts', { kind: 'mode', status: 1, best: 14, better: 'low' }),
      unitRecord('1-2', { status: 1 }), unitRecord('night', { kind: 'mode', status: 1, best: 3, better: 'high', plays: 1 }), unitRecord('daily', { kind: 'mode', best: 1, plays: 1 })
    ]));
    expect(storage.writes).toEqual([]);
    expect(Object.fromEntries(storage.values)).toEqual(JSON.parse(JSON.stringify(keys)));
  });

  it('takes nothing the game could not hold: stars of an undelivered level, impossible bests, Night Shift while it is locked', () => {
    const storage = memoryStorage({ save: stored(campaignSave(1)) });
    const before = loadSave(storage);
    adapter.absorb(storage, stamp([
      flagRecord('1-3:tidy'), flagRecord('1-3:swift'), unitRecord('1-3:parts', { kind: 'mode', status: 1, best: 2, better: 'low' }), // 1-3 itself is not delivered anywhere
      unitRecord('1-1', { stars: 99, best: 0, better: 'low' }), // no run takes zero beats
      unitRecord('1-1:parts', { kind: 'mode', status: 1, best: -4, better: 'low' }),
      unitRecord('9-9', { stars: 3 }), unitRecord('night', { kind: 'mode', status: 1, best: 500, better: 'high', plays: 9 }), unitRecord('daily', { kind: 'mode', best: 9, plays: 20 }) // Night Shift opens with 1-5
    ]));
    expect(storage.writes).toEqual([]);
    expect(loadSave(storage)).toEqual(before);
    // more parts than the tray of 1-2 holds is not a result of 1-2; a best in the wrong direction is no best
    adapter.absorb(storage, stamp([unitRecord('1-2', { stars: 3, best: 12, better: 'high' }), unitRecord('1-2:parts', { kind: 'mode', status: 1, best: 500, better: 'low' })]));
    expect(loadSave(storage).levels['1-2']).toEqual({ stars: [true, false, false], bestParts: null, bestBeats: null });
    expect(nightUnlocked(loadSave(storage))).toBe(false);
  });

  it('resumeUnit is the title button\'s level: 1-1 for a new player, the first undelivered one, none after the campaign', () => {
    expect(adapter.resumeUnit!(memoryStorage())).toBe('1-1');
    expect(adapter.resumeUnit!(memoryStorage({ save: stored(half) }))).toBe('3-1');
    expect(adapter.resumeUnit!(memoryStorage({ save: stored(full) }))).toBeUndefined();
  });

  it('reads the saves the game still accepts: no version, missing fields, unknown levels', () => {
    const old = { levels: { '1-1': { stars: [1, 0, 1], bestBeats: 14 }, '1-2': { stars: [true] }, 'x-9': { stars: [true, true, true], bestParts: 1, bestBeats: 1 }, '1-3': 'nope' } };
    const storage = memoryStorage({ save: old });
    expect(adapter.toRecords(storage)).toEqual([unitRecord('1-1', { stars: 2, best: 14, better: 'low' }), flagRecord('1-1:swift'), unitRecord('1-2', { stars: 1 })]);
    adapter.absorb(storage, stamp([unitRecord('1-3', { stars: 1, best: 20, better: 'low' })]));
    const save = storage.get<Save>('save', defaultSave());
    expect(save.v).toBe(1); // written back in the current form
    expect(save.levels['1-3']).toEqual({ stars: [true, false, false], bestParts: null, bestBeats: 20 });
    expect(save.levels['x-9']).toEqual({ stars: [true, true, true], bestParts: 1, bestBeats: 1 }); // kept as the game's loader keeps it
  });

  it('"continue" in the game itself: a second device that absorbed the account shows the same map and the same next level', () => {
    const first = memoryStorage({ save: PLAYED });
    const second = memoryStorage({ save: { ...defaultSave(), lang: 'en' } });
    adapter.absorb(second, stamp(adapter.toRecords(first)));
    const { root, handle, controller } = mount(second);
    const play = root.querySelector<HTMLButtonElement>('.lw-menu .lw-btn.primary')!;
    expect(play.textContent).toContain('Continue'); expect(play.textContent).toContain('1-4');
    play.click();
    expect((handle.play as unknown as { level: LevelDef }).level.id).toBe('1-4');
    handle.mapScreen();
    const node = (id: string) => [...root.querySelectorAll<HTMLButtonElement>('.lw-node')].find((el) => el.querySelector('.id')!.textContent === id)!;
    for (const id of ['1-1', '1-2', '1-3']) expect(node(id).querySelectorAll('.st .on').length, id).toBe(PLAYED.levels[id].stars.filter(Boolean).length);
    expect(node('1-4').disabled).toBe(false); expect(node('1-4').classList.contains('current')).toBe(true);
    expect(node('1-5').disabled).toBe(true);
    const total = ['1-1', '1-2', '1-3'].reduce((n, id) => n + PLAYED.levels[id].stars.filter(Boolean).length, 0);
    expect(root.querySelector('.lw-chip')!.textContent).toBe(`★ ${total}/${LEVELS.length * 3}`);
    controller.destroy();
  });

  it('"Reset progress" asks first, then tells the account before it clears the save, the builds and the daily streak', () => {
    const storage = memoryStorage({ save: { ...(stored(half) as Save), lang: 'en' }, daily: DAILY });
    const seen: string[] = [];
    const reset = vi.fn(() => { seen.push(JSON.stringify(storage.get('save', null))); });
    const answer = vi.fn(() => false); vi.stubGlobal('confirm', answer);
    const { root, controller } = mount(storage, { resetProgress: reset });
    const open = () => { [...root.querySelectorAll<HTMLButtonElement>('.lw-menu .lw-btn')].find((el) => el.textContent === 'Settings')?.click(); return [...root.querySelectorAll<HTMLButtonElement>('.lw-set .lw-btn')].find((el) => el.textContent === 'Reset progress')!; };
    open().click();
    expect(answer).toHaveBeenCalledTimes(1); expect(reset).not.toHaveBeenCalled(); // asking is not doing
    // The question names what goes, the daily streak included, and that a logged-in player's other devices follow.
    expect(answer).toHaveBeenCalledWith(createI18n('en').t('settings.resetConfirm'));
    for (const lang of ['en', 'zh'] as const) { const text = createI18n(lang).t('settings.resetConfirm'); expect(text).toContain(createI18n(lang).t('daily.title')); expect(text).toContain(createI18n(lang).t('night.title')); expect(text).toMatch(lang === 'en' ? /streak.*other devices/ : /连胜.*其他设备/); }
    expect(loadSave(storage).levels['1-1'].stars[0]).toBe(true);
    answer.mockReturnValue(true);
    open().click();
    expect(reset).toHaveBeenCalledTimes(1);
    expect(seen[0]).toContain('"1-1"'); // called first: the save was still whole
    const save = loadSave(storage);
    expect(save).toEqual({ ...defaultSave(), lang: 'en', settings: half.settings });
    expect(storage.values.has('daily')).toBe(false);
    expect(adapter.toRecords(storage)).toEqual([]);
    expect(root.querySelector('.lw-menu .lw-btn.primary')!.textContent).toContain('Start');
    controller.destroy();
  });
});

describe('Lantern Works: the save stays inside what one synced value may weigh', () => {
  /** The largest build the game lets a player make on a level: the whole tray on the floor, every dial at its longest. */
  function fullest(l: LevelDef) {
    const sim = createSim(l, 1), kinds = (Object.keys(l.tray) as PartKind[]).sort((a, b) => Number(a === 'belt') - Number(b === 'belt'));
    for (let y = 0; y < sim.h; y++) for (let x = 0; x < sim.w; x++) for (const kind of kinds) {
      if (trayLeft(sim, kind) <= 0) continue;
      const dial = [...dialOptions(kind, l)].sort((a, b) => b.length - a.length)[0];
      if (applyEdit(sim, { op: 'place', kind, x, y, dir: 3, dial, flip: true }) === null) break;
    }
    return buildOf(sim);
  }
  const bytes = (save: Save) => utf8Bytes(JSON.stringify(stored(save)));

  it('a whole campaign as the reference solutions build it is about 13 KB', () => {
    const size = bytes(full);
    expect(size).toBeGreaterThan(8_000); // the builds really are in there
    expect(size).toBeLessThan(20_000);
  });
  it('the largest save the game can write (every tray emptied onto every floor, Night Shift too) is under half the limit', () => {
    const save = campaignSave(); save.lang = 'zh';
    let parts = 0;
    for (const l of LEVELS) { save.levels[l.id].build = fullest(l); save.levels[l.id].stars = [true, true, true]; parts += save.levels[l.id].build!.length; }
    save.night = { best: 999_999, shifts: 99_999, build: fullest(NIGHT_LEVEL) };
    save.seen = Array.from({ length: 200 }, (_, i) => `a-tip-with-quite-a-long-name-${i}`); // the loader keeps at most 200
    expect(parts).toBeGreaterThan(500);
    const size = bytes(save);
    expect(size).toBeGreaterThan(20_000);
    expect(size).toBeLessThan(LIMITS.valueBytes / 2);
    // and the adapter still reads it whole
    const storage = memoryStorage({ save: stored(save) });
    expect(adapter.toRecords(storage).filter((record) => record.kind === 'level' && !record.unit.includes(':')).length).toBe(LEVELS.length);
  });
});
