import { afterEach, describe, expect, it, vi } from 'vitest';
import { catalog, hasProgressAdapter, loadGame, loadProgressAdapter } from '../src/core/catalog';
import type { GameServices } from '../src/core/game-types';
import { unitRecord, type ProgressRecord } from '../src/core/progress';
import plusPals from '../src/games/plus-pals';
import { LEVELS as PP_LEVELS } from '../src/games/plus-pals/levels';
import { nextUnplayed, ordered, parseSave, unlockedIds } from '../src/games/plus-pals/progress';
import plusPalsAdapter from '../src/games/plus-pals/progress-adapter';
import tideBell, { unlockedIds as tideUnlocked } from '../src/games/tide-bell';
import { LEVELS as TB_LEVELS } from '../src/games/tide-bell/levels';
import tideBellAdapter from '../src/games/tide-bell/progress-adapter';
import { readSave, resumeLevel } from '../src/games/tide-bell/save';
import { adapterContract, memoryStorage, type MemoryStorage } from './fixtures/adapter-contract';

const stamp = (records: ProgressRecord[]) => records.map((record) => ({ ...record, updatedAt: 5000, firstClearedAt: record.status === 2 ? 4000 : 0 }));
function services(storage: MemoryStorage, extra: Partial<GameServices> = {}): GameServices {
  return { storage, sound: { muted: true, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() }, random: () => 0.5, reportScore: vi.fn(), reportComplete: vi.fn(), isReducedMotion: true, ...extra };
}
const raf = globalThis.requestAnimationFrame;
afterEach(() => { globalThis.requestAnimationFrame = raf; document.body.replaceChildren(); });
function mount(module: typeof plusPals, storage: MemoryStorage, extra: Partial<GameServices> = {}) {
  globalThis.requestAnimationFrame = (() => 1) as typeof requestAnimationFrame;
  const host = document.createElement('div'); document.body.append(host);
  const controller = module.mount(host, services(storage, extra));
  return { host, controller, root: host.firstElementChild as HTMLElement };
}

describe('where adapters live', () => {
  it('a game has `progress` exactly when it has src/games/<slug>/progress-adapter.ts, and they are the same object', async () => {
    const withAdapter: string[] = [];
    for (const game of catalog) {
      const module = await loadGame(game.slug);
      expect(!!module.progress, `${game.slug}: module.progress and progress-adapter.ts must come together`).toBe(hasProgressAdapter(game.slug));
      if (module.progress) { expect(await loadProgressAdapter(game.slug)).toBe(module.progress); withAdapter.push(game.slug); }
      expect(game.slug).toMatch(/^[a-z0-9][a-z0-9-]{0,39}$/); // the API's rule for a game id
    }
    expect(withAdapter).toEqual(expect.arrayContaining(['plus-pals', 'tide-bell']));
    expect(await loadProgressAdapter('snake')).toBeUndefined();
  });
});

// ================================================================================================ Plus Pals
const ppOrder = ordered().map((level) => level.id);
const ppSave = (stars: Record<string, number>, more: Record<string, unknown> = {}) => ({ v: 1, stars, tier: 'sapling', missed: { 7: 2 }, endlessBest: 0, lang: 'zh', voice: false, ...more });
const ppDaily = { lastKey: '2026-12-09', streak: 2, bestStreak: 4, played: 9, scores: { '2026-12-09': 3 } };
adapterContract('Plus Pals', plusPalsAdapter, {
  saveKeys: ['save'],
  samples: [
    { name: 'a new player', keys: {} },
    { name: 'one level in', keys: { save: ppSave({ '1-1': 3 }, { last: '1-2' }) } },
    { name: 'mid-campaign with a daily streak and an endless run', keys: { save: ppSave(Object.fromEntries(ppOrder.slice(0, 13).map((id, i) => [id, (i % 3) + 1])), { last: ppOrder[12], endlessBest: 6 }), daily: ppDaily } },
    { name: 'everything cleared', keys: { save: ppSave(Object.fromEntries(ppOrder.map((id) => [id, 3])), { endlessBest: 21, last: ppOrder[ppOrder.length - 1] }), daily: { ...ppDaily, bestStreak: 30, played: 44 } } }
  ]
});

