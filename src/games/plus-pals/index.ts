import type { GameController, GameModule, GameServices } from '../../core/game-types';
import { dailyKey, dailyRandom, playedToday, readDaily, recordDaily } from '../_shared/daily';
import { resultLine, shareFeedback, shareResult, type ResultLine } from '../_shared/resultLine';
import { MONSTER_COUNT, monsterSvg, palSvg } from './art';
import { createAudio } from './audio';
import { createBoard } from './board';
import { DAILY_STEP, MAX_STEP, START_STEP, makePuzzle } from './generator-adapter';
import { createI18n, defaultLang, type I18n, type Key } from './i18n';
import { iconSvg, type IconName } from './icons';
import { LEVELS, WORLDS, levelById } from './levels';
import {
  TIERS, clearedCount, emptySave, levelAfter, levelSeed, loadSave, monsterSeeds, nextUnplayed, noteMissed, ordered, settingsOf, starsFor,
  topMissed, totalStars, unlockedIds, worldComplete, worldOpen, writeSave, type Save, type Tier
} from './progress';
import { hintFor, isStuck, parOf } from './solver-adapter';
import { STYLES } from './styles';
import type { BoardHandle, LevelDef, Puzzle, Refusal, State } from './types';
import { openVersus } from './versus-screen';

/**
 * Plus Pals shell: home, world map, level screen, win card, sticker book, parent corner, Daily and Endless.
 * The board (board.ts) owns everything that happens on the grid; the shell owns the screens around it, the save
 * and the flow from one puzzle to the next. A child who cannot read gets from the big play button to a level
 * and from a win to the next level by icons alone.
 */
type Screen = 'home' | 'map' | 'play' | 'stickers' | 'parent' | 'versus';
type Mode = { kind: 'level'; level: LevelDef } | { kind: 'daily'; key: string } | { kind: 'endless' };
type Play = {
  mode: Mode; puzzle: Puzzle; par: number; seeds: number[]; board: BoardHandle;
  hinted: boolean; undos: number; refusals: number; startedAt: number; won: boolean; armed: boolean;
};
export type WinFacts = { mode: Mode['kind']; stars: 1 | 2 | 3; moves: number; newSticker: boolean; worldDone: boolean; allDone: boolean; streak: number };

/** A quiet while before the Sprout hint button waves, and the try a Tree hint has to wait for. */
const NUDGE_MS = 15_000, LATE_MS = 20_000;
/** An Endless clear this fast (and clean) counts towards harder puzzles. */
const QUICK_MS = 25_000;

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string | boolean | undefined> = {}, html = '') => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (v === undefined || v === false) continue; if (k === 'class') el.className = String(v); else el.setAttribute(k, v === true ? '' : String(v)); }
  if (tag === 'button') el.setAttribute('type', 'button');
  if (html) el.innerHTML = html;
  return el;
};
const starRow = (earned: number, cls = 'pp-mini-stars') => `<span class="${cls}" data-stars="${earned}">${[1, 2, 3].map(i => `<i class="${i <= earned ? 'on' : ''}">${iconSvg('star', 14)}</i>`).join('')}</span>`;
const worldName = (world: number, i18n: I18n) => WORLDS.find(w => w.id === world)?.name[i18n.lang] ?? i18n.t('world', { n: world });

