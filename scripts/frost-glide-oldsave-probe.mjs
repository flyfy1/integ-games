#!/usr/bin/env node
/**
 * Frost Glide old-save probe: opens the game in a real browser with a save written by the first, 10-level build
 * (`{ v, best, last, lang }`, no `stats` map) and checks that the 50-level game takes it. Those ten boards are still
 * in the set under the same row-hash ids, scattered over the five chapters. Two saves are tried: all ten cleared,
 * and only the first three of the old order. Needs a running dev server.
 *
 *   BASE=http://localhost:5241 node scripts/frost-glide-oldsave-probe.mjs
 */
import { chromium } from '@playwright/test';

const base = process.env.BASE ?? 'http://127.0.0.1:5173';
// The ten levels of the old build in its own order: id (a hash of the rows) and par, from commit 9b4cb83.
const OLD = [['61apve', 4], ['jnmtzl', 6], ['18g3iq4', 9], ['1uxy5rv', 8], ['1u18u3k', 11], ['1q0aiqz', 13], ['f1ua8a', 6], ['6m0i0z', 12], ['1tz6xy7', 14], ['riwkt2', 18]];
const KEY = 'integ-games:v1:game:frost-glide:save';
const R = '[data-frost-glide]';
const ARROW = { U: 'ArrowUp', D: 'ArrowDown', L: 'ArrowLeft', R: 'ArrowRight' };
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
let failures = 0;

