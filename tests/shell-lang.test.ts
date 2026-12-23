import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Set before a boot to have the service worker announce a new version as the page loads. */
let announceUpdate = false;
vi.mock('virtual:pwa-register', () => ({ registerSW: (options: { onNeedRefresh?: () => void }) => { if (announceUpdate) options.onNeedRefresh?.(); return async () => undefined; } }));

/**
 * The page shell in both languages (src/main.ts, rendered for real in jsdom). The guard: with the site language on
 * 中文 no text the shell shows, and no aria-label / title / placeholder / alt it sets, may be Latin letters without
 * any Chinese (apart from the short allow-list); with it on EN, nothing may contain Chinese. (The language select is
 * the family bar's own, so it is not checked here.) So an English-only string added to the shell fails here.
 */
const HAN = /[㐀-鿿]/, LATIN = /[A-Za-z]/;
/** Brand names and what a player typed (their name). Nothing else. */
const ALLOWED_IN_ZH = new Set(['Integ Games']);
const ATTRIBUTES = ['aria-label', 'title', 'placeholder', 'alt'];
/** The signed-in player and the leaderboard: names people typed, in the language of the page under test. */
let people: [string, string] = ['Ann', 'Ben'];

/** Shell-owned nodes only: the family bar's own menu comes translated from @integ-life/ui (its `locale`), and a
 *  mounted game's own DOM is the game's (tests/games-lang.test.ts): both are skipped, the shell's parts inside them are not. */
function shellOwned(node: Node): boolean {
  const element = node instanceof Element ? node : node.parentElement;
  if (!element) return false;
  if (element.closest('script, style')) return false;
  const bar = element.closest('integ-family-bar');
  if (bar && !element.closest('[data-il-actions]')) return false;
  const stage = element.closest('[data-stage]');
  if (stage && element !== stage && !element.closest('[data-overlay], .start-screen, .immersive-exit, [data-stage-share], .stage-message, .stage-loading')) return false;
  return true;
}
function strings(root: ParentNode): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(root as Node, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.trim();
    if (text && shellOwned(node)) found.push(text);
  }
  for (const element of root.querySelectorAll('*')) {
    if (!shellOwned(element)) continue;
    for (const name of ATTRIBUTES) { const value = element.getAttribute(name)?.trim(); if (value) found.push(value); }
  }
  return found;
}
const englishLeftovers = (root: ParentNode) => [...new Set(strings(root).filter((text) => LATIN.test(text) && !HAN.test(text) && !ALLOWED_IN_ZH.has(text)))];
/** English text that quotes Chinese on purpose: the Keep Cool fan toy shows the characters 莫生 when half open. */
const ALLOWED_IN_EN = new Set(["Fan away the relatives' questions. Half open says 莫生"]);
const chineseLeftovers = (root: ParentNode) => [...new Set(strings(root).filter((text) => HAN.test(text) && !ALLOWED_IN_EN.has(text)))];

