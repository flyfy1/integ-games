#!/usr/bin/env node
/**
 * Capture real, locally-rendered game art. The foreground in every exported
 * image is a screenshot of the mounted game canvas or 2048 board; the small
 * compositor only supplies a blurred crop behind portrait canvases so covers
 * remain useful 16:9 thumbnails.
 *
 * Run: node scripts/capture-game-art.mjs
 */
import { mkdir, readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MUTE_ARGS, silenceSpeech } from './silence-speech.mjs';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = path.join(root, 'public', 'game-art');
const slugs = [
  'merge-2048', 'block-drop', 'snake', 'mines', 'solitaire', 'sudoku', 'word-grid', 'memory', 'stack', 'flap',
  'breakout', 'invaders', 'runner', 'platformer', 'drive', 'fruit-merge', 'bubble', 'hex-puzzle', 'knife', 'arena', 'ashfall', 'pad-pals', 'tank-clash', 'tank-brawl-opus', 'pelican-bike', 'capital-quiz', 'midnight-kitchen', 'lantern-works', 'ant-raid', 'tide-bell', 'shove-pond', 'pebble-putt', 'plus-pals', 'frost-glide'
];
const selectedSlugs = process.env.ONLY ? process.env.ONLY.split(',').filter((slug) => slugs.includes(slug)) : slugs;
if (!selectedSlugs.length) throw new Error('ONLY did not contain a known game slug');

const framing = {
  'merge-2048': { fit: 'contain', position: 'center center' },
  'midnight-kitchen': { iconPosition: '2% center' }, 'shove-pond': { position: 'center 50%', iconPosition: 'center center' }, 'tide-bell': { position: 'center center', iconPosition: 'center center' }, 'frost-glide': { fit: 'contain', position: 'center center', iconPosition: 'center center' }, 'ant-raid': { position: 'center center', iconPosition: '64% center' }, 'lantern-works': { position: 'center 55%', iconPosition: 'center center' }, 'block-drop': { fit: 'contain', position: 'center center', iconPosition: 'center 70%' }, 'capital-quiz': { fit: 'contain', position: 'center center', iconPosition: 'center 38%' }, 'pelican-bike': { position: 'center 60%', iconPosition: '18% 80%' }, snake: { position: 'center 58%' }, mines: { position: 'center center' },
  solitaire: { position: 'center 42%' }, sudoku: { position: 'center 48%' }, 'word-grid': { position: 'center 44%' }, memory: { position: 'center 52%' },
  stack: { position: 'center 84%' }, flap: { position: 'center 52%' }, breakout: { position: 'center 36%' }, invaders: { position: 'center 20%' },
  runner: { position: 'center 84%', delay: 900 }, platformer: { position: 'center 70%' }, drive: { position: 'center 56%' },
  'fruit-merge': { fit: 'contain', position: 'center center', iconPosition: 'center 4%' }, 'pebble-putt': { position: 'center 50%', iconPosition: '50% 50%' }, 'plus-pals': { position: 'center center', iconPosition: 'center center' }, bubble: { position: 'center 45%' }, 'hex-puzzle': { fit: 'contain', position: 'center center' }, knife: { position: 'center 43%' }, arena: { position: 'center 46%', iconPosition: 'center 50%' }, ashfall: { position: 'center 60%', iconPosition: '72% 45%' }
};

// Pebble Putt's icon: a close square on the raked stone and its rings.
async function pebblePuttIcon(page) {
  const clip = await page.evaluate(() => {
    const el = document.querySelector('[data-pebble-putt]'), pp = el.__pp, r = el.querySelector('canvas').getBoundingClientRect();
    const c = pp.project(0, 5.4), e = pp.project(0, 7.2);
    const half = Math.max(40, Math.hypot(e.x - c.x, e.y - c.y) * 1.25);
    return { x: r.left + window.scrollX + c.x - half, y: r.top + window.scrollY + c.y - half, width: half * 2, height: half * 2 };
  });
  return page.screenshot({ type: 'png', clip });
}

