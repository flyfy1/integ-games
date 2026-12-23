import type { GameServices } from '../../core/game-types';
import { DROP, GOLD_DOT, cloudSvg, dotLayout, monsterSvg, palColor, palSvg, type Dot } from './art';
import type { PalsAudio } from './audio';
import { BOARD_STYLES } from './board-styles';
import { adjacent, applyMove, emptyCells, initialState, isWon, rainCell } from './rules';
import type { BoardHandle, BoardOptions, Find, MonsterMood, Move, Piece, Refusal, State } from './types';
import type { ReactionKey } from './voice-clips';

/**
 * The Plus Pals board: monsters along the top, the pals on their grid below, in whatever box the host gives it.
 *
 * How it is built, for whoever changes it next:
 * - The rules state changes the instant a move is accepted. Animations are "jobs" that only move pictures; starting a
 *   new move on a pal that is still animating finishes that job on the spot. Input never waits (except after a win).
 * - Everything is positioned in board pixels with transforms, so the 180° flip for the far player is one CSS class
 *   and pointer positions are mapped through `local()`.
 * - Pointers are captured by this board's root and all timers live in one set, so two boards on one screen do not
 *   share anything and `destroy` leaves nothing behind.
 * - Taps arrive as pointer events; a `click` without a pointer (keyboard, scripts, tests) does the same thing.
 */
type Timer = ReturnType<typeof setTimeout>;
type PalMood = 'idle' | 'held' | 'sad';
type PalView = { id: number; el: HTMLButtonElement; body: HTMLElement; shown: number; cell: number; mood: PalMood; x: number; y: number; token: number };
type MonView = { id: number; index: number; seed: number; el: HTMLButtonElement; body: HTMLElement; x: number; y: number; token: number };
type Target = { kind: 'pal' | 'mon'; id: number };
type Job = { ids: number[]; mon: number; at(ms: number, fn: () => void): void; end(): void; finish(): void };
type Press = { pointer: number; pal: number | null; mon: number | null; sx: number; sy: number; ox: number; oy: number; moved: boolean; touch: boolean; lx: number; lt: number; lean: number; target: Target | null;
  /** For counting: down on the cloud, where the pointer is now, whether it ever left its spot, whether a count ran, and when it went down. */
  cloud: boolean; px: number; py: number; strayed: boolean; counted: boolean; at: number };

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const jitter = (cell: number, k: number) => { const s = Math.sin(cell * 12.9898 + k * 78.233 + 4.1) * 43758.5453; return s - Math.floor(s) - 0.5; };

