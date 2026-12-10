import type { Lang } from './types';
import { VOICE_CLIPS, VOICE_DIR } from './voice-manifest';
import { isReaction, numberKey, reactionCount, splitKey, sumKey } from './voice-lines';

export { VOICE_CLIPS, VOICE_DIR } from './voice-manifest';
export { REACTIONS, REACTION_KEYS, keyForText, keysForPuzzle, keysForState, numberKey, reactionClipKeys, splitKey, sumKey, teachKey } from './voice-lines';
export type { ReactionKey } from './voice-lines';

/** A sum or a cut sentence: the lines a reaction must not talk over. */
export const isSentence = (key: string) => key.startsWith('sum.') || key.startsWith('split.');

/**
 * Plus Pals' recorded voice: one small mp3 per line in `public/plus-pals-voice/<lang>/<key>.mp3`, played through
 * WebAudio so a preloaded line starts the moment it is asked for.
 *
 *   const voice = createClipVoice(lang, { muted: () => services.sound.muted });
 *   voice.preload(keysForPuzzle(puzzle));        // when a level opens: the few sentences it can say
 *   voice.sayMerge(3, 2);                        // "three plus two is five"
 *   voice.say('tooMany');                        // one of its recordings, not the one heard last
 *
 * Only the active language is ever fetched, and only the clips that are asked for. A new line cuts the one before
 * it. Nothing here throws: a missing clip, no network, no WebAudio or a muted arcade all end in silence (and a
 * `false` from `say`). The browser's own speechSynthesis is never used: no robot voice mid-game.
 */
export type ClipVoiceOptions = {
  /** The arcade mute, asked every time a line is about to sound. */
  muted?: () => boolean;
  /** Where the site lives; defaults to Vite's BASE_URL. */
  baseUrl?: string;
  /** 0–1, default 1. The clips are all recorded at one level. */
  volume?: number;
  /** How many decoded clips to keep ready (each is about 0.3 MB of memory). Default 96. */
  keep?: number;
  /** A line that only finishes loading this long after it was asked for is dropped, not said late. Default 1500 ms. */
  lateMs?: number;
  /** For tests and for sharing one AudioContext with the game's sound; return null for "no WebAudio here". */
  createContext?: () => AudioContext | null;
  fetch?: typeof fetch;
  random?: () => number;
  /**
   * Every line that is really asked to sound: it has a recording and the voice is on and not muted. `ready` tells
   * whether its clip was already in memory. Called before anything plays, also where there is no WebAudio, so a
   * test can see what the game says without a sound being made.
   */
  onSay?: (line: { key: string; lang: Lang; ready: boolean }) => void;
  /** A clip has really started to sound, and lasts `ms`; `0` when a sounding clip is cut short. For ducking music under the voice. */
  onSound?: (ms: number) => void;
};

export type SayOptions = {
  /** Wait for the line that is playing to end instead of cutting it (one line can wait; a newer one replaces it). */
  queue?: boolean;
};

export type ClipVoice = {
  readonly lang: Lang;
  setLang(lang: Lang): void;
  /** The parent corner's voice switch. Off: nothing is said and nothing is fetched. */
  setEnabled(on: boolean): void;
  /** True when this language has a recording for the key (a reaction name such as 'tooMany' counts). */
  has(key: string): boolean;
  /** The key of the line that is sounding (or on its way to), e.g. 'sum.3.2' or 'yum.2'; null in silence. */
  readonly speaking: string | null;
  /** How long the clip lasts in ms; 0 when there is none. */
  duration(key: string): number;
  /** Fetch and decode these clips now, nearest first. Unknown keys are skipped. Resolves when done; never rejects. */
  preload(keys: readonly string[]): Promise<void>;
  /** Say a line. Returns false when nothing will be heard for sure (no clip, muted, voice off, no WebAudio). */
  say(key: string, options?: SayOptions): boolean;
  /** "a plus b is a+b". Pass the pal that was dropped ON first, as the board does. */
  sayMerge(a: number, b: number, options?: SayOptions): boolean;
  /** "whole is left and whole-left". */
  saySplit(whole: number, left: number, options?: SayOptions): boolean;
  sayNumber(n: number, options?: SayOptions): boolean;
  stop(): void;
  /** Call from a tap or key handler if you can: iOS only lets sound start after one. Also done automatically. */
  unlock(): void;
  dispose(): void;
};

type Entry = { buffer: Promise<AudioBuffer | null>; ready: AudioBuffer | null };
const UNLOCK_EVENTS = ['pointerdown', 'touchend', 'keydown', 'click'] as const;