describe('Plus Pals adapter', () => {
  it('reports each cleared level with its stars, the level just opened, endless and the daily', () => {
    const storage = memoryStorage({ save: ppSave({ '1-1': 3, '1-2': 1 }, { last: '1-3', endlessBest: 5 }), daily: ppDaily });
    expect(plusPalsAdapter.toRecords(storage)).toEqual([
      unitRecord('1-1', { stars: 3 }), unitRecord('1-2', { stars: 1 }), unitRecord('1-3', { status: 0 }),
      unitRecord('endless', { kind: 'mode', status: 1, best: 5, better: 'high' }),
      unitRecord('daily', { kind: 'mode', status: 2, best: 4, better: 'high', plays: 9 })
    ]);
    expect(plusPalsAdapter.resumeUnit!(storage)).toBe('1-3');
    expect(plusPalsAdapter.resumeUnit!(memoryStorage())).toBe('1-1');
    expect(PP_LEVELS.length).toBe(40);
  });
  it('a better remote raises the save: stars, unlocks, stickers and the play button all follow; settings are untouched', () => {
    const storage = memoryStorage({ save: ppSave({ '1-1': 1 }, { last: '1-1' }), daily: { ...ppDaily, bestStreak: 1, played: 1 } });
    plusPalsAdapter.absorb(storage, stamp([unitRecord('1-1', { stars: 3 }), unitRecord('1-2', { stars: 2 }), unitRecord('1-3', { stars: 0 }), unitRecord('2-1', { status: 1 }), unitRecord('endless', { kind: 'mode', status: 1, best: 12 }), unitRecord('daily', { kind: 'mode', best: 8, plays: 20 })]));
    const save = parseSave(storage.get('save', null));
    expect(save.stars).toEqual({ '1-1': 3, '1-2': 2, '1-3': 1 }); // a clear with no stars still counts as cleared; "started" does not
    expect(save.endlessBest).toBe(12);
    expect(save).toMatchObject({ tier: 'sapling', lang: 'zh', voice: false, missed: { 7: 2 }, last: '1-1' });
    expect([...unlockedIds(save.stars)]).toEqual(['1-1', '1-2', '1-3', '1-4']);
    expect(nextUnplayed(save)?.id).toBe('1-4');
    expect(storage.get('daily', null)).toEqual({ ...ppDaily, bestStreak: 8, played: 20 }); // the streak in progress stays this device's
  });
  it('never lowers: fewer stars, a shorter run, a shorter streak change nothing', () => {
    const keys = { save: ppSave({ '1-1': 3, '1-2': 3 }, { endlessBest: 9 }), daily: ppDaily };
    const storage = memoryStorage(keys);
    plusPalsAdapter.absorb(storage, stamp([unitRecord('1-1', { stars: 1 }), unitRecord('endless', { kind: 'mode', status: 1, best: 2 }), unitRecord('daily', { kind: 'mode', best: 1, plays: 1 }), unitRecord('1-2', { status: 1, stars: 9 })]));
    expect(Object.fromEntries(storage.values)).toEqual(keys); expect(storage.writes).toEqual([]);
    plusPalsAdapter.absorb(storage, stamp([unitRecord('1-1', { stars: 99 })])); // more stars than a level has
    expect(parseSave(storage.get('save', null)).stars['1-1']).toBe(3);
  });
  it('"continue" in the game itself: a second device that absorbed the account shows the same map and the same next level', () => {
    const first = memoryStorage({ save: ppSave({ '1-1': 3, '1-2': 2 }, { lang: 'en' }) });
    const second = memoryStorage({ save: { v: 1, stars: {}, tier: 'sprout', missed: {}, endlessBest: 0, lang: 'en' } });
    plusPalsAdapter.absorb(second, stamp(plusPalsAdapter.toRecords(first)));
    const { root } = mount(plusPals, second);
    expect(root.querySelector('[data-act=play] b')!.textContent).toContain('1-3');
    (root as unknown as { __pp: { map(): void } }).__pp.map();
    const level = (id: string) => root.querySelector<HTMLButtonElement>(`[data-act=level][data-id="${id}"]`)!;
    expect(level('1-1').classList.contains('done')).toBe(true); expect(level('1-2').classList.contains('done')).toBe(true);
    expect(level('1-3').disabled).toBe(false); expect(level('1-3').classList.contains('current')).toBe(true);
    expect(level('1-4').disabled).toBe(true);
    expect(root.querySelector('[data-world="1"] .pp-world-stars')!.textContent).toContain('5/24');
  });
  it('the parent corner\'s reset calls services.resetProgress before it clears the save', () => {
    const storage = memoryStorage({ save: ppSave({ '1-1': 3 }, { lang: 'en' }), daily: ppDaily });
    const seen: string[] = [];
    const reset = vi.fn(() => { seen.push(JSON.stringify(storage.get('save', null))); });
    const { root } = mount(plusPals, storage, { resetProgress: reset });
    (root as unknown as { __pp: { parent(): void } }).__pp.parent();
    root.querySelector<HTMLElement>('[data-act=reset]')!.click();
    expect(reset).not.toHaveBeenCalled(); // asking is not doing
    root.querySelector<HTMLElement>('[data-act=reset-yes]')!.click();
    expect(reset).toHaveBeenCalledTimes(1);
    expect(seen[0]).toContain('"1-1":3'); // called first: the save was still whole
    expect(parseSave(storage.get('save', null))).toMatchObject({ stars: {}, tier: 'sapling', lang: 'en' });
    expect(storage.values.has('daily')).toBe(false);
    expect(plusPalsAdapter.toRecords(storage)).toEqual([]);
  });
});

