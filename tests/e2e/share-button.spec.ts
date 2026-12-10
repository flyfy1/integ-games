import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { silence } from './silence';

// The shell's Share button inside the immersive stage (what a phone shows while a game runs).
test.beforeEach(async ({ context }) => { await silence(context); });
const allSlugs = (JSON.parse(readFileSync(new URL('../../src/core/catalog-data.json', import.meta.url), 'utf8')) as string[][]).map((row) => row[0]);
const titles = Object.fromEntries((JSON.parse(readFileSync(new URL('../../src/core/catalog-data.json', import.meta.url), 'utf8')) as string[][]).map((row) => [row[0], row[1]]));
const noStageShare = ['plus-pals'];
type Probe = Window & { shares: ShareData[]; leaks: string[]; copied?: string };

/** navigator.share records what it was given; `leaks` collects every input event from the shell's share controls that a game could see. */
async function stubShare(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Probe;
    w.shares = []; w.leaks = [];
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (data: ShareData) => { w.shares.push(data); } });
  });
}
/** Listeners where games listen: the stage (capture), the document and the window (capture and bubble), all added after the shell's own. */
async function watchLeaks(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as Probe;
    const stage = document.querySelector('[data-stage]')!;
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'click', 'keydown', 'keyup']) {
      const note = (where: string) => (event: Event) => { if (event.target instanceof Element && event.target.closest('[data-stage-share]')) w.leaks.push(`${type}@${where}`); };
      stage.addEventListener(type, note('stage-capture'), true);
      stage.addEventListener(type, note('stage'));
      document.addEventListener(type, note('document'));
      window.addEventListener(type, note('window-capture'), true);
      window.addEventListener(type, note('window'));
    }
  });
}
const probe = (page: Page) => page.evaluate(() => { const w = window as unknown as Probe; return { shares: w.shares, leaks: w.leaks }; });
async function startImmersive(page: Page, path: string) {
  await page.goto(path);
  await page.locator('[data-action="start-game"]').tap();
  await expect(page.locator('[data-stage]')).toHaveClass(/is-immersive/);
  await expect(page.locator('[data-stage]')).not.toHaveAttribute('aria-busy', 'true');
}

test('every cabinet shows the shell Share in immersive mode, and a tap shares its link without reaching the game', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'phone profile: immersive launch');
  test.setTimeout(240000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await stubShare(page);
  expect(allSlugs).toHaveLength(34);
  for (const slug of allSlugs) {
    await test.step(slug, async () => {
      await startImmersive(page, `/play/${slug}/`);
      const stage = page.locator('[data-stage]');
      const share = stage.getByRole('button', { name: 'Share this game' });
      await expect(stage.getByRole('button', { name: 'Exit full screen' })).toBeVisible();
      if (noStageShare.includes(slug)) { await expect(stage.locator('[data-stage-share]')).toHaveCount(0); return; }
      await expect(share).toBeVisible();
      // the same disc as the ×, next to it, and nothing of the game on top of it
      const [a, b] = [await stage.getByRole('button', { name: 'Exit full screen' }).boundingBox(), await share.boundingBox()];
      expect([b!.width, b!.height]).toEqual([44, 44]);
      // (Ashfall draws its × at 48px; everywhere else the two discs are the same size)
      if (slug !== 'ashfall') expect([a!.width, a!.height]).toEqual([44, 44]);
      expect(Math.abs(b!.x - a!.x) + Math.abs(b!.y - a!.y)).toBe(52);
      // no overlap with the × or with the shared in-stage pause button
      const pauseButton = stage.locator('.stage-pause:visible');
      const pause = (await pauseButton.count()) ? await pauseButton.first().boundingBox() : null;
      for (const other of [a!, pause]) if (other) expect(b!.x + b!.width <= other.x || other.x + other.width <= b!.x || b!.y + b!.height <= other.y || other.y + other.height <= b!.y).toBe(true);
      await watchLeaks(page);
      await share.tap();
      await expect.poll(async () => (await probe(page)).shares).toEqual([{ title: `${titles[slug]} · Integ Games`, text: `${titles[slug]}, free in the browser. One round with me?`, url: `https://games.integ.life/play/${slug}/` }]);
      // confirmation inside the stage; the game is paused under an obvious Resume
      await expect(stage.locator('[data-stage-share-status]')).toHaveText('Game shared.');
      await expect(stage.locator('[data-overlay]')).toBeVisible();
      expect((await probe(page)).leaks).toEqual([]);
      expect(await share.evaluate((button) => document.activeElement === button)).toBe(false);
      await stage.locator('[data-overlay]').getByRole('button', { name: 'Resume' }).tap();
      await expect(stage.locator('[data-overlay]')).toBeHidden();
      await expect(stage).toHaveClass(/is-immersive/);
      await expect(share).toBeVisible();
      // the shell's Restart rebuilds nothing of the shell: the button is still there
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      await stage.locator('[data-overlay]').getByRole('button', { name: 'Restart' }).tap();
      await expect(stage.locator('[data-overlay]')).toBeHidden();
      await expect(share).toBeVisible();
    });
  }
  expect(errors).toEqual([]);
});

