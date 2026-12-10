import { expect, type Page, type TestInfo } from '@playwright/test';
import { accountCleared, accountKeys, openGame, signIn, type Devices } from './kit';

/**
 * Midnight Kitchen. Device A really plays: it opens the first night from the title and the night is won by the
 * game's own sim and results code (the sim is fast-forwarded to "last wave out, counter clear" through the
 * game's test handle, the way tests/midnight-kitchen-shell.test.ts wins a night; nothing is seeded). Device B,
 * the same account, opens the game: the same night is won with the same stars, its defender is in the hand, and
 * Continue goes to the second night. B wins that one and A, reopened, continues at the third.
 */
const SLUG = 'midnight-kitchen', ROOT = '[data-midnight-kitchen]';
// The first three nights, by the game's own ids. (The level tables are not imported here: they pull in the app's
// modules, which Node cannot load; a night's name is read from the game's own map instead.)
const FIRST = 'c1-1', SECOND = 'c1-2', THIRD = 'c1-3';
type Handle = { session: { sim: { heat: number; wave: number; totalWaves: number; nextWave: unknown; pending: unknown[] } } | null; save: { levels: Record<string, { win: boolean; flawless: boolean; bonus: boolean; bestTime: number | null }>; owned: string[]; crumbs: number } };
const mk = <T>(page: Page, fn: (handle: Handle) => T) => page.evaluate(`(${fn.toString()})(document.querySelector('[data-midnight-kitchen]').__mk)`) as Promise<T>;
const state = (page: Page) => page.locator(ROOT);
/** A night's name as the map says it ("Level 2: <name>. …"); the map must be in front. */
async function nameOnMap(page: Page, id: string): Promise<string> {
  const label = await page.locator(`${ROOT} [data-level=${id}]`).getAttribute('aria-label') ?? '';
  const name = /^[^:]+:\s*(.+?)\.\s/.exec(label)?.[1] ?? '';
  expect(name, label).not.toBe('');
  return name;
}

async function title(page: Page) {
  await openGame(page, SLUG, ROOT);
  await expect(state(page)).toHaveAttribute('data-state', 'title');
}
/** Press the title's big button and win the night it opens. */
async function winNext(page: Page) {
  await page.locator(`${ROOT} [data-action=play]`).click();
  // The story scene before a night, then (from the second night on) the briefing with the hand already picked.
  for (let step = 0; step < 6; step++) {
    const now = await state(page).getAttribute('data-state');
    if (now === 'level') break;
    if (now === 'dialogue') await page.locator(`${ROOT} [data-action=skip]`).click();
    else if (now === 'loadout') await page.locator(`${ROOT} [data-action=start]`).click();
    else await page.waitForTimeout(100);
  }
  await expect(state(page)).toHaveAttribute('data-state', 'level');
  await mk(page, (h) => { const sim = h.session!.sim; sim.heat = 500; sim.wave = sim.totalWaves - 1; sim.nextWave = null; sim.pending = []; });
  await expect(state(page)).toHaveAttribute('data-state', 'results', { timeout: 20_000 });
}

export default async function check({ a, b, server }: Devices, _testInfo: TestInfo): Promise<void> {

  // ---- Device A, signed in, wins the first night.
  await signIn(a);
  await title(a);
  await expect(a.locator(`${ROOT} [data-action=play]`)).not.toContainText('Continue');
  await winNext(a);
  const mine = await mk(a, (h) => h.save);
  expect(mine.levels[FIRST]).toMatchObject({ win: true });
  expect(mine.crumbs).toBeGreaterThan(0);
  await expect.poll(() => accountCleared(server, SLUG), { timeout: 10_000 }).toContain(FIRST);
  expect(accountKeys(server, SLUG)).toContain('save');

  // ---- Device B, the same account: the night is won there too, and Continue opens the second one.
  await signIn(b);
  await title(b);
  const play = b.locator(`${ROOT} [data-action=play]`);
  await expect(play).toContainText('Continue');
  const theirs = await mk(b, (h) => h.save);
  expect(theirs.levels[FIRST]).toEqual(mine.levels[FIRST]);
  expect(theirs.owned).toEqual(mine.owned); // the defender the first night hands over
  await b.locator(`${ROOT} [data-action=chapters]`).click();
  const stars = Number(mine.levels[FIRST].win) + Number(mine.levels[FIRST].flawless) + Number(mine.levels[FIRST].bonus);
  await expect(b.locator(`${ROOT} [data-level=${FIRST}]`)).toHaveAttribute('aria-label', new RegExp(`${stars}/3 ★`));
  await expect(b.locator(`${ROOT} [data-level=${SECOND}]`)).toBeEnabled();
  await expect(b.locator(`${ROOT} [data-level=${THIRD}]`)).toBeDisabled();
  const secondName = await nameOnMap(b, SECOND), thirdName = await nameOnMap(b, THIRD);
  await b.locator(`${ROOT} [data-action=back]`).click();
  await expect(play).toContainText(secondName);

  // ---- B plays on; A, reopened, continues after both.
  await winNext(b);
  await expect.poll(() => accountCleared(server, SLUG), { timeout: 10_000 }).toContain(SECOND);
  await b.goto('/');
  await title(a);
  await expect(a.locator(`${ROOT} [data-action=play]`)).toContainText(thirdName);
  expect(Object.keys((await mk(a, (h) => h.save)).levels).sort()).toEqual([FIRST, SECOND]);
}
