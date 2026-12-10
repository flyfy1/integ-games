import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasProgressAdapter, loadProgressAdapter } from '../src/core/catalog';
import type { GameServices } from '../src/core/game-types';
import { unitRecord, type ProgressRecord } from '../src/core/progress';
import antRaid from '../src/games/ant-raid';
import adapter from '../src/games/ant-raid/progress-adapter';
import { PUZZLES } from '../src/games/ant-raid/puzzle/levels';
import { defaultPuzzleSave, isOpen, loadPuzzle, nextUp, recordRun, writePuzzle, type PuzzleSave } from '../src/games/ant-raid/puzzle/save';
import { applyScript } from '../src/games/ant-raid/puzzle/sim';
import { adapterContract, memoryStorage, type MemoryStorage } from './fixtures/adapter-contract';

const stamp = (records: ProgressRecord[]) => records.map((record) => ({ ...record, updatedAt: 5000, firstClearedAt: record.status === 2 ? 4000 : 0 }));
const ids = PUZZLES.map((level) => level.id);
const level = (id: string) => PUZZLES.find((l) => l.id === id)!;
/** The scent the level's reference plan costs, by the game's own rules. */
const refCost = (id: string) => applyScript(level(id), level(id).solution).plan.cost;
const withPar = PUZZLES.filter((l) => l.par !== undefined).map((l) => l.id);

const originalRaf = globalThis.requestAnimationFrame, originalCancel = globalThis.cancelAnimationFrame;
let frames: FrameRequestCallback[] = [], now = 0;
const live: { destroy(): void }[] = [];
const pump = (seconds: number) => { for (let i = 0; i < seconds * 20; i++) { const next = frames; frames = []; now += 50; for (const cb of next) cb(now); } };
const unmount = () => { for (const ctl of live.splice(0)) ctl.destroy(); globalThis.requestAnimationFrame = originalRaf; globalThis.cancelAnimationFrame = originalCancel; frames = []; document.body.replaceChildren(); };
afterEach(unmount);
type Handle = { save: PuzzleSave; screen: string | null; session: { mode: string; level: { id: string } } | null; play(id: string): void; solve(): boolean; go(name: string): void };
function mount(storage: MemoryStorage, extra: Partial<GameServices> = {}) {
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => { frames.push(cb); return frames.length; }) as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = (() => undefined) as typeof cancelAnimationFrame;
  const host = document.createElement('div'); document.body.append(host);
  const ctl = antRaid.mount(host, { storage, sound: { muted: true, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() }, random: () => 0.5, reportScore: vi.fn(), reportComplete: vi.fn(), isReducedMotion: true, ...extra });
  live.push(ctl);
  const root = host.querySelector('[data-ant-raid]') as HTMLElement & { __ar: Handle };
  return { root, ar: root.__ar, storage };
}
/** Win a level in the mounted game: open it, close its rule card, draw the reference plan, press Go, let it run. */
function win(m: ReturnType<typeof mount>, id: string) {
  m.ar.play(id);
  m.root.querySelector<HTMLElement>('[data-screen=rule] [data-action=ok], .ar-screen [data-action=ok]')?.click();
  if (!m.ar.solve()) throw new Error(`could not start ${id}`);
  for (let k = 0; k < 120 && !m.ar.save.levels[id]?.win; k++) pump(1);
  if (!m.ar.save.levels[id]?.win) throw new Error(`${id} was not won`);
}

/** A save the mounted game wrote: 1-1 and 1-2 won with their reference plans. */
function playedKeys(): Record<string, unknown> {
  const m = mount(memoryStorage());
  win(m, '1-1'); win(m, '1-2');
  const keys = Object.fromEntries(m.storage.values);
  unmount();
  return keys;
}
const played = playedKeys();
/** Saves built with the game's own save functions (what a run's end does: recordRun, then writePuzzle). */
function builtKeys(runs: [id: string, won: boolean, cost: number][], more: Partial<PuzzleSave> = {}): Record<string, unknown> {
  const storage = memoryStorage(), save = { ...defaultPuzzleSave(), ...more };
  for (const [id, won, cost] of runs) recordRun(save, id, won, cost, level(id).par);
  writePuzzle(storage, save);
  return Object.fromEntries(storage.values);
}
const middle = builtKeys([...ids.slice(0, 5).map((id, i): [string, boolean, number] => [id, true, refCost(id) + (i % 2) * 3]), [ids[5], false, 9], [ids[5], false, 9]], { lang: 'zh', settings: { music: 0.2, sfx: 0.3, reducedFx: true }, rules: ['trail'], scenes: ['p1-intro'], noticed: true });
const everything = builtKeys(ids.map((id) => [id, true, refCost(id)]));

