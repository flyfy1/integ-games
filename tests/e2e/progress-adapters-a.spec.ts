import { expect, test, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { MockProgressServer } from '../../src/core/progress-mock';
import type { ProgressRecord } from '../../src/core/progress';
import { LEVELS as FROST_LEVELS } from '../../src/games/frost-glide/levels';
import { optimum } from '../../src/games/merge-2048/puzzle-search';
import { MOVE_PUZZLES } from '../../src/games/merge-2048/puzzles';
import { PROOFS } from '../../src/games/pebble-putt/proofs';
import { silence } from './silence';

/**
 * Account progress in six level games, end to end against the in-memory server (src/core/progress-mock.ts): the
 * real merge, the real sync engine, the real games. Two browser contexts are two devices of one account. Device A
 * clears a level or two; device B opens the game and visibly continues from there.
 */
const API = 'http://127.0.0.1:8104';
const ANN = { id: 1, name: 'Ann' };

type Devices = { server: MockProgressServer; a: Page; b: Page; errors: string[]; close(): Promise<void> };
async function twoDevices(browser: Browser, baseURL: string | undefined, testInfo: TestInfo): Promise<Devices> {
  const options = { ...testInfo.project.use, baseURL, reducedMotion: 'reduce' } as Parameters<typeof browser.newContext>[0];
  const server = new MockProgressServer();
  server.signIn(ANN);
  const errors: string[] = [], contexts: BrowserContext[] = [], pages: Page[] = [];
  for (let i = 0; i < 2; i++) {
    const context = await browser.newContext(options);
    await silence(context);
    await context.route(`${API}/**`, (route) => server.fulfill(route));
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/');
    await page.evaluate(() => localStorage.setItem('integ-games:session', 'mock-1'));
    await page.goto('/');
    await expect(page.locator('integ-family-bar .il-account')).toBeVisible();
    contexts.push(context); pages.push(page);
  }
  return { server, a: pages[0], b: pages[1], errors, close: async () => { for (const context of contexts) await context.close(); } };
}
/** Open a game's page and get past the shell's start screen (phones have one). */
async function openGame(page: Page, slug: string, rootSelector: string) {
  await page.goto(`/play/${slug}/`);
  await page.waitForSelector(`[data-action="start-game"], ${rootSelector}`);
  const start = page.locator('[data-action="start-game"]');
  if (await start.count()) await start.click();
  const root = page.locator(rootSelector);
  await expect(root).toBeVisible();
  return root;
}
const records = (server: MockProgressServer, slug: string): ProgressRecord[] => server.stored(ANN.id, slug)?.records ?? [];
const cleared = (server: MockProgressServer, slug: string) => records(server, slug).filter((record) => record.kind === 'level' && record.status === 2).map((record) => record.unit).sort();
const unit = (server: MockProgressServer, slug: string, id: string) => records(server, slug).find((record) => record.unit === id);
/** A key press delivered to the element a game listens on (the same on a desktop and on a phone without a keyboard). */
const keys = (page: Page, selector: string, list: string[]) => page.evaluate(([target, pressed]) => {
  const element = document.querySelector(target as string)!;
  for (const key of pressed as string[]) { element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); element.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true })); }
}, [selector, list] as const);
const SYNC = { timeout: 10_000 };

test.describe.configure({ mode: 'parallel' });

