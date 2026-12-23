import { expect, test, type Page } from '@playwright/test';
import { silence } from './silence';

type Move = { t: 'merge'; a: number; b: number } | { t: 'feed'; piece: number; monster: number } | { t: 'split'; piece: number; left: number; cell: number };
type Handle = { solve(): number; step(): boolean; hintMove: Move | null; holding: boolean; level: string | null; won: boolean; start(id: string): void };
// The game reads its sums aloud with recorded clips. The browser is launched muted (playwright.config.ts); `silence`
// gives the game's own list of the clips it asked to play, and a speechSynthesis stub that must never be called.
test.beforeEach(async ({ context }) => { await silence(context); });
type Said = { key: string; lang: string; ready: boolean };
const said = (page: Page) => page.evaluate(() => (window as unknown as { __ppVoice: { said: Said[] } }).__ppVoice.said);
const robotVoice = (page: Page) => page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken);
/** Every voice clip the page asks the network for, as "<lang>/<key>". */
function clipRequests(page: Page): string[] {
  const clips: string[] = [];
  page.on('request', (request) => { const hit = /\/plus-pals-voice\/([a-z]+\/[^/?]+)\.mp3/.exec(request.url()); if (hit) clips.push(hit[1]); });
  return clips;
}
const centre = async (page: Page, selector: string) => { const box = await page.locator(selector).boundingBox(); if (!box) throw new Error(`no ${selector}`); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };
/** The solver's next move, done by dragging on the real board. */
async function dragMove(page: Page) {
  const move = (await pp(page, (h) => h.hintMove))!;
  if (move.t === 'split') throw new Error('this helper does not cut');
  const from = await centre(page, `[data-pp-pal="${move.t === 'merge' ? move.a : move.piece}"]`);
  const to = await centre(page, move.t === 'merge' ? `[data-pp-pal="${move.b}"]` : `[data-pp-monster="${move.monster}"]`);
  await page.mouse.move(from.x, from.y); await page.mouse.down();
  for (let i = 1; i <= 8; i += 1) await page.mouse.move(from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8);
  await page.mouse.up();
}
const pp = <T>(page: Page, fn: (handle: Handle) => T) => page.evaluate(`(${fn.toString()})(document.querySelector('[data-plus-pals]').__pp)`) as Promise<T>;

async function open(page: Page, home = true) {
  await page.goto('/play/plus-pals/');
  await page.waitForSelector('[data-action="start-game"], [data-plus-pals]');
  const start = page.locator('[data-action="start-game"]');
  if (await start.count()) await start.click();
  if (!home) return page.locator('[data-plus-pals]');
  await page.locator('[data-plus-pals]').waitFor();
  await page.evaluate(() => (document.querySelector('[data-plus-pals]') as unknown as { __pp: { home(): void } }).__pp.home()); // an empty save opens straight on level 1-1
  await expect(page.locator('[data-plus-pals]')).toHaveAttribute('data-screen', 'home');
  return page.locator('[data-plus-pals]');
}

test('Plus Pals: from the play button to a win card and on to the next level, with no reading and no scrolling', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const clips = clipRequests(page);
  const root = await open(page, false); // nobody has played yet: the first level is simply there
  await expect(root).toHaveAttribute('data-screen', 'play');
  await expect(root.locator('.pp-boardhost')).toBeVisible();
  for (const act of ['leave', 'undo', 'hint', 'restart']) {
    const box = await root.locator(`.pp-bar [data-act=${act}]`).boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(48); expect(box!.height).toBeGreaterThanOrEqual(48);
  }
  const first = await pp(page, (h) => h.level);
  // The first level shows its own move: a hand on the board, before the child has done anything.
  await expect(root.locator('.ppb-hand')).toBeVisible();
  // The level's few clips were fetched ahead, in this language only: the teach line first, then what a merge can say.
  await expect.poll(() => clips.length).toBeGreaterThan(8);
  expect(clips[0]).toBe('en/teach.1-1');
  expect(clips).toEqual(expect.arrayContaining(['en/n.3', 'en/sum.1.2', 'en/sum.2.1', 'en/wellDone.1']));
  expect(clips.filter((clip) => !clip.startsWith('en/'))).toEqual([]);
  expect(clips.length).toBeLessThan(26);
  await root.locator('.pp-boardhost').click({ position: { x: 4, y: 4 } }); // a first touch anywhere: the page may speak now
  await expect.poll(async () => (await said(page)).map((line) => line.key)).toContain('teach.1-1');
  // One drag (the two pals), one feed (the sum into the monster), on the real board.
  await dragMove(page);
  await expect(root.locator('[data-act=undo]')).toBeEnabled();
  await expect(root.locator('[data-pp-pal]')).toHaveCount(1);
  await expect(root.locator('.ppb-hand')).toBeVisible(); // now the hand shows the way to the monster
  await dragMove(page);
  await expect(root).toHaveAttribute('data-screen', 'win');
  // "One plus two is three" was in memory when the pals met; the win brought "well done"; one monster, so no "yum".
  const lines = await said(page);
  expect(lines.map((line) => line.key.replace(/^([a-zA-Z]+)\.\d$/, '$1'))).toEqual(['teach.1-1', expect.stringMatching(/^sum\.(1\.2|2\.1)$/), 'wellDone']);
  expect(lines[1].ready).toBe(true);
  expect(lines.every((line) => line.lang === 'en')).toBe(true);
  expect(await robotVoice(page)).toEqual([]); // the browser's own voice is never used
  // The board is in a world (a place behind it), and nothing of it is cut off.
  await expect(root.locator('.pp-playscreen > .pp-scene')).toHaveCount(1);
  await expect(root.locator('.pp-stars i.on')).toHaveCount(3);
  const next = root.locator('.pp-over .pp-primary');
  await expect(next).toBeVisible();
  const box = await next.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(100); expect(box!.height).toBeGreaterThanOrEqual(64);
  // The card and its buttons fit the game's frame: nothing to scroll to.
  const frame = await root.boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(frame!.y + frame!.height + 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  await next.click();
  await expect(root).toHaveAttribute('data-screen', /play|map/);
  if ((await root.getAttribute('data-screen')) === 'play') expect(await pp(page, (h) => h.level)).not.toBe(first);
  expect(errors).toEqual([]);
});

