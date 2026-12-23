import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { siteLang } from '../src/core/site-lang';
import type { GameServices, GameStorage } from '../src/core/game-types';
import { readDaily } from '../src/games/_shared/daily';
import { resultLine } from '../src/games/_shared/resultLine';
import plusPals, { HOLD_MS } from '../src/games/plus-pals';
import { STUCK_GAP_MS, type VoiceLog } from '../src/games/plus-pals/audio';
import { MAX_STEP, TIER_CAP, TIER_LIMITS } from '../src/games/plus-pals/generate';
import { LEVELS } from '../src/games/plus-pals/levels';
import { levelAfter, nextUnplayed, ordered, parseSave, settingsOf, starsFor, topMissed, unlockedIds, worldComplete, worldOpen, type Save } from '../src/games/plus-pals/progress';
import { applyMove, initialState } from '../src/games/plus-pals/rules';
import { hintFrom, isStuck, par } from '../src/games/plus-pals/solver';
import type { BoardHandle, LevelDef, Move, Puzzle } from '../src/games/plus-pals/types';

function storage(): GameStorage & { values: Map<string, unknown> } {
  const values = new Map<string, unknown>();
  return { values, get: <T>(k: string, f: T) => (values.has(k) ? (values.get(k) as T) : f), set: (k, v) => void values.set(k, structuredClone(v)), remove: (k) => void values.delete(k) };
}
type Spy = ReturnType<typeof vi.fn>;
function services(store = storage(), muted = true): GameServices & { reportScore: Spy; reportComplete: Spy; reportEnd: Spy; track: Spy } {
  let seed = 12345;
  return {
    storage: store, sound: { muted, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() },
    random: () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 2 ** 32; },
    reportScore: vi.fn(), reportComplete: vi.fn(), reportEnd: vi.fn(), track: vi.fn(), isReducedMotion: true
  };
}
type Handle = {
  screen: string; board: BoardHandle | null; mode: string | null; level: string | null; puzzle: Puzzle | null; par: number | null; won: boolean;
  lastWin: { stars: number; newSticker: boolean; worldDone: boolean; allDone: boolean; streak: number } | null;
  save: Save; lang: string; run: { step: number; streak: number; quick: number }; holding: boolean; hintMove: Move | null;
  start(id: string): void; step(): boolean; solve(): number; home(): void; map(): void; stickers(): void; parent(): void; daily(): void; endless(): void;
};
// The real board finishes a move's animation (and tells the shell about a win) on timers, so every test runs on fake ones.
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { document.body.replaceChildren(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
/** Long enough for the last monster to finish eating and the win card to come up; far too short for the idle timers. */
const settle = () => vi.advanceTimersByTime(1500);

/** Most tests start from the home screen. An empty save opens straight on 1-1 (tested on its own), so step back from it first. */
function mount(store = storage(), muted = true) {
  const m = mountRaw(store, muted);
  if (m.pp.screen === 'play') {
    m.pp.home();
    const log = (globalThis as { __ppVoice?: VoiceLog }).__ppVoice;
    if (log) { log.said.length = 0; log.preloaded.length = 0; m.pp.home(); }
  }
  return m;
}
function mountRaw(store = storage(), muted = true) {
  const host = document.createElement('div'); document.body.append(host);
  const svc = services(store, muted);
  const ctl = plusPals.mount(host, svc);
  const root = host.querySelector<HTMLElement>('[data-plus-pals]')!;
  const pp = (root as unknown as { __pp: Handle }).__pp;
  const click = (selector: string) => { const el = root.querySelector<HTMLElement>(selector); if (!el) throw new Error(`no ${selector}`); el.click(); };
  /** Play the solver's line to the end through the board and wait for the win to land. */
  const finish = () => { const n = pp.solve(); settle(); return n; };
  const press = (selector: string, type: string) => { const el = root.querySelector<HTMLElement>(selector); if (!el) throw new Error(`no ${selector}`); el.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 })); };
  return { host, root, pp, click, press, finish, ctl, svc, store };
}
const first = () => ordered()[0];
/**
 * What the recorded voice is asked to say and to fetch (the game's test seam), with a speechSynthesis that fails the
 * test if anything touches it: the robot voice is gone for good.
 */
function voice() {
  const log: VoiceLog = { said: [], preloaded: [] };
  vi.stubGlobal('__ppVoice', log);
  const synth = { speak: vi.fn(), cancel: vi.fn(), getVoices: vi.fn(() => []) };
  vi.stubGlobal('speechSynthesis', synth);
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(public text: string) {} });
  return {
    log, synth,
    /** 'en/sum.2.1', and a reaction without the number of its recording: 'en/yum'. */
    said: () => log.said.map(l => `${l.lang}/${l.key.replace(/^(?!n\.)([a-zA-Z]+)\.\d$/, '$1')}`),
    robotSilent: () => { for (const fn of [synth.speak, synth.cancel, synth.getVoices]) expect(fn).not.toHaveBeenCalled(); }
  };
}
const savedStars = (store: ReturnType<typeof storage>) => (store.values.get('save') as Save | undefined)?.stars ?? {};
const pieceState = (l: LevelDef) => initialState(l);

