import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameServices, GameStorage } from '../src/core/game-types';
import { createAudio, type VoiceLog } from '../src/games/plus-pals/audio';
import { createI18n } from '../src/games/plus-pals/i18n';
import { applyMove, initialState, isWon, legalMoves } from '../src/games/plus-pals/rules';
import { distance, isStuck, par } from '../src/games/plus-pals/solver';
import type { Move, Puzzle, State } from '../src/games/plus-pals/types';
import { createClock } from '../src/games/plus-pals/versus-clock';
import {
  AVATARS, EASE_GAP, MIN_PAL, SETUP_KEY, defaultSetup, demoMove, easePuzzle, easedSides, fits, newMatch, palPx, parseSetup, racePuzzles, reduce, robotPlan, robotRoundTime,
  seeded, turnEvent, turnsPuzzle, type Match, type MatchEvent, type Setup, type Side
} from '../src/games/plus-pals/versus-match';
import { openVersus, type VersusDebug } from '../src/games/plus-pals/versus-screen';

const setupOf = (patch: Partial<Setup> = {}): Setup => ({ ...defaultSetup('sprout'), ...patch });
const run = (m: Match, ...events: MatchEvent[]) => events.reduce(reduce, m);
const playing = (patch: Partial<Setup> = {}, seed = 1) => run(newMatch(setupOf(patch), seed), { t: 'round' }, { t: 'go' });
const TIERS = ['sprout', 'sapling', 'tree'] as const;

describe('plus pals versus: the saved setup', () => {
  it('falls back field by field on anything odd', () => {
    expect(parseSetup(null, 'sapling')).toEqual(defaultSetup('sapling'));
    expect(parseSetup('nope')).toEqual(defaultSetup());
    const s = parseSetup({ mode: 'turns', target: 9, players: [{ avatar: -3, tier: 'tree' }, 'x'], robot: 'hard', facing: 'side' });
    expect(s).toMatchObject({ mode: 'turns', target: 5, robot: 'hard', facing: 'side' });
    expect(s.players[0]).toEqual({ avatar: AVATARS[0], tier: 'tree' });
    expect(s.players[1]).toEqual(defaultSetup().players[1]);
  });
  it('never gives both players the same monster, and survives a round trip', () => {
    const s = parseSetup({ players: [{ avatar: AVATARS[3], tier: 'sprout' }, { avatar: AVATARS[3], tier: 'tree' }] });
    expect(s.players[0].avatar).not.toBe(s.players[1].avatar);
    const full = setupOf({ mode: 'robot', target: 7, robot: 'normal', facing: 'facing' });
    expect(parseSetup(JSON.parse(JSON.stringify(full)))).toEqual(full);
  });
});

describe('plus pals versus: a race', () => {
  it('starts with a countdown and only counts a finish while the round is live', () => {
    let m = run(newMatch(setupOf(), 1), { t: 'round' });
    expect(m).toMatchObject({ round: 1, phase: 'countdown' });
    expect(reduce(m, { t: 'finish', side: 0 })).toBe(m); // boards are locked: nothing counts yet
    m = reduce(m, { t: 'go' });
    expect(m.phase).toBe('play');
  });
  it('gives the round to the first finisher and scores once, even when both finish in the same tick', () => {
    const m = run(playing(), { t: 'finish', side: 1 }, { t: 'finish', side: 0 }, { t: 'finish', side: 1 });
    expect(m.score).toEqual([0, 1]);
    expect(m).toMatchObject({ scorer: 1, phase: 'between', ended: 'fed', winner: null });
  });
  it('ends the match at the target, and a rematch starts from zero with the loser moving first', () => {
    for (const target of [3, 5, 7]) {
      let m = newMatch(setupOf({ target }), 9);
      for (let i = 0; i < target; i += 1) {
        expect(m.phase).not.toBe('over');
        m = run(m, { t: 'round' }, { t: 'go' }, { t: 'finish', side: 0 });
      }
      expect(m).toMatchObject({ phase: 'over', winner: 0, score: [target, 0], round: target });
      expect(reduce(m, { t: 'round' })).toBe(m); // nothing more is dealt
      const again = reduce(m, { t: 'rematch', seed: 77 });
      expect(again).toMatchObject({ phase: 'between', score: [0, 0], round: 0, winner: null, seed: 77, turn: 1 });
    }
  });
  it('deals the same monster number to both sides, each in its own tier, the same way every time', () => {
    for (let seed = 0; seed < 60; seed += 1) {
      const m = { ...newMatch(setupOf({ players: [{ avatar: 2, tier: 'sprout' }, { avatar: 5, tier: 'tree' }] }), seed), round: 1 + (seed % 5) };
      const { puzzles } = racePuzzles(m);
      expect(puzzles[0].monsters).toEqual(puzzles[1].monsters);
      expect(puzzles[0].monsters).toHaveLength(1);
      expect(puzzles[0].cap).toBe(5); expect(puzzles[1].cap).toBe(20);
      expect(par(puzzles[0])).toBe(par(puzzles[1]));
      expect(racePuzzles(m).puzzles).toEqual(puzzles);
    }
  });
});

