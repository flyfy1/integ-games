import type { BotLevel } from './bot';
import type { Tier } from './generate';

/**
 * Versus pictures: the three robots, the three plants that stand for the difficulty tiers, the crown, and the small
 * pictograms on the setup screen. Inline SVG strings like art.ts, original drawings, nothing touches the DOM.
 */
const INK = '#43324f';
const ROBOT_TONE: Record<BotLevel, { body: string; dark: string; light: string; lamp: string }> = {
  easy: { body: '#b8c0ff', dark: '#6c74d9', light: '#e4e7ff', lamp: '#ffd24d' },
  normal: { body: '#7fe3c4', dark: '#2a9d7c', light: '#d3f7ea', lamp: '#ff7d9c' },
  hard: { body: '#ffb866', dark: '#e07a1c', light: '#ffe4c2', lamp: '#63d0ff' }
};
export type RobotMood = 'idle' | 'sleep' | 'cheer' | 'oh';

/** A robot's face. `easy` is the sleepy one, `normal` the steady one, `hard` the quick one. */
export function robotSvg(level: BotLevel, mood: RobotMood = 'idle'): string {
  const t = ROBOT_TONE[level];
  const sleepy = mood === 'sleep' || (level === 'easy' && mood === 'idle');
  const antenna = level === 'hard'
    ? `<path d="M63 6 52 20h9l-5 12 15-17h-9z" fill="${t.lamp}" stroke="${t.dark}" stroke-width="2.2" stroke-linejoin="round"/>`
    : level === 'easy'
      ? `<path d="M60 32C60 20 66 16 76 17" fill="none" stroke="${t.dark}" stroke-width="3.4" stroke-linecap="round"/><circle cx="79" cy="18" r="6" fill="${t.lamp}" stroke="${t.dark}" stroke-width="2.2"/>`
      : `<path d="M60 32V17" stroke="${t.dark}" stroke-width="3.4" stroke-linecap="round"/><circle cx="60" cy="12" r="6.5" fill="${t.lamp}" stroke="${t.dark}" stroke-width="2.2"/>`;
  const eye = (cx: number) => {
    if (mood === 'cheer') return `<path d="M${cx - 9} 66Q${cx} 54 ${cx + 9} 66" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>`;
    if (mood === 'sleep') return `<path d="M${cx - 9} 62Q${cx} 70 ${cx + 9} 62" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>`;
    const lid = sleepy ? `<path d="M${cx - 11} 62a11 11 0 0 1 22 0z" fill="${t.body}" stroke="${t.dark}" stroke-width="2"/>`
      : level === 'hard' ? `<path d="M${cx - 12} ${cx < 60 ? 50 : 56}L${cx + 12} ${cx < 60 ? 56 : 50}L${cx + 12} 48L${cx - 12} 48Z" fill="${t.body}"/>` : '';
    return `<circle cx="${cx}" cy="62" r="10.500" fill="#fff" stroke="${t.dark}" stroke-width="2.2"/><circle class="pp-pupil" cx="${cx}" cy="${sleepy ? 66 : 63}" r="${mood === 'oh' ? 3.6 : 4.8}" fill="${INK}"/><circle cx="${cx + 1.6}" cy="${sleepy ? 64.4 : 61.2}" r="1.500" fill="#fff"/>${lid}`;
  };
  const mouth = mood === 'cheer' ? `<path d="M47 82Q60 97 73 82Z" fill="${INK}"/><path d="M53 88Q60 93 67 88Q60 91 53 88Z" fill="#ff8fab"/>`
    : mood === 'sleep' || mood === 'oh' ? `<ellipse cx="60" cy="86" rx="5" ry="${mood === 'oh' ? 6 : 4}" fill="${INK}"/>`
      : level === 'hard' ? `<path d="M46 83Q60 93 74 83" fill="none" stroke="${INK}" stroke-width="3.6" stroke-linecap="round"/>`
        : `<rect x="46" y="80" width="28" height="10" rx="5" fill="#fff" stroke="${INK}" stroke-width="2.6"/><path d="M55 80v10M65 80v10" stroke="${INK}" stroke-width="2"/>`;
  return `<svg class="ppv-robot-svg" viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" data-robot="${level}" data-mood="${mood}" aria-hidden="true">`
    + `<ellipse cx="60" cy="110" rx="34" ry="5" fill="#3c2850" fill-opacity=".13"/>${antenna}`
    + `<rect x="8" y="54" width="14" height="24" rx="6" fill="${t.dark}"/><rect x="98" y="54" width="14" height="24" rx="6" fill="${t.dark}"/>`
    + `<rect x="17" y="30" width="86" height="76" rx="26" fill="${t.body}" stroke="${t.dark}" stroke-width="2.6"/>`
    + `<rect x="27" y="42" width="66" height="54" rx="18" fill="${t.light}"/>`
    + `<ellipse cx="38" cy="39" rx="10" ry="4" fill="#fff" fill-opacity=".45" transform="rotate(-18 38 39)"/>`
    + eye(44) + eye(76) + mouth
    + (mood === 'sleep' ? `<g fill="${t.dark}" font-family="ui-rounded,system-ui,sans-serif" font-weight="800"><text x="94" y="30" font-size="15">z</text><text x="105" y="18" font-size="11">z</text></g>` : '')
    + `<circle cx="33" cy="80" r="4.500" fill="#ff5d8a" fill-opacity=".35"/><circle cx="87" cy="80" r="4.500" fill="#ff5d8a" fill-opacity=".35"/></svg>`;
}