describe('plus pals shell: the way in', () => {
  it('opens on a home screen whose big button goes straight into the first unplayed level', () => {
    const { root, pp, click } = mount();
    expect(pp.screen).toBe('home');
    for (const act of ['play', 'map', 'stickers', 'daily', 'endless', 'versus', 'parent']) expect(root.querySelector(`[data-act=${act}]`), act).not.toBeNull();
    click('[data-act=play]');
    expect(pp.screen).toBe('play');
    expect(pp.level).toBe(first().id);
    expect(pp.board).not.toBeNull();
    expect(root.querySelector('[data-act=undo]')).not.toBeNull();
    expect(root.querySelector<HTMLButtonElement>('[data-act=undo]')!.disabled).toBe(true);
    expect(root.querySelector('[data-act=scissors]')).toBeNull(); // no scissors in this puzzle, no button
  });

  it('shows the level teaching line and speaks it', () => {
    const lv = LEVELS.find(l => l.teach);
    if (!lv) return;
    const { root, pp } = mount();
    pp.start(lv.id);
    expect(root.querySelector('.pp-teach')!.textContent).toBe(lv.teach![pp.lang as 'en' | 'zh']);
  });

  it('plays 1-1 on the real board: tap a pal, tap the other, tap the sum, tap the monster', () => {
    const { root, pp, click, store, svc } = mount();
    click('[data-act=play]');
    expect(root.querySelector('[data-pp-board]')).not.toBeNull();
    const pals = () => [...root.querySelectorAll<HTMLElement>('[data-pp-pal]')];
    expect(pals().map(p => p.dataset.value).sort()).toEqual(first().pieces.map(p => String(p.value)).sort());
    pals()[0].click(); pals()[1].click();
    expect(pals().map(p => p.dataset.value)).toEqual([String(first().monsters[0])]);
    expect(root.querySelector<HTMLButtonElement>('[data-act=undo]')!.disabled).toBe(false);
    pals()[0].click(); root.querySelector<HTMLElement>('[data-pp-monster]')!.click();
    expect(pp.screen).toBe('play'); // the monster is still chewing
    settle();
    expect(pp.won).toBe(true);
    expect(pp.screen).toBe('win');
    expect(pp.lastWin).toMatchObject({ stars: 3, newSticker: true });
    expect(root.querySelector('.pp-win')!.getAttribute('data-stars')).toBe('3');
    expect(root.querySelectorAll('.pp-stars i.on')).toHaveLength(3);
    expect(root.querySelector('.pp-newsticker')).not.toBeNull();
    expect(savedStars(store)[first().id]).toBe(3);
    expect(svc.reportScore).toHaveBeenCalledWith(3);
    expect(svc.reportComplete).toHaveBeenCalledWith(1 / LEVELS.length);
    expect(svc.reportEnd).toHaveBeenCalledWith({ result: 'win', value: 3 });
    const [name, params] = svc.track.mock.calls.find(c => c[0] === 'pp_level_clear')!;
    expect(name).toBe('pp_level_clear');
    for (const v of Object.values(params as Record<string, unknown>)) expect(typeof v === 'number' || /^[a-z0-9_-]+$/.test(String(v))).toBe(true);
  });

  it('goes from the win card to the next level, and the home button follows', () => {
    const { pp, click, root, finish } = mount();
    click('[data-act=play]'); finish();
    const after = levelAfter(first().id);
    if (after) { click('.pp-over [data-act=next]'); expect(pp.level).toBe(after.id); expect(pp.screen).toBe('play'); }
    pp.home();
    expect(pp.board).toBeNull();
    if (after) expect(root.querySelector('[data-act=play] b')!.textContent).toContain(after.id);
  });
});

