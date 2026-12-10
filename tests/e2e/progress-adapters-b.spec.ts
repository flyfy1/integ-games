import { expect, test, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { MockProgressServer } from '../../src/core/progress-mock';
import { emptyCareer, recordSoloMatch, recordTourStop } from '../../src/games/tank-brawl-opus/career';
import { silence } from './silence';

/**
 * One browser check per game of this batch (Tank Brawl, Shove Pond, Tank Clash, Pad Pals, Geo Quiz): device A
 * makes progress, device B (another browser context, the same account) opens the game and visibly continues from
 * there. The account is the in-memory server (src/core/progress-mock.ts), as in progress-sync.spec.ts.
 *
 * Really played by the script: Shove Pond (two lessons, by keyboard), Pad Pals (the first level, with a
 * controller) and Geo Quiz (a Journey stop, by clicking). Tank Brawl's device A is seeded through the game's own
 * storage keys with a career built by the game's own recording functions (an action match cannot be scripted);
 * Tank Clash's device A wins its stage through the game's playtest hook (the enemies are removed, then the
 * game's own stage-end code runs and saves).
 */
const API = 'http://127.0.0.1:8104';
const ANN = { id: 1, name: 'Ann' };
const KEY = (slug: string, key: string) => `integ-games:v1:game:${slug}:${key}`;

async function device(context: BrowserContext, server: MockProgressServer): Promise<Page> {
  await silence(context);
  await context.route(`${API}/**`, (route) => server.fulfill(route));
  return context.newPage();
}
/** Two devices of one account, both signed in and on the home page. */
async function twoDevices(browser: Browser, baseURL: string | undefined, testInfo: TestInfo, init?: (context: BrowserContext) => Promise<unknown>) {
  const options = { ...testInfo.project.use, baseURL } as Parameters<typeof browser.newContext>[0];
  const server = new MockProgressServer(); server.signIn(ANN);
  const contexts = [await browser.newContext(options), await browser.newContext(options)];
  const errors: string[] = [], pages: Page[] = [];
  for (const context of contexts) {
    await init?.(context);
    const page = await device(context, server);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/');
    await page.evaluate(() => localStorage.setItem('integ-games:session', 'mock-1'));
    await page.goto('/');
    await expect(page.locator('integ-family-bar .il-account')).toBeVisible();
    pages.push(page);
  }
  const records = (slug: string) => server.stored(ANN.id, slug)?.records ?? [];
  const cleared = (slug: string) => records(slug).filter((record) => record.kind === 'level' && record.status === 2).map((record) => record.unit).sort();
  const close = async () => {
    for (const page of pages) expect(await page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken)).toEqual([]);
    expect(errors).toEqual([]);
    for (const context of contexts) await context.close();
  };
  return { server, a: pages[0], b: pages[1], records, cleared, close };
}
/** Open a game's page and get past the phone's start screen. */
async function openGame(page: Page, slug: string, root: string) {
  await page.goto(`/play/${slug}/`);
  await page.waitForSelector(`[data-action="start-game"], ${root}`);
  const start = page.locator('[data-action="start-game"]');
  if (await start.count()) await start.click();
  await expect(page.locator(root)).toBeVisible();
  return page.locator(root);
}

