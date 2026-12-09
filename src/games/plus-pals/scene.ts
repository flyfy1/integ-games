/**
 * Plus Pals places: the picture behind a puzzle. Each of the five worlds is somewhere else (a meadow, an orchard, a
 * pond, a hill under the first stars, the moon), and Daily and Endless have a sky of their own. A scene is a few
 * layers that stretch with the box they are in: a sky gradient, two bands of ground that repeat sideways, and a
 * handful of things pinned to an edge with sizes in percent. So the same scene works behind a phone board, behind a
 * tablet board and as a stamp-sized postcard on the map. Everything is original inline SVG; nothing here moves
 * except a slow drift on clouds and a twinkle on stars, both off under reduced motion.
 *
 * The middle of a scene is kept calm on purpose: that is where the board sits.
 */
export type SceneKind = 1 | 2 | 3 | 4 | 5 | 'daily' | 'endless' | 'home';

const url = (svg: string) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
/** A strip of ground, 400 × 120, repeated sideways along the bottom of its band. */
const tile = (inner: string) => url(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="120" viewBox="0 0 400 120">${inner}</svg>`);
const HILLS_FAR = 'M0 120V66Q70 14 160 50Q205 68 250 44Q330 4 400 66V120Z';
const HILLS_NEAR = 'M0 120V60Q90 26 190 56Q300 88 400 60V120Z';

const flower = (x: number, y: number, c: string) => [[0, -5], [4.8, -1.5], [3, 4], [-3, 4], [-4.8, -1.5]].map(([dx, dy]) => `<circle cx="${x + dx}" cy="${y + dy}" r="3.4" fill="${c}"/>`).join('') + `<circle cx="${x}" cy="${y}" r="2.6" fill="#ffd43b"/>`;
const tuft = (x: number, y: number, c: string) => `<path d="M${x - 5} ${y}l2-9l3 9l2-12l3 12l2-8l2 8z" fill="${c}"/>`;
const starPath = (cx: number, cy: number, r: number) => { let d = ''; for (let i = 0; i < 10; i += 1) { const a = (i * Math.PI) / 5 - Math.PI / 2, k = i % 2 ? r * 0.46 : r; d += `${i ? 'L' : 'M'}${(cx + Math.cos(a) * k).toFixed(1)} ${(cy + Math.sin(a) * k).toFixed(1)}`; } return `${d}Z`; };
const stars = (seed: number, n: number, color: string) => {
  let s = seed, out = '';
  const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < n; i += 1) { const x = r() * 400, y = r() * 120, k = r(); out += k > 0.8 ? `<path d="${starPath(x, y, 4 + k * 2)}" fill="${color}" fill-opacity=".9"/>` : `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(0.8 + k * 1.4).toFixed(1)}" fill="${color}" fill-opacity="${(0.45 + k * 0.5).toFixed(2)}"/>`; }
  return out;
};
const smallTree = (x: number, y: number, leaf: string, fruit: string) => `<rect x="${x - 2.5}" y="${y - 12}" width="5" height="14" rx="2" fill="#b07a45"/><circle cx="${x}" cy="${y - 22}" r="13" fill="${leaf}"/><circle cx="${x - 5}" cy="${y - 25}" r="2.4" fill="${fruit}"/><circle cx="${x + 5}" cy="${y - 19}" r="2.4" fill="${fruit}"/><circle cx="${x + 1}" cy="${y - 28}" r="2.2" fill="${fruit}"/>`;