describe('plus pals shell: the first minute', () => {
  const hand = (root: HTMLElement) => root.querySelector('.ppb-hand');
  it('shows the drag by itself on the first level, then the feed, and takes no star for it', () => {
    const { root, pp, click } = mount();
    click('[data-act=play]');
    expect(hand(root)).toBeNull();
    vi.advanceTimersByTime(1000);
    expect(hand(root)).not.toBeNull(); // the hand is showing the merge
    expect(root.querySelectorAll('[data-pp-pal].is-hint')).toHaveLength(2);
    pp.step();
    expect(hand(root)).toBeNull(); // a move puts it away
    vi.advanceTimersByTime(1600);
    expect(hand(root)).not.toBeNull(); // now it shows the way to the monster
    expect(root.querySelector('[data-pp-monster].is-hint')).not.toBeNull();
    pp.step(); settle();
    expect(pp.lastWin).toMatchObject({ stars: 3 });
  });

  it('shows it again after a quiet while, and not at all once the level has been cleared or on later levels', () => {
    const { root, pp, click, finish } = mount();
    click('[data-act=play]');
    vi.advanceTimersByTime(1000);
    root.querySelector<HTMLElement>('[data-pp-board]')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(hand(root)).toBeNull(); // a touch puts the hand away
    vi.advanceTimersByTime(3900); expect(hand(root)).toBeNull();
    vi.advanceTimersByTime(200); expect(hand(root)).not.toBeNull();
    vi.advanceTimersByTime(5200); expect(hand(root)).toBeNull(); // three passes, then a rest
    vi.advanceTimersByTime(4000); expect(hand(root)).not.toBeNull();
    finish();
    click('.pp-over [data-act=next]');
    vi.advanceTimersByTime(12_000);
    expect(hand(root)).toBeNull();
    pp.start(first().id);
    vi.advanceTimersByTime(12_000);
    expect(hand(root)).toBeNull();
  });

  it('says the recorded teaching line, then the sum, then "well done"; fetches the level\'s clips first; and is silent when muted or switched off', () => {
    const v = voice();
    const loud = mount(storage(), false);
    const lang = loud.pp.lang;
    // The home screen fetches one clip: the line the level behind the play button opens with.
    expect(v.log.preloaded).toEqual([`${lang}/teach.1-1`]);
    v.log.preloaded.length = 0;
    loud.click('[data-act=play]');
    expect(v.said()).toEqual([`${lang}/teach.1-1`]);
    // The teach line is first in line, then the monster's number and both orders of the one sum, then the reactions.
    expect(v.log.preloaded.slice(0, 4)).toEqual([`${lang}/teach.1-1`, `${lang}/n.3`, `${lang}/sum.2.1`, `${lang}/sum.1.2`]);
    expect(v.log.preloaded).toContain(`${lang}/wellDone.1`);
    expect(v.log.preloaded.filter(k => /yum|notNext|noSnips|madeTen|ready|point/.test(k))).toEqual([]); // nothing this level cannot say
    expect(v.log.preloaded.every(k => k.startsWith(`${lang}/`))).toBe(true);
    loud.finish();
    // One monster: no "yum" before the win.
    expect(v.said()).toHaveLength(3);
    expect(v.said()[1]).toMatch(new RegExp(`^${lang}/sum\\.(1\\.2|2\\.1)$`));
    expect(v.said()[2]).toBe(`${lang}/wellDone`);
    loud.ctl.destroy();
    v.log.said.length = 0; v.log.preloaded.length = 0;
    const muted = mount(storage(), true);
    muted.click('[data-act=play]'); muted.finish();
    expect(v.log).toEqual({ said: [], preloaded: [] });
    muted.ctl.destroy();
    const store = storage(); store.set('save', { v: 1, stars: {}, tier: 'sprout', voice: false });
    const off = mount(store, false);
    off.click('[data-act=play]'); off.finish();
    expect(v.log).toEqual({ said: [], preloaded: [] });
    v.robotSilent();
  });

  it('two monsters: the first one fed says yum, the last one leaves the word to "well done"; the next clips are fetched after every move', () => {
    const lv = LEVELS.find(l => l.monsters.length === 2 && !l.teach && !l.rain && l.cap >= 10 && l.scissors === 0)!;
    const v = voice();
    const { pp, finish } = mount(storage(), false);
    pp.start(lv.id);
    expect(v.said()).toEqual([]); // no teaching line, nothing to say yet
    expect(v.log.preloaded).toContain('en/yum.1');
    const fetched = v.log.preloaded.length;
    expect(pp.step()).toBe(true);
    expect(v.log.preloaded.length).toBeGreaterThan(fetched);
    finish();
    const said = v.said();
    expect(said.filter(k => k === 'en/yum')).toHaveLength(1);
    expect(said.at(-1)).toBe('en/wellDone');
    expect(said.filter(k => k === 'en/wellDone')).toHaveLength(1);
    expect(said.indexOf('en/yum')).toBeLessThan(said.length - 1);
    for (const line of said.slice(0, -1)) expect(line).toMatch(/^en\/(sum\.\d+\.\d+|yum|madeTen)$/);
    v.robotSilent();
  });

  it('Daily and Endless fetch their puzzle\'s clips too, and the voice follows the language', () => {
    const v = voice();
    const { pp, click, finish } = mount(storage(), false);
    pp.daily();
    expect(v.log.preloaded.some(k => /^en\/sum\./.test(k))).toBe(true);
    pp.endless();
    const before = v.log.preloaded.length;
    finish(); click('.pp-over [data-act=next]');
    expect(v.log.preloaded.length).toBeGreaterThan(before);
    expect(v.log.preloaded.every(k => k.startsWith('en/'))).toBe(true);
    pp.parent(); click('[data-act=lang][data-value=zh]');
    v.log.said.length = 0; v.log.preloaded.length = 0;
    pp.start(first().id);
    expect(v.said()).toEqual(['zh/teach.1-1']);
    expect(v.log.preloaded.every(k => k.startsWith('zh/'))).toBe(true);
    pp.step();
    expect(v.said()[1]).toMatch(/^zh\/sum\./);
    v.robotSilent();
  });

  it('leaves the win sound to the board: one fanfare per win', () => {
    const { click, finish, svc } = mount(storage(), false); // jsdom has no WebAudio, so cues fall back to the arcade's
    click('[data-act=play]'); finish();
    const play = svc.sound.play as Spy;
    expect(play.mock.calls.filter(c => c[0] === 'success')).toHaveLength(1);
  });
});

