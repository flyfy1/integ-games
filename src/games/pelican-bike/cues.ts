import type { GameStorage } from '../../core/game-types';
import type { Book } from './save';
import { below, canFlap, isSolidAt, type Sim } from './sim';
import { PH, PW, ROWS, T } from './theme';

/**
 * The moves, taught one at a time out on the road: a picture of the button over the pelican's head when the move would
 * help, gone for good once it has been done. What has been done is kept on this device only (`cues`); losing it costs
 * nothing but seeing a picture once more.
 */
export const CUES_KEY = 'cues';
export type Move = 'ride' | 'jump' | 'flap' | 'glide' | 'sprint' | 'burst' | 'dive';
const MOVES: Move[] = ['ride', 'jump', 'flap', 'glide', 'sprint', 'burst', 'dive'];
/** What anyone who has finished a stage already knows: only the two new moves are left to show. */
const OLD_MOVES: Move[] = ['ride', 'jump', 'flap', 'glide', 'sprint'];

/** The dive is learned by reaching any lighthouse, so it follows from the save and nothing new is stored. */
export const hasRidden = (...books: Book[]) => books.some((b) => b.some(Boolean));

export function readCues(storage: GameStorage, ridden: boolean): Set<Move> {
  let raw: unknown = null;
  try { raw = storage.get<unknown>(CUES_KEY, null); } catch { /* unreadable: as if never stored */ }
  if (!Array.isArray(raw)) return new Set(ridden ? OLD_MOVES : []);
  return new Set(MOVES.filter((m) => (raw as unknown[]).includes(m)));
}

/** `press`: which press of the jump button this is (1 hop, 2 flap, 3 pouch), shown as dots over the key. */
export type Cue = { move: Move; press: 0 | 1 | 2 | 3 };

/** Something on the road ahead that wants a hop: a step or crate, a gap, an urchin, a crab. */
function obstacleAhead(s: Sim, reach = 170): boolean {
  const P = s.P, feet = Math.floor((P.y + PH - 4) / T);
  for (let c = Math.floor((P.x + PW) / T); c * T < P.x + PW + reach && c < s.cols; c++) {
    if (isSolidAt(s, feet, c) || s.grid[feet]?.[c] === '^') return true;
    if (!groundUnder(s, feet, c)) return true;
  }
  return s.enemies.some((e) => !e.dead && e.type === 'crab' && e.x > P.x && e.x < P.x + PW + reach && Math.abs(e.y - P.y) < 60);
}
const groundUnder = (s: Sim, feet: number, c: number) => feet + 1 < ROWS && (isSolidAt(s, feet + 1, c) || s.grid[feet + 1]?.[c] === '=');

/** Open, level road for the next six tiles. */
function clearRoad(s: Sim): boolean {
  const feet = Math.floor((s.P.y + PH - 4) / T), c0 = Math.floor((s.P.x + PW) / T);
  for (let c = c0; c < c0 + 6; c++) if (isSolidAt(s, feet, c) || isSolidAt(s, feet - 1, c) || s.grid[feet]?.[c] === '^' || !groundUnder(s, feet, c)) return false;
  return true;
}

/** A crate or an enemy just below (or just ahead and below), with something to land on. */
export function diveTarget(s: Sim): boolean {
  const P = s.P, bottom = P.y + PH;
  if (P.diving || !below(s, 600)) return false;
  for (const ahead of [0, 0.12, 0.24]) if (below(s, 260, ahead) === 'crate') return true;
  const cx = P.x + PW / 2 + P.vx * 0.12;
  return s.enemies.some((e) => !e.dead && e.type !== 'jelly' && e.y > bottom + 14 && e.y < bottom + 260 && Math.abs(e.x + e.w / 2 - cx) < 50);
}

