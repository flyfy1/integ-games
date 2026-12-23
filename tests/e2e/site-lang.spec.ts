import { expect, test, type Page } from '@playwright/test';
import { silence } from './silence';

/**
 * One site language: the page and the game say the same thing. Plus Pals is the game checked here because it
 * speaks: its recorded voice is the part a player cannot miss. The browser is muted (playwright.config.ts) and
 * `silence` gives `window.__ppVoice`, the game's own list of the clips it asked to play.
 */
test.beforeEach(async ({ context }) => { await silence(context); });

type Said = { key: string; lang: string; ready: boolean };
const said = (page: Page) => page.evaluate(() => (window as unknown as { __ppVoice: { said: Said[] } }).__ppVoice.said);
/** Every voice clip the page asks the network for, as "<lang>/<key>". */
function clipRequests(page: Page): string[] {
  const clips: string[] = [];
  page.on('request', (request) => { const hit = /\/plus-pals-voice\/([a-z]+\/[^/?]+)\.mp3/.exec(request.url()); if (hit) clips.push(hit[1]); });
  return clips;
}
const HAN = /[一-鿿]/;

/** Past the phone's start gate (if there is one) to the game's home screen. */
async function enterGame(page: Page) {
  await page.waitForSelector('[data-action="start-game"], [data-plus-pals]');
  const start = page.locator('[data-action="start-game"]');
  if (await start.count()) await start.click();
  await page.locator('[data-plus-pals]').waitFor();
  await page.evaluate(() => (document.querySelector('[data-plus-pals]') as unknown as { __pp: { home(): void } }).__pp.home()); // an empty save opens straight on level 1-1
  await expect(page.locator('[data-plus-pals]')).toHaveAttribute('data-screen', 'home');
  return page.locator('[data-plus-pals]');
}
/** The family bar's language select (@integ-life/ui 0.8.0; signed out it sits in the bar). */
const headerLang = (page: Page) => page.locator('integ-family-bar .il-bar-actions select[data-il-language]');
/** On a phone the game fills the screen and the page header is behind it: leave full screen to reach the switch. */
async function chooseInHeader(page: Page, lang: 'en' | 'zh') {
  const exit = page.locator('.immersive-exit');
  if (await exit.count()) await exit.click();
  await headerLang(page).selectOption(lang);
  await expect(headerLang(page)).toHaveValue(lang);
}
async function expectPage(page: Page, lang: 'en' | 'zh') {
  await expect(page.locator('html')).toHaveAttribute('lang', lang === 'zh' ? 'zh-CN' : 'en');
  await expect(page.locator('integ-family-bar')).toHaveAttribute('locale', lang);
  await expect(page.locator('.play-actions [data-action=help]')).toHaveText(lang === 'zh' ? '玩法' : 'How to play');
  await expect(page.locator('.play-actions [data-action=share]')).toHaveText(lang === 'zh' ? '分享' : 'Share');
  await expect(page.locator('.game-title h1')).toHaveText(lang === 'zh' ? '加加团' : 'Plus Pals');
  await expect(page.locator('.breadcrumb a').first()).toHaveText(lang === 'zh' ? '全部游戏' : 'All games');
  await expect(page).toHaveTitle(lang === 'zh' ? '加加团：捏团子学加法，4–7 岁儿童数学游戏 | Integ Games' : 'Plus Pals: Addition Game for Kids Ages 4–7 | Integ Games');
}
/** The game's own words and its voice: the title, the first level's teaching line, and the clips it fetches and plays. */
async function expectGame(page: Page, lang: 'en' | 'zh', clips: string[]) {
  const root = await enterGame(page);
  await expect(root.locator('.pp-logo h1')).toHaveText(lang === 'zh' ? '加加团' : 'Plus Pals');
  const before = (await said(page)).length, fetched = clips.length;
  await root.locator('[data-act=play]').click();
  await expect(root).toHaveAttribute('data-screen', 'play');
  const teach = (await root.locator('.pp-teach').textContent()) ?? '';
  expect(HAN.test(teach), `teach line "${teach}"`).toBe(lang === 'zh');
  await expect.poll(async () => (await said(page)).length).toBeGreaterThan(before);
  const lines = (await said(page)).slice(before);
  expect(lines.map((line) => line.lang)).toEqual(lines.map(() => lang));
  expect(lines[0].key).toBe('teach.1-1');
  await expect.poll(() => clips.some((clip) => clip.startsWith(`${lang}/`))).toBe(true); // (level 1-1 opened by itself first, so its clips may be in already)
  const other = lang === 'zh' ? 'en/' : 'zh/';
  expect(clips.slice(fetched).filter((clip) => clip.startsWith(other))).toEqual([]);
  expect(clips.slice(fetched).every((clip) => clip.startsWith(`${lang}/`))).toBe(true);
  expect(await page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken)).toEqual([]);
}