describe('plus pals shell: stars, hints and being stuck', () => {
  it('gives 1 star with a hint, 2 over par, 3 at par', () => {
    expect(starsFor({ hinted: true, moves: 2, par: 2 })).toBe(1);
    expect(starsFor({ hinted: false, moves: 5, par: 2 })).toBe(2);
    expect(starsFor({ hinted: false, moves: 2, par: 2 })).toBe(3);
  });

  it('a hint costs the stars above one, and a later clean replay keeps the better result', () => {
    const { pp, click, store, finish } = mount();
    click('[data-act=play]');
    click('[data-act=hint]');
    finish();
    expect(pp.lastWin!.stars).toBe(1);
    click('.pp-over [data-act=replay]');
    expect(pp.screen).toBe('play'); expect(pp.won).toBe(false);
    finish();
    expect(pp.lastWin).toMatchObject({ stars: 3, newSticker: false });
    expect(savedStars(store)[first().id]).toBe(3);
    // and a worse replay never lowers it
    click('.pp-over [data-act=replay]'); click('[data-act=hint]'); finish();
    expect(savedStars(store)[first().id]).toBe(3);
  });

  it('counts only the moves left after undo, so an undone detour still earns three stars', () => {
    const lv = LEVELS.find(l => l.pieces.length >= 3 && l.monsters.length === 1);
    if (!lv) return;
    const { pp, click, store, finish } = mount();
    store.set('save', { v: 1, stars: Object.fromEntries(LEVELS.map(l => [l.id, 1])) });
    pp.start(lv.id);
    const before = pp.board!.getState();
    const hint = hintFrom(before)!;
    expect(pp.hintMove).toEqual(hint);
    const detour = before.pieces.flatMap(a => before.pieces.map(b => ({ t: 'merge' as const, a: a.id, b: b.id }))).find(m => m.a !== m.b && JSON.stringify(m) !== JSON.stringify(hint) && applyMove(before, m).ok);
    if (!detour) throw new Error('no detour');
    expect(pp.board!.applyMove(detour)).toBe(true);
    click('[data-act=undo]');
    expect(pp.board!.getState().moves).toBe(0);
    finish();
    expect(pp.lastWin!.stars).toBe(3);
  });

  it('pulses undo and worries the monsters when no line can win any more, and never shows a losing screen', () => {
    const lv = LEVELS.find(l => l.monsters.length >= 2 && !l.adjacency && !l.scissors && !l.rain) ?? LEVELS.find(l => l.pieces.length > 2);
    if (!lv) throw new Error('no such level');
    const v = voice();
    const { root, pp, click, finish } = mount(storage(), false);
    pp.start(lv.id);
    const moods = () => [...root.querySelectorAll<HTMLElement>('[data-pp-monster]')].map(m => m.dataset.mood);
    expect(new Set(moods())).toEqual(new Set(['hungry']));
    let dead: Move | null = null;
    // Squash everything into one pal: with two monsters (or a spare pal) nobody can be fed any more.
    for (let i = 0; i < 12 && !isStuck(pp.board!.getState()); i += 1) {
      const s = pp.board!.getState();
      const m = s.pieces.flatMap(a => s.pieces.map(b => ({ t: 'merge' as const, a: a.id, b: b.id }))).find(mv => mv.a !== mv.b && applyMove(s, mv).ok && isStuck((applyMove(s, mv) as { state: typeof s }).state))
        ?? s.pieces.flatMap(a => s.pieces.map(b => ({ t: 'merge' as const, a: a.id, b: b.id }))).find(mv => mv.a !== mv.b && applyMove(s, mv).ok);
      if (!m || !pp.board!.applyMove(m)) break;
      dead = m;
    }
    expect(isStuck(pp.board!.getState())).toBe(true);
    const undo = root.querySelector<HTMLButtonElement>('[data-act=undo]')!;
    expect(undo.classList.contains('pulse')).toBe(true);
    expect(new Set(moods())).toEqual(new Set(['worried']));
    expect(root.querySelector('[data-pp-board]')!.classList.contains('is-stuck')).toBe(true);
    expect(root.querySelector('[data-pp-monster] .pp-glance')).not.toBeNull(); // the eyes go sideways
    expect(root.querySelector('[data-pp-monster] .pp-sign text')).not.toBeNull(); // and the sign still says what it wants
    vi.advanceTimersByTime(5000);
    expect(pp.screen).toBe('play');
    click('[data-act=hint]'); // nothing to hint: it points at undo instead of marking the level as hinted
    // The voice offered the way back once, when the position turned stuck: not again for the looks since.
    const stuckLines = () => v.said().filter(k => k === 'en/stuck').length;
    expect(stuckLines()).toBe(1);
    click('[data-act=undo]');
    expect(pp.board!.applyMove(dead!)).toBe(true); // straight back into the dead end
    expect(isStuck(pp.board!.getState())).toBe(true);
    expect(stuckLines()).toBe(1); // too soon to say it again
    click('[data-act=undo]');
    vi.advanceTimersByTime(STUCK_GAP_MS);
    expect(pp.board!.applyMove(dead!)).toBe(true);
    expect(stuckLines()).toBe(2);
    while (pp.board!.canUndo()) click('[data-act=undo]');
    expect(undo.classList.contains('pulse')).toBe(false);
    expect(new Set(moods())).toEqual(new Set(['hungry']));
    expect(root.querySelector('[data-pp-board]')!.classList.contains('is-stuck')).toBe(false);
    finish();
    expect(pp.lastWin!.stars).toBe(3);
  });

  it('restart puts the board back and forgets the hint', () => {
    const { pp, click, finish } = mount();
    click('[data-act=play]');
    click('[data-act=hint]'); pp.step();
    expect(pp.board!.getState().moves).toBe(1);
    click('[data-act=restart]');
    expect(pp.board!.getState().moves).toBe(0);
    finish();
    expect(pp.lastWin!.stars).toBe(3);
  });

  it('shows the scissors button with its count only on a puzzle that has scissors', () => {
    const lv = LEVELS.find(l => l.scissors > 0);
    if (!lv) throw new Error('no scissors level');
    const { root, pp } = mount();
    pp.start(lv.id);
    expect(root.querySelector('[data-act=scissors] em')!.textContent).toBe(String(lv.scissors));
  });

  it('puts the scissors down after one cut made through the chooser, and the button shows it', () => {
    const lv = LEVELS.find(l => l.scissors === 1)!;
    const { root, pp, click, finish } = mount();
    pp.start(lv.id);
    const cut = root.querySelector<HTMLButtonElement>('[data-act=scissors]')!;
    expect(cut.getAttribute('aria-pressed')).toBe('false');
    click('[data-act=scissors]');
    expect(cut.getAttribute('aria-pressed')).toBe('true'); expect(cut.classList.contains('armed')).toBe(true);
    expect(root.querySelector('[data-pp-board]')!.classList.contains('is-cut')).toBe(true);
    const big = [...root.querySelectorAll<HTMLElement>('[data-pp-pal]')].find(p => Number(p.dataset.value) > 1)!;
    big.click();
    expect(root.querySelector('[data-pp-cut]')).not.toBeNull();
    click('[data-pp-cut-ok]');
    expect(pp.board!.getState().scissors).toBe(0);
    expect(root.querySelectorAll('[data-pp-pal]')).toHaveLength(lv.pieces.length + 1);
    expect(cut.getAttribute('aria-pressed')).toBe('false'); expect(cut.classList.contains('armed')).toBe(false);
    expect(root.querySelector('[data-pp-board]')!.classList.contains('is-cut')).toBe(false);
    expect(cut.disabled).toBe(true); expect(cut.querySelector('em')!.textContent).toBe('0');
    big.click(); // an ordinary tap again: it picks the pal up
    expect(root.querySelector('[data-pp-cut]')).toBeNull();
    click('[data-act=undo]');
    expect(cut.disabled).toBe(false); expect(cut.querySelector('em')!.textContent).toBe('1');
    expect(finish()).toBe(lv.par);
  });

  it('a hint for a cut waves the scissors button, and the chooser opens on the hinted cut', () => {
    const lv = LEVELS.find(l => l.scissors > 0 && hintFrom({ ...pieceState(l) })?.t === 'split')!;
    const { root, pp, click } = mount();
    pp.start(lv.id);
    const move = pp.hintMove as Extract<Move, { t: 'split' }>;
    click('[data-act=hint]');
    const cut = root.querySelector<HTMLButtonElement>('[data-act=scissors]')!;
    expect(cut.classList.contains('nudge')).toBe(true);
    click('[data-act=scissors]');
    expect(cut.classList.contains('nudge')).toBe(false);
    root.querySelector<HTMLElement>(`[data-pp-pal="${move.piece}"]`)!.click();
    expect(root.querySelector<HTMLElement>('[data-pp-cut]')!.dataset.left).toBe(String(move.left));
  });

  it('holds the Tree hint back until the child has tried, and waves the Sprout hint after a quiet while', () => {
    const store = storage();
    store.set('save', { v: 1, stars: {}, tier: 'tree' });
    const tree = mount(store);
    tree.click('[data-act=play]');
    const hint = tree.root.querySelector<HTMLElement>('[data-act=hint]')!;
    expect(hint.classList.contains('wait')).toBe(true);
    hint.click(); tree.finish();
    expect(tree.pp.lastWin!.stars).toBe(3); // the early tap gave nothing away
    tree.click('.pp-over [data-act=replay]');
    vi.advanceTimersByTime(21_000);
    expect(tree.root.querySelector<HTMLElement>('[data-act=hint]')!.classList.contains('wait')).toBe(false);
    tree.ctl.destroy();

    const sprout = mount();
    sprout.click('[data-act=play]');
    expect(sprout.root.querySelector<HTMLElement>('[data-act=hint]')!.classList.contains('nudge')).toBe(false);
    vi.advanceTimersByTime(16_000);
    expect(sprout.root.querySelector<HTMLElement>('[data-act=hint]')!.classList.contains('nudge')).toBe(true);
  });
});

