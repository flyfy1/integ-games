import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { MockProgressServer } from '../../src/core/progress-mock';
import { silence } from './silence';

/**
 * Account progress, end to end, against the in-memory server (src/core/progress-mock.ts: the real merge and the
 * real limits). Two browser contexts are two devices. A session is faked the way the app keeps one: the token
 * in localStorage, and `/api/me` answered by the same mock.
 */
const API = 'http://127.0.0.1:8104';
const ANN = { id: 1, name: 'Ann' }, BEN = { id: 2, name: 'Ben' };
type Handle = { solve(): number; level: string | null; save: { stars: Record<string, number> }; parent(): void; home(): void };
const pp = <T>(page: Page, fn: (handle: Handle) => T) => page.evaluate(`(${fn.toString()})(document.querySelector('[data-plus-pals]').__pp)`) as Promise<T>;

async function device(context: BrowserContext, server: MockProgressServer): Promise<Page> {
  await silence(context); // Plus Pals speaks: the browser is muted and speechSynthesis is stubbed
  await context.route(`${API}/**`, (route) => server.fulfill(route));
  return context.newPage();
}
async function signIn(page: Page, token: string) {
  await page.evaluate((value) => localStorage.setItem('integ-games:session', value), token);
  await page.goto('/');
  await expect(page.locator('integ-family-bar .il-account')).toBeVisible();
}
/** Sign out from the family bar's avatar menu; Sign in comes back in the bar. */
async function signOut(page: Page) {
  await page.locator('integ-family-bar .il-account').click();
  await page.locator('integ-family-bar [data-il-signout]').click();
  await expect(page.locator('integ-family-bar .il-signin')).toBeVisible();
}
async function openGame(page: Page) {
  await page.goto('/play/plus-pals/');
  await page.waitForSelector('[data-action="start-game"], [data-plus-pals]');
  const start = page.locator('[data-action="start-game"]');
  if (await start.count()) await start.click();
  const root = page.locator('[data-plus-pals]');
  await page.locator('[data-plus-pals]').waitFor();
  await page.evaluate(() => (document.querySelector('[data-plus-pals]') as unknown as { __pp: { home(): void } }).__pp.home()); // an empty save opens straight on level 1-1
  await expect(root).toHaveAttribute('data-screen', 'home');
  return root;
}
/** Press the big play button and let the solver finish the level it opens. Returns the level's id. */
async function clearNext(page: Page) {
  const root = page.locator('[data-plus-pals]');
  await root.locator('[data-act=play]').click();
  await expect(root).toHaveAttribute('data-screen', 'play');
  const level = await pp(page, (h) => h.level);
  await pp(page, (h) => h.solve());
  await expect(root).toHaveAttribute('data-screen', 'win');
  return level;
}
const playLabel = (page: Page) => page.locator('[data-plus-pals] [data-act=play] b');
const cleared = (server: MockProgressServer, user: number) => (server.stored(user, 'plus-pals')?.records ?? []).filter((record) => record.kind === 'level' && record.status === 2).map((record) => record.unit).sort();
const robotVoice = (page: Page) => page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken);

