import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameServices } from '../src/core/game-types';
import plusPals from '../src/games/plus-pals';
import type { VoiceLog } from '../src/games/plus-pals/audio';
import { generate, generateVersusPair } from '../src/games/plus-pals/generate';
import { LEVELS, RENEWED, levelById } from '../src/games/plus-pals/levels';
import { applyMove, initialState, isWon, legalMoves, rainCell } from '../src/games/plus-pals/rules';
import { distance, solve } from '../src/games/plus-pals/solver';
import type { BoardHandle, State } from '../src/games/plus-pals/types';
import { TIERS } from '../src/games/plus-pals/progress';
import { play, rng } from './plus-pals-helpers';

/** What there is to find in Plus Pals: the rain cloud, counting by holding, and the levels moved up front (2026-12-23). */
type Handle = { screen: string; level: string | null; board: BoardHandle; home(): void; map(): void; start(id: string): void; solve(): number; save: { stars: Record<string, number> } };
function mount(keys: Record<string, unknown> = {}) {
  const values = new Map<string, unknown>(Object.entries(structuredClone(keys)));
  const log: VoiceLog = { said: [], preloaded: [] }; vi.stubGlobal('__ppVoice', log);
  const track = vi.fn();
  const services: GameServices = {
    storage: { get: <T>(k: string, f: T) => (values.has(k) ? (values.get(k) as T) : f), set: (k, v) => void values.set(k, structuredClone(v)), remove: k => void values.delete(k) },
    sound: { muted: false, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() }, random: rng(7), reportScore: vi.fn(), reportComplete: vi.fn(), track, isReducedMotion: true
  };
  const host = document.createElement('div'); document.body.append(host);
  const ctl = plusPals.mount(host, services);
  const root = host.querySelector<HTMLElement>('[data-plus-pals]')!, pp = (root as unknown as { __pp: Handle }).__pp;
  const $ = (s: string) => root.querySelector<HTMLElement>(s)!;
  const fire = (type: string, el: Element, x: number, y: number) => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: 'touch' } });
    el.dispatchEvent(e);
  };
  return { values, track, root, pp, $, fire, ctl, said: () => log.said.map(l => l.key), forget: () => { log.said.length = 0; } };
}
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { document.body.replaceChildren(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('plus pals: rain by the rules', () => {
  const start = initialState(levelById('2-3')!);
  it('puts a 1 on the empty cell nearest the middle, and runs out', () => {
    expect(rainCell(start)).toBe(1);
    const one = play(start, { t: 'rain', cell: 1 }), two = play(one, { t: 'rain', cell: rainCell(one)! });
    expect(two).toMatchObject({ rain: 0, moves: 2 });
    expect(two.pieces.map(p => p.value)).toEqual([4, 1, 1]);
    expect(applyMove(two, { t: 'rain', cell: 0 })).toEqual({ ok: false, why: 'no-rain' });
    expect(applyMove(start, { t: 'rain', cell: 0 })).toEqual({ ok: false, why: 'no-room' }); // the 4 sits there
  });
  it('every move, rain included, shrinks (scissors + drops, pals), so the search always ends', () => {
    const random = rng(3);
    for (const l of LEVELS.filter(x => x.rain)) for (let game = 0; game < 40; game += 1) {
      let s: State = initialState(l);
      for (let moves = legalMoves(s); moves.length; moves = legalMoves(s)) {
        const n = play(s, moves[Math.floor(random() * moves.length)]);
        const extra = (x: State) => x.scissors + (x.rain ?? 0);
        expect(extra(n) < extra(s) || (extra(n) === extra(s) && n.pieces.length < s.pieces.length)).toBe(true);
        s = n;
      }
    }
  });
  it('the six renewed levels are won by the shortest line, and nothing outside the campaign ever rains', () => {
    for (const id of RENEWED) { const s = initialState(levelById(id)!); expect(isWon(solve(s)!.reduce(play, s)), id).toBe(true); }
    for (const tier of TIERS) for (let seed = 1; seed <= 12; seed += 1) expect(generate(rng(seed), { tier, step: seed % 6 }).rain ?? 0).toBe(0);
    for (const tier of TIERS) for (const p of generateVersusPair(rng(4), tier, tier)) expect(p.rain ?? 0).toBe(0);
  });
  it('2-7: a cut in the middle, which the chooser starts on, is two dinners', () => {
    let s = initialState(levelById('2-7')!);
    s = play(s, { t: 'split', piece: 1, left: 4, cell: 0 });
    expect(distance(s)).toBe(2);
  });
});

describe('plus pals: the cloud on the board', () => {
  it('a tap drops a 1, undo gives it back, an empty cloud only shakes its head', () => {
    const t = mount(); t.pp.start('1-3'); t.forget();
    expect(t.$('[data-pp-cloud]').getAttribute('aria-label')).toBe('Rain cloud, 1 drop left');
    t.$('[data-pp-cloud]').click();
    expect(t.pp.board.getState().pieces.map(p => p.value)).toEqual([2, 1]);
    expect(t.said()).toEqual(['n.1']);
    t.$('[data-pp-cloud]').click(); // empty
    expect(t.pp.board.getState().moves).toBe(1);
    expect(t.said()).toEqual(['n.1']);
    t.$('[data-act=undo]').click();
    expect(t.pp.board.getState()).toMatchObject({ rain: 1, moves: 0 });
    expect(t.track.mock.calls.filter(c => c[0] === 'pp_find')).toEqual([['pp_find', { what: 'rain' }]]);
  });
  it('with a pal held up the drop lands on it: two moves, one sentence, one undo', () => {
    const t = mount(); t.pp.start('1-3'); t.forget();
    t.$('[data-pp-pal="1"]').click(); t.$('[data-pp-cloud]').click();
    expect(t.pp.board.getState()).toMatchObject({ moves: 2, rain: 0, pieces: [{ id: 1, value: 3 }] });
    expect(t.said()).toEqual(['sum.2.1']);
    t.$('[data-act=undo]').click();
    expect(t.pp.board.getState()).toMatchObject({ moves: 0, rain: 1, pieces: [{ id: 1, value: 2 }] });
  });
});

describe('plus pals: hold to count', () => {
  const ready = (id = '1-3') => { const t = mount(); t.pp.start(id); t.forget(); return t; };
  it('a finger at rest counts the dots aloud; letting go is not a tap and not a move', () => {
    const t = ready('2-7'), pal = t.$('[data-pp-pal="1"]'), before = t.pp.board.getState();
    t.fire('pointerdown', pal, 100, 100);
    vi.advanceTimersByTime(300); expect(t.said()).toEqual([]);
    vi.advanceTimersByTime(60 + 2 * 380); expect(t.said()).toEqual(['n.1', 'n.2', 'n.3']);
    expect(pal.querySelectorAll('.pp-dot.is-lit')).toHaveLength(3);
    t.fire('pointerup', pal, 100, 100);
    vi.advanceTimersByTime(3000);
    expect(t.said()).toEqual(['n.1', 'n.2', 'n.3']);
    expect(pal.classList.contains('is-picked')).toBe(false); expect(pal.querySelector('.is-lit')).toBeNull();
    expect(t.pp.board.getState()).toBe(before);
  });
  it('a quick tap and a slow-ish tap still pick; a drag never counts; a drag after a count carries on as a drag', () => {
    for (const ms of [80, 500]) { const t = ready(), pal = t.$('[data-pp-pal="1"]'); t.fire('pointerdown', pal, 100, 100); vi.advanceTimersByTime(ms); t.fire('pointerup', pal, 100, 100); expect(pal.classList.contains('is-picked')).toBe(true); t.ctl.destroy(); }
    // Slow: a pixel every 40 ms is still under the drag threshold at 350 ms.
    const slow = ready(), a = slow.$('[data-pp-pal="1"]');
    slow.fire('pointerdown', a, 100, 100);
    for (let i = 1; i <= 30; i += 1) { vi.advanceTimersByTime(40); slow.fire('pointermove', a, 100 + i, 100); }
    expect(slow.said()).toEqual([]); expect(a.classList.contains('is-drag')).toBe(true);
    slow.ctl.destroy();
    const held = ready(), b = held.$('[data-pp-pal="1"]');
    held.fire('pointerdown', b, 100, 100); vi.advanceTimersByTime(800);
    expect(held.said()).toEqual(['n.1', 'n.2']);
    held.fire('pointermove', b, 112, 100);
    expect(b.classList.contains('is-drag')).toBe(true); expect(b.classList.contains('is-count')).toBe(false);
  });
  it("counts a monster's sign and, past ten, the ten at once; C does it from the keyboard", () => {
    const t = ready('5-2');
    t.fire('pointerdown', t.$('[data-pp-monster="1"]'), 10, 10); vi.advanceTimersByTime(360 + 3 * 380);
    expect(t.said()).toEqual(['n.10', 'n.11', 'n.12']);
    t.fire('pointerup', t.$('[data-pp-monster="1"]'), 10, 10); t.forget();
    t.$('[data-pp-pal="2"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }));
    vi.advanceTimersByTime(380); expect(t.said()).toEqual(['n.1', 'n.2']);
  });
});

describe('plus pals: who sees what', () => {
  const stars = (n: number, s = 3) => Object.fromEntries(LEVELS.slice(0, n).map(l => [l.id, s]));
  it('nobody has played yet: straight into 1-1; one star, and the home screen comes first', () => {
    const t = mount();
    expect(t.pp).toMatchObject({ screen: 'play', level: '1-1' });
    expect(t.values.has('save')).toBe(false); // only looking is not playing: nothing for the account to pick up
    t.fire('pointerdown', t.$('[data-pp-pal="1"]'), 5, 5); expect(t.values.has('save')).toBe(true);
    expect(mount({ save: { v: 1, stars: { '1-1': 1 } } }).pp.screen).toBe('home');
  });
  it('an old save keeps every star and its place, and the six levels sparkle until each has been opened', () => {
    const old = { save: { v: 1, stars: stars(24, 2), last: '3-8', tier: 'sprout', missed: {}, endlessBest: 4 } };
    const t = mount(old);
    expect(t.$('[data-act=play] b').textContent).toContain('4-1');
    t.pp.map();
    const news = () => [...t.root.querySelectorAll<HTMLElement>('.pp-level.news')].map(b => b.dataset.id);
    expect(news()).toEqual([...RENEWED]);
    t.$('.pp-level[data-id="1-3"]').click();
    vi.advanceTimersByTime(3100); expect(t.$('.ppb-hand')).not.toBeNull(); // new to this player, so the hand shows it
    t.pp.map(); expect(news()).toEqual(RENEWED.slice(1));
    expect(t.pp.save.stars).toEqual(old.save.stars);
    expect(t.values.get('finds')).toMatchObject({ seen: ['1-3'] });
  });
  it('the recorded old saves load with exactly the stars they had', () => {
    const file = JSON.parse(readFileSync(join(process.cwd(), 'tests/fixtures/old-saves/plus-pals.json'), 'utf8')) as { saves: Record<string, { keys: Record<string, unknown> }> };
    for (const [name, { keys }] of Object.entries(file.saves)) {
      const t = mount(keys), before = (keys.save as { stars: Record<string, number> }).stars;
      expect(t.pp.screen, name).toBe('home'); expect(t.pp.save.stars, name).toEqual(before);
      for (const id of RENEWED) { t.pp.start(id); expect(t.pp.solve()).toBeGreaterThan(0); vi.advanceTimersByTime(2500); }
      for (const [id, n] of Object.entries(before)) expect(t.pp.save.stars[id], `${name} ${id}`).toBeGreaterThanOrEqual(n);
      t.ctl.destroy();
    }
  });
});
