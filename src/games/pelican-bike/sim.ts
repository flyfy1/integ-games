import { buildRows, LEVELS, ROWS, stormPar } from './levels';
import { MAXST, PH, PW, T, W, WATER_Y } from './theme';
import type { Checkpoint, Crumble, Enemy, Goal, Gust, Item, Mover, Pool, Spring, Vent } from './types';

/** Headless, deterministic simulation of one stage. No DOM, no audio, no randomness: the game shell and the tests both drive it. */

export const STEP = 1 / 120;
export const PICKUP_R = 38;
export const DEAD_TIME = 0.8;
const BUCKET = 160;
/** Tide pools and gust lanes share one cycle, so a stage's rhythm is easy to learn (and to search). */
export const CYCLE = 4.8;
/** How high rising air reaches above a vent, and the highest it can carry anyone. */
export const UPDRAFT_H = 300;
const UPDRAFT_CEIL = 70;
/** Sideways drift from a full gust: on the ground, in the air, and gliding (wings out catch the most). */
const GUST_DRIFT = [130, 200, 285];
/** A pursuer starts this far behind the spawn point and waits this long before it moves. */
export const CHASE_GAP = 420;
export const CHASE_GRACE = 1.2;

/** Fish in a row (each within 2.2 s of the last) that fill the pouch. */
export const POUCH_FISH = 4;
const BURST_VY = -600, DIVE_VY = 900, DIVE_STOMP_VY = -620, CANNON_VY = -1050;
/** After a dive hits the ground, this long before the next hop (a press in between is kept, not lost). */
const DIVE_LOCK = 0.12;

/** `dive`: a press of a dive button of its own (touch), set for one step. Keyboards and pads dive with a fresh `down` in the air. */
export type Input = { left: boolean; right: boolean; down: boolean; jump: boolean; turbo: boolean; jumpPressed: boolean; dive?: boolean };
export const noInput = (): Input => ({ left: false, right: false, down: false, jump: false, turbo: false, jumpPressed: false });

export type SimEventKind = 'jump' | 'flap' | 'land' | 'fish' | 'star' | 'stomp' | 'crate' | 'spring' | 'hurt' | 'die' | 'check' | 'oneup' | 'crumble' | 'jelly' | 'clear' | 'respawn' | 'creak' | 'pouch' | 'burst' | 'dive' | 'thud';
export type SimEvent = { k: SimEventKind; x: number; y: number; n?: number; s?: string };

export type Player = {
  x: number; y: number; vx: number; vy: number; dir: number;
  ground: boolean; coyote: number; jbuf: number; jumps: number; cut: boolean;
  stamina: number; gliding: boolean; turbo: boolean;
  hp: number; maxHp: number; inv: number; hurtT: number; dead: boolean; deadT: number;
  wheel: number; pedal: number; tilt: number; pouch: number; flap: number; sx: number; sy: number;
  streak: number; streakT: number; riding: number;
  /** The pouch is full: one more jump, after the flap, is waiting. */
  burst: boolean;
  diving: boolean; diveLock: number;
  /** `down` as it was last step, to tell a fresh press. */
  wasDown: boolean;
};

export type Sim = {
  lv: number; storm: boolean; par: number;
  /** Which of the two later moves work on this ride. */
  canDive: boolean; canBurst: boolean;
  grid: string[][]; cols: number; worldW: number;
  items: Item[]; itemBuckets: number[][]; enemies: Enemy[]; enemySpawn: Enemy[]; movers: Mover[]; crumbles: Crumble[]; springs: Spring[]; checks: Checkpoint[]; goal: Goal;
  vents: Vent[]; pools: Pool[]; gusts: Gust[];
  /** Chase finale: the pursuer's speed (0 when there is none) and where and when it last set off. */
  chaseSpeed: number; chaseX0: number; chaseT0: number; chaseKind: 'wave' | 'gull' | '';
  P: Player;
  spawnX: number; spawnY: number;
  time: number; fishGot: number; fishTot: number; starGot: number; starTot: number;
  deaths: number; hits: number; score: number; cleared: boolean; timeBonus: number;
  events: SimEvent[];
};