const TILES = {
  meadowFar: tile(`<path d="${HILLS_FAR}" fill="#c9eea6"/>`),
  meadowNear: tile(`<path d="${HILLS_NEAR}" fill="#9fdc7a"/>${tuft(40, 62, '#7fc95a')}${tuft(232, 76, '#7fc95a')}${tuft(338, 82, '#7fc95a')}${flower(96, 66, '#fff')}${flower(150, 84, '#ffc2d6')}${flower(286, 96, '#fff')}${flower(364, 76, '#ffe58a')}${flower(20, 100, '#ffc2d6')}`),
  orchardFar: tile(`<path d="${HILLS_FAR}" fill="#e3e79a"/>${smallTree(60, 46, '#9fcf62', '#ff7a5c')}${smallTree(118, 44, '#8fc456', '#ffa23f')}${smallTree(238, 50, '#9fcf62', '#ff7a5c')}${smallTree(300, 34, '#8fc456', '#ffa23f')}${smallTree(356, 44, '#9fcf62', '#ff7a5c')}`),
  orchardNear: tile(`<path d="${HILLS_NEAR}" fill="#bcd872"/>${tuft(70, 60, '#9dc253')}${tuft(310, 84, '#9dc253')}<circle cx="130" cy="72" r="5" fill="#ff7a5c"/><circle cx="128.500" cy="70.500" r="1.500" fill="#fff" fill-opacity=".6"/><circle cx="252" cy="92" r="5" fill="#ffa23f"/><circle cx="20" cy="98" r="5" fill="#ff7a5c"/><circle cx="372" cy="78" r="4.500" fill="#ffa23f"/>`),
  pondBank: tile(`<path d="M0 120V70Q50 40 110 62Q170 82 230 52Q310 20 400 70V120Z" fill="#b5e5b0"/>`),
  pondWater: tile(`<g fill="none" stroke="#fff" stroke-linecap="round" stroke-width="3" stroke-opacity=".5"><path d="M24 22q10-7 20 0t20 0"/><path d="M190 46q10-7 20 0t20 0"/><path d="M318 16q10-7 20 0t20 0"/><path d="M96 84q10-7 20 0t20 0"/><path d="M286 96q10-7 20 0t20 0"/></g>`),
  starsFar: tile(stars(31, 26, '#fff')),
  hillFar: tile(`<path d="${HILLS_FAR}" fill="#8f6fd0"/>`),
  hillNear: tile(`<path d="${HILLS_NEAR}" fill="#6c50b4"/><path d="${starPath(70, 64, 6)}" fill="#ffe58a"/><path d="${starPath(214, 82, 5)}" fill="#ffe58a"/><path d="${starPath(330, 96, 6)}" fill="#ffd0e6"/><path d="${starPath(140, 100, 4)}" fill="#fff" fill-opacity=".8"/>`),
  moonFar: tile(`<path d="M0 120V70Q40 40 90 58Q150 80 210 46Q280 10 340 44Q372 60 400 70V120Z" fill="#8f8ac4"/>`),
  moonNear: tile(`<path d="${HILLS_NEAR}" fill="#cfcbea"/><g fill="#b3aed6"><ellipse cx="70" cy="66" rx="20" ry="6"/><ellipse cx="226" cy="84" rx="26" ry="7"/><ellipse cx="344" cy="98" rx="16" ry="5"/><ellipse cx="136" cy="102" rx="12" ry="4"/></g><g fill="#e6e3f7"><ellipse cx="70" cy="68" rx="15" ry="3.500"/><ellipse cx="226" cy="86.500" rx="20" ry="4"/></g>`),
  dawnFar: tile(`<path d="${HILLS_FAR}" fill="#ffd79a"/>`),
  dawnNear: tile(`<path d="${HILLS_NEAR}" fill="#ffc470"/>${tuft(50, 62, '#f2a84a')}${tuft(300, 84, '#f2a84a')}${flower(120, 72, '#fff')}${flower(250, 94, '#fff7c2')}`),
  skyFar: tile(`<path d="${HILLS_FAR}" fill="#cfeaff"/>`),
  skyNear: tile(`<path d="${HILLS_NEAR}" fill="#aee0c8"/>${flower(90, 68, '#fff')}${flower(280, 92, '#ffc2d6')}${tuft(180, 62, '#8fd0ae')}`),
  homeFar: tile(`<path d="${HILLS_FAR}" fill="#ffe3c4"/>`),
  homeNear: tile(`<path d="${HILLS_NEAR}" fill="#ffd3ad"/>${flower(96, 66, '#fff')}${flower(286, 96, '#fff')}`)
};

