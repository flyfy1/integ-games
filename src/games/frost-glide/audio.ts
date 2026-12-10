import type { GameServices } from '../../core/game-types';

/**
 * Frost Glide sound: short synthesised WebAudio blips, the same recipes as the prototype (a rising glide whose
 * length follows the slide, a soft thud at the wall, a climbing chime per star shard, a two-note click for a switch,
 * a small arpeggio when the light gate opens).
 * Clears are celebrated on a fuller voice (two detuned oscillators with an echo): a rising arpeggio into a held chord
 * for a clear, the same with a sparkle on top for a clear at par, a fanfare with drum and shimmer when a chapter is
 * finished, and a longer one with a second cadence when the whole set is.
 * The context starts inside a user gesture, honours the arcade mute on every sound, and suspends on pause.
 * Without WebAudio (tests, old browsers) the arcade's shared cues stand in.
 */
export type Audio = ReturnType<typeof createAudio>;
export type Cue = 'bump' | 'nope' | 'switch' | 'open' | 'undo' | 'tap' | 'stuck';
/** How big the moment is: a clear, a clear at par, a finished chapter, the finished set. */
export type Cheer = 'clear' | 'perfect' | 'chapter' | 'finale';
/** Seconds each celebration lasts, for the shell to time its card. */
export const CHEER_SECONDS: Record<Cheer, number> = { clear: 1.3, perfect: 1.6, chapter: 3.6, finale: 6.2 };
const SHARD_NOTES = [784, 880, 988, 1175, 1319];

