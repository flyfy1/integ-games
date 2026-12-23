import type { MonsterMood } from './types';

/**
 * Plus Pals art: every character is an inline SVG string, drawn here from a few numbers, so the board, the sticker
 * book and the menus all show the same pals and monsters. Nothing here touches the DOM. Parts that the board animates
 * carry a class (`pp-eyes` blink, `pp-pupil` look direction, `pp-sign`, `pp-munch`, `pp-dot`); without the board's
 * styles the drawings are simply still.
 */
const FONT = `font-family="ui-rounded,'SF Pro Rounded','Arial Rounded MT Bold','Nunito','PingFang SC',system-ui,sans-serif" font-weight="800"`;
const INK = '#43324f';
const n1 = (v: number) => String(Math.round(v * 10) / 10);

export type PalColor = { body: string; dark: string; light: string };
/** Index = value (1–9). A value always wears the same colour; a ten is gold. */
const PAL_COLORS: readonly PalColor[] = [
  { body: '#d8d5e0', dark: '#8d889c', light: '#f1eff6' },
  { body: '#ffa3b8', dark: '#e2577c', light: '#ffd3dd' },
  { body: '#ffb87d', dark: '#e07a2c', light: '#ffe0c4' },
  { body: '#cfe56e', dark: '#86a81f', light: '#ecf6bd' },
  { body: '#8fe08c', dark: '#3f9f46', light: '#cdf3ca' },
  { body: '#70dcc8', dark: '#22957f', light: '#c4f3ea' },
  { body: '#82cdf7', dark: '#2a86c2', light: '#cdebfd' },
  { body: '#a3b4ff', dark: '#5266d4', light: '#d9e0ff' },
  { body: '#c9a6f8', dark: '#8455cf', light: '#e9dbfd' },
  { body: '#f4a0dc', dark: '#c44aa2', light: '#fbd7f0' }
];
const GOLD: PalColor = { body: '#ffd24d', dark: '#e2940c', light: '#fff0b0' };
export const GOLD_DOT = '#f7a707';

/** The colour of a pal: by value up to 9, gold for 10 and 20, and the ones digit's colour for 11–19. */
export function palColor(value: number): PalColor {
  const v = Math.max(0, Math.floor(value));
  if (v === 10 || v >= 20) return GOLD;
  return PAL_COLORS[v > 10 ? v - 10 : v];
}

export type Dot = { x: number; y: number; r: number; gold: boolean };
/**
 * Where a pal's dots sit, in the pal's 100 × 100 box, in counting order. Up to ten: one ten-frame (top row first).
 * 11–20: a full gold ten-frame on the left and the rest in a second frame on the right.
 */
export function dotLayout(value: number): Dot[] {
  const v = Math.max(0, Math.min(20, Math.floor(value)));
  const out: Dot[] = [];
  if (v <= 10) {
    for (let i = 0; i < v; i += 1) out.push({ x: 30 + (i % 5) * 10, y: i < 5 ? 73.6 : 83.1, r: 4.1, gold: v === 10 });
    return out;
  }
  for (let i = 0; i < v; i += 1) {
    const k = i % 10, right = i >= 10;
    out.push({ x: (right ? 54.5 : 17.5) + (k % 5) * 7, y: k < 5 ? 72 : 79.4, r: 3, gold: !right || v === 20 });
  }
  return out;
}

/** While a number is being counted: the dots that are on, and the one (past ten: the whole ten) that has just come on. */
const litClass = (i: number, value: number, lit: number) => (i >= lit ? '' : i === lit - 1 || (value > 10 && lit === 10) ? ' is-lit is-new' : ' is-lit');

const PAL_BODY = 'M50 9C76 9 94 29 94 56C94 78 86 92 64 92L36 92C14 92 6 78 6 56C6 29 24 9 50 9Z';