const flush = async (turns = 12) => { for (let i = 0; i < turns; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); };
const app = () => document.querySelector<HTMLElement>('#app')!;
/** The element's text as a reader gets it: its text nodes, one space between them. */
function text(selector: string): string | undefined {
  const element = app().querySelector(selector);
  if (!element) return undefined;
  const parts: string[] = [], walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) { const part = node.textContent?.replace(/\s+/g, ' ').trim(); if (part) parts.push(part); }
  return parts.join(' ');
}
async function waitFor(selector: string): Promise<void> {
  for (let i = 0; i < 400 && !app().querySelector(selector); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(app().querySelector(selector), `waited for ${selector}`).not.toBeNull();
  await flush(2);
}
/** Each boot loads the shell module again; the listeners the previous one put on window and document are taken off, so only one page is live. */
let listeners: [EventTarget, string, EventListenerOrEventListenerObject, boolean | AddEventListenerOptions | undefined][] = [];
function dropListeners(): void { for (const [target, type, listener, options] of listeners) target.removeEventListener(type, listener, options); listeners = []; }
function trackListeners(): () => void {
  const restore = [window, document].map((target) => {
    const original = target.addEventListener;
    target.addEventListener = function (this: EventTarget, type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) { listeners.push([target, type, listener, options]); return original.call(target, type, listener, options); } as typeof target.addEventListener;
    return () => { target.addEventListener = original; };
  });
  return () => restore.forEach((undo) => undo());
}

type Boot = { lang?: 'en' | 'zh'; browser?: string; path?: string; signedIn?: boolean; width?: number; seed?: Record<string, string> };
/** A fresh page: storage, address and viewport set first, then the shell module is loaded and renders. */
async function boot({ lang, browser = 'en-US', path = '/', signedIn = false, width = 1280, seed = {} }: Boot = {}): Promise<void> {
  dropListeners();
  vi.resetModules();
  people = lang === 'zh' ? ['小安', '阿本'] : ['Ann', 'Ben'];
  localStorage.clear(); sessionStorage.clear();
  for (const [key, value] of Object.entries(seed)) localStorage.setItem(key, value);
  if (lang) localStorage.setItem('integ-games:v1:shell:lang', JSON.stringify(lang));
  if (signedIn) localStorage.setItem('integ-games:session', 'token');
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(browser);
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() })));
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const reply = (body: unknown) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body), headers: new Headers() });
    if (String(url).endsWith('/api/me')) return reply({ id: 7, name: people[0] });
    if (String(url).endsWith('/api/leaderboard')) return reply([{ name: people[0], score: 12340, games: 3 }, { name: people[1], score: 800, games: 1 }]);
    return { ok: false, status: 503, json: async () => ({}), text: async () => '', headers: new Headers() };
  }));
  history.replaceState({}, '', path);
  document.head.querySelectorAll('title').forEach((title) => title.remove());
  document.body.innerHTML = '<div id="app"></div>';
  const untrack = trackListeners();
  try { await import('../src/main'); } finally { untrack(); }
  await flush();
  if (path.startsWith('/play/')) await waitFor(width < 900 ? '.start-screen' : '[data-stage]:not([aria-busy])');
}
const click = async (selector: string) => { app().querySelector<HTMLElement>(selector)!.click(); await flush(); };
/** The family bar's language select (@integ-life/ui 0.8.0): in the bar signed out, in the avatar menu signed in. */
const langSelect = () => app().querySelector<HTMLSelectElement>('integ-family-bar select[data-il-language]');
const chooseLang = async (value: 'en' | 'zh') => { const select = langSelect()!; select.value = value; select.dispatchEvent(new Event('change')); await flush(); };

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => { announceUpdate = false; dropListeners(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.replaceChildren(); history.replaceState({}, '', '/'); localStorage.clear(); });

