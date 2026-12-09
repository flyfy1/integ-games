import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameServices, GameStorage } from '../src/core/game-types';
import { readDaily } from '../src/games/_shared/daily';
import { resultLine } from '../src/games/_shared/resultLine';
import plusPals from '../src/games/plus-pals';
import { MAX_STEP, makePuzzle } from '../src/games/plus-pals/generator-adapter';
import { LEVELS } from '../src/games/plus-pals/levels';
import { levelAfter, nextUnplayed, ordered, parseSave, settingsOf, starsFor, topMissed, unlockedIds, worldComplete, worldOpen, type Save } from '../src/games/plus-pals/progress';
import { applyMove, initialState, isWon } from '../src/games/plus-pals/rules';
import { hintFor, isStuck, parOf, shortestFrom } from '../src/games/plus-pals/solver-adapter';
import type { BoardHandle, LevelDef, Puzzle } from '../src/games/plus-pals/types';

function storage(): GameStorage & { values: Map<string, unknown> } {
  const values = new Map<string, unknown>();
  return { values, get: <T>(k: string, f: T) => (values.has(k) ? (values.get(k) as T) : f), set: (k, v) => void values.set(k, structuredClone(v)), remove: (k) => void values.delete(k) };
}
type Spy = ReturnType<typeof vi.fn>;
function services(store = storage()): GameServices & { reportScore: Spy; reportComplete: Spy; reportEnd: Spy; track: Spy } {
  let seed = 12345;
  return {
    storage: store, sound: { muted: true, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() },
    random: () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 2 ** 32; },
    reportScore: vi.fn(), reportComplete: vi.fn(), reportEnd: vi.fn(), track: vi.fn(), isReducedMotion: true
  };
}
type Handle = {
  screen: string; board: BoardHandle | null; mode: string | null; level: string | null; puzzle: Puzzle | null; par: number | null; won: boolean;
  lastWin: { stars: number; newSticker: boolean; worldDone: boolean; allDone: boolean; streak: number } | null;
  save: Save; lang: string; run: { step: number; streak: number; quick: number }; gateCode: number[] | null;
  start(id: string): void; step(): boolean; solve(): number; home(): void; map(): void; stickers(): void; parent(): void; daily(): void; endless(): void;
};
afterEach(() => { document.body.replaceChildren(); vi.useRealTimers(); vi.restoreAllMocks(); });

function mount(store = storage()) {
  const host = document.createElement('div'); document.body.append(host);
  const svc = services(store);
  const ctl = plusPals.mount(host, svc);
  const root = host.querySelector<HTMLElement>('[data-plus-pals]')!;
  const pp = (root as unknown as { __pp: Handle }).__pp;
  const click = (selector: string) => { const el = root.querySelector<HTMLElement>(selector); if (!el) throw new Error(`no ${selector}`); el.click(); };
  return { host, root, pp, click, ctl, svc, store };
}
const first = () => ordered()[0];
const savedStars = (store: ReturnType<typeof storage>) => (store.values.get('save') as Save | undefined)?.stars ?? {};