/** A pal (number dumpling) as an inline SVG string, square viewBox. 10 is drawn gold. */
export function palSvg(value: number, opts: { dots?: boolean; mood?: 'idle' | 'held' | 'sad'; lit?: number } = {}): string {
  const v = Math.max(0, Math.floor(value));
  const c = palColor(v), mood = opts.mood ?? 'idle', dots = !!opts.dots && v > 0;
  const gold = c === GOLD, two = v > 9, teen = v > 10;
  const fy = dots ? 25 : 31;
  const size = dots ? (two ? 30 : 33) : (two ? 40 : 46);
  const ty = dots ? (teen ? 62 : 63.5) : 80;
  let face: string;
  if (mood === 'held') {
    face = `<g class="pp-eyes"><circle cx="38" cy="${fy}" r="4.6" fill="${INK}"/><circle cx="62" cy="${fy}" r="4.6" fill="${INK}"/><circle cx="36.6" cy="${fy - 1.6}" r="1.6" fill="#fff"/><circle cx="60.6" cy="${fy - 1.6}" r="1.6" fill="#fff"/></g><ellipse cx="50" cy="${fy + 6.5}" rx="3.2" ry="3.6" fill="${INK}"/>`;
  } else if (mood === 'sad') {
    face = `<g class="pp-eyes"><circle cx="38" cy="${fy + 1}" r="3.3" fill="${INK}"/><circle cx="62" cy="${fy + 1}" r="3.3" fill="${INK}"/></g><path d="M32 ${fy - 3.6}L41.5 ${fy - 6.4}M68 ${fy - 3.6}L58.5 ${fy - 6.4}" stroke="${INK}" stroke-width="2.2" stroke-linecap="round"/><path d="M45 ${fy + 9}Q50 ${fy + 4.5} 55 ${fy + 9}" fill="none" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/>`;
  } else {
    face = `<g class="pp-eyes"><circle cx="38" cy="${fy}" r="3.5" fill="${INK}"/><circle cx="62" cy="${fy}" r="3.5" fill="${INK}"/><circle cx="36.9" cy="${fy - 1.2}" r="1.2" fill="#fff"/><circle cx="60.9" cy="${fy - 1.2}" r="1.2" fill="#fff"/></g><path d="M45 ${fy + 5}Q50 ${fy + 10} 55 ${fy + 5}" fill="none" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/>`;
  }
  let dotSvg = '';
  if (dots) {
    const lay = dotLayout(v);
    const frame = (x: number, y: number, w: number, h: number, ten: boolean) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2.6}" fill="${ten ? '#fff7d6' : '#fff'}" fill-opacity="${ten ? 0.92 : 0.62}"${ten ? ` stroke="${GOLD_DOT}" stroke-width="1.3"` : ''}/>`;
    if (teen) dotSvg += frame(13, 67, 37, 17.4, true) + frame(50.5, 67, 36.5, 17.4, v === 20);
    else dotSvg += frame(23.6, 67.4, 52.8, 21.9, v === 10);
    lay.forEach((d, i) => { dotSvg += `<circle class="pp-dot${d.gold ? ' pp-dot-ten' : ''}${litClass(i, v, opts.lit ?? 0)}" cx="${n1(d.x)}" cy="${n1(d.y)}" r="${d.r}" fill="${d.gold ? GOLD_DOT : c.dark}"/>`; });
  }
  return `<svg class="pp-pal" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" data-value="${v}" data-mood="${mood}" aria-hidden="true">`
    + `<path d="M42 13Q50 -3 58 13Q50 8 42 13Z" fill="${c.dark}"/>`
    + `<path d="${PAL_BODY}" fill="${c.dark}"/>`
    + `<path d="${PAL_BODY}" fill="${c.body}" transform="translate(50 50) scale(0.985 0.955) translate(-50 -52.5)"/>`
    + `<ellipse cx="31" cy="24" rx="12" ry="6.5" fill="#fff" fill-opacity=".5" transform="rotate(-28 31 24)"/>`
    + (gold ? `<path d="M80 17l2.2 5.3 5.3 2.2-5.3 2.2L80 32.2l-2.2-5.3-5.3-2.2 5.3-2.2z" fill="#fff" fill-opacity=".95"/>` : '')
    + `<ellipse cx="29" cy="${fy + 6}" rx="5" ry="3.2" fill="#ff6f91" fill-opacity=".38"/><ellipse cx="71" cy="${fy + 6}" rx="5" ry="3.2" fill="#ff6f91" fill-opacity=".38"/>`
    + face
    + `<text class="pp-num" x="50" y="${ty}" font-size="${size}" text-anchor="middle" ${FONT} fill="${INK}" stroke="#fff" stroke-width="${dots ? 4.5 : 5.5}" stroke-linejoin="round" paint-order="stroke">${v}</text>`
    + dotSvg + `</svg>`;
}

