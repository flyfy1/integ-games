import type { GameServices } from '../../core/game-types';
import { LEVELS } from './levels';
import type { Cue, Lang } from './types';
import { createClipVoice, isSentence, keyForText, type ReactionKey } from './voice-clips';

/**
 * Plus Pals sound. Cues are synthesised with WebAudio: a soft marimba (a sine with a short bright partial on top),
 * so nothing is harsh for small ears. A merge plays the note of its sum, so bigger numbers sound higher, and a ten
 * gets a small chord. The voice is recorded (voice-clips.ts): a line without a clip, or a clip that cannot be
 * fetched, is silent. The browser's speechSynthesis is never used.
 * Every sound honours the arcade mute, the voice included: a muted arcade never speaks (and fetches no clips), and
 * muting it while a line is being spoken cuts the line at the next cue. Without WebAudio (tests, old browsers) the
 * arcade's shared cues stand in and the voice is silent.
 *
 * Who speaks when, so that a child who hears this hundreds of times is not talked at:
 *  - a sentence ("3 plus 2 is 5", "5 is 2 and 3", a teach line, a number) starts at once and cuts the line before it;
 *  - a reaction never cuts a sum or a cut sentence: it waits for it, and only one line waits (the newest);
 *  - the same refusal is said at most once in REFUSAL_GAP_MS, and "let's go back one" at most once in STUCK_GAP_MS:
 *    the cue and the animation still answer every try.
 */
export type PalsAudio = {
  /** `n` is optional: the sum for 'merge' (sets the pitch), the count so far for a counting 'tap'. */
  cue(kind: Cue, n?: number): void;
  /** Say the recording of a line the game has as text (a teach line, "5 is 2 and 3"). Silent when there is none. Cuts the line before it. */
  say(text: string, lang: Lang): void;
  /** "3 plus 2 is 5" / "3 加 2 等于 5". */
  sayMerge(a: number, b: number, lang: Lang): void;
  sayNumber(n: number, lang: Lang): void;
  /** Fetch these clips now (voice-clips `keysForPuzzle` / `keysForState` / `reactionClipKeys`). Nothing is fetched while muted or with the voice off. */
  preload(keys: readonly string[], lang: Lang): void;
  /** A recorded reaction ('yum', 'madeTen', 'stuck' …). `queue` lets the line that is playing finish first; a sum sentence is always let finish. */
  react(key: ReactionKey, lang: Lang, queue?: boolean): void;
  setVoice(on: boolean): void;
  stop(): void;
};

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
/** The note of a number: up the C major scale from middle C, so 1 is C4, 8 is C5 and 20 is A6. */
export const noteOf = (n: number) => { const k = Math.max(1, Math.min(24, Math.round(n))) - 1; return 60 + 12 * Math.floor(k / 7) + MAJOR[k % 7]; };

/** A refusal line is not repeated sooner than this; neither is the stuck line within its own gap. */
export const REFUSAL_GAP_MS = 4000, STUCK_GAP_MS = 10_000;
const GAPS: Partial<Record<ReactionKey, number>> = { tooMany: REFUSAL_GAP_MS, tooFew: REFUSAL_GAP_MS, tooBig: REFUSAL_GAP_MS, notNext: REFUSAL_GAP_MS, full: REFUSAL_GAP_MS, noSnips: REFUSAL_GAP_MS, stuck: STUCK_GAP_MS };

/**
 * Test seam. A page or a test that puts `{ said: [], preloaded: [] }` at `globalThis.__ppVoice` before the game
 * mounts gets every line that is asked to sound (`said`, in order, with its clip key) and every clip that is asked
 * to be fetched ahead (`preloaded`, as "<lang>/<key>"). Nothing is recorded, and nothing costs anything, without it.
 */
export type VoiceLog = { said: { key: string; lang: Lang; ready: boolean; at: number }[]; preloaded: string[] };
const voiceLog = (): VoiceLog | undefined => {
  const log = (globalThis as { __ppVoice?: VoiceLog }).__ppVoice;
  return log && Array.isArray(log.said) && Array.isArray(log.preloaded) ? log : undefined;
};

