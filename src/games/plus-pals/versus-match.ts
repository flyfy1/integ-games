import { botPlan, type BotLevel, type BotStep } from './bot';
import { generate, generateVersusPair, type Tier } from './generate';
import { applyMove, initialState, isWon } from './rules';
import { hintFrom, isStuck, par, solve } from './solver';
import type { Move, Puzzle, State } from './types';

/**
 * Plus Pals versus, the part with no DOM in it: the saved setup, the match as a reducer over plain events, the
 * puzzles each round deals, the quiet help for whoever is far behind, and the robot's pacing.
 *
 * A match is `newMatch(setup, seed)` plus a list of `MatchEvent`s. Everything a round shows follows from the match
 * (its seed and round number pick the puzzles) and the events are plain data, so two devices that share the seed
 * and the events show the same match: that is all an online room will need to send.
 */
export type Side = 0 | 1;
export type Mode = 'race' | 'turns' | 'robot';
/** 'facing': the far player sits opposite (their half is upside down). 'side': both look from the same edge. */
export type Facing = 'auto' | 'facing' | 'side';
export type PlayerSetup = { avatar: number; tier: Tier };
export type Setup = { v: 1; mode: Mode; target: number; players: [PlayerSetup, PlayerSetup]; robot: BotLevel; facing: Facing };

export const MODES: readonly Mode[] = ['race', 'turns', 'robot'];
export const TARGETS: readonly number[] = [3, 5, 7];
export const TIERS: readonly Tier[] = ['sprout', 'sapling', 'tree'];
export const ROBOTS: readonly BotLevel[] = ['easy', 'normal', 'hard'];
/** Monster seeds a player can pick as their avatar (see art.ts: neighbours differ in every trait). */
export const AVATARS: readonly number[] = [2, 5, 0, 7, 11, 14, 17, 20, 25, 30, 33, 38];
export const SETUP_KEY = 'versus';
export const other = (s: Side): Side => (s === 0 ? 1 : 0);

export function defaultSetup(tier: Tier = 'sprout'): Setup {
  return { v: 1, mode: 'race', target: 5, players: [{ avatar: AVATARS[0], tier }, { avatar: AVATARS[1], tier: 'tree' }], robot: 'easy', facing: 'auto' };
}

/** The saved setup, whatever is in storage: anything odd falls back to the default for that field. */
export function parseSetup(raw: unknown, tier: Tier = 'sprout'): Setup {
  const d = defaultSetup(tier);
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Record<string, unknown>;
  const has = <T>(list: readonly T[], v: unknown): v is T => list.includes(v as T);
  const player = (v: unknown, fallback: PlayerSetup): PlayerSetup => {
    const p = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    return { avatar: has(AVATARS, p.avatar) ? p.avatar : fallback.avatar, tier: has(TIERS, p.tier) ? p.tier : fallback.tier };
  };
  const ps = Array.isArray(r.players) ? r.players : [];
  const players: [PlayerSetup, PlayerSetup] = [player(ps[0], d.players[0]), player(ps[1], d.players[1])];
  if (players[0].avatar === players[1].avatar) players[1].avatar = AVATARS.find(a => a !== players[0].avatar)!;
  return {
    v: 1,
    mode: has(MODES, r.mode) ? r.mode : d.mode,
    target: has(TARGETS, r.target) ? r.target : d.target,
    players,
    robot: has(ROBOTS, r.robot) ? r.robot : d.robot,
    facing: has(['auto', 'facing', 'side'] as const, r.facing) ? r.facing : d.facing
  };
}

/* ───────────────────────────── the match ───────────────────────────── */

export type Phase = 'countdown' | 'play' | 'between' | 'over';
export type Match = {
  mode: Mode; target: number; tiers: [Tier, Tier]; seed: number;
  score: [number, number];
  /** 1 for the first round; 0 before anything is dealt. In take-turns a "round" is one shared board. */
  round: number;
  phase: Phase;
  /** Who scored last: the round's winner in a race, the last feeder in take-turns. */
  scorer: Side | null;
  /** Why the round on screen is over: someone fed first, the shared board is empty, or it cannot be won any more. */
  ended: 'fed' | 'cleared' | 'stuck' | null;
  winner: Side | null;
  /** Take-turns: whose move it is. */
  turn: Side;
};