/* ───────────────────────────── monsters ───────────────────────────── */

type Tone = { body: string; dark: string; belly: string };
const TONES: readonly Tone[] = [
  { body: '#5fd3c2', dark: '#27907f', belly: '#d5f8f1' },
  { body: '#ff927c', dark: '#d2573f', belly: '#ffe2da' },
  { body: '#ab90fb', dark: '#6f52cf', belly: '#e9e0ff' },
  { body: '#aedc55', dark: '#6e9c1f', belly: '#ecf8cb' },
  { body: '#72bff8', dark: '#3080c8', belly: '#dbefff' },
  { body: '#ff94c4', dark: '#d04f93', belly: '#ffe1ef' },
  { body: '#ffb152', dark: '#d27a17', belly: '#ffeaca' },
  { body: '#dc82dd', dark: '#9d45a1', belly: '#f8def9' },
  { body: '#dba56b', dark: '#a16a35', belly: '#f7e6cd' }
];

type Shape = { d: string; ey: number; my: number; top: number; tw: number };
const fuzzy = (() => {
  const N = 13, pts: string[] = [];
  const at = (a: number, k: number) => `${n1(60 + Math.cos(a) * 39 * k)} ${n1(59 + Math.sin(a) * 37 * k)}`;
  for (let i = 0; i < N; i += 1) { const a = (i / N) * Math.PI * 2 - Math.PI / 2; pts.push(`Q${at(a + Math.PI / N, 1.17)} ${at(a + (2 * Math.PI) / N, 1)}`); }
  return `M${at(-Math.PI / 2, 1)}${pts.join('')}Z`;
})();
const SHAPES: readonly Shape[] = [
  { d: 'M60 20C83 20 100 36 100 58C100 82 84 97 60 97C36 97 20 82 20 58C20 36 37 20 60 20Z', ey: 45, my: 67, top: 20, tw: 22 },
  { d: 'M60 15C84 15 96 42 96 66C96 88 82 98 60 98C38 98 24 88 24 66C24 42 36 15 60 15Z', ey: 43, my: 67, top: 15, tw: 15 },
  { d: 'M60 33C88 33 107 46 107 66C107 86 88 98 60 98C32 98 13 86 13 66C13 46 32 33 60 33Z', ey: 54, my: 71, top: 33, tw: 26 },
  { d: 'M42 21L78 21C92 21 101 30 101 44L101 76C101 90 92 98 78 98L42 98C28 98 19 90 19 76L19 44C19 30 28 21 42 21Z', ey: 45, my: 67, top: 21, tw: 27 },
  { d: 'M60 18C80 18 88 32 88 46C100 54 104 70 100 84C96 98 80 98 60 98C40 98 24 98 20 84C16 70 20 54 32 46C32 32 40 18 60 18Z', ey: 41, my: 65, top: 18, tw: 14 },
  { d: 'M21 60C21 34 38 18 60 18C82 18 99 34 99 60L99 96Q89.3 104 79.5 96Q69.8 88 60 96Q50.3 104 40.5 96Q30.8 88 21 96Z', ey: 45, my: 67, top: 18, tw: 22 },
  { d: fuzzy, ey: 47, my: 68, top: 22, tw: 20 },
  { d: 'M60 17C73 17 81 28 89 46C99 68 105 84 97 92C91 98 76 98 60 98C44 98 29 98 23 92C15 84 21 68 31 46C39 28 47 17 60 17Z', ey: 48, my: 69, top: 17, tw: 10 }
];
const EYE_SETS: readonly (readonly [number, number, number][])[] = [
  [[-14, 0, 9], [14, 0, 9]],
  [[0, -1, 12.5]],
  [[-18, 2, 6.5], [0, -3, 8], [18, 2, 6.5]],
  [[-13, -1, 10.5], [14, 1.5, 6.8]],
  [[-13.5, 0, 8], [13.5, 0, 8]]
];
const PUPIL = '#2b2140', MOUTH = '#5d1f3a', TONGUE = '#ff7d9c', CREAM = '#fff3d6';

