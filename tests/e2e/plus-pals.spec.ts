import { expect, test, type Page } from '@playwright/test';

type Handle = { solve(): number; step(): boolean; gateCode: number[] | null; level: string | null; won: boolean };
const pp = <T>(page: Page, fn: (handle: Handle) => T) => page.evaluate(`(${fn.toString()})(document.querySelector('[data-plus-pals]').__pp)`) as Promise<T>;

async function open(page: Page) {
  await page.goto('/play/plus-pals/');
  await page.waitForSelector('[data-action="start-game"], [data-plus-pals]');
  const start = page.locator('[data-action="start-game"]');
  if (await start.count()) await start.click();
  await expect(page.locator('[data-plus-pals]')).toHaveAttribute('data-screen', 'home');
  return page.locator('[data-plus-pals]');
}

test('Plus Pals: from the play button to a win card and on to the next level, with no reading and no scrolling', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const root = await open(page);
  await root.locator('[data-act=play]').click();
  await expect(root).toHaveAttribute('data-screen', 'play');
  await expect(root.locator('.pp-boardhost')).toBeVisible();
  for (const act of ['leave', 'undo', 'hint', 'restart']) {
    const box = await root.locator(`.pp-bar [data-act=${act}]`).boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(48); expect(box!.height).toBeGreaterThanOrEqual(48);
  }
  const first = await pp(page, (h) => h.level);
  expect(await pp(page, (h) => h.step())).toBe(true);
  await expect(root.locator('[data-act=undo]')).toBeEnabled();
  await pp(page, (h) => h.solve());
  await expect(root).toHaveAttribute('data-screen', 'win');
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

test('Plus Pals: map, sticker book, gated parent corner, Daily, Endless and the Versus door all open', async ({ page }) => {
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

  await root.locator('[data-act=parent]').click();
  await expect(root).toHaveAttribute('data-screen', 'gate');
  for (const n of (await pp(page, (h) => h.gateCode))!) await root.locator(`[data-act=gate-key][data-n="${n}"]`).click();
  await expect(root).toHaveAttribute('data-screen', 'parent');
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
  await root.locator('[data-versus-exit]').click();
  await expect(root).toHaveAttribute('data-screen', 'home');
  expect(errors).toEqual([]);
});
