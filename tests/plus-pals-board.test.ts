import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameServices } from '../src/core/game-types';
import { MONSTER_COUNT, dotLayout, monsterSvg, palSvg } from '../src/games/plus-pals/art';
import { REFUSAL_GAP_MS, STUCK_GAP_MS, createAudio, noteOf, type PalsAudio, type VoiceLog } from '../src/games/plus-pals/audio';
import { createBoard } from '../src/games/plus-pals/board';
import type { BoardOptions, Move, Puzzle, Refusal, State } from '../src/games/plus-pals/types';

function services(over: Partial<GameServices> = {}): GameServices {
  return {
    storage: { get: <T>(_k: string, f: T) => f, set: () => undefined, remove: () => undefined },
    sound: { muted: false, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() }, random: () => 0.5,
    reportScore: vi.fn(), reportComplete: vi.fn(), isReducedMotion: true, ...over
  } as GameServices;
}
const fakeAudio = () => ({ cue: vi.fn(), say: vi.fn(), sayMerge: vi.fn(), sayNumber: vi.fn(), preload: vi.fn(), react: vi.fn(), setVoice: vi.fn(), stop: vi.fn() }) satisfies PalsAudio;

const P = (over: Partial<Puzzle> = {}): Puzzle => ({
  cols: 3, rows: 2, pieces: [{ value: 1, cell: 0 }, { value: 2, cell: 2 }, { value: 4, cell: 4 }], monsters: [3], cap: 5, adjacency: false, scissors: 0, ...over
});