describe('plus pals shell: map, unlocks and stickers', () => {
  const lv = (id: string, world: number): LevelDef => ({ id, world, cols: 3, rows: 2, pieces: [{ value: 1, cell: 0 }, { value: 2, cell: 1 }], monsters: [3], cap: 5, adjacency: false, scissors: 0, par: 2 });
  const sample = [lv('1-1', 1), lv('1-2', 1), lv('2-1', 2), lv('2-2', 2)];

  it('unlocks levels in order and a world when the world before is cleared', () => {
    expect([...unlockedIds({}, sample)]).toEqual(['1-1']);
    expect([...unlockedIds({ '1-1': 2 }, sample)]).toEqual(['1-1', '1-2']);
    expect(worldOpen(2, { '1-1': 2 }, sample)).toBe(false);
    expect(worldComplete(1, { '1-1': 2, '1-2': 1 }, sample)).toBe(true);
    expect(worldOpen(2, { '1-1': 2, '1-2': 1 }, sample)).toBe(true);
    expect(unlockedIds({ '1-1': 2, '1-2': 1 }, sample).has('2-2')).toBe(false);
    expect(worldOpen(3, { '1-1': 2, '1-2': 1 }, sample)).toBe(false); // a world with no levels yet stays shut
    expect(nextUnplayed({ ...parseSave(null), stars: { '1-1': 3 } }, sample)!.id).toBe('1-2');
    expect(levelAfter('1-2', sample)!.id).toBe('2-1');
    expect(levelAfter('2-2', sample)).toBeUndefined();
  });

  it('draws one button per level whatever the count, with only the open ones enabled', () => {
    const { root, pp, click, finish } = mount();
    click('[data-act=map]');
    expect(pp.screen).toBe('map');
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('.pp-level')];
    expect(buttons).toHaveLength(LEVELS.length);
    expect(root.querySelectorAll('.pp-world')).toHaveLength(5);
    expect(buttons.filter(b => !b.disabled).map(b => b.dataset.id)).toEqual([first().id]);
    const second = ordered()[1];
    if (second) { root.querySelector<HTMLElement>(`.pp-level[data-id="${second.id}"]`)!.click(); expect(pp.screen).toBe('map'); }
    click(`.pp-level[data-id="${first().id}"]`);
    expect(pp.level).toBe(first().id);
    finish(); pp.map();
    const open = [...root.querySelectorAll<HTMLButtonElement>('.pp-level')].filter(b => !b.disabled).map(b => b.dataset.id);
    expect(open).toEqual(ordered().slice(0, 2).map(l => l.id));
    expect(root.querySelector(`.pp-level[data-id="${first().id}"] .pp-mini-stars`)!.getAttribute('data-stars')).toBe('3');
  });

  it('celebrates a finished world once', () => {
    const world = first().world, own = LEVELS.filter(l => l.world === world);
    const store = storage();
    store.set('save', { v: 1, stars: Object.fromEntries(own.slice(0, -1).map(l => [l.id, 2])) });
    const { pp, click, root, finish } = mount(store);
    pp.start(own[own.length - 1].id); finish();
    expect(pp.lastWin!.worldDone).toBe(true);
    expect(root.querySelector('.pp-win.big')).not.toBeNull();
    expect(root.querySelectorAll('.pp-friends span')).toHaveLength(own.length);
    click('.pp-over [data-act=replay]'); finish();
    expect(pp.lastWin!.worldDone).toBe(false);
  });

  it('keeps stickers as silhouettes until earned, then shows one big and says its number', () => {
    const v = voice();
    const { root, pp, click, finish } = mount(storage(), false);
    click('[data-act=stickers]');
    expect(root.querySelectorAll('.pp-sticker')).toHaveLength(LEVELS.length);
    expect(root.querySelectorAll('.pp-sticker.ghost')).toHaveLength(LEVELS.length);
    click('.pp-sticker'); expect(pp.screen).toBe('stickers'); // a silhouette only wobbles
    pp.start(first().id); finish(); pp.stickers();
    expect(root.querySelectorAll('.pp-sticker:not(.ghost)')).toHaveLength(1);
    v.log.said.length = 0;
    click('.pp-sticker:not(.ghost)');
    expect(pp.screen).toBe('sticker');
    expect(v.said()).toEqual([`${pp.lang}/n.${first().monsters[0]}`]);
    expect(v.log.preloaded).toContain(`${pp.lang}/n.${first().monsters[0]}`);
    v.robotSilent();
    expect(root.querySelector('.pp-zoom-n')!.textContent).toBe(String(first().monsters[0]));
    click('.pp-over [data-act=close]');
    expect(pp.screen).toBe('stickers');
  });
});

