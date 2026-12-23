import { registerSW } from 'virtual:pwa-register';
import { arcade, cardLine, categoryInfo, categoryText, countText, findGame, gameText, gameTitle, gameLoader, gamesInCategory, hasProgressAdapter, isGameCategory, isListed, loadGame, loadProgressAdapter, recommendationsFor, showsController } from './core/catalog';
import { createShellServices, progressStore, storageFor } from './core/services';
import { apiBase, consumeLoginResult, currentPlayer, endSession, leaderboard, loadPlayer, login, logout, sessionKey, sessionToken, submitScore } from './core/online';
import { ProgressSync, type GameSession, type LocalSummary, type SyncStatus } from './core/progress-sync';
import type { GameCatalogEntry, GameCategory, GameController } from './core/game-types';
import { createGamepadBridge, type BridgeProfile, type GamepadBridge } from './games/_shared/gamepad-bridge';
import { isVersusGame, wrapVersus } from './games/_shared/versus';
import { connectGamepadOnce, createGamepadPanel, gamepadSummary, type GamepadPanel } from './games/_shared/gamepad-panel';
import seoData from './core/seo-data.json';
import { isSiteLang, onSiteLangChange, pathLang, setSiteLang, siteLang, syncDocumentLang, tr } from './core/site-lang';
import './styles/app.css';
import '@integ-life/ui/static';
import '@integ-life/ui/styles.css';
import './styles/shared-layout.css';
import { gameComplete, gameStart, startAnalytics } from './analytics';
import { mountHomePond } from './home-pond';
import { toys } from './core/toys';
import { createMusic, MUSIC_VOLUMES, type MusicVolume } from './core/music';
import { MUSIC_TRACKS } from './core/music-tracks';
import { musicFor } from './core/game-music';
import { feedbackOpen, guardKeys, openFeedback, showsStageFeedback } from './feedback';
import { feedbackLabel } from './games/_shared/feedback';
import { attemptShare, copyLink, reportShare, sharePayload, showsStageShare, siteOrigin, stageSharePlace } from './share';

guardKeys(); // before anything else listens for keys
const root = document.querySelector<HTMLElement>('#app');
if (!root) throw new Error('Missing application root');
const appRoot: HTMLElement = root;
const redirectedPath = sessionStorage.getItem('integ-games:redirect');
if (redirectedPath) {
  sessionStorage.removeItem('integ-games:redirect');
  history.replaceState({}, '', redirectedPath);
}
/** The arcade's background music (src/core/music.ts): it plays while a game is being played, and nowhere else. */
const music = createMusic({ storage: storageFor('shell'), muted: storageFor('shell').get('muted', false) });
const shell = createShellServices({ music });
// Read-only view for the e2e suite: what the player is doing and every music file it has asked for.
Object.defineProperty(window, '__music', { configurable: true, get: () => music.snapshot() });
/** Account progress (docs/PROGRESS_SYNC.md): local records for everyone, merged with the account when signed in. */
const sync = new ProgressSync({
  store: progressStore,
  fetch: (url, init) => fetch(url, init),
  setTimeout: (run, ms) => window.setTimeout(run, ms),
  clearTimeout: (handle) => window.clearTimeout(handle as number),
  apiBase,
  token: sessionToken,
  online: () => navigator.onLine !== false,
  adapterFor: loadProgressAdapter,
  onUnauthorized: () => { endSession(); if (!activeSlug) void render(); }
});
/** The open game's progress session: closed when the game is left. */
let gameSession: GameSession | undefined;
/** What this device holds per game, read once per render (cards, the Continue row, the progress list). */
let progressView = new Map<string, LocalSummary>();
/** The progress list's open question: a slug, or '*' for everything. */
let forgetAsk: string | undefined;
let forgetFailed = false;
/** True while the old view is being torn down: a hint must not be put into a page that is about to go. */
let leavingView = false;
let controller: GameController | undefined;
let gamepad: GamepadBridge | undefined;
let gamepadPanel: GamepadPanel | undefined;
/** Paints the controller pill and panel again from the last status (after a language change). */
let repaintGamepad: (() => void) | undefined;
/** Set just before a render that should open the current game in split-screen. */
let versusRequested = false;
let versusActive = false;
let viewToken = 0;
/** Stops the home hero's animation when the view changes. */
let disposeHero: (() => void) | undefined;
let paused = false;
let updateReady = false;
let activeSlug: string | undefined;
let pendingStart: (() => Promise<void>) | undefined;
let immersiveStage: HTMLElement | undefined;
/** Removes the pending "first input starts the game" listeners (analytics game_start). */
let disarmGameStart: (() => void) | undefined;
/** The current round had a game_start: only then does its end count as game_complete (idle self-running games stay silent). */
let roundStarted = false;

/**
 * game_start fires on the first real input on a mounted game (a tap or key on the stage, a key with nothing else
 * focused, or a gamepad press relayed to the stage), not when the page opens. Armed again after the shell's
 * Restart and after a round ends, so starts and completes pair up; a round that ends without a start (a game that
 * runs by itself while nobody plays) sends no game_complete. Shell controls on the stage do not count.
 */
function armGameStart(slug: string, stage: HTMLElement) {
  disarmGameStart?.();
  roundStarted = false;
  const shellControl = (target: EventTarget | null) => target instanceof Element && !!target.closest('[data-overlay], .immersive-exit, [data-stage-share], [data-stage-feedback], .stage-pause');
  const onStage = (event: Event) => { if (!shellControl(event.target)) fire(); };
  const onWindowKey = (event: KeyboardEvent) => { if (event.isTrusted && (event.target === document.body || event.target === document.documentElement) && !['Shift', 'Control', 'Alt', 'Meta', 'Tab', 'Escape'].includes(event.key)) fire(); };
  const fire = () => { disarm(); roundStarted = true; sync.noteStarted(slug); gameStart(slug); };
  const disarm = () => {
    stage.removeEventListener('pointerdown', onStage, true);
    stage.removeEventListener('keydown', onStage, true);
    window.removeEventListener('keydown', onWindowKey, true);
    if (disarmGameStart === disarm) disarmGameStart = undefined;
  };
  stage.addEventListener('pointerdown', onStage, true);
  stage.addEventListener('keydown', onStage, true);
  window.addEventListener('keydown', onWindowKey, true);
  disarmGameStart = disarm;
}
const loginError = consumeLoginResult();
startAnalytics();