describe('plus pals shell: the way in', () => {
  it('opens on a home screen whose big button goes straight into the first unplayed level', () => {
    const { root, pp, click } = mount();
    expect(pp.screen).toBe('home');
    for (const act of ['play', 'map', 'stickers', 'daily', 'endless', 'versus', 'parent']) expect(root.querySelector(`[data-act=${act}]`), act).not.toBeNull();
    click('[data-act=play]');
    expect(pp.screen).toBe('play');
    expect(pp.level).toBe(first().id);
    expect(pp.board).not.toBeNull();
    expect(root.querySelector('[data-act=undo]')).not.toBeNull();
    expect(root.querySelector<HTMLButtonElement>('[data-act=undo]')!.disabled).toBe(true);
    expect(root.querySelector('[data-act=scissors]')).toBeNull(); // no scissors in this puzzle, no button
  });

  it('shows the level teaching line and speaks it', () => {
    const lv = LEVELS.find(l => l.teach);
    if (!lv) return;
    const { root, pp } = mount();
    pp.start(lv.id);
    expect(root.querySelector('.pp-teach')!.textContent).toBe(lv.teach![pp.lang as 'en' | 'zh']);
  });

  it('plays 1-1 through the placeholder board DOM when it is there, and through the handle otherwise', () => {
    const { root, pp, click, store, svc } = mount();
    click('[data-act=play]');
    const pals = root.querySelectorAll<HTMLElement>('[data-pp-pal]');
    if (pals.length >= 2 && root.querySelector('[data-pp-monster]')) {
      pals[0].click(); root.querySelectorAll<HTMLElement>('[data-pp-pal]')[1].click();
      root.querySelector<HTMLElement>('[data-pp-pal]')!.click(); root.querySelector<HTMLElement>('[data-pp-monster]')!.click();
    } else pp.solve();
    expect(pp.won).toBe(true);
    expect(pp.screen).toBe('win');
    expect(pp.lastWin).toMatchObject({ stars: 3, newSticker: true });
    expect(root.querySelector('.pp-win')!.getAttribute('data-stars')).toBe('3');
    expect(root.querySelectorAll('.pp-stars i.on')).toHaveLength(3);
    expect(root.querySelector('.pp-newsticker')).not.toBeNull();
    expect(savedStars(store)[first().id]).toBe(3);
    expect(svc.reportScore).toHaveBeenCalledWith(3);
    expect(svc.reportComplete).toHaveBeenCalledWith(1 / LEVELS.length);
    expect(svc.reportEnd).toHaveBeenCalledWith({ result: 'win', value: 3 });
    const [name, params] = svc.track.mock.calls.find(c => c[0] === 'pp_level_clear')!;
    expect(name).toBe('pp_level_clear');
    for (const v of Object.values(params as Record<string, unknown>)) expect(typeof v === 'number' || /^[a-z0-9_-]+$/.test(String(v))).toBe(true);
  });

  it('goes from the win card to the next level, and the home button follows', () => {
    const { pp, click, root } = mount();
    click('[data-act=play]'); pp.solve();
    const after = levelAfter(first().id);
    if (after) { click('.pp-over [data-act=next]'); expect(pp.level).toBe(after.id); expect(pp.screen).toBe('play'); }
    pp.home();
    expect(pp.board).toBeNull();
    if (after) expect(root.querySelector('[data-act=play] b')!.textContent).toContain(after.id);
  });
});

