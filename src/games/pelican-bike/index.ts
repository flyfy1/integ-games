import type { GameController, GameModule, GameServices } from '../../core/game-types';
import { siteLang } from '../../core/site-lang';
import { syntheticKeys } from '../_shared/gamepad-kit';
import { createPelicanAudio } from './audio';
import { cueFor, CUES_KEY, drawCue, hasRidden, readCues } from './cues';
import type { Cue, Move, Via } from './cues';
import progressAdapter from './progress-adapter';
import { HISCORE_KEY, LEGACY_KEY, legacyFrom, readBook, readHiScore, readLegacy, resumeStage, stageOpen, STAGES_KEY, STORM_KEY, stormOpen as stormOpenIn } from './save';
import { cycle, item, nextUnlock, sanitizeLook, SLOTS, starTotal } from './cosmetics';
import type { Look } from './cosmetics';
import { decode, encode, ghostKey, newRecorder, poseAt, record, stageHash } from './ghost';
import type { GhostTrack } from './ghost';
import { COASTS, coastOf, LEVELS, ORDER, ROWS, stageLabel } from './levels';
import { drawBackground, drawEntities, drawHazards, drawHUD, drawOverlay, drawPelican, drawPursuer, drawStorm, drawTile, drawWater, setView } from './render';
import type { Hit, UiResult } from './render';
import { below, chaseX, createSim, medalsFor, mergeBest, noInput, respawn, STEP, stepSim } from './sim';
import type { Sim, SimEvent, StageBest } from './sim';
import { H, PH, PW, T, THEMES, W } from './theme';
import type { Particle, Popup } from './types';

const ACCENT = '#ff9f1c';

export { stageOpen };
/** The next stage on the same coast, or -1 after its finale. */
export function nextInCoast(id: number): number {
  const st = COASTS[coastOf(id)]?.stages ?? [];
  const i = st.indexOf(id);
  return i >= 0 && i + 1 < st.length ? st[i + 1] : -1;
}
const zh = () => siteLang() === 'zh';

function clamp(v: number, a: number, b: number) { return v < a ? a : v > b ? b : v; }
function lerp(a: number, b: number, t: number) { return a + (b - a) * t; }
// Cosmetic only (particles, shake): gameplay itself is deterministic and lives in sim.ts.
function rand(a: number, b: number) { return a + Math.random() * (b - a); }

type EmitOpt = { ang?: number; sp?: number; v0?: number; v1?: number; vx?: number; vy?: number; g?: number; s0?: number; s1?: number; d0?: number; d1?: number; col?: string | string[]; fish?: boolean };
type State = 'title' | 'playing' | 'levelclear' | 'victory' | 'wardrobe';

