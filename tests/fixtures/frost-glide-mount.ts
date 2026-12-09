import { vi } from 'vitest';
import type { GameServices, GameStorage } from '../../src/core/game-types';
import frostGlide from '../../src/games/frost-glide';
import type { StatsExport } from '../../src/games/frost-glide/stats';

export function storage(): GameStorage & { values: Map<string, unknown> } {
  const values = new Map<string, unknown>();
  // Like the arcade's storage, values go through JSON: what the game reads back is never the object it wrote.
  return { values, get: <T>(k: string, f: T) => (values.has(k) ? (JSON.parse(JSON.stringify(values.get(k))) as T) : f), set: (k, v) => void values.set(k, JSON.parse(JSON.stringify(v))), remove: (k) => void values.delete(k) };
}
export function services(store = storage(), reduced = true): GameServices {
  return { storage: store, sound: { muted: true, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() }, random: () => 0.5, reportScore: vi.fn(), reportComplete: vi.fn(), reportEnd: vi.fn(), track: vi.fn(), isReducedMotion: reduced };
}
export type Handle = {
  level: number; total: number; code: string; open: number[]; chapters: number[]; moves: number; won: boolean;
  state: { x: number; y: number; m: number; g: number };
  start(n: number): void; adhoc(rows: string[]): void; solution(): string; stats(): StatsExport; screen: string;
};
export const KEY = { U: 'ArrowUp', D: 'ArrowDown', L: 'ArrowLeft', R: 'ArrowRight' } as const;

/** Mounts the game in a fresh host. Call `restore()` (or let afterEach do it) to put requestAnimationFrame back. */
const raf = globalThis.requestAnimationFrame;
const live: { destroy(): void }[] = [];
export function restore() {
  // Every game still mounted is destroyed, so no win-card timer outlives its test.
  for (const ctl of live.splice(0)) { try { ctl.destroy(); } catch { /* already gone */ } }
  globalThis.requestAnimationFrame = raf; document.body.replaceChildren(); vi.useRealTimers(); vi.restoreAllMocks();
}
export function mount(store = storage(), reduced = true) {
  globalThis.requestAnimationFrame = (() => 1) as typeof requestAnimationFrame;
  const host = document.createElement('div'); document.body.append(host);
  const svc = services(store, reduced);
  const ctl = frostGlide.mount(host, svc);
  live.push(ctl);
  const root = host.querySelector<HTMLElement>('[data-frost-glide]')!;
  const fg = (root as unknown as { __fg: Handle }).__fg;
  const key = (k: string) => root.querySelector('canvas')!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  /** Plays the solver's shortest solution of the level on screen. */
  const solveIt = () => { for (const d of fg.solution()) key(KEY[d as keyof typeof KEY]); };
  const q = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel);
  const all = <T extends HTMLElement = HTMLElement>(sel: string) => [...root.querySelectorAll<T>(sel)];
  const saved = () => store.values.get('save') as { best: Record<string, number>; last?: string; stats?: Record<string, Record<string, unknown>> };
  return { host, root, fg, key, solveIt, q, all, ctl, svc, store, saved };
}