// ================================================================================================ Tide Bell
const par = (id: string) => TB_LEVELS.find((level) => level.id === id)!.par;
const tbSave = (best: Record<string, number>, more: Record<string, unknown> = {}) => ({ v: 1, best, ghosts: Object.keys(best), lang: 'en', ...more });
adapterContract('Tide Bell', tideBellAdapter, {
  saveKeys: ['save'],
  samples: [
    { name: 'a new player', keys: {} },
    { name: 'two levels solved, a third opened', keys: { save: tbSave({ '1-1': par('1-1'), '1-2': par('1-2') + 4 }, { last: '1-3' }) } },
    { name: 'half way', keys: { save: tbSave(Object.fromEntries(TB_LEVELS.slice(0, 10).map((level, i) => [level.id, level.par + (i % 2) * 3])), { last: TB_LEVELS[10].id }), 'daily-cove': { key: '2026-12-10', rows: ['PG'], tide: 0, par: 1 } } },
    { name: 'everything solved in par', keys: { save: tbSave(Object.fromEntries(TB_LEVELS.map((level) => [level.id, level.par])), { last: TB_LEVELS[TB_LEVELS.length - 1].id }) } }
  ]
});

describe('Tide Bell adapter', () => {
  it('reports each solved level with its best moves (lower is better) and the game\'s own stars; the daily cache is device state', () => {
    const storage = memoryStorage({ save: tbSave({ '1-1': par('1-1'), '1-2': par('1-2') + 4 }, { last: '1-3' }), 'daily-cove': { key: 'x' } });
    expect(tideBellAdapter.toRecords(storage)).toEqual([
      unitRecord('1-1', { stars: 2, best: par('1-1'), better: 'low' }), unitRecord('1-2', { stars: 1, best: par('1-2') + 4, better: 'low' }), unitRecord('1-3', { status: 0 })
    ]);
    expect(tideBellAdapter.deviceKeys).toEqual(['daily-cove']);
    expect(tideBellAdapter.resumeUnit!(storage)).toBe('1-3');
    expect(tideBellAdapter.resumeUnit!(memoryStorage({ save: tbSave({ '1-1': 9 }, { last: '1-1' }) }))).toBe('1-2'); // the last level is solved: the first unsolved one
    expect(tideBellAdapter.resumeUnit!(memoryStorage())).toBe('1-1');
  });
  it('a better remote raises the save: fewer moves win, new levels are solved and unlock the next; language and last level stay', () => {
    const storage = memoryStorage({ save: tbSave({ '1-1': par('1-1') + 6 }, { last: '1-1', lang: 'zh' }) });
    tideBellAdapter.absorb(storage, stamp([unitRecord('1-1', { stars: 2, best: par('1-1'), better: 'low' }), unitRecord('1-2', { stars: 1, best: par('1-2') + 2, better: 'low' }), unitRecord('1-3', { status: 1 })]));
    const save = readSave(storage);
    expect(save.best).toEqual({ '1-1': par('1-1'), '1-2': par('1-2') + 2 });
    expect(save).toMatchObject({ lang: 'zh', last: '1-1' });
    expect(save.ghosts).toEqual(['1-1', '1-2']);
    expect([...tideUnlocked(save.best)]).toEqual(['1-1', '1-2', '1-3']);
    expect(resumeLevel(save).id).toBe('1-3');
  });
  it('never lowers a best, and reads a solved record without a usable number as "solved, not in par" (or par, when it has two stars)', () => {
    const storage = memoryStorage({ save: tbSave({ '1-1': par('1-1') }) });
    tideBellAdapter.absorb(storage, stamp([unitRecord('1-1', { stars: 1, best: par('1-1') + 9, better: 'low' })]));
    expect(storage.writes).toEqual([]);
    tideBellAdapter.absorb(storage, stamp([unitRecord('1-2', { stars: 1 }), unitRecord('1-3', { stars: 2 }), unitRecord('1-4', { stars: 1, best: 1, better: 'low' }), unitRecord('1-5', { stars: 1, best: 50, better: 'high' })]));
    const save = readSave(storage);
    expect(save.best).toEqual({ '1-1': par('1-1'), '1-2': 999, '1-3': par('1-3'), '1-4': par('1-4'), '1-5': 999 }); // nothing beats par
    tideBellAdapter.absorb(storage, stamp([unitRecord('1-2', { stars: 1, best: par('1-2') + 1, better: 'low' })]));
    expect(readSave(storage).best['1-2']).toBe(par('1-2') + 1);
  });
  it('"continue" in the game itself: a second device that absorbed the account opens at the same next level with the same menu', () => {
    const first = memoryStorage({ save: tbSave({ '1-1': par('1-1'), '1-2': par('1-2') + 1 }) });
    const second = memoryStorage();
    tideBellAdapter.absorb(second, stamp(tideBellAdapter.toRecords(first)));
    const { root, controller } = mount(tideBell as typeof plusPals, second);
    const handle = (root as unknown as { __tb: { level: string } }).__tb;
    expect(handle.level).toBe('1-3');
    root.querySelector<HTMLElement>('.tb-levels[data-act=levels]')!.click();
    const cell = (id: string) => root.querySelector<HTMLButtonElement>(`[data-act=level][data-id="${id}"]`)!;
    expect(cell('1-1').classList.contains('perfect')).toBe(true); expect(cell('1-2').classList.contains('done')).toBe(true); expect(cell('1-2').classList.contains('perfect')).toBe(false);
    expect(cell('1-3').disabled).toBe(false); expect(cell('1-4').disabled).toBe(true);
    controller.destroy();
  });
});
