import type { GameController, GameModule, GameServices } from '../../core/game-types';
import { createAudio, type Cheer } from './audio';

/** A first clear that finishes a chapter, or the whole set. */
type Milestone = 'chapter' | 'all' | null;
import { createI18n, defaultLang, isLang, type I18n, type Lang } from './i18n';
import { iconSvg } from './icons';
import { CHAPTERS, LEVELS, levelById, levelCode, type LevelDef } from './levels';
import { clearedCount, nextLevel, resumeLevel, SKIP_LIMIT, starsOf, totalStars, unlockedIds } from './progress';
import { createRenderer } from './render';
import { clearPayload, createReporter, startPayload } from './report';
import { DXY, parseLevel, slide, solve, starsFor, startState, type Dir, type Level, type State } from './rules';
import { analyze, distanceOf, hintFrom, type Analysis } from './solver';
import { clock, createTracker, emptyStat, LOOK_MS, sanitizeStats, statsExport, statsRows, type LevelStat, type Stats, type Tracker } from './stats';
import { STYLES } from './styles';

/**
 * Frost Glide shell: stage, HUD, chaptered level menu, stats view, input and the frame loop. Rules live in rules.ts
 * (pure), the hint and the "out of reach" check in solver.ts, the unlock rule in progress.ts, the per-level stats
 * in stats.ts (reported by report.ts), the picture in render.ts and the sound in audio.ts. Every move is applied to
 * the sim at once and the renderer plays the slide after it, so a buffered key or a fast swipe is never lost.
 *
 * The save is keyed by level id (a hash of the rows). `stats` was added later: a save without it reads as empty.
 */
type Save = { v: 1; best: Record<string, number>; last?: string; lang?: Lang; stats: Stats };
const SAVE_KEY = 'save';
function loadSave(services: GameServices): Save {
  const raw = services.storage.get<Partial<Save> | null>(SAVE_KEY, null);
  const best: Record<string, number> = {};
  if (raw && typeof raw.best === 'object' && raw.best) for (const [k, v] of Object.entries(raw.best)) if (typeof v === 'number' && v > 0 && levelById(k)) best[k] = v;
  return { v: 1, best, last: typeof raw?.last === 'string' && levelById(raw.last) ? raw.last : undefined, lang: isLang(raw?.lang) ? raw!.lang : undefined, stats: sanitizeStats(raw?.stats, id => !!levelById(id)) };
}

type Play = {
  level: LevelDef; board: Level; state: State; start: State;
  history: { state: State; moves: number }[]; moves: number;
  analysis: Analysis | null; won: boolean; stuckShown: boolean; hints: number;
  /** Stats for this visit to the level (null on an ad-hoc board, which leaves no trace). */
  stat: LevelStat | null; tracker: Tracker | null;
};