adapterContract('Crumb Raiders (ant-raid)', adapter, {
  saveKeys: ['puzzle'],
  samples: [
    { name: 'a new player', keys: {} },
    { name: 'two puzzles won in the game itself', keys: played },
    { name: 'five won (some over par), the sixth failed twice', keys: middle },
    { name: 'a new player who still has the old campaign save', keys: { save: { v: 1, lang: 'zh', crystals: 9, levels: { '1-1': { win: true }, '1-2': { win: true } }, settings: { music: 0.1, sfx: 0.1 } } } },
    { name: 'everything won with the reference plans', keys: everything }
  ]
});

describe('Crumb Raiders adapter', () => {
  it('is wired to the module and found by the shell; the old campaign key stays on the device', async () => {
    expect(antRaid.progress).toBe(adapter);
    expect(hasProgressAdapter('ant-raid')).toBe(true);
    expect(await loadProgressAdapter('ant-raid')).toBe(adapter);
    expect(adapter.progressKeys).toEqual(['puzzle']); expect(adapter.deviceKeys).toEqual(['save']);
    expect(ids).toEqual(['1-1', '1-2', '1-3', '1-4', '1-5', '1-6', '2-1', '2-2', '2-3', '2-4']);
  });

  it('reads the save the game wrote: a won puzzle with its scent cost (lower is better), 2 stars when within par', () => {
    const save = played.puzzle as PuzzleSave;
    expect(save.levels).toEqual({ '1-1': { win: true, elegant: level('1-1').par !== undefined, fails: 0, best: refCost('1-1') }, '1-2': { win: true, elegant: level('1-2').par !== undefined, fails: 0, best: refCost('1-2') } });
    expect(adapter.toRecords(memoryStorage(played))).toEqual(['1-1', '1-2'].map((id) => unitRecord(id, { stars: level(id).par !== undefined ? 2 : 1, best: refCost(id), better: 'low' })));
    const records = adapter.toRecords(memoryStorage(middle));
    expect(records).toHaveLength(6);
    expect(records[5]).toEqual(unitRecord(ids[5], { status: 1 })); // failed only: started
    for (const record of records.slice(0, 5)) { const l = level(record.unit); expect(record.stars, record.unit).toBe(l.par !== undefined && record.best! <= l.par ? 2 : 1); }
    // The old campaign's clears are never read as puzzle clears.
    expect(adapter.toRecords(memoryStorage({ save: { v: 1, levels: { '1-1': { win: true } } } }))).toEqual([]);
  });

  it('a better remote raises the save: a lower cost and the par star win, new wins open the next puzzle; everything else in the save stays', () => {
    const id = withPar[0], par = level(id).par!;
    const start = builtKeys([[id, true, par + 4], [id, false, 0]], { lang: 'zh', settings: { music: 0.2, sfx: 0.3, reducedFx: true }, rules: ['trail'], scenes: ['p1-intro'], noticed: true });
    const before = start.puzzle as PuzzleSave;
    const storage = memoryStorage(start);
    const others = ids.filter((other) => other !== id).slice(0, 3);
    adapter.absorb(storage, stamp([
      unitRecord(id, { stars: 2, best: par - 1, better: 'low' }), unitRecord(others[0], { stars: 1, best: 40, better: 'low' }), unitRecord(others[1], { status: 1 }), unitRecord(others[2], { status: 0 })
    ]));
    expect(storage.writes).toEqual(['puzzle']);
    expect(storage.values.get('puzzle')).toEqual({
      ...before, w: before.w + 1,
      levels: { [id]: { win: true, elegant: true, fails: 1, best: par - 1 }, [others[0]]: { win: true, elegant: false, fails: 0, best: 40 } }
    });
    const save = loadPuzzle(storage).save;
    expect(save).toMatchObject({ lang: 'zh', settings: { music: 0.2, sfx: 0.3, reducedFx: true }, rules: ['trail'], scenes: ['p1-intro'], noticed: true });
  });

  it('unlocks follow: the puzzle after a newly won one is open, and Continue points at it', () => {
    const storage = memoryStorage(played);
    adapter.absorb(storage, stamp(['1-3', '1-4'].map((id) => unitRecord(id, { stars: 1, best: refCost(id) + 2, better: 'low' }))));
    const save = loadPuzzle(storage).save;
    expect(ids.filter((id) => isOpen(save, id))).toEqual(['1-1', '1-2', '1-3', '1-4', '1-5']);
    expect(nextUp(save)).toBe('1-5'); expect(adapter.resumeUnit!(storage)).toBe('1-5');
  });

  it('a worse remote writes nothing', () => {
    const storage = memoryStorage(middle);
    adapter.absorb(storage, stamp([...ids.slice(0, 5).map((id) => unitRecord(id, { stars: 1, best: 500, better: 'low' })), unitRecord(ids[0], { stars: 0 }), unitRecord(ids[5], { status: 1, stars: 2, best: 1, better: 'low' }), unitRecord(ids[6], { status: 0 })]));
    expect(storage.writes).toEqual([]); expect(Object.fromEntries(storage.values)).toEqual(middle);
  });

  it('clamps what the game cannot produce, and a win with no usable number is still a win', () => {
    const noPar = PUZZLES.find((l) => l.par === undefined)!.id, id = withPar[0], other = withPar[1];
    const storage = memoryStorage();
    adapter.absorb(storage, stamp([
      unitRecord(noPar, { stars: 99, best: -3, better: 'low' }), unitRecord(id, { stars: 99 }), unitRecord(other, { stars: 1, best: 1e9, better: 'low' }),
      unitRecord('9-9', { stars: 2, best: 1, better: 'low' }), unitRecord(withPar[2], { kind: 'mode', stars: 2 })
    ]));
    expect(loadPuzzle(storage).save.levels).toEqual({
      [noPar]: { win: true, elegant: false, fails: 0, best: null }, // no par star on a puzzle without par, no cost below 1
      [id]: { win: true, elegant: true, fails: 0, best: level(id).par },
      [other]: { win: true, elegant: false, fails: 0, best: 999 }
    });
    expect(adapter.toRecords(storage).find((record) => record.unit === noPar)).toEqual(unitRecord(noPar, { stars: 1 }));
    adapter.absorb(storage, stamp([unitRecord(noPar, { stars: 1, best: 7, better: 'low' })])); // the number arrives later
    expect(loadPuzzle(storage).save.levels[noPar].best).toBe(7);
  });

  it('resumeUnit: 1-1 for a new player, the first puzzle not won in the middle, the last one when all are won', () => {
    expect(adapter.resumeUnit!(memoryStorage())).toBe('1-1');
    expect(adapter.resumeUnit!(memoryStorage(played))).toBe('1-3');
    expect(adapter.resumeUnit!(memoryStorage(middle))).toBe(ids[5]);
    expect(adapter.resumeUnit!(memoryStorage(everything))).toBe(ids[ids.length - 1]);
  });

  it('"continue" in the game itself: a second device that absorbed the account shows the same puzzles as cleared and Continue opens the same one', () => {
    const second = memoryStorage();
    adapter.absorb(second, stamp(adapter.toRecords(memoryStorage(middle))));
    const m = mount(second);
    expect(m.ar.screen).toBe('title');
    const playButton = m.root.querySelector<HTMLElement>('[data-action=play]')!;
    expect(playButton.textContent).toContain(ids[5]);
    m.ar.go('levels');
    const cells = [...m.root.querySelectorAll<HTMLButtonElement>('[data-level]')];
    expect(cells.map((cell) => cell.dataset.level)).toEqual(ids);
    const mine = loadPuzzle(memoryStorage(middle)).save;
    for (const cell of cells) {
      const id = cell.dataset.level!, rec = mine.levels[id], text = cell.querySelector('small')!.textContent!;
      expect([id, cell.disabled, text.includes('✓'), text.includes('★')]).toEqual([id, !isOpen(mine, id), !!rec?.win, !!rec?.win && rec.elegant]);
    }
    expect(cells.filter((cell) => !cell.disabled)).toHaveLength(6);
    m.ar.go('title');
    m.root.querySelector<HTMLElement>('[data-action=play]')!.click();
    expect(m.ar.session).not.toBeNull();
    expect(m.ar.session!.level.id).toBe(ids[5]);
  });

  it('the settings screen\'s reset calls services.resetProgress once, on the confirming second tap and before the save is cleared', () => {
    const storage = memoryStorage(middle), seen: string[] = [];
    const reset = vi.fn(() => { seen.push(JSON.stringify(storage.get('puzzle', null))); });
    const m = mount(storage, { resetProgress: reset });
    m.ar.go('settings');
    const button = () => m.root.querySelector<HTMLElement>('[data-action=reset]')!;
    button().click();
    expect(reset).not.toHaveBeenCalled(); // the first tap only asks
    expect(Object.keys(m.ar.save.levels)).toHaveLength(6);
    button().click();
    expect(reset).toHaveBeenCalledTimes(1);
    expect(seen[0]).toContain('"1-1":{"win":true'); // called first: the save was still whole
    const after = loadPuzzle(storage).save;
    expect(after.levels).toEqual({}); expect(after).toMatchObject({ lang: 'zh', settings: { music: 0.2, sfx: 0.3, reducedFx: true }, noticed: true });
    expect(adapter.toRecords(storage)).toEqual([]);
    expect(m.ar.screen).toBe('title');
  });
});