function assetHref(path = ''): string { return `${import.meta.env.BASE_URL}${path}`.replace(/(?<!:)\/+/g, '/'); }
/** A page of the site; from a Chinese address (/zh/...) links stay on the Chinese addresses. */
function href(path = ''): string { return assetHref(pathLang() ? `zh/${path}` : path); }
function route(): string {
  const path = location.pathname.replace(import.meta.env.BASE_URL.replace(/\/$/, ''), '').replace(/^\/zh(?=\/|$)/, '') || '/';
  return path.length > 1 ? path.replace(/\/+$/, '') : path;
}
function navigate(path: string) { history.pushState({}, '', href(path.replace(/^\//, ''))); void render(); }
function selectedCategory(): GameCategory | undefined {
  const value = new URLSearchParams(location.search).get('category');
  return isGameCategory(value) ? value : undefined;
}
function categoryHref(category?: GameCategory): string { return href(category ? `?category=${category}` : ''); }

function setMetaContent(selector: string, value: string): void {
  document.head.querySelector<HTMLMetaElement>(selector)?.setAttribute('content', value);
}

type GameSeo = { title: string; description: string; zhTitle: string; zhDescription: string };
const seoOf = (game: GameCatalogEntry): GameSeo => (seoData as Record<string, GameSeo>)[game.slug];
/** The home page's own search title and description; scripts/generate-share-pages.mjs reads them from the same file as the games'. */
const homeSeo = (seoData as Record<string, GameSeo>)['/'];
function pageTitle(zh: boolean, game?: GameCatalogEntry): string {
  const seo = game ? seoOf(game) : homeSeo;
  return `${zh ? seo.zhTitle : seo.title} | Integ Games`;
}

function applyPageMetadata(game?: GameCatalogEntry): void {
  // Description and social tags follow the address (English, or Chinese under /zh/), exactly as the static page of that
  // address (scripts/generate-share-pages.mjs); the tab title also follows the site language.
  const zhPage = pathLang() === 'zh';
  const title = pageTitle(zhPage, game);
  const description = game ? (zhPage ? seoOf(game).zhDescription : seoOf(game).description) : zhPage ? homeSeo.zhDescription : homeSeo.description;
  const plainPath = game ? `/play/${game.slug}/` : '/', path = zhPage ? `/zh${plainPath}` : plainPath;
  const url = new URL(path, siteOrigin).href;
  // a game has its 1200×630 preview (scripts/og-covers.mjs); the home page keeps the plain arcade cover
  const image = new URL(game ? `/game-art/${game.slug}-og.jpg` : `/game-art/${arcade[0].slug}-cover.jpg`, siteOrigin).href;
  document.title = pageTitle(siteLang() === 'zh', game);
  document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.setAttribute('href', url);
  for (const link of document.head.querySelectorAll<HTMLLinkElement>('link[rel="alternate"][hreflang]')) link.href = new URL(link.hreflang === 'zh' ? `/zh${plainPath}` : plainPath, siteOrigin).href;
  setMetaContent('meta[name="description"]', description);
  setMetaContent('meta[property="og:title"]', title);
  setMetaContent('meta[property="og:description"]', description);
  setMetaContent('meta[property="og:url"]', url);
  setMetaContent('meta[property="og:image"]', image);
  setMetaContent('meta[property="og:image:width"]', game ? '1200' : '640');
  setMetaContent('meta[property="og:image:height"]', game ? '630' : '360');
  setMetaContent('meta[property="og:image:alt"]', game ? `${game.title} gameplay screenshot` : 'Integ Games arcade preview');
  setMetaContent('meta[name="twitter:title"]', title);
  setMetaContent('meta[name="twitter:description"]', description);
  setMetaContent('meta[name="twitter:image"]', image);
}

/**
 * The shared @integ-life/ui family bar. Its two host actions are DOM children of data-il-actions, so their click
 * handlers and the music panel stay as they are: Feedback (a play page has it in its own tool bar instead), and the
 * sound and music buttons, which share one slot because the bar moves a third into a phone menu, where the music
 * panel cannot open. Language and the account (avatar menu when signed in, Sign in otherwise) are the bar's own
 * controls, set as properties by wireFamilyBar().
 */
function layout(content: string): string {
  return `<integ-family-bar product="games" locale="${siteLang()}" home-href="${href()}" default-theme="dark"><div data-il-actions>${activeSlug ? '' : `<button class="il-control header-feedback" data-action="feedback">${feedbackLabel(siteLang() === 'zh')}</button>`}<div class="header-sound"><button class="il-control" data-action="mute" aria-pressed="${shell.getMuted()}" aria-label="${muteLabel()}" title="${muteLabel()}">${shell.getMuted() ? '◌' : '♪'}</button><details class="game-music-menu" data-music-menu><summary class="il-control" aria-label="${tr('Music', '音乐')}" title="${tr('Music', '音乐')}">♫</summary><div data-music-panel>${musicPanelHTML()}</div></details></div></div></integ-family-bar><main class="app-shell">${loginError ? `<p class="auth-notice" role="alert">${escapeHTML(loginErrorText(loginError))}</p>` : ''}${content}</main>`;
}
type FamilyBarElement = HTMLElement & { language: unknown; account: unknown; signIn: unknown };
/** Give the family bar its language, account and sign-in. Called after every render that puts a new bar in the page. */
function wireFamilyBar(): void {
  const bar = appRoot.querySelector<FamilyBarElement>('integ-family-bar');
  if (!bar) return;
  if (!customElements.get('integ-family-bar')) { void customElements.whenDefined('integ-family-bar').then(wireFamilyBar); return; }
  const player = currentPlayer();
  bar.language = { value: siteLang(), options: [{ value: 'en', label: 'English' }, { value: 'zh', label: '中文' }], onChange: (value: string) => { if (isSiteLang(value)) setSiteLang(value); } };
  bar.account = player ? { name: player.name, items: [{ label: tr('My progress', '我的进度'), href: href('?view=progress'), onSelect: () => navigate('/?view=progress') }], signOutLabel: tr('Log out', '退出登录'), onSignOut: signOut } : null;
  bar.signIn = player ? null : { label: tr('Log in', '登录'), onClick: login };
}
/** Signing out: what has not reached the account yet is sent first (briefly); it stays on the device either way. */
function signOut(): void { void sync.flushAll(1500).then(() => logout()).catch(() => undefined).then(() => { sync.setUser(undefined); return render(); }); }

/**
 * The music control, in the header menu and on the pause panel: on/off, three volumes, and one line that says what
 * is happening (or why nothing is). The header's sound button still mutes everything, music included.
 */
function musicNote(): string {
  const now = music.snapshot();
  if (now.saveData) return tr('Your browser is saving data, so music is not loaded.', '浏览器开着省流量模式，所以不加载音乐。');
  if (!now.enabled) return tr('Sound effects and voices stay on.', '音效和语音照常。');
  if (now.muted) return tr('All sound is muted, music included.', '已全部静音，音乐也不会响。');
  if (activeSlug && controller && musicFor(activeSlug) === 'none') return tr('This game brings its own music.', '这个游戏自带音乐。');
  const mood = now.wanted ? MUSIC_TRACKS[now.wanted].mood : undefined;
  if (mood && now.state === 'failed') return tr('The music could not be loaded. It will try again in the next game.', '音乐没能加载，下一个游戏会再试一次。');
  if (mood) return tr(`This game’s music: ${mood.en}`, `这个游戏的音乐：${mood.zh}`);
  return tr('Plays while you are in a game.', '玩游戏的时候播放。');
}
function musicPanelHTML(): string {
  const on = music.enabled && !music.saveData;
  const names: Record<MusicVolume, string> = { low: tr('Low', '小'), medium: tr('Medium', '中'), high: tr('High', '大') };
  const volumes = MUSIC_VOLUMES.map((value) => `<button type="button" data-action="music-volume" data-volume="${value}" aria-pressed="${music.volume === value}"${on ? '' : ' disabled'}>${names[value]}</button>`).join('');
  return `<div class="music-row"><span class="music-name">${tr('Music', '音乐')}</span><button type="button" class="music-switch" data-action="music-toggle" role="switch" aria-checked="${on}" aria-label="${tr('Background music', '背景音乐')}"${music.saveData ? ' disabled' : ''}><span>${on ? tr('On', '开') : tr('Off', '关')}</span></button></div><div class="music-volume" role="group" aria-label="${tr('Music volume', '音乐音量')}">${volumes}</div><p class="music-note" data-music-note>${musicNote()}</p>`;
}
/** Paint every music control again (a setting, the mute or the player's state changed); the focused button keeps the focus. */
function paintMusic(): void {
  const html = musicPanelHTML();
  document.querySelectorAll<HTMLElement>('[data-music-panel]').forEach((panel) => {
    if (panel.innerHTML === html) return;
    const focused = document.activeElement instanceof HTMLElement && panel.contains(document.activeElement) ? document.activeElement : undefined;
    const selector = focused ? `[data-action="${focused.dataset.action}"]${focused.dataset.volume ? `[data-volume="${focused.dataset.volume}"]` : ''}` : '';
    panel.innerHTML = html;
    if (selector) panel.querySelector<HTMLElement>(selector)?.focus();
  });
}
function muteLabel(): string { return shell.getMuted() ? tr('Enable sound', '打开声音') : tr('Mute sound', '静音'); }
/** The sign-in service reports a failure as a short code or English sentence: the page says it in the site language and keeps the detail. */
function loginErrorText(error: string): string { return tr(`Could not log in: ${error}`, `登录没有成功（${error}）`); }
const allGamesLabel = () => tr('All games', '全部游戏');

function home(): string {
  if (new URLSearchParams(location.search).get('view') === 'progress') return layout(progressPage());
  const category = selectedCategory();
  const visibleGames = category ? gamesInCategory(category) : arcade;
  const count = countText(arcade.length);
  const heading = category ? categoryText(category) : { label: allGamesLabel(), promise: tr(`${count} games, ready when you are.`, `${count}个游戏，随时开玩。`) };
  const featuredTitle = gameTitle(arcade[0]);
  const featured = arcade[0];
  return layout(`
    <section class="hero"><div class="hero-text"><p class="eyebrow">${tr('Small games, properly made', '小游戏，认真做')}</p><h1>${tr('Pick a bright little<br><em>world</em> to enter.', '挑一个明亮的<br>小<em>世界</em>，走进去。')}</h1><p class="hero-copy">${tr(`${count} small games. Each one explains itself in ten seconds, or your money back. They are free.`, `${count}个小游戏。每一个十秒钟就能看懂，看不懂包退。反正不要钱。`)}</p></div><a class="hero-pond" href="${href(`play/${featured.slug}/`)}" data-route aria-label="${tr(`Play ${featuredTitle}`, `玩${featuredTitle}`)}" data-hero-pond><canvas aria-hidden="true"></canvas></a><div class="hero-cta"><a class="primary-button" href="${href(`play/${featured.slug}/`)}" data-route>${tr(`Play ${featuredTitle}`, `玩${featuredTitle}`)} <span>→</span></a></div></section>
    ${continueRow()}
    <section class="section"><div class="section-heading"><div><p class="eyebrow">${tr('The arcade', '游戏厅')}</p><h2 data-category-heading>${heading.label}</h2><p class="category-promise${category ? '' : ' is-all'}" data-category-promise>${heading.promise}</p></div><label class="search"><span>⌕</span><input type="search" data-search placeholder="${searchLabel(heading.label, true)}" aria-label="${searchLabel(heading.label, false)}" /></label></div><div class="filters" role="group" aria-label="${tr('Filter games', '筛选游戏')}"><button class="filter${category ? '' : ' is-active'}" data-filter="all" aria-pressed="${!category}">${tr('All', '全部')} <span>${arcade.length}</span></button>${Object.keys(categoryInfo).map((key) => { const categoryKey = key as GameCategory, info = categoryText(categoryKey); return `<button class="filter${category === categoryKey ? ' is-active' : ''}" data-filter="${categoryKey}" aria-pressed="${category === categoryKey}">${info.label} <span>${gamesInCategory(categoryKey).length}</span></button>`; }).join('')}</div><p class="results-status${category ? '' : ' is-all'}" data-results aria-live="polite">${resultMessage(visibleGames.length, heading.label)}</p><div class="games-grid" data-grid>${visibleGames.map(card).join('')}</div><div class="empty-state" data-empty hidden><h3>${tr('Nothing by that name.', '没有叫这个名字的。')}</h3><p>${tr('The frogs looked. Try another word or another shelf.', '青蛙们都找过了。换个词，或者换个货架看看。')}</p></div></section>
    <section class="pad-strip"><span class="pad-strip-icon" aria-hidden="true">🎮</span><div><strong>${tr('Play with a game controller', '用手柄玩')}</strong><p>${tr('Plug in any USB or Bluetooth controller and press a button. Most games work with it.', '插上任意 USB 或蓝牙手柄，按一下按键。大多数游戏都能用。')}</p></div><div class="pad-strip-actions"><button class="primary-button" data-action="gamepad-home">${tr('Connect controller', '连接手柄')}</button><a class="secondary-button" href="${href('play/pad-pals/')}" data-route>${tr('Learn with Pad Pals', '跟“手柄小伙伴”学一学')}</a></div><p class="pad-strip-status" data-pad-home-status role="status"></p></section>${toySection()}
    <section class="section leaderboard-section"><div class="section-heading"><div><p class="eyebrow">${tr('Across the arcade', '整个游戏厅')}</p><h2>${tr('Overall leaderboard', '总排行榜')}</h2><p class="category-promise">${tr('Each player’s best score from every game, added together.', '每位玩家在每个游戏里的最高分，加在一起。')}</p></div></div><ol class="leaderboard" data-leaderboard aria-live="polite"><li class="leaderboard-empty">${loadingStandings()}</li></ol></section>`);
}

/** Toys / 小玩具: every stress-relief toy, one card each (src/core/toys.ts). Anchor: games.integ.life/#toys (the integ.life home links it). */
function toySection(): string {
  const cards = toys.map(([host, en, zh, enLine, zhLine]) => `<a class="toy-link" href="https://${host}.integ.life/" rel="noopener"><img src="https://${host}.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>${escapeHTML(tr(en, zh))}</strong><small>${escapeHTML(tr(enLine, zhLine))}</small></span></a>`).join('');
  return `<section class="toy-strip" id="toys" aria-labelledby="toys-title"><div><p class="eyebrow">${tr('Toys', '小玩具')}</p><h2 id="toys-title">${tr('Stress-relief toys', '解压小玩具')}</h2><p>${tr(`${toys.length} tiny toys, each on its own site. No sign-in, no scores, just release.`, `${toys.length} 个一屏就能玩的小玩具，每个都有自己的网址。不用登录，不计分，玩完就走。`)} <a href="https://lab.integ.life/?from=games" rel="noopener">${tr('Lab: new experiments →', '实验室：新的小实验 →')}</a></p></div><nav class="toy-links" aria-label="${tr('Stress-relief toys', '解压小玩具')}">${cards}</nav></section>`;
}

function escapeHTML(value: string): string { return value.replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[char]!); }
const loadingStandings = () => tr('Loading the standings…', '正在加载排名…');
function searchLabel(label: string, lower: boolean): string { return tr(`Search ${lower ? label.toLowerCase() : label}`, `搜索${label}`); }
async function hydrateLeaderboard(): Promise<void> {
  const list = appRoot.querySelector<HTMLOListElement>('[data-leaderboard]');
  if (!list || list.getAttribute('aria-busy') === 'true') return;
  list.innerHTML = `<li class="leaderboard-empty">${loadingStandings()}</li>`;
  list.setAttribute('aria-busy', 'true');
  try {
    const entries = await leaderboard();
    if (!list.isConnected) return;
    list.innerHTML = entries.length ? entries.slice(0, 10).map((entry, index) => `<li><span class="rank">${index + 1}</span><strong>${escapeHTML(entry.name)}</strong><span>${tr(`${entry.games} ${entry.games === 1 ? 'game' : 'games'}`, `${entry.games} 个游戏`)}</span><b>${entry.score.toLocaleString()}</b></li>`).join('') : `<li class="leaderboard-empty">${currentPlayer() ? tr('No scores yet. Play a game to take the first spot.', '还没有分数。玩一局，头名就是你的。') : tr('No scores yet. Log in and play to join the board.', '还没有分数。登录后玩一局，就能上榜。')}</li>`;
  } catch {
    if (!list.isConnected) return;
    list.innerHTML = `<li class="leaderboard-empty">${tr('Leaderboard is temporarily unavailable.', '排行榜暂时打不开。')} <button class="secondary-button" data-action="retry-leaderboard">${tr('Retry', '重试')}</button></li>`;
  } finally {
    list.setAttribute('aria-busy', 'false');
  }
}

function card(game: GameCatalogEntry): string {
  const best = Math.max(shell.bestScore(game.slug), progressView.get(game.slug)?.best ?? 0);
  const available = Boolean(gameLoader(game.slug));
  // Search finds a game by its words in either language, whichever the page is showing.
  const searchable = escapeHTML([game, game.zh].map((text) => `${text.title} ${text.description} ${text.mechanic} ${text.traits.join(' ')}`).join(' ').toLowerCase());
  const text = gameText(game), category = categoryText(game.primaryCategory).label;
  return `<article class="game-card" data-game-card data-title="${searchable}"><a href="${href(`play/${game.slug}/`)}" data-route aria-label="${tr(`Play ${text.title}, ${category}`, `玩${text.title}，${category}`)}"><div class="cover" style="--accent:${game.accent}"><img class="cover-image" src="${gameArt(game.slug, 'cover')}" width="640" height="360" loading="lazy" decoding="async" alt="${tr(`${text.title} gameplay screenshot`, `${text.title}游戏截图`)}" /><span class="cover-glyph" aria-hidden="true">${coverGlyph(game.slug)}</span>${!available ? `<small>${tr('Loading soon', '即将上线')}</small>` : ''}</div><div class="card-info"><p class="card-category">${category}</p><h3>${text.title}</h3><div class="trait-chips">${traitChips(game)}</div><p class="card-mechanic">${cardLine(game)}</p><span>${best ? tr(`Best ${best.toLocaleString()}`, `最高 ${best.toLocaleString()}`) : tr('New game', '还没玩过')}</span></div></a></article>`;
}

function traitChips(game: GameCatalogEntry): string { return gameText(game).traits.map((trait) => `<span class="trait-chip">${trait}</span>`).join(''); }
function resultMessage(count: number, label: string): string { return tr(`${count} ${count === 1 ? 'game' : 'games'} in ${label}`, `${label}：${count} 个游戏`); }

function coverGlyph(slug: string): string {
  const glyphs: Record<string, string> = { 'merge-2048': '2×2', 'block-drop': '▦', snake: '〰', mines: '✦', solitaire: '♠', sudoku: '9', 'word-grid': 'ABC', memory: '◒', stack: '▤', flap: '◓', breakout: '▰', invaders: '⌁', runner: '↗', platformer: '⌂', drive: '◉', 'fruit-merge': '◍', bubble: '●', 'hex-puzzle': '⬡', knife: '✣', arena: '✹', 'pad-pals': '✚', 'tank-clash': '⌖', 'tank-brawl-opus': '✸', 'pelican-bike': '🚴' };
  return glyphs[slug] ?? '•';
}
function gameArt(slug: string, kind: 'cover' | 'icon'): string { return assetHref(`game-art/${slug}-${kind}.jpg`); }
type WebkitFullscreenElement = HTMLElement & { webkitRequestFullscreen?: () => void | Promise<void> };
type WebkitFullscreenDocument = Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void | Promise<void> };
function isMobilePlay(): boolean { return innerWidth < 900 || matchMedia('(hover: none), (pointer: coarse)').matches || navigator.maxTouchPoints > 0; }
const landscapeGames = new Set(['ashfall', 'pad-pals', 'tank-clash', 'tank-brawl-opus', 'pelican-bike']);
const shareIcon = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 10.5l6.8-4M8.6 13.5l6.8 4"/></svg>';
/**
 * The shell's own controls inside an immersive stage, where the play bar cannot be seen: the × and, next to it, the
 * same Share as the play bar's (every cabinet except `noStageShareSlugs`). Games clear the stage when they mount,
 * so this runs again after each mount.
 */
function ensureStageChrome(stage: HTMLElement): void {
  if (!stage.querySelector('.immersive-exit')) stage.insertAdjacentHTML('beforeend', `<button class="immersive-exit" data-action="exit-fullscreen" aria-label="${tr('Exit full screen', '退出全屏')}" title="${tr('Exit full screen', '退出全屏')}">×</button>`);
  if (showsStageShare(activeSlug) && !stage.querySelector('.immersive-share')) stage.insertAdjacentHTML('beforeend', `<button type="button" class="immersive-share" data-stage-share data-place="${stageSharePlace(activeSlug)}" data-action="share" aria-label="${tr('Share this game', '分享这个游戏')}" title="${tr('Share this game', '分享这个游戏')}">${shareIcon}</button>`);
}
async function requestStageFullscreen(stage: HTMLElement): Promise<void> {
  const webkitStage = stage as WebkitFullscreenElement;
  try {
    if (stage.requestFullscreen) await stage.requestFullscreen({ navigationUI: 'hide' });
    else if (webkitStage.webkitRequestFullscreen) await webkitStage.webkitRequestFullscreen();
  } catch { /* CSS immersive mode remains available when native fullscreen is blocked. */ }
}
async function enterImmersive(stage: HTMLElement): Promise<void> {
  immersiveStage = stage;
  ensureStageChrome(stage);
  stage.classList.add('is-immersive');
  document.documentElement.classList.add('game-immersive');
  await requestStageFullscreen(stage);
  // Wide cabinets ask for landscape; browsers that refuse (iOS) keep the portrait layout.
  const orientation = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
  if (activeSlug && landscapeGames.has(activeSlug)) orientation?.lock?.('landscape').catch(() => undefined);
}
async function exitImmersive(): Promise<void> {
  immersiveStage?.classList.remove('is-immersive');
  immersiveStage?.querySelectorAll('.immersive-exit, [data-stage-share]').forEach((element) => element.remove());
  fullscreenLostToShare = false;
  try { screen.orientation?.unlock?.(); } catch { /* not locked */ }
  immersiveStage = undefined;
  document.documentElement.classList.remove('game-immersive');
  const webkitDocument = document as WebkitFullscreenDocument;
  try {
    if (document.fullscreenElement && document.exitFullscreen) await document.exitFullscreen();
    else if (webkitDocument.webkitFullscreenElement && webkitDocument.webkitExitFullscreen) await webkitDocument.webkitExitFullscreen();
  } catch { /* leaving CSS immersive mode is sufficient */ }
  showProgressHint();
}

async function gamePage(slug: string, token: number): Promise<void> {
  const game = findGame(slug);
  if (!game) { appRoot.innerHTML = layout(notFound()); wireFamilyBar(); return; }
  activeSlug = slug;
  appRoot.innerHTML = layout(playPageHTML(game));
  wireFamilyBar();
  setGameActions(false);
  showProgressHint();
  const stage = appRoot.querySelector<HTMLElement>('[data-stage]');
  if (!stage || !gameLoader(slug)) {
    if (stage) stage.innerHTML = `<p class="stage-message">${tr('This game is on its way. Pick another cabinet while it arrives.', '这个游戏还在路上。先挑另一台机子玩吧。')}</p>`;
    return;
  }
  await startGame(game, stage, token);
}

const pauseOverlayHTML = () => `<p>${tr('Paused', '已暂停')}</p><button class="primary-button" data-action="resume">${tr('Resume', '继续')}</button><div class="pause-more"><button class="secondary-button" data-action="restart">${tr('Restart', '重新开始')}</button>${showsStageFeedback(activeSlug) ? `<button class="secondary-button" data-action="feedback">${feedbackLabel(siteLang() === 'zh')}</button>` : ''}</div><div class="pause-music" data-music-panel>${musicPanelHTML()}</div>`;
const shareFallbackHTML = (inStage: boolean) => `<p>${tr('Copy this game link manually:', '请手动复制这个游戏链接：')}</p><div class="share-link-row"><input data-share-link aria-label="${tr('Game link', '游戏链接')}" readonly /><button type="button" class="primary-button" data-action="copy-share-link">${tr('Copy link', '复制链接')}</button></div>${inStage ? '<p class="stage-share-note" data-share-note role="status" aria-live="polite"></p>' : ''}<button type="button" class="share-fallback-close" data-action="close-share-fallback">${tr('Close', '关闭')}</button>`;
const startScreenHTML = (game: GameCatalogEntry) => `<div class="start-screen"><img src="${gameArt(game.slug, 'icon')}" width="96" height="96" alt="" /><h2>${gameTitle(game)}</h2><p>${tr('Play in full screen for the best controls.', '全屏玩，操作最顺手。')}</p><button class="primary-button" data-action="start-game">${tr('Start game', '开始游戏')}</button></div>`;

/** The play page around the stage, in the site language. */
function playPageHTML(game: GameCatalogEntry): string {
  const recommended = recommendationsFor(game), text = gameText(game), category = categoryText(game.primaryCategory).label;
  return `<section class="play-page"><div class="play-bar"><nav class="breadcrumb" aria-label="${tr('Breadcrumb', '当前位置')}"><a href="${href()}" data-route>${allGamesLabel()}</a><span aria-hidden="true">/</span><a href="${categoryHref(game.primaryCategory)}" data-route>${category}</a><span aria-hidden="true">/</span><span aria-current="page">${text.title}</span></nav><div class="play-actions"><button class="pad-pill" data-action="gamepad" hidden>🎮 <span data-pad-pill></span></button><button class="pad-pill" data-action="versus" hidden>👥 <span data-versus-label></span></button><button class="primary-button" data-action="fullscreen" aria-label="${tr('Play in full screen', '全屏玩')}">${tr('Full screen', '全屏')}</button><button class="secondary-button" data-action="share">${tr('Share', '分享')}</button><button class="secondary-button" data-action="help">${tr('How to play', '玩法')}</button><button class="secondary-button" data-action="feedback">${feedbackLabel(siteLang() === 'zh')}</button><button class="secondary-button" data-action="restart">${tr('Restart', '重新开始')}</button><button class="secondary-button" data-action="pause">${tr('Pause', '暂停')}</button></div></div><div class="stage-wrap"><div class="game-stage" data-stage aria-busy="true"><span class="stage-loading">${tr('Loading game…', '游戏加载中…')}</span></div><div class="pause-overlay" data-overlay hidden>${pauseOverlayHTML()}</div></div><div class="game-title"><div><div class="game-kicker"><p class="eyebrow">${category}</p><div class="trait-chips">${traitChips(game)}</div></div><div class="game-heading"><img class="game-logo" src="${gameArt(game.slug, 'icon')}" width="96" height="96" decoding="async" alt="" /><h1>${text.title}</h1></div><p>${text.description}</p></div></div><p class="share-status" data-share-status role="status" aria-live="polite"></p><div class="share-fallback" data-share-fallback hidden>${shareFallbackHTML(false)}</div><aside class="help-sheet" data-help hidden><button class="close-button" data-action="help" aria-label="${tr('Close help', '关闭玩法说明')}" title="${tr('Close help', '关闭玩法说明')}">×</button><p class="eyebrow">${tr('How to play', '玩法')}</p><h2>${text.title}</h2><p>${text.instructions}</p></aside><section class="related" aria-labelledby="recommended-heading"><p class="eyebrow">${tr('Curated for this cabinet', '为这台机子挑的')}</p><h2 id="recommended-heading">${tr('Recommended next', '接下来试试')}</h2><p class="recommended-copy">${tr('Try a close mechanical cousin first, then branch into a useful new challenge.', '先试一个玩法相近的，再换个新花样。')}</p><div class="game-rail">${recommended.map(card).join('')}</div></section><integ-comments project-key="pk_games_web_v1_7b4e1a" resource="game:${game.slug}"></integ-comments></section>`;
}

async function startGame(game: GameCatalogEntry, stage: HTMLElement, token: number): Promise<void> {
  const slug = game.slug;
  try {
    const loaded = await loadGame(slug);
    if (token !== viewToken) return;
    // Exchange with the account before the game reads its save; `ready()` waits at most 2.5 s (from here).
    const opened = sync.open(slug, loaded.progress);
    gameSession = opened;
    const module = versusActive ? wrapVersus(loaded, { slug, bindings: storageFor('gamepad').get<BridgeProfile | undefined>(slug, undefined), buttonMaps: storageFor('game:pad-pals').get<Record<string, number[]>>('button-maps', {}), togglePause: toggleShellPause }) : loaded;
    const overlay = appRoot.querySelector<HTMLElement>('[data-overlay]')!;
    const mountGame = () => { controller = module.mount(stage, shell.createGameServices(slug, {
      score: (score) => { sync.noteScore(slug, score); void submitScore(slug, score); },
      complete: (progress) => { sync.noteComplete(slug, progress); /* individual games own their completion treatment */ },
      end: (end) => { sync.noteEnd(slug); if (roundStarted) gameComplete(slug, end); armGameStart(slug, stage); },
      reset: () => sync.resetProgress(slug)
    })); armGameStart(slug, stage); stage.append(overlay); setGameActions(true); music.play(musicFor(slug)); paintMusic(); if (document.hidden) pauseActiveGame(); if (stage.classList.contains('is-immersive')) ensureStageChrome(stage); shell.recordRecent(slug); stage.removeAttribute('aria-busy'); if (!versusActive) attachGamepad(slug, stage); syncVersusButton(slug); };
    const mobileStart = isMobilePlay();
    if (mobileStart) {
      stage.removeAttribute('aria-busy');
      stage.innerHTML = startScreenHTML(game);
      pendingStart = async () => { pendingStart = undefined; await enterImmersive(stage); await opened.ready(); if (token !== viewToken || !stage.isConnected) return; stage.innerHTML = ''; mountGame(); };
    } else {
      await opened.ready();
      if (token !== viewToken || !stage.isConnected) return;
      mountGame();
    }
  } catch (error) {
    console.error(error);
    stage.innerHTML = `<p class="stage-message">${tr('This cabinet could not start. Please refresh and try again.', '这台机子没能启动。请刷新后再试。')}</p>`;
  }
}

// ------------------------------------------------------------------------------------------ account progress
function whenText(at: number): string {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return tr('just now', '刚刚');
  if (minutes < 60) return tr(`${minutes} min ago`, `${minutes} 分钟前`);
  if (minutes < 60 * 24) return tr(`${Math.floor(minutes / 60)} h ago`, `${Math.floor(minutes / 60)} 小时前`);
  return new Date(at).toLocaleDateString(tr('en', 'zh-CN'), { month: 'short', day: 'numeric' });
}
const LOCAL_ONLY = () => tr('Saved on this device only: sign in to keep it', '只保存在这台设备上：登录后可长期保留');
function syncText(status: SyncStatus): string {
  const games = status.games.map((slug) => { const game = findGame(slug); return game ? gameTitle(game) : slug; }).join(tr(', ', '、'));
  switch (status.state) {
    case 'local': return LOCAL_ONLY();
    case 'saved': return tr(`Saved to your account · ${whenText(status.at)}`, `已保存到你的账号 · ${whenText(status.at)}`);
    case 'idle': return tr('Signed in: progress is saved to your account', '已登录：进度会保存到你的账号');
    case 'syncing': return tr('Saving to your account…', '正在保存到你的账号…');
    case 'offline': return tr('Can’t reach your account. Progress is safe on this device and will be saved when the connection is back.', '暂时连不上你的账号。进度先存在这台设备上，联网后会自动保存。');
    case 'limited': return tr('Saving is paused for a moment and will carry on by itself.', '保存暂停片刻，稍后会自动继续。');
    case 'too-big': return tr(`${games}: too large to save to your account. It stays on this device.`, `${games} 的存档太大，没法保存到账号，仍然留在这台设备上。`);
    case 'no-room': return tr('This browser still holds another account’s unsaved progress and has no room to set it aside. Nothing here is being saved to your account.', '这个浏览器里还留着另一个账号没保存的进度，空间不够把它另存。这里的进度暂时不会保存到你的账号。');
    case 'stale': return tr('Another tab signed in as someone else. Reload this page to carry on saving.', '另一个标签页登录了别的账号。刷新本页后才能继续保存。');
  }
}
function syncTone(status: SyncStatus): string { return status.state === 'saved' || status.state === 'idle' || status.state === 'syncing' ? 'ok' : status.state === 'local' ? 'local' : 'warn'; }
function syncLineHTML(): string {
  const status = sync.status();
  return `<p class="sync-line" data-sync-line data-state="${status.state}" data-tone="${syncTone(status)}" role="status">${escapeHTML(syncText(status))}</p>`;
}
function paintSyncLine(): void {
  const status = sync.status(), text = syncText(status);
  document.querySelectorAll<HTMLElement>('[data-sync-line]').forEach((line) => {
    if (line.textContent !== text) line.textContent = text;
    line.dataset.state = status.state; line.dataset.tone = syncTone(status);
  });
}
/**
 * "Hole 3 · ★ 14": where the player is, in the game's own words, and what they have, from this device's records.
 * The unit's name comes from the game's adapter and is kept with the records; a unit nobody has named yet shows
 * nothing (never the raw id) and is named right after the paint (`nameUnits`).
 */
function whereText(summary: LocalSummary | undefined): string {
  if (!summary) return '';
  const parts: string[] = [];
  const label = summary.label ? tr(summary.label.en, summary.label.zh) : '';
  if (label) parts.push(label);
  if (summary.stars > 0) parts.push(`★ ${summary.stars}`);
  else if (summary.best > 0) parts.push(tr(`Best ${summary.best.toLocaleString()}`, `最高 ${summary.best.toLocaleString()}`));
  else if (summary.counted === 'level' && summary.cleared > 0) parts.push(tr(`${summary.cleared} cleared`, `已过 ${summary.cleared} 关`));
  else if (summary.counted === 'game' && summary.cleared > 0) parts.push(tr('Completed', '已通关'));
  return parts.join(' · ');
}
/**
 * The games on the page whose "continue" unit has no name yet, or whose save nobody has read into records yet
 * (a player coming back after this shipped): ask their adapters (small files, after the paint), then repaint.
 * Each game is asked once: the answer is kept on the device.
 */
let namingUnits = false;
function nameUnits(): void {
  if (namingUnits) return;
  const shown = new Set([...appRoot.querySelectorAll<HTMLElement>('[data-continue-card], [data-progress-item]')].map((item) => item.dataset.continueCard ?? item.dataset.progressItem ?? ''));
  const nameless = [...progressView.values()].filter((summary) => shown.has(summary.slug) && ((summary.lastUnit && !summary.label) || !summary.derived) && hasProgressAdapter(summary.slug)).map((summary) => summary.slug);
  if (!nameless.length) return;
  namingUnits = true;
  window.setTimeout(() => { void sync.labelGames(nameless).then((named) => { namingUnits = false; if (named && !activeSlug) repaintProgress(); }, () => { namingUnits = false; }); }, 0);
}
function progressHintHTML(): string {
  return `<p class="progress-hint" data-progress-hint role="status"><span>${tr('Nice! That is saved on this device. Log in and your progress follows you to any device.', '过关啦！进度现在只存在这台设备上，登录后换一台设备也能接着玩。')}</span><button class="secondary-button" data-action="login">${tr('Log in', '登录')}</button><button class="hint-close" data-action="hint-dismiss" aria-label="${tr('Dismiss', '关闭')}">×</button></p>`;
}
/** The one-time hint after a first cleared level: a line under the stage (never over the game), or on the home page. */
function showProgressHint(): void {
  if (leavingView || !sync.hintDue() || document.documentElement.classList.contains('game-immersive') || appRoot.querySelector('[data-progress-hint]')) return;
  const wrap = appRoot.querySelector('.play-page > .stage-wrap');
  if (!wrap) return;
  wrap.insertAdjacentHTML('afterend', progressHintHTML());
  sync.hintShown();
}
/** The home page's Continue row: the games played most recently, with where the player is. Works signed out. */
function continueRow(keepHint = false): string {
  const played = [...progressView.values()].filter((summary) => summary.lastAt > 1 && findGame(summary.slug)).sort((a, b) => b.lastAt - a.lastAt).map((summary) => summary.slug);
  // Games played before progress was recorded (or with nothing recorded yet) follow, in the order the shell remembers.
  const recent = shell.recentlyPlayed().filter((slug) => !played.includes(slug) && findGame(slug) && isListed(slug));
  const games = [...played, ...recent].slice(0, 6).map((slug) => findGame(slug)!);
  const hint = sync.hintDue() || keepHint ? progressHintHTML() : ''; // (a hint already on the page stays until it is dismissed)
  if (!games.length) return hint ? `<section class="section continue-section" data-continue>${hint}</section>` : '<span data-continue hidden></span>';
  const note = sync.signedIn() ? '' : `<p class="continue-note">${LOCAL_ONLY()}</p>`;
  return `<section class="section continue-section" data-continue><div class="section-heading"><div><h2>${tr('Continue', '继续玩')}</h2>${note}</div><a class="continue-more" href="${href('?view=progress')}" data-route>${tr('My progress', '我的进度')} <span aria-hidden="true">→</span></a></div>${hint}<div class="continue-row">${games.map((game) => {
    const where = whereText(progressView.get(game.slug));
    return `<a class="continue-card" href="${href(`play/${game.slug}/`)}" data-route data-continue-card="${game.slug}" style="--accent:${game.accent}"><img src="${gameArt(game.slug, 'icon')}" width="56" height="56" loading="lazy" decoding="async" alt="" /><span class="continue-text"><strong>${gameTitle(game)}</strong><small>${escapeHTML(where || tr('Pick up where you stopped', '接着上次玩'))}</small></span><span class="continue-go" aria-hidden="true">▶</span></a>`;
  }).join('')}</div></section>`;
}
function progressPage(): string {
  const rows = [...progressView.values()].filter((summary) => findGame(summary.slug)).sort((a, b) => b.lastAt - a.lastAt || (a.slug < b.slug ? -1 : 1));
  const signedIn = sync.signedIn();
  const everywhere = signedIn ? tr('from this device and from your account, on every device you play on', '这台设备和你的账号（包括你用过的其他设备）') : tr('from this device', '这台设备');
  const failed = forgetFailed ? `<p class="progress-failed" role="alert">${tr('That did not work just now. Please try again in a moment.', '刚才没有成功，请稍后再试。')}</p>` : '';
  const confirm = (slug: string, question: string) => `<div class="progress-confirm" role="group" aria-label="${escapeHTML(question)}"><p>${escapeHTML(question)}</p><button class="danger-button" data-action="forget-yes" data-slug="${slug}">${tr('Forget it', '清除')}</button><button class="secondary-button" data-action="forget-no">${tr('Keep it', '保留')}</button>${failed}</div>`;
  const list = rows.map((summary) => {
    const game = findGame(summary.slug)!, where = whereText(summary);
    const played = summary.lastAt > 1 ? tr(`Played ${whenText(summary.lastAt)}`, `${whenText(summary.lastAt)}玩过`) : tr('Saved on this device', '这台设备上有存档');
    const asking = forgetAsk === summary.slug;
    return `<li class="progress-item${asking ? ' is-asking' : ''}" data-progress-item="${summary.slug}"><img src="${gameArt(summary.slug, 'icon')}" width="48" height="48" loading="lazy" decoding="async" alt="" /><div class="progress-text"><strong>${gameTitle(game)}</strong><small>${escapeHTML([where, played].filter(Boolean).join(' · '))}</small></div><div class="progress-actions"><a class="secondary-button" href="${href(`play/${summary.slug}/`)}" data-route>${tr('Play', '去玩')}</a><button class="secondary-button" data-action="forget" data-slug="${summary.slug}" aria-expanded="${asking}">${tr('Forget', '清除')}</button></div>${asking ? confirm(summary.slug, tr(`Forget ${gameTitle(game)}? Its levels, scores and saves are removed ${everywhere}. This cannot be undone.`, `清除${gameTitle(game)}的进度？${everywhere}上的关卡、分数和存档都会删除，无法恢复。`)) : ''}</li>`;
  }).join('');
  const all = !rows.length ? '' : forgetAsk === '*'
    ? confirm('*', tr(`Forget everything? The progress of all ${rows.length} games is removed ${everywhere}. This cannot be undone.`, `全部清除？${rows.length} 个游戏的进度都会从${everywhere}删除，无法恢复。`))
    : `<button class="secondary-button progress-forget-all" data-action="forget-all">${tr('Forget everything', '全部清除')}</button>`;
  return `<section class="section progress-page" data-progress-page><div class="section-heading"><div><p class="eyebrow">${tr('Your games', '你的游戏')}</p><h1>${tr('My progress', '我的进度')}</h1>${syncLineHTML()}</div><a class="secondary-button" href="${href()}" data-route>${tr('All games', '全部游戏')}</a></div>${rows.length ? `<ul class="progress-list">${list}</ul><div class="progress-all">${all}</div>` : `<div class="empty-state"><h3>${tr('Nothing here yet.', '这里还是空的。')}</h3><p>${tr('Play a game and it will show up here.', '玩一局，它就会出现在这里。')}</p></div>`}${signedIn ? '' : `<p class="progress-signin"><button class="primary-button" data-action="login">${tr('Log in to keep it', '登录以保留进度')}</button></p>`}</section>`;
}
function readProgressView(): void { progressView = new Map(progressStore.summaries().map((summary) => [summary.slug, summary])); }
function paintProgressPage(): void {
  const page = appRoot.querySelector('[data-progress-page]');
  if (!page) return;
  readProgressView();
  page.outerHTML = progressPage();
  nameUnits();
}
/** After a background exchange: show what arrived (the Continue row, the list), without touching anything else. */
function repaintProgress(): void {
  readProgressView();
  if (appRoot.querySelector('[data-progress-page]')) { paintProgressPage(); return; }
  const row = appRoot.querySelector('[data-continue]');
  if (row) { row.outerHTML = continueRow(!!row.querySelector('[data-progress-hint]')); if (appRoot.querySelector('[data-progress-hint]')) sync.hintShown(); nameUnits(); }
}
async function forget(slug: string): Promise<void> {
  appRoot.querySelectorAll<HTMLButtonElement>('.progress-confirm button').forEach((button) => { button.disabled = true; });
  const done = slug === '*' ? await sync.forgetEverything() : await sync.forgetGame(slug);
  forgetFailed = !done;
  if (done) forgetAsk = undefined;
  paintProgressPage();
}

function notFound(): string { return `<section class="not-found"><p class="eyebrow">404</p><h1>${tr('That cabinet is elsewhere.', '这台机子不在这儿。')}</h1><a class="primary-button" href="${href()}" data-route>${tr('Back to arcade', '回到游戏厅')}</a></section>`; }

async function render(): Promise<void> {
  disposeHero?.(); disposeHero = undefined;
  disarmGameStart?.();
  shareBusy = false; shareHoldUntil = 0;
  paused = false; shell.stopActiveSound(); music.leave(); gamepadPanel?.destroy(); gamepadPanel = undefined; gamepad?.destroy(); gamepad = undefined; repaintGamepad = undefined; controller?.destroy(); controller = undefined; activeSlug = undefined;
  leavingView = true; gameSession?.close(); gameSession = undefined; leavingView = false; // after destroy: a game may save as it goes
  readProgressView(); forgetAsk = undefined; forgetFailed = false;
  void exitImmersive();
  pendingStart = undefined;
  versusActive = versusRequested; versusRequested = false;
  const token = ++viewToken;
  syncDocumentLang();
  const current = route();
  if (current === '/' || current === '') { applyPageMetadata(); appRoot.innerHTML = home(); wireFamilyBar(); const pond = appRoot.querySelector<HTMLElement>('[data-hero-pond]'); if (pond) disposeHero = mountHomePond(pond); void hydrateLeaderboard(); if (appRoot.querySelector('[data-progress-hint]')) sync.hintShown(); nameUnits(); if (location.hash === '#toys') appRoot.querySelector('#toys')?.scrollIntoView(); }
  else if (current.startsWith('/play/')) { const slug = decodeURIComponent(current.slice('/play/'.length)); applyPageMetadata(findGame(slug)); await gamePage(slug, token); }
  else { applyPageMetadata(); appRoot.innerHTML = layout(notFound()); wireFamilyBar(); }
  showUpdatePrompt();
}

document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-route], [data-action], [data-filter]') : null;
  if (!target) return;
  if (target.hasAttribute('data-route')) {
    event.preventDefault();
    const destination = new URL((target as HTMLAnchorElement).href);
    unlockMusicFor(destination.pathname);
    navigate(`${destination.pathname.replace(import.meta.env.BASE_URL.replace(/\/$/, ''), '').replace(/^\/zh(?=\/|$)/, '')}${destination.search}`);
    return;
  }
  const action = target.dataset.action;
  if (action === 'retry-leaderboard') void hydrateLeaderboard();
  if (action === 'mute') {
    shell.setMuted(!shell.getMuted());
    target.textContent = shell.getMuted() ? '◌' : '♪';
    target.setAttribute('aria-pressed', String(shell.getMuted()));
    target.setAttribute('aria-label', muteLabel()); target.title = muteLabel();
    music.setMuted(shell.getMuted());
  }
  if (action === 'music-toggle') music.setEnabled(!music.enabled);
  if (action === 'music-volume') { const value = target.dataset.volume; if ((MUSIC_VOLUMES as readonly string[]).includes(value ?? '')) music.setVolume(value as MusicVolume); }
  if (action === 'update' && updateReady) void updateSW(true);
  if (action === 'login') login();
  if (action === 'hint-dismiss') { sync.hintShown(); target.closest('[data-progress-hint]')?.remove(); }
  if (action === 'forget' || action === 'forget-all') { forgetAsk = action === 'forget-all' ? '*' : target.dataset.slug; forgetFailed = false; paintProgressPage(); }
  if (action === 'forget-no') { forgetAsk = undefined; forgetFailed = false; paintProgressPage(); }
  if (action === 'forget-yes') void forget(target.dataset.slug ?? '');
  if (action === 'start-game') { unlockMusicFor(location.pathname); void pendingStart?.(); }
  if (action === 'exit-fullscreen') void exitImmersive();
  if (action === 'fullscreen') { const stage = appRoot.querySelector<HTMLElement>('[data-stage]'); if (stage) { if (pendingStart) { unlockMusicFor(location.pathname); void pendingStart(); } else void enterImmersive(stage); } }
  if (action === 'gamepad') gamepadPanel?.toggle();
  if (action === 'versus') { versusRequested = !versusActive; void render(); }
  if (action === 'gamepad-home') void connectGamepadOnce().then((text) => { const status = appRoot.querySelector('[data-pad-home-status]'); if (status) status.textContent = text; });
  if (action === 'share') shareCurrentGame('bar');
  if (action === 'copy-share-link') void copyDisplayedShareLink();
  if (action === 'close-share-fallback') hideManualShare();
  if (action === 'feedback') giveFeedback();
  if (action === 'pause') pauseActiveGame();
  if (action === 'resume' && !document.hidden) { controller?.resume(); togglePause(false); restoreFullscreenAfterShare(); }
  if (action === 'restart' && controller) { controller.restart(); const stage = appRoot.querySelector<HTMLElement>('[data-stage]'); stage?.dispatchEvent(new Event('integ:clear-controls')); togglePause(false); if (stage && activeSlug) armGameStart(activeSlug, stage); }
  if (action === 'help') { const help = appRoot.querySelector<HTMLElement>('[data-help]'); if (help) help.hidden = !help.hidden; }
  const filter = target.dataset.filter;
  if (filter) navigate(filter === 'all' ? '' : `?category=${filter}`);
});