test.describe('a Chinese browser', () => {
  test.use({ locale: 'zh-CN' });

  test('the page and Plus Pals are both Chinese; the header switch turns both to English, and it stays after a reload', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const clips = clipRequests(page);
    await page.goto('/');
    await expect(page.locator('.hero .eyebrow')).toHaveText('小游戏，认真做');
    await expect(headerLang(page)).toHaveValue('zh');
    await expect(page.locator('integ-family-bar .il-icon-slot--language')).toBeVisible();
    await expect(page.locator('[data-game-card] h3').first()).toHaveText('荷塘推推蛙');

    await page.goto('/play/plus-pals/');
    await expectPage(page, 'zh');
    await expectGame(page, 'zh', clips);

    await chooseInHeader(page, 'en');
    await expectPage(page, 'en');
    await expectGame(page, 'en', clips); // the open game was mounted again, in English, with the English voice

    await page.reload();
    await expectPage(page, 'en');
    await expectGame(page, 'en', clips);
    await page.goto('/');
    await expect(page.locator('.hero .eyebrow')).toHaveText('Small games, properly made');
    expect(errors).toEqual([]);
  });
});

test.describe('an English browser', () => {
  test.use({ locale: 'en-US' });

  test('everything is English; switching to 中文 turns the page and Plus Pals Chinese', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const clips = clipRequests(page);
    await page.goto('/');
    await expect(page.locator('.hero .eyebrow')).toHaveText('Small games, properly made');
    await expect(headerLang(page)).toHaveValue('en');
    await expect(page.locator('[data-game-card] h3').first()).toHaveText('Shove Pond');
    // One English toy line quotes the two characters written on the fan (莫生); nothing else may be Chinese.
    expect((await page.locator('main').innerText()).replace('莫生', '')).not.toMatch(/[一-鿿]/);

    await page.goto('/play/plus-pals/');
    await expectPage(page, 'en');
    await expectGame(page, 'en', clips);

    await chooseInHeader(page, 'zh');
    await expectPage(page, 'zh');
    await expectGame(page, 'zh', clips);
    expect(errors).toEqual([]);
  });

  test('the parent corner\'s language toggle changes the page too, without restarting the game', async ({ page }) => {
    await page.goto('/play/plus-pals/');
    const root = await enterGame(page);
    await page.evaluate(() => (document.querySelector('[data-plus-pals]') as unknown as { __pp: { parent(): void } }).__pp.parent());
    await root.locator('[data-act=lang][data-value=zh]').click();
    await expect(root.locator('.pp-head h2')).toHaveText('家长角'); // still the parent corner: the game was not mounted again
    const exit = page.locator('.immersive-exit');
    if (await exit.count()) await exit.click();
    await expectPage(page, 'zh');
    await expect(headerLang(page)).toHaveValue('zh');
    await expect(root.locator('.pp-head h2')).toHaveText('家长角');
    expect(await page.evaluate(() => localStorage.getItem('integ-games:v1:shell:lang'))).toBe('"zh"');
  });
});
