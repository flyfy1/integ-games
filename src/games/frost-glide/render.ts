import { DXY, type Dir, type Level, type PathCell, type Slide, type State } from './rules';

/**
 * Frost Glide renderer: the frozen lake on one transparent canvas (the aurora behind it is CSS). The sim state
 * changes the moment a move is made; the renderer plays each slide after it as a tween that accelerates into the
 * wall, and tells the shell (through `hooks`) when the orb sets off, crosses a tile that did something, and arrives,
 * so sounds land with the picture. Slides made faster than they can be shown wait in a short queue; a longer
 * backlog is skipped to its end, so input is never refused. With reduced motion every slide lands at once.
 */
export type Insets = { top: number; bottom: number; left: number; right: number };
export type Hooks = {
  /** The orb starts a slide of this many tiles. */
  depart(tiles: number): void;
  /** The orb crossed a shard or a switch. `held` is the number of shards now held; `opened` when that was the last one. */
  cell(cell: PathCell, held: number, opened: boolean): void;
  /** The orb stopped (against a block, or in the open gate when `win`). */
  arrive(dir: Dir, tiles: number, win: boolean): void;
};

type Seg = { fx: number; fy: number; tx: number; ty: number; path: PathCell[]; t0: number; dur: number; fired: number; started: boolean; win: boolean; dir: Dir; end: { m: number; g: number } };
type Part = { x: number; y: number; vx: number; vy: number; t0: number; life: number; c: string; s: number };
type Ring = { x: number; y: number; t0: number; c: string };

const RING_MS = 600, TRAIL_MS = 260, HINT_MS = 3200, MAX_QUEUE = 3, PAD = 8;
const TAU = Math.PI * 2;
const bits = (m: number) => { let n = 0; for (let b = m; b; b >>>= 1) n += b & 1; return n; };
/** Slide length in ms: the prototype's pacing (62 ms a tile, never under 120). */
export const slideMs = (tiles: number) => Math.max(120, 62 * tiles + 40);

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath(); g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