/** Inside the tap that opens or starts a game with music: the browser lets sound start from a tap, not after the loading that follows it. */
function unlockMusicFor(pathname: string): void {
  const match = /\/play\/([^/]+)\/?$/.exec(pathname);
  if (match && musicFor(decodeURIComponent(match[1])) !== 'none') music.unlock();
}
music.onChange(paintMusic);
// The music menu closes on a click anywhere else.
document.addEventListener('click', (event) => {
  document.querySelectorAll<HTMLDetailsElement>('[data-music-menu][open]').forEach((menu) => { if (!(event.target instanceof Node && menu.contains(event.target))) menu.open = false; });
});

document.addEventListener('error', (event) => {
  const image = event.target instanceof HTMLImageElement ? event.target : null;
  if (!image) return;
  if (image.classList.contains('cover-image')) image.closest<HTMLElement>('.cover')?.classList.add('is-art-fallback');
  if (image.classList.contains('game-logo')) image.hidden = true;
}, true);

document.addEventListener('input', (event) => {
  const input = event.target instanceof HTMLInputElement && event.target.matches('[data-search]') ? event.target : null;
  if (input) filterGames(input.value);
});
window.addEventListener('popstate', () => void render());
// Family bar wordmark (integ-ui 0.6.5): a plain click goes to the arcade home in-page instead of a full reload.
// `il-home` does not bubble, so listen in the capture phase.
document.addEventListener('il-home', (event) => { event.preventDefault(); navigate('/'); }, true);
// Leaving native fullscreen (Esc, back gesture) also leaves the CSS immersive layout.
// A share started from the in-stage button is the exception: the system share sheet may drop native fullscreen, and
// the player should come back to the same paused, still-immersive game, not to the page behind it. The stage stays in
// the CSS immersive layout and Resume asks for native fullscreen again.
document.addEventListener('fullscreenchange', () => {
  if (document.fullscreenElement || !immersiveStage) return;
  if (shareInFlight() || performance.now() < shareHoldUntil) { fullscreenLostToShare = true; return; }
  void exitImmersive();
});
function restoreFullscreenAfterShare(): void {
  if (!fullscreenLostToShare || !immersiveStage) return;
  fullscreenLostToShare = false;
  void requestStageFullscreen(immersiveStage);
}

