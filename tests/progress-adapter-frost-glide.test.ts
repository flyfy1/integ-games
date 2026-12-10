import { afterEach, describe, expect, it } from 'vitest';
import { hasProgressAdapter, loadProgressAdapter } from '../src/core/catalog';
import { unitRecord, type ProgressRecord } from '../src/core/progress';
import frostGlide from '../src/games/frost-glide';
import { LEVELS, levelCode } from '../src/games/frost-glide/levels';
import { resumeLevel, unlockedIds } from '../src/games/frost-glide/progress';
import adapter from '../src/games/frost-glide/progress-adapter';
import { readSave } from '../src/games/frost-glide/save';
import { adapterContract, memoryStorage } from './fixtures/adapter-contract';
import { mount, restore } from './fixtures/frost-glide-mount';

const stamp = (records: ProgressRecord[]) => records.map((record) => ({ ...record, updatedAt: 5000, firstClearedAt: record.status === 2 ? 4000 : 0 }));
const L = LEVELS, id = (n: number) => L[n - 1].id, par = (n: number) => L[n - 1].par;
afterEach(restore);

/** A save the game itself wrote: levels 1 and 2 solved at par through the keyboard, level 3 opened and tried. */
function playedSave(): Record<string, unknown> {
  const m = mount(memoryStorage());
  m.solveIt(); m.fg.start(2); m.solveIt(); m.fg.start(3);
  m.key(({ U: 'ArrowUp', D: 'ArrowDown', L: 'ArrowLeft', R: 'ArrowRight' } as Record<string, string>)[m.fg.solution()[0]]);
  m.ctl.destroy();
  const keys = Object.fromEntries(m.store.values);
  restore();
  return keys;
}
const played = playedSave();
/** The first build's save: no `stats`. */
const oldSave = { v: 1, best: { [id(1)]: par(1), [id(4)]: par(4) * 2 }, last: id(4), lang: 'en' };
const fullSave = { v: 1, best: Object.fromEntries(L.map((level) => [level.id, level.par])), last: id(L.length), lang: 'zh', stats: {} };

adapterContract('Frost Glide', adapter, {
  saveKeys: ['save'],
  samples: [
    { name: 'a new player', keys: {} },
    { name: 'two levels solved in the game itself, a third tried', keys: played },
    { name: 'a save from the first build (no stats), with a gap', keys: { save: oldSave } },
    { name: 'half way, mixed stars', keys: { save: { v: 1, best: Object.fromEntries(L.slice(0, 25).map((level, i) => [level.id, level.par + (i % 3) * level.par])), last: id(26), stats: {} } } },
    { name: 'everything cleared at par', keys: { save: fullSave } }
  ]
});

