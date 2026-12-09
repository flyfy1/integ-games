import type { GameServices } from '../../core/game-types';

/**
 * Frost Glide sound: short synthesised WebAudio blips, the same recipes as the prototype (a rising glide whose
 * length follows the slide, a soft thud at the wall, a climbing chime per star shard, a two-note click for a switch,
 * a small arpeggio when the light gate opens and a longer one for a clear).
 * The context starts inside a user gesture, honours the arcade mute on every sound, and suspends on pause.
 * Without WebAudio (tests, old browsers) the arcade's shared cues stand in.
 */
export type Audio = ReturnType<typeof createAudio>;
export type Cue = 'bump' | 'nope' | 'switch' | 'open' | 'win' | 'undo' | 'tap' | 'stuck';
const SHARD_NOTES = [784, 880, 988, 1175, 1319];

export function createAudio(services: GameServices) {
  let ctx: AudioContext | null = null, master: GainNode | null = null;
  let paused = false, disposed = false, failed = false;

  function ensure(): AudioContext | null {
    if (disposed || failed) return null;
    if (ctx) { if (ctx.state === 'suspended' && !paused) void ctx.resume().catch(() => {}); return ctx; }
    const Ctor = typeof window !== 'undefined' ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) : undefined;
    if (!Ctor) { failed = true; return null; }
    try {
      ctx = new Ctor();
      master = ctx.createGain(); master.gain.value = services.sound.muted ? 0 : 1;
      master.connect(ctx.destination);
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
  const fallback: Partial<Record<Cue | 'slide' | 'shard', Parameters<GameServices['sound']['play']>[0]>> = { slide: 'move', bump: 'tap', shard: 'collect', switch: 'tap', open: 'upgrade', win: 'success', stuck: 'fail', tap: 'tap' };
  const shared = (kind: Cue | 'slide' | 'shard') => { const f = fallback[kind]; if (f && failed && !muted() && !paused) services.sound.play(f); };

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
        case 'win': [523, 659, 784, 1047, 1319].forEach((f, i) => tone(c, f, 0.35, 'triangle', 0.11, null, i * 0.09)); break;
        case 'undo': tone(c, 420, 0.08, 'sine', 0.06, 300); break;
        case 'tap': tone(c, 880, 0.04, 'sine', 0.04); break;
        case 'stuck': tone(c, 294, 0.3, 'triangle', 0.07); tone(c, 277, 0.4, 'triangle', 0.06, null, 0.14); break;
      }
    },
    pause() { paused = true; if (ctx && ctx.state === 'running') void ctx.suspend().catch(() => {}); },
    resume() { paused = false; if (ctx && ctx.state === 'suspended') void ctx.resume().catch(() => {}); },
    dispose() { disposed = true; if (ctx) void ctx.close().catch(() => {}); ctx = null; },
    get backend() { return ctx ? 'webaudio' : failed ? 'shared' : 'idle'; }
  };
}