export const pelicanBike: GameModule = {
  meta: {
    slug: 'pelican-bike',
    title: 'Pelican Pedal',
    category: 'action',
    description: 'Pedal a breezy pelican along four coasts, from dawn beach to storm reef, hopping, gliding and sprinting to each lighthouse.',
    instructions: 'A/D or Arrows ride; Space/W/Up hops, press again to flap, hold to glide. Shift sprints. Find 3 stars per stage and beat the par time for medals.',
    accent: ACCENT,
    mechanic: 'Pedal, flap jump, glide and dash'
  },
  progress: progressAdapter,
  mount(host: HTMLElement, services: GameServices): GameController {
    const isZh = zh();
    const inVersus = !!host.closest?.('[data-versus-seat]');
    const root = document.createElement('div');
    root.dataset.pelicanBike = '';
    root.style.cssText = 'position:relative;width:100%;min-width:0;max-width:1400px;margin:0 auto;overflow:hidden;display:flex;flex-direction:column;align-items:center;justify-content:center;touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;';

    const canvas = document.createElement('canvas');
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'application');
    canvas.setAttribute('aria-label', isZh ? '鹈鹕骑行记' : 'Pelican Pedal');
    canvas.style.cssText = 'display:block;border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,0.45);outline:none;background:#0b1020;touch-action:none;';
    root.append(canvas);

    const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;

    // Input state
    const keys = noInput();
    let jumpQueued = false, diveQueued = false;
    /** Keyboard, touch or controller, whichever spoke last: the button pictures follow it. */
    let via: Via = isTouchDevice && !inVersus ? 'touch' : 'key';
    const releaseAll = () => { keys.left = keys.right = keys.down = keys.jump = keys.turbo = false; jumpQueued = diveQueued = false; };

    // On-screen controls: a slide pad for left/right, sprint and hop buttons, and a pause button.
    let touchControls: HTMLDivElement | null = null;
    let padEl: HTMLDivElement | null = null;
    const touchCleanups: (() => void)[] = [];
    if (isTouchDevice && !inVersus) {
      touchControls = document.createElement('div');
      const round = 'border-radius:50%;border:2px solid rgba(255,255,255,0.5);color:#fff;touch-action:none;display:flex;align-items:center;justify-content:center;padding:0;font-weight:800;-webkit-tap-highlight-color:transparent;';
      touchControls.innerHTML = `
        <div data-pad role="group" aria-label="${isZh ? '左右骑行' : 'Ride left or right'}" style="pointer-events:auto;position:relative;width:150px;height:76px;border-radius:38px;flex:none;background:rgba(255,255,255,0.16);border:2px solid rgba(255,255,255,0.5);display:flex;touch-action:none;overflow:hidden;">
          <span data-half="left" style="flex:1;display:flex;align-items:center;justify-content:center;color:#fff;font-size:30px;">◀</span>
          <span style="width:2px;background:rgba(255,255,255,0.35);margin:14px 0;"></span>
          <span data-half="right" style="flex:1;display:flex;align-items:center;justify-content:center;color:#fff;font-size:30px;">▶</span>
        </div>
        <button type="button" data-btn="pause" aria-label="${isZh ? '暂停' : 'Pause'}" style="${round}pointer-events:auto;flex:none;width:40px;height:40px;background:rgba(255,255,255,0.12);font-size:16px;">Ⅱ</button>
        <div style="position:relative;display:flex;gap:8px;align-items:center;pointer-events:auto;flex:none;">
          <button type="button" data-btn="dive" aria-label="${isZh ? '俯冲' : 'Dive'}" style="${round}position:absolute;left:1px;bottom:83px;width:56px;height:56px;background:rgba(29,53,87,0.72);font-size:26px;visibility:hidden;">⤓</button>
          <button type="button" data-btn="turbo" aria-label="${isZh ? '冲刺' : 'Sprint'}" style="${round}width:58px;height:58px;background:rgba(255,255,255,0.16);color:#ffe66d;font-size:24px;">⚡</button>
          <button type="button" data-btn="jump" aria-label="${isZh ? '跳跃' : 'Hop'}" style="${round}width:80px;height:80px;background:rgba(255,159,28,0.5);font-size:32px;">⤒</button>
        </div>`;
      root.append(touchControls);
      padEl = touchControls.querySelector<HTMLDivElement>('[data-pad]');
    }

    host.replaceChildren(root);
    canvas.focus({ preventScroll: true });

    const ctx = canvas.getContext('2d');
    const audio = createPelicanAudio(() => services.sound.muted);

    // ---- Layout: world zoom and UI scale are separate so the HUD stays readable on a phone ----
    let SC = 1, VW = W, UI = 1, uw = W, uh = H, portrait = false, padL = 0, frame = 0;
    function layout() {
      const availW = Math.max(240, Math.min(root.clientWidth || W, host.clientWidth || W, (document.documentElement.clientWidth || W)));
      const vh = window.innerHeight || 800;
      const immersive = !!root.closest('.is-immersive');
      const seatH = inVersus ? host.clientHeight : 0;
      portrait = isTouchDevice && !inVersus && availW < 640 && vh > availW * 1.15;
      let cssW: number, cssH: number;
      if (portrait || (inVersus && availW < 640)) {
        // A narrow screen (or a split-screen seat) zooms in: fewer tiles across, bigger pelican.
        VW = clamp(availW / 0.65, 560, 760);
        cssW = availW; cssH = Math.round(availW * H / VW);
      } else if (isTouchDevice && immersive && !inVersus) {
        cssH = Math.min(vh, availW * H / 800);
        VW = clamp(availW / cssH * H, 800, 1120);
        cssW = Math.round(cssH * VW / H);
      } else {
        const maxH = seatH > 120 ? seatH : immersive ? vh : Math.max(240, vh - 150);
        VW = W;
        cssH = Math.min(availW * H / W, maxH); cssW = cssH * W / H;
      }
      canvas.style.width = `${Math.round(cssW)}px`;
      canvas.style.height = `${Math.round(cssH)}px`;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const pw = Math.max(1, Math.round(cssW * dpr)), ph = Math.max(1, Math.round(cssH * dpr));
      if (canvas.width !== pw) canvas.width = pw;
      if (canvas.height !== ph) canvas.height = ph;
      SC = canvas.height / H;
      VW = canvas.width / SC;
      const k = clamp(cssW / 960, 1, 2);
      UI = dpr * k; uw = canvas.width / UI; uh = canvas.height / UI;
      // The shell's full-screen close button sits over the top-left corner: slide the hearts out from under it.
      const exit = document.querySelector('.immersive-exit');
      padL = 0;
      if (exit && immersive) {
        const er = exit.getBoundingClientRect(), cr = canvas.getBoundingClientRect();
        if (er.width > 0 && er.bottom > cr.top + 4 && er.right > cr.left + 4 && er.left < cr.right) padL = Math.max(0, (er.right - cr.left + 6) / k);
      }
      if (touchControls) {
        touchControls.style.cssText = portrait
          ? 'display:flex;justify-content:space-between;align-items:center;width:100%;box-sizing:border-box;padding:16px 4px 4px;gap:4px;'
          : 'position:absolute;inset:auto 0 10px 0;display:flex;justify-content:space-between;align-items:flex-end;padding:0 14px;pointer-events:none;z-index:10;opacity:0.7;';
      }
    }
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(layout) : null;
    ro?.observe(root);
    window.addEventListener('resize', layout);
    layout();

    // ---- Progress ----
    let hiScore = readHiScore(services.storage);
    // Normal and storm bests are kept apart ('stages' is the original key, by stage id). Read here, at mount: an
    // account sync may have raised them since the page loaded.
    const bests = readBook(services.storage, STAGES_KEY);
    const stormBests = readBook(services.storage, STORM_KEY);
    // Decided once per device, the first time this version loads: did the save already have progress on the original stages?
    let legacy = readLegacy(services.storage);
    if (legacy === null) { legacy = legacyFrom(bests); services.storage.set(LEGACY_KEY, legacy); }
    const legacyChain = legacy;
    /** Reaching any lighthouse teaches the dive; it is read off the save, never stored. */
    const learned = () => hasRidden(bests, stormBests);
    const done = readCues(services.storage, learned());
    const isOpen = (id: number) => stageOpen(id, bests, legacyChain);
    const coastOpen = (ci: number) => isOpen(COASTS[ci].stages[0]);
    const firstFresh = () => resumeStage(bests, legacyChain);
    /** A coast's storm remixes open together once all three of its stages are cleared. */
    const stormOpen = (id: number) => stormOpenIn(id, bests);
    let storm = false;
    // Cosmetics: earned with stars, chosen in the wardrobe, saved under 'look'.
    const stars = () => starTotal(bests, stormBests);
    let look: Look = sanitizeLook(services.storage.get<unknown>('look', null), stars());
    let wRow = 0;
    const paint = () => item(look.paint)?.col[0] ?? '#e63946';
    function openWardrobe() { if (state !== 'title' || paused) return; audio.click(); state = 'wardrobe'; stateT = 0; wRow = 0; }
    function wardrobeCycle(dir: number) {
      look = cycle(look, SLOTS[wRow], dir, stars()); audio.click();
      services.storage.set('look', look);
    }
    const modeOpen = (id: number) => (storm ? stormOpen(id) : isOpen(id));
    const modeBests = () => (storm ? stormBests : bests);

    let state: State = 'title';
    let paused = false, userPaused = false, stateT = 0;
    let sel = firstFresh();
    let sim: Sim = createSim(sel);
    audio.setTheme(LEVELS[sel].theme);
    let baseScore = 0, result: UiResult | null = null;
    let particles: Particle[] = [], popups: Popup[] = [];
    let camX = 0, lookDir = 1, shakeT = 0, shakeM = 0, bannerT = 0, gtime = 0, acc = 0;
    let hits: Hit[] = [];
    // A brand-new player starts out on the first stage; the clock waits for the first press.
    let waiting = false;
    let cue: Cue | null = null, cueT = 0, freezeT = 0, airT = 0, fallT = 0, glideT = 0, turboT = 0, bubbleT = 0;
    let rings: { x: number; y: number; t: number }[] = [];
    let stormHintT = 0, cannonSeen = false;
    // Ghost of the best ride on this stage (and mode), and the recorder for the current ride.
    let ghost: GhostTrack | null = null, rec = newRecorder(), ghostHash = '', splitIdx = 0, ghostDelta: number | null = null;
    let reported = 0;
    // Read-only view for tests: the same objects the title screen is drawn from.
    (root as unknown as { __pelican: unknown }).__pelican = {
      get state() { return state; }, get sel() { return sel; }, get sim() { return sim; }, get storm() { return storm; },
      get cue() { return cue; }, get waiting() { return waiting; }, get done() { return [...done]; },
      get stars() { return stars(); }, get hiScore() { return hiScore; }, bests, stormBests, legacyChain,
      open: (id: number) => isOpen(id), stormOpen: (id: number) => stormOpen(id)
    };

    function shake(mag: number, dur: number) { if (services.isReducedMotion) return; shakeM = Math.max(shakeM, mag); shakeT = Math.max(shakeT, dur); }
    function addPopup(x: number, y: number, txt: string, col = '#fff', sz = 18) { popups.push({ x, y, vy: -55, txt, col, sz, t: 0, d: 0.9 }); }
    function emit(x: number, y: number, n: number, opt: EmitOpt) {
      if (particles.length > 260) return;
      if (services.isReducedMotion && n > 1) n = Math.ceil(n / 2);
      for (let i = 0; i < n; i++) {
        const a = (opt.ang ?? 0) + rand(-(opt.sp ?? Math.PI), opt.sp ?? Math.PI);
        const v = rand(opt.v0 ?? 40, opt.v1 ?? 160);
        particles.push({
          x: x + rand(-4, 4), y: y + rand(-4, 4),
          vx: Math.cos(a) * v + (opt.vx || 0), vy: Math.sin(a) * v + (opt.vy || 0),
          g: opt.g ?? 420, sz: rand(opt.s0 ?? 3, opt.s1 ?? 7),
          col: Array.isArray(opt.col) ? opt.col[i % opt.col.length] : (opt.col || '#fff'),
          t: 0, d: rand(opt.d0 ?? 0.3, opt.d1 ?? 0.65), fish: opt.fish
        });
      }
    }

    const camTarget = () => clamp(sim.P.x + PW / 2 - VW * 0.4 + lookDir * VW * 0.1 + sim.P.vx * 0.16, 0, Math.max(0, sim.worldW - VW));
    function snapCamera() { lookDir = 1; camX = camTarget(); }

    function startStage(idx: number, carry: number, report = true) {
      baseScore = carry;
      sim = createSim(idx, carry, { storm, dive: learned() });
      waiting = false; cue = null; cueT = freezeT = airT = fallT = glideT = turboT = 0; rings = [];
      audio.setTheme(LEVELS[idx].theme);
      ghostHash = stageHash(idx, storm);
      ghost = decode(services.storage.get<unknown>(ghostKey(idx, storm), null), ghostHash);
      rec = newRecorder(); splitIdx = 0; ghostDelta = null;
      particles = []; popups = []; result = null; acc = 0;
      releaseHeldJump();
      snapCamera();
      bannerT = 2.4; state = 'playing'; stateT = 0; userPaused = false;
      reported = sim.score;
      if (report) services.reportScore(sim.score);
    }
    function releaseHeldJump() { jumpQueued = diveQueued = false; }
    /** The first press of a brand-new player's first ride starts the clock. */
    function wake() { if (waiting && !paused) { waiting = false; services.reportScore(sim.score); } }
    /** A move has been done: its picture never comes back. */
    function did(move: Move) {
      if (done.has(move)) return;
      done.add(move);
      services.storage.set(CUES_KEY, [...done]);
      if (cue?.move === move) cue = null;
      if (move === 'burst' || move === 'dive') services.track?.('pelican_find', { what: move });
    }
    function toTitle() {
      state = 'title'; stateT = 0; userPaused = false;
      if (storm && !stormOpen(sel)) storm = false;
      sim = createSim(sel, 0, { storm }); audio.setTheme(LEVELS[sel].theme);
      particles = []; popups = []; camX = 0;
    }
    function pickStage(i: number) {
      if (i < 0 || i >= LEVELS.length || !modeOpen(i) || i === sel) return;
      sel = i; audio.click();
      sim = createSim(sel, 0, { storm }); audio.setTheme(LEVELS[sel].theme); camX = 0;
    }

    function finishStage(e: SimEvent) {
      audio.win();
      addPopup(e.x, e.y, isZh ? `过关! +${e.n}` : `CLEAR! +${e.n}`, '#ffe66d', 20);
      emit(e.x, e.y - 60, 30, { col: ['#ffe66d', '#fff', '#ff9f1c', '#7ae582'], v0: 90, v1: 280, d0: 0.5, d1: 1 });
      const firstEver = !learned();
      const medals = medalsFor(sim);
      const run: StageBest = { time: Math.round(sim.time * 10) / 10, fish: sim.fishGot, stars: sim.starGot, medals };
      const book = sim.storm ? stormBests : bests;
      const prev = book[sim.lv];
      const merged = mergeBest(prev, run);
      const newBest = !!prev && (run.time < prev.time || (merged.medals !== prev.medals));
      book[sim.lv] = merged;
      services.storage.set(sim.storm ? STORM_KEY : STAGES_KEY, book);
      record(rec, sim.time, { ...sim.P, ground: sim.P.ground });
      if (!prev || sim.time < prev.time) services.storage.set(ghostKey(sim.lv, sim.storm), encode(rec, ghostHash, sim.time));
      ghostDelta = ghost ? Math.round((sim.time - ghost.time) * 10) / 10 : null;
      result = { medals, newBest, timeBonus: sim.timeBonus, ghostDelta, learned: firstEver };
      state = 'levelclear'; stateT = 0;
      releaseAll();
      // How much of the game is cleared; exactly 1 (the shell's "whole game complete") only when every stage is.
      services.reportComplete(bests.filter(Boolean).length / LEVELS.length);
    }

    function onEvent(e: SimEvent) {
      switch (e.k) {
        case 'jump':
          did('jump');
          audio.jump();
          emit(e.x, e.y, 7, { col: ['#fff', '#f2d49b'], ang: -Math.PI / 2, sp: 1.1, v0: 40, v1: 110, g: 260, d0: 0.2, d1: 0.4 });
          break;
        case 'flap':
          did('flap');
          audio.jump(); audio.flap();
          emit(e.x, e.y, 9, { col: ['#fff', '#cde8ff'], ang: Math.PI / 2, sp: 0.9, v0: 60, v1: 150, g: 120, d0: 0.25, d1: 0.45 });
          break;
        case 'land':
          emit(e.x, e.y, 5, { col: ['#fff', '#e5bb7b'], ang: -Math.PI / 2, sp: 1.2, v0: 25, v1: 80, g: 240, d0: 0.15, d1: 0.3 });
          break;
        case 'fish':
          audio.fish();
          addPopup(e.x, e.y - 10, e.s ? `+${e.n} ${e.s}` : `+${e.n}`, '#ffe66d', e.s ? 19 : 17);
          emit(e.x, e.y, 9, { col: ['#ff9f1c', '#ffbf69', '#ffffff'], v0: 50, v1: 150, d0: 0.2, d1: 0.45 });
          break;
        case 'star':
          audio.star();
          addPopup(e.x, e.y - 14, isZh ? `金星 ${sim.starGot}/${sim.starTot}  +500` : `STAR ${sim.starGot}/${sim.starTot}  +500`, '#ffe66d', 21);
          emit(e.x, e.y, 24, { col: ['#ffe66d', '#fff', '#ff9f1c'], v0: 80, v1: 260, d0: 0.4, d1: 0.8 });
          break;
        case 'stomp':
          audio.stomp(); shake(5, 0.14);
          addPopup(e.x, e.y - 14, isZh ? '踩扁! +200' : 'STOMP! +200', '#ffe66d', 18);
          emit(e.x, e.y, 14, { col: ['#ff6b6b', '#ffd166', '#fff'], v0: 70, v1: 200 });
          break;
        case 'pouch':
          audio.pouch(); bubbleT = 0;
          // The very first time, the world holds its breath for a moment so the pouch is seen filling.
          if (!done.has('burst') && !services.isReducedMotion) freezeT = 0.15;
          emit(e.x + sim.P.dir * 14, e.y, 12, { col: ['#ffd23f', '#fff6c9', '#ffb703'], v0: 40, v1: 130, g: -60, d0: 0.35, d1: 0.7 });
          break;
        case 'burst':
          did('burst');
          audio.burst(); shake(3, 0.1);
          emit(e.x, e.y, 26, { col: ['#9fe6ff', '#ffffff', '#4cc9f0'], ang: Math.PI / 2, sp: 0.3, v0: 180, v1: 460, g: 500, s0: 4, s1: 9, d0: 0.35, d1: 0.7 });
          emit(e.x, e.y, 4, { col: ['#ff9f1c', '#ffbf69'], ang: Math.PI / 2, sp: 0.6, v0: 160, v1: 320, g: 500, s0: 8, s1: 10, d0: 0.6, d1: 0.9, fish: true });
          break;
        case 'dive':
          did('dive');
          audio.dive();
          break;
        case 'thud':
          audio.thud(); shake(4, 0.12);
          rings.push({ x: e.x, y: e.y, t: 0 });
          emit(e.x - 10, e.y - 3, 6, { col: ['#fff', '#e5bb7b'], ang: Math.PI, sp: 0.45, v0: 90, v1: 220, g: 120, d0: 0.2, d1: 0.42 });
          emit(e.x + 10, e.y - 3, 6, { col: ['#fff', '#e5bb7b'], ang: 0, sp: 0.45, v0: 90, v1: 220, g: 120, d0: 0.2, d1: 0.42 });
          break;
        case 'crate':
          if (e.s === 'dive') audio.smash(); else audio.stomp();
          addPopup(e.x, e.y - 20, '+50', '#ffe66d', 17);
          emit(e.x, e.y, 14, { col: ['#d99b52', '#a46830', '#ffe1a8'], v0: 60, v1: 200 });
          break;
        case 'spring':
          if (e.s === 'cannon') {
            audio.cannon(); shake(7, 0.2); rings.push({ x: e.x, y: e.y + 12, t: 0 });
            if (!cannonSeen) { cannonSeen = true; addPopup(e.x, e.y - 60, isZh ? '弹簧炮！' : 'Spring cannon!', '#ffe66d', 24); services.track?.('pelican_find', { what: 'cannon' }); }
          } else { audio.spring(); shake(4, 0.12); }
          emit(e.x, e.y, 12, { col: ['#ff6b6b', '#ffd166', '#fff'], ang: -Math.PI / 2, sp: 0.8, v0: 80, v1: 220 });
          break;
        case 'hurt':
          audio.hurt(); shake(8, 0.25);
          addPopup(e.x, e.y - 26, isZh ? '好痛！' : 'OUCH!', '#ff8a8a', 19);
          emit(e.x, e.y, 12, { col: ['#fff', '#f4d35e', '#ee6c4d'], s0: 4, s1: 8, v0: 70, v1: 210 });
          break;
        case 'die':
          shake(10, 0.3);
          if (e.s === 'wave' || e.s === 'gull') {
            audio.splash();
            addPopup(e.x, e.y - 40, e.s === 'wave' ? (isZh ? '被浪卷走！' : 'SWEPT AWAY!') : (isZh ? '被海鸥抓住！' : 'SNATCHED!'), '#bfe9ff', 21);
            emit(e.x, e.y, 22, { col: e.s === 'wave' ? ['#9fe6ff', '#ffffff', '#3aa8dd'] : ['#ffffff', '#cfd8e6', '#ffd166'], v0: 90, v1: 260 });
          } else if (e.s === 'water') {
            audio.splash();
            addPopup(e.x, e.y - 40, isZh ? '落水啦！' : 'SPLASH!', '#bfe9ff', 21);
            emit(e.x, e.y, 26, { col: ['#9fe6ff', '#ffffff', '#3aa8dd'], ang: -Math.PI / 2, sp: 0.9, v0: 120, v1: 320, g: 520 });
          } else {
            audio.over();
            addPopup(e.x, e.y - 40, isZh ? '摔车了！' : 'WIPEOUT!', '#ff8a8a', 21);
            emit(e.x, e.y, 22, { col: ['#fff', '#ff6b6b', '#ffd166'], v0: 90, v1: 280 });
          }
          break;
        case 'check': {
          audio.check();
          addPopup(e.x, e.y - 10, isZh ? '存档点！生命回满' : 'CHECKPOINT! FULL HP', '#7ae582', 18);
          // Split against the best ride's ghost at the same checkpoint.
          rec.splits.push(sim.time);
          const gs = ghost?.sp[splitIdx++];
          if (gs !== undefined) {
            const d = sim.time - gs;
            addPopup(e.x, e.y - 40, `${d <= 0 ? '−' : '+'}${Math.abs(d).toFixed(1)}s`, d <= 0 ? '#7ae582' : '#ff8a8a', 20);
          }
          emit(e.x, e.y + 10, 18, { col: ['#7ae582', '#ffd166', '#fff'], v0: 60, v1: 200 });
          break;
        }
        case 'oneup':
          audio.oneup(); addPopup(e.x, e.y, isZh ? '生命 +1' : 'HP +1', '#ff8a8a', 20);
          break;
        case 'creak':
          audio.crumble();
          break;
        case 'crumble':
          if (e.s === 'pier' && (e.x < camX - 40 || e.x > camX + VW + 40)) break;
          if (e.s !== 'pier') audio.crumble();
          emit(e.x, e.y, e.s === 'pier' ? 4 : 12, { col: ['#c9935b', '#9e6b3b', '#e5bb7b'], v0: 40, v1: 150 });
          break;
        case 'jelly':
          if (e.x > camX - 40 && e.x < camX + VW + 40) {
            audio.splash();
            emit(e.x, e.y, 8, { col: ['#9fe6ff', '#ffffff'], ang: -Math.PI / 2, sp: 0.6, v0: 80, v1: 200, g: 520 });
          }
          break;
        case 'respawn':
          snapCamera(); releaseHeldJump();
          break;
        case 'clear':
          finishStage(e);
          break;
      }
    }

    // ---- Actions shared by keyboard, pad and touch ----
    function primaryAction() {
      if (paused) return;
      if (state === 'wardrobe') { audio.click(); state = 'title'; stateT = 0; return; }
      if (userPaused) { userPaused = false; audio.click(); return; }
      if (state === 'title') { audio.click(); startStage(sel, 0); }
      else if (state === 'levelclear') {
        if (stateT < 0.7) return; // a hop mashed at the finish line must not skip the results
        audio.click();
        // The score carries along a coast; each coast is a fresh run, so a single score stays on the old scale.
        const next = nextInCoast(sim.lv);
        if (next >= 0) { sel = next; startStage(next, sim.score); }
        else { state = 'victory'; stateT = 0; audio.win(); }
      } else if (state === 'victory') {
        if (stateT < 0.7) return;
        audio.click();
        const after = ORDER[ORDER.indexOf(sim.lv) + 1];
        if (after !== undefined && modeOpen(after)) sel = after;
        toTitle();
      }
    }
    function retryAction() {
      if (paused) return;
      if (state === 'playing' && !sim.P.dead) { audio.click(); userPaused = false; respawn(sim); }
      else if (state === 'levelclear' && stateT >= 0.4) { audio.click(); startStage(sim.lv, baseScore); }
    }
    function togglePause() {
      if (state !== 'playing' || paused) return;
      userPaused = !userPaused; audio.click(); releaseAll();
    }

    /** Keys from the other seat in split-screen, or typed into a text field, are not ours. */
    function foreign(e: KeyboardEvent): boolean {
      const t = (e.composedPath?.()[0] ?? e.target) as Element | null;
      if (!t || !(t instanceof Element)) return false;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t as HTMLElement).isContentEditable) return true;
      const tgt = e.target instanceof Element ? e.target : t;
      const seat = tgt.closest('[data-versus-seat]');
      return !!seat && !seat.contains(root);
    }

    const onKey = (e: KeyboardEvent, down: boolean) => {
      if (foreign(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const c = e.code || '', k = e.key;
      const isLeft = c === 'ArrowLeft' || c === 'KeyA' || k === 'ArrowLeft';
      const isRight = c === 'ArrowRight' || c === 'KeyD' || k === 'ArrowRight';
      const isDown = c === 'ArrowDown' || c === 'KeyS' || k === 'ArrowDown';
      const isTurbo = c === 'ShiftLeft' || c === 'ShiftRight' || k === 'Shift' || c === 'KeyX' || c === 'KeyJ';
      const isJump = c === 'Space' || k === ' ' || c === 'ArrowUp' || k === 'ArrowUp' || c === 'KeyW' || c === 'KeyZ' || c === 'KeyK';
      if (down && (isLeft || isRight || isDown || isTurbo || isJump)) { via = syntheticKeys.has(e) ? 'pad' : 'key'; wake(); }
      const isEnter = c === 'Enter' || c === 'NumpadEnter' || k === 'Enter';
      if (isLeft) keys.left = down;
      if (isRight) keys.right = down;
      if (isDown) keys.down = down;
      if (isTurbo) keys.turbo = down;
      if (isJump) {
        if (down && !keys.jump && !e.repeat) jumpQueued = true;
        keys.jump = down;
      }
      if (isLeft || isRight || isDown || isJump) e.preventDefault();
      if (!down || e.repeat) return;
      if (state === 'wardrobe' && !paused) {
        if (isLeft) wardrobeCycle(-1);
        else if (isRight) wardrobeCycle(1);
        else if (c === 'ArrowDown' || c === 'KeyS') { wRow = (wRow + 1) % SLOTS.length; audio.click(); }
        else if (c === 'ArrowUp' || c === 'KeyW') { wRow = (wRow + SLOTS.length - 1) % SLOTS.length; audio.click(); }
        else if (isEnter || c === 'Escape' || c === 'KeyC' || c === 'Space') primaryAction();
        return;
      }
      if (c === 'KeyC' && state === 'title') { openWardrobe(); return; }
      if (state === 'title' && !paused) {
        if (isLeft) stepStage(-1);
        if (isRight) stepStage(1);
        if (/^Digit[1-9]$/.test(c)) pickCoast(Number(c.slice(5)) - 1);
      }
      if (c === 'KeyR' || k === 'r' || k === 'R') retryAction();
      if (c === 'KeyT' && state === 'title') toggleStorm();
      if (c === 'KeyP') togglePause();
      if (isEnter || c === 'Space' || k === ' ') primaryAction();
    };
    const keydownHandler = (e: KeyboardEvent) => onKey(e, true);
    const keyupHandler = (e: KeyboardEvent) => onKey(e, false);
    window.addEventListener('keydown', keydownHandler);
    window.addEventListener('keyup', keyupHandler);
    window.addEventListener('blur', releaseAll);

    let diveShown = false;
    // Touch controls binding
    if (touchControls && padEl) {
      const pad = padEl;
      const halves = { left: pad.querySelector<HTMLElement>('[data-half="left"]'), right: pad.querySelector<HTMLElement>('[data-half="right"]') };
      let padPointer = -1;
      const paintPad = () => {
        if (halves.left) halves.left.style.background = keys.left ? 'rgba(255,255,255,0.4)' : 'transparent';
        if (halves.right) halves.right.style.background = keys.right ? 'rgba(255,255,255,0.4)' : 'transparent';
      };
      const padMove = (e: PointerEvent) => {
        const r = pad.getBoundingClientRect();
        const dir = e.clientX < r.left + r.width / 2 ? -1 : 1;
        if (state === 'title' || state === 'wardrobe') { keys.left = keys.right = false; return; }
        keys.left = dir < 0; keys.right = dir > 0; paintPad();
      };
      const padDown = (e: PointerEvent) => {
        e.preventDefault(); via = 'touch'; wake();
        padPointer = e.pointerId;
        try { pad.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
        if ((state === 'title' || state === 'wardrobe') && !paused) {
          const r = pad.getBoundingClientRect();
          const d = e.clientX < r.left + r.width / 2 ? -1 : 1;
          if (state === 'wardrobe') wardrobeCycle(d); else stepStage(d);
          return;
        }
        padMove(e);
      };
      const padUp = (e: PointerEvent) => { if (e.pointerId !== padPointer) return; padPointer = -1; keys.left = keys.right = false; paintPad(); };
      pad.addEventListener('pointerdown', padDown);
      pad.addEventListener('pointermove', (e) => { if (e.pointerId === padPointer) padMove(e); });
      pad.addEventListener('pointerup', padUp);
      pad.addEventListener('pointercancel', padUp);
      pad.addEventListener('contextmenu', (e) => e.preventDefault());

      const bindBtn = (name: string, onDown: () => void, onUp: () => void) => {
        const b = touchControls!.querySelector<HTMLButtonElement>(`[data-btn="${name}"]`);
        if (!b) return;
        const base = b.style.background;
        let id = -1;
        b.addEventListener('pointerdown', (e) => {
          e.preventDefault(); id = e.pointerId; via = 'touch';
          if (name !== 'pause') wake();
          try { b.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
          b.style.background = 'rgba(255,255,255,0.5)'; onDown();
        });
        const up = (e: PointerEvent) => { if (e.pointerId !== id) return; id = -1; b.style.background = base; onUp(); };
        b.addEventListener('pointerup', up);
        b.addEventListener('pointercancel', up);
        b.addEventListener('contextmenu', (e) => e.preventDefault());
      };
      bindBtn('turbo', () => { keys.turbo = true; }, () => { keys.turbo = false; });
      bindBtn('jump', () => {
        if (state !== 'playing' || userPaused) { primaryAction(); return; }
        if (!keys.jump) jumpQueued = true;
        keys.jump = true;
      }, () => { keys.jump = false; });
      bindBtn('dive', () => { if (state === 'playing' && !userPaused && diveShown) diveQueued = true; }, () => undefined);
      bindBtn('pause', () => {
        if (state === 'playing' && !paused) host.dispatchEvent(new CustomEvent('integ:pause-request', { bubbles: true }));
      }, () => undefined);
      touchCleanups.push(() => { padPointer = -1; });
    }

    const pointerHandler = (e: PointerEvent) => {
      if (paused) return;
      canvas.focus({ preventScroll: true });
      if (state === 'playing' && !userPaused) return;
      const r = canvas.getBoundingClientRect();
      const ux = (e.clientX - r.left) / Math.max(1, r.width) * uw, uy = (e.clientY - r.top) / Math.max(1, r.height) * uh;
      const hit = hits.find((h) => ux >= h.x && ux <= h.x + h.w && uy >= h.y && uy <= h.y + h.h);
      if (hit?.act.startsWith('stage:')) {
        const i = Number(hit.act.slice(6));
        if (i === sel) primaryAction(); else pickStage(i);
      } else if (hit?.act.startsWith('coast:')) pickCoast(Number(hit.act.slice(6)));
      else if (hit?.act === 'storm') toggleStorm();
      else if (hit?.act === 'wardrobe') openWardrobe();
      else if (hit?.act.startsWith('look:')) { const [, row, d] = hit.act.split(':'); wRow = Number(row); wardrobeCycle(Number(d)); }
      else if (hit?.act.startsWith('row:')) { wRow = Number(hit.act.slice(4)); audio.click(); }
      else if (state === 'wardrobe' && !hit) return;
      else if (hit?.act === 'retry') retryAction();
      else if (hit || state === 'title' || userPaused) primaryAction();
    };
    canvas.addEventListener('pointerdown', pointerHandler);

    function updateFx(dt: number) {
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.t += dt; if (p.t >= p.d) { particles.splice(i, 1); continue; }
        p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      }
      for (let i = popups.length - 1; i >= 0; i--) {
        const p = popups[i];
        p.t += dt; if (p.t >= p.d) { popups.splice(i, 1); continue; }
        p.y += p.vy * dt; p.vy *= Math.pow(0.94, dt * 60);
      }
      for (const r of rings) r.t += dt;
      rings = rings.filter((r) => r.t < 0.35);
    }

    /** Which button picture to show, and which moves have just been done. */
    function updateCue(dt: number) {
      const P = sim.P, air = !P.ground && P.coyote <= 0 && !P.dead;
      airT = air ? airT + dt : 0;
      fallT = air && P.vy > 0 ? fallT + dt : 0;
      glideT = P.gliding ? glideT + dt : 0;
      turboT = P.turbo ? turboT + dt : 0;
      if (glideT > 0.3) did('glide');
      if (turboT > 0.2) did('sprint');
      if (!done.has('ride') && keys.right && P.x > sim.spawnX + 60) did('ride');
      const next = cueFor(sim, done, fallT);
      cueT += dt;
      if (next) { if (next.move !== cue?.move || next.press !== cue.press) cueT = 0; cue = next; }
      // A crate goes by in a blink: the dive picture stays a moment longer while there is still ground to dive at.
      else if (cue && (cue.move !== 'dive' || !air || P.diving || cueT > 0.6 || !below(sim, 600))) cue = null;
    }

    function update(dt: number) {
      gtime += dt; stateT += dt;
      audio.step(state === 'playing' && userPaused ? 'paused' : state === 'playing' || state === 'title' ? state : 'idle');
      if (shakeT > 0) shakeT = Math.max(0, shakeT - dt);
      updateFx(dt);

      if (stormHintT > 0) stormHintT = Math.max(0, stormHintT - dt);
      if (state === 'title' || state === 'wardrobe') {
        camX = (gtime * 45) % Math.max(1, sim.worldW - VW);
        jumpQueued = diveQueued = false;
        return;
      }
      if (state !== 'playing' || userPaused) { jumpQueued = diveQueued = false; return; }
      if (waiting) { cue = { move: 'ride', press: 0 }; return; }
      if (freezeT > 0) { freezeT -= dt; return; }
      if (bannerT > 0) bannerT = Math.max(0, bannerT - dt);

      acc = Math.min(acc + dt, 0.1);
      while (acc >= STEP && state === 'playing') {
        acc -= STEP;
        keys.jumpPressed = jumpQueued; jumpQueued = false;
        keys.dive = diveQueued; diveQueued = false;
        stepSim(sim, keys, STEP);
        keys.jumpPressed = keys.dive = false;
        if (!sim.cleared) record(rec, sim.time, sim.P);
        if (sim.events.length) {
          const evs = sim.events; sim.events = [];
          evs.forEach(onEvent);
          if (freezeT > 0) acc = 0;
        }
        if (sim.score !== reported) {
          reported = sim.score;
          services.reportScore(sim.score);
          if (sim.score > hiScore) { hiScore = sim.score; services.storage.set(HISCORE_KEY, hiScore); }
        }
      }

      if (state === 'playing') updateCue(dt);
      const P = sim.P;
      if (!P.dead) {
        if (P.burst && (bubbleT -= dt) <= 0) { bubbleT = 0.4; emit(P.x + PW / 2 + P.dir * 20, P.y + 8, 1, { col: ['#ffe27a'], s0: 4, s1: 6, v0: 8, v1: 20, vx: P.vx * 0.5, g: -130, d0: 0.6, d1: 0.9 }); }
        if (P.turbo && Math.random() < dt * 34) emit(P.x + (P.dir > 0 ? 0 : PW), P.y + PH - 6, 1, { col: ['#ffd166', '#ff8c42', '#fff'], s0: 3, s1: 6, v0: 20, v1: 60, g: -40, d0: 0.18, d1: 0.32 });
        if (P.gliding && Math.random() < dt * 18) emit(P.x + PW / 2, P.y + 20, 1, { col: '#fff', s0: 2, s1: 4, v0: 10, v1: 35, g: 30, d0: 0.25, d1: 0.45 });
        const trail = item(look.trail)?.col ?? [];
        if (trail.length && Math.abs(P.vx) > 120 && Math.random() < dt * (services.isReducedMotion ? 10 : 30)) {
          const col = look.trail === 'rainbow' ? trail[Math.floor(gtime * 8) % trail.length] : trail;
          emit(P.x + (P.dir > 0 ? 2 : PW - 2), P.y + PH - 12, 1, { col, s0: 3, s1: 5.5, v0: 5, v1: 25, vx: -P.dir * 30, g: look.trail === 'bubbles' ? -60 : 0, d0: 0.4, d1: 0.7 });
        }
        lookDir = lerp(lookDir, P.dir, 1 - Math.exp(-dt * 3.2));
        camX = lerp(camX, camTarget(), 1 - Math.exp(-dt * 7));
      }
      // In a chase the view never drifts behind the pursuer: it keeps the front just in frame, so the screen rolls on.
      const cx = chaseX(sim);
      if (cx > -1e9) camX = Math.min(Math.max(0, sim.worldW - VW), Math.max(camX, cx - VW * 0.12));
    }

    function render() {
      if (!ctx) return;
      setView(VW);
      ctx.setTransform(SC, 0, 0, SC, 0, 0);
      const curTheme = LEVELS[sim.lv].theme;
      const th = THEMES[curTheme];
      drawBackground(ctx, curTheme, camX, gtime);

      ctx.save();
      const sx = shakeT > 0 ? (Math.random() - 0.5) * shakeM * 2 : 0;
      const sy = shakeT > 0 ? (Math.random() - 0.5) * shakeM * 2 : 0;
      const cam = Math.round(camX * SC) / SC; // snap to device pixels: no shimmer between tiles
      ctx.translate(-cam + sx, sy);

      const c0 = Math.max(0, Math.floor(camX / T) - 1);
      const c1 = Math.min(sim.cols - 1, Math.ceil((camX + VW) / T) + 1);
      for (let r = 0; r < ROWS; r++) {
        for (let c = c0; c <= c1; c++) {
          const ch = sim.grid[r][c];
          if (ch !== '.' && ch !== 'x') drawTile(ctx, sim.grid, r, c, c * T, r * T, th, gtime);
        }
      }

      drawHazards(ctx, sim, camX, gtime, services.isReducedMotion);
      drawEntities(ctx, sim.goal, sim.checks, sim.springs, sim.movers, sim.crumbles, sim.items, sim.enemies, camX, gtime, isZh);
      if (ghost && (state === 'playing' || state === 'levelclear')) {
        const g = poseAt(ghost, sim.time);
        if (!g.dead && g.x > camX - 80 && g.x < camX + VW + 80) {
          ctx.globalAlpha = 0.36;
          drawPelican(ctx, { x: g.x, y: g.y, dir: g.dir, sx: 1, sy: 1, tilt: g.air ? -0.12 : 0, wheel: g.x * 0.095, pedal: g.x * 0.055, pouch: 0, flap: g.gliding ? gtime * 16 : 0, gliding: g.gliding, inv: 0, dead: false, vx: 300 }, gtime, { hat: look.hat, paint: paint() });
          ctx.globalAlpha = 0.7;
          ctx.font = '800 13px sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#ffffff';
          ctx.fillText(isZh ? '最佳' : 'BEST', g.x + PW / 2, g.y - 18);
          ctx.globalAlpha = 1;
        }
      }
      for (const r of rings) {
        ctx.globalAlpha = 1 - r.t / 0.35; ctx.strokeStyle = '#fff'; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.ellipse(r.x, r.y - 2, 14 + r.t * 170, 4 + r.t * 26, 0, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.globalAlpha = 1;
      if (sim.P.diving && !sim.P.dead) {
        ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 3.5; ctx.lineCap = 'round';
        for (const dx of [-13, 12]) { ctx.beginPath(); ctx.moveTo(sim.P.x + PW / 2 + dx, sim.P.y - 10); ctx.lineTo(sim.P.x + PW / 2 + dx, sim.P.y - 58); ctx.stroke(); }
      }
      if (state !== 'title' && state !== 'wardrobe') drawPelican(ctx, sim.P, gtime, { hat: look.hat, paint: paint() });
      if (sim.chaseSpeed && state !== 'title') drawPursuer(ctx, sim.chaseKind, chaseX(sim), sim.P.y, camX, gtime);

      for (const p of particles) {
        ctx.globalAlpha = 1 - p.t / p.d;
        ctx.fillStyle = p.col;
        ctx.beginPath();
        if (p.fish) { ctx.ellipse(p.x, p.y, p.sz, p.sz * 0.55, 0, 0, Math.PI * 2); ctx.moveTo(p.x - p.sz * 0.7, p.y); ctx.lineTo(p.x - p.sz * 1.6, p.y - p.sz * 0.6); ctx.lineTo(p.x - p.sz * 1.6, p.y + p.sz * 0.6); ctx.fill(); continue; }
        ctx.arc(p.x, p.y, p.sz * (1 - p.t / p.d * 0.5), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      const showCue = state === 'playing' && !userPaused ? cue : null;
      if (showCue) {
        const k = clamp(UI / SC, 1, 1.7);
        drawCue(ctx, showCue, via, clamp(sim.P.x + PW / 2, camX + 50 * k, camX + VW - 50 * k), Math.max(100 * k, sim.P.y - 22 - 34 * k), k, gtime, services.isReducedMotion);
      }
      paintButtons(showCue);
      const popScale = Math.max(1, UI / SC * 0.82); // keep score pop-ups readable when the world is zoomed out
      for (const p of popups) {
        ctx.globalAlpha = Math.min(1, (1 - p.t / p.d) * 2);
        ctx.font = `800 ${Math.round(p.sz * popScale)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = '#141b2d';
        ctx.lineWidth = 4;
        ctx.lineJoin = 'round';
        const px = clamp(p.x, camX + 70, camX + VW - 70);
        ctx.strokeText(p.txt, px, p.y);
        ctx.fillStyle = p.col;
        ctx.fillText(p.txt, px, p.y);
      }
      ctx.globalAlpha = 1;
      ctx.restore();

      drawWater(ctx, th, camX, gtime);
      if (sim.storm) drawStorm(ctx, sim.P.x - camX + PW / 2, sim.P.y + PH / 2, gtime, services.isReducedMotion);

      ctx.setTransform(UI, 0, 0, UI, 0, 0);
      const ui = {
        uw, uh, padL, touch: isTouchDevice, isZh, gtime,
        state: (state === 'playing' && userPaused ? 'paused' : state) as 'title' | 'playing' | 'paused' | 'levelclear' | 'victory' | 'wardrobe',
        stars: stars(), look, wRow, paintCol: paint(), nextLook: nextUnlock(stars()) ?? null,
        P: sim.P, lv: state === 'title' ? sel : sim.lv, label: stageLabel(state === 'title' ? sel : sim.lv), par: sim.par,
        stormHint: stormHintT > 0, via, stateT, flashEnergy: state === 'playing' && cue?.move === 'sprint',
        chaseGap: sim.chaseSpeed ? sim.P.x - chaseX(sim) : Infinity, coast: coastOf(state === 'title' ? sel : sim.lv), coastOpen: COASTS.map((_c, i) => coastOpen(i)),
        progress: sim.P.x / Math.max(1, sim.goal.x), time: sim.time, deaths: sim.deaths, bannerT,
        fishGot: sim.fishGot, fishTot: sim.fishTot, starGot: sim.starGot, starTot: sim.starTot,
        score: sim.score, hiScore, sel, open: LEVELS.map((_l, i) => modeOpen(i)), bests, stormBests, result,
        storm: state === 'title' ? storm : sim.storm, stormOpen: stormOpen(state === 'title' ? sel : sim.lv)
      };
      if (state !== 'title' && state !== 'wardrobe') drawHUD(ctx, ui);
      hits = drawOverlay(ctx, ui);
      if (root.dataset.state !== ui.state) {
        root.dataset.state = ui.state;
        const pauseBtn = touchControls?.querySelector<HTMLElement>('[data-btn="pause"]');
        if (pauseBtn) pauseBtn.style.visibility = ui.state === 'playing' ? 'visible' : 'hidden';
      }
      root.dataset.pelicanStage = String(sim.lv + 1);
    }

    /** Touch: the dive button is there only while there is air to dive through, and the button a picture asks for glows. */
    const btnEls = touchControls ? {
      ride: touchControls.querySelector<HTMLElement>('[data-half="right"]'), jump: touchControls.querySelector<HTMLElement>('[data-btn="jump"]'),
      sprint: touchControls.querySelector<HTMLElement>('[data-btn="turbo"]'), dive: touchControls.querySelector<HTMLElement>('[data-btn="dive"]')
    } : null;
    let glowing: HTMLElement | null = null;
    function paintButtons(c: Cue | null) {
      if (!btnEls) return;
      const show = state === 'playing' && !userPaused && !paused && sim.canDive && !sim.P.dead && airT > 0.1;
      if (show !== diveShown && btnEls.dive) { diveShown = show; btnEls.dive.style.visibility = show ? 'visible' : 'hidden'; if (!show) diveQueued = false; }
      const el = !c ? null : c.move === 'ride' ? btnEls.ride : c.move === 'sprint' ? btnEls.sprint : c.move === 'dive' ? btnEls.dive : btnEls.jump;
      if (glowing && glowing !== el) glowing.style.boxShadow = '';
      glowing = el;
      if (el) { const g = Math.round(8 + Math.sin(gtime * 9) * 6), col = c?.move === 'burst' ? '#ffd23f' : '#ffffff'; el.style.boxShadow = `${c?.move === 'ride' ? 'inset ' : ''}0 0 ${g}px ${Math.round(g / 2)}px ${col}`; }
    }

    function stepStage(d: number) {
      const pos = ORDER.indexOf(sel) + d;
      if (pos >= 0 && pos < ORDER.length) pickStage(ORDER[pos]);
    }
    function pickCoast(ci: number) {
      if (ci < 0 || ci >= COASTS.length || !coastOpen(ci)) return;
      const st = COASTS[ci].stages;
      if (storm && !stormOpen(st[0])) { storm = false; }
      const b = modeBests();
      const id = st.find((k) => modeOpen(k) && !b[k]) ?? st.filter(modeOpen).pop() ?? st[0];
      if (id === sel) { sim = createSim(sel, 0, { storm }); return; }
      pickStage(id);
    }
    function toggleStorm() {
      if (state !== 'title' || paused) return;
      if (!stormOpen(sel)) { audio.click(); stormHintT = 2.5; return; }
      storm = !storm; audio.click();
      sim = createSim(sel, 0, { storm });
    }

    // Read-only handle for automated play-tests.
    Object.defineProperty(root, '__sim', { get: () => sim, configurable: true });

    // Nothing ridden yet: no panel to read first, straight out onto the first stage (which waits for the first press).
    if (!learned()) { startStage(ORDER[0], 0, false); waiting = true; }

    let raf = 0;
    let lastT = performance.now();
    function loop(now: number) {
      const dt = Math.min(0.05, Math.max(0, (now - lastT) / 1000));
      lastT = now;
      if (!paused) update(dt);
      if (++frame % 45 === 0 && isTouchDevice) layout();
      render();
      raf = requestAnimationFrame(loop);
    }
    raf = requestAnimationFrame(loop);

    return {
      pause() { paused = true; releaseAll(); },
      resume() { paused = false; lastT = performance.now(); },
      restart() {
        paused = false;
        releaseAll();
        startStage(state === 'title' || state === 'victory' ? sel : sim.lv, 0);
      },
      destroy() {
        cancelAnimationFrame(raf);
        ro?.disconnect();
        window.removeEventListener('resize', layout);
        window.removeEventListener('keydown', keydownHandler);
        window.removeEventListener('keyup', keyupHandler);
        window.removeEventListener('blur', releaseAll);
        canvas.removeEventListener('pointerdown', pointerHandler);
        touchCleanups.forEach((fn) => fn());
        audio.destroy();
        host.replaceChildren();
      }
    };
  }
};

export default pelicanBike;