describe('plus pals versus: quiet help for whoever is far behind', () => {
  it('eases a side that trails by three or more, and only that side', () => {
    expect(EASE_GAP).toBe(3);
    expect(easedSides([0, 0])).toEqual([false, false]);
    expect(easedSides([2, 0])).toEqual([false, false]);
    expect(easedSides([3, 0])).toEqual([false, true]);
    expect(easedSides([1, 4])).toEqual([true, false]);
    expect(easedSides([1, 6])).toEqual([true, false]);
  });
  it('makes the eased puzzle a step easier without changing the monster', () => {
    let easier = 0, total = 0;
    for (const tier of TIERS) for (let seed = 0; seed < 80; seed += 1) {
      const base = { ...newMatch(setupOf({ players: [{ avatar: 2, tier }, { avatar: 5, tier }] }), seed), round: 2 };
      const plain = racePuzzles(base), behind = racePuzzles({ ...base, score: [0, 3] });
      expect(plain.eased).toEqual([false, false]);
      expect(behind.eased).toEqual([true, false]);
      expect(behind.puzzles[1]).toEqual(plain.puzzles[1]); // the leader's puzzle is untouched
      const a = plain.puzzles[0], b = behind.puzzles[0];
      expect(b.monsters).toEqual(a.monsters);
      expect(par(b)).toBeGreaterThan(0);
      expect(par(b)).toBeLessThanOrEqual(par(a));
      expect(b.pieces.length).toBeLessThanOrEqual(a.pieces.length);
      total += 1;
      if (b.pieces.length < a.pieces.length || par(b) < par(a)) easier += 1;
    }
    expect(easier / total).toBeGreaterThan(0.6);
  });
  it('drops the pals nobody needs first, then shortens the chain', () => {
    const spare: Puzzle = { cols: 3, rows: 2, cap: 10, adjacency: false, scissors: 0, monsters: [7], pieces: [{ value: 3, cell: 0 }, { value: 4, cell: 1 }, { value: 5, cell: 2 }, { value: 8, cell: 4 }] };
    expect(easePuzzle(spare).pieces.map(p => p.value).sort()).toEqual([3, 4]);
    const chain: Puzzle = { cols: 3, rows: 2, cap: 10, adjacency: false, scissors: 0, monsters: [9], pieces: [{ value: 2, cell: 0 }, { value: 3, cell: 1 }, { value: 4, cell: 2 }] };
    const eased = easePuzzle(chain);
    expect(eased.pieces).toHaveLength(2);
    expect(eased.pieces.reduce((n, p) => n + p.value, 0)).toBe(9);
    const least: Puzzle = { ...chain, monsters: [5], pieces: [{ value: 2, cell: 0 }, { value: 3, cell: 1 }] };
    expect(easePuzzle(least)).toBe(least);
  });
});

describe('plus pals versus: what fits on a small board', () => {
  it('keeps pals draggable and at most four on a phone-sized half', () => {
    const box = { w: 344, h: 250 };
    for (let seed = 0; seed < 120; seed += 1) {
      const m = { ...newMatch(setupOf({ players: [{ avatar: 2, tier: 'tree' }, { avatar: 5, tier: 'tree' }] }), seed), round: 1 };
      for (const p of racePuzzles(m, [box, box]).puzzles) {
        expect(p.pieces.length).toBeLessThanOrEqual(4);
        expect(palPx(box, p)).toBeGreaterThanOrEqual(MIN_PAL);
        expect(fits(p, box)).toBe(true);
      }
    }
    const big: Puzzle = { cols: 4, rows: 2, cap: 20, adjacency: false, scissors: 0, monsters: [9], pieces: [1, 2, 3, 4, 5, 6].map((value, cell) => ({ value, cell })) };
    expect(fits(big, box)).toBe(false);
    expect(fits(big, { w: 1000, h: 340 })).toBe(true);
    expect(fits(big, undefined)).toBe(true);
  });
});

