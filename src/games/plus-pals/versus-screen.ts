import type { GameServices } from '../../core/game-types';
import { monsterSvg } from './art';
import type { PalsAudio } from './audio';
import { createBoard } from './board';
import type { I18n } from './i18n';
import { iconSvg } from './icons';
import { isWon } from './rules';
import { distance, isStuck } from './solver';
import type { BoardHandle, Lang, Move, MonsterMood, Puzzle, State } from './types';
import { CROWN, PICTO, STAR, plantSvg, robotSvg, type RobotMood } from './versus-art';
import { createClock } from './versus-clock';
import { LOSE_LINES, WIN_LINES, versusText, type VKey } from './versus-i18n';
import {
  AVATARS, MODES, ROBOTS, SETUP_KEY, TARGETS, TIERS, demoMove, newMatch, other, parseSetup, racePuzzles, reduce, robotPlan, roundRng, turnFacts, turnsPuzzle,
  type Box, type Match, type Mode, type Setup, type Side
} from './versus-match';
import { VERSUS_STYLES } from './versus-styles';
import { keysForPuzzle, reactionClipKeys, type ReactionKey } from './voice-clips';

/**
 * Versus / 对战: the setup screen and the three ways to play a match on one device.
 *
 *   race   — the screen splits in two, one board each, first to feed their monster takes the round
 *   turns  — one shared board, one move each, whoever feeds a monster takes a point
 *   robot  — the race against one of three robots, whose board sits smaller above the player's
 *
 * The rules of a match live in versus-match.ts (pure); this file draws it and keeps time. Every timer runs on one
 * pausable clock, so `pause()` freezes the countdown, the robot and the gaps between rounds, and the teardown
 * leaves nothing running. The shell gives a host that covers the whole game and gets back the teardown function,
 * which also carries `pause` and `resume`.
 *
 * The voice: the lines of the match itself (ready, go, point, you win) belong to both players and are said once,
 * by the screen. A board only speaks where one player listens to it: the shared board of take-turns and the
 * player's own board against a robot. In the two-player race both boards stay silent, since two boards talking at
 * once is noise. "So close!" is for the one player who lost to the robot.
 */
type Tier = Setup['players'][0]['tier'];
export type VersusContext = {
  services: GameServices;
  audio: PalsAudio;
  i18n: I18n;
  tier: Tier;
  dots: boolean;
  voice: boolean;
  exit(): void;
};
export type VersusHandle = (() => void) & { pause(): void; resume(): void };

type Seat = 'facing' | 'side';
type Game = {
  match: Match; seat: Seat; el: HTMLElement;
  /** race / robot: one board per side. turns: the shared board is boards[0]. */
  boards: [BoardHandle | null, BoardHandle | null];
  /** What each board's lock should be when the game is not paused. */
  locks: [boolean, boolean];
  /** A board that is only being shown its answer keeps its fanfare to itself. */
  quiet: [boolean, boolean];
  armed: boolean;
  over: HTMLElement | null;
};
/** Debug / test handle on the versus root (`root.__ppv`). */
export type VersusDebug = {
  readonly view: 'setup' | 'match';
  readonly setup: Setup;
  readonly match: Match | null;
  readonly boards: readonly (BoardHandle | null)[];
  readonly layout: string | null;
  readonly paused: boolean;
  readonly timers: number;
  /** Play one solver move on a side's board (side 0 in take-turns), like a remote player would. */
  step(side?: Side): boolean;
};