describe('Frost Glide adapter', () => {
  it('is wired to the module and found by the shell', async () => {
    expect(frostGlide.progress).toBe(adapter);
    expect(hasProgressAdapter('frost-glide')).toBe(true);
    expect(await loadProgressAdapter('frost-glide')).toBe(adapter);
    expect(adapter.progressKeys).toEqual(['save']); expect(adapter.deviceKeys ?? []).toEqual([]);
  });

  it('reads the save the game wrote: solved levels under their own ids with moves (lower is better) and stars, the tried one as started', () => {
    const save = (played.save as { best: Record<string, number>; last: string; stats: Record<string, { attempts: number }> });
    expect(save.best).toEqual({ [id(1)]: par(1), [id(2)]: par(2) }); // the game's real code path wrote this
    expect(save.last).toBe(id(3)); expect(save.stats[id(3)].attempts).toBe(1);
    expect(adapter.toRecords(memoryStorage(played))).toEqual([
      unitRecord(id(1), { stars: 3, best: par(1), better: 'low' }), unitRecord(id(2), { stars: 3, best: par(2), better: 'low' }), unitRecord(id(3), { status: 1 })
    ]);
    for (const level of L) expect(level.id).toMatch(/^[0-9a-z]{1,8}$/);
    expect(new Set(L.map((level) => level.id)).size).toBe(L.length);
  });

  it('reads stars the way the game shows them, and a level only opened as seen', () => {
    const storage = memoryStorage({ save: { v: 1, best: { [id(1)]: par(1), [id(2)]: Math.ceil(par(2) * 1.5), [id(3)]: par(3) * 2 + 1 }, last: id(5) } });
    expect(adapter.toRecords(storage)).toEqual([
      unitRecord(id(1), { stars: 3, best: par(1), better: 'low' }), unitRecord(id(2), { stars: 2, best: Math.ceil(par(2) * 1.5), better: 'low' }),
      unitRecord(id(3), { stars: 1, best: par(3) * 2 + 1, better: 'low' }), unitRecord(id(5), { status: 0 })
    ]);
  });

  it('a better remote raises the save: fewer moves win, new clears unlock what follows; language, last level and stats are untouched', () => {
    const before = JSON.parse(JSON.stringify(played.save)) as ReturnType<typeof readSave>;
    before.best[id(2)] = par(2) + 5; before.lang = 'zh';
    const storage = memoryStorage({ save: before });
    adapter.absorb(storage, stamp([
      unitRecord(id(2), { stars: 3, best: par(2), better: 'low' }), unitRecord(id(3), { stars: 1, best: par(3) + 40, better: 'low' }),
      unitRecord(id(4), { stars: 2, best: par(4) + 1, better: 'low' }), unitRecord(id(5), { status: 1 }), unitRecord(id(1), { stars: 1, best: par(1) + 9, better: 'low' })
    ]));
    expect(storage.writes).toEqual(['save']);
    expect(storage.values.get('save')).toEqual({ ...before, best: { [id(1)]: par(1), [id(2)]: par(2), [id(3)]: par(3) + 40, [id(4)]: par(4) + 1 } });
    const save = readSave(storage);
    expect(save.lang).toBe('zh'); expect(save.last).toBe(id(3)); expect(save.stats).toEqual(before.stats);
    expect([...unlockedIds(save.best)]).toEqual([1, 2, 3, 4, 5, 6, 7].map(id)); // four cleared, then the three the skip rule opens
    expect(resumeLevel(save.best, L).id).toBe(id(5));
    expect(adapter.resumeUnit!(storage)).toBe(id(5));
  });

  it('a worse remote writes nothing', () => {
    const storage = memoryStorage(played), before = JSON.stringify([...storage.values]);
    adapter.absorb(storage, stamp([unitRecord(id(1), { stars: 1, best: par(1) + 30, better: 'low' }), unitRecord(id(2), { stars: 0 }), unitRecord(id(3), { status: 1, stars: 3, best: 1, better: 'low' }), unitRecord(id(4), { status: 0 })]));
    expect(storage.writes).toEqual([]); expect(JSON.stringify([...storage.values])).toBe(before);
  });

  it('clamps what the game cannot produce: nothing beats par; a clear with no usable number is one star, or what its stars say', () => {
    const storage = memoryStorage();
    adapter.absorb(storage, stamp([
      unitRecord(id(1), { stars: 99, best: 1, better: 'low' }), unitRecord(id(2), { stars: 3 }), unitRecord(id(3), { stars: 2 }), unitRecord(id(4), { stars: 1 }),
      unitRecord(id(5), { stars: 3, best: 2, better: 'high' }), unitRecord(id(6), { stars: 1, best: 1e12, better: 'low' }), unitRecord('nosuchlevel', { stars: 3, best: 1, better: 'low' }),
      unitRecord(id(7), { kind: 'mode', stars: 3, best: par(7), better: 'low' })
    ]));
    const save = readSave(storage);
    expect(save.best).toEqual({ [id(1)]: par(1), [id(2)]: par(2), [id(3)]: Math.ceil(par(3) * 1.5), [id(4)]: 999, [id(5)]: par(5), [id(6)]: 99_999 });
    expect(adapter.toRecords(storage).map((record) => record.stars)).toEqual([3, 3, 2, 1, 3, 1]);
    adapter.absorb(storage, stamp([unitRecord(id(4), { stars: 1, best: par(4) + 2, better: 'low' })])); // the real number arrives later
    expect(readSave(storage).best[id(4)]).toBe(par(4) + 2);
  });

  it('resumeUnit: the first level for a new player, the first uncleared one in the middle (gaps included), the first level when all are cleared', () => {
    expect(adapter.resumeUnit!(memoryStorage())).toBe(id(1));
    expect(adapter.resumeUnit!(memoryStorage(played))).toBe(id(3));
    expect(adapter.resumeUnit!(memoryStorage({ save: oldSave }))).toBe(id(2));
    expect(adapter.resumeUnit!(memoryStorage({ save: fullSave }))).toBe(id(1));
  });

  it('"continue" in the game itself: a second device that absorbed the account opens on the same level with the same menu and stars', () => {
    const second = memoryStorage({ save: { v: 1, best: {}, lang: 'en', stats: {} } });
    const first = memoryStorage({ save: { ...(played.save as object), best: { [id(1)]: par(1), [id(2)]: par(2) * 2 } } });
    adapter.absorb(second, stamp(adapter.toRecords(first)));
    const m = mount(second);
    expect(m.fg.code).toBe(levelCode(L[2])); // the game opens where the first device would
    expect(m.fg.open).toEqual([1, 2, 3, 4, 5]);
    m.key('l');
    expect(m.fg.screen).toBe('menu');
    const cell = (n: number) => m.q(`.fg-level[data-id="${id(n)}"]`)!;
    expect([cell(1).classList.contains('done'), cell(1).querySelector('small')!.textContent]).toEqual([true, '★★★']);
    expect([cell(2).classList.contains('done'), cell(2).querySelector('small')!.textContent]).toEqual([true, '★']);
    expect(cell(3).classList.contains('current')).toBe(true); expect(cell(3).classList.contains('done')).toBe(false);
    expect(cell(5).classList.contains('locked')).toBe(false); expect(cell(6).classList.contains('locked')).toBe(true);
    expect(m.q('.fg-menusub')!.textContent).toContain(`★ 4 / ${L.length * 3} · 2 / ${L.length} cleared`);
    // A level cleared elsewhere has no first-clear record here, and playing it again makes none.
    m.fg.start(1); m.solveIt();
    expect(m.saved().stats![id(1)]?.first).toBeUndefined();
    expect(m.saved().best[id(1)]).toBe(par(1));
  });
});