describe('plus pals shell: stars, hints and being stuck', () => {
  it('gives 1 star with a hint, 2 over par, 3 at par', () => {
    expect(starsFor({ hinted: true, moves: 2, par: 2 })).toBe(1);
    expect(starsFor({ hinted: false, moves: 5, par: 2 })).toBe(2);
    expect(starsFor({ hinted: false, moves: 2, par: 2 })).toBe(3);
  });

  it('a hint costs the stars above one, and a later clean replay keeps the better result', () => {
    const { pp, click, store } = mount();
    click('[data-act=play]');
    click('[data-act=hint]');
    pp.solve();
    expect(pp.lastWin!.stars).toBe(1);
    click('.pp-over [data-act=replay]');
    expect(pp.screen).toBe('play'); expect(pp.won).toBe(false);
    pp.solve();
    expect(pp.lastWin).toMatchObject({ stars: 3, newSticker: false });
    expect(savedStars(store)[first().id]).toBe(3);
    // and a worse replay never lowers it
    click('.pp-over [data-act=replay]'); click('[data-act=hint]'); pp.solve();
    expect(savedStars(store)[first().id]).toBe(3);
  });

  it('counts only the moves left after undo, so an undone detour still earns three stars', () => {
    const lv = LEVELS.find(l => l.pieces.length >= 3 && l.monsters.length === 1);
    if (!lv) return;
    const { pp, click, store } = mount();
    store.set('save', { v: 1, stars: Object.fromEntries(LEVELS.map(l => [l.id, 1])) });
    pp.start(lv.id);
    const before = pp.board!.getState();
    const hint = hintFor(before)!;
    const detour = before.pieces.flatMap(a => before.pieces.map(b => ({ t: 'merge' as const, a: a.id, b: b.id }))).find(m => m.a !== m.b && JSON.stringify(m) !== JSON.stringify(hint) && applyMove(before, m).ok);
    if (!detour) return;
    expect(pp.board!.applyMove(detour)).toBe(true);
    click('[data-act=undo]');
    expect(pp.board!.getState().moves).toBe(0);
    pp.solve();
    expect(pp.lastWin!.stars).toBe(3);
  });

  it('pulses undo when no line can win any more, and never shows a losing screen', () => {
    const lv = LEVELS.find(l => l.monsters.length >= 2 && !l.adjacency) ?? LEVELS.find(l => l.pieces.length > 2);
    if (!lv) return;
    const { root, pp, click } = mount();
    pp.start(lv.id);
    // Squash everything into one pal: with two monsters (or a spare pal) nobody can be fed any more.
    for (let i = 0; i < 12 && !isStuck(pp.board!.getState()); i += 1) {
      const s = pp.board!.getState();
      const m = s.pieces.flatMap(a => s.pieces.map(b => ({ t: 'merge' as const, a: a.id, b: b.id }))).find(mv => mv.a !== mv.b && applyMove(s, mv).ok && isStuck((applyMove(s, mv) as { state: typeof s }).state))
        ?? s.pieces.flatMap(a => s.pieces.map(b => ({ t: 'merge' as const, a: a.id, b: b.id }))).find(mv => mv.a !== mv.b && applyMove(s, mv).ok);
      if (!m || !pp.board!.applyMove(m)) break;
    }
    if (!isStuck(pp.board!.getState())) return;
    const undo = root.querySelector<HTMLButtonElement>('[data-act=undo]')!;
    expect(undo.classList.contains('pulse')).toBe(true);
    expect(pp.screen).toBe('play');
    click('[data-act=hint]'); // nothing to hint: it points at undo instead of marking the level as hinted
    while (pp.board!.canUndo()) click('[data-act=undo]');
    expect(undo.classList.contains('pulse')).toBe(false);
    pp.solve();
    expect(pp.lastWin!.stars).toBeGreaterThanOrEqual(2);
  });

  it('restart puts the board back and forgets the hint', () => {
    const { pp, click } = mount();
    click('[data-act=play]');
    click('[data-act=hint]'); pp.step();
    expect(pp.board!.getState().moves).toBe(1);
    click('[data-act=restart]');
    expect(pp.board!.getState().moves).toBe(0);
    pp.solve();
    expect(pp.lastWin!.stars).toBe(3);
  });

  it('shows the scissors button with its count only on a puzzle that has scissors', () => {
    const lv = LEVELS.find(l => l.scissors > 0);
    if (!lv) return;
    const { root, pp } = mount();
    pp.start(lv.id);
    expect(root.querySelector('[data-act=scissors] em')!.textContent).toBe(String(lv.scissors));
  });

  it('holds the Tree hint back until the child has tried, and waves the Sprout hint after a quiet while', () => {
    vi.useFakeTimers();
    const store = storage();
    store.set('save', { v: 1, stars: {}, tier: 'tree' });
    const tree = mount(store);
    tree.click('[data-act=play]');
    const hint = tree.root.querySelector<HTMLElement>('[data-act=hint]')!;
    expect(hint.classList.contains('wait')).toBe(true);
    hint.click(); tree.pp.solve();
    expect(tree.pp.lastWin!.stars).toBe(3); // the early tap gave nothing away
    tree.click('.pp-over [data-act=replay]');
    vi.advanceTimersByTime(21_000);
    expect(tree.root.querySelector<HTMLElement>('[data-act=hint]')!.classList.contains('wait')).toBe(false);
    tree.ctl.destroy();

    const sprout = mount();
    sprout.click('[data-act=play]');
    expect(sprout.root.querySelector<HTMLElement>('[data-act=hint]')!.classList.contains('nudge')).toBe(false);
    vi.advanceTimersByTime(16_000);
    expect(sprout.root.querySelector<HTMLElement>('[data-act=hint]')!.classList.contains('nudge')).toBe(true);
  });
});

