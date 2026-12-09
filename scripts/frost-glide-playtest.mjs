#!/usr/bin/env node
/**
 * Frost Glide browser bot: opens the game on a phone (real touch swipes) or desktop (arrow keys) profile, clears
 * every level with the solver's shortest solution through the real input path, and checks each one is won at par
 * with three stars. It walks the whole set with the Next button (across chapters), so it works for any number of
 * chapters and levels. It also fires a whole solution faster than the slides can be drawn (input must not be lost),
 * checks the chaptered level list (the unlock rule, a locked level saying why, skipping ahead, everything staying
 * inside the stage), the stats view and its Copy button, and the language switch; and it fails on any page error
 * and on any difficulty report leaving a host that is not production. Needs a running dev server.
 *
 *   BASE=http://127.0.0.1:5301 DEVICE=small LOCALE=zh-CN SHOTS=/tmp/shots node scripts/frost-glide-playtest.mjs
 *   DEVICE=desktop | 'Pixel 7' | 'iPhone 13' | small (a 360x640 touch phone);  LOCALE=en-US | zh-CN
 *   With SHOTS, a large set is photographed at the first and last level of each chapter only (SHOTS_ALL=1: all).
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
const locale = process.env.LOCALE ?? 'en-US';
const context = await browser.newContext({ ...profile, locale });
await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
// Console errors are listed but do not fail the run: on localhost the site's comments script is blocked by CORS.
const notes = [];
page.on('console', (m) => { if (m.type() === 'error') notes.push(m.text()); });
const fail = (msg) => { errors.push(msg); console.log(`FAIL ${msg}`); };
// The dev server is not the production host, so the anonymous difficulty reports must stay home.
page.on('request', (r) => { if (r.url().includes('/api/puzzle-stats')) fail(`a difficulty report left this host: ${r.method()} ${r.url()}`); });
const fg = (fn, arg) => page.evaluate(([f, a]) => { const t = document.querySelector('[data-frost-glide]').__fg; return new Function('t', 'a', `return (${f})(t, a)`)(t, a); }, [fn.toString(), arg]);
const tag = `${device.replace(/\s+/g, '-')}-${locale.slice(0, 2)}`;
const R = '[data-frost-glide]';
const press = (loc) => (touch ? loc.tap() : loc.click());
const screenIs = (name) => page.waitForFunction((want) => document.querySelector('[data-frost-glide]').dataset.screen === want, name, { timeout: 4000 });
const pause = (ms = 450) => page.waitForTimeout(shots ? ms : 60);
/** The level list must sit wholly inside the stage, scroll inside itself, and show the level being played. */
async function checkMenu(label) {
  await page.waitForTimeout(450); // the panel pops in at a smaller scale
  const m = await page.evaluate(() => {
    const root = document.querySelector('[data-frost-glide]'), r = root.getBoundingClientRect();
    const panel = root.querySelector('.fg-panel').getBoundingClientRect(), sc = root.querySelector('.fg-scroll'), s = sc.getBoundingClientRect();
    const cur = root.querySelector('.fg-level.current')?.getBoundingClientRect(), foot = root.querySelector('.fg-foot').getBoundingClientRect();
    const small = [...root.querySelectorAll('.fg-level')].map((b) => b.getBoundingClientRect()).filter((b) => b.width < 44 || b.height < 44).length;
    const vw = window.innerWidth, vh = window.innerHeight;
    return { onScreen: panel.top >= -1 && panel.left >= -1 && panel.bottom <= vh + 1 && panel.right <= vw + 1, inside: panel.top >= r.top - 1 && panel.bottom <= r.bottom + 1 && panel.left >= r.left - 1 && panel.right <= r.right + 1, footIn: foot.bottom <= r.bottom + 1, scrolls: sc.scrollHeight > sc.clientHeight + 1, view: Math.round(s.height),
      curIn: cur ? cur.top >= s.top - 1 && cur.bottom <= s.bottom + 1 : null, small, sideways: sc.scrollWidth > sc.clientWidth + 1, chapters: root.querySelectorAll('.fg-chapter').length, levels: root.querySelectorAll('.fg-level').length };
  });
  if (!m.inside || !m.footIn) fail(`${label}: the level list does not fit inside the stage`);
  if (!m.onScreen && touch) fail(`${label}: part of the level list is off the screen`);
  if (m.curIn === false) fail(`${label}: the level being played is not in view in the level list`);
  if (m.small) fail(`${label}: ${m.small} level buttons are smaller than 44px`);
  if (m.sideways) fail(`${label}: the level list scrolls sideways`);
  if (m.view < 150) fail(`${label}: only ${m.view}px of level list is visible`);
  return m;
}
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
const chapters = await fg((t) => t.chapters);
// Chapter ends, as 1-based level numbers; with a large set only the first and last level of each chapter are photographed.
const ends = new Set(), edges = new Set();
{ let n = 0; for (const c of chapters) { edges.add(n + 1); n += c; ends.add(n); edges.add(n); } }
const pictured = (n) => !!shots && (process.env.SHOTS_ALL === '1' || total <= 12 || edges.has(n));
const box = await page.locator('[data-frost-glide]').boundingBox();
const view = page.viewportSize();
console.log(`${device} ${locale}: ${total} levels in ${chapters.length} chapters (${chapters.join(', ')}), stage ${Math.round(box.width)}x${Math.round(box.height)} in a ${view.width}x${view.height} viewport`);
if (box.width > view.width + 1) fail(`stage is wider than the viewport (${box.width} > ${view.width})`);
if (await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)) fail('page scrolls sideways');

