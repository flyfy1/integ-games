import { expect, type Page, type TestInfo } from '@playwright/test';
import { parseScript } from '../../../src/games/lantern-works/script';
import { SOLUTIONS } from '../../lantern-works-solutions';
import { USER, accountCleared, accountRecords, openGame, signIn, stored, type Devices } from './kit';

/**
 * Lantern Works. Device A really plays 1-1 (the reference build goes in through the game's own edit path, Run is
 * pressed, the factory delivers in real time) and leaves two belts on the floor of 1-2. Device B, same account,
 * finds 1-1 delivered with the same stars, "Continue" at 1-2, and A's half-made build waiting there.
 */
const SLUG = 'lantern-works', ROOT = '[data-lantern-works]';
type LevelRec = { stars: boolean[]; bestParts: number | null; bestBeats: number | null; build?: { kind: string; x: number; y: number }[] };
type Handle = {
  save: { levels: Record<string, LevelRec> }; screen: string; play: { level: { id: string }; sim: { parts: (null | { kind: string; fixed?: boolean })[] } } | null;
  openLevel(id: string): void; closeCard(): void; edit(e: unknown): unknown; run(): void; mapScreen(): void; titleScreen(): void;
};
const lw = <T>(page: Page, fn: (handle: Handle, arg: never) => T, arg?: unknown) => page.evaluate(`(${fn.toString()})(document.querySelector('${ROOT}').__lw, ${JSON.stringify(arg ?? null)})`) as Promise<T>;

export default async function check({ a, b, server }: Devices, _testInfo: TestInfo): Promise<void> {
  // ---- device A plays 1-1 to its delivery
  await signIn(a);
  await openGame(a, SLUG, ROOT);
  const edits = parseScript(SOLUTIONS['1-1'].straight).map((timed) => timed.edit);
  await lw(a, (h, list) => { h.openLevel('1-1'); h.closeCard(); for (const edit of list as unknown[]) h.edit(edit); h.run(); }, edits);
  await expect.poll(() => lw(a, (h) => !!h.save.levels['1-1']?.stars[0]), { timeout: 30_000 }).toBe(true);
  const won = await lw(a, (h) => h.save.levels['1-1']);
  expect(won.bestBeats).toBeGreaterThan(0); expect(won.bestParts).toBe(6);
  // … and starts on 1-2
  await lw(a, (h) => { h.titleScreen(); h.openLevel('1-2'); h.closeCard(); h.edit({ op: 'place', kind: 'belt', x: 1, y: 2, dir: 0 }); h.edit({ op: 'place', kind: 'belt', x: 2, y: 2, dir: 3 }); h.titleScreen(); });
  expect((await stored<{ levels: Record<string, LevelRec> }>(a, SLUG, 'save'))!.levels['1-2'].build).toHaveLength(2);
  await expect.poll(() => accountCleared(server, SLUG), { timeout: 10_000 }).toContain('1-1');
  await expect.poll(() => server.stored(USER.id, SLUG)?.keys.save?.v ?? '', { timeout: 10_000 }).toContain('"1-2"');
  const main = accountRecords(server, SLUG).find((record) => record.unit === '1-1')!;
  expect(main).toMatchObject({ kind: 'level', status: 2, stars: won.stars.filter(Boolean).length, best: won.bestBeats, better: 'low' });
  expect(accountRecords(server, SLUG).find((record) => record.unit === '1-1:parts')).toMatchObject({ kind: 'mode', best: 6, better: 'low' });
  expect(accountCleared(server, SLUG).includes('1-1:tidy')).toBe(won.stars[1]);
  expect(accountCleared(server, SLUG).includes('1-1:swift')).toBe(won.stars[2]);

  // ---- device B, the same account: the home page already knows, and the game continues at 1-2
  await signIn(b);
  const card = b.locator(`[data-continue-card="${SLUG}"]`);
  await expect(card).toContainText('Lantern Works'); await expect(card).toContainText('1-2');
  await openGame(b, SLUG, ROOT);
  const play = b.locator(`${ROOT} .lw-menu .lw-btn.primary`);
  await expect(play).toContainText('1-2');
  expect(await lw(b, (h) => h.save.levels['1-1'])).toEqual(won);
  await lw(b, (h) => h.mapScreen());
  const node = (id: string) => b.locator(`${ROOT} .lw-node`, { has: b.locator('.id', { hasText: id }) });
  await expect(node('1-1').locator('.st .on')).toHaveCount(won.stars.filter(Boolean).length);
  await expect(node('1-2')).toBeEnabled(); await expect(node('1-2')).toHaveClass(/current/);
  await expect(node('1-3')).toBeDisabled();
  await lw(b, (h) => h.titleScreen());
  await play.click();
  expect(await lw(b, (h) => h.play?.level.id)).toBe('1-2');
  expect(await lw(b, (h) => h.play!.sim.parts.filter((part) => part && !part.fixed).length)).toBe(2); // A's two belts are on B's floor
}