export function createAudio(services: GameServices) {
  let ctx: AudioContext | null = null, master: GainNode | null = null, echo: GainNode | null = null;
  let paused = false, disposed = false, failed = false;

  function ensure(): AudioContext | null {
    if (disposed || failed) return null;
    if (ctx) { if (ctx.state === 'suspended' && !paused) void ctx.resume().catch(() => {}); return ctx; }
    const Ctor = typeof window !== 'undefined' ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) : undefined;
    if (!Ctor) { failed = true; return null; }
    try {
      ctx = new Ctor();
      master = ctx.createGain(); master.gain.value = services.sound.muted ? 0 : 1;
      // A gentle limiter after the master gain: the big celebration chords stack many voices.
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -14; limiter.knee.value = 10; limiter.ratio.value = 8; limiter.attack.value = 0.003; limiter.release.value = 0.2;
      master.connect(limiter); limiter.connect(ctx.destination);
      // A quiet feedback echo that the celebration voices also feed.
      const delay = ctx.createDelay(1), feedback = ctx.createGain(), wet = ctx.createGain();
      delay.delayTime.value = 0.24; feedback.gain.value = 0.3; wet.gain.value = 0.26;
      echo = ctx.createGain(); echo.connect(delay); delay.connect(feedback); feedback.connect(delay); delay.connect(wet); wet.connect(master);
      return ctx;
    } catch { failed = true; ctx = null; return null; }
  }
  const muted = () => services.sound.muted;
  function syncMute() { if (master && ctx) master.gain.setTargetAtTime(muted() ? 0 : 1, ctx.currentTime, 0.02); }
  function ready() { if (paused || muted()) { syncMute(); return null; } const c = ensure(); if (c) syncMute(); return c; }

  function tone(c: AudioContext, freq: number, dur: number, type: OscillatorType = 'sine', vol = 0.12, to: number | null = null, delay = 0) {
    if (!master) return;
    const t = c.currentTime + delay, osc = c.createOscillator(), g = c.createGain();
    osc.type = type; osc.frequency.setValueAtTime(freq, t);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g); g.connect(master);
    osc.start(t); osc.stop(t + dur + 0.02);
    osc.onended = () => { osc.disconnect(); g.disconnect(); };
  }
  /** A celebration note: two slightly detuned oscillators, a soft attack, a long tail, and a send to the echo. `bright` (sawtooth) notes are low-passed into a brass-like tone. */
  function voice(c: AudioContext, freq: number, delay: number, dur: number, vol: number, bright = false) {
    if (!master) return;
    const t = c.currentTime + delay, g = c.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let out: AudioNode = g;
    if (bright) { const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400; lp.Q.value = 0.7; g.connect(lp); out = lp; }
    out.connect(master); if (echo) out.connect(echo);
    const oscs = [-5, 5].map(cents => { const o = c.createOscillator(); o.type = bright ? 'sawtooth' : 'triangle'; o.frequency.setValueAtTime(freq, t); o.detune.value = cents; o.connect(g); o.start(t); o.stop(t + dur + 0.05); return o; });
    oscs[0].onended = () => { oscs.forEach(o => o.disconnect()); g.disconnect(); if (out !== g) out.disconnect(); };
  }
  /** A soft low drum. */
  function drum(c: AudioContext, delay: number, vol = 0.3) {
    if (!master) return;
    const t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(130, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.28);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + 0.46);
    o.onended = () => { o.disconnect(); g.disconnect(); };
  }
  /** A cymbal-like shimmer: high-passed noise that swells and fades. */
  function shimmer(c: AudioContext, delay: number, dur: number, vol = 0.07) {
    if (!master) return;
    const t = c.currentTime + delay, n = Math.floor(c.sampleRate * dur), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    const src = c.createBufferSource(), hp = c.createBiquadFilter(), g = c.createGain();
    src.buffer = buf; hp.type = 'highpass'; hp.frequency.value = 6500;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(hp); hp.connect(g); g.connect(master); if (echo) g.connect(echo);
    src.start(t); src.stop(t + dur);
    src.onended = () => { src.disconnect(); hp.disconnect(); g.disconnect(); };
  }
  const chord = (c: AudioContext, freqs: number[], delay: number, dur: number, vol: number, bright = false) => freqs.forEach(f => voice(c, f, delay, dur, vol, bright));
  // Note frequencies (Hz).
  const G4 = 392, A4 = 440, B4 = 494, C5 = 523.25, D5 = 587.33, E5 = 659.25, F4 = 349.23, G5 = 784, C6 = 1046.5, E6 = 1318.5, G6 = 1568, C7 = 2093;
  const Ab4 = 415.3, Bb4 = 466.16, C4 = 261.63, Eb5 = 622.25, F5 = 698.46, E4 = 329.63;
  /** The fanfare for a finished chapter, starting `at` seconds from now; returns when its last chord starts. */
  function fanfare(c: AudioContext, at: number): number {
    drum(c, at);
    // Three pick-up notes into a held tonic, brass-like.
    [0, 0.17, 0.34].forEach(d => voice(c, G4, at + d, 0.15, 0.085, true));
    chord(c, [C5, E5], at + 0.51, 0.55, 0.075, true); drum(c, at + 0.51, 0.24);
    // IV, V, then home, with a sparkle climbing over the last chord.
    chord(c, [F4, A4, C5], at + 1.08, 0.34, 0.07, true);
    chord(c, [G4, B4, D5], at + 1.42, 0.34, 0.07, true);
    const home = at + 1.78;
    drum(c, home, 0.32); shimmer(c, home - 0.05, 1.5);
    chord(c, [C4, G4, C5, E5, G5], home, 1.7, 0.062, true);
    [C6, E6, G6, C7].forEach((f, i) => voice(c, f, home + 0.1 + i * 0.09, 0.9, 0.06));
    return home;
  }
  const fallback: Partial<Record<Cue | 'slide' | 'shard' | 'win', Parameters<GameServices['sound']['play']>[0]>> = { slide: 'move', bump: 'tap', shard: 'collect', switch: 'tap', open: 'upgrade', win: 'success', stuck: 'fail', tap: 'tap' };
  const shared = (kind: Cue | 'slide' | 'shard' | 'win') => { const f = fallback[kind]; if (f && failed && !muted() && !paused) services.sound.play(f); };

  return {
    unlock() { ensure(); syncMute(); },
    /** The glide: longer and higher the further you slide. */
    slide(tiles: number) { const c = ready(); if (!c) { shared('slide'); return; } tone(c, 520, 0.09 + tiles * 0.025, 'sine', 0.05, 760 + tiles * 40); },
    /** A star shard; `count` is how many you now hold, so the chime climbs. */
    shard(count: number) {
      const c = ready(); if (!c) { shared('shard'); return; }
      const f = SHARD_NOTES[(Math.max(1, count) - 1) % SHARD_NOTES.length];
      tone(c, f, 0.22, 'triangle', 0.12); tone(c, f * 1.5, 0.3, 'sine', 0.08, null, 0.06);
    },
    cue(kind: Cue) {
      const c = ready(); if (!c) { shared(kind); return; }
      switch (kind) {
        case 'bump': tone(c, 150, 0.14, 'triangle', 0.16, 70); break;
        case 'nope': tone(c, 110, 0.08, 'square', 0.05, 90); break;
        case 'switch': tone(c, 330, 0.07, 'square', 0.06); tone(c, 494, 0.1, 'square', 0.06, null, 0.07); break;
        case 'open': [523, 659, 784].forEach((f, i) => tone(c, f, 0.25, 'sine', 0.08, null, 0.16 + i * 0.07)); break;
        case 'undo': tone(c, 420, 0.08, 'sine', 0.06, 300); break;
        case 'tap': tone(c, 880, 0.04, 'sine', 0.04); break;
        case 'stuck': tone(c, 294, 0.3, 'triangle', 0.07); tone(c, 277, 0.4, 'triangle', 0.06, null, 0.14); break;
      }
    },
    /** The sound of a clear, sized to the moment. */
    cheer(kind: Cheer) {
      const c = ready(); if (!c) { shared('win'); return; }
      if (kind === 'clear' || kind === 'perfect') {
        // A rising arpeggio that lands on a held major chord.
        [C5, E5, G5, C6].forEach((f, i) => voice(c, f, i * 0.075, 0.5, 0.1));
        chord(c, [C5, E5, G5, C6], 0.32, kind === 'perfect' ? 1.2 : 0.95, 0.06);
        if (kind === 'perfect') { [E6, G6, C7].forEach((f, i) => voice(c, f, 0.44 + i * 0.08, 0.7, 0.055)); shimmer(c, 0.4, 0.8, 0.04); }
        return;
      }
      const home = fanfare(c, 0);
      if (kind === 'finale') {
        // A second, wider cadence (bVI, bVII, I) and a long last chord.
        const t = home + 1.3;
        chord(c, [Ab4, C5, Eb5], t, 0.42, 0.07, true); drum(c, t, 0.26);
        chord(c, [Bb4, D5, F5], t + 0.44, 0.42, 0.07, true); drum(c, t + 0.44, 0.26);
        const last = t + 0.9;
        drum(c, last, 0.34); shimmer(c, last - 0.05, 2.4, 0.08);
        chord(c, [C4, E4, G4, C5, E5, G5, C6], last, 2.6, 0.05, true);
        [C6, E6, G6, C7, G6, C7].forEach((f, i) => voice(c, f, last + 0.12 + i * 0.1, 1.1, 0.055));
      }
    },
    pause() { paused = true; if (ctx && ctx.state === 'running') void ctx.suspend().catch(() => {}); },
    resume() { paused = false; if (ctx && ctx.state === 'suspended') void ctx.resume().catch(() => {}); },
    dispose() { disposed = true; if (ctx) void ctx.close().catch(() => {}); ctx = null; },
    get backend() { return ctx ? 'webaudio' : failed ? 'shared' : 'idle'; }
  };
}