test('Tank Brawl: tour stars and the tour map\'s cursor follow the account', async ({ browser, baseURL }, testInfo) => {
  const { server, a, b, cleared, records, close } = await twoDevices(browser, baseURL, testInfo);
  // Device A: a career as the game records it (three tour stops, a win against the Easy bot), in the game's own keys.
  let career = emptyCareer();
  for (const [stop, stars] of [[0, 3], [1, 2], [2, 1]]) career = recordTourStop(career, stop, stars).career;
  career = recordSoloMatch(career, 0, true, 370).career;
  await a.evaluate(([careerKey, settingsKey, value]) => {
    localStorage.setItem(careerKey, value);
    localStorage.setItem(settingsKey, JSON.stringify({ mode: 'tour', players: 1, skill: 1, arena: 'shuffle', target: 3, hat: 'sun', stop: 3 }));
  }, [KEY('tank-brawl-opus', 'career'), KEY('tank-brawl-opus', 'settings'), JSON.stringify(career)]);
  await openGame(a, 'tank-brawl-opus', '[data-tank-brawl]');
  await expect.poll(() => cleared('tank-brawl-opus'), { timeout: 10_000 }).toEqual(['bot-easy', 'tour-1', 'tour-2', 'tour-3']);
  expect(records('tank-brawl-opus').find((record) => record.unit === 'tour-1')?.stars).toBe(3);
  expect(server.stored(ANN.id, 'tank-brawl-opus')?.resume?.unit).toBe('tour-4');

  // Device B: the same stars on the map, the cursor on stop 4, and PLAY starts stop 4.
  // (No Continue card is expected here: a save that was on the device before sync existed does not pose as just played.)
  await openGame(b, 'tank-brawl-opus', '[data-tank-brawl]');
  type Hook = { state(): { screen: string; tourStop: number; settings: { stop: number; mode: string; hat: string }; career: { tour: number[]; botWins: number[] } }; overlay(): { kind: string; cursor?: number; nodes?: { stars: number; locked: boolean }[] } };
  const hook = <T>(fn: (hook: Hook) => T) => b.evaluate(`(${fn.toString()})(globalThis.__tankBrawl)`) as Promise<T>;
  expect(await hook((h) => h.state().career.tour.slice(0, 5))).toEqual([3, 2, 1, 0, 0]);
  expect(await hook((h) => h.state().career.botWins)).toEqual([1, 0, 0, 0]);
  expect(await hook((h) => h.state().settings)).toMatchObject({ mode: 'tour', stop: 3, hat: 'sun' });
  await b.locator('[data-tank-brawl] canvas').focus();
  await b.keyboard.press('Space'); // START opens the tour map
  await expect.poll(() => hook((h) => h.overlay().kind)).toBe('tour');
  const map = await hook((h) => h.overlay());
  expect(map.cursor).toBe(3);
  expect(map.nodes!.map((node) => node.stars).slice(0, 5)).toEqual([3, 2, 1, 0, 0]);
  expect(map.nodes!.map((node) => node.locked).slice(0, 6)).toEqual([false, false, false, false, true, true]);
  await b.keyboard.press('Space'); // PLAY
  await expect.poll(() => hook((h) => h.state().tourStop)).toBe(3);
  await close();
});

test('Shove Pond: lessons follow the account, and the frog name never leaves the device', async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(90_000);
  const { server, a, b, cleared, close } = await twoDevices(browser, baseURL, testInfo);
  // Device A has an old save with a typed name in it, and then really plays the first two lessons.
  await a.evaluate((key) => localStorage.setItem(key, JSON.stringify({ v: 1, lang: 'en', school: 0, puzzles: [], ladder: 0, name: 'Zoë Q. Tester', matches: 0, wins: 0, best: 0 })), KEY('shove-pond', 'save'));
  const rootA = await openGame(a, 'shove-pond', '[data-shove-pond]');
  await expect(rootA).toHaveAttribute('data-scene', 'lesson-1');
  const play = async (keys: string[], next: string) => {
    await rootA.focus();
    await expect(rootA).toHaveAttribute('data-phase', 'plan');
    for (const key of keys) await a.keyboard.press(key);
    await a.keyboard.press('Enter');
    await expect(rootA).toHaveAttribute('data-scene', next, { timeout: 20_000 });
  };
  await play(['ArrowUp', 'ArrowRight', 'ArrowRight'], 'lesson-2'); // "hop": URR
  await play(['ArrowRight', 'ArrowRight', 'Space'], 'lesson-3'); // "shove": RRB
  await expect.poll(() => cleared('shove-pond'), { timeout: 10_000 }).toEqual(['lesson-hop', 'lesson-shove']);
  expect(await a.evaluate((key) => localStorage.getItem(key), KEY('shove-pond', 'name'))).toBe('"Zoë Q. Tester"');
  expect(await a.evaluate((key) => localStorage.getItem(key), KEY('shove-pond', 'save'))).toBeNull();

  // Device B continues at lesson 3 and has no name from the account.
  await b.goto('/');
  await expect(b.locator('[data-continue-card="shove-pond"]')).toContainText('Lesson 3'); // lesson-lead, in the game's words
  const rootB = await openGame(b, 'shove-pond', '[data-shove-pond]');
  await expect(rootB).toHaveAttribute('data-scene', 'lesson-3');
  expect(await b.evaluate((key) => localStorage.getItem(key), KEY('shove-pond', 'name'))).toBeNull();
  await b.goto('/'); await a.goto('/');
  await b.waitForTimeout(500);
  // Nothing that went to the account, in any request or in what is stored, holds the name.
  const everything = JSON.stringify([server.log, [...(server.games.get(ANN.id)?.entries() ?? [])]]);
  expect(everything).toContain('lesson-hop');
  expect(everything).not.toContain('Zo'); expect(everything).not.toContain('Tester');
  expect(Object.keys(server.stored(ANN.id, 'shove-pond')!.keys)).toEqual(['pond']);
  await close();
});

