import { expect, type Page, type TestInfo } from '@playwright/test';
import { accountRecords, openGame, signIn, stored, type Devices } from './kit';

/**
 * Pocket Survivor (arena). Device A really plays, through the game's own dev hook (`canvas.arenaDebug`, which
 * steps the real simulation fast and hands the run's end to the shell exactly as a player's death does): it
 * clears Bamboo Grove (mid-boss and final boss), which opens River Plain. Device B, same account, opens the
 * game: Bamboo Grove is cleared there, River Plain can be entered (with a real key press) and War Camp cannot;
 * B then beats River Plain's mid-boss, and A, reopened, finds War Camp open.
 */
const SLUG = 'arena', CANVAS = '[data-stage] canvas';
type Profile = { jade: number; stages: string[]; cleared: string[]; best: Record<string, number>; generals: string[]; last: { stage: string } };
type Snapshot = { screen: string; selected: string; stage: string; profile: Profile };

async function open(page: Page): Promise<void> {
  await openGame(page, SLUG, CANVAS);
  await page.waitForFunction((selector) => !!(document.querySelector(selector) as unknown as { arenaDebug?: unknown } | null)?.arenaDebug, CANVAS);
}
const look = (page: Page) => page.evaluate((selector) => {
  const debug = (document.querySelector(selector) as unknown as { arenaDebug: { screen: string; selected: string; state: { stage: string }; profile: unknown } }).arenaDebug;
  return JSON.parse(JSON.stringify({ screen: debug.screen, selected: debug.selected, stage: debug.state.stage, profile: debug.profile }));
}, CANVAS) as Promise<Snapshot>;
/** Play the run that is on screen until the mid-boss (and, for 'clear', the final boss) has fallen, then lose it and return to camp. */
const finishRun = (page: Page, goal: 'mid' | 'clear') => page.evaluate(([selector, want]) => {
  type Debug = { state: { phase: string; hp: number; midDown: boolean; bossesDown: number }; advance(seconds: number, immortal?: boolean): void; event(event: { type: 'dead' }): void; camp(): void };
  const debug = (document.querySelector(selector) as unknown as { arenaDebug: Debug }).arenaDebug;
  const met = () => debug.state.midDown && (want === 'mid' || debug.state.bossesDown > 0);
  for (let chunk = 0; chunk < 280 && !met(); chunk++) debug.advance(5, true);
  if (!met()) return false;
  for (let tries = 0; tries < 60 && debug.state.phase !== 'dead'; tries++) { debug.state.hp = -1e9; debug.advance(1, false); }
  debug.event({ type: 'dead' });
  debug.camp();
  return true;
}, [CANVAS, goal] as const);
const status = (devices: Devices) => Object.fromEntries(accountRecords(devices.server, SLUG).filter((record) => record.kind === 'level').map((record) => [record.unit, record.status]));

export default async function check(devices: Devices, _testInfo: TestInfo): Promise<void> {
  const { a, b, server } = devices;

  // ---- Device A: signed in, a new player. River Plain is locked; Bamboo Grove is cleared in a real run.
  await signIn(a);
  await open(a);
  expect((await look(a)).profile.stages).toEqual(['bamboo', 'march']);
  await a.locator(CANVAS).focus();
  await a.keyboard.press('2'); // River Plain: locked, the camp stays
  expect((await look(a)).screen).toBe('camp');
  await a.keyboard.press('1'); // Bamboo Grove
  expect(await look(a)).toMatchObject({ screen: 'run', stage: 'bamboo' });
  expect(await finishRun(a, 'clear')).toBe(true);
  const first = await look(a);
  expect(first.profile.cleared).toEqual(['bamboo']);
  expect(first.profile.stages).toEqual(['bamboo', 'march', 'river']);
  expect(first.profile.jade).toBeGreaterThan(0);
  await expect.poll(() => status(devices), { timeout: 10_000 }).toEqual({ bamboo: 2, river: 0 });
  const records = accountRecords(server, SLUG);
  expect(records.find((record) => record.unit === 'bamboo')).toMatchObject({ kind: 'level', best: first.profile.best.bamboo, better: 'high' });
  expect(records.find((record) => record.unit === 'best-run')).toMatchObject({ kind: 'mode', best: await stored<number>(a, SLUG, 'arena-best'), better: 'high' });
  await expect.poll(() => Object.keys(server.stored(1, SLUG)?.keys ?? {}).sort(), { timeout: 10_000 }).toEqual(['arena-best', 'arena-profile']);

  // ---- Device B: same account, never played. The home page knows where the player is; the game continues there.
  await signIn(b);
  await expect(b.locator(`[data-continue-card="${SLUG}"]`)).toContainText('Pocket Survivor');
  await open(b);
  const second = await look(b);
  expect(second.screen).toBe('camp');
  expect(second.profile).toEqual(first.profile); // cleared, open, bests, jade, generals: all of it
  expect(second.selected).toBe('bamboo'); // the camp opens on the battleground last played
  expect(await stored<number>(b, SLUG, 'arena-best')).toBe(await stored<number>(a, SLUG, 'arena-best'));
  await b.locator(CANVAS).focus();
  await b.keyboard.press('3'); // War Camp: still locked
  expect((await look(b)).screen).toBe('camp');
  await b.keyboard.press('2'); // River Plain: open here because it was opened on device A
  expect(await look(b)).toMatchObject({ screen: 'run', stage: 'river' });
  expect(await finishRun(b, 'mid')).toBe(true);
  expect((await look(b)).profile.stages).toEqual(['bamboo', 'march', 'river', 'camp']);
  // (the mid-boss can outlive the final boss's arrival, so River Plain may even be cleared by then: played is what matters)
  await expect.poll(() => status(devices), { timeout: 10_000 }).toMatchObject({ bamboo: 2, camp: 0 });
  expect(status(devices).river).toBeGreaterThanOrEqual(1);

  // ---- Device A again: War Camp is open, River Plain has its best, and the camp opens on River Plain.
  await open(a);
  const third = await look(a);
  expect(third.profile.stages).toEqual(['bamboo', 'march', 'river', 'camp']);
  expect(third.profile.cleared).toContain('bamboo');
  expect(third.profile.best.river).toBeGreaterThan(0);
  expect(third.selected).toBe('river');
  await a.locator(CANVAS).focus();
  await a.keyboard.press('3');
  expect(await look(a)).toMatchObject({ screen: 'run', stage: 'camp' });
}