function monsterTop(kind: number, sh: Shape, t: Tone, accent: string): string {
  const y = sh.top, lx = 60 - sh.tw, rx = 60 + sh.tw, sw = `stroke="${t.dark}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"`;
  const pair = (fn: (x: number, s: number) => string) => fn(lx, -1) + fn(rx, 1);
  switch (kind) {
    case 0: return pair((x, s) => `<path d="M${x - 6} ${y + 12}Q${x + s * 1} ${y - 10} ${x + s * 9} ${y - 9}Q${x + s * 6} ${y + 2} ${x + 6} ${y + 12}Z" fill="${CREAM}" ${sw}/>`);
    case 1: return pair((_x, s) => { const bx = 60 + s * sh.tw * 0.55, tx = bx + s * 9; return `<path d="M${n1(bx)} ${y + 8}Q${n1(bx)} ${y - 6} ${n1(tx)} ${y - 9}" fill="none" ${sw}/><circle cx="${n1(tx)}" cy="${y - 10}" r="5" fill="${accent}" ${sw}/>`; });
    case 2: return pair((x, s) => `<circle cx="${x + s * 5}" cy="${y + 10}" r="11" fill="${t.body}" ${sw}/><circle cx="${x + s * 5}" cy="${y + 10}" r="5.5" fill="${t.belly}"/>`);
    case 3: return pair((x, s) => `<path d="M${x - 10} ${y + 16}L${x + s * 4} ${y - 9}L${x + 10} ${y + 14}Z" fill="${t.body}" ${sw}/><path d="M${x - 4} ${y + 12}L${x + s * 3} ${y - 1}L${x + 5} ${y + 11}Z" fill="${t.belly}"/>`);
    case 4: return `<path d="M51 ${y + 8}L60 ${y - 13}L69 ${y + 8}Z" fill="${CREAM}" ${sw}/><path d="M55.4 ${y - 1}L64.6 ${y - 1}M57.6 ${y - 6.5}L62.4 ${y - 6.5}" stroke="${t.dark}" stroke-width="1.6" stroke-linecap="round"/>`;
    case 5: return `<path d="M60 ${y + 6}L60 ${y - 6}" fill="none" stroke="#4f9a3a" stroke-width="3" stroke-linecap="round"/><path d="M60 ${y - 5}C52 ${y - 15} 44 ${y - 10} 44 ${y - 6}C50 ${y - 2} 56 ${y - 3} 60 ${y - 5}Z" fill="#7fd45e" stroke="#4f9a3a" stroke-width="1.8" stroke-linejoin="round"/><path d="M60 ${y - 5}C68 ${y - 16} 77 ${y - 11} 77 ${y - 7}C70 ${y - 2} 64 ${y - 3} 60 ${y - 5}Z" fill="#9be27a" stroke="#4f9a3a" stroke-width="1.8" stroke-linejoin="round"/>`;
    default: return [-11, 0, 11].map((dx, i) => `<ellipse cx="${60 + dx}" cy="${y + 1 - (i === 1 ? 4 : 0)}" rx="5.2" ry="${i === 1 ? 11 : 9}" fill="${t.dark}" transform="rotate(${dx * 2.2} ${60 + dx} ${y + 6})"/>`).join('');
  }
}