/** Small, medium and big plant: the difficulty tiers as a picture. */
export function plantSvg(tier: Tier): string {
  const pot = `<path d="M17 37h14l-2 9H19z" fill="#e8955a" stroke="#b86a35" stroke-width="1.600" stroke-linejoin="round"/><rect x="15" y="34" width="18" height="4.500" rx="2" fill="#f2a971" stroke="#b86a35" stroke-width="1.600"/>`;
  const leaf = (d: string) => `<path d="${d}" fill="#69c94b" stroke="#3f9a2a" stroke-width="1.600" stroke-linejoin="round"/>`;
  const stem = (d: string, w = 2.4) => `<path d="${d}" fill="none" stroke="#3f9a2a" stroke-width="${w}" stroke-linecap="round"/>`;
  const plant = tier === 'sprout'
    ? stem('M24 34V27') + leaf('M24 28C24 23 20 21 16 21C16 26 20 28 24 28Z') + leaf('M24 27C24 22 28 20 32 20C32 25 28 27 24 27Z')
    : tier === 'sapling'
      ? stem('M24 34V17') + leaf('M24 30C24 25 19 23 14 24C15 29 19 31 24 30Z') + leaf('M24 25C24 20 29 18 34 19C33 24 29 26 24 25Z') + leaf('M24 19C20 17 19 12 22 8C26 11 27 15 24 19Z')
      : `<path d="M24 34V22" stroke="#9a6234" stroke-width="4.200" stroke-linecap="round"/><path d="M24 26c-9 2-16-3-15-10 0-5 4-8 8-7 1-5 12-6 14 0 5-1 9 3 8 8 0 7-7 11-15 9z" fill="#57b947" stroke="#3f9a2a" stroke-width="1.600" stroke-linejoin="round"/><circle cx="17" cy="15" r="2" fill="#ff7d9c"/><circle cx="30" cy="13" r="2" fill="#ffd24d"/><circle cx="25" cy="20" r="2" fill="#ff7d9c"/>`;
  return `<svg class="ppv-plant" viewBox="6 2 36 46" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${plant}${pot}</svg>`;
}