describe('plus pals shell: map, unlocks and stickers', () => {
  const lv = (id: string, world: number): LevelDef => ({ id, world, cols: 3, rows: 2, pieces: [{ value: 1, cell: 0 }, { value: 2, cell: 1 }], monsters: [3], cap: 5, adjacency: false, scissors: 0, par: 2 });
  const sample = [lv('1-1', 1), lv('1-2', 1), lv('2-1', 2), lv('2-2', 2)];

  it('unlocks levels in order and a world when the world before is cleared', () => {
    expect([...unlockedIds({}, sample)]).toEqual(['1-1']);
    expect([...unlockedIds({ '1-1': 2 }, sample)]).toEqual(['1-1', '1-2']);
    expect(worldOpen(2, { '1-1': 2 }, sample)).toBe(false);
    expect(worldComplete(1, { '1-1': 2, '1-2': 1 }, sample)).toBe(true);
    expect(worldOpen(2, { '1-1': 2, '1-2': 1 }, sample)).toBe(true);
    expect(unlockedIds({ '1-1': 2, '1-2': 1 }, sample).has('2-2')).toBe(false);
    expect(worldOpen(3, { '1-1': 2, '1-2': 1 }, sample)).toBe(false); // a world with no levels yet stays shut
    expect(nextUnplayed({ ...parseSave(null), stars: { '1-1': 3 } }, sample)!.id).toBe('1-2');
    expect(levelAfter('1-2', sample)!.id).toBe('2-1');
    expect(levelAfter('2-2', sample)).toBeUndefined();
  });

  it('draws one button per level whatever the count, with only the open ones enabled', () => {
    const { root, pp, click } = mount();
    click('[data-act=map]');
    expect(pp.screen).toBe('map');
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('.pp-level')];
    expect(buttons).toHaveLength(LEVELS.length);
    expect(root.querySelectorAll('.pp-world')).toHaveLength(5);
    expect(buttons.filter(b => !b.disabled).map(b => b.dataset.id)).toEqual([first().id]);
    const second = ordered()[1];
    if (second) { root.querySelector<HTMLElement>(`.pp-level[data-id="${second.id}"]`)!.click(); expect(pp.screen).toBe('map'); }
    click(`.pp-level[data-id="${first().id}"]`);
    expect(pp.level).toBe(first().id);
    pp.solve(); pp.map();
    const open = [...root.querySelectorAll<HTMLButtonElement>('.pp-level')].filter(b => !b.disabled).map(b => b.dataset.id);
    expect(open).toEqual(ordered().slice(0, 2).map(l => l.id));
    expect(root.querySelector(`.pp-level[data-id="${first().id}"] .pp-mini-stars`)!.getAttribute('data-stars')).toBe('3');
  });

  it('celebrates a finished world once', () => {
    const world = first().world, own = LEVELS.filter(l => l.world === world);
    const store = storage();
    store.set('save', { v: 1, stars: Object.fromEntries(own.slice(0, -1).map(l => [l.id, 2])) });
    const { pp, click, root } = mount(store);
    pp.start(own[own.length - 1].id); pp.solve();
    expect(pp.lastWin!.worldDone).toBe(true);
    expect(root.querySelector('.pp-win.big')).not.toBeNull();
    click('.pp-over [data-act=replay]'); pp.solve();
    expect(pp.lastWin!.worldDone).toBe(false);
  });

  it('keeps stickers as silhouettes until earned, then shows one big and says its number', () => {
    const { root, pp, click } = mount();
    click('[data-act=stickers]');
    expect(root.querySelectorAll('.pp-sticker')).toHaveLength(LEVELS.length);
    expect(root.querySelectorAll('.pp-sticker.ghost')).toHaveLength(LEVELS.length);
    click('.pp-sticker'); expect(pp.screen).toBe('stickers'); // a silhouette only wobbles
    pp.start(first().id); pp.solve(); pp.stickers();
    expect(root.querySelectorAll('.pp-sticker:not(.ghost)')).toHaveLength(1);
    click('.pp-sticker:not(.ghost)');
    expect(pp.screen).toBe('sticker');
    expect(root.querySelector('.pp-zoom-n')!.textContent).toBe(String(first().monsters[0]));
    click('.pp-over [data-act=close]');
    expect(pp.screen).toBe('stickers');
  });
});