test('Tank Clash: stars, the Hard crown and Continue follow the account', async ({ browser, baseURL }, testInfo) => {
  const { a, b, records, cleared, close } = await twoDevices(browser, baseURL, testInfo);
  type Hook = { getState(): { stageIndex: number; difficulty: string; enemiesRemainingToSpawn: unknown[]; spawnWarnings: unknown[]; tanks: { team: number; alive: boolean }[] }; getScreen(): string; getCampaign(): { stars: number[]; crowns: boolean[]; resume: { stageIndex: number } | null }; startBattle(): void; setConfig(patch: Record<string, unknown>): void; step(frames?: number): void };
  const hook = <T>(page: Page, fn: (hook: Hook) => T) => page.evaluate(`(${fn.toString()})(globalThis.__tankClash)`) as Promise<T>;
  // Device A: start stage 1 on Hard, take the enemies away, and let the game end and record the stage itself.
  await openGame(a, 'tank-clash', '[data-tank-clash]');
  await hook(a, (h) => {
    h.setConfig({ mode: 'coop', teamSetup: '1p-solo', difficulty: 'hard', stageIndex: 0 });
    h.startBattle();
    const state = h.getState();
    state.enemiesRemainingToSpawn = []; state.spawnWarnings = [];
    for (const tank of state.tanks) if (tank.team === 3) tank.alive = false;
    h.step(2); h.step(80);
  });
  expect(await hook(a, (h) => h.getScreen())).toBe('results');
  const saved = await hook(a, (h) => h.getCampaign());
  expect(saved.stars[0]).toBeGreaterThan(0); expect(saved.crowns[0]).toBe(true); expect(saved.resume?.stageIndex).toBe(1);
  await expect.poll(() => cleared('tank-clash'), { timeout: 10_000 }).toEqual(['stage-1']);
  expect(records('tank-clash').find((record) => record.unit === 'stage-1:hard')).toMatchObject({ kind: 'mode', status: 2 }); // the Hard crown is a flag, not a second level

  // Device B: the same stars and crown, the lobby on stage 2 with the same Continue.
  await b.goto('/');
  await expect(b.locator('[data-continue-card="tank-clash"]')).toContainText('Stage 2');
  const rootB = await openGame(b, 'tank-clash', '[data-tank-clash]');
  const there = await hook(b, (h) => h.getCampaign());
  expect(there.stars).toEqual(saved.stars); expect(there.crowns).toEqual(saved.crowns);
  expect(await hook(b, (h) => h.getState().stageIndex)).toBe(1);
  await expect(rootB.locator('[data-id="continue"]')).toContainText('stage 2');
  await expect(rootB.locator('.tc-camp')).toContainText(`${saved.stars[0]} / 36`);
  await rootB.locator('[data-id="stage-prev"]').click();
  await expect(rootB.locator('.tc-camp')).toContainText('👑');
  await rootB.locator('[data-id="continue"]').click();
  await expect.poll(() => hook(b, (h) => [h.getScreen(), h.getState().stageIndex, h.getState().difficulty])).toEqual(['none', 1, 'hard']);
  await close();
});

