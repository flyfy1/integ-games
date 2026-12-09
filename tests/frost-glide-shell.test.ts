import { afterEach, describe, expect, it, vi } from 'vitest';
import { actionsFor, gamepadProfiles, gamepadRepeat } from '../src/games/_shared/gamepad-bridge';
import { totalStars, unlockedIds } from '../src/games/frost-glide';
import { LEVELS } from '../src/games/frost-glide/levels';
import { parseLevel, slide, solve, startState, type Dir } from '../src/games/frost-glide/rules';
import { KEY, mount, restore, storage } from './fixtures/frost-glide-mount';

/**
 * The shell against the shipped level set. Nothing here may depend on what that set contains (how many levels or
 * chapters, which have names or tips): tests/frost-glide-chapters.test.ts covers those cases with its own set.
 */
afterEach(restore);
const solutionOf = (i: number) => { const L = parseLevel(LEVELS[i].rows); return solve(L)!; };
/** A direction that moves from the start of a level, and one that does not (if any). */
function firstMoves(i: number) {
  const L = parseLevel(LEVELS[i].rows), s = startState(L);
  const dirs: Dir[] = ['U', 'D', 'L', 'R'];
  return { open: dirs.filter(d => slide(L, s, d)), shut: dirs.filter(d => !slide(L, s, d)) };
}