/**
 * The shell's Share button, toast and manual-copy panel sit inside the stage, where many games act on any tap or
 * key (and where the first input counts as game_start). Their input stops at the window, before any listener a
 * game or the stage has, and the shell acts on the click here. A release that began on the game is let through.
 */
let stageSharePress = false;
for (const type of ['pointerdown', 'mousedown', 'touchstart', 'pointerup', 'mouseup', 'touchend', 'pointercancel', 'touchcancel', 'click', 'dblclick', 'contextmenu', 'keydown', 'keypress', 'keyup'] as const) {
  window.addEventListener(type, (event) => {
    const starts = type === 'pointerdown' || type === 'mousedown' || type === 'touchstart';
    const ends = type === 'pointerup' || type === 'mouseup' || type === 'touchend' || type === 'pointercancel' || type === 'touchcancel';
    const control = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-stage-share], [data-stage-feedback]') : null;
    if (!control) { if (starts) stageSharePress = false; return; }
    if (starts) stageSharePress = true;
    if (ends && !stageSharePress) return;
    event.stopImmediatePropagation();
    if (type === 'keydown' && (event as KeyboardEvent).key === 'Escape') hideManualShare();
    if (type !== 'click') return;
    if (control.hasAttribute('data-stage-feedback')) { giveFeedback(); return; }
    const actor = (event.target as Element).closest<HTMLElement>('[data-action]');
    const action = actor?.dataset.action;
    if (action === 'share') { shareCurrentGame('stage'); actor?.blur(); }
    if (action === 'copy-share-link') void copyDisplayedShareLink();
    if (action === 'close-share-fallback') hideManualShare();
  }, true);
}
const pauseActiveGame = () => { if (controller) { if (!paused) controller.pause(); shell.stopActiveSound(); togglePause(true); } };
appRoot.addEventListener('integ:pause-request', pauseActiveGame);
appRoot.addEventListener('integ:feedback-request', () => giveFeedback());
/**
 * The feedback panel over an open game. The game is paused first (the ordinary pause, so its panel with Resume is
 * underneath whatever happens), and only a game that was running when the button was pressed goes on by itself afterwards.
 */