test('Pad Pals: stars and the open level follow the account', async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'played with a (fake) controller, as in arcade.spec.ts');
  test.setTimeout(90_000);
  const { a, b, cleared, close } = await twoDevices(browser, baseURL, testInfo, (context) => context.addInitScript(() => {
    const pad = { id: 'Test Pad (STANDARD GAMEPAD)', mapping: 'standard', connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })) };
    (window as Window & { testPad?: typeof pad }).testPad = pad;
    Object.defineProperty(navigator, 'getGamepads', { value: () => [pad] });
  }));
  const tap = async (page: Page) => {
    await page.evaluate(() => { (window as unknown as { testPad: { buttons: Array<{ pressed: boolean }> } }).testPad.buttons[0].pressed = true; });
    await page.waitForTimeout(80);
    await page.evaluate(() => { (window as unknown as { testPad: { buttons: Array<{ pressed: boolean }> } }).testPad.buttons[0].pressed = false; });
    await page.waitForTimeout(80);
  };
  type View = { screen: string; cursor: string; level: string; stars: number; cells: { id: string; open: boolean; stars: number }[] };
  const view = (page: Page) => page.evaluate(() => (document.querySelector('[data-pad-pals]') as unknown as { __padPals: { view(): View } }).__padPals.view());
  // Device A really plays the first level: one press per flower.
  await openGame(a, 'pad-pals', '[data-pad-pals] canvas');
  await tap(a); await tap(a);
  await expect(a.locator('[data-pad=skip]')).toBeVisible();
  await a.waitForTimeout(1800);
  await expect.poll(async () => { await tap(a); await a.waitForTimeout(350); return (await view(a)).cells[0].stars; }, { timeout: 20_000 }).toBeGreaterThan(0);
  const stars = (await view(a)).cells[0].stars;
  await expect.poll(() => cleared('pad-pals'), { timeout: 10_000 }).toEqual(['hello:0']);

  // Device B: the first level has its stars, the second is open and the cursor waits on it; one press starts it.
  await b.goto('/');
  await expect(b.locator('[data-continue-card="pad-pals"]')).toContainText('Frog Pond'); // two:0
  await openGame(b, 'pad-pals', '[data-pad-pals] canvas');
  await tap(b); // title → map
  await expect.poll(async () => (await view(b)).screen).toBe('map');
  const map = await view(b);
  expect(map.cursor).toBe('two');
  expect(map.cells.slice(0, 3)).toEqual([{ id: 'hello', open: true, stars }, { id: 'two', open: true, stars: 0 }, { id: 'mole', open: false, stars: 0 }]);
  expect(map.stars).toBe(stars);
  await tap(b);
  await expect.poll(async () => { const now = await view(b); return [now.screen === 'ready' || now.screen === 'play', now.level]; }).toEqual([true, 'two']);
  await close();
});

test('Geo Quiz: the Journey and the atlas follow the account', async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(90_000);
  const { a, b, records, cleared, close } = await twoDevices(browser, baseURL, testInfo);
  // Device A really travels the first stop of Europe (a travel stop is cleared by finishing it, right or wrong).
  const rootA = await openGame(a, 'capital-quiz', '[data-cq]');
  await rootA.locator('[data-challenge="journey"]').click();
  await rootA.locator('[data-region="Europe"]').click();
  for (let i = 0; i < 10; i++) {
    await rootA.locator('.cq-option').first().click();
    await rootA.locator('[data-next-btn]').click();
  }
  await expect(rootA.locator('.cq-result')).toBeVisible();
  await rootA.locator('[data-passport]').click();
  await expect(rootA.locator('[data-region="Europe"]')).toContainText('Stop 2');
  await rootA.locator('[data-menu]').click();
  const atlasLine = (root: typeof rootA) => root.locator('[data-mode] .cq-atlas small').allTextContents();
  const atlasA = await atlasLine(rootA);
  expect(atlasA).toHaveLength(4);
  await expect.poll(() => cleared('capital-quiz'), { timeout: 10_000 }).toEqual(['europe-1']); // the levels are the Journey's stops
  // ...and the atlas is a collection beside them: one mode record per country and kind.
  const collected = records('capital-quiz').filter((record) => record.kind === 'mode' && record.status === 2 && record.unit.includes(':')).map((record) => record.unit).sort();

  // Device B: Europe shows its first stop done, the button goes to stop 2, and the atlas counts are the same.
  await b.goto('/');
  await expect(b.locator('[data-continue-card="capital-quiz"]')).toContainText('Europe · Stop 2');
  const rootB = await openGame(b, 'capital-quiz', '[data-cq]');
  expect(await atlasLine(rootB)).toEqual(atlasA);
  expect(await b.evaluate((key) => { const atlas = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, string[]>; return Object.entries(atlas).flatMap(([kind, list]) => list.map((iso) => `${kind}:${iso}`)).sort(); }, KEY('capital-quiz', 'atlas'))).toEqual(collected);
  await rootB.locator('[data-challenge="journey"]').click();
  const europe = rootB.locator('.cq-leg').first();
  await expect(europe.locator('.cq-stops i').nth(0)).toHaveClass(/is-on/);
  await expect(europe.locator('.cq-stops i').nth(1)).toHaveClass(/is-now/);
  await expect(europe.locator('[data-region="Europe"]')).toContainText('Stop 2');
  await europe.locator('[data-region="Europe"]').click();
  await expect(rootB.locator('.cq-card')).toBeVisible();
  await close();
});