export type MatchEvent =
  /** Deal the next round. A race starts with the countdown; a shared board is playable at once. */
  | { t: 'round' }
  /** The countdown is over. */
  | { t: 'go' }
  /** Race / robot: this side fed its monster. Only the first one in a round counts. */
  | { t: 'finish'; side: Side }
  /** Take-turns: this side made one accepted move. */
  | { t: 'turn'; side: Side; fed: boolean; cleared: boolean; stuck: boolean }
  /** Same players, same setup, from 0 : 0. The loser of the last match moves first. */
  | { t: 'rematch'; seed: number };

export function newMatch(setup: Setup, seed: number): Match {
  const a = setup.players[0].tier, b = setup.mode === 'robot' ? a : setup.players[1].tier;
  return { mode: setup.mode, target: setup.target, tiers: [a, b], seed: seed >>> 0, score: [0, 0], round: 0, phase: 'between', scorer: null, ended: null, winner: null, turn: 0 };
}

function award(m: Match, side: Side): Match {
  const score: [number, number] = [m.score[0], m.score[1]];
  score[side] += 1;
  return { ...m, score, scorer: side, ...(score[side] >= m.target ? { phase: 'over' as const, winner: side } : {}) };
}

/** The whole rulebook of a match. Events that do not fit the phase are ignored, so a late or doubled one is harmless. */
export function reduce(m: Match, e: MatchEvent): Match {
  switch (e.t) {
    case 'round':
      if (m.phase !== 'between') return m;
      return { ...m, round: m.round + 1, phase: m.mode === 'turns' ? 'play' : 'countdown', ended: null };
    case 'go':
      return m.phase === 'countdown' ? { ...m, phase: 'play' } : m;
    case 'finish': {
      if (m.phase !== 'play' || m.mode === 'turns') return m;
      const n = award(m, e.side);
      return { ...n, ended: 'fed', phase: n.phase === 'over' ? 'over' : 'between' };
    }
    case 'turn': {
      if (m.phase !== 'play' || m.mode !== 'turns' || e.side !== m.turn) return m;
      let n: Match = { ...m, turn: other(m.turn) };
      if (e.fed) n = award(n, e.side);
      if (n.phase === 'over') return { ...n, ended: 'fed' };
      if (e.cleared) return { ...n, phase: 'between', ended: 'cleared' };
      if (e.stuck) return { ...n, phase: 'between', ended: 'stuck' };
      return n;
    }
    case 'rematch':
      if (m.phase !== 'over') return m;
      return { ...m, seed: e.seed >>> 0, score: [0, 0], round: 0, phase: 'between', scorer: null, ended: null, winner: null, turn: m.winner === null ? 0 : other(m.winner) };
  }
}

/** One take-turns move as a match event (what it did to the shared board), or null when the rules refuse it. */
export function turnEvent(side: Side, before: State, move: Move): { event: MatchEvent; state: State } | null {
  const r = applyMove(before, move);
  if (!r.ok) return null;
  return { state: r.state, event: turnFacts(side, move, r.state) };
}
export const turnFacts = (side: Side, move: Move, after: State): MatchEvent =>
  ({ t: 'turn', side, fed: move.t === 'feed', cleared: isWon(after), stuck: isStuck(after) });

/* ───────────────────────────── fairness ───────────────────────────── */

/** Behind by this many points: your next puzzles get one step easier. Nobody is told. */
export const EASE_GAP = 3;
export function easedSides(score: readonly [number, number]): [boolean, boolean] {
  return [score[1] - score[0] >= EASE_GAP, score[0] - score[1] >= EASE_GAP];
}

/**
 * One step easier, same monster: the pals nobody needs go away; when there were none, two pals of the answer
 * arrive already squished together (one merge less). A puzzle that is already "these two make the number" stays.
 */