const svg = (box: string, inner: string) => `<svg viewBox="${box}" xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;
const SUN = svg('0 0 100 100', '<circle cx="50" cy="50" r="48" fill="#fff6b8" fill-opacity=".55"/><circle cx="50" cy="50" r="33" fill="#ffd95e"/><circle cx="41" cy="41" r="9" fill="#fff" fill-opacity=".35"/>');
const CLOUD = svg('0 0 120 60', '<path d="M22 52a16 16 0 0 1 2-32a23 23 0 0 1 43-5a18 18 0 0 1 31 11a13 13 0 0 1 0 26z" fill="#fff" fill-opacity=".92"/>');
const TREE = svg('0 0 100 130', '<path d="M44 76h12l3 50H41z" fill="#b07a45"/><circle cx="50" cy="48" r="38" fill="#8fc456"/><circle cx="26" cy="62" r="22" fill="#8fc456"/><circle cx="74" cy="62" r="22" fill="#8fc456"/><circle cx="38" cy="34" r="16" fill="#a8d66e"/>'
  + [[30, 56], [58, 40], [72, 66], [46, 72], [22, 72]].map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="6.500" fill="${i % 2 ? '#ffa23f' : '#ff7a5c'}"/><circle cx="${x - 2}" cy="${y - 2}" r="2" fill="#fff" fill-opacity=".6"/>`).join(''));
const LILY = svg('0 0 100 60', '<path d="M50 14C76 14 96 24 96 37C96 50 76 58 50 58C24 58 4 50 4 37C4 24 24 14 50 14L50 37Z" fill="#6fcf7a"/><path d="M50 20C70 20 88 28 88 37" fill="none" stroke="#a5e6a6" stroke-width="3" stroke-linecap="round"/>'
  + [[-9, 2], [9, 2], [0, -6], [-6, -3], [6, -3]].map(([dx, dy]) => `<ellipse cx="${66 + dx}" cy="${30 + dy}" rx="6" ry="8" fill="#ff9ec1"/>`).join('') + '<circle cx="66" cy="31" r="4" fill="#ffd95e"/>');
const REEDS = svg('0 0 60 140', '<g fill="none" stroke="#58a866" stroke-width="4" stroke-linecap="round"><path d="M14 140Q16 90 12 40"/><path d="M32 140Q30 80 36 18"/><path d="M48 140Q50 100 46 62"/><path d="M22 140Q8 120 4 96"/></g><g fill="#a26a3b"><rect x="6" y="28" width="12" height="30" rx="6"/><rect x="30" y="6" width="12" height="32" rx="6"/><rect x="40" y="50" width="11" height="26" rx="5.500"/></g>');
const BIG_STAR = svg('0 0 100 100', `<circle cx="50" cy="50" r="48" fill="#fff3b0" fill-opacity=".28"/><path d="${starPath(50, 52, 34)}" fill="#ffd95e" stroke="#ffeeb0" stroke-width="5" stroke-linejoin="round"/>`);
const MOON = svg('0 0 100 100', '<circle cx="50" cy="50" r="48" fill="#fff6d6" fill-opacity=".2"/><path d="M62 14A38 38 0 1 0 86 62A30 30 0 0 1 62 14Z" fill="#fff3c4"/>');
const EARTH = svg('0 0 100 100', '<circle cx="50" cy="50" r="48" fill="#9fd4ff" fill-opacity=".22"/><circle cx="50" cy="50" r="36" fill="#5fb7f0"/><path d="M30 36q10-10 22-4q6 6-2 12q-10 2-12 12q-10-6-8-20zM60 58q12-6 18 4q-2 12-12 14q-8-6-6-18z" fill="#7fd98a"/><path d="M24 62q14 6 26 0" fill="none" stroke="#fff" stroke-opacity=".6" stroke-width="4" stroke-linecap="round"/>');
const ROCKET = svg('0 0 60 100', '<path d="M30 4C44 20 46 44 42 66H18C14 44 16 20 30 4Z" fill="#fff" stroke="#b3aed6" stroke-width="3"/><circle cx="30" cy="36" r="8" fill="#74c0fc" stroke="#b3aed6" stroke-width="3"/><path d="M18 52L6 72h14zM42 52l12 20H40z" fill="#ff7d9c"/><path d="M22 66h16l-8 22z" fill="#ffd95e"/>');
const RAINBOW = svg('0 0 200 100', ['#ff8fa3', '#ffc266', '#ffe066', '#8fe08c', '#82cdf7', '#c9a6f8'].map((c, i) => `<path d="M${14 + i * 9} 100a${86 - i * 9} ${86 - i * 9} 0 0 1 ${172 - i * 18} 0" fill="none" stroke="${c}" stroke-width="9.500" stroke-opacity=".8"/>`).join(''));
const RAYS = svg('0 0 200 100', Array.from({ length: 9 }, (_, i) => { const a = Math.PI + (i + 0.5) * (Math.PI / 9), b = a + Math.PI / 30; return `<path d="M100 100L${(100 + Math.cos(a - Math.PI / 30) * 98).toFixed(1)} ${(100 + Math.sin(a - Math.PI / 30) * 98).toFixed(1)}L${(100 + Math.cos(b) * 98).toFixed(1)} ${(100 + Math.sin(b) * 98).toFixed(1)}Z" fill="#fff3b0" fill-opacity=".5"/>`; }).join('') + '<circle cx="100" cy="100" r="40" fill="#ffd95e"/><circle cx="100" cy="100" r="50" fill="#ffe58a" fill-opacity=".45"/>');

