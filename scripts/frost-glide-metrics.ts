/**
 * Frost Glide level metrics: the shared library behind frost-glide-gen.ts (candidate pool) and frost-glide-grade.ts
 * (difficulty score, distribution tables, selection). It imports the game's own rules, so a board is judged by exactly
 * the code the player runs. Ported from the single-file prototype's tools/gen.js (full state graph, idle-element test,
 * dead states, optimal-solution count, tidy) and extended with the difficulty signals described in
 * docs/frost-glide-levels.md.
 */
import { DIRS, DXY, parseLevel, slide, solve, startState, stateKey, type Dir, type Level, type State } from '../src/games/frost-glide/rules';

export function rng(seed: number) {
  return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

// ---------- full state graph ----------
const WIN = -2, NONE = -1;
export type Graph = {
  L: Level; st: State[];
  /** Per state, per direction (order of DIRS): target state index, WIN, or NONE when the move is not possible. */
  succ: Int32Array;
  /** Moves still needed to win; Infinity for a dead state. */
  toWin: number[];
  touched: Uint8Array; n: number; par: number; solvable: boolean;
  /** Reachable states counted the way solver.ts analyze() does: the won states are states too. */
  states: number;
};

export function graph(rows: readonly string[]): Graph {
  const L = parseLevel(rows), s0 = startState(L);
  const idx = new Map<number, number>([[stateKey(L, s0), 0]]), st: State[] = [s0], succ: number[] = [];
  const touched = new Uint8Array(L.w * L.h); touched[L.sy * L.w + L.sx] = 1;
  const winKeys = new Set<number>();
  for (let h = 0; h < st.length; h++) {
    for (const d of DIRS) {
      const r = slide(L, st[h], d);
      if (!r) { succ.push(NONE); continue; }
      for (const p of r.path) touched[p.y * L.w + p.x] = 1;
      const k = stateKey(L, r);
      if (r.win) { winKeys.add(k); succ.push(WIN); continue; }
      let j = idx.get(k);
      if (j === undefined) { j = st.length; idx.set(k, j); st.push({ x: r.x, y: r.y, m: r.m, g: r.g }); }
      succ.push(j);
    }
  }
  const n = st.length, toWin = new Array<number>(n).fill(Infinity), pred: number[][] = Array.from({ length: n }, () => []);
  const q: number[] = [];
  for (let i = 0; i < n; i++) {
    let wins = false;
    for (let d = 0; d < 4; d++) { const j = succ[i * 4 + d]; if (j === WIN) wins = true; else if (j >= 0) pred[j].push(i); }
    if (wins) { toWin[i] = 1; q.push(i); }
  }
  for (let h = 0; h < q.length; h++) for (const p of pred[q[h]]) if (toWin[p] === Infinity) { toWin[p] = toWin[q[h]] + 1; q.push(p); }
  return { L, st, succ: Int32Array.from(succ), toWin, touched, n, par: toWin[0], solvable: toWin[0] < Infinity, states: n + winKeys.size };
}

/** Number of distinct shortest solutions (as move sequences), and up to `cap` of them. */
export function optimal(G: Graph, cap = 300): { count: number; list: string[] } {
  if (!G.solvable) return { count: 0, list: [] };
  const memo = new Map<number, number>();
  const cnt = (i: number): number => {
    const m = memo.get(i); if (m !== undefined) return m;
    let c = 0;
    for (let d = 0; d < 4; d++) { const j = G.succ[i * 4 + d]; if (j === WIN) { if (G.toWin[i] === 1) c++; } else if (j >= 0 && G.toWin[j] === G.toWin[i] - 1) c += cnt(j); }
    memo.set(i, c); return c;
  };
  const list: string[] = [];
  const walk = (i: number, acc: string) => {
    for (let d = 0; d < 4 && list.length < cap; d++) {
      const j = G.succ[i * 4 + d];
      if (j === WIN) { if (G.toWin[i] === 1) list.push(acc + DIRS[d]); } else if (j >= 0 && G.toWin[j] === G.toWin[i] - 1) walk(j, acc + DIRS[d]);
    }
  };
  walk(0, '');
  return { count: cnt(0), list };
}

// ---------- one solution, replayed ----------
export type Route = {
  /** Switch passes. */
  toggles: number;
  /** Stops made against a closed gate. */
  gateBrakes: number;
  /** Stops on a tile the route already stopped on (with other shards or gates). */
  revisits: number;
  /**
   * Moves that end farther (Manhattan) from the current target than they began, without collecting a shard or
   * crossing a switch. The target is the nearest shard still missing, or the light gate when none is.
   */
  away: number;
  /** Shards in pick-up order. */
  order: string;
};
export function route(L: Level, sol: string): Route {
  let s = startState(L), toggles = 0, gateBrakes = 0, revisits = 0, away = 0, order = '';
  const seen = new Set<number>([s.y * L.w + s.x]);
  const h = (x: number, y: number, m: number) => {
    if (m === L.full) return Math.abs(x - L.ex) + Math.abs(y - L.ey);
    let best = Infinity;
    L.gems.forEach((g, i) => { if (!((m >> i) & 1)) best = Math.min(best, Math.abs(x - g.x) + Math.abs(y - g.y)); });
    return best;
  };
  for (const d of sol) {
    const r = slide(L, s, d as Dir); if (!r) throw new Error('illegal move in solution');
    let got = false, sw = false;
    for (const p of r.path) { if (p.sw) { toggles++; sw = true; } if (p.gem >= 0) { order += p.gem; got = true; } }
    if (!r.win) {
      const [dx, dy] = DXY[d as Dir], nx = r.x + dx, ny = r.y + dy;
      const c = nx < 0 || ny < 0 || nx >= L.w || ny >= L.h ? '#' : L.grid[ny * L.w + nx];
      if (c === 'A' || c === 'B') gateBrakes++;
      const cell = r.y * L.w + r.x; if (seen.has(cell)) revisits++; seen.add(cell);
    }
    if (!got && !sw && h(r.x, r.y, r.m) > h(s.x, s.y, s.m)) away++;
    s = { x: r.x, y: r.y, m: r.m, g: r.g };
  }
  return { toggles, gateBrakes, revisits, away, order };
}

// ---------- idle elements ----------
export const cells = (rows: readonly string[], ch: string) => {
  const out: [number, number][] = [];
  rows.forEach((r, y) => { for (let x = 0; x < r.length; x++) if (r[x] === ch) out.push([x, y]); });
  return out;
};
export const put = (rows: readonly string[], x: number, y: number, ch: string) => rows.map((r, j) => j === y ? r.slice(0, x) + ch + r.slice(x + 1) : r);
const count = (rows: readonly string[], ch: string) => rows.join('').split(ch).length - 1;

/** Signature of the reachable set: the stop tiles (with the gate bit when asked). */
function sig(G: Graph, withGate: boolean) {
  const set = new Set<number>(); for (const s of G.st) set.add(s.y * G.L.w + s.x + (withGate ? s.g * 10000 : 0));
  return [...set].sort((a, b) => a - b).join(',');
}
export type Element = { ch: string; x: number; y: number; cls: 'noise' | 'passive' | 'essential'; pars: Record<string, number> };
/**
 * Removes each shard, switch and gate in turn (a gate is also tried as a wall):
 *   noise      nothing changes: same par and same reachable set, so it is decoration
 *   passive    the reachable set changes but the par does not
 *   essential  the par changes, or the level becomes unsolvable
 */
export function elements(rows: readonly string[], G: Graph): Element[] {
  const out: Element[] = [], parOf = (g: Graph) => g.solvable ? g.par : Infinity;
  for (const ch of '*oAB') for (const [x, y] of cells(rows, ch)) {
    const gate = ch === 'A' || ch === 'B', alts = gate ? ['.', '#'] : ['.'], base = sig(G, gate);
    let same = false, parChanged = false; const pars: Record<string, number> = {};
    for (const alt of alts) {
      const g2 = graph(put(rows, x, y, alt)); pars[alt] = parOf(g2);
      if (parOf(g2) !== G.par) parChanged = true; else if (sig(g2, gate) === base) same = true;
    }
    out.push({ ch, x, y, cls: same ? 'noise' : parChanged ? 'essential' : 'passive', pars });
  }
  return out;
}

/** Ice no slide ever crosses becomes ice block: no reachable state changes, the board just reads cleaner. */
export function tidy(rows: readonly string[]): string[] {
  const G = graph(rows), L = G.L;
  return rows.map((r, y) => r.split('').map((c, x) => (c === '.' && !G.touched[y * L.w + x]) ? '#' : c).join(''));
}

// ---------- the 8 rotations and mirror images ----------
const rot = (rows: readonly string[]) => { // clockwise quarter turn; works for non-square boards
  const h = rows.length, w = rows[0].length, out: string[] = [];
  for (let x = 0; x < w; x++) { let r = ''; for (let y = h - 1; y >= 0; y--) r += rows[y][x]; out.push(r); }
  return out;
};
const mirror = (rows: readonly string[]) => rows.map(r => r.split('').reverse().join(''));
const ROT: Record<string, string> = { U: 'R', R: 'D', D: 'L', L: 'U' }, MIR: Record<string, string> = { U: 'U', D: 'D', L: 'R', R: 'L' };
const map = (s: string, m: Record<string, string>) => s.split('').map(c => m[c]).join('');
/** The smallest of the 8 images of a board, as one string: equal for two boards that are turns or mirrors of each other. */
export function canonical(rows: readonly string[]): string {
  let best = '', cur = rows.slice();
  for (let i = 0; i < 8; i++) { const k = cur.join('/'); if (!best || k < best) best = k; cur = i === 3 ? mirror(rot(cur)) : rot(cur); }
  return best;
}
/** The same for a move sequence: equal for two solutions that are the same shape turned or mirrored. */
export function moveImages(sol: string): string[] {
  const out: string[] = []; let cur = sol;
  for (let i = 0; i < 8; i++) { out.push(cur); cur = i === 3 ? map(map(cur, ROT), MIR) : map(cur, ROT); }
  return out;
}
export const canonicalMoves = (sol: string) => moveImages(sol).sort()[0];

// ---------- difficulty signals ----------
/**
 * A walker who picks uniformly among the legal moves that do not lead straight back to the state it just left
 * (all legal moves if there is no other), and who restarts the level when it lands in a dead state (the game shows
 * an "out of reach" notice there). Returns the expected number of moves until it wins. Exact up to a 1e-9 tail:
 * a probability vector over (previous state, state) pairs is pushed forward step by step.
 */
export function walker(G: Graph, cap = 6000): number {
  const n = G.n, id = new Map<number, number>([[0, 0]]), pairs: [number, number][] = [[-1, 0]];
  const next: number[][] = [], winP: number[] = [];
  for (let e = 0; e < pairs.length; e++) {
    const [p, i] = pairs[e]; let opts: number[] = [], all: number[] = [];
    for (let d = 0; d < 4; d++) { const j = G.succ[i * 4 + d]; if (j === NONE) continue; all.push(j); if (j !== p) opts.push(j); }
    if (!opts.length) opts = all;
    let wins = 0; const out: number[] = [];
    for (const j of opts) {
      if (j === WIN) { wins++; continue; }
      const dead = G.toWin[j] === Infinity, key = dead ? 0 : (i + 1) * n + j;
      let t = id.get(key); if (t === undefined) { t = pairs.length; id.set(key, t); pairs.push([i, j]); }
      out.push(t);
    }
    next.push(out); winP.push(wins / opts.length);
    (next[e] as number[] & { k?: number }).k = opts.length;
  }
  const m = pairs.length; let cur = new Float64Array(m), nxt = new Float64Array(m); cur[0] = 1;
  let expected = 0, left = 1, prevLeft = 1, t = 0;
  while (left > 1e-9 && t < cap) {
    t++; nxt.fill(0); let won = 0;
    for (let e = 0; e < m; e++) {
      const p = cur[e]; if (p === 0) continue;
      won += p * winP[e];
      const out = next[e], share = p / (out as number[] & { k: number }).k;
      for (let q = 0; q < out.length; q++) nxt[out[q]] += share;
    }
    expected += t * won; prevLeft = left; left -= won;
    [cur, nxt] = [nxt, cur];
  }
  if (left > 1e-9) { const r = Math.min(left / prevLeft, 1 - 1e-12); expected += left * (t + 1 / (1 - r)); }
  return expected;
}

/**
 * Along the easiest shortest solution: sum over its states of log2(moves on offer / moves that keep you on a shortest
 * solution), where "moves on offer" leaves out the one that undoes the move just made. It is the number of yes/no
 * answers needed to play at par without search; a forced move costs nothing.
 */
export function choiceBits(G: Graph): number {
  const memo = new Map<number, number>();
  const go = (p: number, i: number): number => {
    const key = (p + 1) * G.n + i, m = memo.get(key); if (m !== undefined) return m;
    let offer = 0, good = 0, best = Infinity;
    for (let d = 0; d < 4; d++) {
      const j = G.succ[i * 4 + d]; if (j === NONE) continue;
      const onPath = j === WIN ? G.toWin[i] === 1 : G.toWin[j] === G.toWin[i] - 1;
      if (j !== p || onPath) offer++;
      if (!onPath) continue;
      good++; best = Math.min(best, j === WIN ? 0 : go(i, j));
    }
    const v = Math.log2(offer / good) + best; memo.set(key, v); return v;
  };
  return go(-1, 0);
}

export type Metrics = {
  w: number; h: number; par: number; sol: string;
  states: number; dead: number; deadFrac: number;
  /** Distinct tiles the spirit can come to rest on. */
  stops: number;
  ice: number; walls: number; unused: number;
  gems: number; nA: number; nB: number; nO: number;
  mix: 'slide' | 'shards' | 'gates' | 'gates+shards';
  needsSwitch: boolean;
  first: { legal: number; alive: number; optimal: number };
  optCount: number; gemOrders: number;
  /** The least over the shortest solutions (up to 300 listed). */
  minToggles: number; minGateBrakes: number; minRevisits: number; minAway: number;
  gemPairs: number; loops: number;
  noise: number; passive: number; gateMustOpen: number; gateWallLike: number;
  walk: number; bits: number;
  /** On the solver's own solution: states with a real choice where exactly one move is on a shortest solution; wrong moves on offer; moves into a dead state on offer. */
  decisions: number; wrong: number; traps: number;
  canon: string; canonSol: string;
};

export function analyse(rows: readonly string[]): Metrics | null {
  const G = graph(rows); if (!G.solvable) return null;
  const { L } = G, sol = solve(L)!.join('');
  if (sol.length !== G.par) throw new Error('graph par disagrees with rules.solve()');
  let dead = 0; for (let i = 0; i < G.n; i++) if (G.toWin[i] === Infinity) dead++;
  const stops = new Set(G.st.map(s => s.y * L.w + s.x)).size + 1; // + the light gate
  let ice = 0, walls = 0, unused = 0;
  for (let y = 1; y < L.h - 1; y++) for (let x = 1; x < L.w - 1; x++) { const i = y * L.w + x; if (L.grid[i] === '#') walls++; else { ice++; if (!G.touched[i]) unused++; } }
  const first = { legal: 0, alive: 0, optimal: 0 };
  for (let d = 0; d < 4; d++) {
    const j = G.succ[d]; if (j === NONE) continue;
    first.legal++;
    if (j === WIN || G.toWin[j] < Infinity) first.alive++;
    if (j === WIN || G.toWin[j] === G.par - 1) first.optimal++;
  }
  const nA = count(rows, 'A'), nB = count(rows, 'B'), nO = count(rows, 'o'), gems = L.gems.length;
  const opt = optimal(G), routes = opt.list.map(s => route(L, s));
  const least = (f: (r: Route) => number) => Math.min(...routes.map(f));
  let gemPairs = 0; L.gems.forEach((p, i) => L.gems.forEach((q, j) => { if (i < j && Math.abs(p.x - q.x) + Math.abs(p.y - q.y) === 1) gemPairs++; }));
  let loops = 0; for (let i = 0; i + 8 <= sol.length; i++) if (sol.slice(i, i + 4) === sol.slice(i + 4, i + 8)) loops++;
  const el = elements(rows, G), gates = el.filter(e => e.ch === 'A' || e.ch === 'B');
  let decisions = 0, wrong = 0, traps = 0;
  for (let k = 0, i = 0, p = -1; k < sol.length; k++) {
    let offer = 0, good = 0;
    for (let d = 0; d < 4; d++) {
      const j = G.succ[i * 4 + d]; if (j === NONE) continue;
      const onPath = j === WIN ? G.toWin[i] === 1 : G.toWin[j] === G.toWin[i] - 1;
      if (j !== p || onPath) offer++;
      if (onPath) good++; else if (j >= 0 && G.toWin[j] === Infinity) traps++;
    }
    if (offer >= 2 && good === 1) decisions++;
    wrong += offer - good;
    const j = G.succ[i * 4 + DIRS.indexOf(sol[k] as Dir)]; p = i; i = j;
  }
  return {
    w: L.w, h: L.h, par: G.par, sol, states: G.states, dead, deadFrac: dead / G.n, stops, ice, walls, unused,
    gems, nA, nB, nO, mix: nO ? (gems ? 'gates+shards' : 'gates') : gems ? 'shards' : 'slide',
    needsSwitch: nO > 0 && !graph(rows.map(r => r.replace(/o/g, '.'))).solvable,
    first, optCount: opt.count, gemOrders: new Set(routes.map(r => r.order)).size,
    minToggles: least(r => r.toggles), minGateBrakes: least(r => r.gateBrakes), minRevisits: least(r => r.revisits), minAway: least(r => r.away),
    gemPairs, loops,
    noise: el.filter(e => e.cls === 'noise').length, passive: el.filter(e => e.cls === 'passive').length,
    gateMustOpen: gates.filter(e => e.pars['#'] === Infinity).length,
    gateWallLike: gates.filter(e => e.pars['#'] === G.par).length,
    walk: walker(G), bits: choiceBits(G), decisions, wrong, traps,
    canon: canonical(rows), canonSol: canonicalMoves(sol)
  };
}

/** Why a board may not enter the pool (empty: it may). The same rules for every mechanic mix. */
export function hardErrors(rows: readonly string[], a: Metrics | null, maxDead = 0.15): string[] {
  const e: string[] = [], w = rows[0].length, h = rows.length;
  if (rows.some(r => r.length !== w)) e.push('rows not rectangular');
  if (w < 7 || w > 12 || h < 7 || h > 12) e.push('size outside 7..12');
  if (!a) { e.push('unsolvable'); return e; }
  if (a.par < 3) e.push('par < 3');
  if (a.gems > 4) e.push('more than 4 shards');
  if (a.nO > 2) e.push('more than 2 switches');
  if ((a.nA + a.nB) && !a.nO) e.push('gates without a switch');
  if (a.nO && !(a.nA + a.nB)) e.push('a switch without gates');
  if (a.nO && !a.needsSwitch) e.push('solvable without the switch');
  if (a.noise) e.push(`${a.noise} decorative element(s)`);
  if (a.passive) e.push(`${a.passive} element(s) the shortest route does not depend on`);
  if (a.nO && a.gateMustOpen < 1) e.push('no gate has to open');
  if (a.unused) e.push(`${a.unused} ice tile(s) never slid over`);
  if (a.deadFrac > maxDead) e.push(`dead-state fraction ${(a.deadFrac * 100).toFixed(0)}%`);
  if (a.first.alive < 2) e.push('first move is forced');
  if (a.gemPairs) e.push('shards side by side');
  return e;
}

/** Where the pool lives: outside the repo (a few MB of JSON). */
export const POOL_DIR = '/tmp/agent-tasks/frost-glide/levels';
export type Candidate = { rows: string[]; job: number; style: string; m: Metrics };

// ---------- difficulty score ----------
/**
 * Each signal is put on a common scale: 0 at the pool's 5th percentile, 1 at its 95th (constants below, measured on
 * the 14,166-board pool of 2026-12-09 and then frozen, so a score does not move when the pool is regenerated),
 * capped at 1.5 so one runaway signal cannot carry a level. Weighted sum, times 100: about 0 to 100, a few above.
 *
 *   walk    log2 of the random walker's expected moves: how unlikely it is to stumble on the way
 *   space   log2(stop tiles) + half of log2(states per stop tile): how much there is to explore and keep in mind.
 *           Each shard and the gate bit double the states without doubling what the eye sees, hence the half.
 *   par     the shortest solution's length: how long a plan has to be held
 *   tricks  counter-intuitive moves the kindest shortest solution still needs
 *   bits    wrong turns on offer along the shortest solution
 *   unique  5 points when there is one shortest solution, none when there are four or more
 */
const SCALE = { par: [5, 20], walk: [3.69, 8.28], bits: [3.58, 17.34], space: [3.81, 6.05], tricks: [0, 9] } as const;
export const WEIGHTS = { walk: .25, space: .20, par: .20, tricks: .15, bits: .15, unique: .05 } as const;
const unit = (x: number, [lo, hi]: readonly [number, number]) => Math.max(0, Math.min(1.5, (x - lo) / (hi - lo)));
/** Counter-intuitive moves on the kindest shortest solution. */
export const tricks = (m: Metrics) => 1.5 * Math.max(0, m.minToggles - 1) + m.minGateBrakes + .5 * m.minRevisits + .5 * m.minAway;
export const space = (m: Metrics) => Math.log2(m.stops) + .5 * Math.log2(m.states / m.stops);
export type ScoreParts = { walk: number; space: number; par: number; tricks: number; bits: number; unique: number };
export function scoreParts(m: Metrics): ScoreParts {
  return {
    walk: 100 * WEIGHTS.walk * unit(Math.log2(m.walk), SCALE.walk),
    space: 100 * WEIGHTS.space * unit(space(m), SCALE.space),
    par: 100 * WEIGHTS.par * unit(m.par, SCALE.par),
    tricks: 100 * WEIGHTS.tricks * unit(tricks(m), SCALE.tricks),
    bits: 100 * WEIGHTS.bits * unit(m.bits, SCALE.bits),
    unique: 100 * WEIGHTS.unique * (1 - Math.min(1, Math.log2(m.optCount) / 2))
  };
}
export const score = (m: Metrics) => Object.values(scoreParts(m)).reduce((a, b) => a + b, 0);