async function probe(label, count) {
  const errors = [];
  const fail = (msg) => { errors.push(msg); console.log(`  FAIL ${msg}`); };
  // Mixed results, as a real save has: at par (3 stars), one over (2), twice par (1).
  const best = Object.fromEntries(OLD.slice(0, count).map(([id, par], i) => [id, [par, par + 1, par * 2][i % 3]]));
  const stars = (id) => { const par = OLD.find((o) => o[0] === id)[1]; return best[id] <= par ? 3 : best[id] <= Math.ceil(par * 1.5) ? 2 : 1; };
  const save = { v: 1, best, last: OLD[count - 1][0], lang: 'en' };
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US' });
  // Seeded once per tab, before the app reads it, so a reload sees what the game itself wrote afterwards.
  await context.addInitScript(([key, value]) => { if (!sessionStorage.getItem('fg-probe')) { sessionStorage.setItem('fg-probe', '1'); localStorage.setItem(key, value); } }, [KEY, JSON.stringify(save)]);
  const page = await context.newPage();
  page.on('pageerror', (e) => fail(`page error: ${e.message}`));
  page.on('request', (r) => { if (r.url().includes('/api/puzzle-stats')) fail(`a difficulty report left this host: ${r.method()} ${r.url()}`); });
  const fg = (fn, arg) => page.evaluate(([f, a]) => { const t = document.querySelector('[data-frost-glide]').__fg; return new Function('t', 'a', `return (${f})(t, a)`)(t, a); }, [fn.toString(), arg]);
  const screenIs = (name) => page.waitForFunction((want) => document.querySelector('[data-frost-glide]').dataset.screen === want, name, { timeout: 4000 });
  const open = async () => {
    await page.goto(`${base}/play/frost-glide`);
    await page.waitForFunction(() => !!document.querySelector('[data-frost-glide]')?.__fg);
  };
  const stored = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), KEY);
  const solveIt = async () => {
    const sol = await fg((t) => t.solution());
    for (const d of sol) { await page.keyboard.press(ARROW[d]); await page.waitForFunction(() => document.querySelector('[data-frost-glide]').__fg.pending === 0); }
    await screenIs('win');
    return sol.length;
  };

  await open();
  const at = await fg((t) => ({ code: t.code, level: t.level, open: t.open, total: t.total, screen: t.screen }));
  const rows0 = (await fg((t) => t.stats())).levels;
  const cleared = rows0.filter((l) => l.cleared);
  console.log(`${label}: resumes on ${at.code}; cleared ${cleared.map((l) => l.level).join(' ')}; open ${at.open.map((n) => rows0[n - 1].level).join(' ')}`);
  if (cleared.length !== count) fail(`${cleared.length} levels read as cleared, expected ${count}`);
  const firstOpen = rows0.find((l) => !l.cleared);
  if (at.code !== firstOpen.level) fail(`resumed on ${at.code}, expected the first level still to clear (${firstOpen.level})`);
  if (!at.open.includes(at.level)) fail('the level it resumed on is not open');
  // The unlock rule with scattered clears: every cleared level is open, and so are the first three uncleared ones.
  const wantOpen = new Set([...cleared.map((l) => l.n), ...rows0.filter((l) => !l.cleared).slice(0, 3).map((l) => l.n)]);
  if (at.open.length !== wantOpen.size || at.open.some((n) => !wantOpen.has(n))) fail(`open levels are ${at.open.join(',')}, expected ${[...wantOpen].sort((a, b) => a - b).join(',')}`);

  // The level list: 50 buttons, the cleared ones starred, the locked ones say why.
  await page.keyboard.press('l'); await screenIs('menu');
  const menu = await page.evaluate(() => [...document.querySelectorAll('[data-frost-glide] .fg-level')].map((b) => ({ id: b.dataset.id, code: b.querySelector('b').textContent, stars: b.querySelector('small').textContent, done: b.classList.contains('done'), locked: b.classList.contains('locked') })));
  if (menu.length !== at.total) fail(`the level list shows ${menu.length} levels of ${at.total}`);
  for (const [id] of OLD.slice(0, count)) {
    const b = menu.find((m) => m.id === id);
    if (!b || !b.done || b.locked || b.stars !== '★'.repeat(stars(id))) fail(`old level ${id} shows "${b?.stars}" (done ${b?.done}, locked ${b?.locked}), expected ${stars(id)} stars`);
  }
  if (menu.filter((m) => m.done).length !== count) fail(`${menu.filter((m) => m.done).length} levels are marked done, expected ${count}`);
  const sub = await page.locator(`${R} .fg-menusub`).innerText();
  const wantStars = OLD.slice(0, count).reduce((n, [id]) => n + stars(id), 0);
  if (!sub.includes(`★ ${wantStars} / ${at.total * 3}`) || !sub.includes(`${count} / ${at.total}`)) fail(`the level list total reads "${sub}"`);
  const locked = page.locator(`${R} .fg-level.locked`).first();
  if (await locked.count()) {
    await locked.scrollIntoViewIfNeeded(); await locked.click({ force: true });
    const why = await page.locator(`${R} .fg-note`).innerText();
    if (!/locked/.test(why) || (await fg((t) => t.code)) !== at.code) fail(`a locked level did not explain itself ("${why}")`);
    console.log(`  locked: "${why}"`);
  }

  // The stats view: a row per level; an old clear shows its best moves and no time (it has no first-clear record).
  await page.locator(`${R} [data-act=stats]`).click(); await screenIs('stats');
  const table = await page.evaluate(() => [...document.querySelectorAll('[data-frost-glide] .fg-table tbody tr')].map((tr) => ({ cls: tr.className, cells: [...tr.children].map((c) => c.textContent) })));
  if (table.length !== at.total) fail(`the stats view lists ${table.length} levels of ${at.total}`);
  for (const l of cleared) {
    const row = table[l.n - 1];
    if (row.cls !== 'done' || row.cells[2] !== String(l.best) || row.cells[3] !== '–' || l.first !== null) fail(`stats row of old clear ${l.level}: ${row.cells.join(' | ')}`);
  }
  console.log(`  stats row of ${cleared[0].level}: ${table[cleared[0].n - 1].cells.join(' | ')}`);
  // Looking around is not an attempt: the only record so far is the time spent on the level it resumed on.
  const looked = Object.entries((await stored()).stats ?? {});
  if (looked.some(([id, s]) => id !== firstOpen.id || s.attempts || s.first || !(s.ms > 0))) fail(`looking around wrote ${JSON.stringify(looked)}`);
  await page.locator(`${R} .fg-panel.stats [data-act=levels]`).click(); await screenIs('menu');
  await page.keyboard.press('l'); await screenIs('play');

  // One further clear (the level it resumed on) makes a first-clear record.
  await page.waitForTimeout(1200); // time spent looking at the board: it counts
  const moves = await solveIt();
  const after = (await fg((t) => t.stats())).levels[firstOpen.n - 1];
  if (!after.cleared || !after.first || after.first.moves !== moves || after.first.attempts !== 1 || !(after.first.ms >= 1200)) fail(`no sound first-clear record for ${firstOpen.level}: ${JSON.stringify(after.first)}`);
  const s1 = (await stored()).stats?.[firstOpen.id];
  if (!s1?.first) fail('the first-clear record is not in the stored save');
  console.log(`  cleared ${firstOpen.level} in ${moves}: first clear ${JSON.stringify(after.first)}`);
  // "Next" from there goes to an open level.
  await page.locator(`${R} .fg-panel.win [data-act=next]`).click(); await screenIs('play');
  const nextAt = await fg((t) => ({ level: t.level, code: t.code, open: t.open }));
  if (!nextAt.open.includes(nextAt.level)) fail(`Next led to ${nextAt.code}, which is locked`);

  // Playing an old clear again counts an attempt and nothing else; its Next never leads to a locked level.
  const island = cleared[cleared.length - 1];
  await page.keyboard.press('l'); await screenIs('menu');
  await page.locator(`${R} .fg-level[data-id="${island.id}"]`).click(); await screenIs('play');
  if ((await fg((t) => t.code)) !== island.level) fail(`could not open the old clear ${island.level}`);
  await solveIt();
  const again = (await fg((t) => t.stats())).levels[island.n - 1];
  if (again.first !== null || again.attempts !== 1 || again.best !== Math.min(island.best, island.par)) fail(`replaying the old clear ${island.level} gave ${JSON.stringify(again)}`);
  const go = page.locator(`${R} .fg-panel.win .primary`);
  const act = await go.getAttribute('data-act');
  await go.click();
  if (act === 'next') { await screenIs('play'); const n = await fg((t) => ({ level: t.level, code: t.code, open: t.open })); if (!n.open.includes(n.level)) fail(`Next after ${island.level} led to ${n.code}, which is locked`); console.log(`  replayed ${island.level}: no first-clear record, Next leads to ${n.code}`); }
  else { await screenIs('menu'); console.log(`  replayed ${island.level}: no first-clear record, the card leads to the level list`); }

  // A reload keeps all of it.
  await page.reload();
  await page.waitForFunction(() => !!document.querySelector('[data-frost-glide]')?.__fg);
  const back = (await fg((t) => t.stats())).levels;
  if (back.filter((l) => l.cleared).length !== count + 1 || !back[firstOpen.n - 1].first || back[island.n - 1].first) fail('the reload lost or invented progress');
  console.log(`  after a reload: ${back.filter((l) => l.cleared).length} cleared, resumes on ${await fg((t) => t.code)}; errors: ${errors.length}`);
  failures += errors.length;
  await context.close();
}

await probe('all ten old levels cleared', 10);
await probe('first three old levels cleared', 3);
await browser.close();
console.log(failures ? `old-save probe: ${failures} failures` : 'old-save probe: ok');
process.exit(failures ? 1 : 0);