// A fresh game: three levels open, the rest locked; a locked level says why and starts nothing; an open one further on can be skipped to.
const pageY = await page.evaluate(() => window.scrollY);
await press(page.locator(`${R} .fg-levels`));
await screenIs('menu');
{
  const m = await checkMenu('fresh level list');
  if ((await page.evaluate(() => window.scrollY)) !== pageY) fail('opening the level list scrolled the page');
  if (m.levels !== total || m.chapters !== chapters.length) fail(`level list shows ${m.levels} levels in ${m.chapters} chapters, expected ${total} in ${chapters.length}`);
  const locked = await page.locator(`${R} .fg-level.locked`).count(), wantOpen = Math.min(3, total);
  if (total - locked !== wantOpen) fail(`fresh game: ${total - locked} levels open, expected ${wantOpen}`);
  await pause(); await shot('menu-fresh');
  if (locked) {
    const note = page.locator(`${R} .fg-note`), before = await note.innerText();
    const lockedBtn = page.locator(`${R} .fg-level.locked`).first();
    await lockedBtn.scrollIntoViewIfNeeded();
    // aria-disabled makes Playwright wait for it to become enabled; a real finger does not wait.
    if (touch) await lockedBtn.tap({ force: true }); else await lockedBtn.click({ force: true });
    const after = await note.innerText();
    if (after === before || (await fg((t) => t.screen)) !== 'menu' || (await fg((t) => t.level)) !== 1) fail(`a locked level did not explain itself (note: "${after}")`);
    if (!(await note.isVisible())) fail('the reason a level is locked is not visible');
    await pause(); await shot('menu-locked-why');
  }
  if (wantOpen >= 3) {
    await press(page.locator(`${R} .fg-level`).nth(2));
    await page.waitForFunction(() => document.querySelector('[data-frost-glide]').__fg.level === 3);
    await press(page.locator(`${R} .fg-levels`)); await screenIs('menu');
    await checkMenu('level list on level 3');
  }
  await press(page.locator(`${R} .fg-level`).first());
  await page.waitForFunction(() => document.querySelector('[data-frost-glide]').__fg.level === 1 && document.querySelector('[data-frost-glide]').dataset.screen === 'play');
}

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
  const pic = pictured(n);
  if (pic) await shot(`L${n}-start`);
  const fast = n === total; // the last level is played without waiting for the slides
  for (let i = 0; i < info.sol.length; i++) {
    await move(info.sol[i]);
    if (!fast || touch) await settled(); // a touch swipe starts on the orb, so it has to be where the sim says
    if (pic && i === Math.floor(info.sol.length / 2)) await shot(`L${n}-mid`);
  }
  await page.waitForFunction(() => document.querySelector('[data-frost-glide]').dataset.screen === 'win', null, { timeout: 6000 }).catch(() => {});
  const end = await fg((t) => ({ won: t.won, moves: t.moves, screen: t.screen }));
  const stars = await page.locator('[data-frost-glide] .fg-stars .lit').count();
  const ok = end.won && end.screen === 'win' && end.moves === info.sol.length && stars === 3;
  if (ok) cleared++; else fail(`level ${n}: won=${end.won} screen=${end.screen} moves=${end.moves}/${info.sol.length} stars=${stars}`);
  // The end of a chapter is announced on the win card; the last level of all has no Next.
  if (ends.has(n) && !(await page.locator(`${R} .fg-chapterdone`).count())) fail(`level ${n}: the win card does not say the chapter is complete`);
  if (!ends.has(n) && (await page.locator(`${R} .fg-chapterdone`).count())) fail(`level ${n}: the win card announces a chapter end in mid-chapter`);
  if ((await page.locator(`${R} .fg-panel.win [data-act=next]`).count()) !== (n < total ? 1 : 0)) fail(`level ${n}: wrong Next button on the win card`);
  console.log(`  level ${n} (${await fg((t) => t.code)}): ${info.sol.length} moves (${info.sol}), tile ${info.cell}px, ${ok ? 'cleared with 3 stars' : 'NOT cleared'}`);
  if (pic) { await pause(); await shot(`L${n}-won`); }
}