describe('plus pals shell: the save', () => {
  it('round-trips progress and settings through storage', () => {
    const store = storage();
    const a = mount(store);
    a.click('[data-act=play]'); a.pp.solve();
    a.pp.parent(); a.click('[data-act=tier][data-value=tree]'); a.click('[data-act=lang][data-value=zh]');
    a.ctl.destroy();
    const b = mount(store);
    expect(b.pp.save.stars[first().id]).toBe(3);
    expect(b.pp.save.tier).toBe('tree');
    expect(b.pp.lang).toBe('zh');
    expect(b.root.querySelector('.pp-logo h1')!.textContent).toBe('加加团');
    const after = levelAfter(first().id);
    b.click('[data-act=play]');
    expect(b.pp.level).toBe((after ?? first()).id);
  });

  it('reads garbage as an empty save and drops what it does not know', () => {
    for (const junk of [null, 42, 'x', [], { stars: 'no' }, { v: 9, stars: { 'zz-9': 3, [first().id]: 'three' }, tier: 'giant', lang: 'fr', voice: 'yes', missed: { apple: 2, 7: -1 }, endlessBest: 'lots' }]) {
      const save = parseSave(junk);
      expect(save).toMatchObject({ v: 1, stars: {}, tier: 'sprout', missed: {}, endlessBest: 0 });
      expect(save.lang).toBeUndefined();
    }
    const kept = parseSave({ stars: { [first().id]: 7.9, nope: 2 }, tier: 'sapling', lang: 'zh', dots: false, missed: { 6: 4 }, endlessBest: 5, last: first().id });
    expect(kept).toMatchObject({ stars: { [first().id]: 3 }, tier: 'sapling', lang: 'zh', dots: false, missed: { 6: 4 }, endlessBest: 5, last: first().id });
    const store = storage();
    store.set('save', 'not a save at all');
    const { pp } = mount(store);
    expect(pp.screen).toBe('home');
    expect(pp.save.stars).toEqual({});
  });

  it('plays on when storage throws', () => {
    const store = storage();
    store.set = () => { throw new Error('quota'); };
    const { pp, click } = mount(store);
    click('[data-act=play]');
    expect(() => pp.solve()).not.toThrow();
    expect(pp.screen).toBe('win');
  });
});

describe('plus pals shell: parent corner', () => {
  it('stays shut for random taps and opens for the three numbers in order', () => {
    const { root, pp, click } = mount();
    click('[data-act=parent]');
    expect(pp.screen).toBe('gate');
    const code = pp.gateCode!;
    expect(code).toHaveLength(3);
    const wrong = [1, 2, 3, 4, 5, 6, 7, 8, 9].find(n => n !== code[0])!;
    click(`[data-act=gate-key][data-n="${wrong}"]`);
    expect(pp.screen).toBe('gate'); // a new code, still shut
    for (const n of pp.gateCode!) click(`[data-act=gate-key][data-n="${n}"]`);
    expect(pp.screen).toBe('parent');
    expect(root.querySelectorAll('[data-act=tier]')).toHaveLength(3);
  });

  it('tiers set the helpers, switches override them, and a new tier clears the overrides', () => {
    const { pp, click } = mount();
    pp.parent();
    expect(settingsOf(pp.save)).toEqual({ dots: true, voice: true, hint: 'nudge' });
    click('[data-act=tier][data-value=tree]');
    expect(settingsOf(pp.save)).toEqual({ dots: false, voice: false, hint: 'late' });
    click('[data-act=dots][data-value=on]');
    expect(settingsOf(pp.save)).toMatchObject({ dots: true, voice: false });
    click('[data-act=tier][data-value=sapling]');
    expect(settingsOf(pp.save)).toEqual({ dots: true, voice: true, hint: 'button' });
    expect(pp.save.dots).toBeUndefined();
  });

  it('switches language everywhere and remembers it', () => {
    const { root, pp, click, store } = mount();
    pp.parent();
    click('[data-act=lang][data-value=zh]');
    expect(root.querySelector('.pp-head h2')!.textContent).toBe('家长角');
    click('[data-act=lang][data-value=en]');
    expect(root.querySelector('.pp-head h2')!.textContent).toBe('Parent corner');
    expect((store.values.get('save') as Save).lang).toBe('en');
    pp.home();
    expect(root.querySelector('.pp-logo h1')!.textContent).toBe('Plus Pals');
    expect(root.querySelector('[data-act=map] b')!.textContent).toBe('Map');
  });

  it('counts the numbers a child was refused on, and shows the top ones', () => {
    const { root, pp, click } = mount();
    click('[data-act=play]');
    const s = pp.board!.getState();
    const wrong = s.pieces.find(p => p.value !== s.monsters[0].want)!;
    const monster = root.querySelector<HTMLElement>('[data-pp-monster]'), pal = root.querySelector<HTMLElement>(`[data-pp-pal="${wrong.id}"]`);
    if (!monster || !pal) return; // the real board refuses through its own input; onRefused is its contract
    pal.click(); monster.click();
    expect(topMissed(pp.save)).toEqual([{ n: s.monsters[0].want, times: 1 }]);
    pp.parent();
    expect(root.querySelector('.pp-facts')!.textContent).toContain(`${s.monsters[0].want} (1×)`);
  });

  it('resets progress only after a confirm, and keeps the settings', () => {
    const { pp, click, store } = mount();
    click('[data-act=play]'); pp.solve();
    pp.parent(); click('[data-act=tier][data-value=sapling]');
    click('[data-act=reset]');
    expect(pp.screen).toBe('confirm');
    click('.pp-over [data-act=close]');
    expect(pp.save.stars[first().id]).toBe(3);
    click('[data-act=reset]'); click('[data-act=reset-yes]');
    expect(pp.save.stars).toEqual({});
    expect(pp.save.tier).toBe('sapling');
    expect(savedStars(store)).toEqual({});
  });
});