test('Frost Glide: two levels cleared on one device are cleared on the other, which opens on the third', async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(90_000);
  const d = await twoDevices(browser, baseURL, testInfo);
  type Fg = { code: string; won: boolean; screen: string; solution(): string; open: number[] };
  const fg = <T>(page: Page, fn: (handle: Fg) => T) => page.evaluate(`(${fn.toString()})(document.querySelector('[data-frost-glide]').__fg)`) as Promise<T>;
  const ARROW: Record<string, string> = { U: 'ArrowUp', D: 'ArrowDown', L: 'ArrowLeft', R: 'ArrowRight' };
  const solve = async (page: Page) => {
    const line = await fg(page, (h) => h.solution());
    expect(line.length).toBeGreaterThan(0);
    await keys(page, '[data-frost-glide] canvas', [...line].map((step) => ARROW[step]));
    await expect.poll(() => fg(page, (h) => h.won)).toBe(true);
  };

  const rootA = await openGame(d.a, 'frost-glide', '[data-frost-glide]');
  expect(await fg(d.a, (h) => h.code)).toBe('1-1');
  await solve(d.a);
  await expect(rootA).toHaveAttribute('data-screen', 'win');
  await rootA.locator('[data-act=next]').click();
  await expect.poll(() => fg(d.a, (h) => h.code)).toBe('1-2');
  await solve(d.a);
  const [first, second, third] = FROST_LEVELS;
  await expect.poll(() => cleared(d.server, 'frost-glide'), SYNC).toEqual([first.id, second.id].sort());
  expect(unit(d.server, 'frost-glide', first.id)).toMatchObject({ kind: 'level', stars: 3, best: first.par, better: 'low' });

  // The second device: the shell knows where the player is before the game is opened, and the game agrees.
  await d.b.goto('/');
  await expect(d.b.locator('[data-continue-card="frost-glide"]')).toContainText('1-3 · Turnabout'); // the level's own name, never its id
  await expect(d.b.locator('[data-continue-card="frost-glide"]')).not.toContainText(third.id);
  const rootB = await openGame(d.b, 'frost-glide', '[data-frost-glide]');
  expect(await fg(d.b, (h) => h.code)).toBe('1-3');
  expect(await fg(d.b, (h) => h.open)).toEqual([1, 2, 3, 4, 5]);
  await keys(d.b, '[data-frost-glide] canvas', ['l']);
  await expect(rootB).toHaveAttribute('data-screen', 'menu');
  await expect(rootB.locator(`.fg-level[data-id="${first.id}"]`)).toHaveClass(/done/);
  await expect(rootB.locator(`.fg-level[data-id="${first.id}"] small`)).toHaveText('★★★');
  await expect(rootB.locator(`.fg-level[data-id="${second.id}"]`)).toHaveClass(/done/);
  await expect(rootB.locator(`.fg-level[data-id="${third.id}"]`)).toHaveClass(/current/);
  await expect(rootB.locator('.fg-level.done')).toHaveCount(2);
  // …and it plays on from there: the third level, cleared here, reaches the account too.
  await keys(d.b, '[data-frost-glide] canvas', ['l']);
  await solve(d.b);
  await expect.poll(() => cleared(d.server, 'frost-glide'), SYNC).toEqual([first.id, second.id, third.id].sort());

  expect(d.errors).toEqual([]);
  await d.close();
});