export const CROWN = `<svg class="ppv-crown" viewBox="0 0 64 40" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M6 34 3 10l15 11L32 4l14 17 15-11-3 24z" fill="#ffd24d" stroke="#e2940c" stroke-width="3" stroke-linejoin="round"/><circle cx="32" cy="26" r="4" fill="#ff7d9c"/><circle cx="17" cy="28" r="2.600" fill="#70dcc8"/><circle cx="47" cy="28" r="2.600" fill="#70dcc8"/><circle cx="3" cy="10" r="3" fill="#fff3b0" stroke="#e2940c" stroke-width="2"/><circle cx="32" cy="4" r="3" fill="#fff3b0" stroke="#e2940c" stroke-width="2"/><circle cx="61" cy="10" r="3" fill="#fff3b0" stroke="#e2940c" stroke-width="2"/></svg>`;

export const STAR = `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="m12 2.600 2.800 5.800 6.300.9-4.600 4.400 1.100 6.300L12 17l-5.600 3 1.100-6.300L2.900 9.300l6.300-.9z" fill="currentColor"/></svg>`;

const P0 = '#ff7aa2', P1 = '#4dabf7';
const head = (cx: number, cy: number, k: string, flip = false) => `<g transform="translate(${cx} ${cy})${flip ? ' rotate(180)' : ''}"><circle r="7" fill="${k}"/><circle cx="-2.500" cy="-1" r="1.300" fill="#fff"/><circle cx="2.500" cy="-1" r="1.300" fill="#fff"/><path d="M-2.500 2.800Q0 5 2.500 2.800" fill="none" stroke="#fff" stroke-width="1.300" stroke-linecap="round"/></g>`;
const tablet = (x: number, y: number, w: number, h: number) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="#fff" stroke="${INK}" stroke-width="2.600"/>`;
/** Pictograms: a mode each, and the two ways to sit. */
export const PICTO = {
  race: `<svg viewBox="0 0 72 48" aria-hidden="true">${tablet(14, 4, 44, 40)}<path d="M14 24h44" stroke="${INK}" stroke-width="2" stroke-dasharray="4 3"/><circle cx="28" cy="14" r="4.500" fill="${P1}"/><circle cx="42" cy="14" r="4.500" fill="${P1}" opacity=".55"/><circle cx="28" cy="34" r="4.500" fill="${P0}"/><circle cx="42" cy="34" r="4.500" fill="${P0}" opacity=".55"/><path d="M62 30l5-6-5-6M10 18l-5 6 5 6" fill="none" stroke="#ffb400" stroke-width="2.600" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  turns: `<svg viewBox="0 0 72 48" aria-hidden="true">${tablet(14, 4, 44, 40)}<circle cx="27" cy="24" r="5" fill="${P0}"/><circle cx="45" cy="24" r="5" fill="${P1}"/><path d="M27 15c5-6 13-6 18 0M45 33c-5 6-13 6-18 0" fill="none" stroke="${INK}" stroke-width="2.200" stroke-linecap="round"/><path d="M42 11l3.600 4.200-5.300.8M30 37l-3.600-4.200 5.300-.8" fill="none" stroke="${INK}" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  facing: `<svg viewBox="0 0 56 56" aria-hidden="true">${tablet(10, 16, 36, 24)}<path d="M10 28h36" stroke="${INK}" stroke-width="1.600" stroke-dasharray="3 3"/>${head(28, 8, P1, true)}${head(28, 48, P0)}</svg>`,
  side: `<svg viewBox="0 0 56 56" aria-hidden="true">${tablet(6, 6, 44, 28)}<path d="M28 6v28" stroke="${INK}" stroke-width="1.600" stroke-dasharray="3 3"/>${head(17, 45, P0)}${head(39, 45, P1)}</svg>`,
  pause: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5.500" y="4.500" width="4.600" height="15" rx="2" fill="currentColor"/><rect x="13.900" y="4.500" width="4.600" height="15" rx="2" fill="currentColor"/></svg>`,
  left: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="3.400" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  right: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="3.400" stroke-linecap="round" stroke-linejoin="round"/></svg>`
} as const;