describe('plus pals shell: daily and endless', () => {
  it('the temporary generator only makes puzzles that can be won, at every tier and step', () => {
    let seed = 7;
    const rng = () => { seed = (1103515245 * seed + 12345) >>> 0; return seed / 2 ** 32; };
    for (const tier of ['sprout', 'sapling', 'tree'] as const) for (let step = 0; step <= MAX_STEP; step += 1) for (let i = 0; i < 12; i += 1) {
      const p = makePuzzle(rng, tier, step);
      expect(p.pieces.length).toBeLessThanOrEqual(p.cols * p.rows);
      expect(new Set(p.pieces.map(q => q.cell)).size).toBe(p.pieces.length);
      expect(p.monsters.length).toBeGreaterThanOrEqual(1); expect(p.monsters.length).toBeLessThanOrEqual(3);
      expect(Math.max(...p.monsters)).toBeLessThanOrEqual(p.cap);
      expect(parOf(p), `${tier} ${step} ${JSON.stringify(p)}`).not.toBeNull();
    }
  });

  it('the temporary solver finds shortest lines and knows a dead end', () => {
    for (const lv of LEVELS) expect(parOf(lv), lv.id).toBe(lv.par);
    const dead = initialState({ cols: 3, rows: 2, pieces: [{ value: 2, cell: 0 }, { value: 2, cell: 1 }], monsters: [3], cap: 10, adjacency: false, scissors: 0 });
    expect(isStuck(dead)).toBe(true); expect(hintFor(dead)).toBeNull(); expect(shortestFrom(dead)).toBeNull();
    const cut = initialState({ cols: 3, rows: 2, pieces: [{ value: 5, cell: 0 }], monsters: [2, 3], cap: 10, adjacency: false, scissors: 1 });
    expect(shortestFrom(cut)).toBe(3);
    const far = initialState({ cols: 3, rows: 1, pieces: [{ value: 1, cell: 0 }, { value: 2, cell: 2 }], monsters: [3], cap: 10, adjacency: true, scissors: 0 });
    expect(isStuck(far)).toBe(true);
    let s = cut; for (let i = 0; i < 3; i += 1) { const r = applyMove(s, hintFor(s)!); if (r.ok) s = r.state; }
    expect(isWon(s)).toBe(true);
  });

  it("plays today's puzzle, records the streak and offers the shared result line", () => {
    const { root, pp, click, store, svc } = mount();
    click('[data-act=daily]');
    expect(pp.mode).toBe('daily');
    const puzzle = JSON.stringify(pp.puzzle);
    pp.solve();
    expect(pp.screen).toBe('win');
    expect(readDaily(store)).toMatchObject({ streak: 1, played: 1 });
    expect(svc.reportEnd).toHaveBeenCalledWith({ result: 'win', value: 3 });
    expect(root.querySelector('.pp-over [data-act=share]')).not.toBeNull();
    expect(savedStars(store)).toEqual({}); // the daily is not a campaign level
    pp.home();
    expect(root.querySelector('[data-act=daily]')!.classList.contains('done')).toBe(true);
    pp.daily();
    expect(JSON.stringify(pp.puzzle)).toBe(puzzle); // same puzzle all day
    const zh = resultLine('plus-pals', { score: '★★★', day: '2026-12-09', streak: 3, zh: true });
    expect(zh.text).toContain('加加团 每日挑战 2026-12-09 · ★★★ · 连续 3 天');
    expect(zh.url).toBe('https://games.integ.life/play/plus-pals/');
    expect(resultLine('plus-pals', { score: '★☆☆', day: '2026-12-09', zh: false, good: false }).text).toContain('lightbulb');
  });

  it('runs puzzle after puzzle, counts the streak, gets harder after two quick clears and easier after a hint', () => {
    const { root, pp, click, svc } = mount();
    click('[data-act=endless]');
    expect(pp.mode).toBe('endless');
    const start = pp.run.step;
    pp.solve();
    expect(pp.run).toMatchObject({ streak: 1, step: start });
    click('.pp-over [data-act=next]');
    expect(root.querySelector('[data-streak]')!.textContent).toBe('1');
    pp.solve();
    expect(pp.run).toMatchObject({ streak: 2, step: start + 1 });
    click('.pp-over [data-act=next]');
    click('[data-act=hint]'); pp.solve();
    expect(pp.run).toMatchObject({ streak: 3, step: start });
    expect(pp.save.endlessBest).toBe(3);
    expect(svc.reportEnd).not.toHaveBeenCalled();
    click('.pp-over [data-act=home]');
    expect(svc.reportEnd).toHaveBeenCalledWith({ result: 'win', value: 3 }); // one round = one run
    expect(root.querySelector('[data-act=endless] em')!.textContent).toContain('3');
    click('[data-act=endless]');
    expect(pp.run.streak).toBe(0);
  });

  it('keeps a Versus door on the home screen that only says coming soon', () => {
    const { root, pp, click } = mount();
    click('[data-act=versus]');
    expect(pp.screen).toBe('versus');
    expect(root.querySelector('.pp-versus')).not.toBeNull();
    click('[data-versus-exit]');
    expect(pp.screen).toBe('home');
    expect(root.querySelector('.pp-versus')).toBeNull();
  });
});