function clamp(v: number, a: number, b: number) { return v < a ? a : v > b ? b : v; }
function lerp(a: number, b: number, t: number) { return a + (b - a) * t; }
function overlap(ax: number, ay: number, aw: number, ah: number, bx: number, by: number, bw: number, bh: number) {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

function newPlayer(): Player {
  return {
    x: 80, y: 300, vx: 0, vy: 0, dir: 1, ground: false, coyote: 0, jbuf: 0, jumps: 0, cut: false,
    stamina: MAXST, gliding: false, turbo: false, hp: 3, maxHp: 3, inv: 0, hurtT: 0, dead: false, deadT: 0,
    wheel: 0, pedal: 0, tilt: 0, pouch: 0, flap: 0, sx: 1, sy: 1, streak: 0, streakT: 0, riding: -1,
    burst: false, diving: false, diveLock: 0, wasDown: true
  };
}

/** `dive`: the rider has learned it (off unless asked for). `burst: false` rides without the pouch, to prove no stage needs it. */
export type SimOptions = { storm?: boolean; dive?: boolean; burst?: boolean };
/** Storm remixes: faster enemies, platforms and pursuers, stronger gusts, quicker jellyfish. */
const STORM = { enemy: 1.3, mover: 1.2, jellyWait: 1.0, chase: 1.08, gust: 1.15 };

/** How full a tide pool is (0..1) at time `t`: low for 30% of the cycle, rising for 20%, full for 30%, ebbing for 20%. */
export function tideFill(ph: number, t: number): number {
  const u = ((t / CYCLE + ph) % 1 + 1) % 1;
  const ease = (x: number) => x * x * (3 - 2 * x);
  return u < 0.3 ? 0 : u < 0.5 ? ease((u - 0.3) / 0.2) : u < 0.8 ? 1 : ease((1 - u) / 0.2);
}
/** Water level of a tide pool at time `t`: low (floor showing) at the start of its cycle, brim-full half a cycle later. */
export function poolLevel(p: Pool, t: number): number {
  return p.lo + (p.hi - p.lo) * tideFill(p.ph, t);
}
/** Strength of a gust lane at time `t`, 0..1: on for the first ~45% of its cycle, with short ramps. */
export function gustPower(g: Gust, t: number): number {
  const u = ((t / CYCLE + g.ph) % 1 + 1) % 1;
  return u < 0.06 ? u / 0.06 : u < 0.4 ? 1 : u < 0.46 ? (0.46 - u) / 0.06 : 0;
}
/** True for the last stretch before a gust lane starts blowing, so it can be shown coming. */
export function gustWarning(g: Gust, t: number): boolean {
  const u = ((t / CYCLE + g.ph) % 1 + 1) % 1;
  return u > 0.8;
}
/** Left edge of the pursuer, or -Infinity when the stage has none. */
export function chaseX(s: Sim): number {
  if (!s.chaseSpeed) return -Infinity;
  return s.chaseX0 + s.chaseSpeed * Math.max(0, s.time - s.chaseT0 - CHASE_GRACE);
}

export function createSim(lv: number, baseScore = 0, opts: SimOptions = {}): Sim {
  const rows = buildRows(lv);
  const cols = rows[0].length;
  const storm = !!opts.storm;
  const L = LEVELS[lv];
  const es = storm ? STORM.enemy : 1;
  const s: Sim = {
    lv, storm, canDive: !!opts.dive, canBurst: opts.burst !== false, par: storm ? stormPar(lv) : L.par, grid: Array.from({ length: ROWS }, () => new Array<string>(cols).fill('.')), cols, worldW: cols * T,
    items: [], itemBuckets: [], enemies: [], enemySpawn: [], movers: [], crumbles: [], springs: [], checks: [], goal: { x: cols * T - 200, y: 440 },
    vents: [], pools: [], gusts: [],
    chaseSpeed: L.chase ? Math.round(L.chase.speed * (storm ? STORM.chase : 1)) : 0, chaseX0: 0, chaseT0: 0, chaseKind: L.chase?.kind ?? '',
    P: newPlayer(), spawnX: 80, spawnY: 300,
    time: 0, fishGot: 0, fishTot: 0, starGot: 0, starTot: 0, deaths: 0, hits: 0, score: baseScore, cleared: false, timeBonus: 0, events: []
  };
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < cols; c++) {
      const ch = rows[r][c], wx = c * T, wy = r * T;
      if (ch === '#' || ch === 'B' || ch === '=' || ch === '^') s.grid[r][c] = ch;
      else if (ch === 'x') { s.grid[r][c] = 'x'; s.crumbles.push({ r, c, x: wx, y: wy, state: 0, t: 0 }); }
      else if (ch === 'k') { s.grid[r][c] = 'k'; s.crumbles.push({ r, c, x: wx, y: wy, state: 0, t: 0, kind: 'pier' }); }
      else if (ch === 'u') {
        s.grid[r][c] = 'u';
        const prev = s.vents[s.vents.length - 1];
        if (prev && prev.y === wy && prev.x + prev.w === wx) prev.w += T;
        else s.vents.push({ x: wx, w: T, y: wy, top: Math.max(UPDRAFT_CEIL, wy - UPDRAFT_H) });
      }
      else if (ch === 'P') { s.spawnX = wx; s.spawnY = wy + T - PH; }
      else if (ch === 'o') { s.items.push({ type: 'fish', x: wx + 20, y: wy + 20, ph: (c + r) * 0.5, got: false }); s.fishTot++; }
      else if (ch === '*') { s.items.push({ type: 'star', x: wx + 20, y: wy + 20, ph: c * 0.3, got: false }); s.starTot++; }
      else if (ch === 'S') s.springs.push({ x: wx + 4, y: wy + 16, w: 32, h: 24, comp: 0 });
      else if (ch === 'C') s.checks.push({ x: wx + 8, y: wy - 24, w: 24, h: 64, active: false });
      else if (ch === 'F') s.goal = { x: wx + 20, y: wy + 40 };
      else if (ch === 'c') s.enemies.push({ type: 'crab', x: wx + 4, y: wy + 12, w: 32, h: 28, vx: -65 * es, vy: 0, dir: -1, dead: false, t: c });
      else if (ch === 'g') s.enemies.push({ type: 'gull', x: wx, y: wy, baseX: wx, baseY: wy, w: 36, h: 26, vx: -95 * es, vy: 0, dir: -1, dead: false, t: c * 0.7 });
      else if (ch === 'j') s.enemies.push({ type: 'jelly', x: wx + 5, y: WATER_Y + 6, baseY: wy - 70, w: 30, h: 34, vx: 0, vy: 0, dir: 1, state: 'wait', t: (c % 5) * 0.4, dead: false });
      else if (ch === 'h') s.movers.push({ x: wx, y: wy, ox: wx, oy: wy, w: 96, h: 18, dx: 180, dy: 0, sp: 1.5, t: 0, vx: 0, vy: 0 });
      else if (ch === 'v') s.movers.push({ x: wx, y: wy, ox: wx, oy: wy, w: 88, h: 18, dx: 0, dy: -165, sp: 1.6, t: 0, vx: 0, vy: 0 });
    }
  }
  // Tide pools: each run of columns holding 'w'/'W' is one pool, brim at its highest water cell, floor below its lowest.
  for (let c = 0; c < cols; c++) {
    let top = -1, bot = -1, opp = false;
    for (let r = 0; r < ROWS; r++) if (rows[r][c] === 'w' || rows[r][c] === 'W') { if (top < 0) top = r; bot = r; if (rows[r][c] === 'W') opp = true; }
    if (top < 0) continue;
    const last = s.pools[s.pools.length - 1];
    if (last && last.x1 === c * T) { last.x1 += T; last.hi = Math.min(last.hi, top * T); last.lo = Math.max(last.lo, Math.min((bot + 1) * T, WATER_Y + 6)); if (opp) last.ph = 0.5; }
    else s.pools.push({ x0: c * T, x1: (c + 1) * T, hi: top * T, lo: Math.min((bot + 1) * T, WATER_Y + 6), ph: opp ? 0.5 : 0 });
  }
  // Driftwood logs ride the pool they sit in.
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < cols; c++) {
    if (rows[r][c] !== 'l') continue;
    const pi = s.pools.findIndex((p) => c * T >= p.x0 && c * T < p.x1);
    const wx = c * T;
    s.movers.push({ x: wx, y: r * T, ox: wx, oy: r * T, w: 84, h: 16, dx: 26, dy: 0, sp: 1.1, t: c * 0.37, vx: 0, vy: 0, pool: pi < 0 ? undefined : pi });
  }
  // Gust lanes: each run of columns holding '>' or '<' (one direction per run). Lanes start calm.
  for (let c = 0; c < cols; c++) {
    let dir = 0;
    for (let r = 0; r < ROWS; r++) { if (rows[r][c] === '>') dir = 1; else if (rows[r][c] === '<') dir = -1; }
    if (!dir) continue;
    const last = s.gusts[s.gusts.length - 1];
    if (last && last.x1 === c * T && last.dir === dir) last.x1 += T;
    else s.gusts.push({ x0: c * T, x1: (c + 1) * T, dir, ph: 0.5 });
  }
  if (storm) for (const m of s.movers) m.sp *= STORM.mover;
  s.enemySpawn = s.enemies.map((e) => ({ ...e }));
  s.itemBuckets = Array.from({ length: Math.ceil(s.worldW / BUCKET) + 1 }, () => [] as number[]);
  s.items.forEach((it, i) => s.itemBuckets[Math.floor(it.x / BUCKET)].push(i));
  placePlayer(s);
  s.P.inv = 0;
  s.chaseX0 = s.spawnX - CHASE_GAP; s.chaseT0 = 0;
  for (const m of s.movers) placeMover(s, m);
  return s;
}

