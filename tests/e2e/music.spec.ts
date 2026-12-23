import { expect, test, type Page } from '@playwright/test';
import { silence } from './silence';

/**
 * Background music, end to end and without a sound: the browser is muted (playwright.config.ts), and what the
 * player does is read from `window.__music` (state, track, gain, ducks, every file it asked for) and from the
 * network. Which game gets which track: src/core/game-music.ts.
 */
test.beforeEach(async ({ context }) => { await silence(context); });

type Snapshot = { state: string; track: string | null; wanted: string | null; gain: number; ducked: boolean; ducks: number; enabled: boolean; volume: string; requests: string[] };
const music = (page: Page) => page.evaluate(() => (window as unknown as { __music: Snapshot }).__music);
/** Every music file the page asks the network for, by name. */
function musicRequests(page: Page): string[] {
  const files: string[] = [];
  page.on('request', (request) => { const hit = /\/music\/([^/?]+\.mp3)/.exec(request.url()); if (hit) files.push(hit[1]); });
  return files;
}
/** Start the open game as a player does: the phone's Start button, or (no gate) a first click on the page. */
async function begin(page: Page) {
  await page.waitForSelector('[data-action="start-game"], [data-stage]:not([aria-busy])');
  const start = page.locator('[data-action="start-game"]');
  if (await start.count()) await start.click();
  else await page.locator('.game-title h1').click();
  await page.waitForSelector('[data-stage]:not([aria-busy]) >> nth=0');
}
/** To another game without a reload, as the page's own links do. */
async function go(page: Page, slug: string) {
  await page.evaluate((path) => { history.pushState({}, '', path); window.dispatchEvent(new PopStateEvent('popstate')); }, `/play/${slug}/`);
  await expect(page).toHaveURL(new RegExp(`/play/${slug}/$`));
}
const state = (page: Page) => music(page).then((now) => now.state);

test('the home page has no music and asks for no music file', async ({ page }) => {
  const files = musicRequests(page);
  await page.goto('/');
  await expect(page.locator('[data-game-card]').first()).toBeVisible();
  await page.locator('.hero h1').click(); // a tap on the page changes nothing
  await page.waitForTimeout(600);
  expect(files).toEqual([]);
  expect(await music(page)).toMatchObject({ state: 'idle', track: null, gain: 0, requests: [] });
  // the progress page too
  await page.goto('/?view=progress');
  await page.waitForTimeout(300);
  expect(files).toEqual([]);
});

test('a puzzle game asks for its mood\'s file once, plays it quietly, pauses and resumes with the game', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const files = musicRequests(page);
  await page.goto('/play/sudoku/');
  await page.waitForSelector('[data-action="start-game"], [data-stage]:not([aria-busy])');
  if (await page.locator('[data-action="start-game"]').count()) { await page.waitForTimeout(300); expect(files).toEqual([]); } // nothing before Start
  await begin(page);
  await expect.poll(() => state(page)).toBe('playing');
  expect(await music(page)).toMatchObject({ track: 'calm', wanted: 'calm', gain: 0.2, volume: 'low', enabled: true });
  expect(files).toEqual(['calm.mp3']);
  await page.keyboard.press('Escape'); // the shell's pause
  await expect(page.locator('[data-overlay]')).toBeVisible();
  await expect.poll(() => state(page)).toBe('paused');
  expect((await music(page)).gain).toBe(0);
  await page.locator('[data-overlay] [data-action=resume]').click();
  await expect.poll(() => state(page)).toBe('playing');
  // a hidden tab pauses the game, and the music with it
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect.poll(() => state(page)).toBe('paused');
  await page.evaluate(() => { delete (document as unknown as { hidden?: boolean }).hidden; });
  await page.locator('[data-overlay] [data-action=resume]').click();
  await expect.poll(() => state(page)).toBe('playing');
  expect(files).toEqual(['calm.mp3']); // one fetch for all of that
  expect(errors).toEqual([]);
});