export const HAND = `<svg viewBox="0 0 48 56" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M18 4c3 0 5 2.2 5 5v14.5l11.5 2.2c5 1 8 5.3 7 10.3l-2 9.5c-1 5-5 8.5-10 8.5h-7.500c-4 0-7-2-9-5L5.500 35c-2.200-3.400 2.200-7.200 5.200-4.200L13 33V9c0-2.800 2-5 5-5z" fill="#fff" stroke="#43324f" stroke-width="3" stroke-linejoin="round"/></svg>`;
const SCISSORS = `<svg viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M17 31L41 9M17 17L41 39" stroke="#8d889c" stroke-width="5" stroke-linecap="round"/><circle cx="11" cy="13" r="6.500" fill="none" stroke="#ff7d9c" stroke-width="5"/><circle cx="11" cy="35" r="6.500" fill="none" stroke="#ff7d9c" stroke-width="5"/><circle cx="27" cy="24" r="2.200" fill="#43324f"/></svg>`;
const TICK = `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M4.500 12.500l5 5 10-11" fill="none" stroke="#fff" stroke-width="4.200" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const CROSS = `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="#fff" stroke-width="4.200" stroke-linecap="round"/></svg>`;
/** Counting a pal's dots: how long the finger rests first, how far it may stray meanwhile (board px), and the beat. */
export const COUNT_HOLD_MS = 350, COUNT_SLOP = 6, COUNT_STEP_MS = 380;
/** A finger that is still travelling (this many px in STILL_MS) is a slow drag, not a rest. */
const STILL_MS = 120, STILL_PX = 1.5;
/** A pal left alone this long lights up its dots once, silently: "I can be counted". */
const SHIMMER_MS = 6000;
/** The pal being poured into another shrinks a little, so the one that grows stays readable. */
const SHRINK = 0.8;
/** What the voice says to a refused move. A bad cut and a move that makes no sense get the cue only. */
const REFUSAL_LINE: Partial<Record<Refusal, ReactionKey>> = { 'too-many': 'tooMany', 'too-few': 'tooFew', 'too-big': 'tooBig', 'not-adjacent': 'notNext', 'already-fed': 'full', 'no-scissors': 'noSnips' };
const CONFETTI = ['#ff7d9c', '#ffd24d', '#70dcc8', '#82cdf7', '#c9a6f8', '#8fe08c'];

export function createBoard(host: HTMLElement, services: GameServices, audio: PalsAudio, options: BoardOptions): BoardHandle {
  const rm = !!services.isReducedMotion;
  let opts = { ...options };
  let state: State = initialState(opts.puzzle);
  let history: State[] = [];
  let picked: number | null = null;
  let locked = false, won = false, celebrated = false, dead = false, armed = false, stuck = false;
  let stuckTimer: Timer | null = null;
  let tenSaid = false;
  /** The cut the last hint pointed at: the chooser opens on it, so the hint also answers "where do I cut?". */
  let hintedCut: { piece: number; left: number } | null = null;
  let press: Press | null = null;
  /** The count that is running (or finished and still lit), and whether a finger is behind it. */
  let counting: { t: Target; n: number; lit: number; by: 'hold' | 'key' | 'shimmer' } | null = null;
  let holdTimer: Timer | null = null, countTimer: Timer | null = null, shimmerTimer: Timer | null = null;
  let lastPointer = -1e9;
  let winTimer: Timer | null = null, leanTimer: Timer | null = null;
  let hintOff: (() => void) | null = null;
  let cut: { el: HTMLElement; id: number; k: number } | null = null;

  const root = document.createElement('div');
  root.className = `ppb${opts.flipped ? ' is-flipped' : ''}${rm ? ' is-rm' : ''}`;
  root.dataset.ppBoard = '';
  const style = document.createElement('style'); style.textContent = BOARD_STYLES;
  const under = document.createElement('div'); under.className = 'ppb-under';
  root.append(style, under);
  host.append(root);

  /* ── timers and jobs ── */
  const timers = new Set<Timer>();
  const later = (ms: number, fn: () => void): Timer => { const t = setTimeout(() => { timers.delete(t); if (!dead) fn(); }, ms); timers.add(t); return t; };
  const cancel = (t: Timer | null) => { if (t !== null) { clearTimeout(t); timers.delete(t); } };
  const jobs = new Set<Job>();
  function newJob(ids: number[], mon: number, cleanup: () => void): Job {
    const mine = new Set<Timer>();
    const job: Job = {
      ids, mon,
      at(ms, fn) { const t = later(ms, () => { mine.delete(t); fn(); }); mine.add(t); },
      end() { jobs.delete(job); },
      finish() { for (const t of mine) cancel(t); mine.clear(); jobs.delete(job); cleanup(); }
    };
    jobs.add(job);
    return job;
  }
  /** Finish any animation still running on these pals / this monster, so the picture matches the rules state. */
  function settle(ids: number[], mon = -1) { for (const j of [...jobs]) if ((mon >= 0 && j.mon === mon) || j.ids.some(i => ids.includes(i))) j.finish(); }
  const fxTimers = new Map<Element, Timer>();
  function fx(el: HTMLElement, cls: string, ms: number) {
    for (const c of [...el.classList]) if (c.startsWith('fx-')) el.classList.remove(c);
    void el.offsetWidth; // restart the keyframes when the same effect plays twice in a row
    el.classList.add(cls);
    cancel(fxTimers.get(el) ?? null);
    fxTimers.set(el, later(ms, () => { el.classList.remove(cls); fxTimers.delete(el); }));
  }

  /* ── layout ── */
  const L = { w: 360, h: 480, cell: 96, pal: 86, mon: 130, gx: 0, gy: 0, my: 0, stone: 0, cloud: 0 };
  const stones = new Map<number, HTMLElement>();
  function layout() {
    root.style.height = '';
    const w = root.clientWidth || 360;
    let h = root.clientHeight;
    const auto = h < 120; // the host has no height of its own: the board decides how tall it is
    const { cols, rows } = state, n = Math.max(1, state.monsters.length);
    const pad = clamp(w * 0.025, 6, 18), availW = w - pad * 2;
    // The rain cloud hangs in the sky left of the monsters and keeps a strip of that row for itself.
    const cw = state.rain === undefined ? 0 : clamp(w * 0.24, 72, 132), slot = cw ? cw + 6 : 0, rowW = availW - slot;
    let cell: number, mon: number, gap: number, side = false;
    if (auto) {
      cell = Math.min(availW / cols, 124); mon = clamp(Math.min(rowW / n - 8, cell * 1.45), 64, 190); gap = 10;
      h = pad * 2 + mon + gap + rows * cell; root.style.height = `${Math.ceil(h)}px`;
    } else {
      gap = clamp(h * 0.025, 4, 22);
      mon = clamp(Math.min(rowW / n - 8, h * 0.36), 56, 210);
      const fit = () => Math.min(availW / cols, (h - pad * 2 - gap - mon) / rows, 156);
      cell = fit();
      if (cell < 70) { mon = clamp(h - pad * 2 - gap - rows * 70, 56, mon); cell = fit(); }
      cell = Math.max(cell, 28); mon = Math.min(mon, cell * 1.7);
      // A low, wide box (a phone on its side): stacked, everything would be tiny. The monsters move to a column on
      // the left and the pals get the full height.
      if (cell < 84 && w > h * 1.5) {
        const gapX = clamp(w * 0.03, 8, 28);
        const sMon = clamp(Math.min((h - 8 - (n - 1) * 2) / n, rowW * 0.3, 210), 56, 210);
        const sCell = Math.min((rowW - sMon - gapX) / cols, (h - pad * 2) / rows, 156);
        if (sCell > cell * 1.15) { side = true; cell = sCell; mon = Math.min(sMon, cell * 1.7); gap = gapX; }
      }
    }
    const contentH = side ? rows * cell : mon + gap + rows * cell;
    L.w = w; L.h = h; L.cell = cell; L.mon = mon;
    L.pal = Math.min(cell - 2, Math.max(cell * (state.adjacency ? 0.8 : 0.9), 64));
    L.stone = cell * 0.87;
    const contentW = side ? slot + mon + gap + cols * cell : cols * cell;
    L.gx = (w - contentW) / 2 + (side ? slot + mon + gap : 0); L.my = (h - contentH) / 2 + mon / 2; L.gy = (h - contentH) / 2 + (side ? 0 : mon + gap);
    root.style.setProperty('--c', `${cell}px`); root.style.setProperty('--p', `${L.pal}px`);
    root.style.setProperty('--m', `${mon}px`); root.style.setProperty('--st', `${L.stone}px`);
    // The ground: stepping stones joined by little bridges when only neighbours can merge, a loose mat otherwise.
    under.replaceChildren(); stones.clear();
    if (state.adjacency) {
      const centre = (c: number) => ({ x: L.gx + ((c % cols) + 0.5) * cell, y: L.gy + (Math.floor(c / cols) + 0.5) * cell });
      const link = (a: number, b: number, horizontal: boolean) => {
        const p = centre(a), q = centre(b), el = document.createElement('div'); el.className = 'ppb-link';
        const lw = horizontal ? cell * 0.36 : cell * 0.3, lh = horizontal ? cell * 0.3 : cell * 0.36;
        el.style.width = `${lw}px`; el.style.height = `${lh}px`;
        el.style.left = `${(p.x + q.x) / 2 - lw / 2}px`; el.style.top = `${(p.y + q.y) / 2 - lh / 2 + cell * 0.03}px`;
        under.append(el);
      };
      for (let c = 0; c < cols * rows; c += 1) { if (c % cols < cols - 1) link(c, c + 1, true); if (c + cols < cols * rows) link(c, c + cols, false); }
      for (let c = 0; c < cols * rows; c += 1) {
        const p = centre(c), el = document.createElement('div'); el.className = 'ppb-stone';
        el.style.left = `${p.x - L.stone / 2}px`; el.style.top = `${p.y - L.stone / 2 + cell * 0.03}px`;
        under.append(el); stones.set(c, el);
      }
    } else {
      const mat = document.createElement('div'); mat.className = 'ppb-mat';
      mat.style.width = `${cols * cell + 4}px`; mat.style.height = `${rows * cell + 4}px`;
      mat.style.transform = `translate(${L.gx - 2}px,${L.gy - 2}px)`;
      under.append(mat);
    }
    if (side) {
      const mgap = clamp((h - n * mon) / (n + 1), 1, 24), total = n * mon + (n - 1) * mgap;
      for (const mv of mons.values()) { mv.x = (w - contentW) / 2 + slot + mon / 2; mv.y = (h - total) / 2 + mon / 2 + mv.index * (mon + mgap); }
    } else {
      const free = slot ? w - pad - slot : w, mgap = clamp((free - n * mon) / (n + 1), 2, 30), total = n * mon + (n - 1) * mgap;
      const left = Math.max((w - total) / 2, slot ? pad + slot : 0); // centred, unless the cloud is in the way
      for (const mv of mons.values()) { mv.x = left + mon / 2 + mv.index * (mon + mgap); mv.y = L.my; }
    }
    if (cloud) {
      const ch = Math.max(56, cw * 0.68), first = Math.min(...[...mons.values()].map(m => m.x - mon / 2));
      L.cloud = ch;
      cloudHome = { x: side ? (w - contentW) / 2 + cw / 2 : Math.max(pad + cw / 2, first - 10 - cw * 0.62), y: side ? h * 0.3 : clamp(L.my - mon * 0.16, ch / 2 + 6, h) };
      cloud.style.width = `${cw}px`; cloud.style.height = `${ch}px`;
      cloud.style.transform = `translate3d(${cloudHome.x - cw / 2}px,${cloudHome.y - ch / 2}px,0)`;
    }
    root.classList.toggle('is-side', side);
    root.classList.toggle('is-small-mon', mon < 124); // small monsters hold a bigger sign, so a 13 can still be read
    for (const mv of mons.values()) mv.el.style.transform = `translate3d(${mv.x - mon / 2}px,${mv.y - mon / 2}px,0)`;
  }
  function home(cell: number) {
    const x = L.gx + ((cell % state.cols) + 0.5) * L.cell, y = L.gy + (Math.floor(cell / state.cols) + 0.5) * L.cell;
    if (state.adjacency) return { x, y: y - L.cell * 0.045, rot: 0 };
    const slack = Math.max(0, L.cell - L.pal) * 0.42;
    return { x: x + jitter(cell, 1) * 2 * slack, y: y + jitter(cell, 2) * 2 * slack, rot: jitter(cell, 3) * 9 };
  }
  function setPos(el: HTMLElement, x: number, y: number, rot = 0, scale = 1) {
    el.style.transform = `translate3d(${x - L.pal / 2}px,${y - L.pal / 2}px,0)${rot ? ` rotate(${rot.toFixed(2)}deg)` : ''}${scale !== 1 ? ` scale(${scale})` : ''}`;
  }
  function place(v: PalView, animate = true) {
    const p = home(v.cell); v.x = p.x; v.y = p.y;
    if (!animate) v.el.classList.add('no-tr');
    setPos(v.el, p.x, p.y, p.rot);
    if (!animate) { void v.el.offsetWidth; v.el.classList.remove('no-tr'); }
  }
  /** Pointer position in board pixels, whichever way up the board is and however the page scales it. */
  function local(e: { clientX: number; clientY: number }) {
    const r = root.getBoundingClientRect();
    let x = e.clientX - r.left, y = e.clientY - r.top;
    if (r.width > 0 && r.height > 0) { x *= L.w / r.width; y *= L.h / r.height; }
    return opts.flipped ? { x: L.w - x, y: L.h - y } : { x, y };
  }

  /* ── pals and monsters ── */
  const pals = new Map<number, PalView>();
  const mons = new Map<number, MonView>();
  const litOf = (kind: Target['kind'], id: number) => (counting && counting.t.kind === kind && counting.t.id === id ? counting.lit : undefined);
  function drawPal(v: PalView) { const lit = litOf('pal', v.id); v.body.innerHTML = palSvg(v.shown, { dots: opts.showDots || lit !== undefined, mood: v.mood, lit }); }
  function makePal(p: Piece): PalView {
    const el = document.createElement('button'); el.type = 'button'; el.className = 'ppb-pal';
    el.dataset.ppPal = String(p.id); el.dataset.value = String(p.value); el.setAttribute('aria-label', String(p.value));
    el.style.setProperty('--d', `${(-((p.id * 0.83) % 3.4)).toFixed(2)}s`);
    el.innerHTML = '<span class="ppb-pal-sh"></span><span class="ppb-pal-in"><span class="ppb-pal-fx"><span class="ppb-pal-body"></span></span></span>';
    const v: PalView = { id: p.id, el, body: el.querySelector<HTMLElement>('.ppb-pal-body')!, shown: p.value, cell: p.cell, mood: 'idle', x: 0, y: 0, token: 0 };
    drawPal(v); root.insertBefore(el, cloud); pals.set(p.id, v); // before the cloud, which comes last in the Tab order
    return v;
  }
  /** A pal that has left the rules state (merged away or eaten) and only finishes its animation. */
  function ghost(v: PalView) {
    pals.delete(v.id);
    v.el.classList.remove('is-picked', 'is-drag', 'is-press', 'is-target', 'is-hint');
    v.el.classList.add('is-ghost'); v.el.removeAttribute('data-pp-pal'); v.el.tabIndex = -1;
  }
  function palMood(v: PalView, mood: PalMood, ms = 0) {
    v.token += 1; const tok = v.token;
    if (v.mood !== mood) { v.mood = mood; drawPal(v); }
    if (ms) later(ms, () => { if (v.token === tok && pals.get(v.id) === v) palMood(v, picked === v.id ? 'held' : 'idle'); });
  }
  const fedNow = (id: number) => !!state.monsters.find(m => m.id === id)?.fed;
  const baseMood = (mv: MonView): MonsterMood => (celebrated ? 'cheer' : fedNow(mv.id) ? 'sleepy' : stuck ? 'worried' : 'hungry');
  function drawMon(mv: MonView, mood: MonsterMood, ms = 0) {
    mv.token += 1; const tok = mv.token;
    const m = state.monsters.find(x => x.id === mv.id)!;
    mv.body.innerHTML = monsterSvg(mv.seed, mood, m.fed ? undefined : m.want, litOf('mon', mv.id));
    mv.el.dataset.mood = mood; mv.el.dataset.fed = m.fed ? '1' : '0';
    mv.el.setAttribute('aria-label', m.fed ? '♥' : (opts.lang === 'zh' ? `想要 ${m.want}` : `wants ${m.want}`));
    if (ms) later(ms, () => { if (mv.token === tok) drawMon(mv, baseMood(mv)); });
  }
  state.monsters.forEach((m, index) => {
    const el = document.createElement('button'); el.type = 'button'; el.className = 'ppb-mon'; el.dataset.ppMonster = String(m.id);
    el.style.setProperty('--d', `${(-index * 1.3).toFixed(2)}s`);
    el.innerHTML = '<span class="ppb-mon-in"><span class="ppb-mon-body"></span></span>';
    const mv: MonView = { id: m.id, index, seed: opts.monsterSeeds?.[index] ?? index * 11 + m.want * 3 + 1, el, body: el.querySelector<HTMLElement>('.ppb-mon-body')!, x: 0, y: 0, token: 0 };
    root.append(el); mons.set(m.id, mv);
  });

  /* ── the rain cloud: only on boards that have one ── */
  const cloud = opts.puzzle.rain ? document.createElement('button') : null;
  let cloudHome = { x: 0, y: 0 };
  function drawCloud() {
    if (!cloud) return;
    const n = state.rain ?? 0;
    cloud.querySelector('.ppb-cloud-body')!.innerHTML = cloudSvg(n);
    cloud.dataset.drops = String(n); cloud.classList.toggle('is-empty', n === 0);
    cloud.setAttribute('aria-label', opts.lang === 'zh' ? (n ? `雨云，还有 ${n} 滴` : '雨云，没有雨滴了') : n ? `Rain cloud, ${n} drop${n === 1 ? '' : 's'} left` : 'Rain cloud, no drops left');
  }
  if (cloud) {
    cloud.type = 'button'; cloud.className = `ppb-cloud${rm ? '' : ' is-enter'}`; cloud.dataset.ppCloud = '';
    cloud.innerHTML = '<span class="ppb-cloud-in"><span class="ppb-cloud-body"></span></span>';
    root.append(cloud);
  }

  /** Make the picture match the rules state (after undo, reset, an option change or a resize). */
  function sync(animate: boolean) {
    stopCount();
    for (const j of [...jobs]) j.finish();
    setTarget(null); showReach(null);
    if (picked !== null && !state.pieces.some(p => p.id === picked)) picked = null;
    const seen = new Set<number>();
    for (const p of state.pieces) {
      seen.add(p.id);
      let v = pals.get(p.id);
      if (!v) { v = makePal(p); place(v, false); if (animate) fx(v.el, 'fx-in', 340); }
      else {
        if (v.shown !== p.value && animate) fx(v.el, 'fx-pop', 420);
        v.shown = p.value; v.cell = p.cell; v.mood = picked === p.id ? 'held' : 'idle'; v.token += 1;
        v.el.classList.toggle('is-picked', picked === p.id); v.el.classList.remove('is-drag', 'is-press');
        drawPal(v); place(v, animate);
      }
      v.el.dataset.value = String(p.value); v.el.setAttribute('aria-label', String(p.value));
    }
    for (const v of [...pals.values()]) if (!seen.has(v.id)) {
      ghost(v);
      if (animate && !rm) { v.el.classList.add('fx-out'); later(210, () => v.el.remove()); } else v.el.remove();
    }
    for (const mv of mons.values()) drawMon(mv, baseMood(mv));
    drawCloud();
  }

  /* ── little effects ── */
  function burst(x: number, y: number, kind: 'gold' | 'crumb' | 'win') {
    if (rm) return;
    const made: HTMLElement[] = [];
    const n = kind === 'gold' ? 14 : kind === 'win' ? 16 : 6;
    for (let i = 0; i < n; i += 1) {
      const el = document.createElement('span'); el.className = `ppb-spark${kind !== 'crumb' && i % 2 === 0 ? ' star' : ''}`;
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.5;
      let dx: number, dy: number, z: number, k: string, t = 0.7;
      if (kind === 'crumb') { dx = (Math.random() - 0.5) * L.mon * 0.7; dy = L.mon * (0.2 + Math.random() * 0.3); z = L.mon * 0.05; k = '#f6d9a0'; t = 0.55; }
      else { const d = (kind === 'gold' ? L.pal : L.mon) * (0.75 + Math.random() * 0.6); dx = Math.cos(a) * d; dy = Math.sin(a) * d; z = L.pal * (0.1 + Math.random() * 0.1); k = kind === 'gold' ? (i % 3 ? '#ffd24d' : '#fff3b0') : CONFETTI[i % CONFETTI.length]; t = kind === 'win' ? 1 : 0.7; }
      el.style.cssText = `--x:${x.toFixed(1)}px;--y:${y.toFixed(1)}px;--dx:${dx.toFixed(1)}px;--dy:${dy.toFixed(1)}px;--z:${z.toFixed(1)}px;--k:${k};--t:${t}s`;
      root.append(el); made.push(el);
    }
    if (kind === 'gold') { const ring = document.createElement('span'); ring.className = 'ppb-ring'; ring.style.cssText = `--x:${x.toFixed(1)}px;--y:${y.toFixed(1)}px;--z:${L.pal.toFixed(1)}px`; root.append(ring); made.push(ring); }
    later(1100, () => made.forEach(el => el.remove()));
  }
  const dotAt = (v: PalView, d: Dot, k = 1) => ({ x: v.x + ((d.x - 50) / 100) * L.pal * k, y: v.y + ((d.y - 50) / 100) * L.pal * k });

  /* ── animations of accepted moves (the rules state has already changed) ── */
  function animMerge(aId: number, bId: number, prev: State) {
    const av = pals.get(aId), bv = pals.get(bId);
    const aVal = prev.pieces.find(p => p.id === aId)!.value, bVal = prev.pieces.find(p => p.id === bId)!.value, sum = aVal + bVal;
    if (!av || !bv) { sync(false); return; }
    ghost(av);
    bv.el.dataset.value = String(sum); bv.el.setAttribute('aria-label', String(sum));
    if (opts.voice) {
      audio.sayMerge(bVal, aVal, opts.lang);
      // The first golden ten of a board gets its own line, after the sentence; later tens only sparkle.
      if (sum === 10 && !tenSaid) { tenSaid = true; audio.react('madeTen', opts.lang, true); }
    }
    const flying = new Set<HTMLElement>();
    const land = () => { av.el.remove(); flying.forEach(d => d.remove()); bv.shown = sum; if (pals.get(bId) === bv) drawPal(bv); };
    const pop = () => {
      land(); fx(bv.el, rm ? 'fx-flash' : 'fx-pop', 420);
      if (sum === 10) { audio.cue('gold'); burst(bv.x, bv.y, 'gold'); } else audio.cue('merge', sum);
    };
    if (rm) { pop(); return; }
    const job = newJob([aId, bId], -1, land);
    // The dragged pal snuggles up against the target, on the side it came from.
    let dx = av.x - bv.x, dy = av.y - bv.y;
    if (Math.hypot(dx, dy) < 6) { const h = home(av.cell); dx = h.x - bv.x; dy = h.y - bv.y; }
    const d = Math.hypot(dx, dy) || 1, far = d > L.cell * 1.6;
    av.x = bv.x + (dx / d) * L.pal * 0.66; av.y = bv.y + (dy / d) * L.pal * 0.66;
    setPos(av.el, av.x, av.y, 0, SHRINK);
    const t0 = far ? 230 : 150;
    job.at(t0 - 60, () => fx(bv.el, 'fx-squish', 340));
    if (!opts.showDots) {
      job.at(t0, () => { setPos(av.el, bv.x, bv.y, 0, 0.4); });
      job.at(t0 + 170, () => { job.end(); pop(); });
      return;
    }
    // The dots walk over one by one and the target counts on: 3 … 4 … 5.
    const step = clamp(420 / aVal, 30, 120), fly = 180;
    for (let i = 0; i < aVal; i += 1) {
      job.at(t0 + i * step, () => {
        const rem = aVal - i, from = dotAt(av, dotLayout(rem)[rem - 1], SHRINK), src = dotLayout(rem)[rem - 1];
        const to = dotAt(bv, dotLayout(bVal + i + 1)[bVal + i] ?? { x: 50, y: 60, r: 3, gold: false });
        av.shown = rem - 1;
        if (av.shown > 0) av.body.innerHTML = palSvg(av.shown, { dots: true, mood: 'held' }); else av.el.classList.add('fx-out');
        const size = Math.max(7, (src.r * 2 * L.pal) / 100), dot = document.createElement('span');
        dot.className = 'ppb-dot'; dot.style.width = dot.style.height = `${size}px`;
        dot.style.background = src.gold ? GOLD_DOT : palColor(aVal).dark;
        dot.style.transform = `translate(${from.x - size / 2}px,${from.y - size / 2}px)`;
        root.append(dot); flying.add(dot); void dot.offsetWidth;
        dot.style.transform = `translate(${to.x - size / 2}px,${to.y - size / 2}px) scale(1.25)`;
        job.at(fly, () => {
          dot.remove(); flying.delete(dot);
          if (i === aVal - 1) { job.end(); pop(); return; }
          bv.shown = bVal + i + 1; drawPal(bv); fx(bv.el, 'fx-tick', 130); audio.cue('tap', bv.shown);
        });
      });
    }
  }
  /** Returns how long the eating takes, so a win can wait for it. */
  function animFeed(pid: number, mid: number): number {
    const pv = pals.get(pid), mv = mons.get(mid)!;
    if (pv) ghost(pv);
    // The last monster says nothing: the win has its own line.
    const last = isWon(state);
    const chomp = () => {
      pv?.el.remove(); drawMon(mv, 'happy'); fx(mv.el, rm ? 'fx-flash' : 'fx-chomp', 760); audio.cue('munch');
      if (opts.voice && !last) audio.react('yum', opts.lang);
      burst(mv.x, mv.y + L.mon * 0.1, 'crumb');
    };
    const rest = () => { pv?.el.remove(); drawMon(mv, baseMood(mv)); };
    const hop = rm || !pv ? 0 : 300, munch = rm ? 420 : 820;
    const job = newJob([pid], mid, rest);
    if (pv && hop) { pv.el.classList.add('is-hop'); void pv.el.offsetWidth; setPos(pv.el, mv.x, mv.y + L.mon * 0.06, 0, 0.3); }
    if (hop) job.at(hop, chomp); else chomp();
    job.at(hop + munch, () => { job.end(); rest(); });
    return hop + munch;
  }
  function animSplit(move: Extract<Move, { t: 'split' }>, prev: State) {
    const pv = pals.get(move.piece), born = state.pieces.find(p => p.id === prev.nextId);
    if (!pv || !born) { sync(false); return; }
    pv.shown = move.left; pv.el.dataset.value = String(move.left); pv.el.setAttribute('aria-label', String(move.left));
    palMood(pv, 'idle'); drawPal(pv); fx(pv.el, rm ? 'fx-flash' : 'fx-pop', 420);
    const nv = makePal(born);
    nv.el.classList.add('no-tr'); setPos(nv.el, pv.x, pv.y); void nv.el.offsetWidth; nv.el.classList.remove('no-tr');
    place(nv); fx(nv.el, rm ? 'fx-flash' : 'fx-in', 340);
    audio.cue('cut');
    if (opts.voice) audio.say(opts.lang === 'zh' ? `${move.left + born.value} 分成 ${move.left} 和 ${born.value}` : `${move.left + born.value} is ${move.left} and ${born.value}`, opts.lang);
  }
  /** A drop leaves the cloud and falls to (x, y); `land` runs when it is there. Settling any of `ids` lands it at once. */
  function fall(ids: number[], x: number, y: number, land: () => void) {
    audio.cue('drop');
    if (cloud) fx(cloud, rm ? 'fx-flash' : 'fx-squeeze', 420);
    if (rm) { land(); return; }
    const drop = document.createElement('span'); drop.className = 'ppb-drop'; drop.innerHTML = DROP;
    const s = clamp(L.pal * 0.34, 20, 40); drop.style.width = `${s}px`; drop.style.height = `${s * 1.25}px`;
    const at = (px: number, py: number) => { drop.style.transform = `translate(${px - s / 2}px,${py - s * 0.62}px)`; };
    at(cloudHome.x, cloudHome.y + L.cloud * 0.2); root.append(drop); void drop.offsetWidth; at(x, y);
    const done = () => { drop.remove(); land(); };
    const job = newJob(ids, -1, done);
    job.at(330, () => { job.end(); done(); });
  }
  /** The drop becomes a pal: a 1. */
  function animRain(prev: State) {
    const born = state.pieces.find(p => p.id === prev.nextId); if (!born) { sync(false); return; }
    const nv = makePal(born); place(nv, false); drawCloud();
    nv.el.classList.add('is-wait');
    fall([born.id], nv.x, nv.y, () => { nv.el.classList.remove('is-wait'); if (pals.get(born.id) === nv) fx(nv.el, rm ? 'fx-flash' : 'fx-pop', 420); });
    if (opts.voice) audio.sayNumber(1, opts.lang);
  }
  /** The drop lands on the pal that was held up: rain and merge in one go. */
  function animSoak(id: number, before: number) {
    const v = pals.get(id); drawCloud(); if (!v) { sync(false); return; }
    const sum = before + 1;
    v.el.dataset.value = String(sum); v.el.setAttribute('aria-label', String(sum));
    const h = home(v.cell);
    if (opts.voice) { audio.sayMerge(before, 1, opts.lang); if (sum === 10 && !tenSaid) { tenSaid = true; audio.react('madeTen', opts.lang, true); } }
    fall([id], h.x, h.y - L.pal * 0.3, () => {
      v.shown = sum; if (pals.get(id) !== v) return;
      drawPal(v); fx(v.el, rm ? 'fx-flash' : 'fx-pop', 420);
      if (sum === 10) { audio.cue('gold'); burst(v.x, v.y, 'gold'); } else audio.cue('merge', sum);
    });
  }
  function celebrate() {
    winTimer = null; celebrated = true;
    audio.cue('win');
    for (const mv of mons.values()) { drawMon(mv, 'cheer'); fx(mv.el, rm ? 'fx-flash' : 'fx-cheer', 1700); burst(mv.x, mv.y, 'win'); }
    opts.onWin?.(state);
  }

  /* ── moves ── */
  const found = (what: Find) => opts.onFind?.(what);
  function commit(move: Move, next: State) {
    stopHint(); stopCount(); hintedCut = null;
    const prev = state;
    if (move.t === 'merge') settle([move.a, move.b]); else if (move.t === 'feed') settle([move.piece], move.monster); else if (move.t === 'split') settle([move.piece]);
    if (picked !== null) unpick();
    history.push(prev); state = next;
    let wait = 0;
    if (move.t === 'merge') animMerge(move.a, move.b, prev);
    else if (move.t === 'feed') wait = animFeed(move.piece, move.monster);
    else if (move.t === 'rain') { animRain(prev); found('rain'); }
    else { animSplit(move, prev); if (armed) setArmed(false); found('snip'); }
    if (move.t === 'merge' && state.pieces.find(p => p.id === move.b)?.value === 10) found('ten');
    opts.onChange?.(state, move);
    if (!won && isWon(state)) { won = true; endPress(true); winTimer = later(wait + 90, celebrate); }
  }
  function refuse(why: Refusal, move: Move) {
    audio.cue('refuse');
    if (move.t === 'rain') { if (cloud) fx(cloud, 'fx-sad', 520); opts.onRefused?.(why, move); return; } // a shake of the head, no words
    const line = REFUSAL_LINE[why];
    if (opts.voice && line) audio.react(line, opts.lang);
    if (move.t === 'merge') {
      const a = pals.get(move.a), b = pals.get(move.b);
      if (a) place(a);
      if (a && b) {
        const ha = home(a.cell), hb = home(b.cell), d = Math.hypot(ha.x - hb.x, ha.y - hb.y) || 1, ux = (ha.x - hb.x) / d, uy = (ha.y - hb.y) / d;
        const push = (v: PalView, k: number) => { v.el.style.setProperty('--bx', (ux * k).toFixed(1)); v.el.style.setProperty('--by', (uy * k).toFixed(1)); };
        if (why === 'too-big') {
          // Both puff up, find there is no room, and bounce apart.
          push(a, L.cell * 0.2); push(b, -L.cell * 0.2);
          fx(a.el, 'fx-puff', 560); fx(b.el, 'fx-puff', 560); palMood(a, 'sad', 800); palMood(b, 'sad', 800);
        } else if (why === 'not-adjacent') {
          // A stretch towards the far pal, a snap back, and the stones it can reach light up.
          push(a, -L.cell * 0.3); fx(a.el, 'fx-nope', 560); palMood(a, 'sad', 700);
          for (const p of state.pieces) if (p.id !== a.id && adjacent(state, a.cell, p.cell)) { const v = pals.get(p.id); if (v) fx(v.el, 'fx-pulse', 720); }
          for (const [c, el] of stones) if (adjacent(state, a.cell, c)) fx(el, 'fx-pulse', 720);
        } else fx(a.el, 'fx-sad', 520);
      }
    } else if (move.t === 'feed') {
      const p = pals.get(move.piece), mv = mons.get(move.monster);
      if (p) { place(p); palMood(p, 'sad', 800); }
      if (mv) {
        if (why === 'too-many' || why === 'too-few') {
          drawMon(mv, 'no', 1000); fx(mv.el, 'fx-no', 1050);
        } else fx(mv.el, 'fx-boop', 360);
      }
    } else {
      const p = pals.get(move.piece);
      if (p) { fx(p.el, 'fx-sad', 520); palMood(p, 'sad', 700); }
    }
    opts.onRefused?.(why, move);
  }
  function attempt(move: Move): boolean {
    const r = applyMove(state, move);
    if (!r.ok) { refuse(r.why, move); return false; }
    commit(move, r.state);
    return true;
  }

  /**
   * The cloud was tapped: one drop. With a pal held up (picked) the drop lands on that pal instead: the rain and the
   * merge are both played, two moves by the rules, and one Undo takes the whole tap back.
   */
  function rainNow() {
    const move: Move = { t: 'rain', cell: rainCell(state) ?? -1 }, r = applyMove(state, move);
    if (!r.ok) { refuse(r.why, move); return; }
    const held = picked === null ? undefined : state.pieces.find(p => p.id === picked);
    const both = held ? applyMove(r.state, { t: 'merge', a: state.nextId, b: held.id }) : null;
    if (!held || !both?.ok) { commit(move, r.state); return; }
    stopHint(); stopCount(); hintedCut = null; settle([held.id]); unpick();
    const merge: Move = { t: 'merge', a: state.nextId, b: held.id };
    history.push(state); state = both.state;
    animSoak(held.id, held.value);
    found('rain'); found('combo'); if (held.value === 9) found('ten');
    opts.onChange?.(state, merge);
  }

  /* ── counting: a look, never a move ── */
  function drawCounted(t: Target) {
    if (t.kind === 'pal') { const v = pals.get(t.id); if (v) drawPal(v); } else { const mv = mons.get(t.id); if (mv) drawMon(mv, (mv.el.dataset.mood as MonsterMood | undefined) ?? baseMood(mv)); }
  }
  function stopCount() {
    cancel(holdTimer); holdTimer = null; cancel(countTimer); countTimer = null;
    const c = counting; counting = null;
    if (c) { const el = c.t.kind === 'pal' ? pals.get(c.t.id)?.el : mons.get(c.t.id)?.el; el?.classList.remove('is-count', 'is-shimmer'); drawCounted(c.t); }
    armShimmer();
  }
  /** Light the dots one after another and say the numbers. Past ten, the full ten comes on at once. */
  function startCount(t: Target, by: 'hold' | 'key' | 'shimmer') {
    const n = t.kind === 'pal' ? state.pieces.find(p => p.id === t.id)?.value : state.monsters.find(m => m.id === t.id && !m.fed)?.want;
    const el = t.kind === 'pal' ? pals.get(t.id)?.el : mons.get(t.id)?.el;
    if (!n || !el) return;
    stopCount(); cancel(shimmerTimer); shimmerTimer = null;
    counting = { t, n, lit: 0, by };
    el.classList.add(by === 'shimmer' ? 'is-shimmer' : 'is-count');
    if (t.kind === 'mon') fx(el, rm ? 'fx-flash' : 'fx-turn', 320);
    const quiet = by === 'shimmer', beat = quiet ? 130 : COUNT_STEP_MS;
    if (!quiet) found('count');
    const step = () => {
      countTimer = null;
      const c = counting; if (!c) return;
      c.lit = c.lit === 0 && n > 10 ? 10 : c.lit + 1;
      if (by === 'hold' && press && c.lit > 1 && c.lit !== 10) press.counted = true;
      drawCounted(t);
      if (!quiet) { if (opts.voice) audio.sayNumber(c.lit, opts.lang); else audio.cue('tap', c.lit); }
      if (c.lit < n) { countTimer = later(beat, step); return; }
      if (!quiet) fx(el, rm ? 'fx-flash' : 'fx-nod', 420);
      if (by !== 'hold') countTimer = later(quiet ? 420 : 1200, stopCount);
    };
    step();
  }
  /** The finger has been down for a while: count, unless it is on its way somewhere (then look again in a moment). */
  function armHold(pr: Press) {
    if (!opts.count) return;
    let x = pr.px, y = pr.py;
    const look = (ms: number) => { holdTimer = later(ms, () => {
      holdTimer = null;
      if (press !== pr || pr.moved || pr.strayed) return;
      if (Math.hypot(pr.px - x, pr.py - y) > STILL_PX) { x = pr.px; y = pr.py; look(STILL_MS); return; }
      startCount(pr.pal !== null ? { kind: 'pal', id: pr.pal } : { kind: 'mon', id: pr.mon! }, 'hold');
    }); };
    holdTimer = later(COUNT_HOLD_MS - STILL_MS, () => { x = pr.px; y = pr.py; look(STILL_MS); });
  }
  let shimmered = 0;
  function armShimmer() {
    cancel(shimmerTimer); shimmerTimer = null;
    if (!opts.count || !opts.showDots || dead || won) return;
    shimmerTimer = later(SHIMMER_MS, () => {
      shimmerTimer = null;
      const list = state.pieces;
      if (press || cut || armed || locked || picked !== null || jobs.size || !list.length) { armShimmer(); return; }
      shimmered += 1;
      startCount({ kind: 'pal', id: list[shimmered % list.length].id }, 'shimmer');
    });
  }

  /* ── selection, targets ── */
  function unpick() {
    const v = picked === null ? undefined : pals.get(picked);
    picked = null;
    if (v) { v.el.classList.remove('is-picked'); palMood(v, 'idle'); }
  }
  function pick(id: number) {
    unpick();
    const v = pals.get(id); if (!v) return;
    picked = id; v.el.classList.add('is-picked'); palMood(v, 'held'); audio.cue('pick');
  }
  let targetEl: HTMLElement | null = null;
  function setTarget(t: Target | null) {
    const el = !t ? null : t.kind === 'pal' ? pals.get(t.id)?.el ?? null : mons.get(t.id)?.el ?? null;
    if (el === targetEl) return;
    targetEl?.classList.remove('is-target'); targetEl = el; el?.classList.add('is-target');
  }
  function showReach(cell: number | null) {
    for (const [c, el] of stones) el.classList.toggle('is-reach', cell !== null && adjacent(state, cell, c) && state.pieces.some(p => p.cell === c));
  }
  /** The pal or monster nearest to this point, within `reach` of its own size. */
  function nearest(x: number, y: number, self: number, reach: number): Target | null {
    let best: Target | null = null, bd = reach;
    for (const v of pals.values()) { if (v.id === self) continue; const d = Math.hypot(v.x - x, v.y - y) / L.cell; if (d < bd) { bd = d; best = { kind: 'pal', id: v.id }; } }
    for (const mv of mons.values()) { const d = Math.hypot(mv.x - x, mv.y - y) / L.mon; if (d < bd) { bd = d; best = { kind: 'mon', id: mv.id }; } }
    return best;
  }
  const moveTo = (id: number, t: Target): Move => (t.kind === 'pal' ? { t: 'merge', a: id, b: t.id } : { t: 'feed', piece: id, monster: t.id });
  function watch(v: PalView | null) {
    for (const mv of mons.values()) {
      if (!v) { mv.el.style.removeProperty('--lx'); mv.el.style.removeProperty('--ly'); continue; }
      const dx = v.x - mv.x, dy = v.y - (mv.y - L.mon * 0.1), d = Math.hypot(dx, dy) || 1;
      mv.el.style.setProperty('--lx', ((dx / d) * 2.8).toFixed(2)); mv.el.style.setProperty('--ly', ((dy / d) * 2.8).toFixed(2));
    }
  }

  /* ── taps ── */
  function tapPal(id: number) {
    const v = pals.get(id); if (!v) return;
    if (armed) { openCut(v); return; }
    if (picked === null) { pick(id); return; }
    if (picked === id) { unpick(); audio.cue('tap'); return; }
    attempt({ t: 'merge', a: picked, b: id });
    if (picked !== null) unpick();
  }
  function tapMonster(id: number) {
    const mv = mons.get(id); if (!mv) return;
    if (picked === null) { fx(mv.el, 'fx-boop', 360); audio.cue('tap'); return; }
    attempt({ t: 'feed', piece: picked, monster: id });
    if (picked !== null) unpick();
  }
  const blocked = () => locked || won || dead;
  const isCloud = (t: Element | null) => !!cloud && !!t && cloud.contains(t);
  const inCut = (t: EventTarget | null) => t instanceof Element && !!t.closest('.ppb-cut-card');

  /* ── pointer input: one pointer per board at a time, captured by this board ── */
  function onDown(e: PointerEvent) {
    lastPointer = Date.now();
    if (inCut(e.target)) return;
    if (cut) { closeCut(); e.preventDefault(); return; }
    if (blocked() || press || (e.pointerType === 'mouse' && e.button !== 0)) return;
    stopHint(); stopCount();
    const t = e.target instanceof Element ? e.target : null;
    const palEl = t?.closest<HTMLElement>('[data-pp-pal]'), monEl = t?.closest<HTMLElement>('[data-pp-monster]');
    const pal = palEl ? Number(palEl.dataset.ppPal) : null, mon = monEl ? Number(monEl.dataset.ppMonster) : null;
    const p = local(e), v = pal === null ? undefined : pals.get(pal);
    if (v) settle([v.id]);
    press = { pointer: e.pointerId, pal: v ? v.id : null, mon, sx: p.x, sy: p.y, ox: v ? v.x - p.x : 0, oy: v ? v.y - p.y : 0, moved: false, touch: e.pointerType === 'touch', lx: p.x, lt: e.timeStamp, lean: 0, target: null, cloud: isCloud(t), px: p.x, py: p.y, strayed: false, counted: false, at: Date.now() };
    v?.el.classList.add('is-press'); if (press.cloud) cloud!.classList.add('is-press');
    if ((v || mon !== null) && !armed) armHold(press);
    try { root.setPointerCapture(e.pointerId); } catch { /* not a live pointer (tests, old browsers) */ }
    e.preventDefault();
  }
  function onMove(e: PointerEvent) {
    const pr = press;
    if (!pr || e.pointerId !== pr.pointer) return;
    const p = local(e), gone = Math.hypot(p.x - pr.sx, p.y - pr.sy);
    pr.px = p.x; pr.py = p.y;
    // Dragging always wins: a finger that has left its spot does not count, and a count that is running stops.
    const wasCounting = counting?.by === 'hold';
    if (gone > COUNT_SLOP && !pr.strayed) { pr.strayed = true; cancel(holdTimer); holdTimer = null; if (wasCounting) stopCount(); }
    if (pr.pal === null) return;
    const v = pals.get(pr.pal); if (!v) { endPress(true); return; }
    if (!pr.moved) {
      if (gone < (pr.touch && !wasCounting ? 10 : 6)) return;
      pr.moved = true;
      if (picked !== null) unpick();
      v.el.classList.remove('is-press'); v.el.classList.add('is-drag'); palMood(v, 'held'); audio.cue('pick');
      if (state.adjacency) showReach(v.cell);
      // Ease the grab point to just under the finger so the pal is not hidden by it.
      pr.ox *= 0.6; pr.oy = pr.oy * 0.6 - (pr.touch ? L.pal * 0.18 : 0);
    }
    v.x = clamp(p.x + pr.ox, L.pal * 0.3, L.w - L.pal * 0.3); v.y = clamp(p.y + pr.oy, L.pal * 0.3, L.h - L.pal * 0.3);
    setPos(v.el, v.x, v.y);
    if (!rm) {
      const dt = Math.max(1, e.timeStamp - pr.lt), vx = (p.x - pr.lx) / dt;
      pr.lean += (clamp(vx * 16, -15, 15) - pr.lean) * 0.4; pr.lx = p.x; pr.lt = e.timeStamp;
      v.el.style.setProperty('--lean', pr.lean.toFixed(1)); v.el.style.setProperty('--sq', clamp(Math.abs(vx) * 0.05, 0, 0.07).toFixed(3));
      cancel(leanTimer);
      leanTimer = later(110, () => { leanTimer = null; pr.lean = 0; v.el.style.setProperty('--lean', '0'); v.el.style.setProperty('--sq', '0'); });
    }
    const near = nearest(v.x, v.y, v.id, 0.95);
    pr.target = near;
    setTarget(near && applyMove(state, moveTo(v.id, near)).ok ? near : null);
    watch(v);
  }
  /** End the current press: a drop when the pal was dragged, a tap otherwise. `abort` just puts things back. */
  function endPress(abort: boolean) {
    const pr = press; if (!pr) return;
    press = null;
    // A press that was counted out (two beats or more) has done its job: letting go is not a tap.
    const counted = pr.counted || (counting?.by === 'hold' && Date.now() - pr.at > COUNT_HOLD_MS + COUNT_STEP_MS);
    stopCount();
    cloud?.classList.remove('is-press');
    try { root.releasePointerCapture(pr.pointer); } catch { /* already gone */ }
    cancel(leanTimer); leanTimer = null;
    setTarget(null); showReach(null); watch(null);
    const v = pr.pal === null ? undefined : pals.get(pr.pal);
    if (v) { v.el.classList.remove('is-press', 'is-drag'); v.el.style.removeProperty('--lean'); v.el.style.removeProperty('--sq'); }
    if (pr.moved) {
      if (!v) return;
      palMood(v, 'idle');
      const drop = abort ? null : nearest(v.x, v.y, v.id, 0.62);
      if (!drop) { place(v); if (!abort) audio.cue('tap'); return; }
      attempt(moveTo(v.id, drop));
      return;
    }
    if (abort || counted) return;
    if (pr.cloud) rainNow();
    else if (v) tapPal(v.id);
    else if (pr.mon !== null) tapMonster(pr.mon);
    else if (picked !== null) unpick();
  }
  function onUp(e: PointerEvent) { lastPointer = Date.now(); if (press && e.pointerId === press.pointer) { endPress(blocked()); e.preventDefault(); } }
  function onCancel(e: PointerEvent) { if (press && e.pointerId === press.pointer) endPress(true); }
  function onClick(e: MouseEvent) {
    if (e.detail > 0 && Date.now() - lastPointer < 800) return; // the pointer handlers already took this tap
    if (inCut(e.target) || blocked()) return;
    if (cut) { closeCut(); return; }
    stopHint(); stopCount();
    const t = e.target instanceof Element ? e.target : null;
    const palEl = t?.closest<HTMLElement>('[data-pp-pal]'), monEl = t?.closest<HTMLElement>('[data-pp-monster]');
    if (isCloud(t)) { rainNow(); return; }
    if (palEl) tapPal(Number(palEl.dataset.ppPal)); else if (monEl) tapMonster(Number(monEl.dataset.ppMonster));
  }
  /** Keyboard: C counts the pal (or the monster's sign) that has the focus. */
  function onKey(e: KeyboardEvent) {
    if (!opts.count || e.key.toLowerCase() !== 'c' || e.repeat || e.metaKey || e.ctrlKey || e.altKey || blocked() || cut || press) return;
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-pp-pal],[data-pp-monster]') : null; if (!el) return;
    e.preventDefault(); stopHint();
    startCount(el.dataset.ppPal ? { kind: 'pal', id: Number(el.dataset.ppPal) } : { kind: 'mon', id: Number(el.dataset.ppMonster) }, 'key');
  }
  root.addEventListener('keydown', onKey);
  const stop = (e: Event) => e.preventDefault();
  root.addEventListener('pointerdown', onDown); root.addEventListener('pointermove', onMove);
  root.addEventListener('pointerup', onUp); root.addEventListener('pointercancel', onCancel);
  root.addEventListener('lostpointercapture', onCancel);
  root.addEventListener('click', onClick); root.addEventListener('contextmenu', stop); root.addEventListener('dragstart', stop);

  /* ── scissors ── */
  function setArmed(on: boolean) { armed = on; root.classList.toggle('is-cut', on); if (on) stopCount(); if (!on) closeCut(); else if (picked !== null) unpick(); }
  function nearestEmpty(cell: number): number | null {
    const { cols } = state; let best: number | null = null, bd = Infinity;
    for (const c of emptyCells(state)) { const d = Math.hypot((c % cols) - (cell % cols), Math.floor(c / cols) - Math.floor(cell / cols)); if (d < bd) { bd = d; best = c; } }
    return best;
  }
  function closeCut() { if (!cut) return; cut.el.remove(); cut = null; }
  function openCut(v: PalView) {
    closeCut(); settle([v.id]);
    const p = state.pieces.find(q => q.id === v.id); if (!p) return;
    const probe: Move = { t: 'split', piece: p.id, left: 1, cell: nearestEmpty(p.cell) ?? -1 };
    const dry = applyMove(state, probe);
    if (!dry.ok) { refuse(dry.why, probe); return; }
    audio.cue('tap');
    const value = p.value, el = document.createElement('div'); el.className = 'ppb-cut'; el.dataset.ppCut = '';
    const per = value > 10 ? 10 : value;
    const cardW = Math.min(L.w * 0.96, 460) - 44;
    // A short board (a phone on its side) puts the two buttons beside the pair, and everything is sized to the height.
    const short = L.h < 400, nRows = Math.ceil(value / 10);
    const cp = short ? clamp(L.h * 0.3, 60, 104) : clamp(Math.min(L.w * 0.22, L.h * 0.2), 64, 104);
    const fixed = (short ? 20 + 8 : 28 + 24 + 64) + cp + 16 + 4 * (nRows - 1) + 14;
    el.style.setProperty('--cp', `${cp}px`);
    el.style.setProperty('--ds', `${clamp(Math.min(cardW / (per + 0.8), (L.h - fixed) / (nRows * 1.45)), 16, 46)}px`);
    let rows = '';
    for (let r = 0; r * 10 < value; r += 1) {
      rows += '<div class="ppb-cut-row">';
      for (let i = r * 10 + 1; i <= Math.min(value, r * 10 + 10); i += 1) rows += `<button type="button" class="ppb-cut-dot" data-pp-cut-dot="${i}" aria-label="${i}"><i></i></button>`;
      rows += '</div>';
    }
    el.innerHTML = `<div class="ppb-cut-card${short ? ' is-short' : ''}"><div class="ppb-cut-pair"><span class="ppb-cut-pal" data-side="l"></span><span class="ppb-cut-sc">${SCISSORS}</span><span class="ppb-cut-pal" data-side="r"></span></div>`
      + `<div class="ppb-cut-dots">${rows}</div>`
      + `<div class="ppb-cut-btns"><button type="button" class="ppb-cut-btn ppb-cut-no" data-pp-cut-cancel aria-label="✕">${CROSS}</button><button type="button" class="ppb-cut-btn ppb-cut-ok" data-pp-cut-ok aria-label="✓">${TICK}</button></div></div>`;
    const hinted = hintedCut && hintedCut.piece === p.id && hintedCut.left >= 1 && hintedCut.left < value ? hintedCut.left : 0;
    const me = { el, id: p.id, k: hinted || Math.max(1, Math.floor(value / 2)) };
    if (hinted) el.querySelector('[data-pp-cut-ok]')!.classList.add('is-hint'); // the hand showed the way here: the tick is what comes next
    const left = el.querySelector<HTMLElement>('[data-side=l]')!, right = el.querySelector<HTMLElement>('[data-side=r]')!;
    const dots = [...el.querySelectorAll<HTMLElement>('[data-pp-cut-dot]')];
    const draw = (bump: boolean) => {
      el.dataset.left = String(me.k); el.dataset.right = String(value - me.k);
      left.innerHTML = palSvg(me.k, { dots: opts.showDots }); right.innerHTML = palSvg(value - me.k, { dots: opts.showDots });
      const lc = palColor(me.k).dark, rc = palColor(value - me.k), rk = rc.dark === lc ? rc.body : rc.dark; // two equal halves still need two colours
      dots.forEach((d, i) => { d.style.setProperty('--k', i < me.k ? lc : rk); d.classList.toggle('is-edge', i === me.k - 1 && (i + 1) % 10 !== 0); });
      if (bump && !rm) for (const s of [left, right]) { s.classList.remove('fx-pop'); void s.offsetWidth; s.classList.add('fx-pop'); }
    };
    const setK = (k: number) => { const nk = clamp(k, 1, value - 1); if (nk === me.k) return; me.k = nk; audio.cue('tap', nk); draw(true); };
    // Tap a dot, or slide a finger along the row: the cut sits just after the dot being touched.
    const dotOf = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>('[data-pp-cut-dot]') : null);
    el.addEventListener('click', e => {
      const t = e.target instanceof Element ? e.target : null;
      const d = dotOf(t);
      if (d) { setK(Number(d.dataset.ppCutDot)); return; }
      if (t?.closest('[data-pp-cut-cancel]')) { audio.cue('tap'); closeCut(); return; }
      if (t?.closest('[data-pp-cut-ok]')) { const id = me.id, k = me.k; closeCut(); const q = state.pieces.find(x => x.id === id), cell = q ? nearestEmpty(q.cell) : null; if (q) attempt({ t: 'split', piece: id, left: k, cell: cell ?? -1 }); }
    });
    el.addEventListener('pointermove', e => {
      if (e.pointerType === 'mouse' && e.buttons === 0) return;
      const d = dotOf(typeof document.elementFromPoint === 'function' ? document.elementFromPoint(e.clientX, e.clientY) : null);
      if (d && el.contains(d)) setK(Number(d.dataset.ppCutDot));
    });
    draw(false);
    cut = me; root.append(el);
  }

  /* ── hint ── */
  function stopHint() { hintOff?.(); hintOff = null; }
  function hint(move: Move) {
    stopHint();
    if (dead || won) return;
    hintedCut = move.t === 'split' ? { piece: move.piece, left: move.left } : null;
    stopCount();
    const raining = move.t === 'rain', fromV = raining ? undefined : pals.get(move.t === 'merge' ? move.a : move.piece);
    if (raining ? !cloud : !fromV) return;
    const toV = move.t === 'merge' ? pals.get(move.b) : undefined, toM = move.t === 'feed' ? mons.get(move.monster) : undefined;
    const els = [raining ? cloud : fromV?.el, toV?.el, toM?.el].filter((e): e is HTMLButtonElement => !!e);
    els.forEach(e => e.classList.add('is-hint'));
    const hand = document.createElement('div'); hand.className = 'ppb-hand no-tr'; hand.innerHTML = HAND;
    const hs = clamp(L.pal * 0.55, 34, 64); hand.style.setProperty('--hs', `${hs}px`);
    root.append(hand);
    const from = fromV ? { x: fromV.x, y: fromV.y + L.pal * 0.12 } : { x: cloudHome.x, y: cloudHome.y + L.cloud * 0.12 }, to = toV ? { x: toV.x, y: toV.y + L.pal * 0.12 } : toM ? { x: toM.x, y: toM.y + L.mon * 0.12 } : from;
    const at = (p: { x: number; y: number }, s = 1) => { hand.style.transform = `translate(${p.x - hs * 0.375}px,${p.y - hs * 0.08}px) scale(${s})`; };
    const mine = new Set<Timer>();
    const h = (ms: number, fn: () => void) => { const t = later(ms, () => { mine.delete(t); fn(); }); mine.add(t); };
    hintOff = () => { mine.forEach(cancel); hand.remove(); els.forEach(e => e.classList.remove('is-hint')); };
    const cycle = (k: number) => {
      hand.classList.add('no-tr'); at(from, 1.15); void hand.offsetWidth; hand.style.opacity = '1';
      h(380, () => { hand.classList.remove('no-tr'); at(from === to ? from : to, from === to ? 0.9 : 1); });
      h(1350, () => { hand.style.opacity = '0'; });
      h(1650, () => { if (k < 2) cycle(k + 1); else stopHint(); });
    };
    cycle(0);
    audio.cue('tap');
  }

  /* ── start ── */
  layout(); sync(false); armShimmer();
  if (cloud && !rm) later(1500, () => cloud.classList.remove('is-enter'));
  const relayout = () => { if (dead) return; endPress(true); stopHint(); closeCut(); layout(); sync(false); };
  let ro: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => { if (root.clientWidth !== L.w || (root.style.height === '' && root.clientHeight !== L.h)) relayout(); });
    ro.observe(host);
  } else if (typeof window !== 'undefined') window.addEventListener('resize', relayout);

  return {
    getState: () => state,
    applyMove(move) {
      if (dead || won) return false;
      const r = applyMove(state, move);
      if (!r.ok) return false;
      // If the player is holding the pal the outside move uses, let go of it first.
      const used = move.t === 'merge' ? [move.a, move.b] : move.t === 'rain' ? [] : [move.piece];
      if (press && press.pal !== null && used.includes(press.pal)) endPress(true);
      if (picked !== null && used.includes(picked)) unpick();
      const keep = picked;
      commit(move, r.state);
      if (keep !== null && pals.has(keep) && picked === null && !won) { picked = keep; pals.get(keep)!.el.classList.add('is-picked'); palMood(pals.get(keep)!, 'held'); }
      return true;
    },
    undo() {
      if (won || dead || !history.length) return false;
      endPress(true); stopHint(); closeCut(); hintedCut = null;
      state = history.pop()!;
      audio.cue('undo'); sync(true);
      opts.onChange?.(state, null);
      return true;
    },
    canUndo: () => history.length > 0 && !won,
    reset() {
      if (dead) return;
      endPress(true); stopHint(); closeCut(); cancel(winTimer); winTimer = null; hintedCut = null;
      state = initialState(opts.puzzle); history = []; picked = null; won = false; celebrated = false;
      sync(true);
      opts.onChange?.(state, null);
    },
    hint,
    armScissors(on) { if (!dead) setArmed(on && !won); },
    setStuck(on) {
      if (dead || stuck === on) return;
      stuck = on; root.classList.toggle('is-stuck', on);
      cancel(stuckTimer); stuckTimer = null;
      // Only the monsters that are simply waiting change face; one that is chewing or shaking its head finishes first.
      for (const mv of mons.values()) if (mv.el.dataset.mood === 'hungry' || mv.el.dataset.mood === 'worried') drawMon(mv, baseMood(mv));
      // The cue waits for the sound of the move that caused it.
      if (on && !won) stuckTimer = later(650, () => { stuckTimer = null; if (stuck && !won) audio.cue('stuck'); });
    },
    setLocked(v) { locked = v; if (v) { endPress(true); stopCount(); closeCut(); } },
    setOptions(patch) { opts = { ...opts, ...patch }; if (!dead) { closeCut(); sync(false); } },
    destroy() {
      if (dead) return;
      dead = true;
      for (const t of timers) clearTimeout(t);
      timers.clear(); jobs.clear(); fxTimers.clear(); hintOff = null; press = null;
      ro?.disconnect();
      if (!ro && typeof window !== 'undefined') window.removeEventListener('resize', relayout);
      root.remove();
    }
  };
}