describe('plus pals shell: the save', () => {
  it('round-trips progress and settings through storage', () => {
    const store = storage();
    const a = mount(store);
    a.click('[data-act=play]'); a.finish();
    a.pp.parent(); a.click('[data-act=tier][data-value=tree]'); a.click('[data-act=lang][data-value=zh]');
    a.ctl.destroy();
    const b = mount(store);
    expect(b.pp.save.stars[first().id]).toBe(3);
    expect(b.pp.save.tier).toBe('tree');
    expect(b.pp.lang).toBe('zh');
    expect(b.root.querySelector('.pp-logo h1')!.textContent).toBe('加加团');
    const after = levelAfter(first().id);
    b.click('[data-act=play]');
    expect(b.pp.level).toBe((after ?? first()).id);
  });

  it('reads garbage as an empty save and drops what it does not know', () => {
    for (const junk of [null, 42, 'x', [], { stars: 'no' }, { v: 9, stars: { 'zz-9': 3, [first().id]: 'three' }, tier: 'giant', lang: 'fr', voice: 'yes', missed: { apple: 2, 7: -1 }, endlessBest: 'lots' }]) {
      const save = parseSave(junk);
      expect(save).toMatchObject({ v: 1, stars: {}, tier: 'sprout', missed: {}, endlessBest: 0 });
      expect(save.lang).toBeUndefined();
    }
    const kept = parseSave({ stars: { [first().id]: 7.9, nope: 2 }, tier: 'sapling', lang: 'zh', dots: false, missed: { 6: 4 }, endlessBest: 5, last: first().id });
    expect(kept).toMatchObject({ stars: { [first().id]: 3 }, tier: 'sapling', lang: 'zh', dots: false, missed: { 6: 4 }, endlessBest: 5, last: first().id });
    const store = storage();
    store.set('save', 'not a save at all');
    const { pp } = mount(store);
    expect(pp.screen).toBe('home');
    expect(pp.save.stars).toEqual({});
  });

  it('plays on when storage throws', () => {
    const store = storage();
    store.set = () => { throw new Error('quota'); };
    const { pp, click, finish } = mount(store);
    click('[data-act=play]');
    expect(() => finish()).not.toThrow();
    expect(pp.screen).toBe('win');
  });
});

