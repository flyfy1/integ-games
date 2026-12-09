import type { GameController, GameModule, GameServices } from '../../core/game-types';
import { createAudio } from './audio';
import { createI18n, defaultLang, isLang, type I18n, type Lang } from './i18n';
import { iconSvg } from './icons';
import { LEVELS, levelById, type LevelDef } from './levels';
import { createRenderer } from './render';
import { DXY, parseLevel, slide, solve, starsFor, startState, type Dir, type Level, type State } from './rules';
import { analyze, distanceOf, hintFrom, type Analysis } from './solver';
import { STYLES } from './styles';

/**
 * Frost Glide shell: stage, HUD, level menu, input and the frame loop. Rules live in rules.ts (pure), the hint and
 * the "out of reach" check in solver.ts, the picture in render.ts and the sound in audio.ts. Every move is applied
 * to the sim at once and the renderer plays the slide after it, so a buffered key or a fast swipe is never lost.
 */
type Save = { v: 1; best: Record<string, number>; last?: string; lang?: Lang };
const SAVE_KEY = 'save';
function loadSave(services: GameServices): Save {
  const raw = services.storage.get<Partial<Save> | null>(SAVE_KEY, null);
  const best: Record<string, number> = {};
  if (raw && typeof raw.best === 'object' && raw.best) for (const [k, v] of Object.entries(raw.best)) if (typeof v === 'number' && v > 0 && levelById(k)) best[k] = v;
  return { v: 1, best, last: typeof raw?.last === 'string' && levelById(raw.last) ? raw.last : undefined, lang: isLang(raw?.lang) ? raw!.lang : undefined };
}

type Play = {
  level: LevelDef; board: Level; state: State; start: State;
  history: { state: State; moves: number }[]; moves: number;
  analysis: Analysis | null; won: boolean; stuckShown: boolean; hints: number;
};

const KEY_DIR: Record<string, Dir> = { ArrowUp: 'U', ArrowDown: 'D', ArrowLeft: 'L', ArrowRight: 'R', w: 'U', s: 'D', a: 'L', d: 'R', W: 'U', S: 'D', A: 'L', D: 'R' };
const h = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string | boolean | undefined> = {}, html = '') => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (v === undefined || v === false) continue; if (k === 'class') el.className = String(v); else el.setAttribute(k, v === true ? '' : String(v)); }
  if (tag === 'button') el.setAttribute('type', 'button');
  if (html) el.innerHTML = html;
  return el;
};
/** A level is open once the one before it (or it) has been cleared; the first is always open. */
export const unlockedIds = (best: Record<string, number>) => {
  const open = new Set<string>();
  LEVELS.forEach((l, i) => { if (i === 0 || best[LEVELS[i - 1].id] !== undefined || best[l.id] !== undefined) open.add(l.id); });
  return open;
};
export const totalStars = (best: Record<string, number>) => LEVELS.reduce((n, l) => n + (best[l.id] === undefined ? 0 : starsFor(best[l.id], l.par)), 0);