function monsterPattern(kind: number, sh: Shape, t: Tone): string {
  const belly = `<ellipse cx="60" cy="84" rx="23" ry="15" fill="${t.belly}" fill-opacity=".85"/>`;
  const mid = sh.ey + 14;
  switch (kind) {
    case 0: return belly;
    case 1: return `<circle cx="31" cy="${mid + 8}" r="4.2" fill="${t.dark}" fill-opacity=".42"/><circle cx="90" cy="${mid + 3}" r="3.6" fill="${t.dark}" fill-opacity=".42"/><circle cx="85" cy="${mid + 16}" r="2.8" fill="${t.dark}" fill-opacity=".42"/><circle cx="38" cy="${mid + 20}" r="2.6" fill="${t.dark}" fill-opacity=".42"/>`;
    case 2: return `<path d="M50 ${sh.top + 7.5}Q60 ${sh.top + 4} 70 ${sh.top + 7.5}M46 ${sh.top + 13.5}Q60 ${sh.top + 9} 74 ${sh.top + 13.5}" fill="none" stroke="${t.dark}" stroke-opacity=".5" stroke-width="3" stroke-linecap="round"/>` + belly;
    default: return belly + [-1, 1].map(s => `<circle cx="${60 + s * 27}" cy="${mid + 2}" r="1.5" fill="${t.dark}" fill-opacity=".6"/><circle cx="${60 + s * 31}" cy="${mid - 2}" r="1.5" fill="${t.dark}" fill-opacity=".6"/><circle cx="${60 + s * 32}" cy="${mid + 4}" r="1.5" fill="${t.dark}" fill-opacity=".6"/>`).join('');
  }
}

function monsterEyes(kind: number, sh: Shape, t: Tone, mood: MonsterMood): string {
  const line = `fill="none" stroke="${PUPIL}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"`;
  let out = '';
  for (const [dx, dy, r] of EYE_SETS[kind]) {
    const x = 60 + dx, y = sh.ey + dy;
    if (mood === 'happy') out += `<path d="M${n1(x - r * 0.75)} ${n1(y + r * 0.25)}Q${x} ${n1(y - r * 0.85)} ${n1(x + r * 0.75)} ${n1(y + r * 0.25)}" ${line}/>`;
    else if (mood === 'sleepy') out += `<path d="M${n1(x - r * 0.75)} ${n1(y - r * 0.1)}Q${x} ${n1(y + r * 0.8)} ${n1(x + r * 0.75)} ${n1(y - r * 0.1)}" ${line}/>`;
    else if (mood === 'no') { const s = dx > 0 ? -1 : 1; out += `<path d="M${n1(x - s * r * 0.6)} ${n1(y - r * 0.5)}L${n1(x + s * r * 0.45)} ${y}L${n1(x - s * r * 0.6)} ${n1(y + r * 0.5)}" ${line}/>`; }
    else {
      const up = mood === 'cheer' ? -r * 0.12 : 0, worried = mood === 'worried';
      // Worried: smaller pupils that slide to one side and back (the board animates `pp-glance`), under a raised brow.
      out += `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" stroke="${t.dark}" stroke-width="1.6"/>`
        + `<g class="pp-pupil${worried ? ' pp-glance' : ''}"${worried ? ` style="--gx:${n1(r * 0.42)}px"` : ''}><circle cx="${x}" cy="${n1(y + up)}" r="${n1(r * (mood === 'cheer' ? 0.6 : worried ? 0.4 : 0.5))}" fill="${PUPIL}"/><circle cx="${n1(x - r * 0.2)}" cy="${n1(y + up - r * 0.22)}" r="${n1(r * 0.2)}" fill="#fff"/>${mood === 'cheer' ? `<circle cx="${n1(x + r * 0.22)}" cy="${n1(y + up + r * 0.2)}" r="${n1(r * 0.11)}" fill="#fff"/>` : ''}</g>`;
      if (worried && EYE_SETS[kind].length > 1 && dx !== 0) { const s = dx > 0 ? 1 : -1; out += `<path d="M${n1(x - s * r * 0.9)} ${n1(y - r * 1.55)}L${n1(x + s * r * 0.7)} ${n1(y - r * 1.15)}" ${line}/>`; }
      if (worried && EYE_SETS[kind].length === 1) out += `<path d="M${n1(x - r * 0.8)} ${n1(y - r * 1.22)}Q${x} ${n1(y - r * 1.5)} ${n1(x + r * 0.8)} ${n1(y - r * 1.22)}" ${line}/>`;
    }
    if (kind === 4) out += `<circle cx="${x}" cy="${y}" r="${r + 2.6}" fill="none" stroke="${INK}" stroke-width="2.3"/>`;
  }
  if (kind === 4) out += `<path d="M${60 - 2.9} ${sh.ey}Q60 ${sh.ey - 3} ${60 + 2.9} ${sh.ey}" fill="none" stroke="${INK}" stroke-width="2.3" stroke-linecap="round"/>`;
  return `<g class="pp-eyes">${out}</g>`;
}