describe('plus pals versus: taking turns', () => {
  const shared: Puzzle = { cols: 3, rows: 2, cap: 10, adjacency: false, scissors: 0, monsters: [5, 7], pieces: [{ value: 2, cell: 0 }, { value: 3, cell: 1 }, { value: 3, cell: 3 }, { value: 4, cell: 4 }] };
  const turns = (target = 5) => run(newMatch(setupOf({ mode: 'turns', target }), 3), { t: 'round' });
  const move = (m: Match, s: State, mv: Move): { m: Match; s: State } => { const r = turnEvent(m.turn, s, mv)!; return { m: reduce(m, r.event), s: r.state }; };

  it('is playable at once, one move each, and whoever feeds a monster takes the point', () => {
    let m = turns(), s = initialState(shared);
    expect(m).toMatchObject({ phase: 'play', turn: 0 });
    ({ m, s } = move(m, s, { t: 'merge', a: 1, b: 2 })); // player 1 makes the 5 …
    expect(m).toMatchObject({ turn: 1, score: [0, 0] });
    ({ m, s } = move(m, s, { t: 'feed', piece: 2, monster: 1 })); // … and player 2 feeds it
    expect(m).toMatchObject({ turn: 0, score: [0, 1], scorer: 1, phase: 'play' });
    ({ m, s } = move(m, s, { t: 'merge', a: 3, b: 4 }));
    ({ m, s } = move(m, s, { t: 'feed', piece: 4, monster: 2 }));
    expect(m).toMatchObject({ score: [0, 2], phase: 'between', ended: 'cleared', turn: 0 });
    m = reduce(m, { t: 'round' });
    expect(m).toMatchObject({ round: 2, phase: 'play', turn: 0 }); // the turn order runs on across boards
  });
  it('ignores a move out of turn and a refused move', () => {
    const m = turns(), s = initialState(shared);
    expect(reduce(m, { t: 'turn', side: 1, fed: true, cleared: false, stuck: false })).toBe(m);
    expect(turnEvent(0, s, { t: 'feed', piece: 1, monster: 1 })).toBeNull(); // 2 is too few for 5
    expect(reduce(m, { t: 'finish', side: 0 })).toBe(m); // race events mean nothing here
  });
  it('replaces a board that cannot be won any more, with no point for anyone', () => {
    let m = turns(), s = initialState(shared);
    ({ m, s } = move(m, s, { t: 'merge', a: 1, b: 3 })); // 2 + 3 with the wrong 3 is still fine …
    expect(m.phase).toBe('play');
    ({ m, s } = move(m, s, { t: 'merge', a: 2, b: 4 })); // … 3 + 4 = 7 leaves 5 and 7: still fine
    expect(isStuck(s)).toBe(false);
    const dead = turnEvent(m.turn, s, { t: 'merge', a: 3, b: 4 })!; // 5 + 7 = 12: nobody can be fed
    expect(dead).toBeNull(); // over the cap of 10: refused, so try a real dead end
    const s2 = initialState(shared);
    let m2 = turns();
    const r = turnEvent(0, s2, { t: 'merge', a: 2, b: 3 })!; // 3 + 3 = 6: now 2, 6, 4 cannot make 5 and 7
    expect(isStuck(r.state)).toBe(true);
    m2 = reduce(m2, r.event);
    expect(m2).toMatchObject({ phase: 'between', ended: 'stuck', score: [0, 0], turn: 1 });
    expect(reduce(m2, { t: 'round' })).toMatchObject({ phase: 'play', round: 2, turn: 1 });
  });
  it('ends the match on the feed that reaches the target', () => {
    let m = turns(3);
    m = { ...m, score: [2, 2] };
    m = reduce(m, { t: 'turn', side: 0, fed: true, cleared: true, stuck: false });
    expect(m).toMatchObject({ phase: 'over', winner: 0, score: [3, 2] });
  });
  it('deals shared boards with two or three monsters that can be cleared, in the gentler tier', () => {
    for (const tier of TIERS) for (let seed = 0; seed < 50; seed += 1) {
      const m = { ...newMatch(setupOf({ mode: 'turns', players: [{ avatar: 2, tier }, { avatar: 5, tier: 'tree' }] }), seed), round: 1 + (seed % 4) };
      const p = turnsPuzzle(m);
      expect(p.monsters.length).toBeGreaterThanOrEqual(2);
      expect(p.monsters.length).toBeLessThanOrEqual(3);
      expect(p.pieces.length).toBeGreaterThanOrEqual(4);
      expect(p.cap).toBe({ sprout: 5, sapling: 10, tree: 20 }[tier]);
      expect(par(p)).toBeGreaterThan(0);
      expect(turnsPuzzle(m)).toEqual(p);
    }
  });
});

describe('plus pals versus: the robots', () => {
  const puzzlesFor = (tier: 'sprout' | 'sapling' | 'tree', n: number) => Array.from({ length: n }, (_, seed) => racePuzzles({ ...newMatch(setupOf({ mode: 'robot', players: [{ avatar: 2, tier }, { avatar: 5, tier }] }), seed), round: 1 + (seed % 6) }).puzzles);
  /** A child who takes their time: 4–9 s to find and make each move, and one move in four goes wrong first (3–6 s more). */
  const slowChild = (rng: () => number, moves: number) => { let ms = 1000; for (let i = 0; i < moves; i += 1) { ms += (4 + rng() * 5) * 1000; if (rng() < 0.25) ms += (3 + rng() * 3) * 1000; } return ms; };

  it('every robot finishes its puzzle, the sleepy one slowest', () => {
    const rng = seeded(11), median = (xs: number[]) => xs.sort((a, b) => a - b)[xs.length >> 1];
    const times = { easy: [] as number[], normal: [] as number[], hard: [] as number[] };
    for (const tier of TIERS) for (const [, bot] of puzzlesFor(tier, 60)) for (const level of ['easy', 'normal', 'hard'] as const) {
      const ms = robotRoundTime(bot, level, rng);
      expect(Number.isFinite(ms)).toBe(true);
      times[level].push(ms);
    }
    expect(median(times.easy)).toBeGreaterThan(median(times.normal) * 2);
    expect(median(times.normal)).toBeGreaterThan(median(times.hard) * 2);
  });
  it('the sleepy robot loses to a slow five-year-old on Sprout nearly every time', () => {
    const rng = seeded(5);
    let wins = 0, n = 0, quickest = Infinity;
    for (const [mine, bot] of puzzlesFor('sprout', 1500)) {
      const robot = robotRoundTime(bot, 'easy', rng);
      quickest = Math.min(quickest, robot);
      if (slowChild(rng, par(mine)) < robot) wins += 1;
      n += 1;
    }
    expect(wins / n).toBeGreaterThan(0.97);
    expect(quickest).toBeGreaterThan(15000); // never a round a child had no chance to finish
  });
  it('slows down when it is ahead and naps before feeding', () => {
    const [, bot] = puzzlesFor('sprout', 1)[0];
    const total = (lead: number) => { const rng = seeded(3); let sum = 0; for (let i = 0; i < 200; i += 1) sum += robotRoundTime(bot, 'easy', rng, lead); return sum; };
    expect(total(2)).toBeGreaterThan(total(0) * 1.5);
    const ready: State = { ...initialState({ ...bot, pieces: [{ value: bot.monsters[0], cell: 0 }] }) };
    const feed = robotPlan(ready, 'easy', () => 0, 0)[0];
    expect(feed).toMatchObject({ t: 'move', move: { t: 'feed' } });
    expect(feed.delay).toBeGreaterThanOrEqual(6000);
  });
});