export function easePuzzle(p: Puzzle): Puzzle {
  const start = initialState(p), line = solve(start);
  if (!line) return p;
  const used = new Set<number>();
  for (const m of line) { if (m.t === 'merge') { used.add(m.a); used.add(m.b); } else if (m.t !== 'rain') used.add(m.piece); }
  const keep = start.pieces.filter(q => used.has(q.id));
  if (keep.length < start.pieces.length && keep.length >= 2) {
    const q = { ...p, pieces: keep.map(k => ({ value: k.value, cell: k.cell })) };
    if (par(q) > 0) return q;
  }
  const merges = line.filter(m => m.t === 'merge');
  if (merges.length >= 2 && p.scissors === 0) {
    const first = merges[0] as Extract<Move, { t: 'merge' }>;
    const r = applyMove(start, first);
    if (r.ok) {
      const q = { ...p, pieces: r.state.pieces.map(k => ({ value: k.value, cell: k.cell })).sort((a, b) => a.cell - b.cell) };
      if (par(q) > 0) return q;
    }
  }
  return p;
}

/* ───────────────────────────── what fits on a board ───────────────────────────── */

export type Box = { w: number; h: number };
/** The smallest pal a finger can still drag, in px. */
export const MIN_PAL = 56;

/** How big the board draws its pals in a box of this size (the same sums as board.ts `layout`). */
export function palPx(box: Box, p: Pick<Puzzle, 'cols' | 'rows' | 'monsters' | 'adjacency'>): number {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const { w, h } = box, n = Math.max(1, p.monsters.length);
  const pad = clamp(w * 0.025, 6, 18), availW = w - pad * 2, gap = clamp(h * 0.025, 4, 22);
  let mon = clamp(Math.min(availW / n - 8, h * 0.36), 56, 210);
  const fit = () => Math.min(availW / p.cols, (h - pad * 2 - gap - mon) / p.rows, 156);
  let cell = fit();
  if (cell < 70) { mon = clamp(h - pad * 2 - gap - p.rows * 70, 56, mon); cell = fit(); }
  cell = Math.max(cell, 28);
  return Math.min(cell - 2, Math.max(cell * (p.adjacency ? 0.8 : 0.9), 64));
}
/** A puzzle fits a box when its pals stay draggable; on a small board it also keeps to four pals. */
export function fits(p: Puzzle, box?: Box): boolean {
  if (!box || box.w <= 0 || box.h <= 0) return true;
  if (palPx(box, p) < MIN_PAL) return false;
  return Math.min(box.w, box.h) >= 300 || p.pieces.length <= 4;
}

/* ───────────────────────────── the puzzles of a round ───────────────────────────── */

/** mulberry32: one stream per (match seed, round), so a round can be dealt again and comes out the same. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const roundRng = (m: Pick<Match, 'seed' | 'round'>) => seeded((m.seed ^ Math.imul(m.round + 1, 0x9e3779b1)) >>> 0);

/** A race round: one puzzle per side for the same monster number, eased for a side that is far behind. */
export function racePuzzles(m: Match, boxes?: [Box | undefined, Box | undefined]): { puzzles: [Puzzle, Puzzle]; eased: [boolean, boolean] } {
  const rng = roundRng(m), eased = easedSides(m.score);
  let pair: [Puzzle, Puzzle] | null = null;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const [a, b] = generateVersusPair(rng, m.tiers[0], m.tiers[1]);
    pair = [eased[0] ? easePuzzle(a) : a, eased[1] ? easePuzzle(b) : b];
    if (fits(pair[0], boxes?.[0]) && fits(pair[1], boxes?.[1])) break;
  }
  return { puzzles: pair!, eased };
}

const int = (rng: () => number, lo: number, hi: number) => lo + Math.floor(rng() * (hi - lo + 1));
/** A shared board that is worth taking turns on: at least two monsters, and no pal that is already a monster's number. */
const shareable = (p: Puzzle) => p.monsters.length >= 2 && p.pieces.length >= 4 && !p.pieces.some(q => p.monsters.includes(q.value)) && par(p) > 0;