export function createClipVoice(lang: Lang, options: ClipVoiceOptions = {}): ClipVoice {
  const { muted = () => false, volume = 1, keep = 96, lateMs = 1500, random = Math.random } = options;
  let base = options.baseUrl ?? import.meta.env?.BASE_URL ?? '/';
  if (!base.endsWith('/')) base += '/';
  const fetcher = options.fetch ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined);

  let current = lang, enabled = true, disposed = false;
  let ctx: AudioContext | null = null, ctxFailed = false, listening = false;
  let playing: { source: AudioBufferSourceNode; gain: GainNode } | null = null;
  let waiting: { key: string; options?: SayOptions } | null = null;
  /** The line that is sounding or still being fetched to sound; a queued line waits for it. */
  let busy: string | null = null;
  /** Goes up on every say/stop, so a clip that finishes loading knows whether it is still wanted. */
  let turn = 0;
  const cache = new Map<string, Entry>();
  const lastVariant = new Map<string, number>();

  const clips = () => VOICE_CLIPS[current]?.ms ?? {};
  const known = (key: string) => Object.prototype.hasOwnProperty.call(clips(), key);
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  function context(): AudioContext | null {
    if (ctx || ctxFailed || disposed) return ctx;
    try {
      if (options.createContext) ctx = options.createContext();
      else {
        const Ctor = typeof window !== 'undefined' ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) : undefined;
        ctx = Ctor ? new Ctor() : null;
      }
    } catch { ctx = null; }
    if (!ctx) { ctxFailed = true; return null; }
    if (ctx.state !== 'running' && typeof window !== 'undefined' && !listening) {
      listening = true;
      for (const type of UNLOCK_EVENTS) window.addEventListener(type, unlock, { capture: true, passive: true });
    }
    return ctx;
  }
  function stopListening() {
    if (!listening || typeof window === 'undefined') return;
    listening = false;
    for (const type of UNLOCK_EVENTS) window.removeEventListener(type, unlock, { capture: true });
  }
  function unlock() {
    const c = context();
    if (!c) return;
    try {
      if (c.state !== 'running') void c.resume?.().then(() => { if (c.state === 'running') stopListening(); }).catch(() => {});
      else stopListening();
    } catch { /* a browser that refuses stays silent */ }
  }

  function decode(c: AudioContext, bytes: ArrayBuffer): Promise<AudioBuffer> {
    // Old Safari only has the callback form; newer browsers return a promise as well.
    return new Promise((resolve, reject) => {
      try { const p = c.decodeAudioData(bytes, resolve, reject) as Promise<AudioBuffer> | undefined; p?.then?.(resolve, reject); } catch (error) { reject(error); }
    });
  }
  /** The decoded clip, fetched once. A failure is forgotten, so the next ask tries again (back online). */
  function load(key: string): Promise<AudioBuffer | null> {
    const id = `${current}/${key}`;
    const hit = cache.get(id);
    if (hit) { cache.delete(id); cache.set(id, hit); return hit.buffer; }
    const c = context();
    if (!c || !fetcher || !known(key)) return Promise.resolve(null);
    const url = `${base}${VOICE_DIR}/${current}/${key}.mp3?v=${VOICE_CLIPS[current].version}`;
    const entry: Entry = { ready: null, buffer: Promise.resolve(null) };
    entry.buffer = (async () => {
      try {
        const response = await fetcher(url);
        if (!response.ok) throw new Error(String(response.status));
        entry.ready = await decode(c, await response.arrayBuffer());
        return entry.ready;
      } catch { if (cache.get(id) === entry) cache.delete(id); return null; }
    })();
    cache.set(id, entry);
    // Keep the newest `keep` clips decoded; an older one is simply fetched again (from the HTTP cache) if needed.
    while (cache.size > Math.max(8, keep)) { const oldest = cache.keys().next().value; if (oldest === undefined) break; cache.delete(oldest); }
    return entry.buffer;
  }

  const sounding = (ms: number) => { try { options.onSound?.(ms); } catch { /* a listener's trouble is not the voice's */ } };
  function silence(fade = true) {
    const was = playing;
    playing = null;
    if (!was || !ctx) return;
    sounding(0);
    try {
      was.source.onended = null;
      if (fade) {
        // 30 ms down to nothing: cutting a vowel dead would click.
        const t = ctx.currentTime;
        was.gain.gain.cancelScheduledValues?.(t);
        was.gain.gain.setValueAtTime?.(was.gain.gain.value, t);
        was.gain.gain.linearRampToValueAtTime?.(0, t + 0.03);
        was.source.stop(t + 0.04);
      } else was.source.stop();
    } catch { /* already over */ }
  }
  /** Line `mine` is over (it ended, or it never came): the line that waited for it goes next. */
  function done(mine: number) {
    if (mine !== turn) return;
    busy = null;
    const next = waiting; waiting = null;
    if (next) say(next.key, { ...next.options, queue: false });
  }
  function play(c: AudioContext, buffer: AudioBuffer, mine: number): boolean {
    try {
      silence();
      const source = c.createBufferSource(), gain = c.createGain();
      source.buffer = buffer;
      gain.gain.value = Math.max(0, Math.min(1, volume));
      source.connect(gain); gain.connect(c.destination);
      const node = { source, gain };
      source.onended = () => {
        try { source.disconnect(); gain.disconnect(); } catch { /* gone */ }
        if (playing !== node) return;
        playing = null;
        done(mine);
      };
      source.start();
      playing = node;
      sounding(buffer.duration > 0 ? buffer.duration * 1000 : 2000);
      return true;
    } catch { return false; }
  }
  /**
   * Play now when the context runs. While it is still locked (iOS before the first tap) ask it to wake and play
   * only if that happens at once: a line must never burst out seconds later when the player finally taps.
   */
  function start(buffer: AudioBuffer, mine: number, askedAt: number): boolean {
    const c = ctx;
    if (!c || muted() || !enabled) return false;
    if (c.state === 'running') return play(c, buffer, mine);
    try {
      void c.resume?.().then(() => {
        if (mine !== turn || disposed) return;
        if (!(c.state === 'running' && now() - askedAt <= lateMs && !muted() && enabled && play(c, buffer, mine))) done(mine);
      }).catch(() => done(mine));
    } catch { return false; }
    return true;
  }

  /** 'tooMany' -> 'tooMany.2': one of the recordings, never the one used last time. */
  function resolveKey(key: string): string {
    if (!isReaction(key)) return key;
    const count = reactionCount(key), last = lastVariant.get(key) ?? -1;
    let pick = Math.floor(random() * count) % count;
    if (count > 1 && pick === last) pick = (pick + 1) % count;
    lastVariant.set(key, pick);
    return `${key}.${pick + 1}`;
  }
  function hush() {
    turn += 1; waiting = null; busy = null;
    silence();
  }

  function say(asked: string, opts?: SayOptions): boolean {
    try {
      if (disposed || !enabled || muted()) return false;
      if (opts?.queue && busy) {
        if (!known(isReaction(asked) ? `${asked}.1` : asked)) return false;
        waiting = { key: asked, options: opts };
        return true;
      }
      const key = resolveKey(asked);
      turn += 1; waiting = null; busy = null;
      const mine = turn, askedAt = now();
      const ready = known(key) ? cache.get(`${current}/${key}`)?.ready : undefined;
      if (known(key)) try { options.onSay?.({ key, lang: current, ready: !!ready }); } catch { /* a listener's trouble is not the voice's */ }
      if (!known(key) || !context() || !fetcher) { silence(); return false; }
      if (ready) {
        if (!start(ready, mine, askedAt)) return false;
        if (mine === turn) busy = key;
        return true;
      }
      silence();
      busy = key;
      void load(key).then(buffer => {
        if (mine !== turn || disposed) return;
        if (buffer && now() - askedAt <= lateMs && start(buffer, mine, askedAt)) return;
        done(mine);
      });
      return true;
    } catch { return false; }
  }

  return {
    get lang() { return current; },
    setLang(next) { if (next === current) return; hush(); current = next; lastVariant.clear(); },
    setEnabled(on) { enabled = on; if (!on) hush(); },
    get speaking() { return busy; },
    has: key => known(isReaction(key) ? `${key}.1` : key),
    duration: key => clips()[isReaction(key) ? `${key}.1` : key] ?? 0,
    async preload(keys) {
      if (disposed || !enabled || !context() || !fetcher) return;
      const todo = [...new Set(keys)].filter(known).slice(0, Math.max(8, keep));
      const forLang = current;
      let next = 0;
      const worker = async () => { while (next < todo.length && current === forLang && !disposed) { const key = todo[next]; next += 1; await load(key); } };
      try { await Promise.all([worker(), worker(), worker(), worker()]); } catch { /* never rejects */ }
    },
    say,
    sayMerge: (a, b, opts) => say(sumKey(a, b), opts),
    saySplit: (whole, left, opts) => say(splitKey(whole, left), opts),
    sayNumber: (n, opts) => say(numberKey(n), opts),
    stop: hush,
    unlock,
    dispose() {
      hush(); stopListening(); disposed = true; cache.clear();
      if (ctx && !options.createContext) void ctx.close?.().catch(() => {});
      ctx = null;
    }
  };
}