/** One pinned thing: `at` is CSS (left/right/top/bottom in %, width in % of the scene's width). */
const pin = (art: string, at: string, cls = '') => `<span class="pp-sc-pin${cls ? ` ${cls}` : ''}" style="${at}">${art}</span>`;
const band = (cls: string) => `<span class="pp-sc-band ${cls}"></span>`;

const SCENES: Record<string, string> = {
  1: band('far') + band('near') + pin(SUN, 'right:5%;top:17%;width:15%;max-width:92px') + pin(CLOUD, 'left:4%;top:19%;width:22%;max-width:150px', 'drift') + pin(CLOUD, 'right:30%;top:3%;width:14%;max-width:100px', 'drift slow'),
  2: band('far') + band('near') + pin(SUN, 'left:5%;top:18%;width:13%;max-width:80px') + pin(CLOUD, 'right:6%;top:17%;width:18%;max-width:130px', 'drift slow') + pin(TREE, 'left:-7%;bottom:9%;width:25%;max-width:170px') + pin(TREE, 'right:-8%;bottom:13%;width:22%;max-width:150px'),
  3: band('bank') + band('water') + band('ripples') + pin(CLOUD, 'right:6%;top:15%;width:20%;max-width:140px', 'drift') + pin(REEDS, 'left:1%;bottom:10%;width:9%;max-width:54px') + pin(REEDS, 'right:2%;bottom:16%;width:7%;max-width:44px', 'flip')
    + pin(LILY, 'left:9%;bottom:3%;width:17%;max-width:110px') + pin(LILY, 'right:11%;bottom:5%;width:13%;max-width:84px', 'flip'),
  4: band('stars') + band('far') + band('near') + pin(BIG_STAR, 'right:5%;top:17%;width:14%;max-width:84px', 'twinkle') + pin(MOON, 'left:5%;top:18%;width:11%;max-width:70px'),
  5: band('stars') + band('far') + band('near') + pin(EARTH, 'right:4%;top:17%;width:15%;max-width:96px') + pin(ROCKET, 'left:4%;bottom:12%;width:7%;max-width:44px'),
  daily: pin(RAYS, 'left:50%;bottom:16%;width:64%;max-width:420px;transform:translateX(-50%)') + band('far') + band('near') + pin(CLOUD, 'left:6%;top:18%;width:18%;max-width:130px', 'drift slow'),
  endless: pin(RAINBOW, 'left:50%;bottom:14%;width:86%;max-width:560px;transform:translateX(-50%)') + band('far') + band('near') + pin(CLOUD, 'left:5%;top:17%;width:20%;max-width:140px', 'drift') + pin(CLOUD, 'right:8%;top:22%;width:15%;max-width:110px', 'drift slow'),
  home: band('far') + band('near') + pin(CLOUD, 'left:5%;top:16%;width:18%;max-width:130px', 'drift slow') + pin(CLOUD, 'right:20%;top:6%;width:13%;max-width:100px', 'drift')
};

/** The scene as an element string. It fills its positioned parent and sits behind everything else in it. */
export function sceneHtml(kind: SceneKind): string {
  const key = String(kind);
  return `<div class="pp-scene sc-${key}" aria-hidden="true">${SCENES[key] ?? SCENES.home}</div>`;
}

