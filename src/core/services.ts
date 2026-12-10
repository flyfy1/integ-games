import type { GameServices, GameSound, GameStorage } from './game-types';
import { trackEvent } from '../analytics';
import { ProgressStore } from './progress-sync';

const VERSION = 'v1';
const keyFor = (scope: string, key: string) => `integ-games:${VERSION}:${scope}:${key}`;

/** The store every game's saves go through: values stay where they always were, each write also gets a stamp. */
export const progressStore = new ProgressStore({ tab: tabId() });
/** One id per browser tab, kept across reloads, so a reloaded page recognises its own "this game is open" mark. */
function tabId(): string {
  const fresh = Math.random().toString(36).slice(2, 10);
  try {
    const kept = sessionStorage.getItem('integ-games:tab');
    if (kept) return kept;
    sessionStorage.setItem('integ-games:tab', fresh);
  } catch { /* no sessionStorage: a new id per page */ }
  return fresh;
}

export function storageFor(scope: string): GameStorage {
  // A game's own storage: same keys and values, plus what account progress needs (src/core/progress-sync.ts).
  if (scope.startsWith('game:')) return progressStore.gameStorage(scope.slice('game:'.length));
  return {
    get<T>(key: string, fallback: T): T {
      try {
        const raw = localStorage.getItem(keyFor(scope, key));
        return raw === null ? fallback : JSON.parse(raw) as T;
      } catch { return fallback; }
    },
    set<T>(key: string, value: T) {
      try { localStorage.setItem(keyFor(scope, key), JSON.stringify(value)); } catch { /* storage is optional */ }
    },
    remove(key: string) { try { localStorage.removeItem(keyFor(scope, key)); } catch { /* storage is optional */ } }
  };
}

class Sound implements GameSound {
  private context: AudioContext | undefined;
  private lastCue = new Map<string, number>();
  private active = new Map<OscillatorNode, GainNode>();
  constructor(private mutedState: boolean, private readonly theme: 'puzzle' | 'arcade' | 'action' | 'calm') {}
  get muted() { return this.mutedState; }
  setMuted(muted: boolean) { this.mutedState = muted; }
  stop() { this.active.forEach((gain, node) => { try { node.stop(); } catch { /* already stopped */ } node.disconnect(); gain.disconnect(); }); this.active.clear(); this.lastCue.clear(); }
  play(kind: 'tap' | 'move' | 'merge' | 'collect' | 'clear' | 'jump' | 'shoot' | 'hit' | 'upgrade' | 'success' | 'fail', afterResume = false) {
    if (this.mutedState) return;
    const Ctor = typeof window !== 'undefined' ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) : (typeof AudioContext !== 'undefined' ? AudioContext : undefined);
    if (!Ctor) return;
    try {
      this.context ??= new Ctor();
      if (this.context.state === 'suspended') {
        if (!afterResume) {
          void this.context.resume().then(() => {
            if (!this.mutedState && this.context?.state === 'running') this.play(kind, true);
          }).catch(() => undefined);
        }
        return;
      }
      const now = this.context.currentTime;
      const previous = this.lastCue.get(kind) ?? -Infinity;
      if (now - previous < (kind === 'move' ? .075 : .045)) return;
      this.lastCue.set(kind, now);
      const oscillator = this.context.createOscillator();
      const gain = this.context.createGain();
      const tones = { tap: 340, move: 190, merge: 520, collect: 610, clear: 680, jump: 430, shoot: 330, hit: 150, upgrade: 720, success: 760, fail: 120 };
      oscillator.frequency.value = tones[kind];
      oscillator.type = this.theme === 'arcade' ? 'square' : this.theme === 'action' ? 'triangle' : 'sine';
      const duration = kind === 'success' || kind === 'fail' ? .18 : .11;
      gain.gain.setValueAtTime(kind === 'move' ? .025 : .05, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
      oscillator.connect(gain).connect(this.context.destination);
      oscillator.onended = () => { this.active.delete(oscillator); oscillator.disconnect(); gain.disconnect(); };
      this.active.set(oscillator, gain); oscillator.start(); oscillator.stop(now + duration);
    } catch { /* Audio activation can be unavailable; gameplay remains intact. */ }
  }
}

export type ShellServices = {
  createGameServices(slug: string, callbacks: { score(score: number): void; complete(progress?: number): void; end?: GameServices['reportEnd']; reset?(): void }): GameServices;
  getMuted(): boolean;
  setMuted(value: boolean): void;
  stopActiveSound(): void;
  bestScore(slug: string): number;
  recordRecent(slug: string): void;
  recentlyPlayed(): string[];
};

/** `music`: the shell's player, so a speaking game can duck it (`services.music.duck`). */
export function createShellServices(options: { music?: { duck(ms: number): void } } = {}): ShellServices {
  const shellStorage = storageFor('shell');
  let muted = shellStorage.get('muted', false);
  let activeSound: GameSound | undefined;
  return {
    createGameServices(slug, callbacks) {
      const gameStorage = storageFor(`game:${slug}`);
      const sound = new Sound(muted, soundTheme(slug));
      activeSound = sound;
      return {
        storage: gameStorage,
        sound,
        random: seededRandom(gameStorage.get('seed', Math.floor(Math.random() * 2 ** 31))),
        reportScore(score) {
          const best = Math.max(shellStorage.get(`best:${slug}`, 0), Math.round(score));
          shellStorage.set(`best:${slug}`, best);
          callbacks.score(score);
        },
        reportComplete: callbacks.complete,
        reportEnd: callbacks.end,
        resetProgress: callbacks.reset,
        music: options.music ? { duck: (ms) => options.music?.duck(ms) } : undefined,
        track(name, params) { trackEvent(name, { ...params, slug }); },
        isReducedMotion: globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
      };
    },
    getMuted: () => muted,
    setMuted(value) { muted = value; activeSound?.setMuted(value); if (value) activeSound?.stop(); shellStorage.set('muted', value); },
    stopActiveSound() { activeSound?.stop(); },
    bestScore: (slug) => shellStorage.get(`best:${slug}`, 0),
    recordRecent(slug) {
      const recent = shellStorage.get<string[]>('recent', []).filter((item) => item !== slug);
      shellStorage.set('recent', [slug, ...recent].slice(0, 6));
    },
    recentlyPlayed: () => shellStorage.get<string[]>('recent', [])
  };
}

function soundTheme(slug: string): 'puzzle' | 'arcade' | 'action' | 'calm' {
  if (['mines', 'solitaire', 'sudoku', 'word-grid', 'memory'].includes(slug)) return 'calm';
  if (['invaders', 'runner', 'platformer', 'arena', 'flap'].includes(slug)) return 'action';
  if (['block-drop', 'stack', 'breakout', 'drive', 'knife'].includes(slug)) return 'arcade';
  return 'puzzle';
}

export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}