describe('the page in English (the default for a browser that is not Chinese)', () => {
  it('renders the home page in English, with the header switch on EN', async () => {
    await boot();
    expect(document.documentElement.lang).toBe('en');
    expect(app().querySelector('integ-family-bar')?.getAttribute('locale')).toBe('en');
    expect(text('.hero .eyebrow')).toBe('Small games, properly made');
    expect(text('.hero-copy')).toBe('Eighteen small games. Each one explains itself in ten seconds, or your money back. They are free.');
    expect(text('.hero-cta a')).toBe('Play Shove Pond →');
    expect(text('[data-category-heading]')).toBe('All games');
    expect(text('[data-results]')).toBe('18 games in All games');
    expect(app().querySelector('[data-search]')?.getAttribute('placeholder')).toBe('Search all games');
    expect([...app().querySelectorAll('.filter')].map((b) => b.textContent?.replace(/\s+/g, ' ').trim()).slice(0, 2)).toEqual(['All 18', 'Puzzle & Strategy 9']);
    expect(text('[data-game-card] h3')).toBe('Shove Pond');
    expect(text('[data-game-card] .card-mechanic')).toBe('Friendship-tested. Results vary.');
    expect(text('[data-empty] h3')).toBe('Nothing by that name.');
    expect(text('.leaderboard li')).toContain('3 games');
    expect(text('#toys-title')).toBe('Stress-relief toys');
    expect(app().querySelectorAll('.toy-link')).toHaveLength(36);
    expect(text('integ-family-bar .il-signin')).toBe('Log in');
    expect(app().querySelector('[data-action=mute]')?.getAttribute('aria-label')).toBe('Mute sound');
    expect(langSelect()?.value).toBe('en');
    expect([...langSelect()!.options].map((option) => option.textContent)).toEqual(['English', '中文']);
    expect(document.title).toBe('Free Browser Games: Puzzles, Party & Kids Games | Integ Games');
    expect(chineseLeftovers(app())).toEqual([]);
  });
  it('has no Chinese on a category view, a play page, the progress pages or the 404', async () => {
    await boot({ path: '/?category=puzzle-strategy' });
    expect(text('[data-category-heading]')).toBe('Puzzle & Strategy');
    expect(text('[data-category-promise]')).toBe('Think, plan, remember, or deduce.');
    expect(chineseLeftovers(app())).toEqual([]);
    await boot({ path: '/play/merge-2048/' });
    expect(text('.play-actions [data-action=fullscreen]')).toBe('Full screen');
    expect(text('.play-actions [data-action=help]')).toBe('How to play');
    expect(text('[data-overlay]')).toMatch(/^Paused Resume Restart Feedback Music On Low Medium High /);
    expect(app().querySelector('[data-overlay] [data-action=music-toggle]')?.getAttribute('aria-label')).toBe('Background music');
    expect(app().querySelector('[data-overlay] .music-volume')?.getAttribute('aria-label')).toBe('Music volume');
    expect(app().querySelector('[data-music-menu] summary')?.getAttribute('aria-label')).toBe('Music');
    expect(text('[data-music-menu] [data-music-panel]')).toMatch(/^Music On Low Medium High /);
    expect(text('.game-title h1')).toBe('Merge 2048');
    expect(text('#recommended-heading')).toBe('Recommended next');
    expect(document.title).toBe('Merge 2048: Free 2048 Puzzle Game with Undo | Integ Games');
    expect(chineseLeftovers(app())).toEqual([]);
    await boot({ path: '/play/merge-2048/', width: 390 });
    expect(text('.start-screen')).toBe('Merge 2048 Play in full screen for the best controls. Start game');
    expect(chineseLeftovers(app())).toEqual([]);
    await boot({ path: '/?view=progress', signedIn: true, seed: { 'integ-games:v1:shell:best:merge-2048': '512' } });
    expect(text('[data-progress-page] h1')).toBe('My progress');
    expect(text('integ-family-bar .il-menu [data-il-item-index]')).toBe('My progress');
    expect(text('integ-family-bar [data-il-signout]')).toBe('Log out');
    expect(chineseLeftovers(app())).toEqual([]);
    await boot({ path: '/nowhere' });
    expect(text('.not-found')).toBe('404 That cabinet is elsewhere. Back to arcade');
    expect(chineseLeftovers(app())).toEqual([]);
  });
});