function giveFeedback(): void {
  if (feedbackOpen()) return;
  const game = activeSlug ? findGame(activeSlug) : undefined;
  const running = paused ? undefined : controller;
  pauseActiveGame();
  setShareStatus('');
  // Off a play page the report names the page: its address alone does not tell the home page from the progress page.
  const page = new URLSearchParams(location.search).get('view') === 'progress' ? 'Progress page' : selectedCategory() ? `Home page, ${selectedCategory()}` : 'Home page';
  openFeedback(game?.title ?? page, siteLang(), (failed) => {
    if (running && running === controller && !document.hidden) { running.resume(); togglePause(false); }
    if (!failed) return;
    setShareStatus(tr('Feedback could not open. Please try again in a moment.', '反馈没能打开，请稍后再试。'));
    const inHeader = appRoot.querySelector<HTMLElement>('.header-feedback');
    if (inHeader) inHeader.textContent = tr('Try again', '再试一次');
  });
}
window.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !event.defaultPrevented) pauseActiveGame(); });
window.addEventListener('blur', pauseActiveGame);
document.addEventListener('visibilitychange', () => { if (document.hidden) pauseActiveGame(); });

/** Pad Pals, Tank Clash and Tank Brawl read two controllers directly; every other cabinet gets its keys from the bridge. */
function attachGamepad(slug: string, stage: HTMLElement) {
  if (slug === 'pad-pals' || slug === 'tank-clash' || slug === 'tank-brawl-opus') return;
  gamepad?.destroy();
  const storage = storageFor('gamepad');
  const bridge = createGamepadBridge({
    slug,
    target: () => stage.querySelector('canvas') ?? stage,
    isPaused: () => paused,
    togglePause: toggleShellPause,
    bindings: storage.get<BridgeProfile | undefined>(slug, undefined),
    buttonMaps: storageFor('game:pad-pals').get<Record<string, number[]>>('button-maps', {}),
    onStatus: (state) => {
      repaintGamepad = () => bridgeStatus(state);
      bridgeStatus(state);
    }
  });
  function bridgeStatus(state: Parameters<typeof gamepadSummary>[0]): void {
      const pill = appRoot.querySelector<HTMLElement>('[data-action=gamepad]');
      const summary = gamepadSummary(state);
      if (pill) { pill.hidden = !summary.show || !showsController(slug); pill.classList.toggle('is-on', summary.ready); }
      const label = appRoot.querySelector('[data-pad-pill]');
      if (label && label.textContent !== summary.pill) label.textContent = summary.pill;
      gamepadPanel?.refresh(state);
  }
  gamepad = bridge;
  gamepadPanel?.destroy();
  gamepadPanel = createGamepadPanel(appRoot.querySelector('.play-page') ?? stage, { slug, bridge, storage });
}

