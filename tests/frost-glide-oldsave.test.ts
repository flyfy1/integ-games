import { afterEach, describe, expect, it, vi } from 'vitest';
import { LEVELS, levelById, levelCode } from '../src/games/frost-glide/levels';
import { PRODUCTION_HOST, type ReportDeps } from '../src/games/frost-glide/report';
import { starsFor } from '../src/games/frost-glide/rules';
import { mount, restore, storage } from './fixtures/frost-glide-mount';

// A save written by the first, 10-level build: `{ v, best, last, lang }`, no `stats` map. This file runs on the real
// level set (no level-data mock): the ten boards are still in it under the same row-hash ids, scattered over the
// chapters. The reporter gets a production-shaped window and a fetch that answers 204, to see what would be sent.
const gate = vi.hoisted(() => ({ fetch: undefined as unknown }));
vi.mock('../src/games/frost-glide/report', async (original) => {
  const real = await original<typeof import('../src/games/frost-glide/report')>();
  const win: Record<string, unknown> = { location: { hostname: real.PRODUCTION_HOST }, integAnalyticsStarted: true }; win.top = win; win.self = win;
  return { ...real, createReporter: (saved: () => void, deps: ReportDeps = {}) => real.createReporter(saved, { base: 'https://api.test', ...deps, win: win as unknown as ReportDeps['win'], fetch: gate.fetch as typeof fetch }) };
});

/**
 * The old build's levels in its own order: id and par (commit 9b4cb83). On 2026-12-09 they sat at 1-1, 1-3, 1-8, 2-1,
 * 2-8, 2-10, 3-1, 4-4, 4-7 and 5-10; the tests work the places out from the set, so a re-order does not break them.
 */
const OLD: [id: string, par: number][] = [['61apve', 4], ['jnmtzl', 6], ['18g3iq4', 9], ['1uxy5rv', 8], ['1u18u3k', 11], ['1q0aiqz', 13], ['f1ua8a', 6], ['6m0i0z', 12], ['1tz6xy7', 14], ['riwkt2', 18]];
/** What the skip rule should open for a set of cleared ids: every cleared level, and the first three uncleared. */
const expectOpen = (cleared: Set<string>) => { const firstThree = LEVELS.filter(l => !cleared.has(l.id)).slice(0, 3); return LEVELS.filter(l => cleared.has(l.id) || firstThree.includes(l)).map(levelCode); };
const ids = (count: number) => new Set(OLD.slice(0, count).map(o => o[0]));
const firstUncleared = (cleared: Set<string>) => LEVELS.find(l => !cleared.has(l.id))!;
const oldSave = (count: number) => {
  const store = storage();
  // At par, one over, twice par: three, two and one star.
  store.values.set('save', { v: 1, best: Object.fromEntries(OLD.slice(0, count).map(([id, par], i) => [id, [par, par + 1, par * 2][i % 3]])), last: OLD[count - 1][0], lang: 'en' });
  return store;
};
const codes = (ns: number[]) => ns.map(n => levelCode(LEVELS[n - 1]));
const bodies = (f: ReturnType<typeof vi.fn>) => f.mock.calls.map(c => JSON.parse((c[1] as RequestInit).body as string));
const tick = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
afterEach(() => { gate.fetch = undefined; restore(); });