type Shared = Parameters<GameServices['sound']['play']>[0];
const FALLBACK: Partial<Record<Cue, Shared>> = { merge: 'merge', gold: 'collect', win: 'success', refuse: 'fail', munch: 'collect', pick: 'tap', tap: 'tap', cut: 'tap', undo: 'tap', drop: 'tap', star: 'collect', sticker: 'collect', point: 'collect', countdown: 'tap', go: 'success' };

export function createAudio(services: GameServices): PalsAudio {
  let ctx: AudioContext | null = null, master: GainNode | null = null, noise: AudioBuffer | null = null;
  let failed = false, voiceOn = true;
  const muted = () => services.sound.muted;

  function ensure(): AudioContext | null {
    if (failed) return null;
    if (ctx) { if (ctx.state === 'suspended') void ctx.resume().catch(() => {}); return ctx; }
    const Ctor = typeof window !== 'undefined' ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) : undefined;
    if (!Ctor) { failed = true; return null; }
    try {
      ctx = new Ctor();
      master = ctx.createGain(); master.gain.value = 0.8;
      const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 3;
      master.connect(comp); comp.connect(ctx.destination);
      noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate / 2), ctx.sampleRate);
      const data = noise.getChannelData(0); let seed = 977;
      for (let i = 0; i < data.length; i += 1) { seed = (seed * 16807) % 2147483647; data[i] = seed / 1073741823.5 - 1; }
      return ctx;
    } catch { failed = true; ctx = null; return null; }
  }
  function tone(freq: number, t: number, dur: number, vel: number, type: OscillatorType = 'sine', o: { attack?: number; to?: number } = {}) {
    if (!ctx || !master) return;
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = type; osc.frequency.setValueAtTime(freq, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vel), t + (o.attack ?? 0.004)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g); g.connect(master); osc.start(t); osc.stop(t + dur + 0.05);
    osc.onended = () => { osc.disconnect(); g.disconnect(); };
  }
  function hiss(t: number, dur: number, vel: number, freq: number, q = 1.5, sweep?: number) {
    if (!ctx || !noise || !master) return;
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = noise; f.type = 'bandpass'; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (sweep) f.frequency.exponentialRampToValueAtTime(sweep, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vel, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(master); src.start(t, 0, dur + 0.05);
    src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); };
  }
  /** One marimba bar: the fundamental rings, the 4th partial gives the wooden knock and dies at once. */
  function bar(midi: number, t: number, vel: number, dur = 0.55) {
    const f = mtof(midi);
    tone(f, t, dur, vel);
    tone(f * 4, t, 0.09, vel * 0.22);
    tone(f * 2, t, dur * 0.4, vel * 0.12, 'triangle');
  }

  function play(kind: Cue, n: number | undefined, t: number) {
    switch (kind) {
      case 'tap':
        if (n === undefined) { tone(880, t, 0.05, 0.07); break; }
        bar(noteOf(n), t, 0.11, 0.16); break;
      case 'pick': tone(330, t, 0.11, 0.13, 'sine', { to: 560 }); break;
      case 'merge': { const m = noteOf(n ?? 5); bar(m - 12, t, 0.1, 0.3); bar(m, t + 0.05, 0.26, 0.7); break; }
      case 'gold': [72, 76, 79, 84].forEach((m, i) => bar(m, t + i * 0.07, 0.19, 1.1)); tone(mtof(96), t + 0.3, 0.6, 0.035); tone(mtof(91), t + 0.36, 0.6, 0.03); break;
      case 'refuse': bar(55, t, 0.2, 0.22); bar(52, t + 0.14, 0.2, 0.3); break;
      case 'munch': [0, 0.13, 0.26].forEach((d, i) => { hiss(t + d, 0.07, 0.16, 1500 - i * 200, 1.2, 600); tone(190 - i * 14, t + d, 0.08, 0.12, 'sine', { to: 120 }); }); bar(79, t + 0.42, 0.14, 0.5); break;
      case 'cut': hiss(t, 0.035, 0.16, 4200, 3); hiss(t + 0.09, 0.05, 0.18, 3200, 3); bar(84, t + 0.1, 0.1, 0.25); break;
      // One drop of rain: a short slide down, and the plop.
      case 'drop': tone(1250, t, 0.16, 0.12, 'sine', { to: 420 }); tone(300, t + 0.17, 0.09, 0.14, 'sine', { to: 520 }); break;
      case 'undo': tone(mtof(76), t, 0.13, 0.11, 'sine', { to: mtof(67) }); break;
      case 'win': [60, 64, 67, 72, 76, 79].forEach((m, i) => bar(m, t + i * 0.085, 0.18 + i * 0.012, 0.8)); [72, 76, 79, 84].forEach(m => bar(m, t + 0.6, 0.15, 1.5)); break;
      case 'star': bar(88, t, 0.2, 0.7); bar(91, t + 0.08, 0.16, 0.9); tone(mtof(100), t + 0.08, 0.5, 0.03); break;
      case 'sticker': tone(260, t, 0.09, 0.16, 'sine', { to: 700 }); bar(84, t + 0.09, 0.18, 0.6); bar(88, t + 0.17, 0.16, 0.8); break;
      case 'point': bar(76, t, 0.2, 0.3); bar(83, t + 0.09, 0.2, 0.6); break;
      case 'countdown': bar(67, t, 0.24, 0.3); break;
      case 'go': [72, 79, 84].forEach(m => bar(m, t, 0.17, 0.8)); break;
      // A soft "hmm?": two low bars falling a step, quieter than a refusal.
      case 'stuck': bar(64, t, 0.1, 0.4); bar(60, t + 0.2, 0.1, 0.6); break;
    }
  }

  const clips = createClipVoice('en', {
    muted,
    // the arcade's music steps back while a line is spoken
    onSound: ms => services.music?.duck(ms > 0 ? ms + 120 : 0),
    onSay: line => voiceLog()?.said.push({ ...line, at: typeof performance !== 'undefined' ? performance.now() : Date.now() })
  });
  const saidAt = new Map<ReactionKey, number>();

  return {
    cue(kind, n) {
      if (muted()) { this.stop(); return; }
      const c = ensure();
      if (!c) { const f = FALLBACK[kind]; if (f && n === undefined || f && kind === 'merge') services.sound.play(f as Shared); return; }
      try { play(kind, n, c.currentTime + 0.005); } catch { /* a failed note is not worth breaking a move */ }
    },
    say(text, lang) {
      if (!voiceOn || muted() || !text) return;
      clips.setLang(lang);
      const key = keyForText(text, lang, LEVELS);
      if (key) clips.say(key);
    },
    sayMerge(a, b, lang) { if (voiceOn) { clips.setLang(lang); clips.sayMerge(a, b); } },
    sayNumber(n, lang) { if (voiceOn) { clips.setLang(lang); clips.sayNumber(n); } },
    preload(keys, lang) {
      if (!voiceOn || muted() || !keys.length) return;
      clips.setLang(lang);
      voiceLog()?.preloaded.push(...keys.map(key => `${lang}/${key}`));
      void clips.preload(keys);
    },
    react(key, lang, queue = false) {
      if (!voiceOn || muted()) return;
      clips.setLang(lang);
      const gap = GAPS[key], now = Date.now(), last = saidAt.get(key);
      if (gap && last !== undefined && now - last < gap && now >= last) return;
      const speaking = clips.speaking;
      saidAt.set(key, now);
      clips.say(key, { queue: queue || (speaking !== null && isSentence(speaking)) });
    },
    setVoice(on) { voiceOn = on; clips.setEnabled(on); },
    stop() { clips.stop(); }
  };
}