test('progress follows the account: guest play, sign-in, a second device, a second account, and a reset', async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const options = { ...testInfo.project.use, baseURL } as Parameters<typeof browser.newContext>[0];
  const server = new MockProgressServer();
  server.signIn(ANN); server.signIn(BEN);
  const contextA = await browser.newContext(options), contextB = await browser.newContext(options);
  const a = await device(contextA, server), b = await device(contextB, server);
  const errors: string[] = [];
  for (const page of [a, b]) page.on('pageerror', (error) => errors.push(error.message));

  // ---- A guest plays level 1-1. Nothing is sent anywhere; the home page's Continue row knows where they are.
  await openGame(a);
  expect(await clearNext(a)).toBe('1-1');
  await expect.poll(() => a.evaluate(() => localStorage.getItem('integ-games:ps1:g:plus-pals') ?? ''), { timeout: 8000 }).toContain('"unit":"1-1"');
  const desktop = testInfo.project.name === 'desktop';
  // The gentle sign-in hint appears once: under the stage (never over the game), or on the home page when the game filled the screen.
  if (desktop) { await expect(a.locator('.play-page > [data-progress-hint]')).toBeVisible(); expect(await a.locator('[data-stage] [data-progress-hint]').count()).toBe(0); }
  await a.goto('/');
  const card = a.locator('[data-continue-card="plus-pals"]');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Plus Pals'); await expect(card).toContainText('1-2'); await expect(card).toContainText('★ 3');
  await expect(a.locator('.continue-note')).toContainText('on this device only');
  await expect(a.locator('[data-progress-hint]')).toHaveCount(desktop ? 0 : 1);
  await a.reload();
  await expect(card).toBeVisible();
  await expect(a.locator('[data-progress-hint]')).toHaveCount(0); // once only
  expect(server.log.filter((entry) => entry.path.startsWith('/api/progress'))).toEqual([]);

  // ---- Signing in pushes this device's progress into the account.
  await signIn(a, 'mock-1');
  await expect.poll(() => cleared(server, ANN.id)).toEqual(['1-1']);
  await expect(a.locator('.continue-note')).toHaveCount(0);
  await a.locator('integ-family-bar .il-account').click();
  await a.locator('integ-family-bar .il-menu [data-il-item-index]', { hasText: 'My progress' }).click();
  await expect(a.locator('[data-progress-page] [data-sync-line]')).toContainText('Saved to your account');

  // ---- A second device, same account: level 1-1 is cleared there too and play continues at 1-2.
  await b.goto('/');
  await signIn(b, 'mock-1');
  await expect(b.locator('[data-continue-card="plus-pals"]')).toContainText('1-2'); // from the account, before the game is opened
  await openGame(b);
  await expect(playLabel(b)).toContainText('1-2');
  expect(await pp(b, (h) => h.save.stars)).toEqual({ '1-1': 3 });
  expect(await clearNext(b)).toBe('1-2');
  await expect.poll(() => cleared(server, ANN.id), { timeout: 8000 }).toEqual(['1-1', '1-2']);

  // ---- The first device, reopened, has both.
  await openGame(a);
  await expect(playLabel(a)).toContainText('1-3');
  expect(Object.keys(await pp(a, (h) => h.save.stars)).sort()).toEqual(['1-1', '1-2']);

  // ---- Sign out, and a different account on the same browser: it sees none of it; the first account gets it back.
  await b.goto('/');
  await signOut(b);
  await signIn(b, 'mock-2');
  await expect(b.locator('[data-continue-card]')).toHaveCount(0);
  await openGame(b);
  await expect(playLabel(b)).toContainText('1-1');
  expect(await pp(b, (h) => h.save.stars)).toEqual({});
  await b.goto('/');
  await b.waitForTimeout(1200); // (time for anything that would wrongly be pushed)
  expect(cleared(server, BEN.id)).toEqual([]);
  expect(JSON.stringify([...(server.games.get(BEN.id)?.values() ?? [])])).not.toContain('"1-1"');
  await signOut(b);
  await signIn(b, 'mock-1');
  await openGame(b);
  await expect(playLabel(b)).toContainText('1-3');

  // ---- "Reset progress" in the parent corner on one device: gone on the other after it reopens.
  await pp(a, (h) => h.parent());
  const rootA = a.locator('[data-plus-pals]');
  await rootA.locator('[data-act=reset]').click();
  await rootA.locator('[data-act=reset-yes]').click();
  await expect.poll(() => server.stored(ANN.id, 'plus-pals')?.epoch, { timeout: 8000 }).toBe(1);
  expect(cleared(server, ANN.id)).toEqual([]);
  await openGame(b);
  await expect(playLabel(b)).toContainText('1-1');
  expect(await pp(b, (h) => h.save.stars)).toEqual({});
  await b.goto('/');
  await expect(b.locator('[data-continue-card="plus-pals"]')).not.toContainText('★');

  // ---- "My progress": forgetting a game asks first, then removes it here and in the account.
  await a.goto('/?view=progress');
  const item = a.locator('[data-progress-item="plus-pals"]');
  await expect(item).toBeVisible();
  await item.locator('[data-action=forget]').click();
  await expect(item.locator('.progress-confirm')).toContainText('cannot be undone');
  await item.locator('[data-action=forget-no]').click();
  await expect(item).toBeVisible();
  await item.locator('[data-action=forget]').click();
  await item.locator('[data-action=forget-yes]').click();
  await expect(item).toHaveCount(0);
  await expect.poll(() => server.stored(ANN.id, 'plus-pals')?.epoch).toBe(2);
  expect(server.log.some((entry) => entry.method === 'DELETE')).toBe(false);

  expect(await robotVoice(a)).toEqual([]); expect(await robotVoice(b)).toEqual([]);
  expect(errors).toEqual([]);
  await contextA.close(); await contextB.close();
});

test('the home page asks the account for nothing before it paints, and a signed-out visitor makes no progress request at all', async ({ browser, baseURL }, testInfo) => {
  const options = { ...testInfo.project.use, baseURL } as Parameters<typeof browser.newContext>[0];
  const server = new MockProgressServer(); server.signIn(ANN);
  const guest = await device(await browser.newContext(options), server);
  await guest.goto('/');
  await expect(guest.locator('[data-grid] [data-game-card]').first()).toBeVisible();
  await guest.waitForTimeout(1500);
  expect(server.log.filter((entry) => entry.path.startsWith('/api/progress') || entry.path === '/api/me')).toEqual([]);

  const context = await browser.newContext(options), page = await device(context, server);
  await page.goto('/'); await page.evaluate(() => localStorage.setItem('integ-games:session', 'mock-1'));
  server.log.length = 0;
  let painted = 0;
  await page.exposeFunction('__painted', () => { painted = server.log.filter((entry) => entry.path.startsWith('/api/progress')).length; });
  await page.addInitScript(() => { new MutationObserver((_, observer) => { if (document.querySelector('[data-grid] [data-game-card]')) { observer.disconnect(); void (window as unknown as { __painted(): Promise<void> }).__painted(); } }).observe(document, { childList: true, subtree: true }); });
  await page.reload();
  await expect(page.locator('integ-family-bar .il-account')).toBeVisible();
  await expect.poll(() => server.log.filter((entry) => entry.path === '/api/progress').length).toBe(1); // one listing, afterwards
  expect(painted).toBe(0);
  await guest.context().close(); await context.close();
});
