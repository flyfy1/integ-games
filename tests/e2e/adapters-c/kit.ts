import { expect, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { MockProgressServer } from '../../../src/core/progress-mock';
import type { ProgressRecord } from '../../../src/core/progress';
import { silence } from '../silence';

/**
 * Two devices of one account against the in-memory progress server (src/core/progress-mock.ts), for the
 * per-game checks of tests/e2e/progress-adapters-c.spec.ts. A browser context is a device.
 */
export const API = 'http://127.0.0.1:8104';
export const USER = { id: 1, name: 'Ann' };
export const TOKEN = 'mock-1';

export type Devices = { a: Page; b: Page; server: MockProgressServer; errors: string[]; close(): Promise<void> };

export async function twoDevices(browser: Browser, baseURL: string | undefined, testInfo: TestInfo): Promise<Devices> {
  const options = { ...testInfo.project.use, baseURL } as Parameters<Browser['newContext']>[0];
  const server = new MockProgressServer();
  server.signIn(USER, TOKEN);
  const contexts: BrowserContext[] = [await browser.newContext(options), await browser.newContext(options)];
  const pages: Page[] = [];
  const errors: string[] = [];
  for (const context of contexts) {
    await silence(context);
    await context.route(`${API}/**`, (route) => server.fulfill(route));
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    pages.push(page);
  }
  return { a: pages[0], b: pages[1], server, errors, close: async () => { for (const context of contexts) await context.close(); } };
}

/** Open the home page signed in (the session token is kept the way the app keeps it). */
export async function signIn(page: Page, token = TOKEN): Promise<void> {
  await page.goto('/');
  await page.evaluate((value) => localStorage.setItem('integ-games:session', value), token);
  await page.goto('/');
  await expect(page.locator('integ-family-bar .il-account')).toBeVisible();
}

/** Put values under a game's own storage keys, exactly where `services.storage.set` puts them. Do it on a page
 *  of the site (any) before the game is opened. */
export async function seed(page: Page, slug: string, keys: Record<string, unknown>): Promise<void> {
  if (page.url() === 'about:blank') await page.goto('/');
  await page.evaluate(([game, values]) => { for (const [key, value] of Object.entries(values as Record<string, unknown>)) localStorage.setItem(`integ-games:v1:game:${game}:${key}`, JSON.stringify(value)); }, [slug, keys] as const);
}
/** A game's stored value on this device, parsed (undefined when absent). */
export function stored<T = unknown>(page: Page, slug: string, key: string): Promise<T | undefined> {
  return page.evaluate(([game, name]) => { const text = localStorage.getItem(`integ-games:v1:game:${game}:${name}`); return text === null ? undefined : JSON.parse(text); }, [slug, key] as const) as Promise<T | undefined>;
}

/** Open a game's page, press the shell's start button when there is one, and wait for `ready` (a selector of the mounted game). */
export async function openGame(page: Page, slug: string, ready: string): Promise<void> {
  await page.goto(`/play/${slug}/`);
  await page.waitForSelector(`[data-action="start-game"], ${ready}`);
  const start = page.locator('[data-action="start-game"]');
  if (await start.count()) await start.click();
  await page.waitForSelector(ready);
}

/** What the account holds for a game. */
export const accountRecords = (server: MockProgressServer, slug: string): ProgressRecord[] => server.stored(USER.id, slug)?.records ?? [];
export const accountCleared = (server: MockProgressServer, slug: string): string[] => accountRecords(server, slug).filter((record) => record.status === 2).map((record) => record.unit).sort();
export const accountKeys = (server: MockProgressServer, slug: string): string[] => Object.keys(server.stored(USER.id, slug)?.keys ?? {}).sort();