function monsterMouth(sh: Shape, t: Tone, mood: MonsterMood): string {
  const y = sh.my, blush = `<ellipse cx="35" cy="${y - 4}" rx="6" ry="3.8" fill="#ff5d8a" fill-opacity=".4"/><ellipse cx="85" cy="${y - 4}" rx="6" ry="3.8" fill="#ff5d8a" fill-opacity=".4"/>`;
  switch (mood) {
    case 'hungry': return `<g class="pp-mouth"><ellipse cx="60" cy="${y}" rx="15" ry="11" fill="${MOUTH}"/><path d="M50 ${y + 6.5}Q60 ${y - 1} 70 ${y + 6.5}Q60 ${y + 13.5} 50 ${y + 6.5}Z" fill="${TONGUE}"/><rect x="52.5" y="${y - 10.6}" width="6.4" height="6.4" rx="2.2" fill="#fff"/><rect x="61.1" y="${y - 10.6}" width="6.4" height="6.4" rx="2.2" fill="#fff"/></g>`;
    case 'happy': return blush + `<g class="pp-munch"><circle cx="43" cy="${y}" r="7.5" fill="${t.belly}" fill-opacity=".9"/><circle cx="77" cy="${y}" r="7.5" fill="${t.belly}" fill-opacity=".9"/><ellipse cx="60" cy="${y}" rx="10" ry="5.5" fill="${MOUTH}"/></g>`;
    case 'no': return `<path class="pp-mouth" d="M50 ${y + 2}q5 -6 10 0t10 0" fill="none" stroke="${MOUTH}" stroke-width="3" stroke-linecap="round"/>`;
    case 'worried': return `<path class="pp-mouth" d="M51 ${y + 3}q4.5 -5 9 0t9 0" fill="none" stroke="${MOUTH}" stroke-width="3" stroke-linecap="round"/><path d="M88 ${sh.ey - 9}q-4.5 6.500 0 9q4.5 -2.500 0 -9z" fill="#9bdcff" stroke="#4aa3d8" stroke-width="1.2" stroke-linejoin="round"/>`;
    case 'sleepy': return blush + `<path class="pp-mouth" d="M52 ${y - 2}Q60 ${y + 6} 68 ${y - 2}" fill="none" stroke="${MOUTH}" stroke-width="3" stroke-linecap="round"/>`;
    default: return blush + `<g class="pp-mouth"><path d="M45 ${y - 6}Q60 ${y - 2} 75 ${y - 6}Q73 ${y + 12} 60 ${y + 12}Q47 ${y + 12} 45 ${y - 6}Z" fill="${MOUTH}"/><path d="M52 ${y + 7.5}Q60 ${y + 1} 68 ${y + 7.5}Q64 ${y + 11.6} 60 ${y + 11.6}Q56 ${y + 11.6} 52 ${y + 7.5}Z" fill="${TONGUE}"/></g>`;
  }
}

const HEART = 'M60 108.5C51.5 102.5 48.5 98.5 48.5 94.6C48.5 91 51.2 88.8 54.4 88.8C56.9 88.8 59 90.3 60 92.4C61 90.3 63.1 88.8 65.6 88.8C68.8 88.8 71.5 91 71.5 94.6C71.5 98.5 68.5 102.5 60 108.5Z';