function placeMover(s: Sim, m: Mover) {
  if (m.pool !== undefined) {
    m.x = m.ox + Math.sin(m.t) * m.dx;
    m.y = poolLevel(s.pools[m.pool], s.time) - 8;
  }
}

function placePlayer(s: Sim) {
  const hp = s.P.maxHp;
  s.P = newPlayer();
  s.P.maxHp = hp; s.P.hp = hp;
  s.P.x = s.spawnX; s.P.y = s.spawnY; s.P.inv = 1;
}

/** Back to the last checkpoint. Collected fish and stars stay collected; enemies and crumbling blocks come back. */
export function respawn(s: Sim) {
  s.enemies = s.enemySpawn.map((e) => ({ ...e }));
  s.crumbles = s.crumbles.map((cr) => (cr.state === 0 ? cr : { ...cr, state: 0, t: 0 }));
  for (const cr of s.crumbles) setCell(s, cr.r, cr.c, cr.kind === 'pier' ? 'k' : 'x');
  placePlayer(s);
  // The pursuer sets off again from behind the checkpoint, after the same grace.
  s.chaseX0 = s.spawnX - CHASE_GAP; s.chaseT0 = s.time;
  s.events.push({ k: 'respawn', x: s.P.x, y: s.P.y });
}

/**
 * Cheap copy for look-ahead search. Tiles, items, checkpoints and anything at rest are shared and copied only when
 * they change. Far-off enemies are shared too, so step a clone for a fraction of a second at most before cloning again.
 */
