#!/usr/bin/env node
/**
 * Plus Pals board harness: mounts the board alone (no shell) on a page that exists only inside this script, drives
 * it with a real mouse, and saves screenshots of the states a child sees. Nothing here ships: the page is served by
 * Playwright's router on top of a running dev server.
 *
 *   npx vite --port 5391 &
 *   BASE=http://localhost:5391 OUT=/tmp/agent-tasks/plus-pals/board/shots node scripts/plus-pals-board-shots.mjs
 *   ONLY=drag,cut  picks scenes; SIZES=phone,pad picks viewports.
 */
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { MUTE_ARGS, silenceSpeech } from './silence-speech.mjs';

const base = process.env.BASE ?? 'http://localhost:5391';
const out = process.env.OUT ?? '/tmp/agent-tasks/plus-pals/board/shots';
const only = process.env.ONLY?.split(',');
const sizes = { phone: { width: 360, height: 640 }, pad: { width: 1024, height: 768 }, tiny: { width: 320, height: 568 } }; // tiny only with SIZES=tiny
mkdirSync(out, { recursive: true });

const HTML = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
html,body{margin:0;height:100%;overflow:hidden}
body{display:flex;flex-direction:column;background:linear-gradient(#bfe8ff 0%,#dff5e6 55%,#c9eeb0 100%);font-family:ui-rounded,system-ui,sans-serif}
.bar{height:56px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 12px}
.bar i{width:44px;height:44px;border-radius:50%;background:rgba(255,255,255,.75);box-shadow:0 3px 0 rgba(60,40,90,.15)}
#stage{flex:1;min-height:0;display:flex;flex-direction:column}
#stage.row{flex-direction:row}
.host{flex:1;min-width:0;min-height:0;position:relative}
.gallery{display:grid;gap:6px;padding:10px;overflow:auto;height:100%;box-sizing:border-box}
.gallery>div{aspect-ratio:1}
</style></head><body>
<div class="bar"><i></i><i></i></div><div id="stage"></div><div class="bar"><i></i><i></i><i></i></div>
<script type="module">
import { createBoard } from '/src/games/plus-pals/board.ts';
import { createAudio } from '/src/games/plus-pals/audio.ts';
import { monsterSvg, palSvg, MONSTER_COUNT } from '/src/games/plus-pals/art.ts';
const stage = document.getElementById('stage');
const bars = [...document.querySelectorAll('.bar')];
const services = { storage: { get: (k, f) => f, set() {}, remove() {} }, sound: { muted: true, setMuted() {}, stop() {}, play() {} }, random: Math.random, reportScore() {}, reportComplete() {}, isReducedMotion: false };
window.pp = {
  boards: [], log: [],
  clear() { for (const b of this.boards) b.destroy(); this.boards = []; this.log = []; stage.replaceChildren(); stage.className = ''; bars.forEach(b => b.style.display = ''); },
  mount(puzzle, o = {}) {
    const host = document.createElement('div'); host.className = 'host'; stage.append(host);
    const board = createBoard(host, { ...services, isReducedMotion: !!o.rm }, createAudio(services), { puzzle, lang: 'zh', showDots: o.dots !== false, voice: false, flipped: !!o.flipped, monsterSeeds: o.seeds,
      onChange: (s, m) => this.log.push(['change', m]), onRefused: w => this.log.push(['refused', w]), onWin: () => this.log.push(['win']) });
    this.boards.push(board); return this.boards.length - 1;
  },
  centre(sel, i = 0) { const r = document.querySelectorAll('[data-pp-board]')[i].querySelector(sel).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; },
  gallery(kind, mood) {
    this.clear(); bars.forEach(b => b.style.display = 'none');
    const g = document.createElement('div'); g.className = 'gallery ppb'; stage.append(g);
    const n = kind === 'monsters' ? MONSTER_COUNT : 20;
    g.style.gridTemplateColumns = 'repeat(' + (innerWidth < 500 ? 5 : kind === 'monsters' ? 8 : 10) + ',minmax(0,1fr))';
    for (let i = 0; i < n; i += 1) { const d = document.createElement('div'); d.innerHTML = kind === 'monsters' ? monsterSvg(i, mood ?? ['hungry', 'happy', 'no', 'sleepy', 'cheer'][i % 5], mood === 'cheer' ? undefined : (i % 20) + 1) : palSvg(i + 1, { dots: mood !== 'nodots', mood: ['idle', 'held', 'sad'][mood === 'moods' ? i % 3 : 0] }); g.append(d); }
  }
};
window.ready = true;
</script></body></html>`;

const P = {
  free1: { cols: 3, rows: 2, pieces: [{ value: 1, cell: 0 }, { value: 2, cell: 2 }, { value: 4, cell: 4 }], monsters: [3], cap: 5, adjacency: false, scissors: 0 },
  two: { cols: 3, rows: 2, pieces: [{ value: 1, cell: 0 }, { value: 2, cell: 1 }, { value: 3, cell: 2 }, { value: 4, cell: 3 }, { value: 5, cell: 5 }], monsters: [6, 9], cap: 10, adjacency: false, scissors: 0 },
  three: { cols: 4, rows: 2, pieces: [{ value: 6, cell: 0 }, { value: 4, cell: 1 }, { value: 7, cell: 2 }, { value: 8, cell: 3 }, { value: 9, cell: 5 }, { value: 5, cell: 6 }], monsters: [10, 13, 16], cap: 20, adjacency: false, scissors: 2 },
  adj: { cols: 4, rows: 3, pieces: [{ value: 3, cell: 0 }, { value: 7, cell: 1 }, { value: 2, cell: 3 }, { value: 4, cell: 5 }, { value: 6, cell: 6 }, { value: 1, cell: 8 }, { value: 5, cell: 10 }, { value: 2, cell: 11 }], monsters: [10, 10], cap: 10, adjacency: true, scissors: 0 },
  teens: { cols: 3, rows: 2, pieces: [{ value: 12, cell: 0 }, { value: 7, cell: 1 }, { value: 15, cell: 2 }, { value: 20, cell: 3 }, { value: 10, cell: 4 }, { value: 18, cell: 5 }], monsters: [19, 11], cap: 20, adjacency: false, scissors: 1 },
  cut: { cols: 3, rows: 2, pieces: [{ value: 5, cell: 0 }, { value: 8, cell: 2 }, { value: 14, cell: 4 }], monsters: [3, 6], cap: 20, adjacency: false, scissors: 2 }
};

const browser = await chromium.launch({ args: MUTE_ARGS });
const errors = [];
for (const [sizeName, viewport] of Object.entries(sizes)) {
  if (process.env.SIZES ? !process.env.SIZES.split(',').includes(sizeName) : sizeName === 'tiny') continue;
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, hasTouch: false });
  await context.addInitScript(silenceSpeech);
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(`${sizeName}: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') errors.push(`${sizeName} console: ${m.text()}`); });
  await page.route('**/__pp-board-harness', r => r.fulfill({ contentType: 'text/html', body: HTML }));
  await page.goto(`${base}/__pp-board-harness`);
  await page.waitForFunction(() => window.ready);
  const shot = async name => { await page.screenshot({ path: `${out}/${sizeName}-${name}.png` }); };
  const mount = async (puzzle, o) => { await page.evaluate(([p, opt]) => { window.pp.clear(); window.pp.mount(p, opt); }, [puzzle, o ?? {}]); await page.waitForTimeout(250); };
  const centre = (sel, i = 0) => page.evaluate(([s, k]) => window.pp.centre(s, k), [sel, i]);
  const drag = async (from, to, { hold = false, steps = 12 } = {}) => {
    const a = await centre(from), b = typeof to === 'string' ? await centre(to) : to;
    await page.mouse.move(a.x, a.y); await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps });
    if (!hold) await page.mouse.up();
  };
  const scenes = {
    async free1() { await mount(P.free1, { seeds: [3] }); await shot('01-free-one-monster'); },
    async two() { await mount(P.two, { seeds: [12, 25] }); await shot('02-two-monsters'); },
    async three() { await mount(P.three, { seeds: [6, 18, 31] }); await shot('02b-three-monsters'); },
    async adj() { await mount(P.adj, { seeds: [9, 22] }); await shot('03-adjacency'); },
    async teens() { await mount(P.teens, { seeds: [14, 37] }); await shot('04-teens'); },
    async nodots() { await mount(P.two, { seeds: [12, 25], dots: false }); await shot('04b-no-dots'); },
    async drag() {
      await mount(P.two, { seeds: [12, 25] });
      const b = await centre('[data-pp-pal="5"]');
      await drag('[data-pp-pal="1"]', { x: b.x - 34, y: b.y - 26 }, { hold: true });
      await page.waitForTimeout(250); await shot('05-mid-drag'); await page.mouse.up();
      await page.waitForTimeout(140); await shot('05b-merge-dots-flowing');
      await page.waitForTimeout(900); await shot('05c-merged');
      await mount(P.adj, { seeds: [9, 22] });
      const t = await centre('[data-pp-pal="2"]');
      await drag('[data-pp-pal="1"]', { x: t.x - 30, y: t.y - 8 }, { hold: true });
      await page.waitForTimeout(250); await shot('05d-mid-drag-adjacency'); await page.mouse.up();
      await page.waitForTimeout(700); await shot('05e-made-ten');
    },
    async feed() {
      await mount(P.two, { seeds: [12, 25] });
      await drag('[data-pp-pal="1"]', '[data-pp-pal="5"]'); await page.waitForTimeout(900);
      const m = await centre('[data-pp-monster="1"]');
      await drag('[data-pp-pal="5"]', { x: m.x + 10, y: m.y + 60 }, { hold: true }); await page.waitForTimeout(200); await shot('06-near-monster');
      await page.mouse.move(m.x, m.y + 10, { steps: 4 }); await page.mouse.up();
      await page.waitForTimeout(520); await shot('06b-munch');
      await page.waitForTimeout(1200); await shot('06c-fed-sleepy');
    },
    async refuse() {
      await mount(P.two, { seeds: [12, 25] });
      await drag('[data-pp-pal="2"]', '[data-pp-monster="2"]'); await page.waitForTimeout(260); await shot('07-refusal-too-few');
      await mount({ ...P.free1, pieces: [{ value: 3, cell: 0 }, { value: 4, cell: 1 }, { value: 2, cell: 4 }] }, { seeds: [3] });
      await drag('[data-pp-pal="1"]', '[data-pp-pal="2"]'); await page.waitForTimeout(170); await shot('07b-refusal-too-big');
      await mount(P.adj, { seeds: [9, 22] });
      await drag('[data-pp-pal="1"]', '[data-pp-pal="5"]'); await page.waitForTimeout(200); await shot('07c-refusal-not-adjacent');
    },
    async cut() {
      await mount(P.cut, { seeds: [5, 28] });
      await page.evaluate(() => window.pp.boards[0].armScissors(true));
      await page.waitForTimeout(200); await shot('08-scissors-armed');
      const a = await centre('[data-pp-pal="1"]'); await page.mouse.click(a.x, a.y);
      await page.waitForTimeout(450); await shot('08b-scissors-chooser');
      const d = await centre('[data-pp-cut-dot="3"]'); await page.mouse.click(d.x, d.y);
      await page.waitForTimeout(350); await shot('08c-scissors-chooser-moved');
      const ok = await centre('[data-pp-cut-ok]'); await page.mouse.click(ok.x, ok.y);
      await page.waitForTimeout(600); await shot('08d-after-split');
      await page.evaluate(() => window.pp.boards[0].armScissors(true));
      const c = await centre('[data-pp-pal="3"]'); await page.mouse.click(c.x, c.y);
      await page.waitForTimeout(450); await shot('08e-scissors-chooser-14');
    },
    async flipped() {
      await page.evaluate(([p]) => { window.pp.clear(); document.querySelectorAll('.bar').forEach(b => b.style.display = 'none'); if (innerWidth > innerHeight) document.getElementById('stage').className = ''; window.pp.mount(p, { flipped: true, seeds: [7] }); window.pp.mount(p, { seeds: [7] }); }, [P.two]);
      await page.waitForTimeout(300);
      // Both players at once: one mouse can only prove the far board maps the pointer the right way round.
      const b = await centre('[data-pp-pal="4"]', 0);
      await drag('[data-pp-pal="2"]', { x: b.x + 30, y: b.y + 20 }, { hold: true }); await page.waitForTimeout(250);
      await shot('09-flipped-versus'); await page.mouse.up(); await page.waitForTimeout(900);
      const log = await page.evaluate(() => window.pp.log);
      if (!log.some(l => l[0] === 'change' && l[1]?.t === 'merge')) errors.push(`${sizeName}: drag on the flipped board did not merge`);
    },
    async hint() {
      await mount(P.two, { seeds: [12, 25] });
      await page.evaluate(() => window.pp.boards[0].hint({ t: 'merge', a: 2, b: 4 }));
      await page.waitForTimeout(900); await shot('10-hint');
    },
    async win() {
      await mount({ ...P.free1, pieces: [{ value: 3, cell: 1 }, { value: 2, cell: 5 }] }, { seeds: [3] });
      await drag('[data-pp-pal="1"]', '[data-pp-monster="1"]'); await page.waitForTimeout(1500); await shot('11-win-cheer');
      const log = await page.evaluate(() => window.pp.log);
      if (log.filter(l => l[0] === 'win').length !== 1) errors.push(`${sizeName}: win fired ${log.filter(l => l[0] === 'win').length} times`);
    },
    async calm() {
      // Reduced motion: the same moves, no travel; the board must end in the same picture.
      await mount(P.two, { seeds: [12, 25], rm: true });
      await drag('[data-pp-pal="1"]', '[data-pp-pal="5"]'); await page.waitForTimeout(80);
      await drag('[data-pp-pal="5"]', '[data-pp-monster="1"]'); await page.waitForTimeout(120); await shot('13-reduced-motion');
      const sizes = await page.evaluate(() => [...document.querySelectorAll('[data-pp-pal]')].map(e => Math.round(e.getBoundingClientRect().width)));
      console.log(`${sizeName}: pal size ${Math.min(...sizes)} px`);
    },
    async art() {
      await page.evaluate(() => window.pp.gallery('monsters')); await page.waitForTimeout(150); await shot('20-monsters-moods');
      await page.evaluate(() => window.pp.gallery('monsters', 'hungry')); await page.waitForTimeout(150); await shot('21-monsters-hungry');
      await page.evaluate(() => window.pp.gallery('pals')); await page.waitForTimeout(150); await shot('22-pals');
      await page.evaluate(() => window.pp.gallery('pals', 'nodots')); await page.waitForTimeout(150); await shot('23-pals-no-dots');
    }
  };
  for (const [name, run] of Object.entries(scenes)) { if (only && !only.includes(name)) continue; await run(); }
  await context.close();
}
// Two players at once: two real touch points, one on each board, moved and lifted together.
if (!only || only.includes('multi')) {
  const context = await browser.newContext({ viewport: sizes.pad, hasTouch: true });
  await context.addInitScript(silenceSpeech);
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(`multi: ${e.message}`));
  await page.route('**/__pp-board-harness', r => r.fulfill({ contentType: 'text/html', body: HTML }));
  await page.goto(`${base}/__pp-board-harness`);
  await page.waitForFunction(() => window.ready);
  await page.evaluate(([p]) => { window.pp.clear(); window.pp.mount(p, { flipped: true }); window.pp.mount(p, {}); }, [P.two]);
  await page.waitForTimeout(300);
  const at = (sel, i) => page.evaluate(([s, k]) => window.pp.centre(s, k), [sel, i]);
  const a0 = await at('[data-pp-pal="1"]', 0), a1 = await at('[data-pp-pal="2"]', 0), b0 = await at('[data-pp-pal="3"]', 1), b1 = await at('[data-pp-pal="4"]', 1);
  const cdp = await context.newCDPSession(page);
  const pts = k => [{ x: a0.x + (a1.x - a0.x) * k, y: a0.y + (a1.y - a0.y) * k, id: 1 }, { x: b0.x + (b1.x - b0.x) * k, y: b0.y + (b1.y - b0.y) * k, id: 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(0) });
  for (let i = 1; i <= 10; i += 1) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(i / 10) }); await page.waitForTimeout(16); }
  await page.screenshot({ path: `${out}/pad-12-two-players-dragging.png` });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(900);
  const sums = await page.evaluate(() => window.pp.boards.map(b => b.getState().pieces.map(p => p.value).sort((x, y) => x - y).join(',')));
  if (sums[0] !== '3,3,4,5' || sums[1] !== '1,2,5,7') errors.push(`multi-touch: boards ended as ${JSON.stringify(sums)}`);
  else console.log('multi-touch: both boards merged at once', JSON.stringify(sums));
  await context.close();
}
await browser.close();
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log(`shots in ${out}`);