// The last win card leads to the level list: every level open and starred; then the language switch.
const toMenu = page.locator('[data-frost-glide] .fg-panel.win [data-act=levels]');
if (touch) await toMenu.tap(); else await toMenu.click();
await page.waitForFunction(() => document.querySelector('[data-frost-glide]').dataset.screen === 'menu');
const open = await page.locator(`${R} .fg-level:not(.locked)`).count();
if (open !== total) fail(`level list shows ${open} open levels of ${total}`);
const full = await checkMenu('full level list');
console.log(`  level list: ${full.levels} levels in ${full.chapters} chapters, ${full.view}px visible, ${full.scrolls ? 'scrolls inside the menu' : 'fits without scrolling'}`);
await pause(); await shot('menu');
if (full.scrolls) { await page.evaluate(() => { document.querySelector('[data-frost-glide] .fg-scroll').scrollTop = 0; }); await pause(200); await shot('menu-top'); }

// The stats view: one row per level, and Copy puts the whole table on the clipboard as JSON.
await press(page.locator(`${R} [data-act=stats]`));
await screenIs('stats');
const statRows = await page.locator(`${R} .fg-table tbody tr`).count();
if (statRows !== total) fail(`stats view lists ${statRows} levels of ${total}`);
const st = await page.evaluate(() => {
  const root = document.querySelector('[data-frost-glide]'), r = root.getBoundingClientRect(), p = root.querySelector('.fg-panel').getBoundingClientRect(), sc = root.querySelector('.fg-scroll'), tb = root.querySelector('.fg-table').getBoundingClientRect();
  return { inside: p.top >= r.top - 1 && p.bottom <= r.bottom + 1 && p.left >= r.left - 1 && p.right <= r.right + 1, sideways: sc.scrollWidth > sc.clientWidth + 1 || tb.width > sc.clientWidth + 1, first: [...root.querySelectorAll('.fg-table tbody tr')[0].children].map((c) => c.textContent) };
});
if (!st.inside) fail('the stats view does not fit inside the stage');
if (st.sideways) fail('the stats table is wider than its panel');
await pause(); await shot('stats');
const hook = await fg((t) => t.stats());
const bad = hook.levels.filter((l) => !l.cleared || !l.first || l.first.moves !== l.par || l.first.ms <= 0 || l.first.ms > 1800000 || !/^\d+-\d+$/.test(l.level) || !l.id);
if (hook.levels.length !== total || bad.length) fail(`stats: ${bad.length} of ${hook.levels.length} levels lack a sound first-clear record (${bad.slice(0, 3).map((l) => l.level).join(', ')})`);
await press(page.locator(`${R} [data-act=copy]`));
await page.waitForTimeout(250);
const copied = await page.evaluate(() => navigator.clipboard.readText()).catch((e) => `clipboard unreadable: ${e.message}`);
try {
  const data = JSON.parse(copied);
  if (data.game !== 'frost-glide' || data.levels.length !== total || data.levels[0].id !== hook.levels[0].id || data.levels[0].par !== hook.levels[0].par) fail('the copied stats are not the table');
} catch { fail(`Copy did not put JSON on the clipboard (${String(copied).slice(0, 60)})`); }
console.log(`  stats: ${statRows} rows, first ${st.first.join(' | ')}; total active time ${Math.round(hook.levels.reduce((n, l) => n + (l.first?.ms ?? 0), 0) / 1000)}s`);
await pause(200); await shot('stats-copied');
await press(page.locator(`${R} .fg-panel.stats [data-act=levels]`));
await screenIs('menu');

const textBefore = await page.locator(`${R} .fg-menusub`).innerText();
const lang = page.locator('[data-frost-glide] [data-act=lang]');
if (touch) await lang.tap(); else await lang.click();
const textAfter = await page.locator(`${R} .fg-menusub`).innerText();
if (textAfter === textBefore) fail('language switch did not change the level list');
await pause(); await shot('menu-other-language');
await press(page.locator(`${R} [data-act=stats]`)); await screenIs('stats');
await pause(); await shot('stats-other-language');
await press(page.locator(`${R} .fg-panel.stats [data-act=levels]`)); await screenIs('menu');
await page.evaluate(() => { document.querySelector('[data-frost-glide] .fg-scroll').scrollTop = 0; });
// Level 1 in the other language, then a hint and an undo.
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
await screenIs('menu');
const stillOpen = await page.locator('[data-frost-glide] .fg-level:not(.locked)').count();
const starred = await page.locator('[data-frost-glide] .fg-level small').evaluateAll((els) => els.filter((e) => e.textContent === '★★★').length);
if (stillOpen !== total || starred !== total) fail(`after reload: ${stillOpen} open, ${starred} with three stars, expected ${total}`);

console.log(`${device} ${locale}: cleared ${cleared}/${total}; after reload ${starred}/${total} levels keep three stars; errors: ${errors.length}`);
for (const e of errors) console.log(`  ${e}`);
if (notes.length) console.log(`console errors (not counted): ${[...new Set(notes)].join(' | ')}`);
await browser.close();
process.exit(errors.length || cleared !== total ? 1 : 0);