function mount(puzzle: Puzzle = P(), o: Partial<BoardOptions> = {}, svc: Partial<GameServices> = {}) {
  const host = document.createElement('div'); document.body.append(host);
  const audio = fakeAudio();
  const changes: (Move | null)[] = [], refused: Refusal[] = [], wins: State[] = [];
  const board = createBoard(host, services(svc), audio, {
    puzzle, lang: 'en', showDots: true, voice: true,
    onChange: (_s, m) => changes.push(m), onRefused: w => refused.push(w), onWin: s => wins.push(s), ...o
  });
  const root = host.querySelector<HTMLElement>('[data-pp-board]')!;
  const pal = (id: number) => root.querySelector<HTMLElement>(`[data-pp-pal="${id}"]`)!;
  const mon = (id: number) => root.querySelector<HTMLElement>(`[data-pp-monster="${id}"]`)!;
  /** Centre of a pal or monster in board pixels, read back from where the board put it. */
  const at = (el: HTMLElement) => {
    const m = /translate3d\(([-\d.]+)px,\s*([-\d.]+)px/.exec(el.style.transform)!;
    const size = parseFloat(root.style.getPropertyValue(el.hasAttribute('data-pp-monster') ? '--m' : '--p'));
    return { x: Number(m[1]) + size / 2, y: Number(m[2]) + size / 2 };
  };
  const fire = (type: string, target: Element, p: { x: number; y: number }, pointerId = 1) => {
    const Ctor = (window as unknown as { PointerEvent?: typeof PointerEvent }).PointerEvent ?? (MouseEvent as unknown as typeof PointerEvent);
    const e = new Ctor(type, { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y, pointerId, pointerType: 'touch', button: 0 } as PointerEventInit);
    if (!('pointerId' in e) || (e as PointerEvent).pointerId !== pointerId) Object.defineProperty(e, 'pointerId', { value: pointerId });
    target.dispatchEvent(e);
  };
  const tap = (el: HTMLElement, pointerId = 1) => { const p = at(el); fire('pointerdown', el, p, pointerId); fire('pointerup', root, p, pointerId); };
  const drag = (el: HTMLElement, to: { x: number; y: number }, pointerId = 1) => {
    const p = at(el); fire('pointerdown', el, p, pointerId);
    for (let i = 1; i <= 4; i += 1) fire('pointermove', root, { x: p.x + ((to.x - p.x) * i) / 4, y: p.y + ((to.y - p.y) * i) / 4 }, pointerId);
    fire('pointerup', root, to, pointerId);
  };
  const values = () => board.getState().pieces.map(p => p.value).sort((a, b) => a - b);
  return { host, root, board, audio, changes, refused, wins, pal, mon, at, fire, tap, drag, values };
}

afterEach(() => { document.body.replaceChildren(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('plus pals board: playing', () => {
  it('draws every pal and monster of the puzzle', () => {
    const { root } = mount(P({ monsters: [3, 4] }));
    expect(root.querySelectorAll('[data-pp-pal]').length).toBe(3);
    expect(root.querySelectorAll('[data-pp-monster]').length).toBe(2);
    expect(root.querySelector('[data-pp-pal="3"]')!.getAttribute('data-value')).toBe('4');
    expect(root.querySelector('[data-pp-monster="1"] svg')!.getAttribute('data-mood')).toBe('hungry');
  });

  it('tap one pal then another: they merge, the voice says the sum, the callbacks fire', () => {
    const t = mount();
    t.tap(t.pal(1));
    expect(t.pal(1).classList.contains('is-picked')).toBe(true);
    expect(t.changes).toEqual([]);
    t.tap(t.pal(2));
    expect(t.values()).toEqual([3, 4]);
    expect(t.changes).toEqual([{ t: 'merge', a: 1, b: 2 }]);
    expect(t.pal(2).dataset.value).toBe('3');
    expect(t.root.querySelector('[data-pp-pal="1"]')).toBeNull();
    expect(t.audio.sayMerge).toHaveBeenCalledWith(2, 1, 'en');
    expect(t.audio.cue).toHaveBeenCalledWith('merge', 3);
  });

  it('tap a pal then the monster: it is fed, and the win waits for the munching', () => {
    vi.useFakeTimers();
    const t = mount();
    t.tap(t.pal(1)); t.tap(t.pal(2));
    t.tap(t.pal(2)); t.tap(t.mon(1));
    expect(t.board.getState().monsters[0].fed).toBe(true);
    expect(t.changes.at(-1)).toEqual({ t: 'feed', piece: 2, monster: 1 });
    expect(t.audio.cue).toHaveBeenCalledWith('munch');
    expect(t.wins.length).toBe(0); // still eating
    expect(t.mon(1).dataset.mood).toBe('happy');
    vi.advanceTimersByTime(3000);
    expect(t.wins.length).toBe(1);
    expect(t.mon(1).dataset.mood).toBe('cheer');
    expect(t.audio.cue).toHaveBeenCalledWith('win');
  });

  it('a scripted or keyboard click does the same as a tap', () => {
    const t = mount();
    t.pal(1).click(); t.pal(2).click();
    expect(t.values()).toEqual([3, 4]);
    t.pal(2).click(); t.mon(1).click();
    expect(t.board.getState().monsters[0].fed).toBe(true);
  });

  it('drag and drop: onto a pal merges, onto the monster feeds, onto nothing goes home', () => {
    const t = mount();
    const homeOf1 = t.pal(1).style.transform;
    t.drag(t.pal(1), { x: 5, y: 5 });
    expect(t.changes).toEqual([]);
    expect(t.pal(1).style.transform).toBe(homeOf1);
    t.drag(t.pal(1), t.at(t.pal(2)));
    expect(t.values()).toEqual([3, 4]);
    t.drag(t.pal(2), t.at(t.mon(1)));
    expect(t.board.getState().monsters[0].fed).toBe(true);
    expect(t.refused).toEqual([]);
  });

  it('a pal near a valid target makes it glow while dragging, and the monster watches', () => {
    const t = mount();
    const a = t.at(t.pal(1)), b = t.at(t.pal(2));
    t.fire('pointerdown', t.pal(1), a);
    t.fire('pointermove', t.root, { x: (a.x + b.x) / 2, y: a.y });
    t.fire('pointermove', t.root, { x: b.x - 10, y: b.y });
    expect(t.pal(1).classList.contains('is-drag')).toBe(true);
    expect(t.pal(2).classList.contains('is-target')).toBe(true);
    expect(t.mon(1).style.getPropertyValue('--lx')).not.toBe('');
    const c = t.at(t.pal(3)); // 1 + 4 = 5 is allowed, so the 4 glows too
    t.fire('pointermove', t.root, { x: c.x, y: c.y - 10 });
    expect(t.pal(2).classList.contains('is-target')).toBe(false);
    expect(t.pal(3).classList.contains('is-target')).toBe(true);
    t.fire('pointercancel', t.root, c);
    expect(t.pal(1).classList.contains('is-drag')).toBe(false);
    expect(t.root.querySelector('.is-target')).toBeNull();
    expect(t.changes).toEqual([]);
  });

  it('a flipped board maps the finger the right way round', () => {
    const t = mount(P(), { flipped: true });
    expect(t.root.classList.contains('is-flipped')).toBe(true);
    const w = 360, h = parseFloat(t.root.style.height);
    const flip = (p: { x: number; y: number }) => ({ x: w - p.x, y: h - p.y });
    const a = flip(t.at(t.pal(1))), b = flip(t.at(t.pal(2)));
    t.fire('pointerdown', t.pal(1), a);
    for (let i = 1; i <= 4; i += 1) t.fire('pointermove', t.root, { x: a.x + ((b.x - a.x) * i) / 4, y: a.y + ((b.y - a.y) * i) / 4 });
    t.fire('pointerup', t.root, b);
    expect(t.values()).toEqual([3, 4]);
  });

  it('two boards on one screen take two fingers at once without sharing anything', () => {
    const a = mount(), b = mount();
    const a1 = a.at(a.pal(1)), a2 = a.at(a.pal(2)), b3 = b.at(b.pal(3)), b1 = b.at(b.pal(1));
    a.fire('pointerdown', a.pal(1), a1, 11);
    b.fire('pointerdown', b.pal(1), b1, 22);
    a.fire('pointermove', a.root, { x: (a1.x + a2.x) / 2, y: a1.y }, 11);
    b.fire('pointermove', b.root, { x: (b1.x + b3.x) / 2, y: (b1.y + b3.y) / 2 }, 22);
    a.fire('pointermove', a.root, a2, 11);
    b.fire('pointermove', b.root, b3, 22);
    b.fire('pointerup', b.root, b3, 22);
    a.fire('pointerup', a.root, a2, 11);
    expect(a.values()).toEqual([3, 4]);
    expect(b.values()).toEqual([2, 5]);
  });

  it('a second finger on the same board does not steal the drag', () => {
    const t = mount();
    const a = t.at(t.pal(1)), b = t.at(t.pal(2));
    t.fire('pointerdown', t.pal(1), a, 1);
    t.fire('pointerdown', t.pal(3), t.at(t.pal(3)), 2);
    t.fire('pointerup', t.root, t.at(t.pal(3)), 2);
    t.fire('pointermove', t.root, { x: (a.x + b.x) / 2, y: a.y }, 1);
    t.fire('pointermove', t.root, b, 1);
    t.fire('pointerup', t.root, b, 1);
    expect(t.changes).toEqual([{ t: 'merge', a: 1, b: 2 }]);
  });
});

describe('plus pals board: refusals', () => {
  it('too big: nothing changes and the reason is reported', () => {
    const t = mount();
    const before = t.board.getState();
    t.tap(t.pal(2)); t.tap(t.pal(3)); // 2 + 4 > 5
    expect(t.refused).toEqual(['too-big']);
    expect(t.board.getState()).toBe(before);
    expect(t.changes).toEqual([]);
    expect(t.audio.cue).toHaveBeenCalledWith('refuse');
    expect(t.pal(2).classList.contains('fx-puff')).toBe(true);
    expect(t.pal(3).classList.contains('fx-puff')).toBe(true);
    expect(t.board.canUndo()).toBe(false);
  });

  it('not adjacent: the dragged pal snaps back and its neighbours pulse', () => {
    const t = mount(P({ adjacency: true, pieces: [{ value: 1, cell: 0 }, { value: 2, cell: 1 }, { value: 1, cell: 5 }] }));
    const before = t.board.getState(), homeOf1 = t.pal(1).style.transform;
    t.drag(t.pal(1), t.at(t.pal(3)));
    expect(t.refused).toEqual(['not-adjacent']);
    expect(t.board.getState()).toBe(before);
    expect(t.pal(1).style.transform).toBe(homeOf1);
    expect(t.pal(2).classList.contains('fx-pulse')).toBe(true);
    expect(t.root.querySelectorAll('.ppb-stone').length).toBe(6);
    t.drag(t.pal(1), t.at(t.pal(2)));
    expect(t.values()).toEqual([1, 3]);
  });

  it('too many / too few: the monster says no (and the voice says why), nothing is lost', () => {
    vi.useFakeTimers();
    const t = mount();
    const before = t.board.getState();
    t.tap(t.pal(3)); t.tap(t.mon(1));
    expect(t.refused).toEqual(['too-many']);
    expect(t.mon(1).dataset.mood).toBe('no');
    expect(t.audio.react).toHaveBeenCalledWith('tooMany', 'en');
    t.board.setOptions({ lang: 'zh' });
    t.tap(t.pal(1)); t.tap(t.mon(1));
    expect(t.refused).toEqual(['too-many', 'too-few']);
    expect(t.audio.react).toHaveBeenLastCalledWith('tooFew', 'zh');
    expect(t.board.getState()).toBe(before);
    expect(t.root.querySelectorAll('[data-pp-pal]').length).toBe(3);
    vi.advanceTimersByTime(2000);
    expect(t.mon(1).dataset.mood).toBe('hungry');
    expect(t.wins).toEqual([]);
  });

  it('stays quiet when the voice is off', () => {
    const t = mount(P(), { voice: false });
    t.tap(t.pal(3)); t.tap(t.mon(1));
    t.tap(t.pal(1)); t.tap(t.pal(2));
    expect(t.audio.say).not.toHaveBeenCalled();
    expect(t.audio.sayMerge).not.toHaveBeenCalled();
    expect(t.audio.react).not.toHaveBeenCalled();
  });

  it('every refusal with a recorded line asks for it; a move that makes no sense gets the cue only', () => {
    const big = mount(P({ pieces: [{ value: 4, cell: 0 }, { value: 2, cell: 1 }], monsters: [4] }));
    big.tap(big.pal(1)); big.tap(big.pal(2));
    expect(big.refused).toEqual(['too-big']);
    expect(big.audio.react).toHaveBeenLastCalledWith('tooBig', 'en');
    const far = mount(P({ adjacency: true }));
    far.tap(far.pal(1)); far.tap(far.pal(2));
    expect(far.refused).toEqual(['not-adjacent']);
    expect(far.audio.react).toHaveBeenLastCalledWith('notNext', 'en');
    const fed = mount(P({ pieces: [{ value: 3, cell: 0 }, { value: 3, cell: 1 }, { value: 4, cell: 2 }], monsters: [3, 4] }));
    fed.tap(fed.pal(1)); fed.tap(fed.mon(1));
    fed.tap(fed.pal(2)); fed.tap(fed.mon(1));
    expect(fed.refused).toEqual(['already-fed']);
    expect(fed.audio.react).toHaveBeenLastCalledWith('full', 'en');
  });

  it('a fed monster says yum, except the last one: the win has its own line', () => {
    vi.useFakeTimers();
    const t = mount(P({ pieces: [{ value: 3, cell: 0 }, { value: 4, cell: 1 }], monsters: [3, 4] }));
    t.tap(t.pal(1)); t.tap(t.mon(1));
    expect(t.audio.react.mock.calls).toEqual([['yum', 'en']]);
    t.tap(t.pal(2)); t.tap(t.mon(2));
    vi.advanceTimersByTime(2000);
    expect(t.audio.react.mock.calls).toEqual([['yum', 'en']]);
    expect(t.wins.length).toBe(1);
  });

  it('the first golden ten of a board gets its line, queued behind the sum sentence; a second ten only sparkles', () => {
    const t = mount(P({ cap: 10, cols: 2, rows: 2, pieces: [{ value: 1, cell: 0 }, { value: 9, cell: 1 }, { value: 2, cell: 2 }, { value: 8, cell: 3 }], monsters: [10, 10] }));
    t.tap(t.pal(1)); t.tap(t.pal(2));
    expect(t.audio.sayMerge).toHaveBeenLastCalledWith(9, 1, 'en');
    expect(t.audio.react.mock.calls).toEqual([['madeTen', 'en', true]]);
    expect(t.audio.sayMerge.mock.invocationCallOrder[0]).toBeLessThan(t.audio.react.mock.invocationCallOrder[0]);
    t.tap(t.pal(3)); t.tap(t.pal(4));
    expect(t.audio.sayMerge).toHaveBeenCalledTimes(2);
    expect(t.audio.react).toHaveBeenCalledTimes(1);
  });

  it('a locked board ignores taps, drags and clicks', () => {
    const t = mount();
    t.board.setLocked(true);
    t.tap(t.pal(1)); t.tap(t.pal(2));
    t.drag(t.pal(1), t.at(t.pal(2)));
    t.pal(1).click(); t.pal(2).click();
    expect(t.changes).toEqual([]);
    expect(t.root.querySelector('.is-picked')).toBeNull();
    t.board.setLocked(false);
    t.tap(t.pal(1)); t.tap(t.pal(2));
    expect(t.values()).toEqual([3, 4]);
  });
});

describe('plus pals board: handle', () => {
  it('undo and reset rewind the state and the picture', () => {
    const t = mount();
    const start = t.board.getState();
    expect(t.board.undo()).toBe(false);
    t.tap(t.pal(1)); t.tap(t.pal(2));
    expect(t.board.canUndo()).toBe(true);
    expect(t.board.undo()).toBe(true);
    expect(t.board.getState()).toBe(start);
    expect(t.changes).toEqual([{ t: 'merge', a: 1, b: 2 }, null]);
    expect(t.root.querySelectorAll('[data-pp-pal]').length).toBe(3);
    expect(t.pal(1).dataset.value).toBe('1'); expect(t.pal(2).dataset.value).toBe('2');
    expect(t.audio.cue).toHaveBeenCalledWith('undo');
    t.tap(t.pal(1)); t.tap(t.pal(3));
    t.board.reset();
    expect(t.board.getState()).toEqual(start);
    expect(t.board.canUndo()).toBe(false);
    expect(t.changes.at(-1)).toBeNull();
    expect([...t.root.querySelectorAll<HTMLElement>('[data-pp-pal]')].map(e => e.dataset.value).sort()).toEqual(['1', '2', '4']);
  });

  it('applyMove plays a move from outside and stays silent when the rules refuse it', () => {
    const t = mount();
    expect(t.board.applyMove({ t: 'merge', a: 2, b: 3 })).toBe(false);
    expect(t.refused).toEqual([]);
    expect(t.board.applyMove({ t: 'merge', a: 1, b: 2 })).toBe(true);
    expect(t.values()).toEqual([3, 4]);
    expect(t.pal(2).dataset.value).toBe('3');
    expect(t.board.applyMove({ t: 'feed', piece: 2, monster: 1 })).toBe(true);
    expect(t.changes).toEqual([{ t: 'merge', a: 1, b: 2 }, { t: 'feed', piece: 2, monster: 1 }]);
    expect(t.board.applyMove({ t: 'merge', a: 3, b: 3 })).toBe(false);
  });

  it('with motion on, the state changes at once and the picture catches up; input is never blocked', () => {
    vi.useFakeTimers();
    const t = mount(P({ pieces: [{ value: 1, cell: 0 }, { value: 2, cell: 2 }, { value: 2, cell: 4 }] }), {}, { isReducedMotion: false });
    t.tap(t.pal(1)); t.tap(t.pal(2));
    expect(t.values()).toEqual([2, 3]);
    expect(t.pal(2).dataset.value).toBe('3');
    expect(t.root.querySelectorAll('.ppb-pal').length).toBe(3); // the merged pal is still pouring its dot over
    expect(t.root.querySelectorAll('[data-pp-pal]').length).toBe(2);
    vi.advanceTimersByTime(60);
    t.tap(t.pal(2)); t.tap(t.pal(3)); // straight on, mid-animation: 3 + 2
    expect(t.values()).toEqual([5]);
    vi.advanceTimersByTime(3000);
    expect(t.root.querySelectorAll('.ppb-pal').length).toBe(1);
    expect(t.pal(3).querySelectorAll('.pp-dot').length).toBe(5);
    expect(t.pal(3).querySelector('svg')!.getAttribute('data-value')).toBe('5');
    expect(t.root.querySelector('.ppb-dot')).toBeNull();
  });

  it('counts the dots across one by one, and a ten gets the gold cue', () => {
    vi.useFakeTimers();
    const t = mount(P({ cap: 10, pieces: [{ value: 4, cell: 0 }, { value: 6, cell: 1 }], monsters: [10] }), {}, { isReducedMotion: false });
    t.drag(t.pal(1), t.at(t.pal(2)));
    const seen = new Set<number>();
    for (let i = 0; i < 80; i += 1) { vi.advanceTimersByTime(20); seen.add(t.pal(2).querySelectorAll('.pp-dot').length); }
    expect([...seen].sort((a, b) => a - b)).toEqual([6, 7, 8, 9, 10]);
    expect(t.audio.cue).toHaveBeenCalledWith('gold');
    expect(t.audio.cue).not.toHaveBeenCalledWith('merge', 10);
  });

  it('onWin fires once, after the last monster has eaten; then the board is finished until reset', () => {
    vi.useFakeTimers();
    const t = mount(P({ pieces: [{ value: 3, cell: 0 }, { value: 4, cell: 1 }, { value: 1, cell: 2 }], monsters: [3, 4] }), {}, { isReducedMotion: false });
    t.drag(t.pal(1), t.at(t.mon(1)));
    vi.advanceTimersByTime(5000);
    expect(t.wins.length).toBe(0);
    expect(t.mon(1).dataset.mood).toBe('sleepy');
    expect(t.mon(1).querySelector('.pp-heart')).not.toBeNull();
    t.drag(t.pal(2), t.at(t.mon(2)));
    expect(t.board.getState().monsters.every(m => m.fed)).toBe(true);
    vi.advanceTimersByTime(250);
    expect(t.wins.length).toBe(0); // the pal is still hopping into the mouth
    vi.advanceTimersByTime(5000);
    expect(t.wins.length).toBe(1);
    expect(t.board.canUndo()).toBe(false);
    expect(t.board.undo()).toBe(false);
    expect(t.board.applyMove({ t: 'merge', a: 3, b: 3 })).toBe(false);
    t.tap(t.pal(3));
    expect(t.root.querySelector('.is-picked')).toBeNull();
    vi.advanceTimersByTime(5000);
    expect(t.wins.length).toBe(1);
    t.board.reset();
    expect(t.board.getState().monsters.some(m => m.fed)).toBe(false);
    expect(t.mon(1).dataset.mood).toBe('hungry');
  });

  it('reset during the last bite cancels the win', () => {
    vi.useFakeTimers();
    const t = mount(P({ pieces: [{ value: 3, cell: 0 }] }), {}, { isReducedMotion: false });
    t.tap(t.pal(1)); t.tap(t.mon(1));
    t.board.reset();
    vi.advanceTimersByTime(5000);
    expect(t.wins.length).toBe(0);
    expect(t.root.querySelectorAll('[data-pp-pal]').length).toBe(1);
  });

  it('hint marks the pals and monster of the move and clears itself', () => {
    vi.useFakeTimers();
    const t = mount();
    t.board.hint({ t: 'merge', a: 1, b: 2 });
    expect(t.pal(1).classList.contains('is-hint')).toBe(true);
    expect(t.pal(2).classList.contains('is-hint')).toBe(true);
    expect(t.root.querySelector('.ppb-hand')).not.toBeNull();
    t.board.hint({ t: 'feed', piece: 3, monster: 1 });
    expect(t.pal(1).classList.contains('is-hint')).toBe(false);
    expect(t.mon(1).classList.contains('is-hint')).toBe(true);
    expect(t.root.querySelectorAll('.ppb-hand').length).toBe(1);
    vi.advanceTimersByTime(8000);
    expect(t.root.querySelector('.is-hint')).toBeNull();
    expect(t.root.querySelector('.ppb-hand')).toBeNull();
    t.board.hint({ t: 'merge', a: 1, b: 2 });
    t.tap(t.pal(3)); // any touch ends the hint
    expect(t.root.querySelector('.ppb-hand')).toBeNull();
  });

  it('setOptions switches dots and language without touching the state', () => {
    const t = mount();
    const s = t.board.getState();
    expect(t.pal(3).querySelectorAll('.pp-dot').length).toBe(4);
    t.board.setOptions({ showDots: false });
    expect(t.root.querySelectorAll('[data-pp-pal] .pp-dot').length).toBe(0);
    expect(t.board.getState()).toBe(s);
    t.board.setOptions({ lang: 'zh' });
    t.tap(t.pal(1)); t.tap(t.pal(2));
    expect(t.audio.sayMerge).toHaveBeenCalledWith(2, 1, 'zh');
  });

  it('destroy leaves no timers, no listeners and no DOM, and nothing fires afterwards', () => {
    vi.useFakeTimers();
    const add = vi.spyOn(window, 'addEventListener'), remove = vi.spyOn(window, 'removeEventListener');
    const docAdd = vi.spyOn(document, 'addEventListener');
    const t = mount(P({ pieces: [{ value: 1, cell: 0 }, { value: 2, cell: 2 }, { value: 3, cell: 4 }] }), {}, { isReducedMotion: false });
    t.tap(t.pal(1)); t.tap(t.pal(2));          // a merge still animating
    t.board.hint({ t: 'feed', piece: 3, monster: 1 });
    t.drag(t.pal(3), t.at(t.mon(1)));          // a win still pending
    t.fire('pointerdown', t.pal(2), t.at(t.pal(2))); // and a finger still down
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    t.board.destroy();
    expect(vi.getTimerCount()).toBe(0);
    expect(t.host.childElementCount).toBe(0);
    expect(docAdd).not.toHaveBeenCalled();
    for (const [type, fn] of add.mock.calls) expect(remove.mock.calls.some(c => c[0] === type && c[1] === fn)).toBe(true);
    const cues = t.audio.cue.mock.calls.length;
    vi.advanceTimersByTime(10000);
    expect(t.wins).toEqual([]);
    expect(t.audio.cue.mock.calls.length).toBe(cues);
    t.board.destroy(); // twice is fine
    expect(t.board.applyMove({ t: 'merge', a: 1, b: 2 })).toBe(false);
  });
});

describe('plus pals board: scissors', () => {
  const cutPuzzle = () => P({ cap: 10, scissors: 1, pieces: [{ value: 5, cell: 0 }, { value: 1, cell: 2 }], monsters: [2, 3] });

  it('armed: a tap opens the chooser, the cut line moves, the tick splits the pal into the nearest empty cell', () => {
    const t = mount(cutPuzzle());
    t.board.armScissors(true);
    expect(t.root.classList.contains('is-cut')).toBe(true);
    t.tap(t.pal(1));
    const chooser = t.root.querySelector<HTMLElement>('[data-pp-cut]')!;
    expect(chooser).not.toBeNull();
    expect(chooser.querySelectorAll('[data-pp-cut-dot]').length).toBe(5);
    expect([chooser.dataset.left, chooser.dataset.right]).toEqual(['2', '3']);
    chooser.querySelector<HTMLElement>('[data-pp-cut-dot="4"]')!.click();
    expect([chooser.dataset.left, chooser.dataset.right]).toEqual(['4', '1']);
    chooser.querySelector<HTMLElement>('[data-pp-cut-dot="5"]')!.click(); // never a cut that leaves nothing
    expect([chooser.dataset.left, chooser.dataset.right]).toEqual(['4', '1']);
    chooser.querySelector<HTMLElement>('[data-pp-cut-dot="2"]')!.click();
    expect(t.changes).toEqual([]);
    chooser.querySelector<HTMLElement>('[data-pp-cut-ok]')!.click();
    expect(t.root.querySelector('[data-pp-cut]')).toBeNull();
    expect(t.changes).toEqual([{ t: 'split', piece: 1, left: 2, cell: 1 }]);
    expect(t.board.getState().pieces).toEqual([{ id: 1, value: 2, cell: 0 }, { id: 2, value: 1, cell: 2 }, { id: 3, value: 3, cell: 1 }]);
    expect(t.board.getState().scissors).toBe(0);
    expect(t.pal(1).dataset.value).toBe('2'); expect(t.pal(3).dataset.value).toBe('3');
    expect(t.audio.cue).toHaveBeenCalledWith('cut');
    expect(t.root.classList.contains('is-cut')).toBe(false); // one cut per arming
    expect(t.board.undo()).toBe(true);
    expect(t.values()).toEqual([1, 5]);
    expect(t.root.querySelectorAll('[data-pp-pal]').length).toBe(2);
  });

  it('the cross closes the chooser and changes nothing', () => {
    const t = mount(cutPuzzle());
    t.board.armScissors(true);
    t.pal(1).click();
    t.root.querySelector<HTMLElement>('[data-pp-cut-cancel]')!.click();
    expect(t.root.querySelector('[data-pp-cut]')).toBeNull();
    expect(t.changes).toEqual([]); expect(t.refused).toEqual([]);
    expect(t.root.classList.contains('is-cut')).toBe(true);
    t.board.armScissors(false);
    t.tap(t.pal(1));
    expect(t.root.querySelector('[data-pp-cut]')).toBeNull();
    expect(t.pal(1).classList.contains('is-picked')).toBe(true);
  });

  it('refuses a pal of 1, and any cut when there are no scissors left', () => {
    const t = mount(cutPuzzle());
    t.board.armScissors(true);
    t.tap(t.pal(2));
    expect(t.refused).toEqual(['bad-split']);
    expect(t.root.querySelector('[data-pp-cut]')).toBeNull();
    const none = mount(P({ scissors: 0 }));
    none.board.armScissors(true);
    none.tap(none.pal(3));
    expect(none.refused).toEqual(['no-scissors']);
    expect(none.root.querySelector('[data-pp-cut]')).toBeNull();
  });

  it('applyMove plays a split too', () => {
    const t = mount(cutPuzzle());
    expect(t.board.applyMove({ t: 'split', piece: 1, left: 3, cell: 4 })).toBe(true);
    expect(t.pal(3).dataset.value).toBe('2');
    expect(t.root.querySelectorAll('[data-pp-pal]').length).toBe(3);
  });
});

describe('plus pals art', () => {
  it('draws at least 40 monsters that all differ, in every mood', () => {
    expect(MONSTER_COUNT).toBeGreaterThanOrEqual(40);
    const strip = (svg: string) => svg.replace(/ data-seed="\d+"/, '');
    for (const mood of ['hungry', 'happy', 'no', 'sleepy', 'cheer'] as const) {
      const all = new Set(Array.from({ length: MONSTER_COUNT }, (_, seed) => strip(monsterSvg(seed, mood, 5))));
      expect(all.size).toBe(MONSTER_COUNT);
    }
    expect(monsterSvg(7, 'hungry', 5)).toBe(monsterSvg(7, 'hungry', 5));
    const moods = new Set((['hungry', 'happy', 'no', 'sleepy', 'cheer'] as const).map(m => monsterSvg(3, m, 5)));
    expect(moods.size).toBe(5);
  });

  it('writes the wanted number on the sign, or a heart when fed', () => {
    const host = document.createElement('div');
    host.innerHTML = monsterSvg(4, 'hungry', 17);
    expect(host.querySelector('.pp-sign text')!.textContent).toBe('17');
    expect(host.querySelector('svg')!.getAttribute('data-mood')).toBe('hungry');
    host.innerHTML = monsterSvg(4, 'sleepy');
    expect(host.querySelector('.pp-sign text')).toBeNull();
    expect(host.querySelector('.pp-heart')).not.toBeNull();
  });

  it('gives each pal exactly as many dots as its value, in ten-frames', () => {
    const host = document.createElement('div');
    for (let v = 1; v <= 20; v += 1) {
      host.innerHTML = palSvg(v, { dots: true });
      expect(host.querySelectorAll('.pp-dot').length).toBe(v);
      expect(host.querySelector('.pp-num')!.textContent).toBe(String(v));
      expect(host.querySelectorAll('.pp-dot-ten').length).toBe(v < 10 ? 0 : v === 20 ? 20 : 10);
      const lay = dotLayout(v);
      expect(lay.length).toBe(v);
      expect(new Set(lay.map(d => `${d.x},${d.y}`)).size).toBe(v); // no two dots on one spot
      expect(new Set(lay.slice(0, Math.min(v, 10)).map(d => d.y)).size).toBe(v > 5 ? 2 : 1); // rows of five
    }
    host.innerHTML = palSvg(7);
    expect(host.querySelectorAll('.pp-dot').length).toBe(0);
  });

  it('keeps a value recognisable: same value same drawing, different values and moods differ, ten is gold', () => {
    expect(palSvg(3, { dots: true })).toBe(palSvg(3, { dots: true }));
    expect(new Set(Array.from({ length: 20 }, (_, i) => palSvg(i + 1, { dots: true }))).size).toBe(20);
    expect(new Set((['idle', 'held', 'sad'] as const).map(mood => palSvg(4, { mood }))).size).toBe(3);
    const fill = (v: number) => /<path d="M50 9[^"]+" fill="(#[0-9a-f]+)" transform/.exec(palSvg(v))![1];
    expect(fill(10)).toBe(fill(20));
    expect(new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(fill)).size).toBe(10);
    expect(fill(13)).toBe(fill(3));
  });
});

describe('plus pals audio', () => {
  /** The test seam of the recorded voice, and a speechSynthesis that must never be touched. */
  function voice() {
    const log: VoiceLog = { said: [], preloaded: [] };
    vi.stubGlobal('__ppVoice', log);
    const synth = { cancel: vi.fn(), speak: vi.fn(), getVoices: vi.fn(() => []) };
    vi.stubGlobal('speechSynthesis', synth);
    vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(public text: string) {} });
    return { log, synth, keys: () => log.said.map(l => `${l.lang}/${l.key}`) };
  }
  const robotSilent = (synth: { cancel: unknown; speak: unknown; getVoices: unknown }) => { for (const fn of [synth.speak, synth.cancel, synth.getVoices]) expect(fn).not.toHaveBeenCalled(); };

  it('says the recorded sentence in the language asked for, and never the browser voice', () => {
    const { synth, keys } = voice();
    const audio = createAudio(services());
    audio.sayMerge(3, 2, 'zh'); audio.sayMerge(3, 2, 'en'); audio.sayNumber(7, 'en');
    audio.say('5 分成 2 和 3', 'zh'); audio.say('5 is 2 and 3', 'en');
    audio.say('Push two pals together. Then feed the monster!', 'en'); audio.say('把两只团子推到一起，再喂给小怪兽！', 'zh');
    expect(keys()).toEqual(['zh/sum.3.2', 'en/sum.3.2', 'en/n.7', 'zh/split.5.2', 'en/split.5.2', 'en/teach.1-1', 'zh/teach.1-1']);
    audio.say('A line nobody recorded.', 'en'); audio.sayMerge(15, 9, 'en'); audio.stop();
    expect(keys().length).toBe(7);
    robotSilent(synth);
  });

  it('a reaction is one of its recordings, not the one heard last', () => {
    const { log } = voice();
    const audio = createAudio(services());
    for (let i = 0; i < 6; i += 1) audio.react('yum', 'en');
    const said = log.said.map(l => l.key);
    expect(said.every(key => /^yum\.[123]$/.test(key))).toBe(true);
    for (let i = 1; i < said.length; i += 1) expect(said[i]).not.toBe(said[i - 1]);
  });

  it('does not repeat a refusal within a few seconds, nor the stuck line within its own gap', () => {
    vi.useFakeTimers();
    const { log } = voice();
    const audio = createAudio(services());
    const kinds = () => log.said.map(l => l.key.replace(/\.\d$/, ''));
    audio.react('tooMany', 'en'); audio.react('tooMany', 'en'); audio.react('tooFew', 'en'); audio.react('tooMany', 'en');
    expect(kinds()).toEqual(['tooMany', 'tooFew']);
    vi.advanceTimersByTime(REFUSAL_GAP_MS);
    audio.react('tooMany', 'en');
    expect(kinds()).toEqual(['tooMany', 'tooFew', 'tooMany']);
    audio.react('stuck', 'en', true); audio.react('stuck', 'en', true);
    vi.advanceTimersByTime(STUCK_GAP_MS - 1); audio.react('stuck', 'en', true);
    expect(kinds().filter(k => k === 'stuck').length).toBe(1);
    vi.advanceTimersByTime(1); audio.react('stuck', 'en', true);
    expect(kinds().filter(k => k === 'stuck').length).toBe(2);
    // Lines that are earned are never held back.
    audio.react('yum', 'en'); audio.react('yum', 'en'); audio.react('point', 'en'); audio.react('point', 'en');
    expect(kinds().slice(-4)).toEqual(['yum', 'yum', 'point', 'point']);
  });

  it('is silent, and fetches nothing ahead, when the voice is off or the arcade is muted', () => {
    const { log, synth } = voice();
    const audio = createAudio(services());
    audio.setVoice(false);
    audio.say('Too many!', 'en'); audio.sayMerge(1, 1, 'en'); audio.sayNumber(3, 'en'); audio.react('yum', 'en'); audio.preload(['sum.1.1'], 'en');
    expect(log).toEqual({ said: [], preloaded: [] });
    audio.setVoice(true);
    audio.sayMerge(1, 1, 'en'); audio.preload(['sum.1.2'], 'zh');
    expect(log.said.map(l => l.key)).toEqual(['sum.1.1']);
    expect(log.preloaded).toEqual(['zh/sum.1.2']);
    const sound = { muted: true, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() };
    const muted = createAudio(services({ sound }));
    muted.sayMerge(1, 1, 'en'); muted.say('Too many!', 'en'); muted.sayNumber(3, 'en'); muted.react('wellDone', 'en', true); muted.preload(['sum.1.1'], 'en');
    expect(log.said.length).toBe(1);
    expect(log.preloaded.length).toBe(1);
    sound.muted = false; // the mute is asked every time
    muted.sayMerge(2, 2, 'en');
    expect(log.said.map(l => l.key)).toEqual(['sum.1.1', 'sum.2.2']);
    robotSilent(synth);
    vi.unstubAllGlobals();
    expect(() => { audio.say('hello', 'en'); audio.sayMerge(1, 2, 'zh'); audio.react('yum', 'zh'); audio.preload(['n.1'], 'zh'); audio.stop(); }).not.toThrow();
  });

  it('falls back to the arcade cues without WebAudio, and plays nothing when muted', () => {
    const svc = services();
    const audio = createAudio(svc);
    for (const cue of ['tap', 'pick', 'merge', 'gold', 'refuse', 'munch', 'cut', 'undo', 'win', 'star', 'sticker', 'point', 'countdown', 'go'] as const) expect(() => audio.cue(cue)).not.toThrow();
    expect(svc.sound.play).toHaveBeenCalledWith('merge');
    expect(svc.sound.play).toHaveBeenCalledWith('success');
    const quiet = services({ sound: { muted: true, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() } });
    createAudio(quiet).cue('win');
    expect(quiet.sound.play).not.toHaveBeenCalled();
  });

  it('pitches bigger numbers higher', () => {
    for (let n = 1; n < 20; n += 1) expect(noteOf(n + 1)).toBeGreaterThan(noteOf(n));
  });
});