test('Pebble Putt: a hole aced on one device is holed on the other, whose play button opens the next; a reset reaches it too', async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const d = await twoDevices(browser, baseURL, testInfo);
  type Pp = { play: { phase: string; hole: { id: number } } | null; save: { holes: Record<number, { best: number; stars: boolean[] }> }; screen: string; glFailed: boolean; glReady: Promise<void>; shoot(angle: number, power: number): void };
  const pp = <T>(page: Page, fn: (handle: Pp) => T) => page.evaluate(`(${fn.toString()})(document.querySelector('[data-pebble-putt]').__pp)`) as Promise<T>;
  const ready = async (page: Page) => { await page.evaluate(() => (document.querySelector('[data-pebble-putt]') as unknown as { __pp: Pp }).__pp.glReady); return pp(page, (h) => !h.glFailed); };

  await openGame(d.a, 'pebble-putt', '[data-pebble-putt]');
  test.skip(!(await ready(d.a)), 'this browser has no WebGL: the course cannot be drawn');
  await expect.poll(() => pp(d.a, (h) => h.play?.phase ?? '')).toBe('aim'); // a first visit starts on hole 1
  const ace = PROOFS[1].ace;
  await d.a.evaluate(([angle, power]) => (document.querySelector('[data-pebble-putt]') as unknown as { __pp: Pp }).__pp.shoot(angle, power), [ace.angle, ace.power]);
  await expect.poll(() => pp(d.a, (h) => h.save.holes[1]?.stars ?? null), { timeout: 30_000 }).toEqual([true, true, true]);
  await expect.poll(() => cleared(d.server, 'pebble-putt'), SYNC).toEqual(['hole-1']);
  expect(unit(d.server, 'pebble-putt', 'hole-1')).toMatchObject({ stars: 3, best: 1, better: 'low' });

  const rootB = await openGame(d.b, 'pebble-putt', '[data-pebble-putt]');
  await ready(d.b);
  await expect(rootB).toHaveAttribute('data-state', 'title'); // a returning player's title, not the first-visit tee
  await rootB.locator('[data-action=gardens]').click();
  await expect(rootB.locator('.pp-node[data-hole="1"] .st .on')).toHaveCount(3);
  await expect(rootB.locator('.pp-node[data-hole="2"]')).toBeEnabled();
  await expect(rootB.locator('.pp-node[data-hole="2"]')).toHaveClass(/current/);
  await expect(rootB.locator('.pp-node[data-hole="3"]')).toBeDisabled();
  await rootB.locator('[data-action=back]').click();
  await rootB.locator('[data-action=play]').click();
  await expect(rootB).toHaveAttribute('data-hole', '2');

  // "Reset progress" on the first device starts a new epoch: the second device is empty when it reopens.
  await d.a.reload();
  const again = await openGame(d.a, 'pebble-putt', '[data-pebble-putt]');
  await ready(d.a);
  d.a.on('dialog', (dialog) => void dialog.accept());
  await again.locator('[data-action=settings]').click();
  await again.locator('[data-action=reset]').click();
  await expect.poll(() => d.server.stored(ANN.id, 'pebble-putt')?.epoch, SYNC).toBe(1);
  expect(cleared(d.server, 'pebble-putt')).toEqual([]);
  await openGame(d.b, 'pebble-putt', '[data-pebble-putt]');
  await ready(d.b);
  expect(await pp(d.b, (h) => Object.keys(h.save.holes))).toEqual([]);

  expect(d.errors).toEqual([]);
  await d.close();
});

test('Crumb Raiders: a puzzle won on one device is won on the other, whose Continue opens the next; a reset reaches it too', async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const d = await twoDevices(browser, baseURL, testInfo);
  type Ar = { save: { levels: Record<string, { win: boolean }> }; screen: string | null; session: { level: { id: string } } | null; solve(): boolean; go(name: string): void };
  const ar = <T>(page: Page, fn: (handle: Ar) => T) => page.evaluate(`(${fn.toString()})(document.querySelector('[data-ant-raid]').__ar)`) as Promise<T>;

  const rootA = await openGame(d.a, 'ant-raid', '[data-ant-raid]');
  await rootA.locator('[data-action=play]').click();
  await expect.poll(() => ar(d.a, (h) => h.session?.level.id ?? '')).toBe('1-1');
  expect(await ar(d.a, (h) => h.solve())).toBe(true); // the reference plan, drawn and sent off; the run plays out in real frames
  await expect.poll(() => ar(d.a, (h) => !!h.save.levels['1-1']?.win), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => cleared(d.server, 'ant-raid'), SYNC).toEqual(['1-1']);

  const rootB = await openGame(d.b, 'ant-raid', '[data-ant-raid]');
  await expect(rootB.locator('[data-action=play]')).toContainText('1-2');
  await rootB.locator('[data-action=levels]').click();
  await expect(rootB.locator('[data-level="1-1"]')).toHaveClass(/won/);
  await expect(rootB.locator('[data-level="1-2"]')).toBeEnabled();
  await expect(rootB.locator('[data-level="1-2"]')).toHaveClass(/current/);
  await expect(rootB.locator('[data-level="1-3"]')).toBeDisabled();
  await rootB.locator('[data-action=back]').click();
  await rootB.locator('[data-action=play]').click();
  await expect.poll(() => ar(d.b, (h) => h.session?.level.id ?? '')).toBe('1-2');

  // "Reset progress" on the second device (two taps): the first device starts over when it reopens.
  await ar(d.b, (h) => h.go('settings'));
  await rootB.locator('[data-action=reset]').click();
  await rootB.locator('[data-action=reset]').click();
  await expect.poll(() => d.server.stored(ANN.id, 'ant-raid')?.epoch, SYNC).toBe(1);
  expect(cleared(d.server, 'ant-raid')).toEqual([]);
  const again = await openGame(d.a, 'ant-raid', '[data-ant-raid]');
  expect(await ar(d.a, (h) => Object.keys(h.save.levels))).toEqual([]);
  await again.locator('[data-action=levels]').click();
  await expect(again.locator('[data-level="1-2"]')).toBeDisabled();

  expect(d.errors).toEqual([]);
  await d.close();
});