describe('frost glide shell', () => {
  it('opens straight into level 1 and takes a move from the first key', () => {
    const { fg, key } = mount();
    expect(fg.level).toBe(1);
    key(KEY[firstMoves(0).open[0]]);
    expect(fg.moves).toBe(1);
  });

  it('does not count a move into a wall', () => {
    const { fg, key } = mount();
    const { shut, open } = firstMoves(0);
    for (const d of shut) key(KEY[d]);
    expect(fg.moves).toBe(0);
    key(KEY[open[0]].replace('Arrow', '') === 'Up' ? 'w' : KEY[open[0]]); // WASD works as well as the arrows
    expect(fg.moves).toBe(1);
  });

  it('undoes instantly, and reset is itself undoable', () => {
    const { fg, key } = mount();
    const sol = solutionOf(0);
    const start = { ...fg.state };
    key(KEY[sol[0]]);
    const after1 = { ...fg.state };
    expect(after1).not.toEqual(start);
    key('z');
    expect(fg.moves).toBe(0); expect(fg.state).toEqual(start);
    key(KEY[sol[0]]); key('r');
    expect(fg.moves).toBe(0); expect(fg.state).toEqual(start);
    key('z');
    expect(fg.moves).toBe(1); expect(fg.state).toEqual(after1);
  });

  it('plays the solver\'s solution from keys (as the gamepad bridge sends them), saves the clear and unlocks the next level', () => {
    vi.useFakeTimers();
    const { fg, key, store, svc, root } = mount();
    const sol = solutionOf(0);
    for (const d of sol) key(KEY[d]);
    expect(fg.won).toBe(true);
    const save = store.values.get('save') as { best: Record<string, number> };
    expect(save.best[LEVELS[0].id]).toBe(LEVELS[0].par);
    expect(totalStars(save.best)).toBe(3);
    expect(svc.reportScore).toHaveBeenCalledWith(3);
    expect(svc.reportComplete).toHaveBeenCalledWith(1 / LEVELS.length);
    expect(svc.reportEnd).toHaveBeenCalledWith({ result: 'win', value: sol.length });
    // GA: one level_complete for the first clear, numbers and the row-hash id only.
    expect(svc.track).toHaveBeenCalledTimes(1);
    expect(svc.track).toHaveBeenCalledWith('level_complete', expect.objectContaining({ level: 1, level_id: LEVELS[0].id, par: LEVELS[0].par, moves: sol.length, hints: 0, undos: 0, resets: 0, tries: 1 }));
    key(KEY[sol[0]]); // a key during the pause before the card brings the card, it does not move
    expect(fg.screen).toBe('win');
    expect(root.querySelectorAll('.fg-stars .lit')).toHaveLength(3);
    expect(unlockedIds(save.best).has(LEVELS[0].id)).toBe(true);
    if (LEVELS.length > 1) {
      key('Enter'); // a synthetic Enter presses Next
      expect(fg.level).toBe(2);
      expect(fg.moves).toBe(0);
      expect(unlockedIds(save.best).has(LEVELS[1].id)).toBe(true);
    }
    // Two levels may be left behind: with one cleared, the next three are open and the one after is not.
    if (LEVELS.length > 3) expect(unlockedIds(save.best).has(LEVELS[3].id)).toBe(true);
    if (LEVELS.length > 4) expect(unlockedIds(save.best).has(LEVELS[4].id)).toBe(false);
  });

  it('wins with moving pictures too: slides queue up behind the animation and the card follows the last one', () => {
    vi.useFakeTimers();
    const { fg, key } = mount(storage(), false);
    const last = LEVELS.length;
    fg.start(last);
    for (const d of solutionOf(last - 1)) key(KEY[d]); // far faster than the slides can be drawn
    expect(fg.won).toBe(true);
    expect(fg.moves).toBe(LEVELS[last - 1].par);
    vi.advanceTimersByTime(20000);
    expect(fg.screen).toBe('win');
  });

  it('every level can be cleared through the shell, and the last one sends you to the level list', () => {
    vi.useFakeTimers();
    const { fg, key, root, store } = mount();
    for (let i = 0; i < LEVELS.length; i++) {
      fg.start(i + 1);
      for (const d of fg.solution()) key(KEY[d as Dir]);
      expect(fg.won, `level ${i + 1}`).toBe(true);
      vi.advanceTimersByTime(1000);
      expect(fg.screen).toBe('win');
    }
    const save = store.values.get('save') as { best: Record<string, number> };
    expect(totalStars(save.best)).toBe(LEVELS.length * 3);
    key('Enter');
    expect(fg.screen).toBe('menu');
    expect(root.querySelectorAll('.fg-level')).toHaveLength(LEVELS.length);
    expect(root.querySelectorAll('.fg-level.locked')).toHaveLength(0);
    expect(root.querySelectorAll('.fg-level.done')).toHaveLength(LEVELS.length);
  });

  it('gives a hint that is the first move of a shortest solution', () => {
    const { fg, key, root } = mount();
    const before = fg.solution();
    key('h');
    const banner = root.querySelector<HTMLElement>('.fg-banner')!;
    expect(banner.hidden).toBe(false);
    expect(banner.textContent).toContain(String(before.length));
    expect(fg.moves).toBe(0); // a hint is not a move
  });

  it('says when the light gate is out of reach and offers undo', () => {
    // An ad-hoc board with a trap: sliding right crosses the switch, which shuts the violet gate behind you.
    const { fg, key, root, store } = mount();
    fg.adhoc(['S.Bo#', '..E##']);
    key('ArrowRight');
    const banner = root.querySelector<HTMLElement>('.fg-banner')!;
    expect(banner.hidden).toBe(false);
    expect(banner.querySelector('[data-act=undo]')).not.toBeNull();
    key('h'); // no hint from a dead position, the notice stays
    expect(banner.hidden).toBe(false);
    expect(banner.querySelector('[data-act=undo]')).not.toBeNull();
    banner.querySelector<HTMLElement>('[data-act=undo]')!.click();
    expect(fg.moves).toBe(0);
    expect(banner.hidden).toBe(true);
    key('ArrowDown'); key('ArrowRight'); // the real way out
    expect(fg.won).toBe(true);
    // An ad-hoc board leaves no trace in the save.
    expect((store.values.get('save') as { best: Record<string, number>; last?: string }).best).toEqual({});
    expect((store.values.get('save') as { last?: string }).last).toBe(LEVELS[0].id);
  });

  it('opens the level list, locks levels that are not reached yet, and switches language', () => {
    const { fg, key, root } = mount();
    key('l');
    expect(fg.screen).toBe('menu');
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('.fg-level')];
    expect(buttons).toHaveLength(LEVELS.length);
    expect(buttons.map(b => b.classList.contains('locked'))).toEqual(LEVELS.map((_, i) => i >= 3));
    expect(buttons.every(b => !b.disabled)).toBe(true); // a locked level stays tappable, to say why
    const undoBefore = root.querySelector('.fg-undo b')!.textContent, titleBefore = root.querySelector('.fg-title')!.textContent;
    root.querySelector<HTMLElement>('[data-act=lang]')!.click();
    expect(root.querySelector('.fg-undo b')!.textContent).not.toBe(undoBefore);
    expect(root.querySelector('.fg-title')!.textContent).not.toBe(titleBefore);
    expect(fg.screen).toBe('menu');
    // Both names of the game are on the level list, one per language.
    const names = new Set<string>([root.querySelector('.fg-menuhead h2')!.textContent!, root.getAttribute('aria-label')!]);
    root.querySelector<HTMLElement>('[data-act=lang]')!.click();
    names.add(root.querySelector('.fg-menuhead h2')!.textContent!); names.add(root.getAttribute('aria-label')!);
    expect([...names].sort()).toEqual(['Frost Glide', '冰湖灯灵'].sort());
    key('l');
    expect(fg.screen).toBe('play');
  });

  it('keeps old progress readable, resumes at the first level still to clear and ignores junk in the save', () => {
    const store = storage();
    store.set('save', { v: 1, best: { [LEVELS[0].id]: LEVELS[0].par + 3, 'not-a-level': 3, [LEVELS[LEVELS.length - 1].id]: 'x' }, last: 'nope', lang: 'zh' });
    const { fg, root } = mount(store);
    expect(fg.level).toBe(Math.min(2, LEVELS.length));
    expect(root.querySelector('.fg-undo b')!.textContent).toBe('撤销');
    // A save from before stats existed has none, and gets none for the level it had already cleared.
    const again = mount(store);
    again.fg.start(1);
    again.solveIt();
    const save = store.values.get('save') as { best: Record<string, number>; stats: Record<string, { first?: unknown; attempts: number }> };
    expect(save.best[LEVELS[0].id]).toBe(LEVELS[0].par);
    expect(save.stats[LEVELS[0].id].first).toBeUndefined();
  });

  it('mounts, pauses, restarts and destroys cleanly', () => {
    const { host, ctl, fg, key } = mount();
    key(KEY[firstMoves(0).open[0]]);
    expect(() => { ctl.pause(); ctl.resume(); ctl.restart(); }).not.toThrow();
    expect(fg.moves).toBe(0);
    expect(() => ctl.destroy()).not.toThrow();
    expect(host.childElementCount).toBe(0);
  });

  it('has a controller profile with single-axis repeat and labelled undo / hint', () => {
    const p = gamepadProfiles['frost-glide'];
    expect(p.up).toBe('ArrowUp'); expect(p.south).toBe('Enter'); expect(p.east).toBe('z'); expect(p.north).toBe('h');
    expect(gamepadRepeat['frost-glide'].ArrowLeft).toBeDefined();
    const labels = Object.fromEntries(actionsFor('frost-glide').map(a => [a.key, a.label[0]]));
    expect(labels.z).toBe('Undo'); expect(labels.h).toBe('Hint');
  });
});