/**
 * The site language changed. From the header (or another tab): the whole page is rendered again, and an open game is
 * mounted again in the new language (its progress is in its save). From the open game's own language switch: the
 * game has already switched itself, so only the page around the stage is repainted and the game keeps running.
 */
onSiteLangChange((_lang, source) => {
  if (source === 'game' && activeSlug && controller && !versusActive && appRoot.querySelector('.play-page [data-stage]')) { refreshPlayChrome(); return; }
  versusRequested = versusActive;
  void render();
});
function refreshPlayChrome(): void {
  const game = activeSlug ? findGame(activeSlug) : undefined, stage = appRoot.querySelector<HTMLElement>('[data-stage]');
  if (!game || !stage) return;
  syncDocumentLang();
  applyPageMetadata(game);
  const fresh = document.createElement('div');
  fresh.innerHTML = layout(playPageHTML(game));
  const bar = appRoot.querySelector('integ-family-bar'), freshBar = fresh.querySelector('integ-family-bar');
  if (bar && freshBar) { bar.replaceWith(freshBar); wireFamilyBar(); }
  for (const selector of ['.breadcrumb', '.play-actions [data-action=fullscreen]', '.play-actions [data-action=share]', '.play-actions [data-action=help]', '.play-actions [data-action=feedback]', '.play-actions [data-action=restart]', '.play-actions [data-action=pause]', '.game-title', '.play-page > [data-share-fallback]', '[data-help]', '.related']) {
    const live = appRoot.querySelector<HTMLElement>(selector), next = fresh.querySelector<HTMLElement>(selector);
    if (!live || !next) continue;
    live.innerHTML = next.innerHTML;
    for (const name of ['aria-label', 'title']) { const value = next.getAttribute(name); if (value === null) live.removeAttribute(name); else live.setAttribute(name, value); }
  }
  const overlay = appRoot.querySelector<HTMLElement>('[data-overlay]');
  if (overlay) overlay.innerHTML = pauseOverlayHTML();
  stage.querySelectorAll('.immersive-exit, [data-stage-share]').forEach((element) => element.remove());
  if (stage.classList.contains('is-immersive')) ensureStageChrome(stage);
  const hint = appRoot.querySelector('[data-progress-hint]');
  if (hint) hint.outerHTML = progressHintHTML();
  setShareStatus('');
  syncVersusButton(game.slug);
  repaintGamepad?.();
  gamepadPanel?.relabel();
}