describe('plus pals versus: the pausable clock', () => {
  afterEach(() => vi.useRealTimers());
  it('stops where it is and carries on with what was left', () => {
    vi.useFakeTimers();
    const clock = createClock(), seen: string[] = [];
    clock.after(1000, () => seen.push('a'));
    const b = clock.after(1500, () => seen.push('b'));
    vi.advanceTimersByTime(600);
    clock.pause();
    vi.advanceTimersByTime(60000);
    expect(seen).toEqual([]);
    clock.after(100, () => seen.push('c')); // asked for while paused: waits too
    clock.resume();
    vi.advanceTimersByTime(399);
    expect(seen).toEqual(['c']);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual(['c', 'a']);
    clock.cancel(b);
    vi.advanceTimersByTime(5000);
    expect(seen).toEqual(['c', 'a']);
    clock.after(50, () => seen.push('d'));
    clock.clear();
    expect(clock.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

/* ───────────────────────────── the screen (jsdom) ───────────────────────────── */

function storage(): GameStorage & { values: Map<string, unknown> } {
  const values = new Map<string, unknown>();
  return { values, get: <T>(k: string, f: T) => (values.has(k) ? (values.get(k) as T) : f), set: (k, v) => void values.set(k, structuredClone(v)), remove: (k) => void values.delete(k) };
}
function services(store = storage(), muted = true): GameServices {
  let seed = 4242;
  return {
    storage: store, sound: { muted, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() },
    random: () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 2 ** 32; },
    reportScore: vi.fn(), reportComplete: vi.fn(), reportEnd: vi.fn(), track: vi.fn(), isReducedMotion: true
  };
}
/** `loud`: the voice is on and the arcade is not muted, as for a family that plays with sound. */
function open(store = storage(), saved?: Partial<Setup>, loud = false) {
  if (saved) store.set(SETUP_KEY, setupOf(saved));
  const host = document.createElement('div'); document.body.append(host);
  const svc = services(store, !loud), exit = vi.fn();
  const close = openVersus(host, { services: svc, audio: createAudio(svc), i18n: createI18n('en'), tier: 'sprout', dots: true, voice: loud, exit });
  const root = host.querySelector<HTMLElement>('[data-ppv]')!;
  const v = (root as unknown as { __ppv: VersusDebug }).__ppv;
  const click = (selector: string) => { const el = root.querySelector<HTMLElement>(selector); if (!el) throw new Error(`no ${selector}`); el.click(); };
  return { host, root, v, click, close, store, svc, exit };
}
/** Play a side's board up to, but not including, the feed that wins it. Returns that last move. */
function upToLastMove(v: VersusDebug, side: Side): Move {
  const board = v.boards[side]!;
  for (let i = 0; i < 20; i += 1) {
    const move = demoMove(board.getState())!;
    const r = applyMove(board.getState(), move);
    if (r.ok && isWon(r.state)) return move;
    expect(board.applyMove(move)).toBe(true);
  }
  throw new Error('no last move');
}
const COUNTDOWN = 4000;
/** Run the clock until the round on screen can be played (through the gap after a round and the countdown). */
function untilPlay(v: VersusDebug, round: number) {
  for (let i = 0; i < 400 && !(v.match!.phase === 'play' && v.match!.round === round) && v.match!.phase !== 'over'; i += 1) vi.advanceTimersByTime(50);
  expect(v.match).toMatchObject({ phase: 'play', round });
}

describe('plus pals versus: the screen', () => {
  afterEach(() => { document.body.replaceChildren(); vi.useRealTimers(); vi.restoreAllMocks(); });

  it('remembers the setup choices', () => {
    const first = open();
    expect(first.v.setup).toEqual(defaultSetup('sprout'));
    for (const mode of ['race', 'turns', 'robot']) expect(first.root.querySelector(`[data-v=mode][data-value=${mode}]`), mode).not.toBeNull();
    first.click('[data-v=mode][data-value=turns]');
    first.click('[data-v=tier][data-side="0"][data-value=sapling]');
    first.click('[data-v=tier][data-side="1"][data-value=sprout]');
    first.click('[data-v=target][data-value="7"]');
    first.click('[data-v=seat][data-value=side]');
    first.click('.ppv-arrow[data-side="1"][data-d="-1"]');
    first.click('[data-v=mode][data-value=robot]');
    first.click('[data-v=robot][data-value=hard]');
    const chosen = first.v.setup;
    expect(chosen).toMatchObject({ mode: 'robot', target: 7, robot: 'hard', facing: 'side', players: [{ tier: 'sapling' }, { tier: 'sprout' }] });
    expect(chosen.players[1].avatar).not.toBe(defaultSetup().players[1].avatar);
    expect(chosen.players[1].avatar).not.toBe(chosen.players[0].avatar);
    first.close();
    const second = open(first.store);
    expect(second.v.setup).toEqual(chosen);
    expect(second.root.querySelector('[data-v=mode][data-value=robot]')!.getAttribute('aria-pressed')).toBe('true');
    expect(second.root.querySelector('[data-v=target][data-value="7"]')!.classList.contains('on')).toBe(true);
    second.click('[data-v=exit]');
    expect(second.exit).toHaveBeenCalledTimes(1);
  });

  it('skips the other player\'s monster when picking an avatar', () => {
    const { v, click } = open(undefined, { players: [{ avatar: AVATARS[0], tier: 'sprout' }, { avatar: AVATARS[1], tier: 'tree' }] });
    click('.ppv-arrow[data-side="0"][data-d="1"]');
    expect(v.setup.players[0].avatar).toBe(AVATARS[2]);
  });

  it('race: boards are locked through 3-2-1, the far one is flipped, and the first to feed takes the round once', () => {
    vi.useFakeTimers();
    const { v, click, root } = open(undefined, { mode: 'race', target: 3, facing: 'facing' });
    click('[data-v=start]');
    expect(v.match).toMatchObject({ phase: 'countdown', round: 1 });
    expect(v.boards).toHaveLength(2);
    expect(root.querySelector('[data-bhost="1"] .ppb')!.classList.contains('is-flipped')).toBe(true);
    expect(root.querySelector('[data-bhost="0"] .ppb')!.classList.contains('is-flipped')).toBe(false);
    expect(v.boards[0]!.getState().monsters.map(m => m.want)).toEqual(v.boards[1]!.getState().monsters.map(m => m.want));
    // A tap during the countdown does nothing: the board is locked.
    root.querySelector<HTMLElement>('[data-bhost="0"] [data-pp-pal]')!.click();
    expect(root.querySelector('[data-bhost="0"] .is-picked')).toBeNull();
    vi.advanceTimersByTime(1500);
    expect(root.querySelector('.ppv-count')).not.toBeNull();
    expect(v.match!.phase).toBe('countdown');
    vi.advanceTimersByTime(COUNTDOWN);
    expect(v.match!.phase).toBe('play');
    // Both players reach their last move, then feed in the same tick: one point, to the first.
    const last = [upToLastMove(v, 0), upToLastMove(v, 1)];
    expect(v.match!.score).toEqual([0, 0]);
    expect(v.boards[1]!.applyMove(last[1])).toBe(true);
    expect(v.boards[0]!.applyMove(last[0])).toBe(true);
    expect(v.match).toMatchObject({ score: [0, 1], scorer: 1, phase: 'between' });
    vi.advanceTimersByTime(700);
    expect(root.querySelector('[data-n="1"]')!.textContent).toBe('1');
    expect(root.querySelector('[data-n="0"]')!.textContent).toBe('0');
    expect(root.querySelectorAll('[data-pips="1"] i.on')).toHaveLength(1);
    // After a pause the next round is dealt, with a fresh countdown.
    vi.advanceTimersByTime(6000);
    expect(v.match).toMatchObject({ round: 2, score: [0, 1] });
  });

  it('race: the loser\'s board is shown the rest of its answer, and undo works per board', () => {
    vi.useFakeTimers();
    const { v, click, root } = open(undefined, { mode: 'race', target: 3 });
    click('[data-v=start]');
    vi.advanceTimersByTime(COUNTDOWN);
    const undo1 = root.querySelector<HTMLButtonElement>('.ppv-undo[data-side="1"]')!, undo0 = root.querySelector<HTMLButtonElement>('.ppv-undo[data-side="0"]')!;
    expect(undo1.disabled).toBe(true);
    const lastFar = upToLastMove(v, 1);
    expect(undo1.disabled).toBe(false);
    expect(undo0.disabled).toBe(true); // the other board is not touched by it
    const moves = v.boards[1]!.getState().moves;
    undo1.click();
    expect(v.boards[1]!.getState().moves).toBe(moves - 1);
    upToLastMove(v, 1);
    expect(lastFar.t).toBe('feed');
    v.boards[0]!.applyMove(upToLastMove(v, 0));
    expect(v.match!.score).toEqual([1, 0]);
    expect(isWon(v.boards[1]!.getState())).toBe(false);
    vi.advanceTimersByTime(2400);
    expect(root.querySelector('[data-hud="1"] [data-watch]')).not.toBeNull();
    expect(isWon(v.boards[1]!.getState())).toBe(true); // the answer was played out for them
    expect(v.match!.score).toEqual([1, 0]); // and it scored nothing
  });

  it('plays a whole match to the target, shows both players a card, and a rematch resets', () => {
    vi.useFakeTimers();
    const { v, click, root, svc } = open(undefined, { mode: 'race', target: 3 });
    click('[data-v=start]');
    for (let round = 1; round <= 3; round += 1) {
      untilPlay(v, round);
      v.boards[0]!.applyMove(upToLastMove(v, 0));
    }
    expect(v.match).toMatchObject({ phase: 'over', winner: 0, score: [3, 0] });
    vi.advanceTimersByTime(3000);
    const cards = [...root.querySelectorAll<HTMLElement>('.ppv-result')];
    expect(cards).toHaveLength(2);
    const won = root.querySelector('.ppv-result[data-result="0"]')!, lost = root.querySelector('.ppv-result[data-result="1"]')!;
    expect(won.getAttribute('data-won')).toBe('true');
    expect(won.querySelector('.ppv-crown')).not.toBeNull();
    expect(won.querySelector('h2')!.textContent).toBe('You win!');
    expect(lost.querySelector('.ppv-crown')).toBeNull();
    expect(lost.querySelector('h2')!.textContent).toBe('So close!');
    expect(lost.querySelector('.ppv-bubble')!.textContent!.length).toBeGreaterThan(5);
    expect(svc.reportEnd).toHaveBeenCalledTimes(1);
    click('.ppv-result[data-result="1"] [data-v=rematch]');
    expect(root.querySelector('.ppv-end')).toBeNull();
    expect(v.match).toMatchObject({ phase: 'countdown', round: 1, score: [0, 0], winner: null });
    expect(root.querySelector('[data-n="0"]')!.textContent).toBe('0');
    expect(root.querySelectorAll('.ppv-pips i.on')).toHaveLength(0);
  });

  it('take turns: one shared board, the turn passes after every move, feeding scores for the mover', () => {
    vi.useFakeTimers();
    const { v, click, root } = open(undefined, { mode: 'turns', target: 3, players: [{ avatar: 2, tier: 'sapling' }, { avatar: 5, tier: 'tree' }] });
    click('[data-v=start]');
    expect(v.match).toMatchObject({ phase: 'play', round: 1, turn: 0 });
    expect(v.boards.filter(Boolean)).toHaveLength(1);
    expect(root.querySelector('[data-bar="0"]')!.classList.contains('is-turn')).toBe(true);
    expect(root.querySelector('[data-shared]')!.getAttribute('data-turn')).toBe('0');
    let feeds = 0;
    for (let guard = 0; guard < 80 && v.match!.phase !== 'over'; guard += 1) {
      if (v.match!.phase !== 'play') { vi.advanceTimersByTime(3000); continue; }
      const before = v.match!, board = v.boards[0]!, move = demoMove(board.getState())!;
      expect(board.applyMove(move)).toBe(true);
      const after = v.match!;
      if (move.t === 'feed') { feeds += 1; expect(after.score[before.turn]).toBe(before.score[before.turn] + 1); } else expect(after.score).toEqual(before.score);
      expect(after.turn).toBe(before.turn === 0 ? 1 : 0);
      if (after.phase === 'play') expect(root.querySelector(`[data-bar="${after.turn}"]`)!.classList.contains('is-turn')).toBe(true);
    }
    expect(v.match!.phase).toBe('over');
    expect(feeds).toBe(v.match!.score[0] + v.match!.score[1]);
    expect(Math.max(...v.match!.score)).toBe(3);
    expect(v.match!.round).toBeGreaterThan(1); // more than one board was needed
    vi.advanceTimersByTime(3000);
    expect(root.querySelectorAll('.ppv-result')).toHaveLength(2);
  });

  it('take turns: a board nobody can finish is replaced and nobody scores', () => {
    vi.useFakeTimers();
    const { v, click, root } = open(undefined, { mode: 'turns', target: 3, players: [{ avatar: 2, tier: 'sapling' }, { avatar: 5, tier: 'sapling' }] });
    click('[data-v=start]');
    const board = v.boards[0]!, state = board.getState();
    const dead = legalMoves(state).find(m => { if (m.t !== 'merge') return false; const r = applyMove(state, m); return r.ok && isStuck(r.state); })!;
    expect(dead).toBeDefined();
    expect(board.applyMove(dead)).toBe(true);
    expect(v.match).toMatchObject({ phase: 'between', ended: 'stuck', score: [0, 0], turn: 1 });
    expect(root.querySelector('[data-fresh]')).not.toBeNull();
    vi.advanceTimersByTime(2500);
    expect(v.match).toMatchObject({ phase: 'play', round: 2, turn: 1 });
    expect(v.boards[0]).not.toBe(board);
    expect(isStuck(v.boards[0]!.getState())).toBe(false);
    expect(root.querySelectorAll('[data-pp-board]')).toHaveLength(1);
  });

  it('robot: it plays its own board to the end through the plan\'s delays, and takes the round if nobody else does', () => {
    vi.useFakeTimers();
    const { v, click, root } = open(undefined, { mode: 'robot', robot: 'easy', target: 3 });
    click('[data-v=start]');
    expect(root.querySelector('[data-robot]')).not.toBeNull();
    expect(root.querySelector('.ppv-undo[data-side="1"]')).toBeNull(); // the robot has no buttons
    vi.advanceTimersByTime(COUNTDOWN);
    expect(v.match!.phase).toBe('play');
    const bot = v.boards[1]!;
    vi.advanceTimersByTime(10000);
    expect(isWon(bot.getState())).toBe(false); // the sleepy one is nowhere near done after ten seconds
    for (let i = 0; i < 200 && v.match!.round === 1 && v.match!.phase === 'play'; i += 1) vi.advanceTimersByTime(1000);
    expect(isWon(bot.getState())).toBe(true);
    expect(v.match).toMatchObject({ score: [0, 1], scorer: 1 });
  });

  it('robot: can be beaten, and stops moving once the round is lost', () => {
    vi.useFakeTimers();
    for (const robot of ['easy', 'normal', 'hard'] as const) {
      const { v, click, close } = open(undefined, { mode: 'robot', robot, target: 3 });
      click('[data-v=start]');
      for (let round = 1; round <= 3; round += 1) {
        untilPlay(v, round);
        v.boards[0]!.applyMove(upToLastMove(v, 0)); // a player who is ready the moment the board unlocks
        expect(v.match!.score).toEqual([round, 0]);
        // The robot's own moves stop there: from now on its board only gets the answer shown.
        const bot = v.boards[1]!, moves = bot.getState().moves;
        vi.advanceTimersByTime(700);
        expect(bot.getState().moves).toBe(moves);
      }
      expect(v.match).toMatchObject({ phase: 'over', winner: 0, score: [3, 0] });
      close();
    }
  });

  it('pause freezes the countdown and the robot; resume carries on', () => {
    vi.useFakeTimers();
    const { v, click, close, root } = open(undefined, { mode: 'robot', robot: 'hard', target: 3 });
    click('[data-v=start]');
    vi.advanceTimersByTime(1000);
    close.pause();
    expect(v.paused).toBe(true);
    vi.advanceTimersByTime(60000);
    expect(v.match!.phase).toBe('countdown');
    close.resume();
    vi.advanceTimersByTime(COUNTDOWN);
    expect(v.match!.phase).toBe('play');
    vi.advanceTimersByTime(300);
    close.pause();
    const moves = v.boards[1]!.getState().moves;
    vi.advanceTimersByTime(120000);
    expect(v.boards[1]!.getState().moves).toBe(moves);
    expect(v.match).toMatchObject({ phase: 'play', score: [0, 0] });
    // The player's board is locked while paused: a tap picks nothing up.
    root.querySelector<HTMLElement>('[data-bhost="0"] [data-pp-pal]')!.click();
    expect(root.querySelector('[data-bhost="0"] .is-picked')).toBeNull();
    close.resume();
    vi.advanceTimersByTime(30000);
    expect(v.match!.score[1]).toBeGreaterThan(0);
    // The pause button does the same from inside, with a card to come back from.
    const again = open(undefined, { mode: 'race', target: 3 });
    again.click('[data-v=start]');
    vi.advanceTimersByTime(1000);
    again.click('[data-v=pause]');
    expect(again.root.querySelector('.ppv-pause')).not.toBeNull();
    vi.advanceTimersByTime(60000);
    expect(again.v.match!.phase).toBe('countdown');
    again.click('[data-v=resume]');
    vi.advanceTimersByTime(COUNTDOWN);
    expect(again.v.match!.phase).toBe('play');
  });

  /** The recorded voice's test seam, and a speechSynthesis nobody may touch. */
  function voice() {
    const log: VoiceLog = { said: [], preloaded: [] };
    vi.stubGlobal('__ppVoice', log);
    const synth = { speak: vi.fn(), cancel: vi.fn(), getVoices: vi.fn(() => []) };
    vi.stubGlobal('speechSynthesis', synth);
    return { log, synth, said: () => log.said.map(l => l.key.replace(/^(?!n\.)([a-zA-Z]+)\.\d$/, '$1')) };
  }

  it('voice, two-player race: only the lines of the match are spoken, and neither board says a word', () => {
    vi.useFakeTimers();
    const { log, synth, said } = voice();
    const { v, click } = open(undefined, { mode: 'race', target: 3 }, true);
    expect(log.preloaded.map(k => k.replace(/^en\/|\.\d$/g, ''))).toEqual(['ready', 'ready', 'go', 'go', 'point', 'point', 'point', 'soClose', 'soClose', 'youWin', 'youWin']);
    click('[data-v=start]');
    for (let round = 1; round <= 3; round += 1) {
      untilPlay(v, round);
      for (const side of [0, 1] as const) upToLastMove(v, side); // both boards merge away: silently
      v.boards[0]!.applyMove(upToLastMove(v, 0));
    }
    vi.advanceTimersByTime(3000);
    // "Ready?" once a match, "go" every round, a point for each round but the last, which is the win.
    expect(said()).toEqual(['ready', 'go', 'point', 'go', 'point', 'go', 'youWin']);
    expect(log.preloaded.some(k => /\/(sum|split|n)\./.test(k))).toBe(false); // silent boards fetch no sentences
    expect(synth.speak).not.toHaveBeenCalled();
  });

  it('voice, take turns: the shared board says its sums, a fed monster is a point (not a yum), the last one is the win', () => {
    vi.useFakeTimers();
    const { log, said } = voice();
    const { v, click } = open(undefined, { mode: 'turns', target: 3 }, true);
    click('[data-v=start]');
    expect(log.preloaded.some(k => /^en\/sum\./.test(k))).toBe(true);
    let feeds = 0, merges = 0;
    for (let guard = 0; guard < 80 && v.match!.phase !== 'over'; guard += 1) {
      if (v.match!.phase !== 'play') { vi.advanceTimersByTime(3000); continue; }
      const move = demoMove(v.boards[0]!.getState())!;
      expect(v.boards[0]!.applyMove(move)).toBe(true);
      if (move.t === 'feed') feeds += 1; else if (move.t === 'merge') merges += 1;
      vi.advanceTimersByTime(1200);
    }
    vi.advanceTimersByTime(3000);
    const lines = said();
    expect(lines.filter(k => k === 'point')).toHaveLength(feeds - 1);
    expect(lines.filter(k => k.startsWith('sum.'))).toHaveLength(merges);
    expect(lines.at(-1)).toBe('youWin');
    expect(lines.filter(k => /^(yum|wellDone|ready|go|soClose)$/.test(k))).toEqual([]);
  });

  it('voice, robot: the player\'s board speaks, a round the robot takes is "so close" only when it was, and losing the match is too', () => {
    vi.useFakeTimers();
    const { log, said } = voice();
    const { v, click } = open(undefined, { mode: 'robot', robot: 'easy', target: 3 }, true);
    click('[data-v=start]');
    const botWins = () => { for (let i = 0; i < 400 && v.match!.phase === 'play'; i += 1) vi.advanceTimersByTime(500); };
    // Round 1: the player takes it.
    untilPlay(v, 1);
    expect(said()).toEqual(['ready', 'go']);
    v.boards[0]!.applyMove(upToLastMove(v, 0));
    vi.advanceTimersByTime(700);
    expect(said().at(-1)).toBe('point');
    expect(said().some(k => k.startsWith('sum.'))).toBe(true);
    // Round 2: the player never moves and the robot gets there: nothing is said about it.
    untilPlay(v, 2);
    log.said.length = 0;
    const far = distance(v.boards[0]!.getState()) > 2;
    botWins();
    expect(v.match!.score).toEqual([1, 1]);
    vi.advanceTimersByTime(700);
    expect(said().filter(k => k === 'point')).toEqual([]);
    expect(said().filter(k => k === 'soClose')).toHaveLength(far ? 0 : 1);
    // Round 3: the player is one feed away when the robot finishes.
    untilPlay(v, 3);
    upToLastMove(v, 0);
    log.said.length = 0;
    botWins();
    vi.advanceTimersByTime(700);
    expect(said()).toEqual(['soClose']);
    // Round 4: the robot takes the match: the card says "So close!", and so does the voice, once.
    untilPlay(v, 4);
    log.said.length = 0;
    botWins();
    expect(v.match).toMatchObject({ phase: 'over', winner: 1 });
    vi.advanceTimersByTime(3000);
    expect(said().filter(k => !k.startsWith('sum.'))).toEqual(['soClose']);
  });

  it('teardown leaves no timers, boards or listeners behind, at any point of a match', () => {
    vi.useFakeTimers();
    const added = new Map<string, number>();
    const count = (type: string, d: number) => added.set(type, (added.get(type) ?? 0) + d);
    for (const target of [document, window] as const) {
      const add = target.addEventListener.bind(target), remove = target.removeEventListener.bind(target);
      vi.spyOn(target, 'addEventListener').mockImplementation((type: string, ...rest: unknown[]) => { count(type, 1); return (add as (...a: unknown[]) => void)(type, ...rest); });
      vi.spyOn(target, 'removeEventListener').mockImplementation((type: string, ...rest: unknown[]) => { count(type, -1); return (remove as (...a: unknown[]) => void)(type, ...rest); });
    }
    const stops: [Partial<Setup>, number, boolean][] = [
      [{ mode: 'race' }, 0, false], [{ mode: 'race' }, 1500, false], [{ mode: 'race' }, COUNTDOWN + 200, true],
      [{ mode: 'robot', robot: 'hard' }, COUNTDOWN + 1200, false], [{ mode: 'robot', robot: 'easy' }, COUNTDOWN + 60000, false],
      [{ mode: 'turns' }, 500, true], [{ mode: 'race', target: 3 }, -1, false]
    ];
    for (const [saved, ms, win] of stops) {
      const { v, click, close, host } = open(undefined, saved);
      if (ms !== 0) click('[data-v=start]');
      if (ms > 0) vi.advanceTimersByTime(ms);
      if (ms < 0) { for (let r = 1; r <= 3; r += 1) { untilPlay(v, r); v.boards[0]!.applyMove(upToLastMove(v, 0)); } expect(v.match!.phase).toBe('over'); vi.advanceTimersByTime(3000); }
      if (win && v.match?.phase === 'play') { const move = demoMove(v.boards[0]!.getState())!; v.boards[0]!.applyMove(move); vi.advanceTimersByTime(300); }
      close();
      expect(vi.getTimerCount(), JSON.stringify(saved)).toBe(0);
      expect(v.timers).toBe(0);
      expect(host.childElementCount).toBe(0);
      expect(document.querySelector('[data-ppv],[data-pp-board]')).toBeNull();
      close(); // a second call is harmless
      vi.advanceTimersByTime(60000);
    }
    for (const [type, n] of added) expect(n, type).toBe(0);
  });
});
