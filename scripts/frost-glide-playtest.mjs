#!/usr/bin/env node
/**
 * Frost Glide browser bot: opens the game on a phone (real touch swipes) or desktop (arrow keys) profile, clears
 * every level with the solver's shortest solution through the real input path, and checks each one is won at par
 * with three stars. It also fires a whole solution faster than the slides can be drawn (input must not be lost),
 * checks the level list and the language switch, and fails on any page error. Needs a running dev server.
 *
 *   BASE=http://127.0.0.1:5241 DEVICE='Pixel 7' SHOTS=/tmp/shots node scripts/frost-glide-playtest.mjs
 *   DEVICE=desktop | 'iPhone 13' | small (a 360x640 touch phone)
 */
import { chromium, devices } from '@playwright/test';

const base = process.env.BASE ?? 'http://127.0.0.1:5173';
const device = process.env.DEVICE ?? 'small';
const shots = process.env.SHOTS;
const touch = device !== 'desktop';
const profile = device === 'desktop' ? { viewport: { width: 1280, height: 900 } }
  : device === 'small' ? { viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: devices['Pixel 7'].userAgent }
  : { ...devices[device] };
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const context = await browser.newContext({ ...profile, locale: process.env.LOCALE ?? 'en-US' });
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
// Console errors are listed but do not fail the run: on localhost the site's comments script is blocked by CORS.
const notes = [];
page.on('console', (m) => { if (m.type() === 'error') notes.push(m.text()); });
const fail = (msg) => { errors.push(msg); console.log(`FAIL ${msg}`); };
const fg = (fn, arg) => page.evaluate(([f, a]) => { const t = document.querySelector('[data-frost-glide]').__fg; return new Function('t', 'a', `return (${f})(t, a)`)(t, a); }, [fn.toString(), arg]);
const tag = device.replace(/\s+/g, '-');
const shot = async (name) => { if (shots) await page.screenshot({ path: `${shots}/${tag}-${name}.png` }); };

await page.goto(`${base}/play/frost-glide`);
const start = page.getByRole('button', { name: 'Start game' });
if (await start.isVisible({ timeout: 2500 }).catch(() => false)) await start.click();
await page.waitForSelector('[data-frost-glide] canvas');
await page.waitForFunction(() => !!document.querySelector('[data-frost-glide]').__fg);
await page.waitForTimeout(300);

const KEY = { U: 'ArrowUp', D: 'ArrowDown', L: 'ArrowLeft', R: 'ArrowRight' };
async function move(d) {
  if (!touch) { await page.keyboard.press(KEY[d]); return; }
  // A real finger swipe, starting on the orb: touchstart, a few moves, touchend.
  const s = await fg((t, a) => t.swipe(a), d);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: s.from.x, y: s.from.y }] });
  for (const k of [0.35, 0.7, 1]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: s.from.x + (s.to.x - s.from.x) * k, y: s.from.y + (s.to.y - s.from.y) * k }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
const settled = () => page.waitForFunction(() => document.querySelector('[data-frost-glide]').__fg.pending === 0, null, { timeout: 5000 });

const total = await fg((t) => t.total);
const box = await page.locator('[data-frost-glide]').boundingBox();
const view = page.viewportSize();
console.log(`${device}: ${total} levels, stage ${Math.round(box.width)}x${Math.round(box.height)} in a ${view.width}x${view.height} viewport`);
if (box.width > view.width + 1) fail(`stage is wider than the viewport (${box.width} > ${view.width})`);
if (await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)) fail('page scrolls sideways');