/** The one picture to show now, or null. `fallT`: seconds spent falling so far. */
export function cueFor(s: Sim, done: ReadonlySet<Move>, fallT: number): Cue | null {
  const P = s.P;
  if (P.dead || P.diving || P.hurtT > 0 || s.cleared) return null;
  const air = !P.ground && P.coyote <= 0, spent = !canFlap(P);
  const pouch = P.burst && !done.has('burst');
  if (!done.has('ride') && !air) return { move: 'ride', press: 0 };
  if (air) {
    if (pouch && spent) return { move: 'burst', press: 3 };
    if (!done.has('flap') && !spent && P.vy > 0) return { move: 'flap', press: 2 };
    if (s.canDive && !done.has('dive') && diveTarget(s)) return { move: 'dive', press: 0 };
    if (pouch && !spent && done.has('flap')) return { move: 'burst', press: 2 };
    if (done.has('flap') && !done.has('glide') && spent && fallT > 0.25 && !below(s, 40)) return { move: 'glide', press: 0 };
    return null;
  }
  if (!done.has('jump') && obstacleAhead(s)) return { move: 'jump', press: 1 };
  if (pouch) return { move: 'burst', press: 1 };
  if (!done.has('sprint') && s.checks.some((c) => c.active) && clearRoad(s)) return { move: 'sprint', press: 0 };
  return null;
}

/* ---------- Pictures ---------- */

/** How the player last spoke to the game: decides whether a key cap, a touch button or a controller is drawn. */
export type Via = 'key' | 'touch' | 'pad';
type Ctx = CanvasRenderingContext2D;
const INK = '#1d3557';

function box(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
const disc = (ctx: Ctx, x: number, y: number, r: number) => { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); };
function lines(ctx: Ctx, col: string, w: number, ...paths: number[][]) {
  ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath();
  for (const p of paths) for (let i = 0; i < p.length; i += 2) if (i) ctx.lineTo(p[i], p[i + 1]); else ctx.moveTo(p[i], p[i + 1]);
  ctx.stroke();
}
function triangle(ctx: Ctx, col: string, x: number, y: number, r: number) {
  ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(x - r * 0.7, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x - r * 0.7, y + r); ctx.closePath(); ctx.fill();
}
function bolt(ctx: Ctx, col: string) {
  ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(3, -12); ctx.lineTo(-8, 2); ctx.lineTo(-1, 2); ctx.lineTo(-3, 12); ctx.lineTo(8, -3); ctx.lineTo(1, -3); ctx.closePath(); ctx.fill();
}