/** What makes the monster with this seed: the look is fully decided by these five numbers. */
export function monsterTraits(seed: number) {
  const s = Math.abs(Math.floor(Number.isFinite(seed) ? seed : 0));
  // 8, 5, 7 and 9 share no factor, so neighbours differ in every trait and no two of the first 2520 seeds match.
  return { shape: s % 8, eyes: s % 5, top: (s * 3 + 1) % 7, tone: (s * 4 + 2) % 9, pattern: (s + Math.floor(s / 4)) % 4 };
}

/** The back of a monster's sign: its number as dots, the first `lit` of them on. The same layout a pal has. */
function signDots(want: number, lit: number): string {
  const c = palColor(want).dark, k = want > 10 ? 0.52 : 0.78, ky = want > 10 ? 1.1 : 1.25, my = want > 10 ? 75.7 : 78.35;
  return dotLayout(want).map((d, i) => `<circle class="pp-dot${litClass(i, want, lit)}" cx="${n1(60 + (d.x - 50) * k)}" cy="${n1(98 + (d.y - my) * ky)}" r="${want > 10 ? 1.7 : 3.5}" fill="${d.gold ? GOLD_DOT : c}"/>`).join('');
}

/**
 * The rain cloud: a face, an outline and the drops still in its belly, so it is nothing like the clouds painted on
 * the sky. Empty, it is a flat white cloud asleep. The board animates `pp-drop`, `pp-yawn` and `pp-eyes`.
 */
export function cloudSvg(drops: number): string {
  const full = drops > 0, edge = full ? '#3f86c4' : '#a9b8c9';
  const body = full
    ? 'M27 68A20 20 0 0 1 24 29A27 27 0 0 1 74 19A22 22 0 0 1 100 41A14 14 0 0 1 96 68Z'
    : 'M25 66A13 13 0 0 1 25 41A22 17 0 0 1 66 35A20 15 0 0 1 97 45A11 11 0 0 1 95 66Z';
  const drop = (x: number) => `<g class="pp-drop"><path d="M${x} 45C${x + 5} 54 ${x + 10.5} 59 ${x + 10.5} 65A10.5 10.5 0 0 1 ${x - 10.5} 65C${x - 10.5} 59 ${x - 5} 54 ${x} 45Z" fill="#4fb4f2" stroke="#fff" stroke-width="2.4"/><circle cx="${x - 3.6}" cy="65" r="2.4" fill="#fff" fill-opacity=".85"/></g>`;
  const xs = drops <= 0 ? [] : drops === 1 ? [60] : [47, 73];
  const face = full
    ? `<g class="pp-eyes"><circle cx="48" cy="33" r="4.2" fill="${INK}"/><circle cx="72" cy="33" r="4.2" fill="${INK}"/><circle cx="46.700" cy="31.500" r="1.500" fill="#fff"/><circle cx="70.700" cy="31.500" r="1.500" fill="#fff"/></g><ellipse class="pp-yawn" cx="60" cy="40" rx="3.4" ry="2.800" fill="${INK}"/><ellipse cx="38" cy="40" rx="5" ry="3" fill="#ff6f91" fill-opacity=".45"/><ellipse cx="82" cy="40" rx="5" ry="3" fill="#ff6f91" fill-opacity=".45"/>`
    : `<path d="M43 50q5 4 10 0M67 50q5 4 10 0" fill="none" stroke="#8796a8" stroke-width="2.800" stroke-linecap="round"/><path d="M57 57.500q3 2 6 0" fill="none" stroke="#8796a8" stroke-width="2.400" stroke-linecap="round"/>`;
  return `<svg class="pp-cloud" viewBox="0 0 120 80" xmlns="http://www.w3.org/2000/svg" data-drops="${Math.max(0, drops)}" aria-hidden="true"><path d="${body}" fill="${full ? '#e4f3ff' : '#fbfdff'}" stroke="${edge}" stroke-width="3.4" stroke-linejoin="round"/>${face}${xs.map(drop).join('')}</svg>`;
}
/** One falling drop. */
export const DROP = '<svg viewBox="0 0 24 30" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M12 2C16 10 21.500 14 21.500 19.500A9.500 9 0 0 1 2.500 19.500C2.500 14 8 10 12 2Z" fill="#4fb4f2" stroke="#fff" stroke-width="2.400"/><circle cx="8.500" cy="19.500" r="2.200" fill="#fff" fill-opacity=".85"/></svg>';