let cleared = 0;
for (let n = 1; n <= total; n++) {
  if (n > 1) {
    // Levels after the first are reached the way a player does: the Next button on the win card.
    const next = page.locator('[data-frost-glide] [data-act=next]');
    if (touch) await next.tap(); else await next.click();
    await page.waitForFunction((want) => document.querySelector('[data-frost-glide]').__fg.level === want, n, { timeout: 3000 });
  }
  const info = await fg((t) => ({ level: t.level, cell: t.cell, sol: t.solution() }));
  if (info.level !== n) { fail(`expected level ${n}, on ${info.level}`); break; }
  if (info.cell < 20) fail(`level ${n}: tiles are only ${info.cell}px`);
  await shot(`L${n}-start`);
  const fast = n === total; // the last level is played without waiting for the slides
  for (let i = 0; i < info.sol.length; i++) {
    await move(info.sol[i]);
    if (!fast || touch) await settled(); // a touch swipe starts on the orb, so it has to be where the sim says
    if (i === Math.floor(info.sol.length / 2)) await shot(`L${n}-mid`);
  }
  await page.waitForFunction(() => document.querySelector('[data-frost-glide]').dataset.screen === 'win', null, { timeout: 6000 }).catch(() => {});
  const end = await fg((t) => ({ won: t.won, moves: t.moves, screen: t.screen }));
  const stars = await page.locator('[data-frost-glide] .fg-stars .lit').count();
  const ok = end.won && end.screen === 'win' && end.moves === info.sol.length && stars === 3;
  if (ok) cleared++; else fail(`level ${n}: won=${end.won} screen=${end.screen} moves=${end.moves}/${info.sol.length} stars=${stars}`);
  console.log(`  level ${n}: ${info.sol.length} moves (${info.sol}), tile ${info.cell}px, ${ok ? 'cleared with 3 stars' : 'NOT cleared'}`);
  await page.waitForTimeout(shots ? 450 : 0);
  await shot(`L${n}-won`);
}

// The last win card leads to the level list: every level open and starred; then the language switch.
const toMenu = page.locator('[data-frost-glide] .fg-panel.win [data-act=levels]');
if (touch) await toMenu.tap(); else await toMenu.click();
await page.waitForFunction(() => document.querySelector('[data-frost-glide]').dataset.screen === 'menu');
const open = await page.locator('[data-frost-glide] .fg-level:not(:disabled)').count();
if (open !== total) fail(`level list shows ${open} open levels of ${total}`);
await page.waitForTimeout(shots ? 450 : 0);
await shot('menu');
const tipBefore = await page.locator('[data-frost-glide] .fg-tip').innerText();
const lang = page.locator('[data-frost-glide] [data-act=lang]');
if (touch) await lang.tap(); else await lang.click();
const tipAfter = await page.locator('[data-frost-glide] .fg-tip').innerText();
if (tipAfter === tipBefore) fail('language switch did not change the tip');
await shot('menu-other-language');
// Level 1 in the other language (its tip is the longest), then a hint and an undo.
const first = page.locator('[data-frost-glide] .fg-level').first();
if (touch) await first.tap(); else await first.click();
await page.waitForTimeout(200);
const hintBtn = page.locator('[data-frost-glide] .fg-hint');
if (touch) await hintBtn.tap(); else await hintBtn.click();
if (await page.locator('[data-frost-glide] .fg-banner').isHidden()) fail('hint showed no banner');
await page.waitForTimeout(300);
await shot('L1-other-language-hint');
const sol = await fg((t) => t.solution());
await move(sol[0]); await settled();
const undoBtn = page.locator('[data-frost-glide] .fg-undo');
if (touch) await undoBtn.tap(); else await undoBtn.click();
if ((await fg((t) => t.moves)) !== 0) fail('undo did not take the move back');
// Progress survives a reload.
await page.reload();
if (await start.isVisible({ timeout: 2500 }).catch(() => false)) await start.click();
await page.waitForFunction(() => !!document.querySelector('[data-frost-glide]')?.__fg);
await page.keyboard.press('l').catch(() => {});
const levelsBtn = page.locator('[data-frost-glide] .fg-levels');
if ((await fg((t) => t.screen)) !== 'menu') { if (touch) await levelsBtn.tap(); else await levelsBtn.click(); }
const stillOpen = await page.locator('[data-frost-glide] .fg-level:not(:disabled)').count();
const starred = await page.locator('[data-frost-glide] .fg-level small').evaluateAll((els) => els.filter((e) => e.textContent === '★★★').length);
if (stillOpen !== total || starred !== total) fail(`after reload: ${stillOpen} open, ${starred} with three stars, expected ${total}`);

console.log(`${device}: cleared ${cleared}/${total}; after reload ${starred}/${total} levels keep three stars; errors: ${errors.length}`);
for (const e of errors) console.log(`  ${e}`);
if (notes.length) console.log(`console errors (not counted): ${[...new Set(notes)].join(' | ')}`);
await browser.close();
process.exit(errors.length || cleared !== total ? 1 : 0);
