import type { GameStorage } from './game-types';
import { MUSIC_DIR, MUSIC_TRACKS, isMusicTrackId, type MusicTrackId } from './music-tracks';

/**
 * The arcade's background music: one player for the whole shell.
 *
 *   music.play(musicFor(slug))   a game has started being played (after the tap or click that started it)
 *   music.pause() / resume()     with the game: the pause button, a hidden tab, the pause panel
 *   music.leave()                the game is being left; if another game with the same track starts right after,
 *                                the music simply carries on, and with another track the two cross-fade
 *   music.duck(ms)               something is speaking for `ms`: drop to a third, quickly, and come back slowly
 *
 * It has its own AudioContext, made on the first game that has music, and never touches a game's: pausing
 * suspends only this one. A track is fetched when a game needs it and at no other time (never on the home page,
 * never while the arcade is muted, music is off or the browser asks to save data), decoded once and looped inside
 * the file (see music-tracks.ts), so the loop has no gap. If the file cannot be fetched there is no music and no
 * error; the next game tries again. A context the browser will not start yet (no tap so far, or iOS after a call)
 * is started by the next tap or key.
 *
 * The two settings (on/off, volume) are device preferences in the shell's own storage, like the language:
 * `integ-games:v1:shell:music` and `:music-volume`. Account progress sends only `game:` keys and `shell:best:`.
 */
export type MusicVolume = 'low' | 'medium' | 'high';
/** What the level names mean as gain. The files are all at -20 LUFS; "low" puts the music about 14 dB under that,
 *  a few dB below the arcade's effects. */
export const MUSIC_GAIN: Readonly<Record<MusicVolume, number>> = { low: 0.2, medium: 0.4, high: 0.8 };
export const MUSIC_VOLUMES = Object.keys(MUSIC_GAIN) as readonly MusicVolume[];
export const FADE_IN_S = 1, FADE_OUT_S = 0.9, CROSSFADE_S = 1.2, PAUSE_FADE_S = 0.12;
/** Leaving a game: the music holds this long before it fades, so going straight to another game does not dip. */
export const LEAVE_GRACE_MS = 400;
/** Under speech: to a third; down with a 50 ms time constant (there in about 150 ms), up with 200 ms (about 600 ms). */
export const DUCK_LEVEL = 0.33, DUCK_DOWN_TC = 0.05, DUCK_UP_TC = 0.2;

/**
 * idle: no game with music is being played. off: one is, but the arcade is muted, music is off or data is being
 * saved. loading: the track is on its way. playing. paused: with the game. blocked: the browser has not let the
 * sound start yet (the next tap does). failed: the track could not be fetched.
 */