test('Plus Pals: the arcade mute silences the voice, and the voice follows the language', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const clips = clipRequests(page);
  const root = await open(page);
  // Muted: a level is opened and played, nothing is asked to play and nothing is fetched.
  // (On a phone the game covers the shell's bar while it is played, so the button is pressed without a pointer.)
  const mute = page.locator('[data-action="mute"]').first();
  await mute.dispatchEvent('click');
  await page.waitForTimeout(600);
  const before = [...clips], spoken = (await said(page)).length;
  await expect(mute).toHaveAttribute('aria-pressed', 'true');
  await pp(page, (h) => h.start('1-1'));
  await expect(root).toHaveAttribute('data-screen', 'play');
  await page.waitForTimeout(1100);
  await dragMove(page);
  await expect(root.locator('[data-pp-pal]')).toHaveCount(1);
  expect((await said(page)).slice(spoken)).toEqual([]);
  expect(clips.filter((clip) => !before.includes(clip))).toEqual([]); // (the first level's line was fetched with the home screen, before the mute)
  // Sound back on, language switched to Chinese: the next lines are the Chinese recordings, and only those are fetched.
  await mute.dispatchEvent('click');
  await expect(mute).toHaveAttribute('aria-pressed', 'false');
  await page.evaluate(() => (document.querySelector('[data-plus-pals]') as unknown as { __pp: { parent(): void } }).__pp.parent());
  await root.locator('[data-act=lang][data-value=zh]').click();
  await pp(page, (h) => h.start('1-2'));
  await expect(root).toHaveAttribute('data-screen', 'play');
  await page.waitForTimeout(700);
  await dragMove(page);
  await expect(root.locator('[data-pp-pal]')).toHaveCount(1);
  const lines = (await said(page)).slice(spoken);
  expect(lines.map((line) => `${line.lang}/${line.key}`)).toEqual(['zh/sum.2.2']);
  expect(lines[0].ready).toBe(true);
  expect(clips.length).toBeGreaterThan(4);
  expect(clips.filter((clip) => !clip.startsWith('zh/') && !before.includes(clip))).toEqual([]);
  expect(await robotVoice(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test('Plus Pals: map, sticker book, hold-to-open parent corner, Daily, Endless and the Versus door all open', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const root = await open(page);
  await root.locator('[data-act=map]').click();
  await expect(root.locator('.pp-world')).toHaveCount(5);
  await expect(root.locator('.pp-level:not([disabled])')).toHaveCount(1);
  await root.locator('[data-act=home]').click();
  await root.locator('[data-act=stickers]').click();
  await expect(root.locator('.pp-sticker.ghost').first()).toBeVisible();
  await root.locator('[data-act=home]').click();

  // The parent corner: a tap does nothing, a short hold does nothing, three seconds under a finger open it.
  await root.locator('[data-act=parent]').click();
  await expect(root).toHaveAttribute('data-screen', 'home');
  await expect(root.locator('.pp-hold-tip')).toBeVisible();
  const gear = await centre(page, '[data-plus-pals] [data-act=parent]');
  await page.mouse.move(gear.x, gear.y); await page.mouse.down();
  await expect(root.locator('.pp-gear.holding')).toBeVisible();
  await page.waitForTimeout(1200); await page.mouse.up();
  await page.waitForTimeout(2200);
  await expect(root).toHaveAttribute('data-screen', 'home');
  await page.mouse.down();
  await expect(root).toHaveAttribute('data-screen', 'parent', { timeout: 4500 });
  await page.mouse.up();
  await root.locator('[data-act=lang][data-value=zh]').click();
  await expect(root.locator('.pp-head h2')).toHaveText('家长角');
  await root.locator('[data-act=lang][data-value=en]').click();
  await expect(root.locator('.pp-head h2')).toHaveText('Parent corner');
  await root.locator('[data-act=home]').click();

  await root.locator('[data-act=daily]').click();
  await pp(page, (h) => h.solve());
  await expect(root).toHaveAttribute('data-screen', 'win');
  await expect(root.locator('.pp-over [data-act=share]')).toBeVisible();
  await root.locator('.pp-over .pp-primary').click();
  await expect(root.locator('[data-act=daily]')).toHaveClass(/done/);

  await root.locator('[data-act=endless]').click();
  await pp(page, (h) => h.solve());
  await root.locator('.pp-over [data-act=next]').click();
  await expect(root.locator('[data-streak]')).toHaveText('1');
  await root.locator('[data-act=leave]').click();

  await root.locator('[data-act=versus]').click();
  await expect(root).toHaveAttribute('data-screen', 'versus');
  await root.locator('[data-ppv] [data-v=exit]').click();
  await expect(root).toHaveAttribute('data-screen', 'home');
  expect(await robotVoice(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test('Plus Pals: a cut goes through the scissors button and the chooser, and every world is a different place', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const root = await open(page);
  await pp(page, (h) => h.start('5-1'));
  const cut = root.locator('[data-act=scissors]');
  await expect(cut).toHaveAttribute('aria-pressed', 'false');
  await cut.click();
  await expect(cut).toHaveAttribute('aria-pressed', 'true');
  const move = (await pp(page, (h) => h.hintMove)) as Extract<Move, { t: 'split' }>;
  expect(move.t).toBe('split');
  const pal = await centre(page, `[data-pp-pal="${move.piece}"]`);
  await page.mouse.click(pal.x, pal.y);
  const chooser = root.locator('[data-pp-cut]');
  await expect(chooser).toBeVisible();
  await page.waitForTimeout(450); // the card pops in: measure it once it has landed
  const dot = await centre(page, `[data-pp-cut-dot="${move.left}"]`);
  await page.mouse.click(dot.x, dot.y);
  await expect(chooser).toHaveAttribute('data-left', String(move.left));
  const card = (await root.locator('.ppb-cut-card').boundingBox())!, frame = (await root.boundingBox())!;
  expect(card.x).toBeGreaterThanOrEqual(frame.x - 1); expect(card.x + card.width).toBeLessThanOrEqual(frame.x + frame.width + 1);
  expect(card.y + card.height).toBeLessThanOrEqual(frame.y + frame.height + 1);
  const ok = await centre(page, '[data-pp-cut-ok]');
  await page.mouse.click(ok.x, ok.y);
  await expect(root.locator('[data-pp-pal]')).toHaveCount(2);
  await expect(cut).toHaveAttribute('aria-pressed', 'false'); // the scissors are put down after one cut
  expect((await said(page)).at(-1)!.key).toBe(`split.${move.left * 2}.${move.left}`); // "ten is five and five", recorded
  await expect(cut).toBeDisabled();
  for (let i = 0; i < 2; i += 1) { await page.waitForTimeout(600); await dragMove(page); } // the two halves hop apart first
  await expect(root).toHaveAttribute('data-screen', 'win');

  const skies = new Set<string>();
  for (const id of ['1-1', '2-1', '3-1', '4-1', '5-1']) {
    await page.evaluate((level) => (document.querySelector('[data-plus-pals]') as unknown as { __pp: Handle }).__pp.start(level), id);
    const scene = root.locator('.pp-playscreen > .pp-scene');
    await expect(scene).toHaveClass(new RegExp(`sc-${id[0]}`));
    skies.add(await scene.evaluate((el) => getComputedStyle(el).backgroundImage));
    // Nothing on the board is cut off by the bars above and below it.
    const host = (await root.locator('.pp-boardhost').boundingBox())!;
    for (const piece of await root.locator('[data-pp-pal], [data-pp-monster]').all()) {
      const box = (await piece.boundingBox())!;
      expect(box.y, id).toBeGreaterThanOrEqual(host.y - 1); expect(box.y + box.height, id).toBeLessThanOrEqual(host.y + host.height + 1);
      expect(box.x, id).toBeGreaterThanOrEqual(host.x - 1); expect(box.x + box.width, id).toBeLessThanOrEqual(host.x + host.width + 1);
    }
  }
  expect(skies.size).toBe(5);
  expect(await robotVoice(page)).toEqual([]);
  expect(errors).toEqual([]);
});