/**
 * A monster as an inline SVG string. `seed` picks its body, colour and features: same seed, same monster.
 * `want` is drawn on its sign when given; without it the sign shows a heart (it has been fed).
 * `lit` turns the sign over: the number as dots, that many of them on.
 */
export function monsterSvg(seed: number, mood: MonsterMood = 'hungry', want?: number, lit?: number): string {
  const tr = monsterTraits(seed), sh = SHAPES[tr.shape], t = TONES[tr.tone], accent = TONES[(tr.tone + 4) % TONES.length].body;
  const sw = `stroke="${t.dark}" stroke-width="2.4"`;
  const cheer = mood === 'cheer';
  const hand = (x: number, y: number) => `<circle cx="${x}" cy="${y}" r="6.2" fill="${t.body}" ${sw}/>`;
  const sign = `<g class="pp-sign"><rect x="35" y="80.5" width="50" height="35" rx="9.5" fill="#fffaf0" stroke="#b98a4e" stroke-width="2.6"/>`
    + (want !== undefined && lit !== undefined ? signDots(want, lit) : want === undefined
      ? `<path class="pp-heart" d="${HEART}" fill="#ff6b8b"/>`
      : `<text x="60" y="${want > 9 ? 107 : 108.5}" font-size="${want > 9 ? 25.5 : 30}" text-anchor="middle" ${FONT} fill="#4a3320">${Math.floor(want)}</text>`)
    + (cheer ? '' : hand(35.5, 98) + hand(84.5, 98))
    + `</g>`;
  return `<svg class="pp-monster" viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" data-mood="${mood}" data-seed="${Math.abs(Math.floor(seed))}" aria-hidden="true">`
    + `<ellipse cx="60" cy="104" rx="38" ry="6" fill="#3c2850" fill-opacity=".13"/>`
    + monsterTop(tr.top, sh, t, accent)
    + `<ellipse cx="36" cy="100" rx="10" ry="5.5" fill="${t.dark}"/><ellipse cx="84" cy="100" rx="10" ry="5.5" fill="${t.dark}"/>`
    + `<path d="${sh.d}" fill="${t.body}" ${sw} stroke-linejoin="round"/>`
    + monsterPattern(tr.pattern, sh, t)
    + `<ellipse cx="${60 - sh.tw * 0.55}" cy="${sh.top + 11}" rx="9" ry="4.2" fill="#fff" fill-opacity=".32" transform="rotate(-22 ${60 - sh.tw * 0.55} ${sh.top + 11})"/>`
    + monsterEyes(tr.eyes, sh, t, mood) + monsterMouth(sh, t, mood)
    + (mood === 'sleepy' ? `<g class="pp-zz" fill="${t.dark}" ${FONT}><text x="93" y="27" font-size="13">z</text><text x="102" y="16" font-size="10">z</text></g>` : '')
    + (cheer ? `<path d="M22 ${sh.ey + 20}Q10 ${sh.ey + 8} 13 ${sh.ey - 6}M98 ${sh.ey + 20}Q110 ${sh.ey + 8} 107 ${sh.ey - 6}" fill="none" stroke="${t.dark}" stroke-width="5.5" stroke-linecap="round"/>` + hand(13, sh.ey - 8) + hand(107, sh.ey - 8) : '')
    + sign
    + `</svg>`;
}

/** How many distinct monsters the art can draw (sticker book size is min(this, level count)). */
export const MONSTER_COUNT = 40;