function toggleShellPause() { if (feedbackOpen()) return; if (paused) { if (!document.hidden) { controller?.resume(); togglePause(false); } } else pauseActiveGame(); }
function syncVersusButton(slug: string) {
  const button = appRoot.querySelector<HTMLElement>('[data-action=versus]');
  const label = appRoot.querySelector('[data-versus-label]');
  if (button) button.hidden = !isVersusGame(slug) || isMobilePlay();
  if (label) label.textContent = versusActive ? tr('Back to one player', '回到单人') : tr('Two players', '双人对战');
}

function setGameActions(started: boolean) {
  appRoot.querySelectorAll<HTMLButtonElement>('.play-actions [data-action=restart], .play-actions [data-action=pause]').forEach(button => { button.hidden = !started; button.disabled = !started; });
}

function togglePause(show: boolean) {
  const overlay = appRoot.querySelector<HTMLElement>('[data-overlay]');
  if (!overlay) return;
  paused = show;
  overlay.hidden = !show;
  if (show) music.pause(); else music.resume();
}

/** Where the share confirmation shows: a toast inside an immersive stage (native fullscreen shows only the stage), else the line under the game. */
function shareStatusElement(): HTMLElement | null {
  if (!immersiveStage) return appRoot.querySelector<HTMLElement>('[data-share-status]');
  let toast = immersiveStage.querySelector<HTMLElement>('[data-stage-share-status]');
  if (!toast) {
    immersiveStage.insertAdjacentHTML('beforeend', '<p class="stage-share-toast" data-stage-share data-stage-share-status role="status" aria-live="polite" hidden></p>');
    toast = immersiveStage.querySelector<HTMLElement>('[data-stage-share-status]');
  }
  return toast;
}
/** The manual-copy box: a compact panel inside an immersive stage, else the box under the game. */
function shareFallbackElement(): HTMLElement | null {
  if (!immersiveStage) return appRoot.querySelector<HTMLElement>('.play-page > [data-share-fallback]');
  let panel = immersiveStage.querySelector<HTMLElement>('[data-share-fallback]');
  if (!panel) {
    immersiveStage.insertAdjacentHTML('beforeend', `<div class="share-fallback stage-share-panel" data-stage-share data-share-fallback role="dialog" aria-label="${tr('Copy this game link', '复制这个游戏链接')}" hidden>${shareFallbackHTML(true)}</div>`);
    panel = immersiveStage.querySelector<HTMLElement>('[data-share-fallback]');
  }
  return panel;
}