describe('plus pals shell: parent corner', () => {
  it('stays shut for a tap and for a short press, and opens when the gear is held for three seconds', () => {
    const { root, pp, click, press } = mount();
    const gear = root.querySelector<HTMLElement>('[data-act=parent]')!, tip = root.querySelector<HTMLElement>('.pp-hold-tip')!;
    expect(HOLD_MS).toBe(3000);
    expect(root.querySelector('.pp-gate')).toBeNull(); // nothing to read, nothing to type
    expect(tip.hidden).toBe(true);
    click('[data-act=parent]'); // a tap
    expect(pp.screen).toBe('home'); expect(pp.holding).toBe(false);
    expect(tip.hidden).toBe(false); // the grown-up is told what to do
    vi.advanceTimersByTime(3000);
    expect(tip.hidden).toBe(true); expect(pp.screen).toBe('home');
    press('[data-act=parent]', 'pointerdown');
    expect(pp.holding).toBe(true); expect(gear.classList.contains('holding')).toBe(true);
    const fill = gear.querySelector<SVGElement>('.pp-hold-ring .fill')!;
    const offset = () => Number(fill.style.strokeDashoffset);
    expect(offset()).toBe(100);
    vi.advanceTimersByTime(1500);
    expect(offset()).toBeGreaterThan(40); expect(offset()).toBeLessThan(60); // the ring is half full
    vi.advanceTimersByTime(1400);
    expect(pp.screen).toBe('home'); // 2.9 s: not yet
    press('[data-act=parent]', 'pointerup'); // a child lets go
    expect(pp.holding).toBe(false); expect(gear.classList.contains('holding')).toBe(false);
    expect(fill.style.strokeDashoffset).toBe('');
    vi.advanceTimersByTime(5000);
    expect(pp.screen).toBe('home');
    press('[data-act=parent]', 'pointerdown'); // the next press starts from nothing
    vi.advanceTimersByTime(2900); expect(pp.screen).toBe('home');
    vi.advanceTimersByTime(100);
    expect(pp.screen).toBe('parent'); expect(pp.holding).toBe(false);
    expect(root.querySelectorAll('[data-act=tier]')).toHaveLength(3);
  });

  it('opens for a held Enter or Space too, and a pause or a cancelled touch drops the hold', () => {
    const { root, pp, press, ctl } = mount();
    const gear = root.querySelector<HTMLElement>('[data-act=parent]')!;
    const key = (type: string, k: string, repeat = false) => gear.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true, repeat }));
    key('keydown', 'Enter');
    expect(pp.holding).toBe(true); expect(pp.screen).toBe('home'); // not the big play button
    vi.advanceTimersByTime(1000); key('keydown', 'Enter', true); key('keyup', 'Enter');
    expect(pp.holding).toBe(false);
    press('[data-act=parent]', 'pointerdown'); vi.advanceTimersByTime(2000); press('[data-act=parent]', 'pointercancel');
    expect(pp.holding).toBe(false);
    press('[data-act=parent]', 'pointerdown'); vi.advanceTimersByTime(2000); ctl.pause();
    expect(pp.holding).toBe(false);
    vi.advanceTimersByTime(5000); expect(pp.screen).toBe('home');
    ctl.resume();
    key('keydown', ' '); vi.advanceTimersByTime(1500); key('keydown', ' ', true); vi.advanceTimersByTime(1500);
    expect(pp.screen).toBe('parent');
  });

  it('tiers set the helpers, switches override them, and a new tier clears the overrides', () => {
    const { pp, click } = mount();
    pp.parent();
    expect(settingsOf(pp.save)).toEqual({ dots: true, voice: true, hint: 'nudge' });
    click('[data-act=tier][data-value=tree]');
    expect(settingsOf(pp.save)).toEqual({ dots: false, voice: false, hint: 'late' });
    click('[data-act=dots][data-value=on]');
    expect(settingsOf(pp.save)).toMatchObject({ dots: true, voice: false });
    click('[data-act=tier][data-value=sapling]');
    expect(settingsOf(pp.save)).toEqual({ dots: true, voice: true, hint: 'button' });
    expect(pp.save.dots).toBeUndefined();
  });

  it('switches language everywhere and remembers it', () => {
    const { root, pp, click, store } = mount();
    pp.parent();
    click('[data-act=lang][data-value=zh]');
    expect(root.querySelector('.pp-head h2')!.textContent).toBe('家长角');
    click('[data-act=lang][data-value=en]');
    expect(root.querySelector('.pp-head h2')!.textContent).toBe('Parent corner');
    // the parent corner's toggle sets the site language (one setting): the save holds no language of its own
    expect((store.values.get('save') as Save).lang).toBeUndefined();
    expect(siteLang()).toBe('en');
    pp.home();
    expect(root.querySelector('.pp-logo h1')!.textContent).toBe('Plus Pals');
    expect(root.querySelector('[data-act=map] b')!.textContent).toBe('Map');
  });

  it('counts exactly the number a child was refused on (the sign of the monster that said no), and shows the top ones', () => {
    const lv = LEVELS.find(l => l.monsters.length === 2 && l.monsters[0] !== l.monsters[1] && l.pieces.some(p => p.value < Math.min(...l.monsters)))!;
    const { root, pp } = mount();
    pp.start(lv.id);
    const s = pp.board!.getState();
    const small = s.pieces.find(p => p.value < Math.min(...lv.monsters))!, target = s.monsters[1];
    const pal = root.querySelector<HTMLElement>(`[data-pp-pal="${small.id}"]`)!, monster = root.querySelector<HTMLElement>(`[data-pp-monster="${target.id}"]`)!;
    pal.click(); monster.click();
    expect(topMissed(pp.save)).toEqual([{ n: target.want, times: 1 }]); // not the other monster's number
    pal.click(); monster.click();
    // A merge the rules refuse is not a wrong sum for a monster.
    const far = lv.cap;
    const a = s.pieces[0], b = s.pieces.find(p => p.id !== a.id && p.value + a.value > far);
    if (b) { root.querySelector<HTMLElement>(`[data-pp-pal="${a.id}"]`)!.click(); root.querySelector<HTMLElement>(`[data-pp-pal="${b.id}"]`)!.click(); }
    expect(topMissed(pp.save)).toEqual([{ n: target.want, times: 2 }]);
    pp.parent();
    expect(root.querySelector('.pp-facts')!.textContent).toContain(`${target.want} (2×)`);
  });

  it('resets progress only after a confirm, and keeps the settings', () => {
    const { pp, click, store, finish } = mount();
    click('[data-act=play]'); finish();
    pp.parent(); click('[data-act=tier][data-value=sapling]');
    click('[data-act=reset]');
    expect(pp.screen).toBe('confirm');
    click('.pp-over [data-act=close]');
    expect(pp.save.stars[first().id]).toBe(3);
    click('[data-act=reset]'); click('[data-act=reset-yes]');
    expect(pp.save.stars).toEqual({});
    expect(pp.save.tier).toBe('sapling');
    expect(savedStars(store)).toEqual({});
  });
});

