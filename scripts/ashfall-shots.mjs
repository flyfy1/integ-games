#!/usr/bin/env node
/**
 * Ashfall visual spot-checks: warps to named moments and captures canvas frames.
 * Run: CHROMIUM_PATH=... node scripts/ashfall-shots.mjs [scene,...]
 * Scenes: woods, quarter, foundry, combo, shotgun, roll, boss, phase2
 * Level II scenes: railyard, wastes, cathedral, l2title, l2boss, l2phase2, pillars, hook, l2victory
 */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'test-results', 'ashfall-shots');
await mkdir(out, { recursive: true });
const wanted = (process.argv[2] || 'woods,quarter,foundry,combo,shotgun,boss,phase2').split(',');

const server = await createServer({ root, logLevel: 'error', server: { port: 5197, host: '127.0.0.1' } });
await server.listen();
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on('pageerror', (e) => console.log('PAGEERROR', String(e)));
try {
  const fresh = async (level = 1, start = true) => {
    await page.goto(`http://127.0.0.1:5197/play/ashfall?ashfall-debug${level === 2 ? '&ashfall-level=2' : ''}`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => !!globalThis.__ashfall);
    await page.evaluate((start) => { __ashfall.manual(true); if (start) { __ashfall.start(); __ashfall.step(400); } else __ashfall.step(150); }, start);
  };
  // Drive the boss until it is winding up the given attack (forcing the pick), then let the telegraph mature.
  const forceAttack = (name, into = 0.7) => run(([name, into]) => {
    const b = __ashfall.boss; let n = 0;
    while (n++ < 900 && !(b.state === 'idle' && b.cd < 0.1)) { __ashfall.step(1); __ashfall.player.hp = 100; }
    b.next = name; b.cd = 0; __ashfall.step(1);
    n = 0; while (n++ < 300 && !(b.attack === name && b.state === 'windup' && b.t >= b.windup * into)) { __ashfall.step(1); __ashfall.player.hp = 100; }
  }, [name, into]);
  const canvas = page.locator('.ashfall canvas');
  const snap = async (name) => { await page.evaluate(() => __ashfall.render()); await canvas.screenshot({ path: path.join(out, `${name}.png`) }); };
  const run = (fn, arg) => page.evaluate(fn, arg);
  for (const scene of wanted) {
    const l2 = ['railyard', 'wastes', 'cathedral', 'l2title', 'l2boss', 'l2phase2', 'pillars', 'hook', 'l2victory'].includes(scene);
    await fresh(l2 ? 2 : 1, scene !== 'l2title');
    if (scene === 'l2title') {
      await snap('l2-title');
    } else if (['railyard', 'wastes', 'cathedral'].includes(scene)) {
      for (const [i, x] of { railyard: [300, 1850, 3560], wastes: [4600, 5750, 6650], cathedral: [8650, 10300, 11200] }[scene].entries()) {
        await run((x) => { __ashfall.warp(x); __ashfall.bot(true); __ashfall.step(160); __ashfall.player.hp = 100; }, x);
        await snap(`l2-${scene}-${i}`);
      }
    } else if (['l2boss', 'l2phase2', 'pillars', 'hook'].includes(scene)) {
      await run(() => { __ashfall.warp(12250); __ashfall.step(230); });
      await snap(`${scene}-intro`);
      await run(() => { __ashfall.step(60); });
      if (scene === 'l2phase2') { await run(() => { const b = __ashfall.boss; b.armor = 1; __ashfall.player.x = b.x - 160; __ashfall.player.face = 1; __ashfall.press('shoot'); __ashfall.step(20); }); await snap('l2-transform'); await run(() => __ashfall.step(300)); }
      if (scene === 'pillars' || scene === 'l2phase2') {
        await forceAttack('pillars', 0.9); await snap(`${scene}-pillars-a`);
        await run(() => __ashfall.step(50)); await snap(`${scene}-pillars-b`);
        await run(() => __ashfall.step(30)); await snap(`${scene}-pillars-c`);
        await run(() => __ashfall.step(45)); await snap(`${scene}-pillars-d`);
      }
      if (scene === 'hook' || scene === 'l2boss') {
        await run(() => { __ashfall.player.x = __ashfall.boss.x - 420; });
        await forceAttack('hook', 0.75); await snap(`${scene}-hook-tele`);
        await run(() => __ashfall.step(14)); await snap(`${scene}-hook-fly`);
        await run(() => __ashfall.step(30)); await snap(`${scene}-hook-pull`);
      }
      if (scene === 'l2boss') for (let i = 0; i < 4; i++) { await run(() => { const b = __ashfall.boss; let n = 0; while (n++ < 400 && !(b.state === 'windup' && b.t > b.windup * 0.7)) { __ashfall.step(1); __ashfall.player.hp = 100; } }); const st = await run(() => __ashfall.boss.attack); await snap(`l2boss-tele-${i}-${st}`); await run(() => __ashfall.step(40)); }
    } else if (scene === 'l2victory') {
      await run(() => { const b = __ashfall.boss; __ashfall.warp(12250); __ashfall.step(300); b.phase = 2; b.hp = 1; __ashfall.player.x = b.x - 150; __ashfall.player.face = 1; __ashfall.press('shoot'); __ashfall.step(500); });
      await snap('l2-victory');
    } else if (['woods', 'quarter', 'foundry'].includes(scene)) {
      const x = { woods: 2050, quarter: 4500, foundry: 8150 }[scene];
      await run((x) => { __ashfall.warp(x); __ashfall.bot(true); __ashfall.step(200); }, x);
      await snap(scene);
    } else if (scene === 'combo') {
      await run(() => { __ashfall.warp(760); __ashfall.step(30); const e = __ashfall.enemies[0]; e.x = __ashfall.player.x + 55; e.state = 'chase'; e.cd = 5; });
      const ticks = [0, 4, 7, 9, 13, 19, 22, 26, 34, 38, 41, 46];
      let t = 0;
      for (const at of ticks) {
        await run(([from, to]) => { for (let i = from; i < to; i++) { if (i === 0 || i === 11 || i === 24) __ashfall.press('attack'); __ashfall.step(1); } }, [t, at]);
        t = at; await snap(`combo-${String(at).padStart(2, '0')}`);
      }
    } else if (scene === 'shotgun') {
      await run(() => { __ashfall.warp(8150); __ashfall.step(10); __ashfall.press('shoot'); __ashfall.step(3); });
      await snap('shotgun-a');
      await run(() => { __ashfall.step(4); }); await snap('shotgun-b');
    } else if (scene === 'roll') {
      await run(() => { __ashfall.warp(700); __ashfall.press('roll'); __ashfall.step(8); }); await snap('roll');
    } else if (scene === 'boss' || scene === 'phase2') {
      await run(() => { __ashfall.warp(11250); __ashfall.step(230); });
      await snap('boss-intro');
      await run(() => { __ashfall.step(60); });
      if (scene === 'phase2') { await run(() => { const b = __ashfall.boss; b.armor = 1; __ashfall.press('shoot'); }); await run(() => { __ashfall.player.x = __ashfall.boss.x - 160; __ashfall.player.face = 1; __ashfall.press('shoot'); __ashfall.step(20); }); await snap('transform-a'); await run(() => __ashfall.step(90)); await snap('transform-b'); await run(() => __ashfall.step(200)); }
      // slam impact frame (hammer head must meet the floor at the danger bar)
      await run(() => { const b = __ashfall.boss; let n = 0; while (n++ < 900 && !(b.attack === 'slam' && b.state === 'recover' && b.t > 0.02)) { if (b.state === 'idle' && b.cd < 0.2) { b.cd = 0; } __ashfall.step(1); __ashfall.player.hp = 100; } });
      await snap(`${scene}-slam-impact`);
      for (let i = 0; i < 6; i++) { await run(() => { const b = __ashfall.boss; let n = 0; while (n++ < 400 && !(b.state === 'windup' && b.t > b.windup * 0.7)) __ashfall.step(1); }); const st = await run(() => __ashfall.boss.attack); await snap(`${scene}-tele-${i}-${st}`); await run(() => __ashfall.step(40)); }
    }
    console.log('shot', scene);
  }
} finally { await browser.close(); await server.close(); }