describe('frost glide: a save from the 10-level build', () => {
  it('still finds its ten boards in the set of 50, by the same ids and pars', () => {
    expect(PRODUCTION_HOST).toBe('games.integ.life');
    for (const [id, par] of OLD) expect(levelById(id)?.par, id).toBe(par);
    expect(new Set(OLD.map(o => levelById(o[0])!.index)).size).toBe(10);
    expect(LEVELS).toHaveLength(50);
  });

  it('keeps all ten clears and their stars, resumes on the first level still to clear and opens what the skip rule allows', () => {
    const m = mount(oldSave(10));
    expect(m.fg.code).toBe(levelCode(firstUncleared(ids(10))));
    // Every cleared level stays open, wherever it sits; of the rest, the first three uncleared ones.
    expect(codes(m.fg.open)).toEqual(expectOpen(ids(10)));
    expect(m.fg.open).toHaveLength(13);
    expect(m.saved().stats).toEqual({}); // the save is rewritten with an empty stats map, nothing else lost
    expect(Object.keys(m.saved().best)).toHaveLength(10);
    const rows = m.fg.stats().levels;
    expect(rows.filter(r => r.cleared).map(r => r.id).sort()).toEqual(OLD.map(o => o[0]).sort());
    expect(rows.filter(r => r.cleared && (r.first || r.open || r.attempts))).toEqual([]); // cleared before stats existed: no record of any kind
    m.key('l');
    expect(m.fg.screen).toBe('menu');
    expect(m.all('.fg-level')).toHaveLength(50);
    for (const [id, par] of OLD) {
      const b = m.q(`.fg-level[data-id="${id}"]`)!;
      expect([b.classList.contains('done'), b.classList.contains('locked'), b.querySelector('small')!.textContent], id).toEqual([true, false, '★'.repeat(starsFor(m.saved().best[id], par))]);
    }
    expect(m.q('.fg-menusub')!.textContent).toContain('★ 21 / 150 · 10 / 50 cleared');
    expect(m.all('.fg-level.locked')).toHaveLength(37);
    m.q('[data-act=stats]')!.click();
    const table = m.all('.fg-table tbody tr').map(r => [...r.children].map(c => c.textContent));
    expect(table).toHaveLength(50);
    // An old clear shows its best moves and no time, hints, undos, resets or tries.
    for (const [id, par] of OLD) { const lv = levelById(id)!; expect(table[lv.index], id).toEqual([levelCode(lv), String(par), String(m.saved().best[id]), '–', '–', '–', '–', '–']); }
  });

  it('gives the next clear a first-clear record and reports it; an old clear played again gets neither', async () => {
    const f = vi.fn(async (..._request: unknown[]) => ({ status: 204 }) as Response); gate.fetch = f;
    const m = mount(oldSave(10));
    const fresh = firstUncleared(ids(10));
    m.solveIt();
    expect(m.fg.won).toBe(true);
    await tick();
    expect(m.saved().stats![fresh.id]).toMatchObject({ attempts: 1, first: { moves: fresh.par, attempts: 1, hints: 0, undos: 0, resets: 0 }, sent: { start: true, clear: true } });
    expect(bodies(f).map(b => [b.level, b.event])).toEqual([[fresh.id, 'start'], [fresh.id, 'clear']]);
    // Old level 3 was cleared in the old build at twice par. Beating it now improves the best and counts a try; it
    // has no first clear to record (its real first clear was not measured) and nothing is sent for it.
    const old = levelById('18g3iq4')!;
    expect(m.saved().best[old.id]).toBe(18);
    m.fg.start(old.index + 1); m.solveIt();
    await tick();
    expect(m.saved().best[old.id]).toBe(9);
    expect(m.saved().stats![old.id]).toEqual({ attempts: 1, ms: 0, hints: 0, undos: 0, resets: 0 });
    expect(f).toHaveBeenCalledTimes(2);
    // "Next" from that island does not lead into a locked stretch behind it.
    m.key('Enter'); m.key('Enter');
    expect(m.fg.screen).toBe('play');
    expect(m.fg.open).toContain(m.fg.level);
    // A reload keeps it all and sends nothing again.
    const resume = levelCode(firstUncleared(new Set([...ids(10), fresh.id])));
    m.ctl.destroy();
    const again = mount(m.store);
    expect(again.fg.code).toBe(resume);
    again.fg.start(old.index + 1); again.fg.start(fresh.index + 1);
    await tick();
    expect(f).toHaveBeenCalledTimes(2);
    expect(again.fg.stats().levels.filter(r => r.cleared)).toHaveLength(11);
  });

  it('takes a save with only the first three old levels cleared', () => {
    const m = mount(oldSave(3));
    const first = firstUncleared(ids(3));
    expect(m.fg.code).toBe(levelCode(first));
    expect(codes(m.fg.open)).toEqual(expectOpen(ids(3)));
    expect(m.fg.open).toHaveLength(6);
    m.solveIt(); m.key('Enter'); m.key('Enter');
    expect(m.fg.level).toBe(first.index + 2); // Next is simply the next level in play order, cleared long ago or not
    expect(m.fg.open).toContain(m.fg.level);
  });
});