/** Plus Pals icon: a close crop of the hungry monster and its sign. */
async function plusPalsIcon(page) {
  const clip = await page.evaluate(() => {
    const mon = document.querySelector('[data-pp-monster="1"]').getBoundingClientRect();
    const side = mon.width * 0.98;
    return { x: mon.left + mon.width / 2 - side / 2 + window.scrollX, y: mon.top + mon.height * 0.56 - side / 2 + window.scrollY, width: side, height: side };
  });
  return page.screenshot({ type: 'png', clip });
}

async function clickCanvas(target, x, y, width = 360, height = 560) {
  const box = await target.boundingBox();
  if (!box) throw new Error('game canvas had no bounding box');
  await target.click({ position: { x: x / width * box.width, y: y / height * box.height } });
}

const safeInteraction = {
  // Plus Pals (DOM and SVG, no canvas): Star Hill's stepping-stone level 4-7 two moves in: a golden ten has just been
  // made, two more pals wait on their stones, and the monster is hungry for a 10. The shell's bars are hidden.
  'plus-pals': async (page) => {
    const root = '[data-plus-pals]';
    await page.waitForFunction((selector) => !!document.querySelector(selector)?.__pp, root);
    await page.addStyleTag({ content: '.pp-top,.pp-bar{display:none!important}' });
    await page.evaluate((selector) => { const pp = document.querySelector(selector).__pp; pp.start('4-7'); pp.step(); pp.step(); }, root);
    await page.waitForTimeout(900);
  },
  // Tide Bell: Last Light part-way through its solution (high water, wood on the current), with the HUD hidden.
  'tide-bell': async (page) => {
    const root = '[data-tide-bell]';
    await page.waitForFunction((selector) => !!document.querySelector(selector)?.__tb, root);
    await page.addStyleTag({ content: '.tb-top,.tb-lesson,.tb-bar,.tb-banner{display:none!important}' });
    await page.evaluate((selector) => {
      const el = document.querySelector(selector);
      el.__tb.start('4-5');
      for (const d of 'DRRDDRUURRLLDLUDDR') el.dispatchEvent(new KeyboardEvent('keydown', { key: { U: 'ArrowUp', D: 'ArrowDown', L: 'ArrowLeft', R: 'ArrowRight' }[d], bubbles: true }));
    }, root);
    await page.waitForTimeout(400);
  },
  // Frost Glide: the last level part-way through its shortest solution (shards and gates in play), with the HUD hidden.
  'frost-glide': async (page) => {
    const root = '[data-frost-glide]';
    await page.waitForFunction((selector) => !!document.querySelector(selector)?.__fg, root);
    await page.addStyleTag({ content: '.fg-head,.fg-bar,.fg-banner{display:none!important}' });
    await page.evaluate((selector) => {
      const el = document.querySelector(selector), fg = el.__fg;
      fg.start(fg.total);
      const moves = fg.solution();
      for (const d of moves.slice(0, Math.floor(moves.length * 0.4))) el.dispatchEvent(new KeyboardEvent('keydown', { key: { U: 'ArrowUp', D: 'ArrowDown', L: 'ArrowLeft', R: 'ArrowRight' }[d], bubbles: true }));
    }, root);
    await page.waitForTimeout(400);
  },
  // Pebble Putt (WebGL): the raked stone of hole 2 at golden hour, mid-aim, the dotted preview banking off the board.
  'pebble-putt': async (page) => {
    const root = '[data-pebble-putt]';
    await page.waitForFunction((selector) => !!document.querySelector(selector)?.__pp?.gl, root, { timeout: 15000 });
    await page.evaluate((selector) => {
      const pp = document.querySelector(selector).__pp;
      pp.unlockAll(); pp.openHole(2, 'solo');
      pp.play.kbAim = { angle: 63, power: 0.875 };
    }, root);
    await page.addStyleTag({ content: '.pp-hud,.pp-caption,.pp-ghost,.pp-toast{display:none!important}' });
    await page.waitForTimeout(1200);
  },
  // Stages the Thousand-Lantern Night finale mid-run from a stored solution: every machine working, lit lanterns on the belts.
  'lantern-works': async (page) => {
    const root = '[data-lantern-works]';
    await page.waitForFunction((selector) => !!document.querySelector(selector)?.__lw, root);
    await page.evaluate(async (selector) => {
      const lw = document.querySelector(selector).__lw;
      lw.unlockAll(); lw.openLevel('4-5'); lw.closeCard();
      const { parseScript } = await import('/src/games/lantern-works/script.ts');
      const { SOLUTIONS } = await import('/tests/lantern-works-solutions.ts');
      for (const t of parseScript(SOLUTIONS['4-5'].market)) if (t.at === 0) lw.edit(t.edit);
      const { step } = await import('/src/games/lantern-works/sim.ts');
      lw.run(); lw.run();
      for (let i = 0; i < 27; i++) step(lw.play.sim);
    }, root);
    await page.waitForTimeout(500);
  },
  // Stages a mid-night countertop through the game's debug handle: a built-up kitchen facing a mixed wave.
  'midnight-kitchen': async (page) => {
    const root = '[data-midnight-kitchen]';
    await page.waitForFunction((selector) => !!document.querySelector(selector)?.__mk, root);
    await page.evaluate(async (selector) => {
      const mk = document.querySelector(selector).__mk;
      const data = await import('/src/games/midnight-kitchen/data/index.ts');
      const story = await import('/src/games/midnight-kitchen/story.ts');
      for (const level of data.LEVEL_LIST) mk.save.levels[level.id] = { win: true, flawless: true, bonus: false, bestTime: 100 };
      mk.save.owned = Object.keys(data.DEFENDERS);
      mk.save.scenes = Object.keys(story.SCENES);
      mk.save.coach.off = true;
      mk.go('loadout', { level: 'c1-4' });
    }, root);
    await page.waitForTimeout(400);
    await page.locator(`${root} [data-action=start]`).click();
    await page.waitForFunction((selector) => !!document.querySelector(selector)?.__mk.session, root);
    await page.addStyleTag({ content: '.mk-toasts,.mk-bark,.mk-recipe-toast,.mk-banner,.mk-info,.mk-coach-layer,.mk-coach{display:none!important}' });
    await page.evaluate(async (selector) => {
      const sim = document.querySelector(selector).__mk.session.sim;
      const S = await import('/src/games/midnight-kitchen/sim.ts');
      const defenders = [['burner', 0, 0, 2], ['burner', 0, 1, 0], ['burner', 0, 2, 1], ['burner', 0, 3, 0], ['burner', 0, 4, 1], ['pepper', 1, 0, 2], ['pepper', 1, 1, 1], ['egg', 1, 2, 0], ['pepper', 1, 3, 0], ['ice', 1, 4, 1],
        ['egg', 2, 0, 1], ['kettle', 2, 1, 0], ['honey', 2, 2, 0], ['whisk', 2, 3, 2], ['garlic', 2, 4, 0], ['toaster', 3, 0, 0], ['onion', 3, 1, 1], ['dough', 4, 0, 2], ['dough', 4, 1, 0], ['dough', 4, 2, 1], ['dough', 4, 3, 0]];
      const pests = [['ant', 0, 5.2], ['shieldant', 0, 6.4], ['ant', 1, 5.3], ['roach', 1, 7.4], ['fruitfly', 2, 6.2], ['slug', 2, 8.1], ['mouse', 3, 7.6], ['weevil', 4, 6.8], ['ant', 4, 8.4], ['moth', 1, 8.6]];
      sim.heat = 99999;
      for (const [id, col, lane, tier] of defenders) {
        if (!sim.cards.find((card) => card.def === id)) sim.cards.push({ def: id, cooldown: 0, total: 1 });
        for (const card of sim.cards) card.cooldown = 0;
        if (S.place(sim, id, col, lane).ok) for (let step = 0; step < tier; step += 1) S.upgrade(sim, col, lane);
      }
      sim.heat = 175;
      sim.enemies.length = 0;
      for (const [id, lane, x] of pests) S.spawnEnemy(sim, id, lane, x);
    }, root);
    await page.waitForTimeout(1600);
  },
  // Stages a puzzle mid-run through the game's debug handle: 2-4, the cube on its way home past a full spider.
  'ant-raid': async (page) => {
    const root = '[data-ant-raid]';
    await page.waitForFunction((selector) => !!document.querySelector(selector)?.__ar, root);
    await page.evaluate((selector) => { document.querySelector(selector).__ar.stage('2-4', 2.6); }, root);
    await page.addStyleTag({ content: '.ar-hud{display:none!important}' });
    await page.waitForTimeout(900);
  },
  // Stages a mid-match plan through the game's handle: a crowned leader, a wobbling rim and a shove lined up.
  'shove-pond': async (page) => {
    await page.waitForFunction(() => !!document.querySelector('[data-shove-pond]')?.__sp);
    await page.evaluate(() => document.querySelector('[data-shove-pond]').__sp.stage());
    await page.waitForTimeout(500);
  },
  'pelican-bike': async (page) => { await page.keyboard.press('Space'); await page.waitForTimeout(600); await page.keyboard.press('Enter'); await page.waitForTimeout(2600); await page.keyboard.down('ArrowRight'); await page.waitForTimeout(2300); await page.keyboard.press('Space'); await page.waitForTimeout(260); await page.keyboard.up('ArrowRight'); },
  'capital-quiz': async (page) => { await page.locator('.cq-mode[data-mode]').nth(1).click(); await page.waitForTimeout(900); },
  'tank-brawl-opus': async (page) => { await page.waitForFunction(() => !!globalThis.__tankBrawl); await page.keyboard.press('Space'); await page.waitForTimeout(3600); await page.keyboard.down('KeyD'); await page.keyboard.down('ArrowLeft'); await page.keyboard.down('KeyF'); await page.keyboard.down('KeyK'); await page.waitForTimeout(900); await page.keyboard.up('KeyD'); await page.keyboard.up('ArrowLeft'); await page.keyboard.up('KeyF'); await page.keyboard.up('KeyK'); },
  'tank-clash': async (page) => { await page.locator('[data-tank-clash] [data-id="start-battle"]').click(); await page.waitForTimeout(2600); await page.keyboard.down('KeyW'); await page.waitForTimeout(500); await page.keyboard.press('Space'); await page.keyboard.up('KeyW'); await page.keyboard.down('KeyD'); await page.waitForTimeout(700); await page.keyboard.press('Space'); await page.keyboard.up('KeyD'); await page.waitForTimeout(300); },
  'pad-pals': async (page) => { await page.keyboard.press('Space'); await page.waitForTimeout(200); await page.keyboard.press('Space'); await page.waitForTimeout(2200); await page.keyboard.press('Space'); await page.waitForTimeout(250); await page.keyboard.press('Space'); await page.waitForTimeout(250); },
  'merge-2048': async (page) => { for (const key of ['ArrowLeft', 'ArrowDown', 'ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowDown', 'ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowDown']) { await page.keyboard.press(key); await page.waitForTimeout(210); } },
  'block-drop': async (page) => { const plan = [['ArrowLeft', 4], ['ArrowRight', 4], ['ArrowLeft', 2], ['ArrowRight', 2], ['ArrowLeft', 0], ['ArrowLeft', 3], ['ArrowRight', 3], ['ArrowRight', 1]]; for (const [key, times] of plan) { for (let i = 0; i < times; i++) { await page.keyboard.press(key); await page.waitForTimeout(40); } await page.keyboard.press('Space'); await page.waitForTimeout(260); } await page.keyboard.press('ArrowUp'); await page.waitForTimeout(500); },
  snake: async (page) => { await page.keyboard.press('ArrowDown'); },
  // The capture context fixes the seed below; cell (4,4) is known safe and often cascades.
  mines: async (_page, target) => { await clickCanvas(target, 299, 299, 600, 600); },
  solitaire: async (page, target) => { await target.click({ position: { x: 50, y: 55 } }); },
  sudoku: async (page, target) => { await target.click({ position: { x: 150, y: 150 } }); await page.keyboard.press('1'); },
  'word-grid': async (page, target) => { await target.hover({ position: { x: 90, y: 90 } }); },
  memory: async (page, target) => { await target.click({ position: { x: 55, y: 110 } }); },
  stack: async (page) => { await page.waitForTimeout(430); await page.keyboard.press('Space'); },
  flap: async (page) => { await page.keyboard.press('Space'); await page.waitForTimeout(90); },
  breakout: async (page, target) => { await target.hover({ position: { x: 210, y: 500 } }); },
  invaders: async (page) => { await page.keyboard.press('Space'); },
  runner: async (page) => { await page.keyboard.press('ArrowRight'); },
  platformer: async (page) => { await page.keyboard.press('ArrowRight'); await page.keyboard.press('Space'); },
  drive: async (page) => { await page.keyboard.down('ArrowRight'); await page.waitForTimeout(70); await page.keyboard.up('ArrowRight'); },
  'fruit-merge': async (page) => { const plan = [['ArrowLeft', 500], ['ArrowRight', 900], ['ArrowLeft', 300], ['ArrowLeft', 500], ['ArrowRight', 700], ['ArrowRight', 300], ['ArrowLeft', 800], ['ArrowRight', 500], ['ArrowLeft', 200], ['ArrowRight', 600], ['ArrowLeft', 500], ['ArrowRight', 250]]; for (const [key, hold] of plan) { await page.keyboard.down(key); await page.waitForTimeout(hold); await page.keyboard.up(key); await page.keyboard.press('Space'); await page.waitForTimeout(650); } await page.waitForTimeout(700); },
  bubble: async (page) => { await page.keyboard.press('Space'); },
  'hex-puzzle': async (page, target) => {
    // This cabinet intentionally builds its board in restart(); use the real shell control first.
    await page.locator('[data-action="restart"]').first().click();
    await clickCanvas(target, 38, 470);
    await clickCanvas(target, 180, 180);
  },
  knife: async (page) => { await page.keyboard.press('Space'); },
  arena: async (page) => { for (const key of ['ArrowRight', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp']) { await page.keyboard.down(key); await page.waitForTimeout(2600); await page.keyboard.up(key); await page.keyboard.press('1'); await page.waitForTimeout(450); } },
  // Ashfall's title screen is mostly type; use its debug hook to frame a real boss-arena moment instead.
  ashfall: async (page) => {
    await page.waitForFunction(() => !!globalThis.__ashfall);
    await page.evaluate(() => { const a = globalThis.__ashfall; a.manual(true); a.start(); a.step(30); a.warp(11250); a.step(330); const b = a.boss; let n = 0; while (n++ < 600 && !(b.state === 'windup' && b.attack === 'slam' && b.t > b.windup * 0.75)) a.step(1); a.player.x = b.x + b.face * 330; a.player.face = -b.face; a.press('shoot'); a.step(4); b.flash = 0; for (const e of a.enemies) e.flash = 0; a.render(); });
  }
};

// Crumb Raiders' icon is a close-up, not the yard: four ants carrying the strawberry home along a scent trail (1-6).
async function antRaidIcon(page) {
  const clip = await page.evaluate(async () => {
    const ar = document.querySelector('[data-ant-raid]').__ar;
    ar.stage('1-6', 1.9);
    const S = await import('/src/games/ant-raid/puzzle/sim.ts');
    const run = ar.session.run;
    const pose = S.itemPose(run, run.items[1]);
    ar.renderer.clean = true;
    return ar.clip(pose.x, pose.y, 2.1);
  });
  await page.addStyleTag({ content: '.ar-hud{display:none!important}' });
  await page.waitForTimeout(500);
  return page.screenshot({ type: 'png', clip });
}

function jpegSize(buffer) {
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8) throw new Error('not a JPEG');
  for (let index = 2; index < buffer.length - 9;) {
    if (buffer[index] !== 0xff) { index++; continue; }
    const marker = buffer[index + 1];
    const length = buffer.readUInt16BE(index + 2);
    if (marker >= 0xc0 && marker <= 0xc3) return { width: buffer.readUInt16BE(index + 7), height: buffer.readUInt16BE(index + 5) };
    index += 2 + length;
  }
  throw new Error('JPEG dimensions not found');
}

async function writeComposite(composer, source, destination, width, height, { icon = false, fit = 'cover', position = 'center center', mime = 'image/png' } = {}) {
  const data = `data:${mime};base64,${source.toString('base64')}`;
  await composer.setViewportSize({ width, height });
  await composer.setContent(`<!doctype html><style>
    *{box-sizing:border-box}body{margin:0;background:#090d18;overflow:hidden}
    #art{position:relative;width:${width}px;height:${height}px;overflow:hidden;background:#10192b}
    .back{position:absolute;inset:-16px;background-image:url('${data}');background-size:cover;background-position:center;filter:blur(${icon ? 8 : 15}px);opacity:.5;transform:scale(1.12)}
    .shade{position:absolute;inset:0;background:linear-gradient(135deg,#090d183d,#090d18a0)}
    .game{position:absolute;inset:${icon ? '4px' : '8px'};width:calc(100% - ${icon ? 8 : 16}px);height:calc(100% - ${icon ? 8 : 16}px);object-fit:${fit};object-position:${position};border-radius:14px;filter:drop-shadow(0 12px 20px #0008)}
  </style><div id="art"><div class="back"></div><div class="shade"></div><img class="game" src="${data}" alt=""></div>`);
  await composer.locator('#art').screenshot({ path: destination, type: 'jpeg', quality: icon ? 80 : 78 });
}

async function verify() {
  const names = await readdir(outputDir);
  const expected = slugs.flatMap((slug) => [`${slug}-cover.jpg`, `${slug}-icon.jpg`]);
  const missing = expected.filter((name) => !names.includes(name));
  if (missing.length) throw new Error(`missing artwork: ${missing.join(', ')}`);
  let total = 0;
  for (const slug of slugs) {
    for (const [suffix, width, height, limit] of [['cover', 640, 360, 90_000], ['icon', 96, 96, 30_000]]) {
      const filename = path.join(outputDir, `${slug}-${suffix}.jpg`);
      const [info, buffer] = await Promise.all([stat(filename), readFile(filename)]);
      const dimensions = jpegSize(buffer);
      if (!info.size || info.size > limit) throw new Error(`${path.basename(filename)} has unexpected size ${info.size}`);
      if (dimensions.width !== width || dimensions.height !== height) throw new Error(`${path.basename(filename)} is ${dimensions.width}×${dimensions.height}, expected ${width}×${height}`);
      total += info.size;
    }
  }
  if (total > 2_400_000) throw new Error(`artwork total ${total} is unexpectedly large`);
  console.log(`Verified ${expected.length} JPEGs (${Math.round(total / 1024)} KiB total).`);
}

// ART_PORT lets a second checkout capture while another one holds 5189.
const port = Number(process.env.ART_PORT ?? 5189);
const vite = await createServer({ root, logLevel: 'error', server: { host: '127.0.0.1', port, strictPort: true } });
let browser;
try {
  await mkdir(outputDir, { recursive: true });
  await vite.listen();
  // WebGL games need a GL backend in headless Chromium; software SwiftShader is enough for a still frame.
  const glArgs = selectedSlugs.includes('pebble-putt') ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [];
  browser = await chromium.launch({ headless: true, args: [...glArgs, ...MUTE_ARGS], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await context.addInitScript(silenceSpeech); // a speaking game (Plus Pals) must not talk on the machine taking the pictures
  const page = await context.newPage();
  await page.addInitScript(() => {
    // Fixed only in this ephemeral capture profile, making the mines reveal reproducible.
    try { localStorage.setItem('integ-games:v1:game:mines:seed', JSON.stringify(123456)); } catch { /* origin not ready */ }
  });
  const composer = await context.newPage();
  for (const slug of selectedSlugs) {
    await page.goto(`http://127.0.0.1:${port}/play/${slug}${slug === 'ashfall' ? '?ashfall-debug' : ''}`, { waitUntil: 'networkidle' });
    await page.locator('[data-stage]').waitFor({ state: 'visible' });
    await page.waitForFunction(() => !document.querySelector('[data-stage][aria-busy]'));
    const target = page.locator(slug === 'merge-2048' ? '.merge-game' : slug === 'capital-quiz' ? '.game-stage [data-cq]' : slug === 'plus-pals' ? '.game-stage [data-plus-pals]' : '.game-stage canvas').first();
    await target.waitFor({ state: 'visible' });
    await page.locator('.game-stage [tabindex]').first().focus({ timeout: 1500 }).catch(() => {});
    await safeInteraction[slug](page, target);
    const frame = framing[slug] ?? {};
    await page.waitForTimeout(110 + (frame.delay ?? 0));
    const source = await target.screenshot({ type: 'png' });
    const coverPath = path.join(outputDir, `${slug}-cover.jpg`);
    await writeComposite(composer, source, coverPath, 640, 360, frame);
    // Fruit Orbit's falling subject occupies a narrow part of a tall board; its
    // cover keeps both fruits legible, so it is the most recognisable icon crop.
    // Lantern Works' icon is a close-up of the finale's red stall and its wick, not the whole workshop.
    const iconSource = slug === 'lantern-works' ? await page.screenshot({ type: 'png', clip: await page.evaluate(() => document.querySelector('[data-lantern-works]').__lw.clip(6, 0, 9, 3)) })
      : slug === 'ant-raid' ? await antRaidIcon(page)
      : slug === 'tide-bell' ? await page.screenshot({ type: 'png', clip: await page.evaluate(() => document.querySelector('[data-tide-bell]').__tb.clip(5, 2, 1.6, -0.1)) })
      : slug === 'shove-pond' ? await page.screenshot({ type: 'png', clip: await page.evaluate(() => document.querySelector('[data-shove-pond]').__sp.clip()) })
      : slug === 'pebble-putt' ? await pebblePuttIcon(page)
      : slug === 'frost-glide' ? await page.screenshot({ type: 'png', clip: await page.evaluate(() => { const fg = document.querySelector('[data-frost-glide]').__fg; return fg.clip(fg.state.x, fg.state.y, 2.4); }) })
      : slug === 'plus-pals' ? await plusPalsIcon(page)
      : (slug === 'fruit-merge' || slug === 'midnight-kitchen') ? await readFile(coverPath) : source;
    await writeComposite(composer, iconSource, path.join(outputDir, `${slug}-icon.jpg`), 96, 96, { icon: true, position: slug === 'fruit-merge' || slug === 'ant-raid' ? 'center center' : frame.iconPosition ?? frame.position, mime: (slug === 'fruit-merge' || slug === 'midnight-kitchen') ? 'image/jpeg' : 'image/png' });
    console.log(`Captured ${slug}`);
  }
  await verify();
  await context.close();
} finally {
  await browser?.close();
  await vite.close();
}