describe('plus pals shell: daily and endless', () => {
  it('draws Daily and Endless puzzles from the real generator, inside the tier the parent chose, with the solver\'s par', () => {
    for (const tier of ['sprout', 'sapling', 'tree'] as const) {
      const store = storage(); store.set('save', { v: 1, stars: {}, tier });
      const { pp, click, finish, ctl } = mount(store);
      const check = (p: Puzzle) => {
        const lim = TIER_LIMITS[tier];
        expect(p.cap, tier).toBe(TIER_CAP[tier]);
        expect(p.pieces.length).toBeGreaterThanOrEqual(lim.minPals); expect(p.pieces.length).toBeLessThanOrEqual(lim.maxPals);
        expect(p.monsters.length).toBeLessThanOrEqual(lim.maxMonsters);
        if (!lim.gimmicks) { expect(p.adjacency).toBe(false); expect(p.scissors).toBe(0); }
        expect(pp.par).toBe(par(p)); expect(pp.par!).toBeGreaterThanOrEqual(2);
      };
      pp.daily(); check(pp.puzzle!);
      expect(finish()).toBe(pp.par); expect(pp.screen).toBe('win');
      pp.home(); click('[data-act=endless]');
      for (let i = 0; i < 8; i += 1) {
        check(pp.puzzle!);
        expect(finish(), `${tier} #${i} ${JSON.stringify(pp.puzzle)}`).toBe(pp.par);
        expect(pp.screen).toBe('win');
        click('.pp-over [data-act=next]');
      }
      expect(pp.run.step).toBeLessThanOrEqual(MAX_STEP);
      ctl.destroy();
    }
  });

  it('never drifts past the generator\'s hardest step, however long the run', () => {
    const { pp, click, finish } = mount();
    click('[data-act=endless]');
    for (let i = 0; i < 2 * MAX_STEP + 6; i += 1) { finish(); click('.pp-over [data-act=next]'); }
    expect(pp.run.step).toBe(MAX_STEP);
  });

  it("plays today's puzzle, records the streak and offers the shared result line", () => {
    const { root, pp, click, store, svc, finish } = mount();
    click('[data-act=daily]');
    expect(pp.mode).toBe('daily');
    const puzzle = JSON.stringify(pp.puzzle);
    finish();
    expect(pp.screen).toBe('win');
    expect(readDaily(store)).toMatchObject({ streak: 1, played: 1 });
    expect(svc.reportEnd).toHaveBeenCalledWith({ result: 'win', value: 3 });
    expect(root.querySelector('.pp-over [data-act=share]')).not.toBeNull();
    expect(savedStars(store)).toEqual({}); // the daily is not a campaign level
    pp.home();
    expect(root.querySelector('[data-act=daily]')!.classList.contains('done')).toBe(true);
    pp.daily();
    expect(JSON.stringify(pp.puzzle)).toBe(puzzle); // same puzzle all day
    const zh = resultLine('plus-pals', { score: '★★★', day: '2026-12-09', streak: 3, zh: true });
    expect(zh.text).toContain('加加团 每日挑战 2026-12-09 · ★★★ · 连续 3 天');
    expect(zh.url).toBe('https://games.integ.life/play/plus-pals/');
    expect(resultLine('plus-pals', { score: '★☆☆', day: '2026-12-09', zh: false, good: false }).text).toContain('lightbulb');
  });

  it('runs puzzle after puzzle, counts the streak, gets harder after two quick clears and easier after a hint', () => {
    const { root, pp, click, svc, finish } = mount();
    click('[data-act=endless]');
    expect(pp.mode).toBe('endless');
    const start = pp.run.step;
    finish();
    expect(pp.run).toMatchObject({ streak: 1, step: start });
    click('.pp-over [data-act=next]');
    expect(root.querySelector('[data-streak]')!.textContent).toBe('1');
    finish();
    expect(pp.run).toMatchObject({ streak: 2, step: start + 1 });
    click('.pp-over [data-act=next]');
    click('[data-act=hint]'); finish();
    expect(pp.run).toMatchObject({ streak: 3, step: start });
    expect(pp.save.endlessBest).toBe(3);
    expect(svc.reportEnd).not.toHaveBeenCalled();
    click('.pp-over [data-act=home]');
    expect(svc.reportEnd).toHaveBeenCalledWith({ result: 'win', value: 3 }); // one round = one run
    expect(root.querySelector('[data-act=endless] em')!.textContent).toContain('3');
    click('[data-act=endless]');
    expect(pp.run.streak).toBe(0);
  });

  it('opens Versus from the home screen and comes back', () => {
    const { root, pp, click } = mount();
    click('[data-act=versus]');
    expect(pp.screen).toBe('versus');
    expect(root.querySelector('[data-ppv]')).not.toBeNull();
    click('[data-ppv] [data-v=exit]');
    expect(pp.screen).toBe('home');
    expect(root.querySelector('[data-ppv]')).toBeNull();
  });
});

describe('plus pals shell: lifecycle', () => {
  it('pause locks input, resume gives it back, restart resets the level', () => {
    const { pp, click, ctl, finish } = mount();
    click('[data-act=play]');
    pp.step();
    ctl.pause();
    click('[data-act=undo]');
    expect(pp.board!.getState().moves).toBe(1);
    ctl.resume();
    ctl.restart();
    expect(pp.board!.getState().moves).toBe(0);
    finish();
    ctl.restart(); // from the win card: the same level again
    expect(pp.screen).toBe('play'); expect(pp.won).toBe(false); expect(pp.level).toBe(first().id);
  });

  it('destroy clears the host, the board, every timer and every listener', () => {
    const addWin = vi.spyOn(window, 'addEventListener'), removeWin = vi.spyOn(window, 'removeEventListener');
    const store = storage();
    const { host, root, pp, click, ctl, svc, finish } = mount(store);
    vi.runOnlyPendingTimers(); // jsdom's own one-off (the <style> element); the home screen starts none of ours
    expect(vi.getTimerCount()).toBe(0);
    click('[data-act=play]'); finish();
    click('.pp-over [data-act=replay]');
    expect(vi.getTimerCount()).toBeGreaterThan(0); // the quiet-while timer of the Sprout hint
    const board = pp.board!;
    const destroyed = vi.spyOn(board, 'destroy');
    ctl.destroy();
    expect(destroyed).toHaveBeenCalledTimes(1);
    expect(host.childElementCount).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    for (const [type, fn] of addWin.mock.calls) expect(removeWin.mock.calls.some(c => c[0] === type && c[1] === fn), `window ${type} listener`).toBe(true);
    const calls = svc.reportScore.mock.calls.length, writes = JSON.stringify([...store.values]);
    root.querySelector<HTMLElement>('[data-act=hint]')?.click(); root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    vi.advanceTimersByTime(60_000);
    expect(svc.reportScore.mock.calls.length).toBe(calls);
    expect(JSON.stringify([...store.values])).toBe(writes);
    expect(() => ctl.destroy()).not.toThrow();
  });
});