export function cloneSim(s: Sim): Sim {
  const px = s.P.x;
  return {
    ...s,
    grid: s.grid.slice(), items: s.items.slice(), checks: s.checks.slice(),
    enemies: s.enemies.map((e) => (e.type !== 'jelly' && !e.dead && Math.abs(e.x - px) > W * 1.1 + 160 ? e : { ...e })),
    movers: s.movers.map((m) => ({ ...m })),
    crumbles: s.crumbles.map((c) => (c.state === 0 ? c : { ...c })), springs: s.springs.map((c) => (c.comp === 0 ? c : { ...c })),
    P: { ...s.P }, events: []
  };
}

function setCell(s: Sim, r: number, c: number, ch: string) {
  if (s.grid[r][c] === ch) return;
  const row = s.grid[r].slice();
  row[c] = ch;
  s.grid[r] = row;
}

export const isSolidAt = (s: Sim, r: number, c: number) => {
  if (r < 0) return false;
  if (r >= ROWS || c < 0 || c >= s.cols) return c < 0 || c >= s.cols;
  const ch = s.grid[r][c];
  return ch === '#' || ch === 'B' || ch === 'x' || ch === 'u';
};
const isOneWay = (s: Sim, r: number, c: number) => r >= 0 && r < ROWS && c >= 0 && c < s.cols && (s.grid[r][c] === '=' || s.grid[r][c] === 'k');
const isSpike = (s: Sim, r: number, c: number) => r >= 0 && r < ROWS && c >= 0 && c < s.cols && s.grid[r][c] === '^';

/**
 * What is under the rider, looking down `reach` pixels from the feet: the first thing to land on. `ahead` looks at the
 * columns the rider will be over that many seconds from now.
 */
export function below(s: Sim, reach: number, ahead = 0): 'solid' | 'plank' | 'crate' | null {
  const x = s.P.x + s.P.vx * ahead, bottom = s.P.y + PH;
  const c0 = Math.floor((x + 5) / T), c1 = Math.floor((x + PW - 5) / T);
  for (let r = Math.max(0, Math.ceil((bottom - 10) / T)); r < ROWS && r * T <= bottom + reach; r++) {
    let plank = false, crate = false;
    for (let c = c0; c <= c1; c++) {
      if (s.grid[r]?.[c] === 'B') crate = true;
      else if (isSolidAt(s, r, c)) return 'solid';
      else if (isOneWay(s, r, c)) plank = true;
    }
    if (crate) return 'crate';
    if (plank) return 'plank';
  }
  return null;
}
/** Falling, and about to touch down soon enough that a press now is the next hop (the jump buffer), not a third jump. */
function landsSoon(s: Sim): boolean {
  const vy = s.P.vy, t = 0.12;
  if (vy <= 0) return false;
  // The button is down, so with any energy left the wings are out and the fall is slow.
  const reach = s.P.stamina > 0 ? Math.min(vy, 125) * t : vy * t + 690 * t * t;
  const bottom = s.P.y + PH, x = s.P.x;
  if (s.movers.some((m) => x + PW - 4 > m.x && x + 4 < m.x + m.w && bottom <= m.y + 12 && bottom + reach >= m.y)) return true;
  return !!below(s, reach) && !!below(s, reach, t);
}
/** Can this press of jump still be a flap? */
export const canFlap = (P: Player) => P.jumps < 2 && P.stamina >= 0.22;

function addScore(s: Sim, pts: number) { s.score += pts; }

function kill(s: Sim, reason: string) {
  const P = s.P;
  if (P.dead) return;
  P.burst = false; P.diving = false;
  P.dead = true; P.deadT = DEAD_TIME; P.vy = -440; P.vx = 0; P.hp = 0;
  s.deaths++;
  s.events.push({ k: 'die', x: P.x + PW / 2, y: reason === 'water' ? WATER_Y : P.y + PH / 2, s: reason });
}

function hurt(s: Sim, reason: string) {
  const P = s.P;
  if (P.inv > 0 || P.dead) return;
  P.hp--; P.streak = 0; P.pouch = 0.4; P.burst = false; P.diving = false; s.hits++;
  if (P.hp <= 0) { kill(s, reason); return; }
  s.events.push({ k: 'hurt', x: P.x + PW / 2, y: P.y + 18, s: reason });
  P.inv = 1.5; P.hurtT = 0.25; P.cut = false;
  P.vy = -370; P.vx = -P.dir * 200; P.ground = false;
}

/**
 * A rickety pier gives way from where it was touched, plank by plank in both directions, fast enough that stopping
 * on it is a swim and slow enough that pedalling on keeps you dry.
 */
function triggerPier(s: Sim, r: number, c: number) {
  let c0 = c, c1 = c;
  while (c0 > 0 && s.grid[r][c0 - 1] === 'k') c0--;
  while (c1 < s.cols - 1 && s.grid[r][c1 + 1] === 'k') c1++;
  let fresh = false;
  for (let i = 0; i < s.crumbles.length; i++) {
    const cr = s.crumbles[i];
    if (cr.kind !== 'pier' || cr.r !== r || cr.c < c0 || cr.c > c1 || cr.state !== 0) continue;
    s.crumbles[i] = { ...cr, state: 1, t: 0.5 + Math.abs(cr.c - c) * 0.16 };
    fresh = true;
  }
  if (fresh) s.events.push({ k: 'creak', x: c * T + 20, y: r * T });
}