export const frostGlide: GameModule = {
  meta: {
    slug: 'frost-glide', title: 'Frost Glide', category: 'puzzle',
    description: 'A lantern spirit on a frozen lake: it slides until something stops it. Gather the star shards, flip the gates and glide into the light.',
    instructions: 'Swipe to slide; the spirit only stops when it hits an ice block. Reach the light gate, which opens once you hold every star shard. Crossing a switch swaps the amber and violet gates, and a closed gate is a wall. Keys: arrows or WASD slide, Z undo, R reset, H hint, L levels.',
    accent: '#8fe9ff', mechanic: 'Slide on ice until something stops you'
  },
  mount(host: HTMLElement, services: GameServices): GameController {
    let save = loadSave(services);
    let i18n: I18n = createI18n(save.lang ?? defaultLang());
    const reduced = () => services.isReducedMotion;
    const writeSave = () => { try { services.storage.set(SAVE_KEY, save); } catch { /* storage full or blocked: play on */ } };

    const root = h('div', { class: 'fg', tabindex: '0', role: 'application', 'aria-label': 'Frost Glide', 'data-frost-glide': '' });
    const style = h('style'); style.textContent = STYLES;
    // The canvas stays the first <canvas> in the stage: the arcade's gamepad bridge sends its keys there.
    const canvas = h('canvas', { class: 'fg-canvas', 'aria-hidden': 'true' });
    const head = h('div', { class: 'fg-head' });
    const top = h('div', { class: 'fg-top' });
    const title = h('div', { class: 'fg-title' });
    const counter = h('div', { class: 'fg-count', 'aria-live': 'polite' });
    top.append(title, counter);
    const tip = h('div', { class: 'fg-tip' });
    head.append(top, tip);
    const banner = h('div', { class: 'fg-banner', role: 'status', hidden: true });
    const bar = h('div', { class: 'fg-bar' });
    const btn = (key: 'undo' | 'reset' | 'hint' | 'levels', glyph: string) => { const b = h('button', { class: `fg-btn fg-${key}`, 'data-act': key }); b.innerHTML = `<span aria-hidden="true">${glyph}</span><b></b>`; bar.append(b); return b; };
    const undoBtn = btn('undo', '↶'), resetBtn = btn('reset', '⟲'), hintBtn = btn('hint', '?'), levelsBtn = btn('levels', '☰');
    const card = h('div', { class: 'fg-card', hidden: true });
    root.append(style, canvas, head, banner, bar, card);
    host.replaceChildren(root);

    const audio = createAudio(services);
    const renderer = createRenderer(canvas, reduced, {
      depart: (tiles) => audio.slide(tiles),
      cell: (cell, held, opened) => { if (cell.gem >= 0) { audio.shard(held); if (opened) audio.cue('open'); } if (cell.sw) audio.cue('switch'); },
      arrive: (_dir, _tiles, win) => { if (!win) audio.cue('bump'); }
    });
    let play: Play | null = null;
    let destroyed = false, paused = false, raf = 0;
    let cardTimer: ReturnType<typeof setTimeout> | null = null, stuckTimer: ReturnType<typeof setTimeout> | null = null, winTimer: ReturnType<typeof setTimeout> | null = null;

    const labels = () => {
      root.setAttribute('aria-label', i18n.t('title'));
      undoBtn.querySelector('b')!.textContent = i18n.t('undo'); resetBtn.querySelector('b')!.textContent = i18n.t('reset');
      hintBtn.querySelector('b')!.textContent = i18n.t('hint'); levelsBtn.querySelector('b')!.textContent = i18n.t('levels');
    };
    labels();

    // ---------------------------------------------------------------- sizing
    const layout = () => {
      if (destroyed) return;
      const immersive = host.classList.contains('is-immersive') || (typeof document !== 'undefined' && document.fullscreenElement === host);
      root.classList.toggle('is-immersive', immersive);
      const css = getComputedStyle(host), pad = (a: string, b: string) => (parseFloat(a) || 0) + (parseFloat(b) || 0);
      const hw = host.clientWidth - pad(css.paddingLeft, css.paddingRight);
      const width = hw > 40 ? hw : 360;
      let height: number;
      if (immersive && host.clientHeight > 0) height = host.clientHeight - pad(css.paddingTop, css.paddingBottom);
      else if (width < 560) height = Math.min(Math.max(window.innerHeight - 170, 440), width * 1.6);
      else height = Math.min(Math.max(window.innerHeight - 220, 460), Math.min(680, width * 0.7));
      height = Math.floor(height);
      root.style.setProperty('--fg-h', `${height}px`);
      root.classList.toggle('compact', width < 460);
      const ratio = Math.min(2.5, window.devicePixelRatio || 1);
      const pw = Math.round(width * ratio), ph = Math.round(height * ratio);
      if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
      renderer.resize(width, height, ratio, { top: head.offsetHeight + 16, bottom: bar.offsetHeight + 16, left: 6, right: 6 });
    };
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(layout);
    observer?.observe(host);
    window.addEventListener('resize', layout);

    // ---------------------------------------------------------------- level flow
    function hud() {
      if (!play) return;
      const lv = play.level;
      title.innerHTML = `<small>${i18n.t('level', { n: lv.index + 1, total: LEVELS.length })}</small><strong></strong>`;
      title.querySelector('strong')!.textContent = lv.name[i18n.lang];
      counter.innerHTML = `<span>${i18n.t('moves', { n: `<b>${play.moves}</b>` })}</span><span class="fg-par">${i18n.t('par', { n: lv.par })}</span>`;
      undoBtn.disabled = !play.history.length;
    }
    function showTip(lv: LevelDef) {
      // Tips are our own static level data (levels.ts), with <b> marks for the tinted words.
      tip.innerHTML = `${iconSvg(lv.icon)}<span>${lv.tip[i18n.lang]}</span>`;
    }
    const clearTimers = () => { for (const t of [cardTimer, stuckTimer, winTimer]) if (t) clearTimeout(t); cardTimer = stuckTimer = winTimer = null; };

    function startLevel(lv: LevelDef) {
      closeCard(); hideBanner(); clearTimers();
      const board = parseLevel(lv.rows);
      const start = startState(board);
      play = { level: lv, board, state: start, start, history: [], moves: 0, analysis: analyze(board), won: false, stuckShown: false, hints: 0 };
      if (lv.index >= 0) { save.last = lv.id; writeSave(); }
      showTip(lv);
      hud();
      layout();
      renderer.setLevel(board, start, performance.now());
      root.focus({ preventScroll: true });
    }

    function applyMove(dir: Dir): boolean {
      if (!play || play.won || paused) return false;
      audio.unlock();
      const r = slide(play.board, play.state, dir);
      const now = performance.now();
      if (!r) { renderer.nope(dir); audio.cue('nope'); return false; }
      play.history.push({ state: play.state, moves: play.moves });
      play.state = { x: r.x, y: r.y, m: r.m, g: r.g }; play.moves++;
      renderer.move(r, dir, now);
      hideBanner();
      if (r.win) win();
      else { hud(); checkStuck(true); }
      return true;
    }

    /** Says so when the gate can no longer be reached; after a move it waits for the slide to land. */
    function checkStuck(afterSlide = false) {
      if (stuckTimer) { clearTimeout(stuckTimer); stuckTimer = null; }
      if (!play || play.won) return;
      const p = play, dead = distanceOf(p.board, p.analysis, p.state) === -1;
      if (!dead) { p.stuckShown = false; return; }
      const say = () => { stuckTimer = null; if (play !== p || p.won || destroyed) return; if (!p.stuckShown) audio.cue('stuck'); p.stuckShown = true; showBanner(i18n.t('stuck'), true); };
      const wait = afterSlide ? Math.max(0, renderer.busyUntil - performance.now()) : 0;
      if (wait > 0) stuckTimer = setTimeout(say, wait + 80); else say();
    }

    function undo() {
      if (!play || !play.history.length) return;
      closeCard(); clearTimers();
      const prev = play.history.pop()!;
      play.state = prev.state; play.moves = prev.moves; play.won = false;
      renderer.snap(play.state, performance.now());
      audio.cue('undo'); hideBanner(); hud(); checkStuck();
    }
    function reset() {
      if (!play) return;
      closeCard(); clearTimers();
      if (play.moves === 0 && play.state === play.start) return;
      // Reset is a step in the history too, so an accidental reset is one undo away.
      play.history.push({ state: play.state, moves: play.moves });
      play.state = play.start; play.moves = 0; play.won = false; play.stuckShown = false;
      renderer.snap(play.state, performance.now());
      audio.cue('undo'); hideBanner(); hud();
    }
    function hint() {
      if (!play || play.won || paused) return;
      audio.unlock();
      const now = performance.now();
      renderer.settle(now);
      const hnt = hintFrom(play.board, play.state, play.analysis);
      if (!hnt.move) { showBanner(i18n.t('stuck'), true); audio.cue('stuck'); return; }
      play.hints++;
      renderer.showHint(hnt.move, now);
      showBanner(i18n.t('hintGo', { dir: i18n.t(`dir${hnt.move}`), n: hnt.left }), false);
      audio.cue('tap');
    }

    function win() {
      if (!play) return;
      play.won = true;
      const lv = play.level, moves = play.moves, hints = play.hints;
      const prevBest = save.best[lv.id];
      if (lv.index >= 0 && (prevBest === undefined || moves < prevBest)) { save.best[lv.id] = moves; writeSave(); }
      hud();
      services.reportScore(totalStars(save.best));
      services.reportComplete(LEVELS.filter(l => save.best[l.id] !== undefined).length / LEVELS.length);
      services.reportEnd?.({ result: 'win', value: moves });
      const wait = Math.max(0, renderer.busyUntil - performance.now());
      winTimer = setTimeout(() => { winTimer = null; audio.cue('win'); }, wait);
      pendingCard = () => showWinCard(lv, moves, hints);
      if (cardTimer) clearTimeout(cardTimer);
      cardTimer = setTimeout(() => flushCard(), wait + (reduced() ? 150 : 750));
    }

    // ---------------------------------------------------------------- cards & banners
    // The win card follows the last slide by a beat; any key or tap in between brings it at once.
    let pendingCard: (() => void) | null = null;
    function flushCard() { if (cardTimer) { clearTimeout(cardTimer); cardTimer = null; } const f = pendingCard; pendingCard = null; f?.(); }
    function hideBanner() { banner.hidden = true; banner.replaceChildren(); }
    function showBanner(text: string, withUndo: boolean) {
      banner.replaceChildren();
      const s = h('span'); s.textContent = text; banner.append(s);
      if (withUndo && play?.history.length) { const b = h('button', { class: 'fg-chip', 'data-act': 'undo' }); b.textContent = i18n.t('stuckUndo'); banner.append(b); }
      banner.hidden = false;
    }
    function closeCard() { if (cardTimer) { clearTimeout(cardTimer); cardTimer = null; } pendingCard = null; card.hidden = true; card.replaceChildren(); root.dataset.screen = 'play'; }
    function openCard(el: HTMLElement, name: string) {
      card.replaceChildren(el); card.hidden = false; root.dataset.screen = name;
      const first = card.querySelector<HTMLElement>('.primary') ?? card.querySelector<HTMLElement>('.fg-level.current') ?? card.querySelector<HTMLElement>('button:not(:disabled)') ?? root;
      first.focus({ preventScroll: true }); first.scrollIntoView?.({ block: 'nearest' });
    }
    function showWinCard(lv: LevelDef, moves: number, hints: number) {
      const last = lv.index === LEVELS.length - 1, stars = starsFor(moves, lv.par);
      const box = h('div', { class: 'fg-panel win' });
      box.innerHTML = `<p class="fg-kicker">${i18n.t('level', { n: lv.index + 1, total: LEVELS.length })} · <span></span></p><h2>${i18n.t(last ? 'allClear' : stars === 3 ? 'perfect' : 'clear')}</h2>`
        + `<div class="fg-stars" role="img" aria-label="${stars} / 3">${[0, 1, 2].map(i => `<span${i < stars ? ' class="lit"' : ''}>★</span>`).join('')}</div>`
        + `<p class="fg-result">${i18n.t('result', { n: moves, par: lv.par })}</p><p class="fg-sub fg-remark"></p>`;
      box.querySelector('.fg-kicker span')!.textContent = lv.name[i18n.lang];
      const remark = [i18n.t(stars === 3 ? 'remarkPerfect' : 'remarkMore')];
      if (hints) remark.push(hints === 1 ? i18n.t('hintsUsed1') : i18n.t('hintsUsed', { n: hints }));
      box.querySelector('.fg-remark')!.textContent = remark.join(' · ');
      if (last) { const total = h('p', { class: 'fg-sub' }); total.textContent = i18n.t('totalStars', { n: totalStars(save.best), total: LEVELS.length * 3 }); box.append(total); }
      const row = h('div', { class: 'fg-row' });
      const again = h('button', { class: 'fg-btn2', 'data-act': 'replay' }); again.textContent = i18n.t('replay');
      const go = h('button', { class: 'fg-btn2 primary', 'data-act': last ? 'levels' : 'next' }); go.textContent = last ? `${i18n.t('levels')} ☰` : `${i18n.t('next')} →`;
      row.append(again, go); box.append(row);
      openCard(box, 'win');
    }
    function showMenu() {
      const open = unlockedIds(save.best);
      const box = h('div', { class: 'fg-panel menu' });
      const mh = h('div', { class: 'fg-menuhead' });
      mh.innerHTML = `<div><p class="fg-kicker">${i18n.t('menuTitle')}</p><h2>${i18n.t('title')}</h2></div>`;
      const langBtn = h('button', { class: 'fg-chip', 'data-act': 'lang' }); langBtn.textContent = i18n.t('lang');
      const backBtn = h('button', { class: 'fg-chip', 'data-act': 'close' }); backBtn.textContent = i18n.t('back');
      const tools = h('div', { class: 'fg-tools' }); tools.append(langBtn, backBtn); mh.append(tools);
      const sub = h('p', { class: 'fg-sub' }); sub.textContent = i18n.t('menuSub', { n: totalStars(save.best), total: LEVELS.length * 3 });
      const grid = h('div', { class: 'fg-grid' });
      for (const lv of LEVELS) {
        const best = save.best[lv.id], isOpen = open.has(lv.id);
        const b = h('button', { class: `fg-level${play?.level.id === lv.id ? ' current' : ''}${best !== undefined ? ' done' : ''}`, 'data-act': 'level', 'data-id': lv.id, disabled: !isOpen, title: isOpen ? lv.name[i18n.lang] : i18n.t('locked'), 'aria-label': `${i18n.t('level', { n: lv.index + 1, total: LEVELS.length })} · ${lv.name[i18n.lang]}` });
        b.innerHTML = `<b>${lv.index + 1}</b><small>${best === undefined ? '' : '★'.repeat(starsFor(best, lv.par))}</small>`;
        grid.append(b);
      }
      const keys = h('p', { class: 'fg-keys' }); keys.textContent = i18n.t('keys');
      box.append(mh, sub, grid, keys);
      openCard(box, 'menu');
    }

    card.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]'); if (!el) return;
      audio.unlock(); audio.cue('tap');
      const act = el.dataset.act;
      if (act === 'next' && play) { const n = LEVELS[play.level.index + 1]; if (n) startLevel(n); }
      else if (act === 'replay' && play) startLevel(play.level);
      else if (act === 'levels') showMenu();
      else if (act === 'close') { closeCard(); root.focus({ preventScroll: true }); }
      else if (act === 'level') { const lv = levelById(el.dataset.id ?? ''); if (lv) startLevel(lv); }
      else if (act === 'lang') { save.lang = i18n.lang === 'en' ? 'zh' : 'en'; writeSave(); i18n = createI18n(save.lang); labels(); if (play) showTip(play.level); hud(); hideBanner(); showMenu(); layout(); }
    });
    bar.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]'); if (!el) return;
      const act = el.dataset.act;
      if (act === 'undo') undo(); else if (act === 'reset') reset(); else if (act === 'hint') hint(); else if (act === 'levels') { if (card.hidden) showMenu(); else closeCard(); }
      if (card.hidden) root.focus({ preventScroll: true });
    });
    banner.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest('[data-act=undo]')) { undo(); root.focus({ preventScroll: true }); } });

    // ---------------------------------------------------------------- keyboard (and the gamepad bridge)
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const dir = KEY_DIR[e.key];
      if (!card.hidden) {
        // Menus: arrows walk the buttons, Enter / Space press; Z and Backspace go back.
        const buttons = [...card.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const k = e.key.toLowerCase();
        if (dir) {
          e.preventDefault();
          const next = i < 0 ? buttons[0] : nearestIn(buttons, buttons[i], dir) ?? buttons[i];
          next?.focus({ preventScroll: true });
          next?.scrollIntoView?.({ block: 'nearest' });
        } else if (e.key === 'Enter' || e.key === ' ') {
          // A real key on a focused button clicks it natively; the gamepad bridge's synthetic keys need a hand.
          if (e.isTrusted && document.activeElement && card.contains(document.activeElement)) return;
          e.preventDefault(); (i >= 0 ? buttons[i] : card.querySelector<HTMLButtonElement>('.primary') ?? buttons[0])?.click();
        } else if (k === 'z' || e.key === 'Backspace') { e.preventDefault(); if (root.dataset.screen === 'win') undo(); else closeCard(); }
        else if (k === 'r' && root.dataset.screen === 'win' && play) { e.preventDefault(); startLevel(play.level); }
        else if (k === 'l' || e.key === 'Escape') { if (root.dataset.screen === 'menu') { e.preventDefault(); closeCard(); root.focus({ preventScroll: true }); } }
        return;
      }
      if (pendingCard && (dir || e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); flushCard(); return; }
      if (dir) { e.preventDefault(); applyMove(dir); return; }
      const k = e.key.toLowerCase();
      if (k === 'z' || e.key === 'Backspace' || k === 'u') { e.preventDefault(); undo(); }
      else if (k === 'r') { e.preventDefault(); reset(); }
      else if (k === 'h' || k === '?') { e.preventDefault(); hint(); }
      else if (k === 'l' || k === 'm') { e.preventDefault(); showMenu(); }
    };
    root.addEventListener('keydown', onKey);

    // ---------------------------------------------------------------- pointer: swipe anywhere, or tap the side of the orb to go that way
    let down: { x: number; y: number; id: number } | null = null;
    const local = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const towards = (dx: number, dy: number): Dir => (Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'R' : 'L') : (dy > 0 ? 'D' : 'U'));
    canvas.addEventListener('pointerdown', (e) => { const p = local(e); down = { ...p, id: e.pointerId }; audio.unlock(); root.focus({ preventScroll: true }); });
    canvas.addEventListener('pointerup', (e) => {
      if (!down || down.id !== e.pointerId || !play) { down = null; return; }
      if (pendingCard) { down = null; flushCard(); return; }
      const p = local(e), dx = p.x - down.x, dy = p.y - down.y, dist = Math.hypot(dx, dy); down = null;
      if (dist >= 18) { applyMove(towards(dx, dy)); return; }
      if (dist > 6) return; // neither a clear swipe nor a clean tap
      const o = renderer.orb(), tx = p.x - o.x, ty = p.y - o.y;
      if (Math.max(Math.abs(tx), Math.abs(ty)) >= renderer.cell * 0.6) applyMove(towards(tx, ty));
    });
    canvas.addEventListener('pointercancel', () => { down = null; });

    // ---------------------------------------------------------------- loop & lifecycle
    const frame = (now: number) => { raf = 0; if (destroyed || paused) return; renderer.draw(now); raf = requestAnimationFrame(frame); };
    const startLoop = () => { if (!raf && !destroyed && !paused) raf = requestAnimationFrame(frame); };

    // Debug / test handle (the browser bot and the art capture read state and screen positions through it).
    (root as unknown as { __fg: unknown }).__fg = {
      /** 1-based number of the level on screen. */
      get level() { return play ? play.level.index + 1 : 0; },
      get total() { return LEVELS.length; },
      get state() { return play?.state; }, get moves() { return play?.moves; }, get won() { return play?.won; },
      get screen() { return root.dataset.screen; }, get cell() { return renderer.cell; }, get pending() { return renderer.pending; },
      start: (n: number) => { const lv = LEVELS[n - 1]; if (lv) startLevel(lv); },
      /** Play an ad-hoc board that is not part of the set (level authors and tests); nothing about it is saved. */
      adhoc: (rows: string[]) => startLevel({ rows, par: solve(parseLevel(rows))?.length ?? 0, name: { en: 'Test board', zh: '测试关' }, tip: { en: '', zh: '' }, icon: 'slide', id: 'adhoc', index: -1 }),
      /** A shortest solution from the current position, as a string of U D L R ('' when there is none). */
      solution: () => (play ? (solve(play.board, play.state) ?? []).join('') : ''),
      /** Page coordinates for a swipe in a direction, starting at the orb (for touch bots). */
      swipe: (d: Dir) => { const r = canvas.getBoundingClientRect(), o = renderer.orb(), [dx, dy] = DXY[d]; return { from: { x: r.left + o.x, y: r.top + o.y }, to: { x: r.left + o.x + dx * 60, y: r.top + o.y + dy * 60 } }; },
      /** Page-space square of `tiles` tiles around a tile centre, for art capture. */
      clip: (x: number, y: number, tiles: number) => { const r = canvas.getBoundingClientRect(), c = renderer.center(x, y), s = renderer.cell * tiles; return { x: r.left + window.scrollX + c.x - s / 2, y: r.top + window.scrollY + c.y - s / 2, width: s, height: s }; }
    };

    const firstOpen = LEVELS.find(l => save.best[l.id] === undefined);
    const lastLevel = levelById(save.last ?? '');
    startLevel(lastLevel && save.best[lastLevel.id] === undefined && unlockedIds(save.best).has(lastLevel.id) ? lastLevel : firstOpen ?? LEVELS[0]);
    startLoop();

    return {
      pause() { paused = true; audio.pause(); if (raf) cancelAnimationFrame(raf); raf = 0; },
      resume() { paused = false; audio.resume(); startLoop(); },
      restart() { if (play) startLevel(play.level); },
      destroy() {
        destroyed = true;
        if (raf) cancelAnimationFrame(raf);
        clearTimers();
        observer?.disconnect(); window.removeEventListener('resize', layout);
        audio.dispose();
        host.replaceChildren();
      }
    };
  }
};

/** Spatial focus: the closest enabled button whose centre lies in the pressed direction (gamepad and arrow keys in menus). */
function nearestIn(buttons: HTMLElement[], from: HTMLElement, d: Dir): HTMLElement | null {
  const c = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
  const o = c(from), [dx, dy] = DXY[d];
  let best: HTMLElement | null = null, bestScore = Infinity;
  for (const el of buttons) {
    if (el === from) continue;
    const p = c(el), along = (p.x - o.x) * dx + (p.y - o.y) * dy, across = Math.abs((p.x - o.x) * dy) + Math.abs((p.y - o.y) * dx);
    if (along <= 1) continue;
    const score = along + across * 2;
    if (score < bestScore) { bestScore = score; best = el; }
  }
  return best;
}
export default frostGlide;