const ROBOT_SEED: Record<Setup['robot'], number> = { easy: 21, normal: 9, hard: 16 };
const ROBOT_NAME: Record<Setup['robot'], VKey> = { easy: 'robotEasy', normal: 'robotNormal', hard: 'robotHard' };
const ROBOT_HELP: Record<Setup['robot'], VKey> = { easy: 'robotEasyHelp', normal: 'robotNormalHelp', hard: 'robotHardHelp' };
const TIER_NAME: Record<Tier, VKey> = { sprout: 'tierSprout', sapling: 'tierSapling', tree: 'tierTree' };
const MODE_NAME: Record<Mode, VKey> = { race: 'modeRace', turns: 'modeTurns', robot: 'modeRobot' };
const MODE_HELP: Record<Mode, VKey> = { race: 'modeRaceHelp', turns: 'modeTurnsHelp', robot: 'modeRobotHelp' };
const CONFETTI = ['#ff8fab', '#ffd43b', '#69db7c', '#74c0fc', '#b197fc'];
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export function openVersus(host: HTMLElement, ctx: VersusContext): VersusHandle {
  const { services, audio } = ctx;
  const lang: Lang = ctx.i18n.lang;
  const t = versusText(lang);
  const rm = !!services.isReducedMotion;
  const clock = createClock();
  let setup: Setup = (() => { try { return parseSetup(services.storage.get<unknown>(SETUP_KEY, null), ctx.tier); } catch { return parseSetup(null, ctx.tier); } })();
  let game: Game | null = null;
  let dead = false, userPaused = false, shellPaused = false, hiddenPaused = false;

  const root = document.createElement('div');
  root.className = `ppv${rm ? ' is-rm' : ''}`;
  root.dataset.ppv = '';
  const style = document.createElement('style'); style.textContent = VERSUS_STYLES;
  const view = document.createElement('div'); view.style.display = 'contents';
  root.append(style, view);
  host.append(root);

  /** A line of the match itself, when the voice is on. */
  const speak = (key: ReactionKey, queue = false) => { if (ctx.voice) audio.react(key, lang, queue); };
  if (ctx.voice) audio.preload(reactionClipKeys(['ready', 'go', 'point', 'soClose', 'youWin']), lang);

  const save = () => { try { services.storage.set(SETUP_KEY, setup); } catch { /* storage full or blocked: play on */ } };
  const track = (name: string, params: Record<string, number | string>) => { try { services.track?.(name, params); } catch { /* analytics is optional */ } };
  const size = () => ({ w: root.clientWidth || 360, h: root.clientHeight || 640 });
  const q = <T extends HTMLElement = HTMLElement>(sel: string, from: ParentNode = root) => from.querySelector<T>(sel);
  const face = (side: Side, mood: MonsterMood = 'hungry') => (side === 1 && setup.mode === 'robot' ? robotSvg(setup.robot, mood === 'cheer' ? 'cheer' : 'idle') : monsterSvg(setup.players[side].avatar, mood));

  /* ───────────────────────────── sizes ───────────────────────────── */
  function autoSeat(): Seat {
    const { w, h } = size();
    let coarse = false;
    try { coarse = (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) || (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0); } catch { /* no media queries here */ }
    // A desk screen or a phone on its side: both players look from the same edge. A tablet lying flat or a phone
    // held between two players: they sit opposite each other.
    return !coarse || (w > h && h < 520) ? 'side' : 'facing';
  }
  /** A phone on its side is too low to split into a near and a far half: there both players sit side by side. */
  const canFace = () => { const { w, h } = size(); return !(w > h && h < 520); };
  const seatOf = (): Seat => (!canFace() ? 'side' : setup.facing === 'auto' ? autoSeat() : setup.facing);
  function layoutOf(mode: Mode, seat: Seat): 'col' | 'row' {
    const { w, h } = size();
    if (mode === 'robot') return h >= 540 && w / h < 1.5 ? 'col' : 'row';
    if (mode === 'race') return seat === 'facing' || w < h * 0.9 ? 'col' : 'row';
    return seat === 'facing' || w <= h ? 'col' : 'row';
  }
  function measure() {
    if (dead) return;
    const { w, h } = size();
    root.classList.toggle('is-wide', w > h * 1.15);
    root.classList.toggle('is-short', h < 480);
    root.classList.toggle('is-big', Math.min(w, h) >= 700);
    root.classList.toggle('is-immersive', !!host.closest('.is-immersive'));
    if (game) { const l = layoutOf(game.match.mode, game.seat); game.el.dataset.layout = l; if (game.over?.classList.contains('ppv-end')) game.over.dataset.layout = l; }
  }
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
  observer?.observe(root);

  /* ───────────────────────────── setup screen ───────────────────────────── */
  function showSetup() {
    endGame();
    root.dataset.view = 'setup';
    measure();
    const seat = seatOf();
    const el = document.createElement('div'); el.className = 'ppv-setup';
    const modeArt = (m: Mode) => (m === 'robot' ? robotSvg(setup.robot) : PICTO[m]);
    const tiers = (side: Side) => `<div class="ppv-tiers" role="group">${TIERS.map(tier => `<button type="button" class="ppv-tier${setup.players[side].tier === tier ? ' on' : ''}" data-v="tier" data-side="${side}" data-value="${tier}" aria-pressed="${setup.players[side].tier === tier}" aria-label="${esc(t(TIER_NAME[tier]))}">${plantSvg(tier)}<b>${esc(t(TIER_NAME[tier]))}</b></button>`).join('')}</div>`;
    const picker = (side: Side) => `<div class="ppv-pick"><button type="button" class="ppv-arrow" data-v="ava" data-side="${side}" data-d="-1" aria-label="${esc(t('changeMonster'))}">${PICTO.left}</button>`
      + `<button type="button" class="ppv-face" data-v="ava" data-side="${side}" data-d="1" data-face="${side}" aria-label="${esc(t('player', { n: side + 1 }))}">${monsterSvg(setup.players[side].avatar, 'happy')}</button>`
      + `<button type="button" class="ppv-arrow" data-v="ava" data-side="${side}" data-d="1" aria-label="${esc(t('changeMonster'))}">${PICTO.right}</button></div>`;
    const robots = `<span class="ppv-face" data-face="1">${robotSvg(setup.robot)}</span><span class="ppv-name">${esc(t(ROBOT_NAME[setup.robot]))}<small>${esc(t(ROBOT_HELP[setup.robot]))}</small></span>`
      + `<div class="ppv-tiers" role="group">${ROBOTS.map(r => `<button type="button" class="ppv-tier${setup.robot === r ? ' on' : ''}" data-v="robot" data-value="${r}" aria-pressed="${setup.robot === r}" aria-label="${esc(t(ROBOT_NAME[r]))}">${robotSvg(r)}<b>${esc(t(ROBOT_NAME[r]))}</b></button>`).join('')}</div>`;
    el.innerHTML = `<header class="ppv-head"><button type="button" class="pp-btn" data-v="exit" aria-label="${esc(t('back'))}">${iconSvg('back')}<b>${esc(t('back'))}</b></button><h2>${esc(t('title'))}</h2><span></span></header>`
      + `<div class="ppv-body">`
      + `<div class="ppv-modes" role="group">${MODES.map(m => `<button type="button" class="ppv-mode${setup.mode === m ? ' on' : ''}" data-v="mode" data-value="${m}" aria-pressed="${setup.mode === m}" title="${esc(t(MODE_HELP[m]))}"><span class="ppv-mode-art">${modeArt(m)}</span><b>${esc(t(MODE_NAME[m]))}</b></button>`).join('')}</div>`
      + `<div class="ppv-players"><section class="ppv-pcard p0">${picker(0)}${tiers(0)}</section><span class="ppv-vs">VS</span><section class="ppv-pcard p1">${setup.mode === 'robot' ? robots : picker(1) + tiers(1)}</section></div>`
      + `<div class="ppv-opts"><div class="ppv-seg" role="group" aria-label="${esc(t('firstTo', { n: setup.target }))}"><i>${STAR}</i>${TARGETS.map(n => `<button type="button" class="${setup.target === n ? 'on' : ''}" data-v="target" data-value="${n}" aria-pressed="${setup.target === n}" aria-label="${esc(t('firstTo', { n }))}">${n}</button>`).join('')}</div>`
      + (setup.mode === 'robot' || !canFace() ? '' : `<div class="ppv-seg" role="group">${(['facing', 'side'] as const).map(s => `<button type="button" class="${seat === s ? 'on' : ''}" data-v="seat" data-value="${s}" aria-pressed="${seat === s}" aria-label="${esc(t(s))}" title="${esc(t(s))}">${PICTO[s]}</button>`).join('')}</div>`)
      + `</div></div>`
      + `<footer class="ppv-foot"><button type="button" class="pp-big ppv-go" data-v="start" aria-label="${esc(t('go'))}">${iconSvg('play', 40)}<b>${esc(t('go'))}</b></button></footer>`;
    view.replaceChildren(el);
  }
  function changeSetup(el: HTMLElement) {
    const v = el.dataset.v, value = el.dataset.value ?? '', side = (el.dataset.side === '1' ? 1 : 0) as Side;
    let popped: Side | null = null;
    if (v === 'mode' && (MODES as readonly string[]).includes(value)) setup = { ...setup, mode: value as Mode };
    else if (v === 'target' && TARGETS.includes(Number(value))) setup = { ...setup, target: Number(value) };
    else if (v === 'seat' && (value === 'facing' || value === 'side')) setup = { ...setup, facing: value };
    else if (v === 'robot' && (ROBOTS as readonly string[]).includes(value)) { setup = { ...setup, robot: value as Setup['robot'] }; popped = 1; }
    else if (v === 'tier' && (TIERS as readonly string[]).includes(value)) { const players: Setup['players'] = [{ ...setup.players[0] }, { ...setup.players[1] }]; players[side].tier = value as Tier; setup = { ...setup, players }; }
    else if (v === 'ava') {
      // The next monster in the row that the other player has not taken.
      const taken = setup.players[other(side)].avatar, d = el.dataset.d === '-1' ? -1 : 1, n = AVATARS.length;
      let i = AVATARS.indexOf(setup.players[side].avatar);
      do { i = (i + d + n) % n; } while (AVATARS[i] === taken);
      const players: Setup['players'] = [{ ...setup.players[0] }, { ...setup.players[1] }]; players[side].avatar = AVATARS[i]; setup = { ...setup, players }; popped = side;
    } else return;
    save();
    audio.cue('tap');
    showSetup();
    if (popped !== null) q(`[data-face="${popped}"]`)?.classList.add('pop');
  }

  /* ───────────────────────────── a match ───────────────────────────── */
  const pips = (side: Side, target: number) => `<span class="ppv-pips" data-pips="${side}">${Array.from({ length: target }, () => '<i></i>').join('')}</span>`;
  const who = (side: Side, target: number) => `<span class="ppv-ava" data-ava="${side}">${face(side, 'happy')}</span><b class="ppv-n" data-n="${side}">0</b>${pips(side, target)}`;
  const pauseBtn = () => `<button type="button" class="ppv-menu" data-v="pause" aria-label="${esc(t('pause'))}">${PICTO.pause}</button>`;

  function startMatch() {
    endGame();
    save();
    const seat: Seat = setup.mode === 'robot' ? 'side' : seatOf();
    const match = newMatch(setup, Math.floor(services.random() * 0x100000000));
    const rot = seat === 'facing';
    const el = document.createElement('div'); el.className = 'ppv-match';
    el.dataset.mode = setup.mode; el.dataset.seat = seat; el.dataset.layout = layoutOf(setup.mode, seat);
    el.style.setProperty('--tg', String(setup.target));
    if (setup.mode === 'turns') {
      const bar = (side: Side) => `<div class="ppv-bar b${side}${side === 1 && rot ? ' ppv-rot' : ''}" data-bar="${side}">${who(side, setup.target)}<span class="ppv-gap"></span>`
        + `<button type="button" class="pp-btn ppv-cut" data-v="cut" data-side="${side}" aria-label="${esc(t('scissors'))}" hidden>${iconSvg('scissors')}<b>${esc(t('scissors'))}</b><em></em></button>${side === 0 ? pauseBtn() : ''}</div>`;
      el.innerHTML = `${bar(1)}<div class="ppv-shared" data-shared><div class="ppv-bhost" data-bhost="0"></div><div class="ppv-hud" data-hud="0"></div></div>${bar(0)}`;
    } else {
      const half = (side: Side) => {
        const bot = setup.mode === 'robot' && side === 1;
        return `<div class="ppv-half h${side}${bot ? ' is-bot' : ''}" data-half="${side}">`
          + (bot ? `<div class="ppv-robot" data-robot><span data-robot-face>${robotSvg(setup.robot)}</span><b>${esc(t(ROBOT_NAME[setup.robot]))}</b></div>` : '')
          + `<div class="ppv-bhost" data-bhost="${side}"></div>`
          + `<div class="ppv-hud${side === 1 && rot ? ' ppv-rot' : ''}" data-hud="${side}">${bot ? '' : `<button type="button" class="pp-btn ppv-undo" data-v="undo" data-side="${side}" aria-label="${esc(t('undo'))}" disabled>${iconSvg('undo')}<b>${esc(t('undo'))}</b></button>`}</div></div>`;
      };
      el.innerHTML = `${half(1)}<div class="ppv-strip"><div class="ppv-who w0">${who(0, setup.target)}</div>${pauseBtn()}<div class="ppv-who w1${rot ? ' ppv-rot' : ''}">${who(1, setup.target)}</div></div>${half(0)}`;
    }
    view.replaceChildren(el);
    root.dataset.view = 'match';
    game = { match, seat, el, boards: [null, null], locks: [true, true], quiet: [false, false], armed: false, over: null };
    userPaused = false;
    measure();
    track('pp_versus_start', { mode: setup.mode, target: setup.target, tier_a: match.tiers[0], tier_b: match.tiers[1], robot: setup.mode === 'robot' ? setup.robot : 'none' });
    deal();
  }

  function endGame() {
    clock.clear();
    if (!game) return;
    for (const b of game.boards) b?.destroy();
    game = null;
    audio.stop();
  }

  const paused = () => userPaused || shellPaused || hiddenPaused;
  function applyLocks() { if (!game) return; game.boards.forEach((b, i) => b?.setLocked(game!.locks[i] || paused())); }
  function applyPause() {
    if (dead) return;
    if (paused()) { clock.pause(); audio.stop(); } else clock.resume();
    applyLocks();
    root.classList.toggle('is-paused', paused());
  }

  /** A board's sounds, minus the fanfare while it is only being shown its answer. */
  function voiceOf(side: Side): PalsAudio {
    return {
      cue: (kind, n) => { if (game?.quiet[side] && (kind === 'win' || kind === 'gold')) return; audio.cue(kind, n); },
      say: (text, l) => audio.say(text, l), sayMerge: (a, b, l) => audio.sayMerge(a, b, l), sayNumber: (n, l) => audio.sayNumber(n, l),
      preload: (keys, l) => audio.preload(keys, l),
      // A monster fed is a point here, and the point has its own line; a board that is shown its answer only says the sums.
      react: (key, l, queue) => { if (key === 'yum' || game?.quiet[side]) return; audio.react(key, l, queue); },
      setVoice: on => audio.setVoice(on), stop: () => audio.stop()
    };
  }
  const dotsFor = (tier: Tier) => (tier === ctx.tier ? ctx.dots : tier !== 'tree');
  function boxOf(side: Side): Box | undefined {
    const el = game && q(`[data-bhost="${side}"]`, game.el);
    return el && el.clientWidth > 0 && el.clientHeight > 0 ? { w: el.clientWidth, h: el.clientHeight } : undefined;
  }
  function mount(side: Side, puzzle: Puzzle, o: { flipped: boolean; seeds: number[]; voice: boolean; dots: boolean }): BoardHandle {
    const g = game!, at = q(`[data-bhost="${side}"]`, g.el)!;
    // Only a board that speaks needs its sentences.
    if (o.voice) audio.preload([...keysForPuzzle(puzzle), ...reactionClipKeys(['tooMany', 'tooFew', 'tooBig', ...(puzzle.cap >= 10 ? ['madeTen'] as const : [])])], lang);
    return createBoard(at, services, voiceOf(side), {
      puzzle, lang, showDots: o.dots, voice: o.voice, flipped: o.flipped, monsterSeeds: o.seeds,
      onChange: (state, move) => { if (game === g) onChange(side, state, move); }
    });
  }

  /** Deal the next round: new boards, then the countdown (race) or the first move (turns). */
  function deal() {
    const g = game; if (!g) return;
    const before = g.match;
    g.match = reduce(g.match, { t: 'round' });
    if (g.match === before) return;
    for (const b of g.boards) b?.destroy();
    g.boards = [null, null]; g.quiet = [false, false]; g.locks = [true, true]; g.armed = false;
    g.el.querySelectorAll('[data-hud] > :not(.ppv-undo)').forEach(n => n.remove());
    const m = g.match;
    if (m.mode === 'turns') {
      const puzzle = turnsPuzzle(m, boxOf(0)), rng = roundRng({ seed: m.seed ^ 0x5bd1e995, round: m.round });
      const seeds: number[] = [];
      while (seeds.length < puzzle.monsters.length) { const s = Math.floor(rng() * 40); if (!seeds.includes(s) && s !== setup.players[0].avatar && s !== setup.players[1].avatar) seeds.push(s); }
      g.boards[0] = mount(0, puzzle, { flipped: false, seeds, voice: ctx.voice, dots: dotsFor(TIERS[Math.min(TIERS.indexOf(m.tiers[0]), TIERS.indexOf(m.tiers[1]))]) });
      g.locks = [false, false];
      applyLocks(); drawScore(); drawTurn();
      return;
    }
    const robot = m.mode === 'robot';
    const { puzzles } = racePuzzles(m, [boxOf(0), boxOf(1)]);
    g.boards[0] = mount(0, puzzles[0], { flipped: false, seeds: [setup.players[0].avatar], voice: robot && ctx.voice, dots: dotsFor(m.tiers[0]) });
    g.boards[1] = mount(1, puzzles[1], { flipped: g.seat === 'facing', seeds: [robot ? ROBOT_SEED[setup.robot] : setup.players[1].avatar], voice: false, dots: dotsFor(m.tiers[1]) });
    applyLocks(); drawScore(); drawUndo(0); drawUndo(1);
    if (robot) robotFace('idle');
    countdown();
  }

  function hud(side: Side, html: string, ms = 0): HTMLElement | null {
    const at = game && q(`[data-hud="${side}"]`, game.el); if (!at) return null;
    const holder = document.createElement('div'); holder.style.display = 'contents'; holder.innerHTML = html;
    const el = holder.firstElementChild as HTMLElement;
    at.append(el);
    if (ms) clock.after(ms, () => el.remove());
    return el;
  }
  function countdown() {
    const g = game; if (!g) return;
    const sides: Side[] = g.match.mode === 'robot' ? [0] : [0, 1];
    let shown: HTMLElement[] = [];
    const show = (html: (side: Side) => string) => { shown.forEach(el => el.remove()); shown = sides.map(s => hud(s, html(s))).filter((el): el is HTMLElement => !!el); };
    const tick = (n: number) => {
      if (game !== g) return;
      if (n > 0) {
        show(s => `<div class="ppv-count c${s}" data-count="${n}">${n}</div>`);
        audio.cue('countdown');
        if (n === 3 && g.match.round === 1) speak('ready'); // once a match; every later round only gets its "go"
        clock.after(800, () => tick(n - 1));
        return;
      }
      g.match = reduce(g.match, { t: 'go' });
      show(() => `<div class="ppv-count go" data-count="go" aria-label="${esc(t('go'))}">${iconSvg('play', 64)}</div>`);
      audio.cue('go'); speak('go');
      g.locks = [false, g.match.mode === 'robot'];
      applyLocks();
      clock.after(650, () => { shown.forEach(el => el.remove()); shown = []; });
      if (g.match.mode === 'robot') robotThink(true);
    };
    clock.after(rm ? 200 : 450, () => tick(3));
  }

  function drawScore(popped: Side | null = null) {
    const g = game; if (!g) return;
    for (const side of [0, 1] as Side[]) {
      const n = q(`[data-n="${side}"]`, g.el);
      if (n) { n.textContent = String(g.match.score[side]); if (popped === side) { n.classList.remove('pop'); void n.offsetWidth; n.classList.add('pop'); } }
      q(`[data-pips="${side}"]`, g.el)?.querySelectorAll('i').forEach((dot, i) => {
        const on = i < g.match.score[side];
        dot.classList.toggle('pop', on && popped === side && i === g.match.score[side] - 1);
        dot.classList.toggle('on', on);
      });
    }
  }
  function drawUndo(side: Side) {
    const g = game; if (!g) return;
    const b = g.boards[side], btn = q<HTMLButtonElement>(`.ppv-undo[data-side="${side}"]`, g.el);
    if (!b || !btn) return;
    const playing = g.match.phase === 'play';
    btn.disabled = !playing || !b.canUndo();
    btn.classList.toggle('pulse', playing && b.canUndo() && isStuck(b.getState()));
  }
  function robotFace(mood: RobotMood, bump = false) {
    const g = game; if (!g) return;
    const el = q('[data-robot-face]', g.el); if (!el) return;
    if (el.dataset.mood !== mood) { el.dataset.mood = mood; el.innerHTML = robotSvg(setup.robot, mood); }
    if (bump) { const box = el.parentElement!; box.classList.remove('bump'); void box.offsetWidth; box.classList.add('bump'); }
  }

  function onChange(side: Side, state: State, move: Move | null) {
    const g = game; if (!g) return;
    if (g.match.mode === 'turns') { if (move) onTurn(state, move); return; }
    drawUndo(side);
    if (g.match.phase === 'play' && isWon(state)) finish(side);
  }

  /** Race and robot: `side` fed its monster. The first one in a round takes the point; a second call changes nothing. */
  function finish(side: Side) {
    const g = game; if (!g) return;
    const before = g.match;
    g.match = reduce(g.match, { t: 'finish', side });
    if (g.match === before) return;
    const m = g.match, loser = other(side), robot = m.mode === 'robot';
    clock.clear();
    g.el.querySelectorAll('.ppv-count').forEach(n => n.remove());
    g.locks = [true, true]; applyLocks(); drawUndo(0); drawUndo(1);
    if (robot) robotFace(side === 1 ? 'cheer' : 'oh', true);
    if (!(robot && side === 1)) hud(side, `<div class="ppv-plus c${side}" data-plus="${side}"><span>${STAR}</span><b>+1</b></div>`, 1700);
    // The last point of a match is followed by "you win", so it keeps quiet. A point of the robot's is no cheer for
    // the player: they hear "so close" when they were a merge and a feed away, and nothing otherwise.
    const left = robot && side === 1 && g.boards[0] ? distance(g.boards[0].getState()) : -1;
    const line: ReactionKey | null = m.phase === 'over' ? null : !(robot && side === 1) ? 'point' : left > 0 && left <= 2 ? 'soClose' : null;
    clock.after(rm ? 150 : 600, () => { drawScore(side); audio.cue('point'); if (line) speak(line); });
    if (m.phase === 'over') { clock.after(rm ? 900 : 2100, showEnd); return; }
    let waiting = 2;
    const done = () => { waiting -= 1; if (waiting === 0) clock.after(800, deal); };
    clock.after(2300, done);
    // The answer on the player's board is read aloud; it waits for "so close" to be over.
    clock.after(line === 'soClose' && ctx.voice ? 2200 : 800, () => showAnswer(loser, done));
  }
  /** The loser's board plays out the rest of its puzzle, slowly, so losing shows how it goes. */
  function showAnswer(side: Side, done: () => void) {
    const g = game; if (!g) return;
    const board = g.boards[side];
    if (!board || isWon(board.getState())) { done(); return; }
    g.quiet[side] = true;
    if (!(g.match.mode === 'robot' && side === 1)) hud(side, `<div class="ppv-watch" data-watch>${iconSvg('hint', 26)}</div>`);
    const step = (guard: number) => {
      if (game !== g || g.boards[side] !== board) return;
      const state = board.getState();
      if (isWon(state) || guard > 30) { clock.after(900, done); return; }
      const move = demoMove(state);
      // A dead end first walks back to where the puzzle can still be won.
      if (!(move ? board.applyMove(move) : board.undo())) { done(); return; }
      clock.after(move ? 1000 : 600, () => step(guard + 1));
    };
    step(0);
  }

  /** The robot plays its own board: ask for a plan, play its steps after their delays, ask again. */
  function robotThink(first: boolean) {
    const g = game; if (!g || g.match.phase !== 'play') return;
    const board = g.boards[1]; if (!board) return;
    const plan = robotPlan(board.getState(), setup.robot, services.random, g.match.score[1] - g.match.score[0], first);
    if (!plan.length) return;
    const run = (i: number) => {
      if (game !== g || g.boards[1] !== board || g.match.phase !== 'play') return;
      if (i >= plan.length) { robotThink(false); return; }
      const s = plan[i];
      robotFace(setup.robot === 'easy' && s.delay >= 5000 ? 'sleep' : 'idle');
      clock.after(s.delay, () => {
        if (game !== g || g.boards[1] !== board || g.match.phase !== 'play') return;
        robotFace('idle', true);
        if (s.t === 'undo') board.undo(); else board.applyMove(s.move);
        run(i + 1);
      });
    };
    run(0);
  }

  /* ───────────────────────────── take turns ───────────────────────────── */
  function drawTurn() {
    const g = game; if (!g) return;
    const playing = g.match.phase === 'play', turn = g.match.turn;
    for (const side of [0, 1] as Side[]) {
      const bar = q(`[data-bar="${side}"]`, g.el); if (!bar) continue;
      const mine = playing && turn === side;
      bar.classList.toggle('is-turn', mine);
      if (mine) bar.setAttribute('aria-current', 'true'); else bar.removeAttribute('aria-current');
      const cut = q<HTMLButtonElement>('.ppv-cut', bar), left = g.boards[0]?.getState().scissors ?? 0;
      if (cut) { cut.hidden = left <= 0; cut.disabled = !mine; cut.classList.toggle('armed', mine && g.armed); cut.querySelector('em')!.textContent = String(left); }
    }
    const shared = q('[data-shared]', g.el);
    if (shared) { shared.classList.remove('c0', 'c1'); if (playing) shared.classList.add(`c${turn}`); shared.dataset.turn = playing ? String(turn) : ''; shared.setAttribute('aria-label', playing ? t('turnOf', { n: turn + 1 }) : ''); }
  }
  function onTurn(state: State, move: Move) {
    const g = game; if (!g) return;
    const before = g.match, side = before.turn;
    g.match = reduce(before, turnFacts(side, move, state));
    if (g.match === before) return;
    const m = g.match;
    if (g.armed) { g.armed = false; g.boards[0]?.armScissors(false); }
    if (move.t === 'feed') {
      hud(0, `<div class="ppv-plus c${side}${side === 1 && g.seat === 'facing' ? ' ppv-rot' : ''}" data-plus="${side}"><span>${STAR}</span><b>+1</b></div>`, 1700);
      clock.after(rm ? 150 : 500, () => { drawScore(side); audio.cue('point'); if (m.phase !== 'over') speak('point'); });
    }
    drawTurn();
    if (m.phase === 'play') return;
    g.locks = [true, true]; applyLocks();
    if (m.phase === 'over') { clock.after(rm ? 900 : 2100, showEnd); return; }
    // The board is empty, or nobody can feed anything any more: a fresh one comes.
    if (m.ended === 'stuck') hud(0, `<div class="ppv-watch spin" data-fresh>${iconSvg('restart', 26)}</div>`);
    clock.after(m.ended === 'stuck' ? 1900 : 2500, deal);
  }

  /* ───────────────────────────── cards over the match ───────────────────────────── */
  function closeOver() { const g = game; if (!g?.over) return; g.over.remove(); g.over = null; }
  function showPause() {
    const g = game; if (!g || g.over || g.match.phase === 'over') return;
    userPaused = true; applyPause();
    const over = document.createElement('div'); over.className = 'ppv-over'; over.dataset.over = 'pause';
    const seats = g.match.mode === 'robot' || !canFace() ? '' : `<div class="ppv-seg" role="group">${(['facing', 'side'] as const).map(s => `<button type="button" class="${g.seat === s ? 'on' : ''}" data-v="reseat" data-value="${s}" aria-pressed="${g.seat === s}" aria-label="${esc(t(s))}" title="${esc(t(s))}">${PICTO[s]}</button>`).join('')}</div>`;
    over.innerHTML = `<div class="ppv-card ppv-pause">${seats}<div class="ppv-row"><button type="button" class="pp-btn" data-v="setup" aria-label="${esc(t('setup'))}">${iconSvg('back')}<b>${esc(t('back'))}</b></button>`
      + `<button type="button" class="pp-big" data-v="resume" aria-label="${esc(t('resume'))}">${iconSvg('play', 40)}<b>${esc(t('resume'))}</b></button></div></div>`;
    g.over = over; g.el.append(over);
  }
  function resumeFromCard() { closeOver(); userPaused = false; applyPause(); }
  /** Sit the other way round: the match keeps its score and the round on screen is dealt again. */
  function reseat(seat: Seat) {
    const g = game; if (!g || g.match.mode === 'robot') return;
    setup = { ...setup, facing: seat }; save();
    if (seat === g.seat) { resumeFromCard(); return; }
    const m = g.match;
    closeOver(); clock.clear();
    for (const b of g.boards) b?.destroy();
    g.boards = [null, null];
    g.seat = seat; g.el.dataset.seat = seat;
    const rot = seat === 'facing';
    g.el.querySelectorAll('.w1,.b1,[data-hud="1"]').forEach(n => n.classList.toggle('ppv-rot', rot));
    g.match = m.phase === 'between' ? m : { ...m, round: m.round - 1, phase: 'between' };
    userPaused = false; applyPause(); measure();
    deal();
  }

  function showEnd() {
    const g = game; if (!g || g.match.winner === null) return;
    const m = g.match, winner = m.winner!, robot = m.mode === 'robot', layout = layoutOf(m.mode, g.seat);
    audio.cue('win');
    speak(robot && winner === 1 ? 'soClose' : 'youWin'); // what the card says: against the robot the card is the player's
    services.reportEnd?.({ result: robot ? (winner === 0 ? 'win' : 'lose') : 'win', value: m.score[winner] });
    track('pp_versus_end', { mode: m.mode, target: m.target, winner, lost: m.score[other(winner)], rounds: m.round });
    const pick = (list: readonly VKey[]) => t(list[Math.floor(services.random() * list.length)]);
    const card = (side: Side) => {
      const won = side === winner;
      const confetti = won && !rm ? `<div class="ppv-confetti" aria-hidden="true">${Array.from({ length: 14 }, (_, i) => `<i style="--x:${(i * 37) % 100}%;--d:${(i % 7) * 0.12}s;--c:${CONFETTI[i % 5]}"></i>`).join('')}</div>` : '';
      const line = robot
        ? `<span class="ppv-mini">${won ? '' : CROWN}${robotSvg(setup.robot, won ? 'oh' : 'cheer')}</span><span>${esc(t(won ? 'robotLost' : 'robotWon'))}</span>`
        : `<span>${esc(pick(won ? WIN_LINES : LOSE_LINES))}</span>`;
      return `<div class="ppv-card ppv-result r${side}${won ? ' won' : ''}${side === 1 && g.seat === 'facing' ? ' ppv-rot' : ''}" data-result="${side}" data-won="${won}">${confetti}`
        + `<div class="ppv-result-top"><div class="ppv-result-art">${won ? CROWN : ''}${monsterSvg(setup.players[side].avatar, won ? 'cheer' : 'happy')}</div>`
        + `<div class="ppv-result-text"><h2>${esc(t(won ? 'youWin' : 'soClose'))}</h2><p class="ppv-final"><b>${m.score[side]}</b><i>:</i><b class="c${other(side)}">${m.score[other(side)]}</b></p></div></div>`
        + `<p class="ppv-bubble">${line}</p>`
        + `<div class="ppv-row"><button type="button" class="pp-btn" data-v="exit" aria-label="${esc(t('home'))}">${iconSvg('home')}<b>${esc(t('home'))}</b></button>`
        + `<button type="button" class="pp-btn" data-v="setup" aria-label="${esc(t('setup'))}">${iconSvg('versus')}<b>${esc(t('setup'))}</b></button>`
        + `<button type="button" class="pp-big" data-v="rematch" aria-label="${esc(t('rematch'))}">${iconSvg('restart', 34)}<b>${esc(t('rematch'))}</b></button></div></div>`;
    };
    const over = document.createElement('div'); over.className = 'ppv-over ppv-end'; over.dataset.over = 'end'; over.dataset.layout = layout;
    over.style.setProperty('--cards', robot ? '1' : '2');
    // In a column the far player's card is on top, like their half of the screen.
    over.innerHTML = robot ? card(0) : layout === 'col' ? card(1) + card(0) : card(0) + card(1);
    g.over = over; g.el.append(over);
  }
  function rematch() {
    const g = game; if (!g) return;
    const before = g.match;
    g.match = reduce(before, { t: 'rematch', seed: Math.floor(services.random() * 0x100000000) });
    if (g.match === before) return;
    closeOver(); clock.clear();
    drawScore();
    deal();
  }

  /* ───────────────────────────── input ───────────────────────────── */
  function onClick(e: MouseEvent) {
    if (dead || shellPaused) return;
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-v]') : null;
    if (!el || !root.contains(el) || (el as HTMLButtonElement).disabled) return;
    const side = (el.dataset.side === '1' ? 1 : 0) as Side, g = game;
    switch (el.dataset.v) {
      case 'exit': audio.cue('tap'); ctx.exit(); return;
      case 'start': audio.cue('tap'); startMatch(); return;
      case 'setup': audio.cue('tap'); userPaused = false; showSetup(); applyPause(); return;
      case 'pause': audio.cue('tap'); showPause(); return;
      case 'resume': audio.cue('tap'); resumeFromCard(); return;
      case 'reseat': audio.cue('tap'); if (el.dataset.value === 'facing' || el.dataset.value === 'side') reseat(el.dataset.value); return;
      case 'rematch': audio.cue('tap'); rematch(); return;
      case 'undo': if (g && !paused() && g.match.phase === 'play' && g.match.mode !== 'turns') { g.boards[side]?.undo(); drawUndo(side); } return;
      case 'cut': if (g && !paused() && g.match.phase === 'play' && g.match.turn === side) { g.armed = !g.armed; g.boards[0]?.armScissors(g.armed); audio.cue('tap'); drawTurn(); } return;
      default: if (root.dataset.view === 'setup') changeSetup(el);
    }
  }
  const onVisible = () => { hiddenPaused = typeof document !== 'undefined' && document.hidden; applyPause(); };
  root.addEventListener('click', onClick);
  document.addEventListener('visibilitychange', onVisible);

  const debug: VersusDebug = {
    get view() { return game ? 'match' as const : 'setup' as const; },
    get setup() { return setup; },
    get match() { return game?.match ?? null; },
    get boards() { return game?.boards ?? []; },
    get layout() { return game?.el.dataset.layout ?? null; },
    get paused() { return paused(); },
    get timers() { return clock.size; },
    step(side = 0) { const b = game?.boards[side]; if (!b) return false; const m = demoMove(b.getState()); return m ? b.applyMove(m) : false; }
  };
  (root as unknown as { __ppv: VersusDebug }).__ppv = debug;

  showSetup();

  const teardown = () => {
    if (dead) return;
    endGame();
    dead = true;
    observer?.disconnect();
    root.removeEventListener('click', onClick);
    document.removeEventListener('visibilitychange', onVisible);
    root.remove();
  };
  return Object.assign(teardown, {
    pause() { shellPaused = true; applyPause(); },
    resume() { shellPaused = false; applyPause(); }
  });
}