export const plusPals: GameModule = {
  meta: {
    slug: 'plus-pals', title: 'Plus Pals', category: 'puzzle',
    description: 'Squish number dumplings together to make the number each silly monster wants to eat. A first sums game for ages 4 to 7: no reading needed, nothing fails, and every monster fed is a sticker.',
    instructions: "Drag one pal onto another to add them up, then drag a pal with the right number into the monster's mouth (or tap one, then the other). Undo is free and there is no timer. The lightbulb shows the next move. The small gear opens the parent corner: difficulty, voice, dots and language.",
    accent: '#ff8fab', mechanic: 'Add number pals to feed the monsters'
  },
  mount(host: HTMLElement, services: GameServices): GameController {
    let save: Save = loadSave(services);
    let i18n: I18n = createI18n(save.lang ?? defaultLang());
    const t = (key: Key, vars?: Record<string, string | number>) => i18n.t(key, vars);
    const reduced = () => services.isReducedMotion;
    const persist = () => writeSave(services, save);
    const track = (name: string, params: Record<string, number | string>) => { try { services.track?.(name, params); } catch { /* analytics is optional */ } };

    const root = h('div', { class: 'pp', tabindex: '-1', role: 'application', 'aria-label': 'Plus Pals', 'data-plus-pals': '', 'data-screen': 'home' });
    const style = h('style'); style.textContent = STYLES;
    const view = h('div', { class: 'pp-view' });
    const over = h('div', { class: 'pp-over', hidden: true });
    root.append(style, view, over);
    host.replaceChildren(root);

    const audio = createAudio(services);
    audio.setVoice(settingsOf(save).voice);

    let screen: Screen = 'home';
    let play: Play | null = null;
    let lastWin: WinFacts | null = null;
    let destroyed = false, paused = false;
    let closeVersus: (() => void) | null = null;
    let shareText: ResultLine | null = null;
    let gate: { code: number[]; at: number } | null = null;
    const endless = { step: START_STEP, streak: 0, quick: 0 };

    // ---------------------------------------------------------------- timers (all cleared on destroy)
    type Timer = ReturnType<typeof setTimeout>;
    const timers = new Set<Timer>();
    const later = (fn: () => void, ms: number): Timer => { const id = setTimeout(() => { timers.delete(id); if (!destroyed) fn(); }, ms); timers.add(id); return id; };
    const cancel = (id: Timer | null) => { if (id !== null) { clearTimeout(id); timers.delete(id); } };
    let idleTimer: Timer | null = null;
    const cardTimers: Timer[] = [];
    const clearCardTimers = () => { cardTimers.splice(0).forEach(cancel); };

    // ---------------------------------------------------------------- sizing (same frame rules as the other cabinets)
    const layout = () => {
      if (destroyed) return;
      const immersive = host.classList.contains('is-immersive') || (typeof document !== 'undefined' && document.fullscreenElement === host);
      root.classList.toggle('is-immersive', immersive);
      const css = getComputedStyle(host), pad = (a: string, b: string) => (parseFloat(a) || 0) + (parseFloat(b) || 0);
      const hw = host.clientWidth - pad(css.paddingLeft, css.paddingRight);
      const width = hw > 40 ? hw : 360;
      let height: number;
      if (immersive && host.clientHeight > 0) height = host.clientHeight - pad(css.paddingTop, css.paddingBottom);
      else if (width < 560) height = Math.min(Math.max(window.innerHeight - 170, 460), width * 1.7);
      else height = Math.min(Math.max(window.innerHeight - 220, 480), Math.min(720, width * 0.72));
      height = Math.floor(height);
      root.style.setProperty('--pp-h', `${height}px`);
      root.classList.toggle('rm', reduced());
      root.classList.toggle('compact', width < 460);
      root.classList.toggle('short', height < 480);
      root.classList.toggle('wide', width > height * 1.15);
    };
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(layout);
    observer?.observe(host);
    window.addEventListener('resize', layout);

    // ---------------------------------------------------------------- screens
    const btn = (act: string, icon: IconName, label: string, cls = 'pp-btn', size = 28) => {
      const b = h('button', { class: cls, 'data-act': act, 'aria-label': label }, `${iconSvg(icon, size)}<b></b>`);
      b.querySelector('b')!.textContent = label;
      return b;
    };
    function show(name: Screen, el: HTMLElement) {
      closeOver();
      if (name !== 'play') endPlay(true);
      if (name !== 'versus') { closeVersus?.(); closeVersus = null; }
      screen = name;
      view.replaceChildren(el);
      root.dataset.screen = name;
      for (const w of WORLDS) root.classList.remove(`w${w.id}`);
      root.focus({ preventScroll: true });
    }
    function head(title: string, chip = ''): HTMLElement {
      const el = h('header', { class: 'pp-head' });
      el.append(btn('home', 'back', t('back'), 'pp-btn pp-back'));
      const h2 = h('h2'); h2.textContent = title; el.append(h2);
      const c = h('span', { class: 'pp-chip' }, chip); el.append(c);
      return el;
    }

    function showHome() {
      const el = h('div', { class: 'pp-home' });
      const next = nextUnplayed(save), dots = settingsOf(save).dots;
      el.append(btn('parent', 'gear', t('parent'), 'pp-gear', 22));
      const logo = h('div', { class: 'pp-logo' }, `<span class="pp-logo-pals" aria-hidden="true">${palSvg(1, { dots })}<i>+</i>${palSvg(2, { dots })}<i>=</i>${palSvg(3, { dots })}</span><h1></h1>`);
      logo.querySelector('h1')!.textContent = t('title');
      const go = h('button', { class: 'pp-play pp-primary', 'data-act': 'play', 'aria-label': t('play') }, `<span class="pp-play-monster" aria-hidden="true">${next ? monsterSvg(levelSeed(next.id), 'hungry', next.monsters[0]) : ''}</span><span class="pp-play-disc">${iconSvg('play', 64)}</span><b></b>`);
      go.querySelector('b')!.textContent = next ? `${t('play')} ${next.id}` : t('play');
      const menu = h('div', { class: 'pp-menu' });
      const tile = (act: string, icon: IconName, label: string, badge = '') => { const b = btn(act, icon, label, `pp-tile t-${act}`, 34); if (badge) b.append(h('em', {}, badge)); menu.append(b); return b; };
      tile('map', 'map', t('map'), `${iconSvg('star', 12)}${totalStars(save)}`);
      tile('stickers', 'book', t('stickers'), `${clearedCount(save)}`);
      const today = playedToday(services.storage), rec = readDaily(services.storage);
      tile('daily', 'sun', t('daily'), today ? iconSvg('check', 12) : rec.streak > 0 ? `${iconSvg('flame', 12)}${rec.streak}` : '').classList.toggle('done', today);
      tile('endless', 'loop', t('endless'), save.endlessBest > 0 ? `${iconSvg('flame', 12)}${save.endlessBest}` : '');
      const versus = btn('versus', 'versus', t('versus'), 'pp-versus-entry', 26);
      const soon = h('em'); soon.textContent = t('soon'); versus.append(soon);
      el.append(logo, go, menu, versus);
      show('home', el);
    }

    function showMap() {
      const el = h('div', { class: 'pp-page pp-map' });
      el.append(head(t('map'), `${iconSvg('star', 16)}<b>${totalStars(save)}</b>`));
      const scroll = h('div', { class: 'pp-scroll' });
      const open = unlockedIds(save.stars), list = ordered(), current = nextUnplayed(save);
      for (const w of WORLDS) {
        const own = list.filter(l => l.world === w.id), isOpen = worldOpen(w.id, save.stars);
        const sec = h('section', { class: `pp-world w${w.id}${isOpen ? '' : ' locked'}${worldComplete(w.id, save.stars) ? ' complete' : ''}`, 'data-world': String(w.id) });
        const title = h('h3', {}, `<span class="pp-world-n">${isOpen ? w.id : iconSvg('lock', 16)}</span><strong></strong><span class="pp-world-stars">${iconSvg('star', 14)}${own.reduce((n, l) => n + (save.stars[l.id] ?? 0), 0)}/${own.length * 3}</span>`);
        title.querySelector('strong')!.textContent = w.name[i18n.lang];
        sec.append(title);
        const row = h('div', { class: 'pp-levels' });
        own.forEach((lv, i) => {
          const stars = save.stars[lv.id], unlocked = open.has(lv.id);
          const b = h('button', {
            class: `pp-level${stars !== undefined ? ' done' : ''}${unlocked ? '' : ' locked'}${current?.id === lv.id && stars === undefined ? ' current pp-primary' : ''}`,
            'data-act': 'level', 'data-id': lv.id, disabled: !unlocked, 'aria-label': unlocked ? t('levelLabel', { id: lv.id }) : t('locked')
          }, `<span class="pp-level-art">${monsterSvg(levelSeed(lv.id), stars !== undefined ? 'happy' : unlocked ? 'hungry' : 'sleepy')}</span><b>${unlocked ? i + 1 : iconSvg('lock', 14)}</b>${starRow(stars ?? 0)}`);
          row.append(b);
        });
        if (!own.length) { const p = h('p', { class: 'pp-soon' }); p.textContent = t('comingSoon'); row.append(p); }
        sec.append(row); scroll.append(sec);
      }
      el.append(scroll);
      show('map', el);
      scroll.querySelector<HTMLElement>('.pp-level.current')?.scrollIntoView?.({ block: 'center' });
    }

    function showStickers() {
      const el = h('div', { class: 'pp-page pp-book' });
      const list = ordered();
      el.append(head(t('stickers'), `<b>${t('stickerCount', { n: clearedCount(save), total: list.length })}</b>`));
      const scroll = h('div', { class: 'pp-scroll' });
      const grid = h('div', { class: 'pp-stickers' });
      list.forEach((lv) => {
        const got = save.stars[lv.id] !== undefined;
        grid.append(h('button', { class: `pp-sticker w${lv.world}${got ? '' : ' ghost'}`, 'data-act': 'sticker', 'data-id': lv.id, 'aria-label': got ? t('stickerWants', { n: lv.monsters[0] }) : t('locked') }, monsterSvg(levelSeed(lv.id) % Math.max(1, MONSTER_COUNT), got ? 'happy' : 'sleepy')));
      });
      scroll.append(grid); el.append(scroll);
      show('stickers', el);
    }
    function showStickerBig(id: string, button: HTMLElement) {
      const lv = levelById(id); if (!lv) return;
      if (save.stars[id] === undefined) { button.classList.remove('nope'); void button.offsetWidth; button.classList.add('nope'); return; }
      const want = lv.monsters[0];
      const card = h('div', { class: `pp-card pp-zoom w${lv.world}` }, `<div class="pp-zoom-art">${monsterSvg(levelSeed(id), 'cheer', want)}</div><p class="pp-zoom-n">${want}</p><p class="pp-sub"></p>`);
      card.querySelector('.pp-sub')!.textContent = t('stickerWants', { n: want });
      const row = h('div', { class: 'pp-row' }); row.append(btn('close', 'check', t('close'), 'pp-big pp-primary', 34)); card.append(row);
      openOver(card, 'sticker');
      audio.cue('sticker'); audio.sayNumber(want, i18n.lang);
    }

    // ---------------------------------------------------------------- parent corner (behind a gate)
    function showGate(wrong = false) {
      const words = t('numberWords').split(',');
      const digits = [1, 2, 3, 4, 5, 6, 7, 8, 9];
      const code: number[] = [];
      while (code.length < 3) { const d = digits[Math.floor(Math.random() * digits.length)]; if (!code.includes(d)) code.push(d); }
      gate = { code, at: 0 };
      const card = h('div', { class: 'pp-card pp-gate' }, `<h2></h2><p class="pp-sub"></p><p class="pp-gate-words"></p><div class="pp-gate-dots"><i></i><i></i><i></i></div><div class="pp-keys">${digits.map(d => `<button type="button" data-act="gate-key" data-n="${d}">${d}</button>`).join('')}</div>`);
      card.querySelector('h2')!.textContent = t('gateTitle');
      card.querySelector('.pp-sub')!.textContent = wrong ? t('gateWrong') : t('gateAsk');
      card.querySelector('.pp-gate-words')!.textContent = code.map(d => words[d]).join(i18n.lang === 'zh' ? '、' : ', ');
      const row = h('div', { class: 'pp-row' }); row.append(btn('close', 'close', t('close'), 'pp-btn', 24)); card.append(row);
      openOver(card, 'gate');
    }
    function gateKey(n: number) {
      if (!gate) return;
      if (gate.code[gate.at] !== n) { showGate(true); return; }
      gate.at += 1;
      over.querySelectorAll('.pp-gate-dots i').forEach((dot, i) => dot.classList.toggle('on', i < gate!.at));
      if (gate.at >= gate.code.length) { gate = null; showParent(); }
    }

    function showParent() {
      const el = h('div', { class: 'pp-page pp-parent' });
      el.append(head(t('parentTitle')));
      const scroll = h('div', { class: 'pp-scroll' });
      const s = settingsOf(save);
      const group = (title: string) => { const g = h('section', { class: 'pp-group' }); const hh = h('h3'); hh.textContent = title; g.append(hh); scroll.append(g); return g; };
      const seg = (options: { act: string; value: string; label: string; icon?: IconName; on: boolean }[]) => {
        const row = h('div', { class: 'pp-seg', role: 'group' });
        for (const o of options) { const b = h('button', { class: o.on ? 'on' : '', 'data-act': o.act, 'data-value': o.value, 'aria-pressed': String(o.on) }, `${o.icon ? iconSvg(o.icon, 22) : ''}<b></b>`); b.querySelector('b')!.textContent = o.label; row.append(b); }
        return row;
      };
      const tierKey = { sprout: 'tierSprout', sapling: 'tierSapling', tree: 'tierTree' } as const;
      const tiers = group(t('tier'));
      tiers.append(seg(TIERS.map(tier => ({ act: 'tier', value: tier, label: t(tierKey[tier]), icon: tier, on: save.tier === tier }))));
      const help = h('p', { class: 'pp-help' }); help.textContent = t(`${tierKey[save.tier]}Help`); tiers.append(help);
      const note = h('p', { class: 'pp-help dim' }); note.textContent = t('tierNote', { n: LEVELS.length }); tiers.append(note);

      const toggles = h('section', { class: 'pp-group pp-toggles' });
      const toggle = (act: string, icon: IconName, label: string, options: { value: string; label: string; on: boolean }[]) => {
        const line = h('div', { class: 'pp-line' }, `<span class="pp-line-label">${iconSvg(icon, 22)}<b></b></span>`);
        line.querySelector('b')!.textContent = label;
        line.append(seg(options.map(o => ({ ...o, act }))));
        toggles.append(line);
      };
      toggle('voice', 'voice', t('voice'), [{ value: 'on', label: t('on'), on: s.voice }, { value: 'off', label: t('off'), on: !s.voice }]);
      toggle('dots', 'dots', t('dots'), [{ value: 'on', label: t('on'), on: s.dots }, { value: 'off', label: t('off'), on: !s.dots }]);
      toggle('lang', 'globe', t('language'), [{ value: 'zh', label: '中文', on: i18n.lang === 'zh' }, { value: 'en', label: 'English', on: i18n.lang === 'en' }]);
      scroll.append(toggles);

      const prog = group(t('progress'));
      const rec = readDaily(services.storage), missed = topMissed(save, 3);
      const facts: [string, string][] = [
        [t('levelsCleared'), `${clearedCount(save)} / ${LEVELS.length}`],
        [t('starsEarned'), `${totalStars(save)} / ${LEVELS.length * 3}`],
        [t('dailyStreak'), String(rec.streak)],
        [t('endlessBest'), String(save.endlessBest)],
        [t('tricky'), missed.length ? missed.map(m => `${m.n} (${t('times', { n: m.times })})`).join(i18n.lang === 'zh' ? '、' : ', ') : t('trickyNone')]
      ];
      const dl = h('dl', { class: 'pp-facts' });
      for (const [k, v] of facts) { const dt = h('dt'); dt.textContent = k; const dd = h('dd'); dd.textContent = v; dl.append(dt, dd); }
      prog.append(dl);
      const reset = btn('reset', 'trash', t('reset'), 'pp-danger', 20);
      scroll.append(reset);
      el.append(scroll);
      show('parent', el);
    }
    function showResetConfirm() {
      const card = h('div', { class: 'pp-card pp-confirm' }, `<div class="pp-confirm-art">${iconSvg('trash', 44)}</div><h2></h2>`);
      card.querySelector('h2')!.textContent = t('resetAsk');
      const row = h('div', { class: 'pp-row' });
      const no = btn('close', 'close', t('resetNo'), 'pp-big pp-primary', 30), yes = btn('reset-yes', 'trash', t('resetYes'), 'pp-btn pp-danger-btn', 24);
      row.append(yes, no); card.append(row);
      openOver(card, 'confirm');
    }
    function applySettings() {
      const s = settingsOf(save);
      audio.setVoice(s.voice);
      play?.board.setOptions({ lang: i18n.lang, showDots: s.dots, voice: s.voice });
    }

    // ---------------------------------------------------------------- overlay cards
    function openOver(card: HTMLElement, name: string) {
      clearCardTimers();
      over.replaceChildren(card); over.hidden = false; root.dataset.screen = name;
      root.focus({ preventScroll: true });
    }
    function closeOver() {
      clearCardTimers(); gate = null; shareText = null;
      if (over.hidden) return;
      over.hidden = true; over.replaceChildren(); root.dataset.screen = screen;
    }

    // ---------------------------------------------------------------- playing a puzzle
    let undoBtn: HTMLButtonElement | null = null, hintBtn: HTMLButtonElement | null = null, restartBtn: HTMLButtonElement | null = null, cutBtn: HTMLButtonElement | null = null;

    /** Tear down the board on screen. `runOver` false keeps an Endless run going into its next puzzle. */
    function endPlay(runOver: boolean) {
      cancel(idleTimer); idleTimer = null;
      if (!play) return;
      const p = play; play = null;
      if (runOver && p.mode.kind === 'endless' && endless.streak > 0) {
        services.reportEnd?.({ result: 'win', value: endless.streak });
        track('pp_endless_run', { streak: endless.streak, step: endless.step, tier: save.tier });
      }
      p.board.destroy(); audio.stop();
      undoBtn = hintBtn = restartBtn = cutBtn = null;
    }
    const hintReady = () => !play || settingsOf(save).hint !== 'late' || play.undos + play.refusals > 0 || performance.now() - play.startedAt >= LATE_MS;
    function armIdle() {
      cancel(idleTimer); idleTimer = null;
      if (!play || play.won) return;
      hintBtn?.classList.remove('nudge');
      const mode = settingsOf(save).hint;
      if (mode === 'nudge') idleTimer = later(() => { hintBtn?.classList.add('nudge'); }, NUDGE_MS);
      else if (mode === 'late' && !hintReady()) idleTimer = later(refreshBar, Math.max(0, LATE_MS - (performance.now() - play.startedAt)) + 30);
    }
    function refreshBar() {
      if (!play) return;
      const state = play.board.getState(), canUndo = play.board.canUndo();
      const stuck = !play.won && isStuck(state);
      root.classList.toggle('is-stuck', stuck);
      if (undoBtn) { undoBtn.disabled = !canUndo; undoBtn.classList.toggle('pulse', stuck && canUndo); }
      if (restartBtn) restartBtn.classList.toggle('pulse', stuck && !canUndo);
      if (hintBtn) { hintBtn.classList.toggle('wait', !hintReady()); hintBtn.disabled = play.won; }
      if (cutBtn) {
        cutBtn.querySelector('em')!.textContent = String(state.scissors);
        cutBtn.disabled = state.scissors <= 0 || play.won;
        cutBtn.classList.toggle('armed', play.armed && state.scissors > 0);
        cutBtn.setAttribute('aria-pressed', String(play.armed));
      }
    }

    function startPlay(mode: Mode, puzzle: Puzzle, par: number, seeds: number[], sameRun = false) {
      endPlay(!sameRun);
      const el = h('div', { class: 'pp-playscreen' });
      const top = h('div', { class: 'pp-top' });
      const tag = h('span', { class: 'pp-tag' });
      if (mode.kind === 'level') tag.innerHTML = `<i>${mode.level.id}</i>${starRow(save.stars[mode.level.id] ?? 0)}`;
      else if (mode.kind === 'daily') tag.innerHTML = `${iconSvg('sun', 18)}<i>${mode.key.slice(5)}</i>`;
      else tag.innerHTML = `${iconSvg('loop', 18)}${iconSvg('flame', 16)}<i data-streak>${endless.streak}</i>`;
      tag.setAttribute('aria-label', mode.kind === 'level' ? t('levelLabel', { id: mode.level.id }) : mode.kind === 'daily' ? t('dailyLabel', { day: mode.key }) : `${t('endlessLabel')} · ${t('streak', { n: endless.streak })}`);
      top.append(tag);
      const teach = mode.kind === 'level' ? mode.level.teach : undefined;
      if (teach) { const line = h('p', { class: 'pp-teach' }); line.textContent = teach[i18n.lang]; top.append(line); }
      const boardHost = h('div', { class: 'pp-boardhost' });
      const bar = h('div', { class: 'pp-bar' });
      bar.append(btn('leave', 'back', t('back'), 'pp-btn pp-back'));
      const tools = h('div', { class: 'pp-tools' });
      undoBtn = btn('undo', 'undo', t('undo')); hintBtn = btn('hint', 'hint', t('hint'), 'pp-btn pp-hint'); restartBtn = btn('restart', 'restart', t('restart'));
      tools.append(undoBtn, hintBtn, restartBtn);
      if (puzzle.scissors > 0) { cutBtn = btn('scissors', 'scissors', t('scissors'), 'pp-btn pp-cut'); cutBtn.append(h('em')); tools.append(cutBtn); } else cutBtn = null;
      bar.append(tools);
      el.append(top, boardHost, bar);
      show('play', el);
      if (mode.kind === 'level') root.classList.add(`w${mode.level.world}`);
      const s = settingsOf(save);
      const board = createBoard(boardHost, services, audio, {
        puzzle, lang: i18n.lang, showDots: s.dots, voice: s.voice, monsterSeeds: seeds,
        onChange: () => { if (!play) return; if (play.armed) { play.armed = false; play.board.armScissors(false); } refreshBar(); armIdle(); },
        onRefused: (why: Refusal) => {
          if (!play) return;
          play.refusals += 1;
          if (why === 'too-many' || why === 'too-few') { noteMissed(save, play.board.getState().monsters.filter(m => !m.fed).map(m => m.want)); persist(); }
          refreshBar(); armIdle();
        },
        onWin: (state: State) => win(state)
      });
      play = { mode, puzzle, par, seeds, board, hinted: false, undos: 0, refusals: 0, startedAt: performance.now(), won: false, armed: false };
      if (paused) board.setLocked(true);
      if (mode.kind === 'level') { save.last = mode.level.id; persist(); }
      layout(); refreshBar(); armIdle();
      if (teach) audio.say(teach[i18n.lang], i18n.lang);
    }
    function startLevel(lv: LevelDef) { startPlay({ kind: 'level', level: lv }, lv, lv.par, monsterSeeds(lv.id, lv.monsters.length)); }
    function generated(rng: () => number, step: number): { puzzle: Puzzle; par: number; seeds: number[] } {
      // The generator promises a solvable puzzle; a second draw covers a bad one rather than showing it.
      for (let i = 0; i < 8; i += 1) {
        const puzzle = makePuzzle(rng, save.tier, step), par = parOf(puzzle);
        if (par !== null && par > 0) return { puzzle, par, seeds: puzzle.monsters.map(() => Math.floor(rng() * Math.max(1, MONSTER_COUNT))) };
      }
      const lv = ordered()[0];
      return { puzzle: lv, par: lv.par, seeds: monsterSeeds(lv.id, lv.monsters.length) };
    }
    function startDaily() {
      const key = dailyKey(), g = generated(dailyRandom(`plus-pals:${save.tier}`, key), DAILY_STEP);
      startPlay({ kind: 'daily', key }, g.puzzle, g.par, g.seeds);
    }
    function startEndless(fresh: boolean) {
      if (fresh) { endless.step = START_STEP; endless.streak = 0; endless.quick = 0; }
      const g = generated(services.random, endless.step);
      startPlay({ kind: 'endless' }, g.puzzle, g.par, g.seeds, !fresh);
    }
    function restartPlay() {
      if (!play) return;
      closeOver();
      const p = play;
      if (p.won) { // a finished board starts over as a fresh visit (Endless moves on: its streak counts new puzzles only)
        if (p.mode.kind === 'endless') startEndless(false); else startPlay(p.mode, p.puzzle, p.par, p.seeds);
        return;
      }
      p.board.armScissors(false); p.armed = false;
      p.board.reset();
      p.hinted = false; p.undos = 0; p.refusals = 0; p.startedAt = performance.now();
      refreshBar(); armIdle();
    }
    function undo() {
      if (!play || play.won || paused) return;
      if (play.board.undo()) play.undos += 1;
      refreshBar();
    }
    function hint() {
      if (!play || play.won || paused || !hintBtn) return;
      const shake = (el: HTMLElement | null) => { if (!el) return; el.classList.remove('nope'); void el.offsetWidth; el.classList.add('nope'); };
      if (!hintReady()) { shake(hintBtn); audio.cue('tap'); return; }
      const move = hintFor(play.board.getState());
      hintBtn.classList.remove('nudge');
      // No winning line from here: point at the way back instead.
      if (!move) { shake(play.board.canUndo() ? undoBtn : restartBtn); refreshBar(); return; }
      play.hinted = true;
      play.board.hint(move);
      audio.cue('tap');
      armIdle();
    }
    function toggleScissors() {
      if (!play || play.won || paused) return;
      play.armed = !play.armed && play.board.getState().scissors > 0;
      play.board.armScissors(play.armed);
      audio.cue('tap');
      refreshBar();
    }

    // ---------------------------------------------------------------- winning
    function win(state: State) {
      if (!play || play.won) return;
      const p = play;
      p.won = true; p.board.setLocked(true);
      cancel(idleTimer); idleTimer = null;
      const stars = starsFor({ hinted: p.hinted, moves: state.moves, par: p.par });
      const facts: WinFacts = { mode: p.mode.kind, stars, moves: state.moves, newSticker: false, worldDone: false, allDone: false, streak: 0 };
      if (p.mode.kind === 'level') {
        const lv = p.mode.level, before = save.stars[lv.id], wasComplete = worldComplete(lv.world, save.stars);
        facts.newSticker = before === undefined;
        save.stars[lv.id] = Math.max(before ?? 0, stars);
        facts.worldDone = !wasComplete && worldComplete(lv.world, save.stars);
        facts.allDone = facts.newSticker && clearedCount(save) === LEVELS.length;
        persist();
        services.reportScore(totalStars(save));
        services.reportComplete(clearedCount(save) / Math.max(1, LEVELS.length));
        services.reportEnd?.({ result: 'win', value: stars });
        track('pp_level_clear', { world: lv.world, level: levelSeed(lv.id) + 1, stars, moves: state.moves, hinted: p.hinted ? 1 : 0, undos: p.undos, tier: save.tier });
      } else if (p.mode.kind === 'daily') {
        facts.streak = recordDaily(services.storage, stars, '', p.mode.key).streak;
        services.reportEnd?.({ result: 'win', value: stars });
        track('pp_daily_clear', { stars, streak: facts.streak, moves: state.moves, hinted: p.hinted ? 1 : 0, tier: save.tier });
      } else {
        endless.streak += 1; facts.streak = endless.streak;
        if (endless.streak > save.endlessBest) { save.endlessBest = endless.streak; persist(); }
        // Two quick, clean clears in a row: a step harder. A hint or a lot of undoing: a step easier.
        const quick = !p.hinted && p.undos <= 1 && performance.now() - p.startedAt <= QUICK_MS;
        if (p.hinted || p.undos >= 4) { endless.step = Math.max(0, endless.step - 1); endless.quick = 0; }
        else if (quick && (endless.quick += 1) >= 2) { endless.step = Math.min(MAX_STEP, endless.step + 1); endless.quick = 0; }
        else if (!quick) endless.quick = 0;
      }
      lastWin = facts;
      refreshBar();
      audio.cue('win');
      if (reduced()) showWin(p, facts); else cardTimers.push(later(() => showWin(p, facts), 380));
    }

    function showWin(p: Play, facts: WinFacts) {
      if (play !== p) return;
      const lv = p.mode.kind === 'level' ? p.mode.level : null;
      const big = facts.worldDone || facts.allDone;
      const card = h('div', { class: `pp-card pp-win${big ? ' big' : ''}${lv ? ` w${lv.world}` : ''}`, 'data-stars': String(facts.stars) });
      const confetti = Array.from({ length: big ? 28 : 12 }, (_, i) => `<i style="--x:${(i * 37) % 100}%;--d:${(i % 7) * 0.12}s;--c:${['#ff8fab', '#ffd43b', '#69db7c', '#74c0fc', '#b197fc'][i % 5]}"></i>`).join('');
      const cheering = big && lv ? ordered().filter(l => l.world === lv.world) : [];
      const friends = cheering.length > 1 ? cheering.map((l, i) => `<span style="--i:${i}">${monsterSvg(levelSeed(l.id), 'cheer')}</span>`).join('') : '';
      card.innerHTML = `<div class="pp-confetti" aria-hidden="true">${confetti}</div>
        <div class="pp-win-art">${p.seeds.slice(0, 3).map(seed => `<span>${monsterSvg(seed, 'cheer')}</span>`).join('')}</div>
        <h2></h2>
        <div class="pp-stars" role="img" aria-label="${facts.stars} / 3">${[1, 2, 3].map(i => `<i class="${i <= facts.stars ? 'earned' : ''}">${iconSvg('star', 56)}</i>`).join('')}</div>
        ${friends ? `<div class="pp-friends" aria-hidden="true">${friends}</div>` : ''}
        <p class="pp-sub"></p>`;
      card.querySelector('h2')!.textContent = t('cleared');
      const sub = card.querySelector<HTMLElement>('.pp-sub')!;
      if (facts.allDone) sub.textContent = t('allDone');
      else if (facts.worldDone && lv) sub.textContent = t('worldDone', { name: worldName(lv.world, i18n) });
      else if (p.mode.kind === 'level') sub.hidden = true;
      else {
        sub.innerHTML = `${iconSvg('flame', 20)}<b></b>`;
        sub.querySelector('b')!.textContent = p.mode.kind === 'daily' ? t('dayStreak', { n: facts.streak }) : `${t('streak', { n: facts.streak })} · ${t('best', { n: save.endlessBest })}`;
      }
      if (facts.newSticker && lv) {
        const fly = h('div', { class: 'pp-newsticker' }, `<span class="pp-fly">${monsterSvg(levelSeed(lv.id), 'happy')}</span><span class="pp-into">${iconSvg('book', 34)}<em>+1</em></span><b></b>`);
        fly.querySelector('b')!.textContent = t('newSticker');
        card.append(fly);
      }
      const row = h('div', { class: 'pp-row' });
      const after = lv ? levelAfter(lv.id) : undefined;
      if (p.mode.kind !== 'endless') row.append(btn('replay', 'restart', t('replay'), 'pp-btn', 24));
      if (p.mode.kind === 'level') row.append(btn('map', 'map', t('map'), 'pp-btn', 24)); else if (p.mode.kind === 'endless') row.append(btn('home', 'home', t('home'), 'pp-btn', 24));
      if (p.mode.kind === 'daily') {
        const zh = i18n.lang === 'zh';
        shareText = resultLine('plus-pals', { score: '★'.repeat(facts.stars) + '☆'.repeat(3 - facts.stars), day: p.mode.key, streak: facts.streak, zh, good: facts.stars >= 2 });
        const share = btn('share', 'share', t('share'), 'pp-btn pp-share', 24);
        row.append(share);
        row.append(btn('home', 'check', t('home'), 'pp-big pp-primary', 40));
      } else if (p.mode.kind === 'endless' || after) row.append(btn('next', 'next', t('next'), 'pp-big pp-primary', 44));
      else row.append(btn('map', 'check', t('map'), 'pp-big pp-primary', 40));
      card.append(row);
      openOver(card, 'win');
      // Stars pop in one by one, then the sticker flies into the book.
      const stars = [...card.querySelectorAll<HTMLElement>('.pp-stars i.earned')];
      const sticker = card.querySelector<HTMLElement>('.pp-newsticker');
      if (reduced()) { stars.forEach(s => s.classList.add('on')); sticker?.classList.add('on'); audio.cue('star'); if (sticker) audio.cue('sticker'); return; }
      stars.forEach((s, i) => cardTimers.push(later(() => { s.classList.add('on'); audio.cue('star'); }, 350 + i * 420)));
      if (sticker) cardTimers.push(later(() => { sticker.classList.add('on'); audio.cue('sticker'); }, 350 + stars.length * 420 + 200));
      if (big) cardTimers.push(later(() => audio.cue('win'), 350 + stars.length * 420 + 700));
    }
    function nextAfterWin() {
      if (!play) { showHome(); return; }
      if (play.mode.kind === 'endless') { startEndless(false); return; }
      const after = play.mode.kind === 'level' ? levelAfter(play.mode.level.id) : undefined;
      if (after) startLevel(after); else showMap();
    }

    // ---------------------------------------------------------------- input
    function act(name: string, el: HTMLElement) {
      switch (name) {
        case 'play': { const lv = nextUnplayed(save); if (lv) startLevel(lv); break; }
        case 'home': showHome(); break;
        case 'leave': if (play?.mode.kind === 'level') showMap(); else showHome(); break;
        case 'map': showMap(); break;
        case 'stickers': showStickers(); break;
        case 'daily': startDaily(); break;
        case 'endless': startEndless(true); break;
        case 'versus': {
          const box = h('div', { class: 'pp-page pp-versus-host' });
          show('versus', box);
          const s = settingsOf(save);
          closeVersus = openVersus(box, { services, audio, i18n, tier: save.tier, dots: s.dots, voice: s.voice, exit: () => showHome() });
          break;
        }
        case 'parent': showGate(); break;
        case 'gate-key': gateKey(Number(el.dataset.n)); break;
        case 'level': { const lv = levelById(el.dataset.id ?? ''); if (lv && unlockedIds(save.stars).has(lv.id)) startLevel(lv); break; }
        case 'sticker': showStickerBig(el.dataset.id ?? '', el); break;
        case 'close': closeOver(); break;
        case 'undo': undo(); return;
        case 'hint': hint(); return;
        case 'restart': audio.cue('undo'); restartPlay(); return;
        case 'scissors': toggleScissors(); return;
        case 'replay': restartPlay(); break;
        case 'next': nextAfterWin(); break;
        case 'share': if (shareText) { const line = shareText; void shareResult(line, services.track).then((outcome) => { const label = shareFeedback(outcome, line, i18n.lang === 'zh'); const b = el.querySelector('b'); if (label && b && !destroyed) { b.textContent = label; el.classList.add('said'); } }); } return;
        case 'tier': if (TIERS.includes(el.dataset.value as Tier)) { save.tier = el.dataset.value as Tier; delete save.voice; delete save.dots; persist(); applySettings(); track('pp_tier', { tier: save.tier }); showParent(); } break;
        case 'voice': save.voice = el.dataset.value === 'on'; persist(); applySettings(); showParent(); break;
        case 'dots': save.dots = el.dataset.value === 'on'; persist(); applySettings(); showParent(); break;
        case 'lang': if (el.dataset.value === 'zh' || el.dataset.value === 'en') { save.lang = el.dataset.value; persist(); i18n = createI18n(save.lang); applySettings(); showParent(); } break;
        case 'reset': showResetConfirm(); break;
        case 'reset-yes': { const keep = { lang: save.lang, tier: save.tier, voice: save.voice, dots: save.dots }; save = { ...emptySave(), ...keep }; persist(); services.storage.remove('daily'); showParent(); break; }
        default: return;
      }
      audio.cue('tap');
    }
    const onClick = (e: MouseEvent) => {
      if (paused) return;
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (el && root.contains(el) && !(el as HTMLButtonElement).disabled) act(el.dataset.act ?? '', el);
    };
    const onKey = (e: KeyboardEvent) => {
      if (paused || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'escape' || k === 'backspace') {
        if ((e.target as HTMLElement).closest?.('input,textarea')) return;
        e.preventDefault();
        if (!over.hidden && root.dataset.screen !== 'win') closeOver();
        else if (screen === 'play') act('leave', root);
        else if (screen !== 'home') showHome();
        return;
      }
      if (k === 'enter' || k === ' ') {
        // A real key on a focused button clicks it natively; anything else presses the screen's main button.
        if (e.isTrusted && document.activeElement instanceof HTMLButtonElement && root.contains(document.activeElement)) return;
        const main = (over.hidden ? view : over).querySelector<HTMLButtonElement>('.pp-primary');
        if (main) { e.preventDefault(); main.click(); }
        return;
      }
      if (screen !== 'play' || !over.hidden) return;
      if (k === 'z' || k === 'u') { e.preventDefault(); undo(); }
      else if (k === 'h' || k === '?') { e.preventDefault(); hint(); }
      else if (k === 'r') { e.preventDefault(); restartPlay(); }
    };
    root.addEventListener('click', onClick);
    root.addEventListener('keydown', onKey);

    // Debug / test handle: tests and the art capture drive the board through it, whatever the board's DOM looks like.
    (root as unknown as { __pp: unknown }).__pp = {
      get screen() { return root.dataset.screen; },
      get board() { return play?.board ?? null; },
      get mode() { return play?.mode.kind ?? null; },
      get level() { return play?.mode.kind === 'level' ? play.mode.level.id : null; },
      get puzzle() { return play?.puzzle ?? null; },
      get par() { return play?.par ?? null; },
      get won() { return play?.won ?? false; },
      get lastWin() { return lastWin; },
      get save() { return save; },
      get lang() { return i18n.lang; },
      get run() { return { ...endless }; },
      get gateCode() { return gate ? [...gate.code] : null; },
      start: (id: string) => { const lv = levelById(id); if (lv) startLevel(lv); },
      /** One move of a shortest line, played through the board like a remote player's. */
      step: () => { if (!play || play.won) return false; const m = hintFor(play.board.getState()); return m ? play.board.applyMove(m) : false; },
      /** Play the current puzzle to its end. */
      solve: () => { let n = 0; while (play && !play.won && n < 60) { const m = hintFor(play.board.getState()); if (!m || !play.board.applyMove(m)) break; n += 1; } return n; },
      home: showHome, map: showMap, stickers: showStickers, parent: showParent, daily: startDaily, endless: () => startEndless(true)
    };

    layout();
    showHome();

    return {
      pause() { paused = true; play?.board.setLocked(true); audio.stop(); },
      resume() { paused = false; if (play) play.board.setLocked(play.won); },
      restart() { if (play) restartPlay(); else if (screen !== 'home') showHome(); },
      destroy() {
        if (destroyed) return;
        endPlay(true);
        destroyed = true;
        closeVersus?.(); closeVersus = null;
        timers.forEach(clearTimeout); timers.clear();
        observer?.disconnect(); window.removeEventListener('resize', layout);
        root.removeEventListener('click', onClick); root.removeEventListener('keydown', onKey);
        audio.stop();
        host.replaceChildren();
      }
    };
  }
};

export { unlockedIds, starsFor } from './progress';
export default plusPals;