test('a tap on Share does not play a move: Frost Glide and Merge 2048 keep their state', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'phone profile: immersive launch');
  await stubShare(page);
  await startImmersive(page, '/play/frost-glide/');
  const stage = page.locator('[data-stage]');
  const fgState = () => stage.locator('.fg-count').evaluate((root) => root.textContent);
  const before = await fgState();
  await stage.getByRole('button', { name: 'Share this game' }).tap();
  await expect(stage.locator('[data-overlay]')).toBeVisible();
  await stage.locator('[data-overlay]').getByRole('button', { name: 'Resume' }).tap();
  await page.waitForTimeout(400);
  expect(await fgState()).toBe(before);
  // positive control: the same probe does see a real move
  await stage.locator('.fg').press('ArrowDown');
  await expect.poll(fgState).not.toBe(before);

  await startImmersive(page, '/play/merge-2048/');
  const board = () => stage.locator('.merge-board').evaluate((el) => el.textContent);
  const tiles = await board();
  await stage.getByRole('button', { name: 'Share this game' }).tap();
  await stage.locator('[data-overlay]').getByRole('button', { name: 'Resume' }).tap();
  await page.waitForTimeout(300);
  expect(await board()).toBe(tiles);
  expect((await probe(page)).shares).toHaveLength(1);
});

test('keyboard: Enter on the in-stage Share shares once, hands focus back, and a following Space is the game\'s', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop keyboard and mouse');
  await stubShare(page);
  await page.goto('/play/merge-2048/');
  const stage = page.locator('[data-stage]');
  // outside immersive mode the stage has no Share of its own: the play bar's is in view
  await expect(stage.locator('.immersive-share')).toBeHidden();
  await page.getByRole('button', { name: 'Play in full screen' }).click();
  const share = stage.getByRole('button', { name: 'Share this game' });
  await expect(share).toBeVisible();
  await watchLeaks(page);
  await share.focus();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await probe(page)).shares.length).toBe(1);
  expect(await share.evaluate((button) => document.activeElement === button)).toBe(false);
  await page.keyboard.press('Space');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  const seen = await probe(page);
  expect(seen.shares).toHaveLength(1);
  expect(seen.leaks.filter((leak) => !leak.startsWith('keyup'))).toEqual([]);
  // mouse works the same
  await stage.locator('[data-overlay]').getByRole('button', { name: 'Resume' }).click();
  await share.click();
  await expect.poll(async () => (await probe(page)).shares.length).toBe(2);
  await expect(stage.locator('[data-stage-share-status]')).toHaveText('Game shared.');
});

test('with no share sheet the link is copied and a toast inside the stage says so', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'phone profile: immersive launch');
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { (window as unknown as Probe).copied = text; } } });
  });
  await startImmersive(page, '/play/flap/');
  const stage = page.locator('[data-stage]');
  await stage.getByRole('button', { name: 'Share this game' }).tap();
  await expect(stage.locator('[data-stage-share-status]')).toBeVisible();
  await expect(stage.locator('[data-stage-share-status]')).toHaveText('Game link copied.');
  expect(await page.evaluate(() => (window as unknown as Probe).copied)).toBe('https://games.integ.life/play/flap/');
});

