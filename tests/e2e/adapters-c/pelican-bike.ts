import { expect, type Page, type TestInfo } from '@playwright/test';
import { accountCleared, accountKeys, accountRecords, openGame, signIn, stored, type Devices } from './kit';

/**
 * Pelican Pedal. Device A clears the first stage, device B (same account) opens the game on the next stage with
 * A's time and stars (the ghost stays on A), clears that one, and A continues after it.
 *
 * The ride itself is not scripted (a platformer stage cannot be played blind): the stage is started with the
 * game's own start key, the rider is then put at the lighthouse through the game's play-test handle (`__sim`),
 * and everything after that is the game's own finish line (bests, medals, ghost, high score, its storage keys).
 */
const SLUG = 'pelican-bike', ROOT = '[data-pelican-bike]';
type Best = { time: number; fish: number; stars: number; medals: number } | null;
type View = { state: string; sel: number; stars: number; hiScore: number; bests: Best[]; open: boolean[]; legacyChain: boolean };
const view = (page: Page) => page.evaluate(() => {
  const h = (document.querySelector('[data-pelican-bike]') as unknown as { __pelican: { state: string; sel: number; stars: number; hiScore: number; bests: unknown[]; legacyChain: boolean; open(id: number): boolean } }).__pelican;
  return { state: h.state, sel: h.sel, stars: h.stars, hiScore: h.hiScore, bests: h.bests, open: h.bests.map((_b, id) => h.open(id)), legacyChain: h.legacyChain };
}) as Promise<View>;

async function open(page: Page) {
  await openGame(page, SLUG, ROOT);
  // A save with nothing ridden goes straight out onto the first stage; any other opens the stage panel.
  await expect(page.locator(ROOT)).toHaveAttribute('data-state', /^(title|playing)$/);
}
/** Start the stage the title screen shows and finish it with `stars` stars after `seconds` on the clock. */
async function clearShown(page: Page, seconds: number, stars: number) {
  const root = page.locator(ROOT);
  await page.keyboard.press('Space');
  await expect(root).toHaveAttribute('data-state', 'playing');
  await page.evaluate(([time, got]) => {
    const sim = (document.querySelector('[data-pelican-bike]') as unknown as { __sim: { time: number; starGot: number; P: { x: number }; goal: { x: number } } }).__sim;
    sim.time = time; sim.starGot = got; sim.P.x = sim.goal.x;
  }, [seconds, stars] as const);
  await expect(root).toHaveAttribute('data-state', 'levelclear');
}

export default async function check({ a, b, server }: Devices, _testInfo: TestInfo): Promise<void> {
  // ---- Device A: signed in, clears Dawn Beach (stage id 0) in 37.5 s with two stars.
  await signIn(a);
  await open(a);
  expect((await view(a)).sel).toBe(0);
  await clearShown(a, 37.5, 2);
  await expect.poll(() => accountCleared(server, SLUG), { timeout: 10_000 }).toEqual(['dawn-beach', 'dawn-beach:par']);
  expect(accountRecords(server, SLUG).find((record) => record.unit === 'dawn-beach')).toMatchObject({ kind: 'level', status: 2, stars: 2, best: 37.5, better: 'low' });
  await expect.poll(() => accountKeys(server, SLUG)).toEqual(expect.arrayContaining(['hiscore', 'stages']));
  expect(accountKeys(server, SLUG).filter((name) => name.startsWith('ghost'))).toEqual([]); // the replay of the ride stays on the device it was ridden on
  expect(await stored<{ time: number }>(a, SLUG, 'ghost:0')).toMatchObject({ v: 1, time: 37.5 });
  expect(accountRecords(server, SLUG).find((record) => record.unit === 'dawn-beach:par')).toMatchObject({ kind: 'mode', status: 2 }); // a medal is a flag, not a level
  expect(accountKeys(server, SLUG)).not.toContain('legacyChain'); // this device's decision stays on it
  const first = await view(a);

  // ---- Device B, same account: the home page knows where to go on, and the game opens there with A's result.
  await signIn(b);
  await expect(b.locator(`[data-continue-card="${SLUG}"]`)).toContainText('1-2 · Breezy Dunes');
  await open(b);
  const second = await view(b);
  expect(second.sel).toBe(4); // Breezy Dunes, stage 1-2: the next one in play order
  await expect(b.locator(ROOT)).toHaveAttribute('data-pelican-stage', '5');
  expect(second.bests[0]).toEqual({ time: 37.5, fish: 0, stars: 2, medals: 1 });
  expect(second.bests).toEqual(first.bests);
  expect(second.stars).toBe(2);
  expect(second.hiScore).toBe(first.hiScore);
  expect(second.open).toEqual([true, false, false, false, true, ...Array(7).fill(false)]);
  expect(second.legacyChain).toBe(false); // not taken for a save from before the coasts
  expect(await stored(b, SLUG, 'ghost:0')).toBeUndefined(); // the time, stars and medal came along; the ghost did not

  // ---- B rides on: Breezy Dunes. A, reopened, has both and continues at Rolling Tide.
  await clearShown(b, 61.2, 3);
  await expect.poll(() => accountCleared(server, SLUG), { timeout: 10_000 }).toEqual(['breezy-dunes', 'dawn-beach', 'dawn-beach:par']);
  await open(a);
  const third = await view(a);
  expect(third.sel).toBe(5);
  expect(third.bests[4]).toMatchObject({ time: 61.2, stars: 3, medals: 2 });
  expect(third.bests[0]).toEqual(first.bests[0]);
  expect(third.stars).toBe(5);
}