export function createRenderer(canvas: HTMLCanvasElement, reducedMotion: () => boolean, hooks: Hooks) {
  const ctx = canvas.getContext('2d');
  let W = 360, H = 560, ratio = 1, insets: Insets = { top: 0, bottom: 0, left: 0, right: 0 };
  let L: Level | null = null;
  let c = 40, ox = 0, oy = 0;
  /** What the picture shows: it trails the sim while a slide plays. */
  let vis = { m: 0, g: 0 }, px = 0, py = 0;
  let segs: Seg[] = [];
  let parts: Part[] = [], rings: Ring[] = [], trail: { x: number; y: number; t: number }[] = [];
  let hint: { d: Dir; t0: number } | null = null;
  const shake = { x: 0, y: 0 }, gateO = { A: 0, B: 1 };
  let busyUntil = 0, facing: Dir | null = null;

  function layout() {
    if (!L) return;
    const aw = W - insets.left - insets.right - PAD * 2, ah = H - insets.top - insets.bottom - PAD * 2;
    c = Math.max(16, Math.min(64, Math.floor(Math.min(aw / L.w, ah / L.h))));
    ox = Math.round(insets.left + PAD + (aw - c * L.w) / 2);
    oy = Math.round(insets.top + PAD + (ah - c * L.h) / 2);
  }

  function burst(x: number, y: number, col: string, n: number, speed: number, t0: number) {
    for (let i = 0; i < n; i++) { const a = Math.random() * TAU, v = speed * (0.3 + Math.random()); parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t0, life: 500 + Math.random() * 500, c: col, s: 0.05 + Math.random() * 0.05 }); }
  }

  function fire(cell: PathCell, now: number) {
    if (!L) return;
    const fx = !reducedMotion();
    let opened = false;
    if (cell.gem >= 0) {
      vis.m |= 1 << cell.gem; opened = vis.m === L.full;
      if (fx) {
        burst(cell.x + 0.5, cell.y + 0.5, '#7df9d0', 14, 2.6, now); rings.push({ x: cell.x + 0.5, y: cell.y + 0.5, t0: now, c: '125,249,208' });
        if (opened) rings.push({ x: L.ex + 0.5, y: L.ey + 0.5, t0: now + 150, c: '255,214,107' });
      }
    }
    if (cell.sw) { vis.g ^= 1; if (fx) rings.push({ x: cell.x + 0.5, y: cell.y + 0.5, t0: now, c: '255,126,182' }); }
    if (cell.gem >= 0 || cell.sw) hooks.cell(cell, bits(vis.m), opened);
  }

  function arrive(seg: Seg, now: number, quiet: boolean) {
    while (seg.fired < seg.path.length) fire(seg.path[seg.fired++], now);
    px = seg.tx; py = seg.ty; vis = { ...seg.end };
    if (quiet || !L) return;
    const n = seg.path.length, [dx, dy] = DXY[seg.dir];
    if (!reducedMotion()) {
      if (seg.win) {
        ['#ffd66b', '#8fe9ff', '#7df9d0', '#b58cff', '#ffffff'].forEach((col, i) => burst(L!.ex + 0.5, L!.ey + 0.5, col, 22, 4.5, now + i * 90));
      } else {
        shake.x = dx * Math.min(6, 2 + n); shake.y = dy * Math.min(6, 2 + n);
        // Ice chips off the block you hit.
        for (let i = 0; i < 7; i++) parts.push({
          x: px + 0.5 + dx * 0.42 + (Math.random() - 0.5) * 0.5 * Math.abs(dy), y: py + 0.5 + dy * 0.42 + (Math.random() - 0.5) * 0.5 * Math.abs(dx),
          vx: -dx * (0.5 + Math.random() * 1.5) + (Math.random() - 0.5) * 2 * Math.abs(dy), vy: -dy * (0.5 + Math.random() * 1.5) + (Math.random() - 0.5) * 2 * Math.abs(dx),
          t0: now, life: 380, c: '#cfe9ff', s: 0.045
        });
      }
    }
    hooks.arrive(seg.dir, n, seg.win);
  }

  /** Jump every queued slide to its end. Pickups still chime; the wall thud is skipped. */
  function settle(now: number) {
    for (const seg of segs) arrive(seg, now, true);
    segs = []; busyUntil = now;
  }

  function snap(state: State, now: number) {
    segs = []; px = state.x; py = state.y; vis = { m: state.m, g: state.g }; trail = []; hint = null; facing = null; busyUntil = now;
  }

  /** Advance the slide queue to `now`. */
  function advance(now: number) {
    while (segs.length) {
      const seg = segs[0];
      if (now < seg.t0) break;
      if (!seg.started) { seg.started = true; facing = seg.dir; hooks.depart(seg.path.length); }
      const t = Math.min(1, (now - seg.t0) / seg.dur), e = Math.pow(t, 1.35), n = seg.path.length;
      px = seg.fx + (seg.tx - seg.fx) * e; py = seg.fy + (seg.ty - seg.fy) * e;
      const idx = Math.min(n, Math.floor(e * n + 0.45));
      while (seg.fired < idx) fire(seg.path[seg.fired++], now);
      trail.push({ x: px, y: py, t: now });
      if (t < 1) break;
      segs.shift(); arrive(seg, now, false);
      if (!segs.length) facing = null;
    }
  }

  return {
    get cell() { return c; },
    /** When the last queued slide lands (on the `performance.now()` clock). */
    get busyUntil() { return busyUntil; },
    get pending() { return segs.length; },
    resize(w: number, h: number, r: number, ins: Insets) { W = w; H = h; ratio = r; insets = ins; layout(); },
    setLevel(level: Level, state: State, now: number) {
      L = level; layout(); snap(state, now);
      parts = []; rings = []; shake.x = shake.y = 0; gateO.A = state.g; gateO.B = 1 - state.g;
    },
    /** Show a state at once (undo, reset). */
    snap,
    settle,
    /** Play a slide the sim has already made. */
    move(r: Slide, dir: Dir, now: number) {
      if (!L) return;
      const reduced = reducedMotion();
      if (reduced || segs.length >= MAX_QUEUE) settle(now);
      hint = null;
      const last = segs[segs.length - 1];
      const seg: Seg = {
        fx: last ? last.tx : px, fy: last ? last.ty : py, tx: r.x, ty: r.y, path: r.path, fired: 0, started: false, win: r.win, dir,
        t0: last ? Math.max(now, last.t0 + last.dur) : now, dur: reduced ? 0 : slideMs(r.path.length), end: { m: r.m, g: r.g }
      };
      if (reduced) { hooks.depart(seg.path.length); arrive(seg, now, false); busyUntil = now; return; }
      segs.push(seg); busyUntil = seg.t0 + seg.dur;
    },
    /** A move that goes nowhere: a small nudge towards the wall. */
    nope(dir: Dir) { if (reducedMotion()) return; shake.x = DXY[dir][0] * 3; shake.y = DXY[dir][1] * 3; },
    showHint(d: Dir, now: number) { hint = { d, t0: now }; },
    /** Bursts all over the board for a finished chapter (`rounds` volleys, about a third of a second apart). */
    fireworks(now: number, rounds: number) {
      if (reducedMotion() || !L) return;
      const cols = ['#ffd66b', '#8fe9ff', '#7df9d0', '#b58cff', '#ff7eb6', '#ffffff'];
      for (let i = 0; i < rounds; i++) {
        const x = 1 + Math.random() * Math.max(1, L.w - 2), y = 1 + Math.random() * Math.max(1, L.h - 2), t0 = now + i * 330;
        burst(x, y, cols[i % cols.length], 30, 5.5, t0); burst(x, y, '#ffffff', 10, 2.5, t0 + 60);
        rings.push({ x, y, t0, c: '255,214,107' });
      }
    },
    /** Centre of a tile in CSS pixels, relative to the canvas. */
    center(x: number, y: number) { return { x: ox + (x + 0.5) * c, y: oy + (y + 0.5) * c }; },
    /** Where the orb is drawn right now (CSS pixels, relative to the canvas). */
    orb() { return { x: ox + (px + 0.5) * c, y: oy + (py + 0.5) * c }; },
    draw(now: number) { advance(now); if (ctx) drawFrame(ctx, now); }
  };

  // ------------------------------------------------------------------ drawing
  function drawFrame(g: CanvasRenderingContext2D, now: number) {
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, W, H);
    if (!L) return;
    const reduced = reducedMotion(), time = reduced ? 0 : now;
    const lw = L.w, lh = L.h;
    while (trail.length && now - trail[0].t > TRAIL_MS) trail.shift();
    for (const k of ['A', 'B'] as const) { const target = (k === 'A') === (vis.g === 1) ? 1 : 0; gateO[k] = reduced ? target : gateO[k] + (target - gateO[k]) * 0.22; }
    if (reduced) shake.x = shake.y = 0; else { shake.x *= 0.78; shake.y *= 0.78; }

    // The stage card behind the lake.
    rr(g, ox - PAD, oy - PAD, lw * c + PAD * 2, lh * c + PAD * 2, 18);
    g.fillStyle = 'rgba(20,30,60,.55)'; g.fill();
    g.lineWidth = 1; g.strokeStyle = 'rgba(160,200,255,.16)'; g.stroke();

    g.save();
    rr(g, ox - PAD + 1, oy - PAD + 1, lw * c + PAD * 2 - 2, lh * c + PAD * 2 - 2, 17); g.clip();
    g.translate(ox + shake.x, oy + shake.y);
    // Ice floor.
    for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
      if (L.grid[y * lw + x] === '#') continue;
      g.fillStyle = (x + y) & 1 ? 'rgba(150,200,255,.085)' : 'rgba(150,200,255,.05)'; rr(g, x * c + 1, y * c + 1, c - 2, c - 2, c * 0.16); g.fill();
    }
    const open = vis.m === L.full;
    for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
      const ch = L.grid[y * lw + x], cx = x * c + c / 2, cy = y * c + c / 2;
      if (ch === 'o') {
        // Switch: an amber arc and a violet arc around a pink core; the lit arc is the colour that is open.
        const p = 1 + Math.sin(time / 300) * 0.05; g.lineWidth = c * 0.085; g.lineCap = 'round';
        g.strokeStyle = '#ffb347'; g.globalAlpha = 0.35 + 0.65 * gateO.A; g.beginPath(); g.arc(cx, cy, c * 0.26 * p, Math.PI * 0.62, Math.PI * 1.38); g.stroke();
        g.strokeStyle = '#b58cff'; g.globalAlpha = 0.35 + 0.65 * gateO.B; g.beginPath(); g.arc(cx, cy, c * 0.26 * p, -Math.PI * 0.38, Math.PI * 0.38); g.stroke();
        g.globalAlpha = 1; g.fillStyle = '#ff7eb6'; g.shadowColor = '#ff7eb6'; g.shadowBlur = 10; g.beginPath(); g.arc(cx, cy, c * 0.1, 0, TAU); g.fill(); g.shadowBlur = 0;
      } else if (ch === 'E') {
        // Light gate: grey rings with the number of shards still missing, gold and spinning once it is open.
        if (open) { const glow = g.createRadialGradient(cx, cy, 0, cx, cy, c * 0.55); glow.addColorStop(0, 'rgba(255,230,150,.55)'); glow.addColorStop(1, 'rgba(255,214,107,0)'); g.fillStyle = glow; g.fillRect(x * c, y * c, c, c); }
        g.lineCap = 'round';
        for (let i = 0; i < 3; i++) {
          const a = time / (open ? 420 : 1400) * (i % 2 ? -1 : 1) + i * 2; g.lineWidth = c * 0.06;
          g.strokeStyle = open ? `rgba(255,${214 + i * 14},${107 + i * 50},${0.95 - i * 0.2})` : `rgba(150,175,220,${0.45 - i * 0.1})`;
          g.beginPath(); g.arc(cx, cy, c * (0.14 + 0.1 * i), a, a + Math.PI * (open ? 1.5 : 1.15)); g.stroke();
        }
        if (!open) {
          const left = L.gems.length - bits(vis.m);
          g.fillStyle = 'rgba(200,220,255,.8)'; g.font = `600 ${c * 0.26}px system-ui,sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(left), cx, cy + 1);
        }
      } else if (ch === 'A' || ch === 'B') {
        // Gate: a dashed outline always, and a solid glowing block while it is closed.
        const o = gateO[ch], col = ch === 'A' ? '255,179,71' : '181,140,255';
        g.setLineDash([c * 0.1, c * 0.09]); g.lineWidth = 1.5; g.strokeStyle = `rgba(${col},.55)`; rr(g, x * c + c * 0.14, y * c + c * 0.14, c * 0.72, c * 0.72, c * 0.14); g.stroke(); g.setLineDash([]);
        if (o < 0.97) {
          const k = 1 - o, s = c * (0.5 + 0.38 * k); g.globalAlpha = k; g.shadowColor = `rgb(${col})`; g.shadowBlur = 14 * k;
          const fill = g.createLinearGradient(0, cy - s / 2, 0, cy + s / 2); fill.addColorStop(0, `rgba(${col},1)`); fill.addColorStop(1, `rgba(${col},.6)`);
          g.fillStyle = fill; rr(g, cx - s / 2, cy - s / 2, s, s, c * 0.16); g.fill(); g.shadowBlur = 0;
          g.strokeStyle = 'rgba(10,16,36,.45)'; g.lineWidth = c * 0.07; g.lineCap = 'round';
          g.beginPath(); g.moveTo(cx - s * 0.22, cy - s * 0.22); g.lineTo(cx + s * 0.22, cy + s * 0.22); g.moveTo(cx + s * 0.22, cy - s * 0.22); g.lineTo(cx - s * 0.22, cy + s * 0.22); g.stroke();
          g.globalAlpha = 1;
        }
      } else if (ch === '#') {
        // Ice block.
        g.fillStyle = 'rgba(0,0,0,.28)'; rr(g, x * c + 1.5, y * c + 3.5, c - 3, c - 3, c * 0.2); g.fill();
        const fill = g.createLinearGradient(0, y * c, 0, y * c + c); fill.addColorStop(0, '#5576b4'); fill.addColorStop(1, '#2a3f70');
        g.fillStyle = fill; rr(g, x * c + 1.5, y * c + 1.5, c - 3, c - 4, c * 0.2); g.fill();
        g.fillStyle = 'rgba(255,255,255,.16)'; rr(g, x * c + c * 0.14, y * c + c * 0.1, c * 0.72, c * 0.16, c * 0.08); g.fill();
      }
    }
    // Star shards.
    L.gems.forEach((gem, i) => {
      if ((vis.m >> i) & 1) return;
      const cx = gem.x * c + c / 2, cy = gem.y * c + c / 2 + Math.sin(time / 420 + i * 1.7) * c * 0.05, s = c * 0.2;
      g.save(); g.translate(cx, cy); g.rotate(Math.sin(time / 900 + i) * 0.25);
      g.shadowColor = '#7df9d0'; g.shadowBlur = 14; g.fillStyle = '#7df9d0';
      g.beginPath(); g.moveTo(0, -s * 1.15); g.lineTo(s * 0.8, 0); g.lineTo(0, s * 1.15); g.lineTo(-s * 0.8, 0); g.closePath(); g.fill();
      g.shadowBlur = 0; g.fillStyle = 'rgba(255,255,255,.7)'; g.beginPath(); g.moveTo(0, -s * 1.15); g.lineTo(s * 0.8, 0); g.lineTo(0, -s * 0.1); g.closePath(); g.fill();
      g.restore();
    });
    // Ripples.
    rings = rings.filter(r => now - r.t0 < RING_MS);
    for (const r of rings) {
      const t = (now - r.t0) / RING_MS; if (t < 0) continue;
      g.strokeStyle = `rgba(${r.c},${(1 - t) * 0.8})`; g.lineWidth = 2.5 * (1 - t) + 0.5; g.beginPath(); g.arc(r.x * c, r.y * c, c * (0.2 + t * 0.75), 0, TAU); g.stroke();
    }
    // Trail and the lantern spirit.
    for (const p of trail) { const k = 1 - (now - p.t) / TRAIL_MS; if (k <= 0) continue; g.fillStyle = `rgba(143,233,255,${k * 0.16})`; g.beginPath(); g.arc(p.x * c + c / 2, p.y * c + c / 2, c * 0.27 * k, 0, TAU); g.fill(); }
    {
      const cx = px * c + c / 2, cy = py * c + c / 2, r = c * 0.29 * (1 + Math.sin(time / 500) * 0.03);
      g.shadowColor = '#8fe9ff'; g.shadowBlur = c * 0.5;
      const body = g.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.1, cx, cy, r); body.addColorStop(0, '#fff'); body.addColorStop(0.45, '#b9f3ff'); body.addColorStop(1, '#4bb8e8');
      g.fillStyle = body; g.beginPath(); g.arc(cx, cy, r, 0, TAU); g.fill(); g.shadowBlur = 0;
      // The eyes look where it is going.
      const d = facing ? DXY[facing] : [0, 0], ex = d[0] * r * 0.22, ey = d[1] * r * 0.22, blink = !reduced && (now % 3400) < 110 ? 0.15 : 1;
      g.fillStyle = '#0b2540';
      for (const side of [-1, 1]) { g.beginPath(); g.ellipse(cx + side * r * 0.3 + ex, cy - r * 0.05 + ey, r * 0.1, r * 0.16 * blink, 0, 0, TAU); g.fill(); }
    }
    // Particles.
    parts = parts.filter(p => now - p.t0 < p.life);
    for (const p of parts) {
      const t = (now - p.t0) / p.life; if (t < 0) continue;
      const dt = (now - p.t0) / 1000; g.globalAlpha = 1 - t; g.fillStyle = p.c;
      g.beginPath(); g.arc((p.x + p.vx * dt * (1 - t * 0.5)) * c, (p.y + p.vy * dt * (1 - t * 0.5)) * c, c * p.s * (1 - t * 0.6), 0, TAU); g.fill();
    }
    g.globalAlpha = 1;
    // Hint arrow, pulsing away from the orb.
    if (hint) {
      const t = (now - hint.t0) / 1000;
      if (t > HINT_MS / 1000) hint = null;
      else {
        const [dx, dy] = DXY[hint.d], cycle = reduced ? 0.4 : (t * 1.6) % 1, off = 0.72 + cycle * 0.3, cx = (px + dx * off) * c + c / 2, cy = (py + dy * off) * c + c / 2, s = c * 0.2;
        g.save(); g.translate(cx, cy); g.rotate(Math.atan2(dy, dx)); g.globalAlpha = Math.max(0, Math.min(1, HINT_MS / 1000 - t) * (1 - cycle * 0.6));
        g.fillStyle = '#ffd66b'; g.shadowColor = '#ffd66b'; g.shadowBlur = 12;
        g.beginPath(); g.moveTo(s, 0); g.lineTo(-s * 0.6, -s * 0.9); g.lineTo(-s * 0.2, 0); g.lineTo(-s * 0.6, s * 0.9); g.closePath(); g.fill(); g.restore();
      }
    }
    g.restore();
  }
}
export type Renderer = ReturnType<typeof createRenderer>;
