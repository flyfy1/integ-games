import type { Icon } from './level-data';

/** Small lesson pictures (inline SVG, 48 x 48): one per idea, shown beside the level's tip. */
const ORB = (x: number, y: number) => `<circle cx="${x}" cy="${y}" r="8" fill="#8fe9ff"/><circle cx="${x - 2.4}" cy="${y - 2.8}" r="3" fill="#fff" opacity=".8"/><ellipse cx="${x - 2.6}" cy="${y}" rx="1" ry="1.7" fill="#0b2540"/><ellipse cx="${x + 2.6}" cy="${y}" rx="1" ry="1.7" fill="#0b2540"/>`;
const BLOCK = (x: number, y: number) => `<rect x="${x}" y="${y}" width="13" height="13" rx="3" fill="#4a69a6"/><rect x="${x + 2}" y="${y + 1.5}" width="9" height="2.4" rx="1.2" fill="#fff" opacity=".25"/>`;
const GEM = (x: number, y: number, s = 1) => `<path d="M${x} ${y - 8 * s}l${5.6 * s} ${8 * s}-${5.6 * s} ${8 * s}-${5.6 * s}-${8 * s}z" fill="#7df9d0"/><path d="M${x} ${y - 8 * s}l${5.6 * s} ${8 * s}H${x}z" fill="#fff" opacity=".6"/>`;
const RINGS = (c: string) => `<g fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round"><path d="M24 12a12 12 0 0 1 10.4 18"/><path d="M17 30a8 8 0 0 1 7-14" opacity=".8"/><path d="M27 27.5a4 4 0 0 1-6.5-2" opacity=".6"/></g>`;
const SWITCH = '<g fill="none" stroke-width="3.4" stroke-linecap="round"><path d="M19 14.5a11 11 0 0 0 0 19" stroke="#ffb347"/><path d="M29 14.5a11 11 0 0 1 0 19" stroke="#b58cff"/></g><circle cx="24" cy="24" r="4" fill="#ff7eb6"/>';
const GATE = (x: number, c: string, open: boolean) => (open
  ? `<rect x="${x}" y="15" width="18" height="18" rx="4" fill="none" stroke="${c}" stroke-width="1.6" stroke-dasharray="3 2.6"/>`
  : `<rect x="${x}" y="15" width="18" height="18" rx="4" fill="${c}"/><path d="M${x + 5.5} 20.5l7 7m0-7l-7 7" stroke="#0a1024" stroke-width="2" stroke-linecap="round" opacity=".5"/>`);
const TRAIL = (x1: number, x2: number, y: number) => `<path d="M${x1} ${y}H${x2}" stroke="#8fe9ff" stroke-width="3" stroke-linecap="round" stroke-dasharray="1 6" opacity=".7"/>`;

const ICONS: Record<Icon, string> = {
  slide: TRAIL(6, 20, 24) + ORB(26, 24) + BLOCK(34, 17.5),
  brake: BLOCK(17.5, 4) + ORB(24, 26) + '<path d="M24 44v-7" stroke="#8fe9ff" stroke-width="3" stroke-linecap="round" stroke-dasharray="1 5" opacity=".7"/>',
  exit: RINGS('#ffd66b') + '<path d="M6 24h8m-3.5-3.5L14 24l-3.5 3.5" fill="none" stroke="#cfe9ff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  gem: GEM(24, 24, 1.5),
  hint: '<path d="M30 24L18 14l3.5 10L18 34z" fill="#ffd66b"/>' + '<circle cx="10" cy="24" r="4" fill="#8fe9ff" opacity=".7"/>',
  switch: SWITCH,
  gate: GATE(5, '#ffb347', false) + GATE(25, '#b58cff', true),
  aurora: '<g fill="none" stroke-linecap="round" stroke-width="3"><path d="M6 32c8-16 14-4 20-14s10-6 16-8" stroke="#7df9d0"/><path d="M6 39c9-13 15-3 21-11s9-5 15-7" stroke="#b58cff" opacity=".85"/></g>' + GEM(13, 14, 0.55)
};

export const iconSvg = (icon: Icon) => `<svg viewBox="0 0 48 48" width="40" height="40" aria-hidden="true">${ICONS[icon] ?? ICONS.slide}</svg>`;
