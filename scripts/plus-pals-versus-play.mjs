#!/usr/bin/env node
/**
 * Plus Pals versus, played for real: opens the game on a running dev server, goes into Versus and plays whole
 * matches with touch points sent through the browser's own input pipeline (two fingers at once in the race).
 * Saves a screenshot of every state worth looking at and fails on any console or page error.
 *
 *   npx vite --port 5393 &
 *   BASE=http://localhost:5393 OUT=/tmp/agent-tasks/plus-pals/versus/shots node scripts/plus-pals-versus-play.mjs
 *   SIZES=phone,pad-flat  picks viewports; ONLY=race,turns,robot picks matches; LANG_=en-US for English.
 */
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const base = process.env.BASE ?? 'http://localhost:5393';
const out = process.env.OUT ?? '/tmp/agent-tasks/plus-pals/versus/shots';
const only = (process.env.ONLY ?? 'setup,race,turns,robot').split(',');
const locale = process.env.LANG_ ?? 'zh-CN';
const all = {
  'pad-flat': { width: 1024, height: 768 },
  'pad-tall': { width: 768, height: 1024 },
  phone: { width: 360, height: 640 },
  'phone-wide': { width: 667, height: 375 }
};
const sizes = (process.env.SIZES ?? Object.keys(all).join(',')).split(',');
mkdirSync(out, { recursive: true });

const problems = [];
// Silent on purpose: Chromium's speechSynthesis talks through the machine's speakers even when headless.
const browser = await chromium.launch({ args: ['--mute-audio'] });