describe('the page in Chinese', () => {
  it('follows a Chinese browser when nothing is chosen', async () => {
    await boot({ browser: 'zh-CN' });
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(text('.hero .eyebrow')).toBe('小游戏，认真做');
    expect(langSelect()?.value).toBe('zh');
  });
  it('renders the home page in Chinese: nothing English is left', async () => {
    await boot({ lang: 'zh' });
    expect(app().querySelector('integ-family-bar')?.getAttribute('locale')).toBe('zh');
    expect(text('.hero-copy')).toBe('十八个小游戏。每一个十秒钟就能看懂，看不懂包退。反正不要钱。');
    expect(text('.hero-cta a')).toBe('玩荷塘推推蛙 →');
    expect(text('[data-category-heading]')).toBe('全部游戏');
    expect(text('[data-results]')).toBe('全部游戏：18 个游戏');
    expect(app().querySelector('[data-search]')?.getAttribute('placeholder')).toBe('搜索全部游戏');
    expect([...app().querySelectorAll('[data-game-card] h3')].map((h) => h.textContent).slice(0, 6)).toEqual(['荷塘推推蛙', '潮汐铃', '冰湖灯灵', '石子推杆', '加加团', '深夜厨房']);
    expect(text('[data-game-card] .card-mechanic')).toBe('友情试金石，结果因人而异。');
    expect(text('.leaderboard li')).toContain('3 个游戏');
    expect(app().querySelector('[data-action=mute]')?.getAttribute('aria-label')).toBe('静音');
    expect(app().querySelectorAll('.toy-link')).toHaveLength(36);
    expect(englishLeftovers(app())).toEqual([]);
  });
  it('finds a game by its name in either language', async () => {
    await boot({ lang: 'zh' });
    const search = app().querySelector<HTMLInputElement>('[data-search]')!;
    const shown = () => [...app().querySelectorAll<HTMLElement>('[data-game-card]')].filter((card) => !card.hidden).map((card) => card.querySelector('h3')?.textContent);
    search.value = '推推蛙'; search.dispatchEvent(new Event('input', { bubbles: true }));
    expect(shown()).toEqual(['荷塘推推蛙']);
    expect(text('[data-results]')).toBe('全部游戏：1 个游戏');
    search.value = 'shove'; search.dispatchEvent(new Event('input', { bubbles: true }));
    expect(shown()).toEqual(['荷塘推推蛙']);
    search.value = 'zzzz'; search.dispatchEvent(new Event('input', { bubbles: true }));
    expect(app().querySelector<HTMLElement>('[data-empty]')?.hidden).toBe(false);
    expect(text('[data-empty] h3')).toBe('没有叫这个名字的。');
  });
  it('a category view', async () => {
    await boot({ lang: 'zh', path: '/?category=quick-reflex' });
    expect(text('[data-category-heading]')).toBe('手速反应');
    expect(app().querySelector('[data-search]')?.getAttribute('aria-label')).toBe('搜索手速反应');
    expect(englishLeftovers(app())).toEqual([]);
  });
  it('a play page: the start gate on a phone', async () => {
    await boot({ lang: 'zh', path: '/play/merge-2048/', width: 390 });
    expect(text('.start-screen')).toBe('合成 2048 全屏玩，操作最顺手。 开始游戏');
    expect(document.title).toBe('合成 2048：在线 2048 数字合并游戏 | Integ Games');
    expect(englishLeftovers(app())).toEqual([]);
  });
  it('a play page: mounted, then paused', async () => {
    await boot({ lang: 'zh', path: '/play/merge-2048/' });
    expect(app().querySelector('[data-stage]')?.hasAttribute('aria-busy')).toBe(false); // the game is mounted
    expect(text('.breadcrumb')).toBe('全部游戏 / 解谜与策略 / 合成 2048');
    expect([...app().querySelectorAll('.play-actions > button:not([hidden])')].map((b) => b.textContent?.trim()).filter((label) => !/^[🎮👥]/u.test(label ?? ''))).toEqual(['全屏', '分享', '玩法', '反馈', '重新开始', '暂停']);
    expect(text('[data-help] p:last-child')).toContain('滑动棋盘或按方向键');
    expect(englishLeftovers(app())).toEqual([]);
    await click('.play-actions [data-action=pause]');
    expect(app().querySelector<HTMLElement>('[data-overlay]')?.hidden).toBe(false);
    expect(text('[data-overlay]')).toMatch(/^已暂停 继续 重新开始 反馈 音乐 开 小 中 大 /);
    expect(app().querySelector('[data-overlay] [data-action=music-toggle]')?.getAttribute('aria-label')).toBe('背景音乐');
    expect(app().querySelector('[data-overlay] .music-volume')?.getAttribute('aria-label')).toBe('音乐音量');
    expect(app().querySelector('[data-music-menu] summary')?.getAttribute('aria-label')).toBe('音乐');
    expect(englishLeftovers(app())).toEqual([]);
  });
  it('the account menu and My progress, with something to forget', async () => {
    await boot({ lang: 'zh', path: '/?view=progress', signedIn: true, seed: { 'integ-games:v1:shell:best:merge-2048': '512' } });
    expect(app().querySelector('integ-family-bar .il-family-bar')?.hasAttribute('data-il-signed-in')).toBe(true);
    expect(text('integ-family-bar .il-menu-who strong')).toBe('小安');
    expect(text('integ-family-bar .il-menu [data-il-item-index]')).toBe('我的进度');
    expect(text('integ-family-bar [data-il-signout]')).toBe('退出登录');
    expect(app().querySelector('integ-family-bar .il-bar-actions [data-il-language]')).toBeNull(); // language is in the avatar menu
    expect(app().querySelector('integ-family-bar .il-menu [data-il-language]')).not.toBeNull();
    expect(text('[data-progress-page] h1')).toBe('我的进度');
    expect(text('[data-progress-item] strong')).toBe('合成 2048');
    expect(englishLeftovers(app())).toEqual([]);
    await click('[data-action=forget]');
    expect(text('.progress-confirm p')).toContain('清除合成 2048的进度？');
    expect(englishLeftovers(app())).toEqual([]);
    await click('[data-action=forget-no]');
    await click('[data-action=forget-all]');
    expect(text('.progress-confirm p')).toContain('全部清除？');
    expect(englishLeftovers(app())).toEqual([]);
  });
  it('My progress with nothing in it, signed out, and the home page Continue row', async () => {
    await boot({ lang: 'zh', path: '/?view=progress' });
    expect(text('[data-progress-page] .empty-state h3')).toBe('这里还是空的。');
    expect(text('integ-family-bar .il-signin')).toBe('登录');
    expect(englishLeftovers(app())).toEqual([]);
    await boot({ lang: 'zh', seed: { 'integ-games:v1:shell:recent': '["merge-2048"]' } });
    expect(text('[data-continue] h2')).toBe('继续玩');
    expect(text('[data-continue-card] strong')).toBe('合成 2048');
    expect(englishLeftovers(app())).toEqual([]);
  });
  it('the 404', async () => {
    await boot({ lang: 'zh', path: '/nowhere' });
    expect(text('.not-found')).toBe('404 这台机子不在这儿。 回到游戏厅');
    expect(englishLeftovers(app())).toEqual([]);
  });
});