test('with no share sheet and no clipboard the manual-copy panel opens inside the stage', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'phone profile: immersive launch');
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  });
  await startImmersive(page, '/play/arena/');
  const stage = page.locator('[data-stage]');
  await stage.getByRole('button', { name: 'Share this game' }).tap();
  const panel = stage.locator('[data-share-fallback]');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('textbox', { name: 'Game link' })).toHaveValue('https://games.integ.life/play/arena/');
  await expect(panel).toContainText('Select the link and copy it manually.');
  // fully on screen, above the Paused panel, and its buttons are reachable
  const box = (await panel.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0); expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width); expect(box.y + box.height).toBeLessThanOrEqual(view.height);
  await expect(stage.locator('[data-overlay]').getByRole('button', { name: 'Resume' })).toBeVisible();
  await stage.locator('[data-overlay]').getByRole('button', { name: 'Resume' }).tap({ trial: true });
  await panel.getByRole('button', { name: 'Close' }).tap();
  await expect(panel).toBeHidden();
  await testInfo.attach('manual-panel', { body: await page.screenshot(), contentType: 'image/png' });
});

test('on a phone held sideways the manual-copy panel leaves Resume and Restart reachable', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'phone profile: immersive launch');
  await page.setViewportSize({ width: 740, height: 360 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  });
  await startImmersive(page, '/play/tank-clash/');
  const stage = page.locator('[data-stage]');
  await stage.getByRole('button', { name: 'Share this game' }).tap();
  const panel = stage.locator('[data-share-fallback]');
  await expect(panel.getByRole('textbox', { name: 'Game link' })).toHaveValue('https://games.integ.life/play/tank-clash/');
  await stage.locator('[data-overlay]').getByRole('button', { name: 'Resume' }).tap({ trial: true });
  await stage.locator('[data-overlay]').getByRole('button', { name: 'Restart' }).tap({ trial: true });
  await panel.getByRole('button', { name: 'Copy link' }).tap({ trial: true });
  await stage.getByRole('button', { name: 'Exit full screen' }).tap({ trial: true });
  await panel.getByRole('button', { name: 'Close' }).tap();
  await expect(panel).toBeHidden();
});

test('a share sheet that drops native fullscreen leaves the game immersive and paused; Resume and × still work', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'phone profile: immersive launch');
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: async () => { if (document.fullscreenElement) await document.exitFullscreen(); await new Promise((done) => setTimeout(done, 150)); } });
  });
  await startImmersive(page, '/play/snake/');
  const stage = page.locator('[data-stage]');
  const wasFullscreen = await page.evaluate(() => !!document.fullscreenElement);
  testInfo.annotations.push({ type: 'native fullscreen before share', description: String(wasFullscreen) });
  await stage.getByRole('button', { name: 'Share this game' }).tap();
  await expect(stage.locator('[data-stage-share-status]')).toHaveText('Game shared.');
  expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(false);
  await expect(stage).toHaveClass(/is-immersive/);
  await expect(stage.locator('[data-overlay]')).toBeVisible();
  await stage.locator('[data-overlay]').getByRole('button', { name: 'Resume' }).tap();
  await expect(stage.locator('[data-overlay]')).toBeHidden();
  await expect(stage).toHaveClass(/is-immersive/);
  if (wasFullscreen) await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  // after the share, leaving fullscreen means leaving immersive mode again
  await page.waitForTimeout(1700);
  await stage.getByRole('button', { name: 'Exit full screen' }).tap();
  await expect(stage).not.toHaveClass(/is-immersive/);
  await expect(stage.locator('[data-stage-share]')).toHaveCount(0);
});