/** The button for a move, about 44 px tall, centred on 0,0. No letters: everything is drawn as shapes. */
export function drawButton(ctx: Ctx, move: Move, via: Via, gold: boolean, down: boolean) {
  const kind = move === 'flap' || move === 'glide' || move === 'burst' ? 'jump' : move;
  const face = gold ? '#ffd23f' : '#ffffff', lip = gold ? '#c98a00' : '#9fb0c4';
  const dy = down ? 4 : 0;
  if (via === 'pad') {
    ctx.fillStyle = 'rgba(20,34,66,0.92)'; box(ctx, -23, -23, 46, 46, 13); ctx.fill();
    ctx.strokeStyle = face; ctx.lineWidth = 2.5; box(ctx, -23, -23, 46, 46, 13); ctx.stroke();
    if (kind === 'ride' || kind === 'dive') {
      ctx.fillStyle = 'rgba(255,255,255,0.35)'; box(ctx, -15, -5, 30, 10, 3); ctx.fill(); box(ctx, -5, -15, 10, 30, 3); ctx.fill();
      ctx.fillStyle = '#ff9f1c'; if (kind === 'ride') box(ctx, 4, -6, 13, 12, 3); else box(ctx, -6, 4, 12, 13, 3); ctx.fill();
    } else for (const [x, y, on] of [[0, 11, kind === 'jump'], [11, 0, kind === 'sprint'], [0, -11, false], [-11, 0, false]] as const) {
      ctx.fillStyle = on ? (gold ? '#ffd23f' : '#ff9f1c') : 'rgba(255,255,255,0.3)'; disc(ctx, x, y, on ? (down ? 6 : 7.5) : 5); ctx.fill();
    }
    return;
  }
  if (via === 'touch') {
    if (kind === 'ride') {
      ctx.fillStyle = 'rgba(20,34,66,0.92)'; box(ctx, -33, -17, 66, 34, 17); ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5; box(ctx, -33, -17, 66, 34, 17); ctx.stroke();
      ctx.fillStyle = '#ff9f1c'; box(ctx, 1, -14, 29, 28, 13); ctx.fill();
      ctx.save(); ctx.scale(-1, 1); triangle(ctx, 'rgba(255,255,255,0.45)', 16, 0, 7); ctx.restore(); triangle(ctx, '#fff', 15, 0, 8);
      return;
    }
    ctx.fillStyle = kind === 'jump' ? (gold ? '#ffd23f' : '#ff9f1c') : 'rgba(20,34,66,0.92)'; disc(ctx, 0, 0, down ? 20 : 23); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; disc(ctx, 0, 0, down ? 20 : 23); ctx.stroke();
    if (kind === 'sprint') bolt(ctx, '#ffe66d');
    else arrowBar(ctx, kind === 'dive', gold ? INK : '#fff');
    return;
  }
  const w = kind === 'jump' || kind === 'sprint' ? 64 : 42;
  ctx.fillStyle = lip; box(ctx, -w / 2, -17, w, 40, 9); ctx.fill();
  ctx.fillStyle = face; box(ctx, -w / 2, -21 + dy, w, 37, 9); ctx.fill();
  ctx.strokeStyle = INK; ctx.lineWidth = 2; box(ctx, -w / 2, -21 + dy, w, 44 - dy, 9); ctx.stroke();
  ctx.save(); ctx.translate(0, -2 + dy);
  if (kind === 'jump') lines(ctx, INK, 4, [-17, -4, -17, 6, 17, 6, 17, -4]);
  else if (kind === 'sprint') { lines(ctx, INK, 3, [-16, -11, -26, 0, -20, 0, -20, 9, -12, 9, -12, 0, -6, 0, -16, -11]); ctx.translate(13, -1); bolt(ctx, '#f48c06'); }
  else if (kind === 'ride') lines(ctx, INK, 4.5, [-10, 0, 10, 0], [3, -8, 11, 0, 3, 8]);
  else lines(ctx, INK, 4.5, [0, -10, 0, 10], [-8, 3, 0, 11, 8, 3]);
  ctx.restore();
}
/** ⤒ and ⤓, as on the touch buttons. */
function arrowBar(ctx: Ctx, flip: boolean, col: string) {
  ctx.save(); if (flip) ctx.scale(1, -1);
  lines(ctx, col, 4, [-9, -12, 9, -12], [0, 12, 0, -5], [-7, 1, 0, -6, 7, 1]);
  ctx.restore();
}

/** The picture over the pelican: a floating button being pressed, with dots for "press again" or a ring for "hold". */
export function drawCue(ctx: Ctx, cue: Cue, via: Via, x: number, y: number, scale: number, gtime: number, still: boolean) {
  const gold = cue.move === 'burst', hold = cue.move === 'glide';
  const beat = (gtime * 1.6) % 1, down = still ? false : hold || beat < 0.32;
  ctx.save(); ctx.translate(x, y + (still ? 0 : Math.sin(gtime * 5) * 3)); ctx.scale(scale, scale);
  if (gold) {
    const r = 46 + (still ? 0 : Math.sin(gtime * 9) * 4), g = ctx.createRadialGradient(0, 0, 12, 0, 0, r);
    g.addColorStop(0, 'rgba(255,214,64,0.85)'); g.addColorStop(1, 'rgba(255,214,64,0)');
    ctx.fillStyle = g; disc(ctx, 0, 0, r); ctx.fill();
  }
  drawButton(ctx, cue.move, via, gold, down);
  if (hold) {
    const w = 56, k = still ? 1 : (gtime * 0.9) % 1;
    ctx.fillStyle = INK; box(ctx, -w / 2 - 2, 28, w + 4, 11, 5.5); ctx.fill();
    ctx.fillStyle = '#4cc9f0'; box(ctx, -w / 2, 30, Math.max(8, w * k), 7, 3.5); ctx.fill();
  }
  const dots = cue.move === 'flap' ? 2 : gold ? 3 : 0;
  for (let i = 0; i < dots; i++) {
    const on = i < cue.press - 1, now = i === cue.press - 1, dx = (i - (dots - 1) / 2) * 17;
    ctx.fillStyle = on || now ? (gold ? '#ffd23f' : '#ff9f1c') : '#ffffff';
    disc(ctx, dx, -35, now && !still ? 5.5 + Math.sin(gtime * 10) * 1.8 : 5); ctx.fill();
    ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.stroke();
  }
  ctx.restore();
}