describe('plus pals shell: lifecycle', () => {
  it('pause locks input, resume gives it back, restart resets the level', () => {
    const { pp, click, ctl } = mount();
    click('[data-act=play]');
    pp.step();
    ctl.pause();
    click('[data-act=undo]');
    expect(pp.board!.getState().moves).toBe(1);
    ctl.resume();
    ctl.restart();
    expect(pp.board!.getState().moves).toBe(0);
    pp.solve();
    ctl.restart(); // from the win card: the same level again
    expect(pp.screen).toBe('play'); expect(pp.won).toBe(false); expect(pp.level).toBe(first().id);
  });

  it('destroy clears the host, the board, every timer and every listener', () => {
    vi.useFakeTimers();
    const addWin = vi.spyOn(window, 'addEventListener'), removeWin = vi.spyOn(window, 'removeEventListener');
    const store = storage();
    const { host, root, pp, click, ctl, svc } = mount(store);
    vi.runOnlyPendingTimers(); // jsdom's own one-off (the <style> element); the home screen starts none of ours
    expect(vi.getTimerCount()).toBe(0);
    click('[data-act=play]'); pp.solve();
    click('.pp-over [data-act=replay]');
    expect(vi.getTimerCount()).toBeGreaterThan(0); // the quiet-while timer of the Sprout hint
    const board = pp.board!;
    const destroyed = vi.spyOn(board, 'destroy');
    ctl.destroy();
    expect(destroyed).toHaveBeenCalledTimes(1);
    expect(host.childElementCount).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    for (const [type, fn] of addWin.mock.calls) expect(removeWin.mock.calls.some(c => c[0] === type && c[1] === fn), `window ${type} listener`).toBe(true);
    const calls = svc.reportScore.mock.calls.length, writes = JSON.stringify([...store.values]);
    root.querySelector<HTMLElement>('[data-act=hint]')?.click(); root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    vi.advanceTimersByTime(60_000);
    expect(svc.reportScore.mock.calls.length).toBe(calls);
    expect(JSON.stringify([...store.values])).toBe(writes);
    expect(() => ctl.destroy()).not.toThrow();
  });
});