describe('switching in the header', () => {
  it('re-renders the page in place and remembers the choice', async () => {
    await boot();
    await chooseLang('zh');
    expect(text('.hero .eyebrow')).toBe('小游戏，认真做');
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(localStorage.getItem('integ-games:v1:shell:lang')).toBe('"zh"');
    expect(langSelect()?.value).toBe('zh');
    expect(app().querySelector('integ-family-bar')?.getAttribute('locale')).toBe('zh');
    expect(englishLeftovers(app()).filter((value) => !people.includes(value))).toEqual([]); // (the leaderboard's names are people's)
    await chooseLang('en');
    expect(text('.hero .eyebrow')).toBe('Small games, properly made');
    expect(chineseLeftovers(app())).toEqual([]);
  });
  it('mounts the open game again in the new language', async () => {
    await boot({ path: '/play/capital-quiz/' });
    expect(text('[data-stage] .cq-mode strong')).toBe('Guess the capital');
    await chooseLang('zh');
    expect(text('.game-title h1')).toBe('地理问答');
    expect(text('[data-stage] .cq-mode strong')).toBe('猜首都');
    expect(englishLeftovers(app())).toEqual([]);
  });
  it('a game\'s own switch changes the page around it without restarting the game', async () => {
    await boot({ path: '/play/capital-quiz/' });
    const root = app().querySelector('[data-stage]')!.firstElementChild;
    await click('[data-stage] [data-lang=zh]');
    expect(app().querySelector('[data-stage]')!.firstElementChild).toBe(root); // the same mounted game
    expect(text('[data-stage] .cq-mode strong')).toBe('猜首都');
    expect(text('.game-title h1')).toBe('地理问答');
    expect(text('.play-actions [data-action=help]')).toBe('玩法');
    expect(text('[data-overlay]')).toMatch(/^已暂停 继续 重新开始 反馈 音乐 开 小 中 大 /);
    expect(langSelect()?.value).toBe('zh');
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(englishLeftovers(app())).toEqual([]);
  });
});

