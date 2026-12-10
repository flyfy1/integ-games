import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasProgressAdapter, loadProgressAdapter } from '../src/core/catalog';
import type { GameServices } from '../src/core/game-types';
import { unitRecord, type ProgressRecord } from '../src/core/progress';
import pebblePutt from '../src/games/pebble-putt';
import { HOLES } from '../src/games/pebble-putt/holes';
import adapter from '../src/games/pebble-putt/progress-adapter';
import { blankSave, isUnlocked, loadSave, nextHole, recordHole, writeSave, type Save } from '../src/games/pebble-putt/save';
import { adapterContract, memoryStorage, type MemoryStorage } from './fixtures/adapter-contract';

const stamp = (records: ProgressRecord[]) => records.map((record) => ({ ...record, updatedAt: 5000, firstClearedAt: record.status === 2 ? 4000 : 0 }));
const par = (id: number) => HOLES.find((hole) => hole.id === id)!.par;
/** A save written by the game's own functions (what finishing a hole does: recordHole, then writeSave). */
function playedKeys(rounds: [id: number, strokes: number, holed?: boolean][], more: Partial<Save> = {}): Record<string, unknown> {
  const storage = memoryStorage(), save = { ...blankSave(), ...more };
  for (const [id, strokes, holed = true] of rounds) recordHole(save, id, par(id), strokes, holed);
  writeSave(storage, save);
  return Object.fromEntries(storage.values);
}
const three = playedKeys([[1, 1], [2, par(2)], [3, par(3) + 2], [3, par(3) + 4], [4, 9, false]], { lang: 'zh', settings: { sfx: 0.4, reduced: true, longPreview: true }, party: { players: 3, course: 2 } });
const everything = playedKeys(HOLES.map((hole) => [hole.id, 1]));

const raf = globalThis.requestAnimationFrame;
const live: { destroy(): void }[] = [];
afterEach(() => { for (const ctl of live.splice(0)) ctl.destroy(); globalThis.requestAnimationFrame = raf; document.body.replaceChildren(); vi.unstubAllGlobals(); });
type Handle = { save: Save; screen: string; play: { hole: { id: number } } | null; glReady: Promise<void> };
async function mount(storage: MemoryStorage, extra: Partial<GameServices> = {}) {
  globalThis.requestAnimationFrame = (() => 1) as typeof requestAnimationFrame;
  const host = document.createElement('div'); document.body.append(host);
  const ctl = pebblePutt.mount(host, { storage, sound: { muted: true, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() }, random: () => 0.5, reportScore: vi.fn(), reportComplete: vi.fn(), isReducedMotion: true, ...extra });
  live.push(ctl);
  const root = host.querySelector<HTMLElement>('[data-pebble-putt]')!;
  const handle = (root as unknown as { __pp: Handle }).__pp;
  await handle.glReady;
  return { root, handle };
}

adapterContract('Pebble Putt', adapter, {
  saveKeys: ['save'],
  samples: [
    { name: 'a new player', keys: {} },
    { name: 'three holes in (an ace, a par, a bogey), a fourth picked up', keys: three },
    { name: 'the first garden, unevenly', keys: playedKeys([1, 2, 3, 4, 5, 6].map((id) => [id, id % 2 ? par(id) + 1 : par(id) - 1])) },
    { name: 'every hole aced', keys: everything }
  ]
});