test('Block Drop: a Dig puzzle solved on one device has its stars on the other, which opens on the next puzzle', async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(90_000);
  const d = await twoDevices(browser, baseURL, testInfo);
  const ROOT = '[data-stage] [aria-label="Block Drop"]', CANVAS = `${ROOT} canvas`;

  const rootA = await openGame(d.a, 'block-drop', ROOT);
  await keys(d.a, CANVAS, ['m']);
  await rootA.locator('[data-mode=dig]').click();
  await rootA.locator('[data-dig="0"]').click();
  await keys(d.a, CANVAS, ['ArrowUp', 'ArrowLeft', ' ']); // the first puzzle's one straight drop
  await expect(rootA.locator('[role=dialog]')).toContainText('★★★');
  await d.a.waitForTimeout(400); // the result card ignores taps for a quarter of a second, against a stray one
  await rootA.locator('[data-next]').click();
  await expect(rootA.locator('[data-mode-bar]')).toContainText('Dig 2');
  await expect.poll(() => cleared(d.server, 'block-drop'), SYNC).toEqual(['dig-1']);
  expect(unit(d.server, 'block-drop', 'dig-1')).toMatchObject({ kind: 'level', stars: 3 });
  // "Next puzzle" was written after the clear: wait for the push that carries it (the page-load exchange may have sent the clear alone).
  await expect.poll(() => d.server.stored(ANN.id, 'block-drop')?.keys['dig-index']?.v, SYNC).toBe('1');

  const rootB = await openGame(d.b, 'block-drop', ROOT);
  await expect(rootB.locator('[data-mode-bar]')).toContainText('Dig 2'); // where the first device stopped
  await keys(d.b, CANVAS, ['m']);
  await expect(rootB.locator('[data-mode=dig]')).toContainText('★ 3/60');
  await rootB.locator('[data-mode=dig]').click();
  await expect(rootB.locator('[data-dig="0"]')).toContainText('★★★');
  await expect(rootB.locator('[role=dialog]')).toContainText('★ 3/60');

  expect(d.errors).toEqual([]);
  await d.close();
});