for (const name of sizes) {
  const ctx = await browser.newContext({ viewport: all[name], hasTouch: true, isMobile: true, locale, deviceScaleFactor: 2 });
  await ctx.addInitScript(() => {
    window.__spoken = [];
    const stub = { speak: u => { window.__spoken.push(String(u?.text ?? '')); }, cancel() {}, pause() {}, resume() {}, getVoices: () => [], speaking: false, pending: false, paused: false, addEventListener() {}, removeEventListener() {} };
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => stub });
  });
  const page = await ctx.newPage();
  // The arcade's comment widget lives on another origin and is no part of this game.
  await page.route(/discuss\.integ\.life/, r => r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
  const cdp = await ctx.newCDPSession(page);
  page.on('pageerror', e => problems.push(`${name}: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') problems.push(`${name} console: ${m.text()}`); });
  const note = (what) => { problems.push(`${name}: ${what}`); console.log(`  ! ${name}: ${what}`); };
  const shot = async (label, wait = 250) => { await page.waitForTimeout(wait); await page.screenshot({ path: `${out}/${name}-${label}.png` }); };

  /* ── touch, through the browser's input pipeline ── */
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(p => ({ x: Math.round(p.x), y: Math.round(p.y), id: p.id, radiusX: 12, radiusY: 12, force: 1 })) });
  const tap = async (sel) => { const b = await page.locator(sel).first().boundingBox(); if (!b) throw new Error(`no ${sel}`); const p = { x: b.x + b.width / 2, y: b.y + b.height / 2, id: 9 }; await touch('touchStart', [p]); await touch('touchEnd', []); await page.waitForTimeout(120); };
  /** Several fingers drag at once: every finger goes from its `from` to its `to` in the same steps. `hold` keeps some down. */
  const drags = async (fingers, { steps = 8, pause = 18, mid } = {}) => {
    const at = (f, k) => ({ x: f.from.x + (f.to.x - f.from.x) * k, y: f.from.y + (f.to.y - f.from.y) * k, id: f.id });
    await touch('touchStart', fingers.map(f => at(f, 0)));
    for (let i = 1; i <= steps; i += 1) { await touch('touchMove', fingers.map(f => at(f, i / steps))); await page.waitForTimeout(pause); if (mid && i === Math.ceil(steps * 0.7)) await mid(); }
    // Fingers leave one after another, as they do on glass.
    const down = fingers.map(f => at(f, 1));
    while (down.length) { down.shift(); await touch(down.length ? 'touchEnd' : 'touchEnd', down); await page.waitForTimeout(30); }
  };

  /* ── the game's own state ── */
  const ppv = (fn, arg) => page.evaluate(`(async () => { const v = document.querySelector('[data-ppv]').__ppv; return (${fn})(v, ${JSON.stringify(arg ?? null)}); })()`);
  const match = () => ppv('v => v.match');
  /** The solver's next move on a board, and where its two ends are on screen. */
  const plan = (side, wrong = false) => page.evaluate(async ({ side, wrong }) => {
    const { hintFrom, isStuck } = await import('/src/games/plus-pals/solver.ts');
    const { legalMoves, applyMove } = await import('/src/games/plus-pals/rules.ts');
    const v = document.querySelector('[data-ppv]').__ppv, b = v.boards[side];
    if (!b) return null;
    const state = b.getState();
    let move = hintFrom(state);
    if (wrong) move = legalMoves(state).find(m => { if (m.t !== 'merge') return false; const r = applyMove(state, m); return r.ok && isStuck(r.state); }) ?? null;
    if (!move || move.t === 'split') return null;
    const host = document.querySelector(`[data-bhost="${side}"]`);
    const centre = (sel) => { const r = host.querySelector(sel).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
    const from = centre(`[data-pp-pal="${move.t === 'merge' ? move.a : move.piece}"]`);
    const to = move.t === 'merge' ? centre(`[data-pp-pal="${move.b}"]`) : centre(`[data-pp-monster="${move.monster}"]`);
    return { move, from, to };
  }, { side, wrong });
  const waitPhase = (phase, round) => page.waitForFunction(({ phase, round }) => { const m = document.querySelector('[data-ppv]')?.__ppv?.match; return !!m && m.phase === phase && (round === null || m.round >= round); }, { phase, round: round ?? null }, { timeout: 90000 });
  const smallestPal = () => page.evaluate(() => Math.min(...[...document.querySelectorAll('[data-ppv] [data-pp-pal]')].map(el => el.getBoundingClientRect().width)));
  const checkFit = async (where) => {
    const pal = await smallestPal();
    if (pal < 56) note(`${where}: a pal is ${pal.toFixed(0)} px`);
    const clipped = await page.evaluate(() => { const root = document.querySelector('[data-ppv]').getBoundingClientRect(); return [...document.querySelectorAll('[data-ppv] [data-pp-pal],[data-ppv] [data-pp-monster],[data-ppv] .ppv-strip,[data-ppv] .ppv-bar,[data-ppv] .ppv-result,[data-ppv] .pp-big,[data-ppv] .ppv-mode,[data-ppv] .ppv-pcard')].filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.left < root.left - 1 || r.top < root.top - 1 || r.right > root.right + 1 || r.bottom > root.bottom + 1); }).map(el => el.className).slice(0, 4); });
    if (clipped.length) note(`${where}: outside the screen: ${clipped.join(' | ')}`);
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (scroll > 1) note(`${where}: page scrolls sideways by ${scroll}`);
  };

  /* ── into Versus ── */
  await page.goto(`${base}/play/plus-pals/`);
  await page.waitForSelector('[data-action="start-game"], [data-plus-pals]');
  if (await page.locator('[data-action="start-game"]').count()) await page.locator('[data-action="start-game"]').click();
  await page.waitForSelector('[data-plus-pals] [data-act=versus]');
  await page.waitForTimeout(300);
  await tap('[data-plus-pals] [data-act=versus]');
  await page.waitForSelector('[data-ppv]');
  console.log(`${name}: in versus`);

  const choose = async (o) => {
    if (!(await page.locator('.ppv-setup').count())) throw new Error('not on the setup screen');
    for (const [v, value, side] of o) {
      const sel = `.ppv-setup [data-v="${v}"][data-value="${value}"]${side === undefined ? '' : `[data-side="${side}"]`}`;
      if ((await page.locator(sel).getAttribute('aria-pressed')) !== 'true') await tap(sel);
    }
  };
  const toSetup = async () => { if (await page.locator('.ppv-end').count()) await tap('.ppv-result[data-result="0"] [data-v=setup]'); await page.waitForSelector('.ppv-setup'); };

  if (only.includes('setup')) {
    await choose([['mode', 'race'], ['tier', 'sprout', 0], ['tier', 'tree', 1], ['target', '5']]);
    await shot('01-setup-race'); await checkFit('setup race');
    await tap('.ppv-setup [data-v=ava][data-side="0"][data-d="1"]');
    await choose([['mode', 'turns']]);
    await shot('02-setup-turns');
    await choose([['mode', 'robot'], ['robot', 'normal']]);
    await shot('03-setup-robot'); await checkFit('setup robot');
    // The choices are remembered: leave Versus, come back, same setup.
    const before = await ppv('v => JSON.stringify(v.setup)');
    await tap('.ppv-setup [data-v=exit]');
    await page.waitForSelector('[data-plus-pals] [data-act=versus]');
    await tap('[data-plus-pals] [data-act=versus]');
    await page.waitForSelector('[data-ppv]');
    const again = await ppv('v => JSON.stringify(v.setup)');
    if (again !== before) note(`the setup was not remembered: ${before} → ${again}`);
  }

  /* ── two players, two fingers ── */
  if (only.includes('race')) {
    const facing = name === 'phone-wide' ? 'side' : 'facing';
    await choose([['mode', 'race'], ['tier', 'sprout', 0], ['tier', 'tree', 1], ['target', '3'], ...(name === 'phone-wide' ? [] : [['seat', facing]])]);
    await tap('.ppv-setup [data-v=start]');
    await page.waitForSelector('.ppv-count');
    await shot('10-race-countdown', 120); await checkFit('race countdown');
    let rounds = 0, shotDrag = false, shotEnd = false;
    for (;;) {
      const m = await match();
      if (m.phase === 'over') break;
      await waitPhase('play', m.phase === 'play' ? m.round : m.round + (m.phase === 'between' ? 1 : 0));
      await page.waitForTimeout(150);
      rounds += 1;
      const winner = rounds % 3 === 2 ? 1 : 0; // the far player takes one round, so both ends get exercised
      if (rounds === 1) { await shot('11-race-go', 0); await checkFit('race play'); }
      // An undo on each side first (round 1): merge with two fingers at once, take both back, go again.
      for (let guard = 0; guard < 12; guard += 1) {
        const [a, b] = [await plan(0), await plan(1)];
        const now = await match();
        if (now.phase !== 'play' || !a || !b) break;
        const lastA = a.move.t === 'feed', lastB = b.move.t === 'feed';
        // Both merge together; at the feed, only the round's winner lets go over the monster.
        const fingers = [];
        if (!(lastA && winner !== 0)) fingers.push({ ...a, id: 0 }); else fingers.push({ from: a.from, to: { x: a.from.x + 14, y: a.from.y - 10 }, id: 0 });
        if (!(lastB && winner !== 1)) fingers.push({ ...b, id: 1 }); else fingers.push({ from: b.from, to: { x: b.from.x - 14, y: b.from.y + 10 }, id: 1 });
        await drags(fingers, { mid: !shotDrag ? async () => { shotDrag = true; await shot('12-race-two-fingers', 0); } : undefined });
        await page.waitForTimeout(260);
        if (rounds === 1 && guard === 0) {
          const moved = await ppv('v => v.boards.map(b => b.getState().moves)');
          if (moved[0] !== 1 || moved[1] !== 1) note(`two fingers at once did not move both boards: ${JSON.stringify(moved)}`);
          await tap('.ppv-undo[data-side="0"]'); await tap('.ppv-undo[data-side="1"]');
          const back = await ppv('v => v.boards.map(b => b.getState().moves)');
          if (back[0] !== 0 || back[1] !== 0) note(`undo did not take both merges back: ${JSON.stringify(back)}`);
        }
      }
      const after = await match();
      if (after.phase === 'play') { note(`race round ${rounds} did not finish`); break; }
      if (after.scorer !== winner) note(`race round ${rounds}: the point went to ${after.scorer}, expected ${winner}`);
      if (!shotEnd && after.phase === 'between') { shotEnd = true; await shot('13-race-point', 900); await shot('14-race-answer-shown', 1700); }
      if (rounds > 12) { note('race: too many rounds'); break; }
    }
    await page.waitForSelector('.ppv-end', { timeout: 15000 });
    await shot('15-race-end', 1400); await checkFit('race end');
    const end = await match();
    if (Math.max(...end.score) !== 3) note(`race ended at ${end.score}`);
    // Rematch starts from 0 : 0.
    await tap('.ppv-result[data-result="1"] [data-v=rematch]');
    await waitPhase('play', 1);
    const re = await match();
    if (re.score[0] !== 0 || re.score[1] !== 0 || re.round !== 1) note(`rematch did not reset: ${JSON.stringify(re)}`);
    // Pause freezes the round; the other seating deals it again.
    await tap('.ppv-menu');
    await shot('16-race-pause');
    // (A phone on its side has no room for a far half, so it offers no other seating.)
    if (await page.locator('.ppv-pause [data-v=reseat]').count()) {
      await tap(`.ppv-pause [data-v=reseat][data-value="${facing === 'facing' ? 'side' : 'facing'}"]`);
      await waitPhase('play', 1);
      await shot('17-race-other-seating', 400); await checkFit('race other seating');
      await tap('.ppv-menu');
    }
    await tap('.ppv-pause [data-v=setup]');
    await page.waitForSelector('.ppv-setup');
    console.log(`${name}: race ok (${rounds} rounds)`);
  }

  /* ── take turns ── */
  if (only.includes('turns')) {
    await toSetup();
    const facing = name === 'phone-wide' ? 'side' : 'facing';
    await choose([['mode', 'turns'], ['tier', 'sapling', 0], ['tier', 'tree', 1], ['target', '3'], ...(name === 'phone-wide' ? [] : [['seat', facing]])]);
    await tap('.ppv-setup [data-v=start]');
    await waitPhase('play', 1);
    await shot('20-turns-start', 500); await checkFit('turns start');
    let moves = 0, stuckDone = false, shotMid = false;
    for (;;) {
      const m = await match();
      if (m.phase === 'over') break;
      if (m.phase !== 'play') { await waitPhase('play', m.round + 1).catch(() => {}); continue; }
      // Once, on purpose: a merge that leaves nothing to feed. The board is replaced, nobody scores.
      const wrong = !stuckDone && m.round === 1 && moves === 0;
      const p = (wrong && await plan(0, true)) || await plan(0);
      if (!p) { note('turns: no move'); break; }
      const turn = m.turn;
      await drags([{ ...p, id: 0 }], { mid: !shotMid && !wrong ? async () => { shotMid = true; await shot('21-turns-dragging', 0); } : undefined });
      await page.waitForTimeout(350);
      moves += 1;
      const after = await match();
      if (after.phase === 'play' && after.turn === turn) note(`turns: the turn did not pass after move ${moves}`);
      if (p.move.t === 'feed' && after.score[turn] !== m.score[turn] + 1) note(`turns: feeding did not score for player ${turn}`);
      if (wrong) { stuckDone = true; if (after.ended !== 'stuck') note(`turns: the dead end was not noticed (${after.ended})`); await shot('22-turns-dead-end', 500); }
      if (p.move.t === 'feed' && after.phase === 'play') await shot('23-turns-point', 500);
      if (moves > 80) { note('turns: too many moves'); break; }
    }
    await page.waitForSelector('.ppv-end', { timeout: 15000 });
    await shot('24-turns-end', 1400); await checkFit('turns end');
    console.log(`${name}: turns ok (${moves} moves)`);
  }

  /* ── the three robots ── */
  if (only.includes('robot')) {
    for (const [level, humanPlays] of [['easy', true], ['normal', true], ['hard', false]]) {
      await toSetup();
      await choose([['mode', 'robot'], ['robot', level], ['tier', 'sprout', 0], ['target', '3']]);
      await tap('.ppv-setup [data-v=start]');
      await page.waitForSelector('.ppv-count');
      if (level === 'easy') await shot('30-robot-countdown', 100);
      let shotPlay = false;
      const started = Date.now();
      for (;;) {
        const m = await match();
        if (m.phase === 'over') break;
        if (m.phase !== 'play') { await page.waitForTimeout(200); continue; }
        if (!shotPlay) {
          shotPlay = true;
          // Let the robot make a move or two before the child does anything.
          await page.waitForTimeout(level === 'easy' ? 9000 : level === 'normal' ? 4200 : 900);
          await shot(`31-robot-${level}-playing`, 0); await checkFit(`robot ${level}`);
        }
        if (!humanPlays) { await page.waitForTimeout(300); continue; }
        const p = await plan(0);
        if (p && (await match()).phase === 'play') { await drags([{ ...p, id: 0 }]); await page.waitForTimeout(300); }
        if (Date.now() - started > 150000) { note(`robot ${level}: match too long`); break; }
      }
      await page.waitForSelector('.ppv-end', { timeout: 15000 });
      const end = await match();
      if (humanPlays && end.winner !== 0) note(`robot ${level}: a player who never waits lost ${end.score}`);
      if (!humanPlays && end.winner !== 1) note(`robot ${level}: an idle player won ${end.score}`);
      await shot(`32-robot-${level}-end`, 1400); await checkFit(`robot ${level} end`);
      console.log(`${name}: robot ${level} ok ${end.score.join(':')} in ${((Date.now() - started) / 1000).toFixed(0)} s`);
    }
    await tap('.ppv-result[data-result="0"] [data-v=exit]');
    await page.waitForSelector('[data-plus-pals] [data-act=versus]');
    const left = await page.evaluate(() => document.querySelectorAll('[data-ppv]').length);
    if (left) note('versus is still in the page after leaving');
  }
  await ctx.close();
}
await browser.close();
console.log(problems.length ? `PROBLEMS:\n${problems.join('\n')}` : 'versus played through, no console or page errors');
process.exit(problems.length ? 1 : 0);