test('the next game keeps the same track going, an action game cross-fades to its own, and leaving ends it', async ({ page }) => {
  const files = musicRequests(page);
  await page.goto('/play/sudoku/');
  await begin(page);
  await expect.poll(() => state(page)).toBe('playing');
  await go(page, 'mines'); // another calm puzzle
  await begin(page);
  await expect.poll(() => music(page).then((now) => `${now.state}:${now.track}`)).toBe('playing:calm');
  expect(files).toEqual(['calm.mp3']);
  await go(page, 'invaders');
  await begin(page);
  await expect.poll(() => music(page).then((now) => `${now.state}:${now.track}`)).toBe('playing:drive');
  expect(files).toEqual(['calm.mp3', 'drive.mp3']);
  expect((await music(page)).requests.map((url) => url.replace(/^.*\/music\//, ''))).toEqual(['calm.mp3?v=2', 'drive.mp3?v=2']);
  await page.evaluate(() => { history.pushState({}, '', '/'); window.dispatchEvent(new PopStateEvent('popstate')); });
  await expect(page.locator('[data-game-card]').first()).toBeVisible();
  await expect.poll(() => state(page)).toBe('idle');
  await expect.poll(() => music(page).then((now) => now.track), { timeout: 4000 }).toBeNull(); // faded out and let go
  expect(files).toEqual(['calm.mp3', 'drive.mp3']);
});

test('a game with its own music gets none from the shell', async ({ page }) => {
  const files = musicRequests(page);
  await page.goto('/play/ant-raid/');
  await begin(page);
  await page.waitForTimeout(1200);
  expect(files).toEqual([]);
  expect(await music(page)).toMatchObject({ state: 'idle', wanted: null, track: null, requests: [] });
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-overlay] [data-music-note]')).toHaveText('This game brings its own music.');
});

test('Plus Pals: the gentle track, and it steps back while the voice speaks', async ({ page }) => {
  const files = musicRequests(page);
  await page.goto('/play/plus-pals/');
  await page.waitForSelector('[data-action="start-game"], [data-plus-pals]');
  const start = page.locator('[data-action="start-game"]');
  if (await start.count()) await start.click();
  const root = page.locator('[data-plus-pals]');
  await page.locator('[data-plus-pals]').waitFor();
  await page.evaluate(() => (document.querySelector('[data-plus-pals]') as unknown as { __pp: { home(): void } }).__pp.home()); // an empty save opens straight on level 1-1
  await root.locator('[data-act=play]').click();
  await expect(root).toHaveAttribute('data-screen', 'play');
  // the teaching line of level 1-1 is spoken (window.__ppVoice): while its clip sounds the music is ducked ...
  await expect.poll(() => page.evaluate(() => (window as unknown as { __ppVoice: { said: unknown[] } }).__ppVoice.said.length)).toBeGreaterThan(0);
  await expect.poll(() => music(page).then((now) => now.ducked), { intervals: [40] }).toBe(true);
  expect((await music(page)).ducks).toBeGreaterThan(0);
  await expect.poll(() => state(page)).toBe('playing');
  expect(await music(page)).toMatchObject({ track: 'kids', wanted: 'kids', gain: 0.2 });
  expect(files).toEqual(['kids.mp3']);
  // ... and when the line is over it comes back by itself
  await expect.poll(() => music(page).then((now) => now.ducked), { timeout: 8000 }).toBe(false);
  expect((await music(page)).state).toBe('playing');
  expect(await page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken)).toEqual([]);
});

for (const [locale, words] of [['en-US', { music: 'Music', on: 'On', off: 'Off', volumes: ['Low', 'Medium', 'High'], volume: 'Music volume', label: 'Background music', idle: 'Plays while you are in a game.', playing: 'This game’s music: Calm', kept: 'Sound effects and voices stay on.' }], ['zh-CN', { music: '音乐', on: '开', off: '关', volumes: ['小', '中', '大'], volume: '音乐音量', label: '背景音乐', idle: '玩游戏的时候播放。', playing: '这个游戏的音乐：安静', kept: '音效和语音照常。' }]] as const) {
  test.describe(`the music control (${locale})`, () => {
    test.use({ locale });

    test('header menu and pause panel: off stops the music and stays off after a reload; the volume is kept too', async ({ page }) => {
      const files = musicRequests(page);
      await page.goto('/');
      const menu = page.locator('[data-music-menu]');
      await expect(menu.locator('summary')).toHaveAttribute('aria-label', words.music);
      await menu.locator('summary').click();
      const panel = menu.locator('[data-music-panel]');
      await expect(panel).toBeVisible();
      await expect(panel.locator('.music-name')).toHaveText(words.music);
      await expect(panel.locator('[data-action=music-toggle]')).toHaveText(words.on);
      await expect(panel.locator('[data-action=music-toggle]')).toHaveAttribute('aria-label', words.label);
      await expect(panel.locator('.music-volume')).toHaveAttribute('aria-label', words.volume);
      await expect(panel.locator('.music-volume button')).toHaveText([...words.volumes]);
      await expect(panel.locator('[data-volume=low]')).toHaveAttribute('aria-pressed', 'true');
      await expect(panel.locator('[data-music-note]')).toHaveText(words.idle);
      const box = await panel.boundingBox(), view = page.viewportSize()!;
      expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.x + box!.width).toBeLessThanOrEqual(view.width); // the menu is on the screen
      await panel.locator('[data-volume=medium]').click();
      await expect(panel.locator('[data-volume=medium]')).toHaveAttribute('aria-pressed', 'true');
      await page.locator('.hero h1').click();
      await expect(panel).toBeHidden(); // a click elsewhere closes it
      expect(files).toEqual([]); // choosing a volume on the home page fetched nothing

      await page.goto('/play/sudoku/');
      await begin(page);
      await expect.poll(() => state(page)).toBe('playing');
      expect((await music(page)).gain).toBe(0.4); // medium, from the home page
      await page.keyboard.press('Escape');
      const pause = page.locator('[data-overlay] [data-music-panel]');
      await expect(pause).toBeVisible();
      await expect(pause.locator('.music-name')).toHaveText(words.music);
      await expect(pause.locator('.music-volume button')).toHaveText([...words.volumes]);
      await expect(pause.locator('[data-volume=medium]')).toHaveAttribute('aria-pressed', 'true');
      await expect(pause.locator('[data-music-note]')).toHaveText(words.playing);
      await pause.locator('[data-action=music-toggle]').click();
      await expect(pause.locator('[data-action=music-toggle]')).toHaveText(words.off);
      await expect(pause.locator('[data-action=music-toggle]')).toHaveAttribute('aria-checked', 'false');
      await expect(pause.locator('[data-music-note]')).toHaveText(words.kept);
      await expect(pause.locator('[data-volume=low]')).toBeDisabled();
      await page.locator('[data-overlay] [data-action=resume]').click();
      await expect.poll(() => state(page)).toBe('off');
      expect(await music(page)).toMatchObject({ enabled: false, gain: 0 });
      await expect.poll(() => music(page).then((now) => now.track), { timeout: 4000 }).toBeNull();

      const before = files.length;
      await page.reload();
      await begin(page);
      await page.waitForTimeout(800);
      expect(files.length).toBe(before); // off: nothing is fetched
      expect(await music(page)).toMatchObject({ state: 'off', enabled: false, volume: 'medium', requests: [] });
      // and back on, from the pause panel, inside the game
      await page.keyboard.press('Escape');
      await page.locator('[data-overlay] [data-action=music-toggle]').click();
      await expect(page.locator('[data-overlay] [data-action=music-toggle]')).toHaveText(words.on);
      await page.locator('[data-overlay] [data-action=resume]').click();
      await expect.poll(() => state(page)).toBe('playing');
    });

    test('the sound button still mutes everything, music included', async ({ page }) => {
      const files = musicRequests(page);
      await page.goto('/');
      await page.locator('[data-action=mute]').click();
      await expect(page.locator('[data-action=mute]')).toHaveAttribute('aria-pressed', 'true');
      await page.goto('/play/sudoku/');
      await begin(page);
      await page.waitForTimeout(600);
      expect(files).toEqual([]);
      expect(await music(page)).toMatchObject({ state: 'off', gain: 0 });
    });
  });
}