/** Sprout has no two-monster puzzles of its own, so a shared Sprout board is two or three small sums side by side. */
function sproutShared(rng: () => number, monsters: number): Puzzle {
  const wants: number[] = [], values: number[] = [];
  for (let i = 0; i < monsters; i += 1) { const want = int(rng, 3, 5), a = int(rng, 1, want - 1); wants.push(want); values.push(a, want - a); }
  if (monsters === 2 && rng() < 0.5) values.push(int(rng, 1, 2));
  const cells = Array.from({ length: 6 }, (_, i) => i);
  for (let i = cells.length - 1; i > 0; i -= 1) { const j = Math.floor(rng() * (i + 1)); [cells[i], cells[j]] = [cells[j], cells[i]]; }
  return { cols: 3, rows: 2, cap: 5, adjacency: false, scissors: 0, monsters: wants.sort((a, b) => a - b), pieces: values.map((value, i) => ({ value, cell: cells[i] })).sort((a, b) => a.cell - b.cell) };
}

/** The shared board of a take-turns round, in the gentler of the two players' tiers. */
export function turnsPuzzle(m: Match, box?: Box): Puzzle {
  const rng = roundRng(m);
  const tier = TIERS[Math.min(TIERS.indexOf(m.tiers[0]), TIERS.indexOf(m.tiers[1]))];
  let spare: Puzzle | null = null;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const p = tier === 'sprout' ? sproutShared(rng, rng() < 0.6 ? 2 : 3) : generate(rng, { tier, step: int(rng, 2, 4) });
    if (p.monsters.length >= 2 && par(p) > 0 && fits(p, box)) spare = spare ?? p;
    if (shareable(p) && fits(p, box)) return p;
  }
  return spare ?? { cols: 3, rows: 2, cap: 5, adjacency: false, scissors: 0, monsters: [3, 5], pieces: [{ value: 1, cell: 0 }, { value: 2, cell: 2 }, { value: 4, cell: 3 }, { value: 1, cell: 5 }] };
}

/* ───────────────────────────── the robots ───────────────────────────── */

/**
 * How each robot is paced on top of bot.ts (whose delays are left alone): `scale` stretches every think time,
 * `start` is how long it looks at a new puzzle before its first move, `nap` is a doze right before it would feed
 * its monster (the sleepy one nods off with the answer in its hands, which is when the child catches up), and
 * `lead` slows it by that share for every point it is ahead.
 */
export const ROBOT_PACE: Record<BotLevel, { scale: number; start: [number, number]; nap: [number, number]; lead: number }> = {
  easy: { scale: 2.4, start: [2500, 4000], nap: [6000, 10000], lead: 0.5 },
  normal: { scale: 1.9, start: [1200, 2000], nap: [0, 0], lead: 0.25 },
  hard: { scale: 1.7, start: [400, 700], nap: [0, 0], lead: 0 }
};

/** The robot's next steps (see bot.ts `botPlan`), with this mode's pacing. `first` is true for a round's first plan. */
export function robotPlan(state: State, level: BotLevel, rng: () => number, lead = 0, first = false): BotStep[] {
  const pace = ROBOT_PACE[level], k = pace.scale * (1 + pace.lead * Math.max(0, lead));
  const between = ([lo, hi]: [number, number]) => lo + rng() * (hi - lo);
  return botPlan(state, level, rng).map((step, i) => {
    let delay = step.delay * k;
    if (first && i === 0) delay += between(pace.start);
    if (step.t === 'move' && step.move.t === 'feed') delay += between(pace.nap) * (1 + pace.lead * Math.max(0, lead));
    return { ...step, delay: Math.round(delay) };
  });
}

/** How long the robot takes over a whole puzzle, in ms, playing its plans on the rules alone (tests, tuning). */
export function robotRoundTime(puzzle: Puzzle, level: BotLevel, rng: () => number, lead = 0): number {
  let state = initialState(puzzle), total = 0, first = true;
  const history: State[] = [];
  for (let guard = 0; guard < 200 && !isWon(state); guard += 1) {
    const plan = robotPlan(state, level, rng, lead, first);
    first = false;
    if (!plan.length) return Infinity;
    for (const step of plan) {
      total += step.delay;
      if (step.t === 'undo') { const prev = history.pop(); if (prev) state = prev; continue; }
      const r = applyMove(state, step.move);
      if (r.ok) { history.push(state); state = r.state; }
    }
  }
  return isWon(state) ? total : Infinity;
}

/** The move that shows a player how their puzzle ends: the solver's next move, or null when an undo is needed first. */
export const demoMove = (state: State): Move | null => (isWon(state) || isStuck(state) ? null : hintFrom(state));