export const SCENE_STYLES = `
.pp-scene{position:absolute;inset:0;z-index:0;overflow:hidden;pointer-events:none;border-radius:inherit}
.pp-sc-band{position:absolute;left:0;right:0;bottom:0;background-repeat:repeat-x;background-position:50% 100%;background-size:auto 100%}
.pp-sc-band.far{height:30%;min-height:74px}
.pp-sc-band.near{height:19%;min-height:50px}
.pp-sc-pin{position:absolute;display:block;line-height:0}
.pp-sc-pin svg{display:block;width:100%;height:auto}
.pp-sc-pin.flip{transform:scaleX(-1)}
.pp-sc-pin.drift{animation:pp-sc-drift 26s ease-in-out infinite alternate}
.pp-sc-pin.drift.slow{animation-duration:38s;animation-direction:alternate-reverse}
.pp-sc-pin.twinkle{animation:pp-sc-twinkle 3.2s ease-in-out infinite}

.sc-1{background:linear-gradient(180deg,#aee2ff 0%,#d8f3ff 42%,#f2fbdc 72%,#e2f6c4 100%)}
.sc-1 .far{background-image:${TILES.meadowFar}}.sc-1 .near{background-image:${TILES.meadowNear}}
.sc-2{background:linear-gradient(180deg,#ffd9a0 0%,#ffe9c4 40%,#fff3d6 70%,#f6eeb0 100%)}
.sc-2 .far{background-image:${TILES.orchardFar};height:34%}.sc-2 .near{background-image:${TILES.orchardNear}}
.sc-3{background:linear-gradient(180deg,#c9f0ff 0%,#e3f8f4 30%,#d4f3e4 44%)}
.sc-3 .bank{height:74%;background-image:${TILES.pondBank};background-size:auto 34%;background-position:50% 0}
.sc-3 .water{height:62%;border-radius:50% 50% 0 0 / 28px 28px 0 0;background:linear-gradient(180deg,#a8e6ee 0%,#74cfe6 55%,#5fbfe0 100%);box-shadow:0 -5px 0 #dff8fb}
.sc-3 .ripples{height:58%;background-image:${TILES.pondWater};background-size:auto 120px;background-repeat:repeat}
.sc-4{background:linear-gradient(180deg,#3a2f7c 0%,#6a4fb4 34%,#c583c9 62%,#ffb9bd 82%,#ffd9a8 100%)}
.sc-4 .stars{top:0;bottom:auto;height:52%;background-image:${TILES.starsFar};background-size:auto 150px;background-repeat:repeat;-webkit-mask-image:linear-gradient(180deg,#000 55%,transparent);mask-image:linear-gradient(180deg,#000 55%,transparent)}
.sc-4 .far{background-image:${TILES.hillFar}}.sc-4 .near{background-image:${TILES.hillNear}}
.sc-5{background:linear-gradient(180deg,#121741 0%,#232a6a 45%,#454392 78%,#6a62b4 100%)}
.sc-5 .stars{top:0;bottom:auto;height:74%;background-image:${TILES.starsFar};background-size:auto 150px;background-repeat:repeat;-webkit-mask-image:linear-gradient(180deg,#000 60%,transparent);mask-image:linear-gradient(180deg,#000 60%,transparent)}
.sc-5 .far{background-image:${TILES.moonFar}}.sc-5 .near{background-image:${TILES.moonNear}}
.sc-daily{background:linear-gradient(180deg,#bfe6ff 0%,#fff1c9 48%,#ffd9a0 78%,#ffc98a 100%)}
.sc-daily .far{background-image:${TILES.dawnFar}}.sc-daily .near{background-image:${TILES.dawnNear}}
.sc-endless{background:linear-gradient(180deg,#b9e3ff 0%,#e3f4ff 50%,#f3fbf0 100%)}
.sc-endless .far{background-image:${TILES.skyFar}}.sc-endless .near{background-image:${TILES.skyNear}}
.sc-home{background:radial-gradient(120% 70% at 50% 0%,#e3f6ff 0%,#fff7e8 62%,#ffeed6 100%)}
.sc-home .far{background-image:${TILES.homeFar};height:24%}.sc-home .near{background-image:${TILES.homeNear};height:14%}

@keyframes pp-sc-drift{from{transform:translateX(-12%)}to{transform:translateX(22%)}}
@keyframes pp-sc-twinkle{0%,100%{transform:scale(1)}50%{transform:scale(1.12) rotate(8deg)}}
`;