export type MusicState = 'idle' | 'off' | 'loading' | 'playing' | 'paused' | 'blocked' | 'failed';
export type MusicSnapshot = {
  state: MusicState;
  /** The track that is sounding (or paused), and the one the open game asks for. */
  track: MusicTrackId | null; wanted: MusicTrackId | null;
  /** Where the output gain is heading: the volume while playing, 0 otherwise. */
  gain: number;
  ducked: boolean; ducks: number;
  enabled: boolean; volume: MusicVolume; muted: boolean; saveData: boolean;
  /** Every file asked for since the page loaded, in order. */
  requests: readonly string[];
};
export type Music = {
  play(track: MusicTrackId | 'none'): void;
  pause(): void;
  resume(): void;
  leave(): void;
  duck(ms: number): void;
  /** Call inside the tap or click that will start a game: lets the browser start the sound later, after loading. */
  unlock(): void;
  setMuted(muted: boolean): void;
  setEnabled(on: boolean): void;
  setVolume(volume: MusicVolume): void;
  readonly enabled: boolean;
  readonly volume: MusicVolume;
  readonly saveData: boolean;
  snapshot(): MusicSnapshot;
  /** Hear about every change of the snapshot; returns the unsubscribe. */
  onChange(listener: () => void): () => void;
};
export type MusicOptions = {
  /** The shell's storage (`storageFor('shell')`). */
  storage: GameStorage;
  muted?: boolean;
  baseUrl?: string;
  /** For tests; return null for "no WebAudio here". */
  createContext?: () => AudioContext | null;
  fetch?: typeof fetch;
  /** The browser's Save-Data hint; default `navigator.connection.saveData`. */
  saveData?: () => boolean;
  setTimeout?: (run: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
};

type Voice = { id: MusicTrackId; source: AudioBufferSourceNode; gain: GainNode };
const GESTURES = ['pointerdown', 'mouseup', 'touchend', 'keydown', 'click'] as const;
const isVolume = (value: unknown): value is MusicVolume => typeof value === 'string' && Object.prototype.hasOwnProperty.call(MUSIC_GAIN, value);

export function createMusic(options: MusicOptions): Music {
  const { storage } = options;
  const later = options.setTimeout ?? ((run: () => void, ms: number) => globalThis.setTimeout(run, ms));
  const cancel = options.clearTimeout ?? ((handle: unknown) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>));
  const fetcher = options.fetch ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined);
  const saveData = options.saveData ?? (() => (typeof navigator !== 'undefined' && (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) === true);
  let base = options.baseUrl ?? import.meta.env?.BASE_URL ?? '/';
  if (!base.endsWith('/')) base += '/';

  let enabled = storage.get<unknown>('music', true) !== false;
  const storedVolume = storage.get<unknown>('music-volume', 'low');
  let volume: MusicVolume = isVolume(storedVolume) ? storedVolume : 'low';
  let muted = options.muted ?? false;

  /** The open game's track (null: no game, or a game without music), and whether that game is paused. */
  let wanted: MusicTrackId | null = null, paused = false;
  let ctx: AudioContext | null = null, ctxFailed = false, out: GainNode | null = null, duckGain: GainNode | null = null;
  let voice: Voice | null = null;
  /** The track being fetched, and the one that failed (until the next game asks). */
  let loading: MusicTrackId | null = null, failed: MusicTrackId | null = null;
  let ducked = false, ducks = 0, duckTimer: unknown, leaveTimer: unknown, suspendTimer: unknown, listening = false;
  const requests: string[] = [];
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of [...listeners]) { try { listener(); } catch { /* a listener's trouble is not the music's */ } } };

  const allowed = () => !muted && enabled && !saveData();
  const running = () => ctx?.state === 'running';
  function state(): MusicState {
    if (!wanted) return 'idle';
    if (!allowed()) return 'off';
    if (paused) return 'paused';
    if (voice?.id === wanted) return running() ? 'playing' : 'blocked';
    if (loading === wanted) return 'loading';
    return failed === wanted || ctxFailed ? 'failed' : 'loading';
  }

  function context(): AudioContext | null {
    if (ctx || ctxFailed) return ctx;
    try {
      if (options.createContext) ctx = options.createContext();
      else {
        const Ctor = typeof window !== 'undefined' ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) : undefined;
        if (Ctor) { try { ctx = new Ctor({ latencyHint: 'playback' }); } catch { ctx = new Ctor(); } }
      }
      if (ctx) {
        out = ctx.createGain(); duckGain = ctx.createGain();
        out.gain.value = 0; duckGain.gain.value = 1;
        duckGain.connect(out); out.connect(ctx.destination);
        ctx.onstatechange = () => { if (wanted && !paused && allowed() && !running()) listen(); notify(); };
      }
    } catch { ctx = null; }
    if (!ctx) ctxFailed = true;
    return ctx;
  }
  /** The browser holds the sound back until a tap or key (or took it away: iOS after a call): the next one starts it. */
  function listen() {
    if (listening || typeof window === 'undefined') return;
    listening = true;
    for (const type of GESTURES) window.addEventListener(type, wake, { capture: true, passive: true });
  }
  function unlisten() {
    if (!listening || typeof window === 'undefined') return;
    listening = false;
    for (const type of GESTURES) window.removeEventListener(type, wake, { capture: true });
  }
  /** Play a 1-sample silent buffer inside a user gesture so Safari/WebKit actually unlocks the audio pipeline. */
  function prime(c: AudioContext) {
    if (typeof c.createBuffer !== 'function' || typeof c.createBufferSource !== 'function') return;
    try {
      const silent = c.createBuffer(1, 1, 22050);
      const src = c.createBufferSource();
      src.buffer = silent;
      src.connect(c.destination);
      src.start(0);
    } catch { /* silent prime is best-effort */ }
  }
  function wake() {
    if (!ctx || running()) { unlisten(); return; }
    if (wanted && !paused && allowed()) { prime(ctx); start(); }
  }
  function start() {
    const c = ctx;
    if (!c) return;
    cancel(suspendTimer);
    if (c.state === 'running') { unlisten(); return; }
    listen();
    try {
      void c.resume?.().then(() => {
        if (c.state === 'running') {
          unlisten();
          if (wanted && allowed() && !paused && out) {
            ramp(out.gain, MUSIC_GAIN[volume], 0.2);
            if (voice?.id === wanted) ramp(voice.gain.gain, 1, 0.2);
          }
        }
        notify();
      }).catch(() => undefined);
    } catch { /* stays silent until the next tap */ }
  }
  function ramp(param: AudioParam, to: number, seconds: number) {
    const c = ctx;
    if (!c) return;
    try {
      const now = c.currentTime;
      param.cancelScheduledValues(now);
      param.setValueAtTime(param.value, now);
      param.linearRampToValueAtTime(to, now + seconds);
    } catch { try { param.value = to; } catch { /* nothing to set */ } }
  }
  function decode(c: AudioContext, bytes: ArrayBuffer): Promise<AudioBuffer> {
    // Old Safari only has the callback form; newer browsers return a promise as well.
    return new Promise((resolve, reject) => {
      try { const p = c.decodeAudioData(bytes, resolve, reject) as Promise<AudioBuffer> | undefined; p?.then?.(resolve, reject); } catch (error) { reject(error); }
    });
  }
  function drop(old: Voice, seconds: number) {
    ramp(old.gain.gain, 0, seconds);
    later(() => { try { old.source.stop(); } catch { /* already over */ } try { old.source.disconnect(); old.gain.disconnect(); } catch { /* gone */ } }, seconds * 1000 + 60);
  }
  /** Fetch and decode `id`, then bring it in: over the old track if one is sounding (a cross-fade), else from silence. */
  function load(id: MusicTrackId) {
    const c = context();
    if (!c || !fetcher) { failed = id; return; }
    const track = MUSIC_TRACKS[id], url = `${base}${MUSIC_DIR}/${track.file}?v=${track.version}`;
    loading = id; failed = null;
    requests.push(url);
    void (async () => {
      let buffer: AudioBuffer | null = null;
      try {
        const response = await fetcher(url);
        if (!response.ok) throw new Error(String(response.status));
        buffer = await decode(c, await response.arrayBuffer());
      } catch { buffer = null; }
      if (loading === id) loading = null;
      if (wanted !== id) { notify(); return; } // another game, another track: this one is not needed
      if (!buffer) {
        failed = id;
        if (voice) { const old = voice; voice = null; drop(old, FADE_OUT_S); } // the last game's track does not stay on instead
        notify(); return;
      }
      if (!allowed() || voice?.id === id || !duckGain) { notify(); return; }
      try {
        const source = c.createBufferSource(), gain = c.createGain();
        source.buffer = buffer; source.loop = true;
        // Loop inside the file; a file that turns out shorter than its manifest line loops whole instead.
        if (track.loopEnd <= buffer.duration + 0.001) { source.loopStart = track.loopStart; source.loopEnd = track.loopEnd; }
        gain.gain.value = 0;
        source.connect(gain); gain.connect(duckGain);
        const from = track.loopEnd <= buffer.duration ? Math.min(track.loopStart + 0.5, track.loopEnd - 0.01) : 0; // bar 1
        source.start(0, from);
        const old = voice;
        voice = { id, source, gain };
        if (old) drop(old, CROSSFADE_S);
        ramp(gain.gain, 1, old ? CROSSFADE_S : FADE_IN_S);
      } catch { failed = id; }
      notify();
    })();
  }

  /** Make what sounds match what is wanted. Everything above ends here. */
  function settle() {
    cancel(leaveTimer);
    const want = wanted && allowed() ? wanted : null;
    if (!want) {
      // Nothing should sound: fade what does, then let the audio hardware go.
      if (voice) { const old = voice; voice = null; if (running()) drop(old, FADE_OUT_S); else drop(old, 0); }
      if (out) ramp(out.gain, 0, FADE_OUT_S);
      rest(FADE_OUT_S);
    } else if (paused) {
      if (out) ramp(out.gain, 0, PAUSE_FADE_S);
      rest(PAUSE_FADE_S);
    } else {
      const c = context();
      if (c && out) {
        start();
        ramp(out.gain, MUSIC_GAIN[volume], 0.3);
        if (voice?.id === want) ramp(voice.gain.gain, 1, 0.3); // it was on its way out: it stays
        else if (loading !== want) load(want);
      } else failed = want;
    }
    notify();
  }
  /** Suspend the context once the fade is over (only this context: a game's own audio is its own business). */
  function rest(afterSeconds: number) {
    cancel(suspendTimer);
    const c = ctx;
    if (!c) return;
    suspendTimer = later(() => {
      if ((wanted && allowed() && !paused) || c.state !== 'running') return;
      try { void c.suspend?.().then(notify).catch(() => undefined); } catch { /* it keeps running, silent */ }
    }, afterSeconds * 1000 + 40);
  }
  function release() {
    cancel(duckTimer);
    if (!ducked) return;
    ducked = false;
    try { if (ctx && duckGain) { duckGain.gain.cancelScheduledValues(ctx.currentTime); duckGain.gain.setTargetAtTime(1, ctx.currentTime, DUCK_UP_TC); } } catch { /* no curve: it stays where it is */ }
    notify();
  }

  return {
    play(track) {
      wanted = isMusicTrackId(track) ? track : null;
      paused = false; failed = null;
      settle();
    },
    pause() { if (paused || !wanted) return; paused = true; settle(); },
    resume() { if (!paused) return; paused = false; settle(); },
    leave() {
      if (!wanted && !voice) return;
      const wasPaused = paused;
      wanted = null; paused = false;
      cancel(leaveTimer);
      // A paused game's music is already silent: it just ends. Otherwise it holds a moment for the next game.
      if (wasPaused || !voice || !running()) settle();
      else { leaveTimer = later(settle, LEAVE_GRACE_MS); notify(); }
    },
    duck(ms) {
      if (!(ms > 0)) { release(); return; }
      ducks += 1;
      cancel(duckTimer);
      duckTimer = later(release, ms);
      if (!ducked) {
        ducked = true;
        try { if (ctx && duckGain) { duckGain.gain.cancelScheduledValues(ctx.currentTime); duckGain.gain.setTargetAtTime(DUCK_LEVEL, ctx.currentTime, DUCK_DOWN_TC); } } catch { /* no curve */ }
      }
      notify();
    },
    unlock() { if (!allowed()) return; const c = context(); if (c) { prime(c); start(); } },
    setMuted(value) { if (muted === value) return; muted = value; settle(); },
    setEnabled(on) { if (enabled === on) return; enabled = on; storage.set('music', on); settle(); },
    setVolume(next) {
      if (!isVolume(next) || next === volume) return;
      volume = next; storage.set('music-volume', next);
      if (out && wanted && allowed() && !paused) ramp(out.gain, MUSIC_GAIN[volume], 0.2);
      notify();
    },
    get enabled() { return enabled; },
    get volume() { return volume; },
    get saveData() { return saveData(); },
    snapshot() {
      const now = state();
      return { state: now, track: voice?.id ?? null, wanted, gain: now === 'playing' || now === 'blocked' || now === 'loading' ? MUSIC_GAIN[volume] : 0, ducked, ducks, enabled, volume, muted, saveData: saveData(), requests: [...requests] };
    },
    onChange(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; }
  };
}