describe('Pebble Putt adapter', () => {
  it('is wired to the module and found by the shell', async () => {
    expect(pebblePutt.progress).toBe(adapter);
    expect(hasProgressAdapter('pebble-putt')).toBe(true);
    expect(await loadProgressAdapter('pebble-putt')).toBe(adapter);
    expect(adapter.progressKeys).toEqual(['save']); expect(adapter.deviceKeys ?? []).toEqual([]);
    expect(HOLES.map((hole) => hole.id)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1)); // 'hole-<id>' is the id stored with the hole
  });

  it('reads the save the game wrote: one record per holed hole with strokes (lower is better) and the count of its nested stars', () => {
    expect((three.save as Save).holes).toEqual({ 1: { best: 1, stars: [true, true, true] }, 2: { best: par(2), stars: [true, true, false] }, 3: { best: par(3) + 2, stars: [true, false, false] } }); // a pick-up on a new hole leaves no trace
    expect(adapter.toRecords(memoryStorage(three))).toEqual([
      unitRecord('hole-1', { stars: 3, best: 1, better: 'low' }), unitRecord('hole-2', { stars: 2, best: par(2), better: 'low' }), unitRecord('hole-3', { stars: 1, best: par(3) + 2, better: 'low' })
    ]);
  });

  it('a better remote raises the save: fewer strokes and more stars win, the next hole opens; language, settings and the party set-up stay', () => {
    const storage = memoryStorage(three);
    adapter.absorb(storage, stamp([
      unitRecord('hole-2', { stars: 3, best: 1, better: 'low' }), unitRecord('hole-3', { stars: 2, best: par(3), better: 'low' }),
      unitRecord('hole-4', { stars: 1, best: par(4) + 3, better: 'low' }), unitRecord('hole-5', { status: 1, stars: 3, best: 1, better: 'low' }), unitRecord('hole-1', { stars: 1, best: 6, better: 'low' })
    ]));
    expect(storage.writes).toEqual(['save']);
    expect(storage.values.get('save')).toEqual({
      ...(three.save as Save),
      holes: { 1: { best: 1, stars: [true, true, true] }, 2: { best: 1, stars: [true, true, true] }, 3: { best: par(3), stars: [true, true, false] }, 4: { best: par(4) + 3, stars: [true, false, false] } }
    });
    const save = loadSave(storage);
    expect(save).toMatchObject({ lang: 'zh', settings: { sfx: 0.4, reduced: true, longPreview: true }, party: { players: 3, course: 2 } });
    expect(HOLES.filter((hole) => isUnlocked(save, hole.id)).map((hole) => hole.id)).toEqual([1, 2, 3, 4, 5]);
    expect(nextHole(save)?.id).toBe(5);
    expect(adapter.resumeUnit!(storage)).toBe('hole-5');
  });

  it('a worse remote writes nothing', () => {
    const storage = memoryStorage(three);
    adapter.absorb(storage, stamp([unitRecord('hole-1', { stars: 1, best: 5, better: 'low' }), unitRecord('hole-2', { stars: 0 }), unitRecord('hole-3', { stars: 1, best: par(3) + 2, better: 'low' }), unitRecord('hole-4', { status: 1 }), unitRecord('hole-5', { status: 0 })]));
    expect(storage.writes).toEqual([]); expect(Object.fromEntries(storage.values)).toEqual(three);
  });

  it('clamps what the game cannot produce, and reads a clear with no usable number from its stars', () => {
    const storage = memoryStorage();
    adapter.absorb(storage, stamp([
      unitRecord('hole-1', { stars: 99, best: -4, better: 'low' }), unitRecord('hole-2', { stars: 2 }), unitRecord('hole-3', { stars: 0 }), unitRecord('hole-4', { stars: 1, best: 1e9, better: 'low' }),
      unitRecord('hole-5', { stars: 1, best: 1, better: 'low' }), unitRecord('hole-6', { stars: 1, best: 2, better: 'high' }), unitRecord('hole-19', { stars: 3 }), unitRecord('hole-7', { kind: 'mode', stars: 3 })
    ]));
    expect(loadSave(storage).holes).toEqual({
      1: { best: 1, stars: [true, true, true] }, 2: { best: par(2), stars: [true, true, false] }, 3: { best: par(3) + 1, stars: [true, false, false] }, 4: { best: 99, stars: [true, false, false] },
      5: { best: 1, stars: [true, true, true] }, 6: { best: par(6) + 1, stars: [true, false, false] }
    });
  });

  it('resumeUnit: hole 1 for a new player, the first hole not holed in the middle, none when every hole is holed', () => {
    expect(adapter.resumeUnit!(memoryStorage())).toBe('hole-1');
    expect(adapter.resumeUnit!(memoryStorage(three))).toBe('hole-4');
    expect(adapter.resumeUnit!(memoryStorage(everything))).toBeUndefined();
  });

  it('reads old and odd saves through the game\'s parser: unknown holes and junk are dropped, a hole stored without its holed star is only "started"', () => {
    const storage = memoryStorage({ save: { v: 1, holes: { 1: { best: 3, stars: [true, false, false] }, 2: { best: 4, stars: [false, false, false] }, 99: { best: 1, stars: [true, true, true] }, 3: 'x' }, settings: { sfx: 7 }, lang: 'fr' } });
    expect(adapter.toRecords(storage)).toEqual([unitRecord('hole-1', { stars: 1, best: 3, better: 'low' }), unitRecord('hole-2', { status: 1 })]);
    adapter.absorb(storage, stamp([unitRecord('hole-2', { stars: 1, best: 6, better: 'low' })]));
    expect(loadSave(storage).holes[2]).toEqual({ best: 6, stars: [true, false, false] });
  });

  it('"continue" in the game itself: a second device that absorbed the account shows the same gardens and its play button opens the same hole', async () => {
    const second = memoryStorage({ save: { ...blankSave(), lang: 'en' } });
    adapter.absorb(second, stamp(adapter.toRecords(memoryStorage(three))));
    const { root, handle } = await mount(second);
    expect(handle.screen).toBe('title'); // a returning player, not the first-visit tee
    root.querySelector<HTMLElement>('[data-action=gardens]')!.click();
    const node = (id: number) => root.querySelector<HTMLButtonElement>(`.pp-node[data-hole="${id}"]`)!;
    expect([1, 2, 3, 4].map((id) => node(id).querySelectorAll('.st .on').length)).toEqual([3, 2, 1, 0]);
    expect(node(3).querySelector('small')!.textContent).toContain(String(par(3) + 2));
    expect(node(4).disabled).toBe(false); expect(node(4).classList.contains('current')).toBe(true); expect(node(5).disabled).toBe(true);
    expect(root.querySelector('.pp-pill')!.textContent).toContain(`★ 6/${HOLES.length * 3}`);
    root.querySelector<HTMLElement>('[data-action=back]')!.click();
    root.querySelector<HTMLElement>('[data-action=play]')!.click();
    expect(handle.play?.hole.id).toBe(4); expect(root.dataset.hole).toBe('4');
  });

  it('the settings screen\'s reset calls services.resetProgress once, after the player confirmed and before the save is cleared', async () => {
    const storage = memoryStorage(three), seen: string[] = [];
    const reset = vi.fn(() => { seen.push(JSON.stringify(storage.get('save', null))); });
    const answer = vi.fn(() => false); vi.stubGlobal('confirm', answer);
    const { root, handle } = await mount(storage, { resetProgress: reset });
    root.querySelector<HTMLElement>('[data-action=settings]')!.click();
    root.querySelector<HTMLElement>('[data-action=reset]')!.click();
    expect(answer).toHaveBeenCalledTimes(1); expect(reset).not.toHaveBeenCalled(); // asked, and the answer was no
    expect(Object.keys(handle.save.holes)).toHaveLength(3);
    answer.mockReturnValue(true);
    root.querySelector<HTMLElement>('[data-action=reset]')!.click();
    expect(reset).toHaveBeenCalledTimes(1);
    expect(seen[0]).toContain('"holes":{"1"'); // called first: the save was still whole
    expect(storage.values.get('save')).toEqual({ ...(three.save as Save), holes: {} }); // language, settings and party kept
    expect(adapter.toRecords(storage)).toEqual([]);
  });
});
