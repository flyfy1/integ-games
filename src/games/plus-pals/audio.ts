import type { GameServices } from '../../core/game-types';
import type { Cue, Lang } from './types';

/**
 * Plus Pals sound. Cues are synthesised with WebAudio: a soft marimba (a sine with a short bright partial on top),
 * so nothing is harsh for small ears. A merge plays the note of its sum, so bigger numbers sound higher, and a ten
 * gets a small chord. The voice uses the browser's speechSynthesis and is silent where that is missing.
 * Every sound honours the arcade mute, the voice included: a muted arcade never speaks, and muting it while a line
 * is being spoken cuts the line at the next cue. Without WebAudio (tests, old browsers) the arcade's shared cues stand in.
 */
export type PalsAudio = {
  /** `n` is optional: the sum for 'merge' (sets the pitch), the count so far for a counting 'tap'. */
  cue(kind: Cue, n?: number): void;
  /** Speak a short line (speechSynthesis). No-op when voice is off or unsupported. Cancels the line before it. */
  say(text: string, lang: Lang): void;
  /** "3 plus 2 is 5" / "3 加 2 等于 5". */
  sayMerge(a: number, b: number, lang: Lang): void;
  sayNumber(n: number, lang: Lang): void;
  setVoice(on: boolean): void;
  stop(): void;
};

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
/** The note of a number: up the C major scale from middle C, so 1 is C4, 8 is C5 and 20 is A6. */
export const noteOf = (n: number) => { const k = Math.max(1, Math.min(24, Math.round(n))) - 1; return 60 + 12 * Math.floor(k / 7) + MAJOR[k % 7]; };

export const mergeLine = (a: number, b: number, lang: Lang) => (lang === 'zh' ? `${a} 加 ${b} 等于 ${a + b}` : `${a} plus ${b} is ${a + b}`);

type Shared = Parameters<GameServices['sound']['play']>[0];
const FALLBACK: Partial<Record<Cue, Shared>> = { merge: 'merge', gold: 'collect', win: 'success', refuse: 'fail', munch: 'collect', pick: 'tap', tap: 'tap', cut: 'tap', undo: 'tap', star: 'collect', sticker: 'collect', point: 'collect', countdown: 'tap', go: 'success' };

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

  function speak(text: string, lang: Lang) {
    if (!voiceOn || muted() || !text) return;
    try {
      const synth = (globalThis as { speechSynthesis?: SpeechSynthesis }).speechSynthesis;
      const Utter = (globalThis as { SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance }).SpeechSynthesisUtterance;
      if (!synth || !Utter) return;
      synth.cancel();
      const u = new Utter(text);
      u.lang = lang === 'zh' ? 'zh-CN' : 'en-US';
      const voices = synth.getVoices?.() ?? [];
      const wanted = lang === 'zh' ? ['zh-cn', 'cmn', 'zh-tw', 'zh'] : ['en-us', 'en-gb', 'en'];
      let best: SpeechSynthesisVoice | undefined;
      for (const w of wanted) {
        const hits = voices.filter(v => v.lang.toLowerCase().replace('_', '-').startsWith(w));
        best = hits.find(v => v.localService) ?? hits[0];
        if (best) break;
      }
      if (best) { u.voice = best; u.lang = best.lang; }
      u.rate = 0.85; u.pitch = 1.1; u.volume = 1;
      synth.speak(u);
    } catch { /* no voice here: the game plays the same without it */ }
  }

  return {
    cue(kind, n) {
      if (muted()) { this.stop(); return; }
      const c = ensure();
      if (!c) { const f = FALLBACK[kind]; if (f && n === undefined || f && kind === 'merge') services.sound.play(f as Shared); return; }
      try { play(kind, n, c.currentTime + 0.005); } catch { /* a failed note is not worth breaking a move */ }
    },
    say: speak,
    sayMerge(a, b, lang) { speak(mergeLine(a, b, lang), lang); },
    sayNumber(n, lang) { speak(String(n), lang); },
    setVoice(on) { voiceOn = on; if (!on) this.stop(); },
    stop() { try { (globalThis as { speechSynthesis?: SpeechSynthesis }).speechSynthesis?.cancel(); } catch { /* unsupported */ } }
  };
}
