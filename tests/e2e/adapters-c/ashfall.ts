import { expect, type Page, type TestInfo } from '@playwright/test';
import { accountCleared, accountKeys, accountRecords, openGame, signIn, stored, type Devices } from './kit';

/**
 * Ashfall. Device A really clears stage I: the game runs in the page and is driven through its own debug handle
 * (`?ashfall-debug` → `window.__ashfall`, the way the game's unit tests fell a guardian: warp to the arena, set
 * the guardian to its last point of health, fire). Nothing is seeded. Device B then opens the game: stage I is
 * cleared on its card and "Continue run" goes on at stage II with the run's score.
 */
const SLUG = 'ashfall', READY = '[data-level="1"]';
type Handle = { g: { mode: string; level: number; score: number }; runStartLevelId: number };
const ashfall = <T>(page: Page, fn: (handle: Handle) => T) => page.evaluate(`(${fn.toString()})(window.__ashfall)`) as Promise<T>;

async function open(page: Page): Promise<void> {
  await page.goto(`/play/${SLUG}/?ashfall-debug`);
  await page.waitForSelector(`[data-action="start-game"], ${READY}`);
  const start = page.locator('[data-action="start-game"]');
  if (await start.count()) await start.click();
  await page.waitForSelector(READY);
  await page.waitForFunction(() => !!(window as unknown as { __ashfall?: unknown }).__ashfall);
}

export default async function check({ a, b, server }: Devices, _testInfo: TestInfo): Promise<void> {
  // ---- Device A: a new player clears stage I of a campaign run and stops at the forge.
  await signIn(a);
  await open(a);
  await expect(a.locator('[data-level="1"]')).toContainText('OPEN');
  await expect(a.locator('[data-control=resume]')).toHaveCount(0);
  const score = await a.evaluate(() => {
    const d = (window as unknown as { __ashfall: Record<string, any> }).__ashfall;
    d.manual(true); d.start(); d.g.score += 100;
    d.warp(d.level.ARENA.trigger + 70); d.step(240); d.enemies.forEach((enemy: { dead: boolean }) => { enemy.dead = true; });
    Object.assign(d.boss, { phase: 2, armor: 0, hp: 1, state: 'idle', cd: 100 });
    Object.assign(d.player, { x: d.boss.x - 160, y: d.boss.y, face: 1, ammo: 4, shootCd: 0, invuln: true });
    d.press('shoot'); d.step(600); d.manual(false);
    return d.g.mode === 'interlude' ? (d.g.score as number) : -1;
  });
  expect(score).toBeGreaterThan(0);
  await expect(a.locator('.af-eyebrow')).toContainText('LEVEL I COMPLETE');
  expect(await stored(a, SLUG, 'ashfall-campaign-v3-normal')).toEqual({ version: 3, cleared: [1] });
  const run = await stored<{ level: number; start: number; run: { score: number } }>(a, SLUG, 'ashfall-resume-v3-normal');
  expect(run).toMatchObject({ version: 3, difficulty: 'normal', level: 2, start: 1 });
  await a.goto('/');
  await expect.poll(() => accountCleared(server, SLUG), { timeout: 10_000 }).toEqual(['normal:1']);
  await expect.poll(() => accountKeys(server, SLUG), { timeout: 10_000 }).toEqual(['ashfall-campaign-v3-normal', 'ashfall-resume-v3-normal']); // never the write probe
  expect(accountRecords(server, SLUG).find((record) => record.unit === 'normal:2')).toMatchObject({ kind: 'level', status: 0 });
  await expect(a.locator(`[data-continue-card="${SLUG}"]`)).toContainText('Level II'); // normal:2

  // ---- Device B, same account, never played: the home page knows, and the game continues the run.
  await signIn(b);
  await expect(b.locator(`[data-continue-card="${SLUG}"]`)).toContainText('Level II');
  await openGame(b, SLUG, READY);
  await expect(b.locator('[data-level="1"]')).toContainText('CLEARED ✓');
  await expect(b.locator('[data-level="2"]')).toContainText('OPEN');
  const resume = b.locator('[data-control=resume]');
  await expect(resume).toHaveText('CONTINUE RUN · LEVEL II');
  expect(await stored(b, SLUG, 'ashfall-campaign-v3-normal')).toEqual({ version: 3, cleared: [1] });
  expect(await stored(b, SLUG, 'ashfall-resume-v3-normal')).toEqual(run);

  // ---- Device B goes on: the same run (started at I, same score), now in stage II.
  await b.goto(`/play/${SLUG}/?ashfall-debug`); // the same page with the game's debug handle, to look inside
  await b.waitForSelector(`[data-action="start-game"], ${READY}`);
  if (await b.locator('[data-action="start-game"]').count()) await b.locator('[data-action="start-game"]').click();
  await expect(resume).toHaveText('CONTINUE RUN · LEVEL II');
  await resume.click();
  await expect.poll(() => ashfall(b, (h) => h.g.mode), { timeout: 15_000 }).toBe('play');
  expect(await ashfall(b, (h) => [h.g.level, h.runStartLevelId])).toEqual([2, 1]);
  expect(await ashfall(b, (h) => h.g.score)).toBeGreaterThanOrEqual(score);
}