test('2048 Merge: a Move puzzle solved and a best score made on one device are there on the other, which opens on the next puzzle', async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(90_000);
  const d = await twoDevices(browser, baseURL, testInfo);
  const ROOT = '.merge-game';
  const ARROW = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' } as const;
  const press = async (page: Page, list: string[]) => { for (const key of list) { await page.evaluate((pressed) => window.dispatchEvent(new KeyboardEvent('keydown', { key: pressed, bubbles: true })), key); await page.waitForTimeout(60); } };

  const rootA = await openGame(d.a, 'merge-2048', ROOT);
  await rootA.locator('[data-modes] [data-mode="classic"]').click(); // a new player opens on Powers
  await press(d.a, ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown']);
  const best = Number((await rootA.locator('[data-best]').textContent())!.replace(/\D/g, ''));
  expect(best).toBeGreaterThan(0);
  await rootA.locator('[data-modes] [data-mode="puzzle"]').click();
  await rootA.locator('[data-puzzle="0"]').click();
  await press(d.a, optimum(MOVE_PUZZLES[0], MOVE_PUZZLES[0].par)!.line.map((step) => ARROW[step]));
  await expect(rootA.locator('[data-panel]')).toContainText('Puzzle 1 solved');
  await rootA.locator('[data-m48="next"]').click();
  await expect(rootA.locator('[data-score]')).toHaveText(`0/${MOVE_PUZZLES[1].moves}`);
  await expect.poll(() => cleared(d.server, 'merge-2048'), SYNC).toEqual(['puzzle-1']);
  expect(unit(d.server, 'merge-2048', 'puzzle-1')).toMatchObject({ kind: 'level', stars: 3 });
  expect(unit(d.server, 'merge-2048', 'classic')).toMatchObject({ kind: 'mode', best, better: 'high' });

  const rootB = await openGame(d.b, 'merge-2048', ROOT);
  await expect(rootB.locator('[data-score]')).toHaveText(`0/${MOVE_PUZZLES[1].moves}`); // straight into puzzle 2
  await rootB.locator('[data-modes] [data-mode="puzzle"]').click();
  await expect(rootB.locator('[data-panel]')).toContainText(`★ 3/${MOVE_PUZZLES.length * 3}`);
  await expect(rootB.locator('[data-puzzle="0"] small')).toHaveText('★★★');
  await rootB.locator('[data-modes] [data-mode="classic"]').click();
  await expect.poll(async () => Number((await rootB.locator('[data-best]').textContent())!.replace(/\D/g, ''))).toBe(best);

  expect(d.errors).toEqual([]);
  await d.close();
});

test('Fruit Orbit: a Jar puzzle solved on one device has its stars on the other, which opens on the next jar', async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(90_000);
  const d = await twoDevices(browser, baseURL, testInfo);
  const ROOT = '[data-stage]:has(.fo-bar)';

  const rootA = await openGame(d.a, 'fruit-merge', ROOT);
  await rootA.locator('[data-fo=menu]').click();
  await rootA.locator('[data-mode=puzzle]').click();
  await rootA.locator('[data-puzzle="0"]').click();
  await expect(rootA.locator('[data-fo=menu]')).toContainText('1');
  // The solver's line for Jar 1 is one drop, 137/360 of the way across the jar (tests/fixtures/fruit-merge-jar-solutions.json).
  const canvas = rootA.locator('canvas');
  const box = (await canvas.boundingBox())!;
  await d.a.waitForTimeout(300);
  await d.a.mouse.click(box.x + box.width * 137 / 360, box.y + box.height * 100 / 580);
  await expect(rootA.locator('[data-fo-next]')).toBeVisible({ timeout: 20_000 });
  await rootA.locator('[data-fo-next]').click();
  await expect(rootA.locator('[data-fo=menu]')).toContainText('2');
  await expect.poll(() => cleared(d.server, 'fruit-merge'), SYNC).toEqual(['jar-1']);
  const stars = unit(d.server, 'fruit-merge', 'jar-1')!.stars;
  expect(stars).toBeGreaterThanOrEqual(1);

  const rootB = await openGame(d.b, 'fruit-merge', ROOT);
  await expect(rootB.locator('[data-fo=menu]')).toContainText('2'); // where the first device stopped
  await rootB.locator('[data-fo=menu]').click();
  await expect(rootB.locator('[data-mode=puzzle]')).toContainText(`★ ${stars}/60`);
  await rootB.locator('[data-mode=puzzle]').click();
  await expect(rootB.locator('[data-puzzle="0"]')).toContainText('★'.repeat(3));
  expect(await rootB.locator('[data-puzzle="0"] span').first().evaluate((span) => span.firstChild?.nodeType === 3 ? span.firstChild.textContent!.length : 0)).toBe(stars);

  expect(d.errors).toEqual([]);
  await d.close();
});
