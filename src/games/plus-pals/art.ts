import type { MonsterMood } from './types';

/** PLACEHOLDER art. The board agent replaces this file; the signatures are the contract. */
/** A pal (number dumpling) as an inline SVG string, square viewBox. 10 is drawn gold. */
export function palSvg(value: number, opts: { dots?: boolean; mood?: 'idle' | 'held' | 'sad' } = {}): string {
  void opts;
  return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="54" r="40" fill="${value === 10 ? '#f5c542' : '#ffd9e1'}"/><text x="50" y="66" font-size="38" text-anchor="middle" font-family="sans-serif" font-weight="700">${value}</text></svg>`;
}
/** A monster as an inline SVG string. `seed` picks its body, colour and features: same seed, same monster. `want` is drawn on its sign when given. */
export function monsterSvg(seed: number, mood: MonsterMood = 'hungry', want?: number): string {
  const hue = (seed * 47) % 360;
  return `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" data-mood="${mood}"><rect x="15" y="25" width="90" height="85" rx="30" fill="hsl(${hue} 60% 60%)"/><text x="60" y="80" font-size="40" text-anchor="middle" font-family="sans-serif" font-weight="700">${want ?? ''}</text></svg>`;
}
/** How many distinct monsters the art can draw (sticker book size is min(this, level count)). */
export const MONSTER_COUNT = 40;
