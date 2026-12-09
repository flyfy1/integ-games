/**
 * Frost Glide rules: pure functions, no DOM. A lantern spirit slides across ice until something blocks it.
 *
 * Level rows, one character per tile:
 *   #  ice block (wall)        .  ice                 S  start (exactly one)
 *   E  light gate, the exit (exactly one): it stops you, and wins, only once every star shard is collected;
 *      before that you slide straight over it
 *   *  star shard: collected by passing over it
 *   o  switch: every pass over it swaps the two gate colours
 *   A  amber gate (closed at the start)      B  violet gate (open at the start); a closed gate is a wall
 * Outside the grid is wall. A gate may close while you stand in it; you simply slide out.
 */
export type Dir = 'U' | 'D' | 'L' | 'R';
/** Search order of the solver (kept from the prototype so hints and stored solutions match it). */
export const DIRS: readonly Dir[] = ['U', 'D', 'L', 'R'];
export const DXY: Record<Dir, readonly [number, number]> = { U: [0, -1], D: [0, 1], L: [-1, 0], R: [1, 0] };

export type Level = {
  w: number; h: number;
  /** Row-major tiles; start and shards are stored as plain ice. */
  grid: string[];
  /** Shard index per tile, -1 where there is none. */
  gemAt: number[];
  gems: { x: number; y: number }[];
  sx: number; sy: number; ex: number; ey: number;
  /** Bit mask with every shard collected. */
  full: number;
  hasSwitch: boolean;
};
/** Position, collected-shard mask, and the gate bit (0: amber closed, violet open; 1: swapped). */
export type State = { x: number; y: number; m: number; g: number };
/** One tile a slide passes over, with what happened there. */
export type PathCell = { x: number; y: number; gem: number; sw: boolean };
export type Slide = State & { path: PathCell[]; win: boolean };

const TILES = '#.SE*oAB';

export function parseLevel(rows: readonly string[]): Level {
  const h = rows.length, w = rows[0]?.length ?? 0;
  if (!h || !w) throw new Error('empty level');
  const grid: string[] = [], gemAt: number[] = new Array(w * h).fill(-1), gems: { x: number; y: number }[] = [];
  let sx = -1, sy = -1, ex = -1, ey = -1, starts = 0, exits = 0, hasSwitch = false;
  for (let y = 0; y < h; y++) {
    if (rows[y].length !== w) throw new Error(`row ${y} is ${rows[y].length} wide, expected ${w}`);
    for (let x = 0; x < w; x++) {
      let c = rows[y][x];
      if (!TILES.includes(c)) throw new Error(`unknown tile "${c}" at ${x},${y}`);
      if (c === 'S') { sx = x; sy = y; starts++; c = '.'; }
      if (c === 'E') { ex = x; ey = y; exits++; }
      if (c === '*') { gemAt[y * w + x] = gems.length; gems.push({ x, y }); c = '.'; }
      if (c === 'o') hasSwitch = true;
      grid.push(c);
    }
  }
  if (starts !== 1 || exits !== 1) throw new Error(`a level needs one start and one exit (found ${starts} and ${exits})`);
  if (gems.length > 24) throw new Error('too many star shards');
  return { w, h, grid, gemAt, gems, sx, sy, ex, ey, full: (1 << gems.length) - 1, hasSwitch };
}

export const startState = (L: Level): State => ({ x: L.sx, y: L.sy, m: 0, g: 0 });
export const isWon = (L: Level, s: State) => s.x === L.ex && s.y === L.ey && s.m === L.full;
/** One number per state, unique within a level. */
export const stateKey = (L: Level, s: State) => ((s.y * L.w + s.x) * 2 + s.g) * (L.full + 1) + s.m;

export function blocked(L: Level, x: number, y: number, g: number): boolean {
  if (x < 0 || y < 0 || x >= L.w || y >= L.h) return true;
  const c = L.grid[y * L.w + x];
  return c === '#' || (c === 'A' && g === 0) || (c === 'B' && g === 1);
}

/** Slide in a direction until blocked: the new state and every tile passed, or null when you cannot move at all. */
export function slide(L: Level, s: State, d: Dir): Slide | null {
  const [dx, dy] = DXY[d];
  let { x, y, m, g } = s;
  const path: PathCell[] = [];
  let win = false;
  for (;;) {
    const nx = x + dx, ny = y + dy;
    if (blocked(L, nx, ny, g)) break;
    x = nx; y = ny;
    const i = y * L.w + x, cell: PathCell = { x, y, gem: -1, sw: false };
    const gi = L.gemAt[i];
    if (gi >= 0 && !((m >> gi) & 1)) { m |= 1 << gi; cell.gem = gi; }
    if (L.grid[i] === 'o') { g ^= 1; cell.sw = true; }
    path.push(cell);
    if (L.grid[i] === 'E' && m === L.full) { win = true; break; }
  }
  return path.length ? { x, y, m, g, path, win } : null;
}

/** Breadth-first search over the whole state (position, shards, gates): a shortest solution, or null. */
export function solve(L: Level, from: State = startState(L)): Dir[] | null {
  if (isWon(L, from)) return [];
  const k0 = stateKey(L, from);
  const prev = new Map<number, [number, Dir] | null>([[k0, null]]);
  const queue: State[] = [from];
  for (let head = 0; head < queue.length; head++) {
    const s = queue[head], ks = stateKey(L, s);
    for (const d of DIRS) {
      const r = slide(L, s, d); if (!r) continue;
      const k = stateKey(L, r); if (prev.has(k)) continue;
      prev.set(k, [ks, d]);
      if (r.win) {
        const out: Dir[] = [];
        for (let c = k, p = prev.get(c); p; c = p[0], p = prev.get(c)) out.push(p[1]);
        return out.reverse();
      }
      queue.push({ x: r.x, y: r.y, m: r.m, g: r.g });
    }
  }
  return null;
}

/** Plays a string or list of moves; a move that cannot be made is skipped. `won` is true if any slide ended in the open gate. */
export function replay(L: Level, moves: Iterable<string>, from: State = startState(L)): { state: State; won: boolean; made: number } {
  let state = from, won = false, made = 0;
  for (const d of moves) {
    if (won) break;
    const r = slide(L, state, d as Dir); if (!r) continue;
    state = { x: r.x, y: r.y, m: r.m, g: r.g }; won = r.win; made++;
  }
  return { state, won, made };
}

/** Three stars for the shortest route, two within one and a half times it, one for any clear. */
export function starsFor(moves: number, par: number): 1 | 2 | 3 {
  return moves <= par ? 3 : moves <= Math.ceil(par * 1.5) ? 2 : 1;
}

/** The same level with its switches replaced by plain ice (the tests use it to prove a switch is needed). */
export const withoutSwitches = (rows: readonly string[]) => rows.map(r => r.replace(/o/g, '.'));