test('inside a Shove Pond room the Share is the room invite link', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'phone profile: immersive launch');
  await stubShare(page);
  await page.route('**/api/rooms**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/rooms') await route.fulfill({ json: { relay: 'rooms/v1' } });
    else if (path === '/api/rooms/ABCD') await route.fulfill({ json: { code: 'ABCD', seats: 1, online: [0], lastId: 1 } });
    else await route.fulfill({ status: 404, json: {} });
  });
  await startImmersive(page, '/play/shove-pond/?room=abcd');
  await page.locator('[data-stage]').getByRole('button', { name: 'Share this game' }).tap();
  await expect.poll(async () => (await probe(page)).shares.map((data) => data.url)).toEqual(['https://games.integ.life/play/shove-pond/?room=ABCD']);
});

test('on the production host a Share tap sends one share event and no game_start; the next real tap does start', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'phone profile: immersive launch');
  // The production hostname, served by the local dev server; every other request is aborted, so nothing reaches Google or any live API.
  const local = testInfo.project.use.baseURL!;
  await context.route('**/*', (route) => route.abort());
  await context.route('https://games.integ.life/**', async (route) => {
    const response = await route.fetch({ url: route.request().url().replace('https://games.integ.life', local) });
    await route.fulfill({ response });
  });
  await stubShare(page);
  await page.goto('https://games.integ.life/play/frost-glide/');
  await page.locator('[data-action="start-game"]').tap();
  const stage = page.locator('[data-stage]');
  await expect(stage).toHaveClass(/is-immersive/);
  const events = () => page.evaluate(() => ((window as unknown as { dataLayer?: unknown[] }).dataLayer ?? []).map((entry) => {
    const item = entry as { event?: string; integ_ev?: { name?: string; item?: string } } & ArrayLike<unknown>;
    if (item.event === 'integ_event') return `gtm:${item.integ_ev?.name}:${item.integ_ev?.item}`;
    if (item[0] === 'event') { const p = item[2] as Record<string, unknown>; return `ga:${String(item[1])}:${['method', 'content_type', 'item_id', 'source', 'slug'].map((key) => p[key]).join(',')}`; }
    return '';
  }).filter((line) => line && !line.startsWith('ga:page_view')));
  await stage.getByRole('button', { name: 'Share this game' }).tap();
  await expect(stage.locator('[data-stage-share-status]')).toHaveText('Game shared.');
  expect(await events()).toEqual(['ga:share:native,game,frost-glide,stage,frost-glide']);
  // a cancelled sheet is not a share
  await page.evaluate(() => { Object.defineProperty(navigator, 'share', { configurable: true, value: async () => { throw new DOMException('Cancelled', 'AbortError'); } }); });
  await stage.locator('[data-overlay]').getByRole('button', { name: 'Resume' }).tap();
  await stage.getByRole('button', { name: 'Share this game' }).tap();
  await expect(stage.locator('[data-overlay]')).toBeVisible();
  await stage.locator('[data-overlay]').getByRole('button', { name: 'Resume' }).tap();
  expect(await events()).toEqual(['ga:share:native,game,frost-glide,stage,frost-glide']);
  // positive control: a tap on the game itself is the start
  await stage.locator('.fg').tap({ position: { x: 180, y: 300 } });
  await expect.poll(events).toEqual(['ga:share:native,game,frost-glide,stage,frost-glide', 'gtm:game_start:frost-glide']);
});