let shareToastTimer: number | undefined;
function setShareStatus(message: string): void {
  const status = shareStatusElement();
  if (!status) return;
  status.textContent = message;
  if (!status.matches('[data-stage-share-status]')) return;
  window.clearTimeout(shareToastTimer);
  status.hidden = !message;
  if (message) shareToastTimer = window.setTimeout(() => { status.hidden = true; }, 3200);
}

function hideManualShare(): void {
  appRoot.querySelectorAll<HTMLElement>('[data-share-fallback]').forEach((fallback) => { fallback.hidden = true; });
}

const manualShareHint = () => tr('Select the link and copy it manually.', '请选中链接，手动复制。');
function showManualShare(url: string): void {
  const fallback = shareFallbackElement();
  const input = fallback?.querySelector<HTMLInputElement>('[data-share-link]');
  if (!fallback || !input) return;
  input.value = url;
  fallback.hidden = false;
  input.focus();
  input.select();
  // inside the stage the hint sits in the panel itself (a toast over the panel would hide the link)
  const note = fallback.querySelector<HTMLElement>('[data-share-note]');
  if (note) note.textContent = manualShareHint();
  else setShareStatus(manualShareHint());
}

async function copyDisplayedShareLink(): Promise<void> {
  const input = shareFallbackElement()?.querySelector<HTMLInputElement>('[data-share-link]');
  if (!input) return;
  if (await copyLink(input.value)) { hideManualShare(); setShareStatus(tr('Game link copied.', '游戏链接已复制。')); }
  else { input.focus(); input.select(); if (!immersiveStage) setShareStatus(manualShareHint()); }
}

/** A share is on its way (the system sheet may be open): a second press waits, and losing native fullscreen keeps the stage immersive. */
let shareBusy = false;
let shareStartedAt = 0;
let shareHoldUntil = 0;
/** Bounded, so a share promise that never settles cannot leave the button dead or the stage stuck in immersive mode. */
function shareInFlight(): boolean { return shareBusy && performance.now() - shareStartedAt < 60000; }
let fullscreenLostToShare = false;
/**
 * The one Share of the arcade, from the play bar ('bar') or the in-stage button ('stage'): system share sheet, else
 * the clipboard, else a link to copy by hand. Runs straight from the click (navigator.share needs the user
 * activation). In immersive mode the game is paused first, as it would be by the share sheet taking focus on most
 * phones: timed games do not run on underneath, and the Paused panel's Resume brings the player back.
 */
function shareCurrentGame(source: 'bar' | 'stage'): void {
  const game = activeSlug ? findGame(activeSlug) : undefined;
  if (!game || shareInFlight()) return;
  const data = sharePayload({ slug: game.slug, title: gameTitle(game) }, { language: siteLang(), search: location.search });
  hideManualShare();
  setShareStatus('');
  shareBusy = true;
  shareStartedAt = performance.now();
  const started = shareStartedAt;
  const attempt = attemptShare(data);
  if (immersiveStage) pauseActiveGame();
  void attempt.then((outcome) => {
    if (outcome === 'cancelled') return;
    reportShare(game.slug, outcome, data.kind, source);
    if (activeSlug !== game.slug) return;
    if (outcome === 'native') setShareStatus(tr('Game shared.', '已分享。'));
    else if (outcome === 'copy') setShareStatus(data.kind === 'room' ? tr('Room link copied.', '房间链接已复制。') : tr('Game link copied.', '游戏链接已复制。'));
    else showManualShare(data.url);
  }).finally(() => { if (shareStartedAt !== started) return; shareBusy = false; shareHoldUntil = performance.now() + 1500; });
}
function filterGames(query: string) {
  const normalized = query.trim().toLowerCase();
  const cards = [...appRoot.querySelectorAll<HTMLElement>('[data-game-card]')];
  const visible = cards.filter((item) => item.dataset.title?.includes(normalized));
  cards.forEach((item) => { item.hidden = !visible.includes(item); });
  const category = selectedCategory();
  const label = category ? categoryText(category).label : allGamesLabel();
  const result = appRoot.querySelector<HTMLElement>('[data-results]');
  if (result) result.textContent = resultMessage(visible.length, label);
  const empty = appRoot.querySelector<HTMLElement>('[data-empty]');
  if (empty) empty.hidden = visible.length !== 0;
}

function showUpdatePrompt() {
  if (!updateReady || appRoot.querySelector('[data-action=update]')) return;
  const notice = document.createElement('p'); notice.setAttribute('role', 'status');
  notice.dataset.updateNotice = '';
  notice.innerHTML = `${tr('A new version is ready.', '新版本准备好了。')} <button class="secondary-button" data-action="update">${tr('Update now', '立即更新')}</button>`;
  appRoot.querySelector('main')?.prepend(notice);
}
let swRegistration: ServiceWorkerRegistration | undefined;
const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    updateReady = true;
    document.documentElement.dataset.updateReady = 'true';
    showUpdatePrompt();
    queueMicrotask(() => { if (!activeSlug) void updateSW(true); });
  },
  onRegisteredSW(_swUrl, registration) {
    swRegistration = registration;
  }
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void swRegistration?.update().catch(() => undefined);
});
// Account progress around the page's life: nothing here delays the first paint, and a signed-out visitor makes no request.
sync.onChange(paintSyncLine);
sync.onHint(showProgressHint);
window.addEventListener('pagehide', () => sync.flush(true, true));
window.addEventListener('pageshow', (event) => { if (event.persisted) sync.shown(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) sync.flush(true); });
window.addEventListener('online', () => sync.retryNow());
// Another tab signed in or out: this page's data may be someone else's now. Start again (not under a game).
window.addEventListener('storage', (event) => { if (event.key === sessionKey && !activeSlug) location.reload(); });
void loadPlayer().then((player) => { sync.setUser(player); return render(); }).then(() => {
  window.setTimeout(() => { if (sync.signedIn()) void sync.syncAll().then(() => { if (!activeSlug) repaintProgress(); }); }, 400);
});