describe('the rest of what the shell can say, in Chinese', () => {
  it('the new-version notice', async () => {
    announceUpdate = true;
    await boot({ lang: 'zh' });
    expect(text('[data-update-notice]')).toBe('新版本准备好了。 立即更新');
    expect(englishLeftovers(app())).toEqual([]);
  });
  it.each([['zh', englishLeftovers], ['en', chineseLeftovers]] as const)('the music control says everything it can say in %s', async (lang, leftovers) => {
    const zh = lang === 'zh', note = () => text('[data-music-menu] [data-music-note]');
    await boot({ lang });
    expect(note()).toBe(zh ? '玩游戏的时候播放。' : 'Plays while you are in a game.');
    expect(leftovers(app())).toEqual([]);
    await boot({ lang, path: '/play/sudoku/' });
    expect(note()).toMatch(zh ? /^(这个游戏的音乐：安静|音乐没能加载，下一个游戏会再试一次。)$/ : /^(This game’s music: Calm|The music could not be loaded\. It will try again in the next game\.)$/);
    expect(leftovers(app())).toEqual([]);
    await click('[data-music-menu] [data-action=music-volume][data-volume=high]');
    expect(app().querySelector('[data-music-menu] [data-volume=high]')?.getAttribute('aria-pressed')).toBe('true');
    expect(app().querySelector('[data-overlay] [data-volume=high]')?.getAttribute('aria-pressed')).toBe('true'); // both controls follow
    expect(localStorage.getItem('integ-games:v1:shell:music-volume')).toBe('"high"');
    await click('[data-action=mute]');
    expect(note()).toBe(zh ? '已全部静音，音乐也不会响。' : 'All sound is muted, music included.');
    expect(leftovers(app())).toEqual([]);
    await click('[data-action=mute]');
    await click('[data-music-menu] [data-action=music-toggle]');
    expect(text('[data-music-menu] [data-action=music-toggle]')).toBe(zh ? '关' : 'Off');
    expect(app().querySelector('[data-music-menu] [data-action=music-toggle]')?.getAttribute('aria-checked')).toBe('false');
    expect(app().querySelector<HTMLButtonElement>('[data-overlay] [data-volume=low]')?.disabled).toBe(true);
    expect(note()).toBe(zh ? '音效和语音照常。' : 'Sound effects and voices stay on.');
    expect(localStorage.getItem('integ-games:v1:shell:music')).toBe('false');
    expect(leftovers(app())).toEqual([]);
    await boot({ lang, path: '/play/ant-raid/' });
    expect(note()).toBe(zh ? '这个游戏自带音乐。' : 'This game brings its own music.');
    expect(leftovers(app().querySelector('[data-music-menu]')!)).toEqual([]);
    Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } });
    try {
      await boot({ lang });
      expect(note()).toBe(zh ? '浏览器开着省流量模式，所以不加载音乐。' : 'Your browser is saving data, so music is not loaded.');
      expect(app().querySelector<HTMLButtonElement>('[data-music-menu] [data-action=music-toggle]')?.disabled).toBe(true);
      expect(leftovers(app())).toEqual([]);
    } finally { delete (navigator as { connection?: unknown }).connection; }
  });

  it('full screen: the × and Share inside the stage, the share toast and the copy-by-hand panel', async () => {
    await boot({ lang: 'zh', path: '/play/merge-2048/' });
    await click('.play-actions [data-action=fullscreen]');
    const stage = app().querySelector<HTMLElement>('[data-stage]')!;
    expect(stage.querySelector('.immersive-exit')?.getAttribute('aria-label')).toBe('退出全屏');
    expect(stage.querySelector('.immersive-share')?.getAttribute('aria-label')).toBe('分享这个游戏');
    // no share sheet and no clipboard in jsdom: the link is shown to copy by hand, inside the stage
    stage.querySelector<HTMLElement>('.immersive-share')!.click();
    await flush();
    expect(text('[data-stage] [data-share-fallback] p')).toBe('请手动复制这个游戏链接：');
    expect(text('[data-stage] [data-share-note]')).toBe('请选中链接，手动复制。');
    expect(stage.querySelector('[data-share-fallback]')?.getAttribute('aria-label')).toBe('复制这个游戏链接');
    expect(englishLeftovers(app())).toEqual([]);
    // with a clipboard: the toast
    const copied: string[] = [];
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText: async (value: string) => { copied.push(value); } } }));
    stage.querySelector<HTMLElement>('[data-action=copy-share-link]')!.click();
    await flush();
    expect(copied).toEqual(['https://games.integ.life/play/merge-2048/']);
    expect(text('[data-stage-share-status]')).toBe('游戏链接已复制。');
    expect(englishLeftovers(app())).toEqual([]);
  });
  it('the share line names the game in the page language', async () => {
    const { sharePayload } = await import('../src/share');
    expect(sharePayload({ slug: 'plus-pals', title: '加加团' }, { language: 'zh' })).toMatchObject({ title: '加加团 · Integ Games', text: '来玩 加加团，浏览器里直接开，陪我来一局：' });
    expect(sharePayload({ slug: 'plus-pals', title: 'Plus Pals' }, { language: 'en' }).text).toBe('Plus Pals, free in the browser. One round with me?');
  });
  it('a shared result names the game as the page does, in both languages', async () => {
    const { RESULT_FLAVOURS } = await import('../src/games/_shared/resultLine');
    const { findGame } = await import('../src/core/catalog');
    for (const [slug, flavour] of Object.entries(RESULT_FLAVOURS)) {
      const game = findGame(slug)!;
      expect(flavour.name, slug).toEqual([game.title, game.zh.title]);
    }
  });
  it('split-screen Two players: the button and the lobby', async () => {
    await boot({ lang: 'zh', path: '/play/merge-2048/' });
    expect(text('[data-versus-label]')).toBe('双人对战');
    await click('.play-actions [data-action=versus]');
    await waitFor('[data-stage]:not([aria-busy])');
    expect(text('[data-versus-label]')).toBe('回到单人');
    expect(app().querySelector('[data-stage]')!.textContent).toContain('双人对战');
    const versus = [...app().querySelectorAll('[data-stage] h2, [data-stage] .versus-actions button, [data-stage] [class*=versus] p')].map((element) => element.textContent ?? '');
    expect(versus.length).toBeGreaterThan(1);
    expect(versus.filter((value) => LATIN.test(value) && !HAN.test(value))).toEqual([]);
  });
  it('the controller panel', async () => {
    await boot({ lang: 'zh', path: '/play/merge-2048/' });
    const pill = app().querySelector<HTMLElement>('[data-action=gamepad]')!;
    pill.hidden = false; pill.click();
    await flush();
    const panel = app().querySelector<HTMLElement>('.pad-panel')!;
    expect(panel.hidden).toBe(false);
    expect(panel.getAttribute('aria-label')).toBe('手柄设置');
    expect(panel.querySelector('h2')?.textContent).toContain('手柄');
    // button names of a controller (L1, R2, Select…) are what is printed on it; everything else is Chinese
    const words = strings(panel).filter((value) => LATIN.test(value) && !HAN.test(value) && !/^[A-Z][A-Za-z]?\d? ×$|^[A-Z]{1,2}\d?$|^Select ×$|^Back ×$/.test(value));
    expect(words).toEqual([]);
  });
  it('touch buttons of the simple cabinets', async () => {
    const { setSiteLang } = await import('../src/core/site-lang');
    const { createMobileControls, mobileProfiles } = await import('../src/games/_shared/mobile-controls');
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })));
    setSiteLang('zh');
    for (const [slug, profile] of Object.entries(mobileProfiles)) {
      const host = document.createElement('div');
      const seen: string[] = [];
      const controls = createMobileControls(host, { ...profile, pause: true, onChange: (action) => seen.push(action) });
      expect(englishLeftovers(host), slug).toEqual([]);
      expect(host.querySelectorAll('.mobile-control')).toHaveLength(profile.labels.length);
      controls.destroy();
    }
    setSiteLang('en');
    const host = document.createElement('div');
    createMobileControls(host, { ...mobileProfiles['block-drop'], onChange() {} });
    expect([...host.querySelectorAll('.mobile-control')].map((button) => button.textContent)).toEqual(['Up', 'Left', 'Down', 'Right', 'Rotate', 'Drop']);
  });
});