test('Shove Pond: the room card\'s own invite button sends the share event, and a room that closes leaves the address', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'phone profile: immersive launch');
  // The production hostname served by the local dev server, with the room relay played here: nothing reaches Google or a live API.
  const local = testInfo.project.use.baseURL!;
  let alive = true;
  await context.route('**/*', (route) => route.abort());
  await context.route('https://games.integ.life/**', async (route) => {
    const response = await route.fetch({ url: route.request().url().replace('https://games.integ.life', local) });
    await route.fulfill({ response });
  });
  await context.route('**/api/rooms**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (route.request().method() === 'OPTIONS') await route.fulfill({ status: 204, headers: cors });
    else if (path === '/api/rooms') await route.fulfill({ headers: cors, json: { relay: 'rooms/v1' } });
    else if (!alive) await route.fulfill({ status: 404, headers: cors, json: {} });
    else if (path === '/api/rooms/ABCD') await route.fulfill({ headers: cors, json: { code: 'ABCD', seats: 1, online: [0], lastId: 1 } });
    else if (path === '/api/rooms/ABCD/join') await route.fulfill({ headers: cors, json: { code: 'ABCD', seat: 1, token: 't', now: Date.now(), log: [{ id: 1, kind: 'join', seat: 0, name: 'Moss' }, { id: 2, kind: 'join', seat: 1, name: 'Pip' }] } });
    else if (path === '/api/rooms/ABCD/events') await route.fulfill({ headers: { ...cors, 'content-type': 'text/event-stream' }, body: `data: ${JSON.stringify({ kind: 'hello', now: Date.now(), online: [0, 1] })}\n\n` });
    else await route.fulfill({ status: 404, headers: cors, json: {} });
  });
  await stubShare(page);
  await page.goto('https://games.integ.life/play/shove-pond/?room=abcd&from=chat');
  await page.locator('[data-action="start-game"]').tap();
  const stage = page.locator('[data-stage]');
  await expect(stage).toHaveClass(/is-immersive/);
  const events = () => page.evaluate(() => ((window as unknown as { dataLayer?: unknown[] }).dataLayer ?? []).map((entry) => {
    const item = entry as { event?: string; integ_ev?: { name?: string; item?: string } } & ArrayLike<unknown>;
    if (item.event === 'integ_event') return `gtm:${item.integ_ev?.name}:${item.integ_ev?.item}`;
    if (item[0] === 'event') return `ga:${String(item[1])}:${JSON.stringify(item[2])}`;
    return '';
  }).filter((line) => line && !line.startsWith('ga:page_view') && !line.startsWith('gtm:game_start')));
  // the invitee has not joined: the invite is on screen and the address still carries it
  const tag = stage.locator('[data-lobby-tag]');
  await expect(tag).toContainText('Room ABCD');
  expect(new URL(page.url()).searchParams.get('room')).toBe('abcd');
  await tag.getByRole('button', { name: 'Join' }).tap();
  const invite = stage.getByRole('button', { name: /Share link/ });
  await expect(invite).toBeVisible();
  await expect.poll(() => new URL(page.url()).searchParams.get('room')).toBe('ABCD');
  const before = await events();
  expect(before.filter((line) => line.includes('invite_')).map((line) => line.split(':').slice(0, 2).join(':'))).toEqual(['ga:invite_open', 'ga:invite_join']);
  await invite.tap();
  await expect.poll(async () => (await probe(page)).shares.map((data) => data.url)).toEqual(['https://games.integ.life/play/shove-pond/?room=ABCD']);
  const shareEvents = async () => (await events()).filter((line) => line.startsWith('ga:share:')).map((line) => JSON.parse(line.slice('ga:share:'.length)) as Record<string, unknown>);
  await expect.poll(shareEvents).toHaveLength(1);
  const sent = (await shareEvents())[0];
  expect(sent).toMatchObject({ method: 'native', content_type: 'room', item_id: 'shove-pond', source: 'invite', slug: 'shove-pond' });
  expect(JSON.stringify(sent)).not.toMatch(/ABCD|room=/i);
  // a cancelled sheet is not a share
  await page.evaluate(() => { Object.defineProperty(navigator, 'share', { configurable: true, value: async () => { throw new DOMException('Cancelled', 'AbortError'); } }); });
  await invite.tap();
  await page.waitForTimeout(300);
  expect(await shareEvents()).toHaveLength(1);
  // the room closes on the relay: the address stops naming it (the other parameter stays), and the shell shares the game
  alive = false;
  await expect.poll(() => page.url(), { timeout: 15000 }).toBe('https://games.integ.life/play/shove-pond/?from=chat');
  await stubShare(page);
  await page.evaluate(() => { const w = window as unknown as Probe; w.shares = []; Object.defineProperty(navigator, 'share', { configurable: true, value: async (data: ShareData) => { w.shares.push(data); } }); });
  await stage.getByRole('button', { name: 'Share this game' }).tap();
  await expect.poll(async () => (await probe(page)).shares.map((data) => data.url)).toEqual(['https://games.integ.life/play/shove-pond/']);
});