const KEY_DIR: Record<string, Dir> = { ArrowUp: 'U', ArrowDown: 'D', ArrowLeft: 'L', ArrowRight: 'R', w: 'U', s: 'D', a: 'L', d: 'R', W: 'U', S: 'D', A: 'L', D: 'R' };
const h = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string | boolean | undefined> = {}, html = '') => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (v === undefined || v === false) continue; if (k === 'class') el.className = String(v); else el.setAttribute(k, v === true ? '' : String(v)); }
  if (tag === 'button') el.setAttribute('type', 'button');
  if (html) el.innerHTML = html;
  return el;
};
export { totalStars, unlockedIds };
const LOCK = '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="2" fill="currentColor"/><path d="M5.2 7V5a2.8 2.8 0 0 1 5.6 0v2" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>';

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
    const now = () => performance.now();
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
    const tip = h('div', { class: 'fg-tip', hidden: true });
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
      title.innerHTML = '<small></small><strong></strong>';
      title.querySelector('small')!.textContent = levelKicker(lv);
      title.querySelector('strong')!.textContent = levelTitle(lv);
      counter.innerHTML = `<span>${i18n.t('moves', { n: `<b>${play.moves}</b>` })}</span><span class="fg-par">${i18n.t('par', { n: lv.par })}</span>`;
      undoBtn.disabled = !play.history.length;
    }
    /** A level's name, or "Level 3-4" when it has none: the same wording in the HUD, the win card and the menu. */
    const levelTitle = (lv: LevelDef) => lv.name?.[i18n.lang] || (lv.index < 0 ? i18n.t('testBoard') : i18n.t('levelN', { code: levelCode(lv) }));
    /** The small line over the title: "3-4 · chapter name"; just the chapter name where the title is the number already. */
    function levelKicker(lv: LevelDef) {
      const ch = CHAPTERS[lv.chapter]; if (!ch) return '';
      return lv.name ? `${levelCode(lv)} · ${ch.name[i18n.lang]}` : ch.name[i18n.lang];
    }
    function showTip(lv: LevelDef) {
      // Only some levels carry a tip. Without one the box is gone and the board takes the room (layout() measures the head).
      const text = lv.tip?.[i18n.lang];
      tip.hidden = !text;
      // Tips are our own static level data (level-data.ts), with <b> marks for the tinted words.
      tip.innerHTML = text ? `${iconSvg(lv.icon ?? 'slide')}<span>${text}</span>` : '';
    }

    // ---------------------------------------------------------------- stats (stats.ts) and the anonymous reports (report.ts)
    const reporter = createReporter(() => { if (!destroyed) writeSave(); });
    /** The clock of the level on screen runs while it can be played: thinking counts, a card over the board does not. */
    const syncClock = () => play?.tracker?.setActive(!destroyed && !paused && card.hidden && !(typeof document !== 'undefined' && document.hidden));
    /** A level's record joins the save the first time something happens on it. */
    const keep = (p: Play) => { if (p.stat && p.level.index >= 0) save.stats[p.level.id] = p.stat; };
    /**
     * Brings the record of the level on screen up to now. Time spent looking at a level is kept too, slide or no
     * slide, once it comes to a second: a level merely passed through on the way to another leaves no record.
     */
    const settle = () => { if (!play?.tracker || !play.stat) return false; play.tracker.flush(); if (play.stat.ms >= LOOK_MS) keep(play); return !!save.stats[play.level.id]; };
    const saveStats = () => { if (settle()) writeSave(); };
    const onHidden = () => { syncClock(); saveStats(); };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onHidden);
    const clearTimers = () => { for (const t of [cardTimer, stuckTimer, winTimer]) if (t) clearTimeout(t); cardTimer = stuckTimer = winTimer = null; };

    function startLevel(lv: LevelDef) {
      closeCard(); hideBanner(); clearTimers();
      saveStats(); // the level being left keeps its time
      const board = parseLevel(lv.rows);
      const start = startState(board);
      const stat = lv.index >= 0 ? save.stats[lv.id] ?? emptyStat() : null;
      play = { level: lv, board, state: start, start, history: [], moves: 0, analysis: analyze(board), won: false, stuckShown: false, hints: 0, stat, tracker: stat && createTracker(stat, save.best[lv.id] !== undefined, now) };
      syncClock();
      // An event an earlier page load could not deliver gets one more try when its level is opened again.
      if (stat && save.stats[lv.id]) reporter.retry(lv.id, lv.par, stat, save.best[lv.id] !== undefined);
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
      if (play.tracker && play.stat && play.tracker.move()) {
        // A new attempt. On a level not cleared yet it is the anonymous `start` (the reporter sends it once only).
        keep(play);
        if (play.tracker.counting) reporter.report(play.stat, startPayload(play.level.id, play.level.par));
        if (!r.win) writeSave();
      }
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
      if (play.tracker?.counting) { play.tracker.undo(); keep(play); saveStats(); }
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
      if (play.tracker) { const counted = play.tracker.counting; play.tracker.reset(); if (counted) { keep(play); saveStats(); } }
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
      if (play.tracker?.counting) { play.tracker.hint(); keep(play); saveStats(); }
      renderer.showHint(hnt.move, now);
      showBanner(i18n.t('hintGo', { dir: i18n.t(`dir${hnt.move}`), n: hnt.left }), false);
      audio.cue('tap');
    }

    function win() {
      if (!play) return;
      play.won = true;
      const lv = play.level, moves = play.moves, hints = play.hints;
      const prevBest = save.best[lv.id];
      if (lv.index >= 0) {
        // The first clear freezes the level's stats and is the anonymous `clear`.
        const first = play.tracker?.win(moves) ?? null;
        if (first && play.stat) { keep(play); reporter.report(play.stat, clearPayload(lv.id, lv.par, first)); }
        // GA (production only, via the shell's allow-listed event): one `level_complete` per level per device, numbers and ids only.
        if (first) services.track?.('level_complete', {
          level: lv.index + 1, level_id: lv.id, par: lv.par, moves: first.moves, seconds: Math.round(first.ms / 1000),
          hints: first.hints, undos: first.undos, resets: first.resets, tries: first.attempts
        });
        if (prevBest === undefined || moves < prevBest) save.best[lv.id] = moves;
        writeSave();
      }
      hud();
      services.reportScore(totalStars(save.best));
      services.reportComplete(clearedCount(save.best) / LEVELS.length);
      services.reportEnd?.({ result: 'win', value: moves });
      const wait = Math.max(0, renderer.busyUntil - performance.now());
      // A first clear that finishes its chapter (or the whole set) is a bigger moment: fanfare, fireworks, a badge on the card.
      const ch = CHAPTERS[lv.chapter], first = lv.index >= 0 && prevBest === undefined;
      const milestone: Milestone = !first ? null : clearedCount(save.best) === LEVELS.length ? 'all' : ch && clearedCount(save.best, ch.levels) === ch.levels.length ? 'chapter' : null;
      const cheer: Cheer = milestone === 'all' ? 'finale' : milestone === 'chapter' ? 'chapter' : moves <= lv.par ? 'perfect' : 'clear';
      winTimer = setTimeout(() => { winTimer = null; audio.cheer(cheer); if (milestone) renderer.fireworks(performance.now(), milestone === 'all' ? 9 : 5); }, wait);
      pendingCard = () => showWinCard(lv, moves, hints, prevBest === undefined, milestone);
      if (cardTimer) clearTimeout(cardTimer);
      // The card waits a little longer on a milestone, so the fireworks get their moment on the board first.
      cardTimer = setTimeout(() => flushCard(), wait + (reduced() ? 150 : milestone ? 1500 : 750));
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
    function closeCard() { if (cardTimer) { clearTimeout(cardTimer); cardTimer = null; } pendingCard = null; card.hidden = true; card.replaceChildren(); root.dataset.screen = 'play'; syncClock(); }
    function openCard(el: HTMLElement, name: string) {
      card.replaceChildren(el); card.hidden = false; root.dataset.screen = name;
      syncClock();
      const first = card.querySelector<HTMLElement>('.primary') ?? card.querySelector<HTMLElement>('.fg-level.current') ?? card.querySelector<HTMLElement>('button:not(:disabled)') ?? root;
      // The level list is long: it opens with the level being played in the middle of its scroll area.
      first.focus({ preventScroll: true }); reveal(first, name === 'menu');
    }
    /**
     * Brings a button of a card into view by scrolling the card's own list only. (scrollIntoView would also scroll
     * the page under the game.) `center` puts it in the middle, otherwise it moves just far enough.
     */
    function reveal(el: HTMLElement, center = false) {
      const sc = el.closest<HTMLElement>('.fg-scroll'); if (!sc) return;
      const a = el.getBoundingClientRect(), b = sc.getBoundingClientRect(), pad = 8;
      if (center) sc.scrollTop += (a.top + a.height / 2) - (b.top + b.height / 2);
      else if (a.top < b.top + pad) sc.scrollTop += a.top - b.top - pad;
      else if (a.bottom > b.bottom - pad) sc.scrollTop += a.bottom - b.bottom + pad;
    }
    /** Where "Next" leads: the next level in play order, or (only with an old, patchy save) the first one still to clear. */
    function nextTarget(lv: LevelDef): LevelDef | undefined {
      const n = nextLevel(lv, LEVELS);
      return n && !unlockedIds(save.best).has(n.id) ? resumeLevel(save.best, LEVELS) : n;
    }
    function showWinCard(lv: LevelDef, moves: number, hints: number, firstClear: boolean, milestone: Milestone = null) {
      const stars = starsFor(moves, lv.par), ch = CHAPTERS[lv.chapter];
      const cleared = clearedCount(save.best), left = LEVELS.length - cleared;
      const next = nextTarget(lv);
      // The all-clear message belongs to the clear that finishes the set, and to the final level once all is done.
      const allClear = lv.index >= 0 && left === 0 && (firstClear || !next);
      const box = h('div', { class: `fg-panel win${milestone ? ' milestone' : ''}` });
      const chStars = ch ? starsOf(save.best, ch.levels) : 0, chGold = !!ch && chStars === ch.levels.length * 3;
      const heading = allClear ? i18n.t('allClear') : milestone === 'chapter' && ch ? i18n.t('chapterClear', { n: ch.index + 1 }) : i18n.t(stars === 3 ? 'perfect' : 'clear');
      // The badge: the chapter's number in a glowing crest (gold when every level of it is at par), a star for the whole set.
      const badge = milestone ? `<div class="fg-badge${milestone === 'all' || chGold ? ' gold' : ''}" aria-hidden="true"><b>${milestone === 'all' ? '★' : ch ? ch.index + 1 : ''}</b></div>` : '';
      box.innerHTML = `<p class="fg-kicker"></p>${badge}<h2>${heading}</h2>`
        + `<div class="fg-stars" role="img" aria-label="${stars} / 3">${[0, 1, 2].map(i => `<span${i < stars ? ' class="lit"' : ''}>★</span>`).join('')}</div>`
        + `<p class="fg-result">${i18n.t('result', { n: moves, par: lv.par })}</p><p class="fg-sub fg-remark"></p>`;
      box.querySelector('.fg-kicker')!.textContent = lv.name && ch ? `${levelCode(lv)} · ${levelTitle(lv)}` : levelTitle(lv);
      const remark = [i18n.t(stars === 3 ? 'remarkPerfect' : 'remarkMore')];
      if (hints) remark.push(hints === 1 ? i18n.t('hintsUsed1') : i18n.t('hintsUsed', { n: hints }));
      box.querySelector('.fg-remark')!.textContent = remark.join(' · ');
      const line = (cls: string, text: string) => { const p = h('p', { class: cls }); p.textContent = text; box.append(p); };
      if (ch && (lv.pos === ch.levels.length - 1 || milestone === 'chapter')) {
        // The last level of a chapter: say so, and how the chapter stands.
        const open = ch.levels.length - clearedCount(save.best, ch.levels), vars = { n: ch.index + 1, name: ch.name[i18n.lang], stars: starsOf(save.best, ch.levels), total: ch.levels.length * 3, left: open };
        line('fg-sub fg-chapterdone', i18n.t(open === 0 ? 'chapterDone' : open === 1 ? 'chapterEnd1' : 'chapterEnd', vars));
      }
      if (milestone === 'chapter' && ch) {
        if (chGold) line('fg-sub fg-gold', i18n.t('chapterPerfect'));
        const nextCh = CHAPTERS[ch.index + 1];
        if (nextCh) line('fg-sub fg-nextchapter', i18n.t('nextChapter', { n: nextCh.index + 1, name: nextCh.name[i18n.lang] }));
      }
      if (milestone && !reduced()) {
        // Paper confetti falling through the card.
        const fall = h('div', { class: 'fg-confetti', 'aria-hidden': 'true' }), cols = ['#ffd66b', '#8fe9ff', '#7df9d0', '#b58cff', '#ff7eb6'];
        for (let i = 0, n = milestone === 'all' ? 44 : 28; i < n; i++) {
          const bit = h('i'); bit.style.cssText = `left:${(i * 37 + 11) % 100}%;background:${cols[i % cols.length]};animation-delay:${((i * 53) % 24) / 10}s;animation-duration:${2.4 + ((i * 29) % 16) / 10}s`;
          fall.append(bit);
        }
        box.prepend(fall);
      }
      if (allClear) line('fg-sub fg-total', i18n.t('totalStars', { n: totalStars(save.best), total: LEVELS.length * 3 }));
      else if (!next && left > 0) line('fg-sub fg-total', i18n.t(left === 1 ? 'leftToClear1' : 'leftToClear', { n: left }));
      const row = h('div', { class: 'fg-row' });
      const again = h('button', { class: 'fg-btn2', 'data-act': 'replay' }); again.textContent = i18n.t('replay');
      const go = h('button', { class: 'fg-btn2 primary', 'data-act': next ? 'next' : 'levels' }); go.textContent = next ? `${i18n.t('next')} →` : `${i18n.t('levels')} ☰`;
      row.append(again, go); box.append(row);
      openCard(box, 'win');
    }
    /** Why a level is locked: how many earlier levels still have to be cleared. */
    function lockReason(lv: LevelDef) {
      const before = LEVELS.slice(0, lv.index).filter(l => save.best[l.id] === undefined).length, need = Math.max(1, before - (SKIP_LIMIT - 1));
      return i18n.t(need === 1 ? 'lockedWhy1' : 'lockedWhy', { code: levelCode(lv), n: need });
    }
    function showMenu() {
      const open = unlockedIds(save.best);
      const box = h('div', { class: 'fg-panel menu' });
      const mh = h('div', { class: 'fg-menuhead' });
      mh.innerHTML = `<div><p class="fg-kicker">${i18n.t('menuTitle')}</p><h2>${i18n.t('title')}</h2></div>`;
      const langBtn = h('button', { class: 'fg-chip', 'data-act': 'lang' }); langBtn.textContent = i18n.t('lang');
      const backBtn = h('button', { class: 'fg-chip', 'data-act': 'close' }); backBtn.textContent = i18n.t('back');
      const tools = h('div', { class: 'fg-tools' }); tools.append(langBtn, backBtn); mh.append(tools);
      const sub = h('p', { class: 'fg-sub fg-menusub' }); sub.textContent = i18n.t('menuSub', { n: totalStars(save.best), total: LEVELS.length * 3, done: clearedCount(save.best), levels: LEVELS.length });
      const scroll = h('div', { class: 'fg-scroll' });
      for (const ch of CHAPTERS) {
        const sec = h('section', { class: 'fg-chapter', 'aria-label': `${i18n.t('chapterN', { n: ch.index + 1 })} · ${ch.name[i18n.lang]}` });
        const chDone = clearedCount(save.best, ch.levels) === ch.levels.length, chGold = starsOf(save.best, ch.levels) === ch.levels.length * 3;
        const hh = h('h3'); hh.innerHTML = `<span><small>${i18n.t('chapterN', { n: ch.index + 1 })}</small> <b></b>${chDone ? `<em class="fg-crest${chGold ? ' gold' : ''}" title="${i18n.t(chGold ? 'chapterPerfect' : 'chapterCleared')}">✦</em>` : ''}</span><i>★ ${starsOf(save.best, ch.levels)}/${ch.levels.length * 3}</i>`;
        hh.querySelector('b')!.textContent = ch.name[i18n.lang];
        sec.append(hh);
        const blurb = ch.blurb?.[i18n.lang];
        if (blurb) { const p = h('p', { class: 'fg-blurb' }); p.textContent = blurb; sec.append(p); }
        const grid = h('div', { class: 'fg-grid' });
        for (const lv of ch.levels) {
          const best = save.best[lv.id], isOpen = open.has(lv.id), stars = best === undefined ? 0 : starsFor(best, lv.par);
          const label = [levelCode(lv), lv.name?.[i18n.lang], isOpen ? (best === undefined ? '' : `${stars} / 3 ★`) : i18n.t('locked')].filter(Boolean).join(' · ');
          // A locked level stays a live button (aria-disabled, not disabled), so a tap can say why it is locked.
          const b = h('button', { class: `fg-level${play?.level.id === lv.id ? ' current' : ''}${best !== undefined ? ' done' : ''}${isOpen ? '' : ' locked'}`, 'data-act': 'level', 'data-id': lv.id, 'aria-disabled': isOpen ? undefined : 'true', title: isOpen ? levelTitle(lv) : i18n.t('locked'), 'aria-label': label });
          b.innerHTML = `<b>${levelCode(lv)}</b><small>${isOpen ? '★'.repeat(stars) : LOCK}</small>`;
          grid.append(b);
        }
        sec.append(grid); scroll.append(sec);
      }
      const foot = h('div', { class: 'fg-foot' });
      const note = h('p', { class: 'fg-keys fg-note', role: 'status' }); note.textContent = i18n.t('keys');
      const statsBtn = h('button', { class: 'fg-link', 'data-act': 'stats' }); statsBtn.textContent = i18n.t('stats');
      foot.append(note, statsBtn);
      box.append(mh, sub, scroll, foot);
      openCard(box, 'menu');
    }
    /** The owner's readout: what this device did on every level, with a Copy button for the whole table as JSON. */
    const statsData = () => { settle(); return statsExport(statsRows(LEVELS, save.best, save.stats)); };
    function showStats() {
      const rows = statsData().levels;
      const box = h('div', { class: 'fg-panel stats' });
      const mh = h('div', { class: 'fg-menuhead' });
      mh.innerHTML = `<div><p class="fg-kicker">${i18n.t('title')}</p><h2>${i18n.t('statsTitle')}</h2></div>`;
      const copyBtn = h('button', { class: 'fg-chip', 'data-act': 'copy' }); copyBtn.textContent = i18n.t('copy');
      const backBtn = h('button', { class: 'fg-chip', 'data-act': 'levels' }); backBtn.textContent = i18n.t('back');
      const tools = h('div', { class: 'fg-tools' }); tools.append(copyBtn, backBtn); mh.append(tools);
      const sub = h('p', { class: 'fg-sub fg-menusub' }); sub.textContent = i18n.t('statsSub');
      const scroll = h('div', { class: 'fg-scroll', tabindex: '-1' });
      const cols = ['stLevel', 'stPar', 'stMoves', 'stTime', 'stHints', 'stUndos', 'stResets', 'stTries'] as const;
      const dash = '–';
      const body = rows.map((r) => {
        const e = r.first ?? r.open, touched = !!e && (r.attempts > 0 || e.ms > 0 || e.hints > 0 || e.undos > 0 || e.resets > 0);
        const moves = r.first ? (r.best !== null && r.best < r.first.moves ? `${r.first.moves} <small>(${r.best})</small>` : String(r.first.moves)) : r.best !== null ? String(r.best) : dash;
        const cells = [r.level, r.par, moves, ...(e && touched ? [clock(e.ms), e.hints, e.undos, e.resets] : [dash, dash, dash, dash]), r.attempts || dash];
        return `<tr class="${r.cleared ? 'done' : touched ? 'open' : 'idle'}">${cells.map((c, i) => (i ? `<td>${c}</td>` : `<th scope="row">${c}</th>`)).join('')}</tr>`;
      }).join('');
      scroll.innerHTML = `<table class="fg-table"><thead><tr>${cols.map(c => `<th scope="col">${i18n.t(c)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>`;
      box.append(mh, sub, scroll);
      openCard(box, 'stats');
    }
    function copyStats(btn: HTMLElement) {
      const text = JSON.stringify(statsData(), null, 1);
      const say = (ok: boolean) => { btn.textContent = i18n.t(ok ? 'copied' : 'copyFailed'); };
      const fallback = () => {
        // No clipboard API (an insecure origin, an old browser): the old selection trick.
        try {
          const ta = h('textarea', { readonly: true, 'aria-hidden': 'true', style: 'position:fixed;left:-999px;top:0;opacity:0' }); ta.value = text;
          root.append(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); btn.focus({ preventScroll: true }); say(ok);
        } catch { say(false); }
      };
      try { const p = navigator.clipboard?.writeText(text); if (p) p.then(() => say(true), fallback); else fallback(); } catch { fallback(); }
    }

    card.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]'); if (!el) return;
      audio.unlock(); audio.cue('tap');
      const act = el.dataset.act;
      if (act === 'next' && play) { const n = nextTarget(play.level); if (n) startLevel(n); }
      else if (act === 'replay' && play) startLevel(play.level);
      else if (act === 'levels') showMenu();
      else if (act === 'close') { closeCard(); root.focus({ preventScroll: true }); }
      else if (act === 'stats') showStats();
      else if (act === 'copy') copyStats(el);
      else if (act === 'level') {
        const lv = levelById(el.dataset.id ?? ''); if (!lv) return;
        if (unlockedIds(save.best).has(lv.id)) { startLevel(lv); return; }
        const note = card.querySelector<HTMLElement>('.fg-note');
        if (note) { note.textContent = lockReason(lv); note.classList.remove('warn'); void note.offsetWidth; note.classList.add('warn'); }
        audio.cue('nope');
      }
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
        if (dir && root.dataset.screen === 'stats' && (dir === 'U' || dir === 'D')) {
          e.preventDefault(); card.querySelector<HTMLElement>('.fg-scroll')?.scrollBy?.({ top: dir === 'U' ? -120 : 120 }); // the table has no buttons to walk: up and down scroll it
        } else if (dir) {
          e.preventDefault();
          const next = i < 0 ? buttons[0] : nearestIn(buttons, buttons[i], dir) ?? buttons[i];
          next?.focus({ preventScroll: true });
          if (next) reveal(next);
        } else if (e.key === 'Enter' || e.key === ' ') {
          // A real key on a focused button clicks it natively; the gamepad bridge's synthetic keys need a hand.
          if (e.isTrusted && document.activeElement && card.contains(document.activeElement)) return;
          e.preventDefault(); (i >= 0 ? buttons[i] : card.querySelector<HTMLButtonElement>('.primary') ?? buttons[0])?.click();
        } else if (root.dataset.screen === 'stats' && (k === 'z' || k === 'l' || e.key === 'Backspace' || e.key === 'Escape')) { e.preventDefault(); showMenu(); } // back to the level list
        else if (k === 'z' || e.key === 'Backspace') { e.preventDefault(); if (root.dataset.screen === 'win') undo(); else { closeCard(); root.focus({ preventScroll: true }); } }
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
      /** Chapter-position of the level on screen ("3-4"), and the 1-based numbers of the levels that are open. */
      get code() { return play && play.level.index >= 0 ? levelCode(play.level) : ''; },
      get open() { const ids = unlockedIds(save.best); return LEVELS.filter(l => ids.has(l.id)).map(l => l.index + 1); },
      get chapters() { return CHAPTERS.map(c => c.levels.length); },
      /** The per-level stats table, as the stats view's Copy button gives it. */
      stats: () => statsData(),
      get state() { return play?.state; }, get moves() { return play?.moves; }, get won() { return play?.won; },
      get screen() { return root.dataset.screen; }, get cell() { return renderer.cell; }, get pending() { return renderer.pending; },
      /** Start level n (1-based, play order) whether or not it is unlocked. */
      start: (n: number) => { const lv = LEVELS[n - 1]; if (lv) startLevel(lv); },
      /** Play an ad-hoc board that is not part of the set (level authors and tests); nothing about it is saved. */
      adhoc: (rows: string[]) => startLevel({ rows, par: solve(parseLevel(rows))?.length ?? 0, id: 'adhoc', index: -1, chapter: -1, pos: -1 }),
      /** A shortest solution from the current position, as a string of U D L R ('' when there is none). */
      solution: () => (play ? (solve(play.board, play.state) ?? []).join('') : ''),
      /** Page coordinates for a swipe in a direction, starting at the orb (for touch bots). */
      swipe: (d: Dir) => { const r = canvas.getBoundingClientRect(), o = renderer.orb(), [dx, dy] = DXY[d]; return { from: { x: r.left + o.x, y: r.top + o.y }, to: { x: r.left + o.x + dx * 60, y: r.top + o.y + dy * 60 } }; },
      /** Page-space square of `tiles` tiles around a tile centre, for art capture. */
      clip: (x: number, y: number, tiles: number) => { const r = canvas.getBoundingClientRect(), c = renderer.center(x, y), s = renderer.cell * tiles; return { x: r.left + window.scrollX + c.x - s / 2, y: r.top + window.scrollY + c.y - s / 2, width: s, height: s }; }
    };

    // Opening the game resumes at the first level still to clear (it is always open); the first level once all are done.
    startLevel(resumeLevel(save.best, LEVELS));
    startLoop();

    return {
      pause() { paused = true; syncClock(); saveStats(); audio.pause(); if (raf) cancelAnimationFrame(raf); raf = 0; },
      resume() { paused = false; syncClock(); audio.resume(); startLoop(); },
      restart() { if (play) startLevel(play.level); },
      destroy() {
        syncClock(); saveStats();
        destroyed = true;
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onHidden);
        window.removeEventListener('pagehide', onHidden);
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