/** Advance one fixed step. `inp.jumpPressed` is consumed by the caller (set it for exactly one step per press). */
export function stepSim(s: Sim, inp: Input, dt: number = STEP) {
  if (s.cleared) return;
  const P = s.P;
  s.time += dt;

  for (const m of s.movers) {
    m.t += dt * m.sp;
    const nx = m.ox + Math.sin(m.t) * m.dx;
    const ny = m.pool !== undefined ? poolLevel(s.pools[m.pool], s.time) - 8 : m.oy + (1 - Math.cos(m.t)) * 0.5 * m.dy;
    m.vx = (nx - m.x) / dt; m.vy = (ny - m.y) / dt;
    m.x = nx; m.y = ny;
  }

  for (const cr of s.crumbles) {
    if (cr.state === 0) continue;
    if (cr.state === 1) {
      cr.t -= dt;
      if (cr.t <= 0) { cr.state = 2; cr.t = cr.kind === 'pier' ? 4.2 : 3.2; setCell(s, cr.r, cr.c, '.'); s.events.push({ k: 'crumble', x: cr.x + 20, y: cr.y + 20, s: cr.kind }); }
    } else if (cr.state === 2) {
      cr.t -= dt;
      if (cr.t <= 0 && !overlap(P.x, P.y, PW, PH, cr.x, cr.y, T, T)) { cr.state = 0; setCell(s, cr.r, cr.c, cr.kind === 'pier' ? 'k' : 'x'); }
    }
  }
  for (const sp of s.springs) if (sp.comp > 0) sp.comp = Math.max(0, sp.comp - dt * 3.5);

  if (P.dead) {
    P.vy += 1100 * dt; P.y += P.vy * dt; P.tilt += 7 * dt;
    P.deadT -= dt;
    if (P.deadT <= 0) respawn(s);
    return;
  }

  if (P.inv > 0) P.inv = Math.max(0, P.inv - dt);
  if (P.hurtT > 0) P.hurtT = Math.max(0, P.hurtT - dt);
  if (P.pouch > 0) P.pouch = Math.max(0, P.pouch - dt * 2.4);
  if (P.streakT > 0) { P.streakT -= dt; if (P.streakT <= 0) P.streak = 0; }
  P.sx = lerp(P.sx, 1, dt * 12); P.sy = lerp(P.sy, 1, dt * 12);

  const ride = P.riding >= 0 ? s.movers[P.riding] : null;
  if (ride) { P.x += ride.vx * dt; P.y += ride.vy * dt; }

  const inDir = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
  if (inDir !== 0 && P.hurtT <= 0) P.dir = inDir;

  P.turbo = inp.turbo && P.stamina > 0.08 && inDir !== 0 && P.hurtT <= 0;
  if (P.turbo) P.stamina = Math.max(0, P.stamina - dt * 0.55);
  const maxSpd = P.turbo ? 435 : 300;
  const accel = P.ground ? 1650 : 1050;
  const fric = P.ground ? 1350 : 260;

  if (P.hurtT <= 0) {
    if (inDir !== 0) {
      if (P.vx * inDir < 0) P.vx += inDir * accel * 1.65 * dt;
      else if (Math.abs(P.vx) <= maxSpd) P.vx = clamp(P.vx + inDir * accel * dt, -maxSpd, maxSpd);
      else P.vx -= Math.sign(P.vx) * Math.min(Math.abs(P.vx) - maxSpd, 700 * dt); // ease out of a sprint instead of snapping
    } else if (Math.abs(P.vx) <= fric * dt) P.vx = 0;
    else P.vx -= Math.sign(P.vx) * fric * dt;
  }

  if (P.ground) {
    P.coyote = 0.11; P.jumps = 0;
    if (!P.turbo) P.stamina = Math.min(MAXST, P.stamina + dt * 0.95);
  } else P.coyote = Math.max(0, P.coyote - dt);

  if (inp.jumpPressed) P.jbuf = 0.13;
  else P.jbuf = Math.max(0, P.jbuf - dt);
  if (P.diveLock > 0) P.diveLock = Math.max(0, P.diveLock - dt);

  if (P.jbuf > 0 && P.diveLock <= 0) {
    if (inp.down && P.ground) {
      const br = Math.floor((P.y + PH + 2) / T);
      const c0 = Math.floor((P.x + 4) / T), c1 = Math.floor((P.x + PW - 4) / T);
      if ((isOneWay(s, br, c0) || isOneWay(s, br, c1)) && !isSolidAt(s, br, c0) && !isSolidAt(s, br, c1)) { P.y += 12; P.ground = false; P.coyote = 0; P.jbuf = 0; }
    }
    if (P.jbuf > 0 && P.coyote > 0) {
      P.vy = -515; P.ground = false; P.coyote = 0; P.jbuf = 0; P.jumps = 1; P.riding = -1; P.cut = true;
      P.sx = 0.8; P.sy = 1.24;
      s.events.push({ k: 'jump', x: P.x + PW / 2, y: P.y + PH });
    } else if (P.jbuf > 0 && canFlap(P)) {
      P.diving = false;
      P.vy = -455; P.jumps = 2; P.jbuf = 0; P.stamina = Math.max(0, P.stamina - 0.28); P.cut = true;
      P.sx = 1.22; P.sy = 0.82; P.flap = 1;
      s.events.push({ k: 'flap', x: P.x + PW / 2, y: P.y + PH - 10 });
    } else if (P.jbuf > 0 && inp.jumpPressed && P.burst && !P.ground && !landsSoon(s)) {
      // The full pouch only ever takes a press that would have done nothing, so every older ride stays exactly the same.
      P.vy = BURST_VY; P.burst = false; P.diving = false; P.jbuf = 0; P.cut = false; P.riding = -1;
      P.sx = 0.72; P.sy = 1.36; P.flap = 1; P.pouch = 0.2;
      s.events.push({ k: 'burst', x: P.x + PW / 2, y: P.y + PH - 6 });
    }
  }

  // Dive: a press of down made after leaving the ground (one carried up from the ground never counts). Down with jump
  // held is how a rider slips through planks, so above planks it stays just that.
  const freshDown = inp.down && !P.wasDown;
  P.wasDown = inp.down;
  if (s.canDive && !P.ground && P.coyote <= 0 && !P.diving && P.hurtT <= 0 && (inp.dive || (freshDown && (!inp.jump || below(s, 600) !== 'plank')))) {
    P.diving = true; P.vx *= 0.5; P.cut = false; P.jbuf = 0; P.sx = 0.82; P.sy = 1.2;
    s.events.push({ k: 'dive', x: P.x + PW / 2, y: P.y + PH / 2 });
  }
  // Variable jump height: letting go early trims a hop, but never a spring launch, a stomp bounce or a knock-back.
  if (P.cut && !inp.jump && P.vy < -200) { P.vy *= 0.45; P.cut = false; }
  if (P.vy >= 0) P.cut = false;

  P.gliding = !P.diving && !P.ground && P.vy > 0 && inp.jump && P.stamina > 0;
  if (P.diving) { P.vy = DIVE_VY; P.flap = 0; }
  else if (P.gliding) {
    P.stamina = Math.max(0, P.stamina - dt * 0.42);
    P.vy = Math.min(P.vy + 420 * dt, 125);
    P.flap += dt * 16;
  } else {
    P.vy = Math.min(P.vy + 1380 * dt, 780);
    if (P.flap > 0 && P.flap <= 1) P.flap = Math.max(0, P.flap - dt * 2.5); else if (P.flap > 1) P.flap = 0;
  }

  // Rising air: holding the button rides it up (and rests the wings); letting go only softens the fall.
  if (!P.ground && !P.diving) {
    const cx = P.x + PW / 2, cy = P.y + PH / 2;
    for (const v of s.vents) {
      if (cx < v.x - 6 || cx > v.x + v.w + 6 || cy > v.y || cy < v.top - 30) continue;
      const k = clamp((cy - v.top) / 60, 0, 1);
      if (inp.jump) {
        P.vy = Math.max(Math.min(P.vy, -340 * k), P.vy - 3000 * k * dt);
        P.stamina = Math.min(MAXST, P.stamina + dt * 0.6);
        P.gliding = true; P.flap += dt * 10;
      } else P.vy -= 900 * k * dt;
      break;
    }
  }

  // Gust lanes push sideways like a moving floor, so the shove is the same whatever you press.
  let drift = 0;
  for (const g of s.gusts) {
    const cx = P.x + PW / 2;
    if (cx < g.x0 || cx >= g.x1) continue;
    const pw = gustPower(g, s.time);
    if (pw > 0) drift = g.dir * pw * GUST_DRIFT[P.ground ? 0 : P.gliding ? 2 : 1] * (s.storm ? STORM.gust : 1);
    break;
  }

  P.x += P.vx * dt + drift * dt;
  if (P.x < 0) { P.x = 0; P.vx = 0; }
  const rTop = Math.floor((P.y + 4) / T), rBot = Math.floor((P.y + PH - 4) / T);
  if (P.vx > 0 || (ride && ride.vx > 0) || drift > 0) {
    const cRight = Math.floor((P.x + PW) / T);
    for (let r = rTop; r <= rBot; r++) if (isSolidAt(s, r, cRight)) { P.x = cRight * T - PW; P.vx = Math.min(0, P.vx); break; }
  }
  if (P.vx < 0 || (ride && ride.vx < 0) || drift < 0) {
    const cLeft = Math.floor(P.x / T);
    for (let r = rTop; r <= rBot; r++) if (isSolidAt(s, r, cLeft)) { P.x = (cLeft + 1) * T; P.vx = Math.max(0, P.vx); break; }
  }

  const prevBottom = P.y + PH;
  const wasGround = P.ground;
  const fallV = P.vy;
  P.y += P.vy * dt;
  P.ground = false; P.riding = -1;

  const cL = Math.floor((P.x + 5) / T), cR = Math.floor((P.x + PW - 5) / T);
  if (P.vy >= 0) {
    const rB = Math.floor((P.y + PH) / T);
    if (P.diving) for (let c = cL; c <= cR; c++) if (s.grid[rB]?.[c] === 'B') {
      setCell(s, rB, c, '.'); addScore(s, 50);
      s.events.push({ k: 'crate', x: c * T + 20, y: rB * T + 20, n: 50, s: 'dive' });
    }
    for (let c = cL; c <= cR; c++) {
      if (isSolidAt(s, rB, c) || (isOneWay(s, rB, c) && prevBottom <= rB * T + 10 && (P.diving || !(inp.down && inp.jump)))) {
        P.y = rB * T - PH; P.vy = 0; P.ground = true;
        const tile = s.grid[rB]?.[c];
        if (tile === 'x') for (let i = 0; i < s.crumbles.length; i++) { const cr = s.crumbles[i]; if (cr.r === rB && cr.c === c && cr.state === 0) s.crumbles[i] = { ...cr, state: 1, t: 0.42 }; }
        else if (tile === 'k') triggerPier(s, rB, c);
      }
    }
    for (let i = 0; i < s.movers.length; i++) {
      const m = s.movers[i];
      if (P.x + PW - 4 > m.x && P.x + 4 < m.x + m.w && prevBottom <= m.y + 12 + Math.max(0, m.vy * dt) && P.y + PH >= m.y && P.y + PH <= m.y + m.h + 14) {
        P.y = m.y - PH; P.vy = 0; P.ground = true; P.riding = i;
        break;
      }
    }
    if (P.ground && P.diving) {
      P.diving = false; P.diveLock = DIVE_LOCK; P.sx = 1.34; P.sy = 0.66; P.tilt = 0;
      s.events.push({ k: 'thud', x: P.x + PW / 2, y: P.y + PH });
    } else if (P.ground && !wasGround && fallV > 160) {
      P.sx = 1.18; P.sy = 0.84;
      s.events.push({ k: 'land', x: P.x + PW / 2, y: P.y + PH });
    }
  } else {
    const rT = Math.floor(P.y / T);
    for (let c = cL; c <= cR; c++) {
      if (isSolidAt(s, rT, c)) {
        P.y = (rT + 1) * T; P.vy = 0;
        if (s.grid[rT]?.[c] === 'B') {
          setCell(s, rT, c, '.'); addScore(s, 50);
          s.events.push({ k: 'crate', x: c * T + 20, y: rT * T + 20, n: 50 });
        }
        break;
      }
    }
  }

  P.wheel += P.vx * dt * 0.095;
  P.pedal += P.vx * dt * 0.055;
  const targetTilt = P.diving ? P.dir * 1.05 : P.ground ? (P.turbo ? P.dir * 0.14 : 0) : clamp(P.vy * 0.0007 * P.dir, -0.38, 0.38);
  P.tilt = lerp(P.tilt, targetTilt, dt * (P.diving ? 26 : 10));

  if (P.y + PH > WATER_Y + 14) { kill(s, 'water'); return; }
  {
    const cx = P.x + PW / 2;
    for (const pool of s.pools) if (cx >= pool.x0 && cx < pool.x1 && P.y + PH > poolLevel(pool, s.time) + 14) { kill(s, 'water'); return; }
  }
  if (s.chaseSpeed && P.x < chaseX(s)) { kill(s, s.chaseKind); return; }
  // Urchins only sting inside their drawn body, not across the whole tile.
  const sr0 = Math.floor((P.y + 10) / T), sr1 = Math.floor((P.y + PH - 4) / T);
  const sc0 = Math.floor((P.x + 6) / T), sc1 = Math.floor((P.x + PW - 6) / T);
  for (let r = sr0; r <= sr1; r++) for (let c = sc0; c <= sc1; c++) {
    if (isSpike(s, r, c) && overlap(P.x + 4, P.y + 6, PW - 8, PH - 6, c * T + 6, r * T + 12, T - 12, T - 12)) hurt(s, 'spike');
  }
  if (P.dead) return;

  for (let i = 0; i < s.springs.length; i++) {
    let sp = s.springs[i];
    if (overlap(P.x, P.y, PW, PH, sp.x, sp.y, sp.w, sp.h) && P.vy >= -50) {
      sp = s.springs[i] = { ...sp };
      const cannon = P.diving;
      P.vy = cannon ? CANNON_VY : -790; P.diving = false; P.ground = false; P.coyote = 0; P.jumps = 1; P.stamina = MAXST; P.cut = false; P.riding = -1;
      P.sx = cannon ? 0.62 : 0.72; P.sy = cannon ? 1.5 : 1.35; sp.comp = cannon ? 1.6 : 1;
      s.events.push({ k: 'spring', x: sp.x + 16, y: sp.y + 8, s: cannon ? 'cannon' : '' });
    }
  }

  for (let i = 0; i < s.checks.length; i++) {
    let ck = s.checks[i];
    if (!ck.active && overlap(P.x, P.y, PW, PH, ck.x, ck.y, ck.w, ck.h)) {
      ck = s.checks[i] = { ...ck, active: true }; s.spawnX = ck.x - 6; s.spawnY = ck.y + ck.h - PH;
      P.hp = P.maxHp; P.stamina = MAXST;
      s.events.push({ k: 'check', x: ck.x + 12, y: ck.y });
    }
  }

  const b0 = Math.max(0, Math.floor((P.x - PICKUP_R) / BUCKET)), b1 = Math.min(s.itemBuckets.length - 1, Math.floor((P.x + PW + PICKUP_R) / BUCKET));
  for (let b = b0; b <= b1; b++) for (const i of s.itemBuckets[b]) {
    const it = s.items[i];
    if (it.got) continue;
    const dx = (P.x + PW / 2) - it.x, dy = (P.y + PH / 2) - it.y;
    if (dx * dx + dy * dy < PICKUP_R * PICKUP_R) {
      s.items[i] = { ...it, got: true }; P.pouch = 1;
      if (it.type === 'fish') {
        s.fishGot++; P.streak++; P.streakT = 2.2;
        P.stamina = Math.min(MAXST, P.stamina + 0.22);
        const mult = Math.min(4, 1 + Math.floor(P.streak / 5));
        addScore(s, 100 * mult);
        s.events.push({ k: 'fish', x: it.x, y: it.y, n: 100 * mult, s: mult > 1 ? `x${mult}` : '' });
        if (s.canBurst && P.streak % POUCH_FISH === 0 && !P.burst) { P.burst = true; s.events.push({ k: 'pouch', x: P.x + PW / 2, y: P.y + 10 }); }
        if (s.fishGot % 25 === 0 && P.hp < P.maxHp) { P.hp++; s.events.push({ k: 'oneup', x: P.x + PW / 2, y: P.y - 16 }); }
      } else {
        s.starGot++; P.stamina = MAXST;
        addScore(s, 500);
        s.events.push({ k: 'star', x: it.x, y: it.y, n: 500 });
      }
    }
  }

  for (const e of s.enemies) {
    if (e.dead) { if (e.y < 700) { e.y += e.vy * dt; e.vy += 980 * dt; } continue; }
    if (Math.abs(e.x - P.x) > W * 1.1) continue;
    e.t += dt;
    if (e.type === 'crab') {
      e.x += e.vx * dt;
      const fc = Math.floor((e.x + (e.vx > 0 ? e.w + 2 : -2)) / T);
      const fr = Math.floor((e.y + e.h / 2) / T);
      const gr = Math.floor((e.y + e.h + 4) / T);
      if (isSolidAt(s, fr, fc) || isSpike(s, fr, fc) || (!isSolidAt(s, gr, fc) && !isOneWay(s, gr, fc))) { e.vx = -e.vx; e.dir = Math.sign(e.vx); }
    } else if (e.type === 'gull') {
      e.x += e.vx * dt;
      if (Math.abs(e.x - (e.baseX ?? e.x)) > 150) { e.vx = -e.vx; e.dir = Math.sign(e.vx); }
      e.y = (e.baseY ?? e.y) + Math.sin(e.t * 3.4) * 26;
    } else if (e.type === 'jelly') {
      if (e.state === 'wait') {
        e.y = WATER_Y + 6;
        if (e.t > (s.storm ? STORM.jellyWait : 1.35)) { e.state = 'jump'; e.vy = -590; s.events.push({ k: 'jelly', x: e.x + e.w / 2, y: WATER_Y }); }
      } else {
        e.y += e.vy * dt; e.vy += 680 * dt;
        if (e.y >= WATER_Y + 6 && e.vy > 0) { e.state = 'wait'; e.t = 0; }
      }
    }

    if (overlap(P.x + 4, P.y + 4, PW - 8, PH - 6, e.x + 2, e.y + 2, e.w - 4, e.h - 4)) {
      const stomp = P.vy > 40 && (P.y + PH - P.vy * dt) <= e.y + 20 && e.type !== 'jelly';
      if (stomp) {
        e.dead = true; e.vy = -220;
        P.vy = P.diving ? DIVE_STOMP_VY : inp.jump ? -510 : -390; P.diving = false; P.jumps = 1; P.cut = false; P.stamina = Math.min(MAXST, P.stamina + 0.35);
        P.sx = 1.2; P.sy = 0.8;
        addScore(s, 200);
        s.events.push({ k: 'stomp', x: e.x + e.w / 2, y: e.y + e.h / 2, n: 200 });
      } else hurt(s, e.type);
    }
  }
  if (P.dead) return;

  // Reaching the lighthouse counts at any height: a rider who glides over the top has still arrived.
  if (P.x + PW / 2 > s.goal.x - 36) {
    s.timeBonus = Math.max(0, Math.round((s.par - s.time) * 20));
    addScore(s, 1000 + s.timeBonus);
    s.cleared = true;
    s.events.push({ k: 'clear', x: s.goal.x, y: s.goal.y - 60, n: 1000 + s.timeBonus });
  }
}

/** Medals for a finished stage: bit 0 beat the par time, bit 1 all three stars, bit 2 at least 90% of the fish. */
export function medalsFor(s: { lv: number; time: number; starGot: number; starTot: number; fishGot: number; fishTot: number; par?: number }): number {
  return (s.time <= (s.par ?? LEVELS[s.lv].par) ? 1 : 0) | (s.starTot > 0 && s.starGot >= s.starTot ? 2 : 0) | (s.fishGot >= Math.ceil(s.fishTot * 0.9) ? 4 : 0);
}

export type StageBest = { time: number; fish: number; stars: number; medals: number };
/** Merge a finished run into the stored best for its stage. Medals accumulate; time, fish and stars keep their best. */
export function mergeBest(prev: StageBest | null | undefined, run: StageBest): StageBest {
  if (!prev) return { ...run };
  return { time: Math.min(prev.time, run.time), fish: Math.max(prev.fish, run.fish), stars: Math.max(prev.stars, run.stars), medals: prev.medals | run.medals };
}
