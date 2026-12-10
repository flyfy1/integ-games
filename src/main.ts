import { registerSW } from 'virtual:pwa-register';
import { arcade, categoryInfo, categoryLabels, countWord, findGame, taglines, gameLoader, gamesInCategory, hasProgressAdapter, isGameCategory, isListed, loadGame, loadProgressAdapter, recommendationsFor, showsController } from './core/catalog';
import { createShellServices, progressStore, storageFor } from './core/services';
import { apiBase, consumeLoginResult, currentPlayer, endSession, leaderboard, loadPlayer, login, logout, sessionKey, sessionToken, submitScore } from './core/online';
import { ProgressSync, type GameSession, type LocalSummary, type SyncStatus } from './core/progress-sync';
import type { GameCatalogEntry, GameCategory, GameController } from './core/game-types';
import { createGamepadBridge, type BridgeProfile, type GamepadBridge } from './games/_shared/gamepad-bridge';
import { isVersusGame, wrapVersus } from './games/_shared/versus';
import { connectGamepadOnce, createGamepadPanel, gamepadSummary, tr, type GamepadPanel } from './games/_shared/gamepad-panel';
import './styles/app.css';
import '@integ-life/ui/static';
import '@integ-life/ui/styles.css';
import './styles/shared-layout.css';
import { gameComplete, gameStart, startAnalytics } from './analytics';
import { mountHomePond } from './home-pond';
import { attemptShare, copyLink, reportShare, sharePayload, showsStageShare, siteOrigin, stageSharePlace } from './share';

const root = document.querySelector<HTMLElement>('#app');
if (!root) throw new Error('Missing application root');
const appRoot: HTMLElement = root;
const redirectedPath = sessionStorage.getItem('integ-games:redirect');
if (redirectedPath) {
  sessionStorage.removeItem('integ-games:redirect');
  history.replaceState({}, '', redirectedPath);
}
const shell = createShellServices();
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
  const shellControl = (target: EventTarget | null) => target instanceof Element && !!target.closest('[data-overlay], .immersive-exit, [data-stage-share], .stage-pause');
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

function href(path = ''): string { return `${import.meta.env.BASE_URL}${path}`.replace(/(?<!:)\/+/g, '/'); }
function route(): string {
  const path = location.pathname.replace(import.meta.env.BASE_URL.replace(/\/$/, ''), '') || '/';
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

function applyPageMetadata(game?: GameCatalogEntry): void {
  const title = game ? `${game.title} · Integ Games` : 'Integ Games';
  const description = game ? game.description : `${countWord(arcade.length)} original browser games made for any screen.`;
  const path = game ? `/play/${game.slug}/` : '/';
  const url = new URL(path, siteOrigin).href;
  // a game has its 1200×630 preview (scripts/og-covers.mjs); the home page keeps the plain arcade cover
  const image = new URL(game ? `/game-art/${game.slug}-og.jpg` : `/game-art/${arcade[0].slug}-cover.jpg`, siteOrigin).href;
  document.title = title;
  document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.setAttribute('href', url);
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

function layout(content: string): string {
  const player = currentPlayer();
  return `<integ-family-bar product="games" home-href="${href()}" default-theme="dark"><div data-il-actions>${player ? `<details class="game-account-menu"><summary class="il-control" aria-label="Account" title="Account"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="8" r="3"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/></svg></summary><div><strong>${escapeHTML(player.name)}</strong>${syncLineHTML()}<a class="il-control account-link" href="${href('?view=progress')}" data-route>${tr('My progress', '我的进度')}</a><button class="il-control" data-action="logout">${tr('Log out', '退出登录')}</button></div></details>` : '<button class="il-control" data-il-compact="account" aria-label="Log in" title="Log in" data-action="login">Log in</button>'}<button class="il-control" data-action="mute" aria-pressed="${shell.getMuted()}" aria-label="${shell.getMuted() ? 'Enable sound' : 'Mute sound'}">${shell.getMuted() ? '◌' : '♪'}</button></div></integ-family-bar><main class="app-shell">${loginError ? `<p class="auth-notice" role="alert">${escapeHTML(loginError)}</p>` : ''}${content}</main>`;
}

function home(): string {
  if (new URLSearchParams(location.search).get('view') === 'progress') return layout(progressPage());
  const category = selectedCategory();
  const visibleGames = category ? gamesInCategory(category) : arcade;
  const heading = category ? categoryInfo[category] : { label: 'All games', promise: `${countWord(arcade.length)} games, ready when you are.` };
  const featured = arcade[0];
  return layout(`
    <section class="hero"><div class="hero-text"><p class="eyebrow">Small games, properly made</p><h1>Pick a bright little<br><em>world</em> to enter.</h1><p class="hero-copy">${countWord(arcade.length)} small games. Each one explains itself in ten seconds, or your money back. They are free.</p></div><a class="hero-pond" href="${href(`play/${featured.slug}/`)}" data-route aria-label="Play ${featured.title}" data-hero-pond><canvas aria-hidden="true"></canvas></a><div class="hero-cta"><a class="primary-button" href="${href(`play/${featured.slug}/`)}" data-route>Play ${featured.title} <span>→</span></a></div></section>
    ${continueRow()}
    <section class="section"><div class="section-heading"><div><p class="eyebrow">The arcade</p><h2 data-category-heading>${heading.label}</h2><p class="category-promise${category ? '' : ' is-all'}" data-category-promise>${heading.promise}</p></div><label class="search"><span>⌕</span><input type="search" data-search placeholder="Search ${heading.label.toLowerCase()}" aria-label="Search ${heading.label}" /></label></div><div class="filters" role="group" aria-label="Filter games"><button class="filter${category ? '' : ' is-active'}" data-filter="all" aria-pressed="${!category}">All <span>${arcade.length}</span></button>${Object.entries(categoryInfo).map(([key, info]) => { const categoryKey = key as GameCategory; return `<button class="filter${category === categoryKey ? ' is-active' : ''}" data-filter="${categoryKey}" aria-pressed="${category === categoryKey}">${info.label} <span>${gamesInCategory(categoryKey).length}</span></button>`; }).join('')}</div><p class="results-status${category ? '' : ' is-all'}" data-results aria-live="polite">${resultMessage(visibleGames.length, heading.label)}</p><div class="games-grid" data-grid>${visibleGames.map(card).join('')}</div><div class="empty-state" data-empty hidden><h3>Nothing by that name.</h3><p>The frogs looked. Try another word or another shelf.</p></div></section>
    <section class="pad-strip"><span class="pad-strip-icon" aria-hidden="true">🎮</span><div><strong>Play with a game controller</strong><p>Plug in any USB or Bluetooth controller and press a button. Most games work with it.</p></div><div class="pad-strip-actions"><button class="primary-button" data-action="gamepad-home">Connect controller</button><a class="secondary-button" href="${href('play/pad-pals/')}" data-route>Learn with Pad Pals</a></div><p class="pad-strip-status" data-pad-home-status role="status"></p></section><section class="toy-strip" aria-labelledby="toy-strip-title"><div><strong id="toy-strip-title">Stress-relief toys</strong><p>Thirty-six tiny toys on their own sites. No sign-in, no scores, just release. <a href="https://lab.integ.life/?from=games" rel="noopener">Lab: new experiments →</a></p></div><nav class="toy-links" aria-label="Stress-relief toys"><a class="toy-link" href="https://charge.integ.life/" rel="noopener"><img src="https://charge.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Charge Burst</strong><small>Hold to charge, let go to blow it all up</small></span></a><a class="toy-link" href="https://void.integ.life/" rel="noopener"><img src="https://void.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Void Harvest</strong><small>Your cursor is a black hole: swallow every block</small></span></a><a class="toy-link" href="https://smash.integ.life/" rel="noopener"><img src="https://smash.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Glass Smash</strong><small>Shatter glass panes of annoying words</small></span></a><a class="toy-link" href="https://pop.integ.life/" rel="noopener"><img src="https://pop.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Chain Pop</strong><small>Pop five fast for OVERDRIVE chain reactions</small></span></a><a class="toy-link" href="https://knock.integ.life/" rel="noopener"><img src="https://knock.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Knock on Wood</strong><small>Tap a wooden fish: merit +1 (电子木鱼)</small></span></a><a class="toy-link" href="https://purr.integ.life/" rel="noopener"><img src="https://purr.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Lap Cat</strong><small>Pet a purring cat. Mind the belly (云撸猫)</small></span></a><a class="toy-link" href="https://squish.integ.life/" rel="noopener"><img src="https://squish.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Squishy Bun</strong><small>Squeeze a soft mochi bun. It slowly forgives you (捏捏团子)</small></span></a><a class="toy-link" href="https://scratch.integ.life/" rel="noopener"><img src="https://scratch.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Scratch That</strong><small>Scratch the silver off a card. Win a nap (刮一张)</small></span></a><a class="toy-link" href="https://peel.integ.life/" rel="noopener"><img src="https://peel.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Peel Off</strong><small>Peel the film off a brand-new phone (撕膜)</small></span></a><a class="toy-link" href="https://twirl.integ.life/" rel="noopener"><img src="https://twirl.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Give It a Twirl</strong><small>Spin a new skirt. Watch the hem fly (转圈圈)</small></span></a><a class="toy-link" href="https://yoink.integ.life/" rel="noopener"><img src="https://yoink.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Tablecloth Trick</strong><small>Whip the cloth out from under Mum's bowls (抽桌布)</small></span></a><a class="toy-link" href="https://silk.integ.life/" rel="noopener"><img src="https://silk.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Smooth as Silk</strong><small>A silk curtain at an open window. Drag it, let go (丝滑)</small></span></a><a class="toy-link" href="https://crunch.integ.life/" rel="noopener"><img src="https://crunch.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Crispy Squish</strong><small>Crack the fried crust off a squishy (脆皮捏捏)</small></span></a><a class="toy-link" href="https://pour.integ.life/" rel="noopener"><img src="https://pour.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Perfect Pour</strong><small>Tilt the glass, pour a beer at 70 : 30 (满上)</small></span></a><a class="toy-link" href="https://scoop.integ.life/" rel="noopener"><img src="https://scoop.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>The Middle Scoop</strong><small>Half a watermelon and a spoon. Save the middle (中间那一勺)</small></span></a><a class="toy-link" href="https://boom.integ.life/" rel="noopener"><img src="https://boom.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Light the Fuse</strong><small>Light a string of firecrackers where they are banned (放一挂)</small></span></a><a class="toy-link" href="https://zip.integ.life/" rel="noopener"><img src="https://zip.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Zip It</strong><small>Pull a zip. Hear every tooth (一拉到底)</small></span></a><a class="toy-link" href="https://stamp.integ.life/" rel="noopener"><img src="https://stamp.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Rubber Stamp</strong><small>Stamp the memos: seen, approved, denied (已阅)</small></span></a><a class="toy-link" href="https://chop.integ.life/" rel="noopener"><img src="https://chop.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Knife Skills</strong><small>Slice a cucumber thin and even. The chef is watching (刀工)</small></span></a><a class="toy-link" href="https://skip.integ.life/" rel="noopener"><img src="https://skip.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Skipping Stones</strong><small>Skip stones across a lake at dusk. Count the rings (打水漂)</small></span></a><a class="toy-link" href="https://pan.integ.life/" rel="noopener"><img src="https://pan.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Worry Walnuts</strong><small>Roll two walnuts. One lap counts as a day (盘它)</small></span></a><a class="toy-link" href="https://roll.integ.life/" rel="noopener"><img src="https://roll.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Roll It Out</strong><small>Roll dumpling wrappers. Mum names each one (擀皮儿)</small></span></a><a class="toy-link" href="https://clack.integ.life/" rel="noopener"><img src="https://clack.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Pass It Down</strong><small>Pull the boss. Only Me flies out (层层传导)</small></span></a><a class="toy-link" href="https://snip.integ.life/" rel="noopener"><img src="https://snip.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Snip and Unfold</strong><small>One cut is eight cuts. Grandma's is above yours (剪窗花)</small></span></a><a class="toy-link" href="https://stack.integ.life/" rel="noopener"><img src="https://stack.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Unbothered</strong><small>Stack mandarins on a capybara. It does not react (情绪稳定)</small></span></a><a class="toy-link" href="https://cart.integ.life/" rel="noopener"><img src="https://cart.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Blow on It</strong><small>Blow on the cartridge. It works. Nobody knows why (吹卡带)</small></span></a><a class="toy-link" href="https://sweep.integ.life/" rel="noopener"><img src="https://sweep.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Sweep Up</strong><small>Sweep Grandma's floor. The line by the dustpan stays (扫一扫)</small></span></a><a class="toy-link" href="https://hop.integ.life/" rel="noopener"><img src="https://hop.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Wind It Up</strong><small>Wind a tin frog. Three turns stops on the desk line (上发条)</small></span></a><a class="toy-link" href="https://fog.integ.life/" rel="noopener"><img src="https://fog.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Fogged Up</strong><small>Draw on a fogged bus window. The glass remembers (起雾了)</small></span></a><a class="toy-link" href="https://fan.integ.life/" rel="noopener"><img src="https://fan.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Keep Cool</strong><small>Fan away the relatives' questions. Half open says 莫生 (莫生气)</small></span></a><a class="toy-link" href="https://split.integ.life/" rel="noopener"><img src="https://split.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Clean Break</strong><small>Pull disposable chopsticks apart. One fat, one thin (掰筷子)</small></span></a><a class="toy-link" href="https://thread.integ.life/" rel="noopener"><img src="https://thread.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Thread the Needle</strong><small>Thread Grandma's needle. Slowly: the end shakes (你眼神好)</small></span></a><a class="toy-link" href="https://knot.integ.life/" rel="noopener"><img src="https://knot.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Tangled Again</strong><small>Untangle the earphones. The pocket tangles them again (又缠上了)</small></span></a><a class="toy-link" href="https://sneak.integ.life/" rel="noopener"><img src="https://sneak.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Still Up?</strong><small>Read under the quilt. Go dark when the corridor light comes on (还不睡)</small></span></a><a class="toy-link" href="https://kick.integ.life/" rel="noopener"><img src="https://kick.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>Keep It Up</strong><small>Kick a feather shuttlecock between classes. Don't let it drop (踢毽子)</small></span></a><a class="toy-link" href="https://pack.integ.life/" rel="noopener"><img src="https://pack.integ.life/icon-192.png" alt="" width="40" height="40" loading="lazy" decoding="async"><span><strong>It'll Fit</strong><small>Pack the car boot. Mum brings one more thing (塞得下)</small></span></a></nav></section>
    <section class="section leaderboard-section"><div class="section-heading"><div><p class="eyebrow">Across the arcade</p><h2>Overall leaderboard</h2><p class="category-promise">Each player's best score from every game, added together.</p></div></div><ol class="leaderboard" data-leaderboard aria-live="polite"><li class="leaderboard-empty">Loading the standings…</li></ol></section>`);
}

function escapeHTML(value: string): string { return value.replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[char]!); }
async function hydrateLeaderboard(): Promise<void> {
  const list = appRoot.querySelector<HTMLOListElement>('[data-leaderboard]');
  if (!list || list.getAttribute('aria-busy') === 'true') return;
  list.innerHTML = '<li class="leaderboard-empty">Loading the standings…</li>';
  list.setAttribute('aria-busy', 'true');
  try {
    const entries = await leaderboard();
    if (!list.isConnected) return;
    list.innerHTML = entries.length ? entries.slice(0, 10).map((entry, index) => `<li><span class="rank">${index + 1}</span><strong>${escapeHTML(entry.name)}</strong><span>${entry.games} games</span><b>${entry.score.toLocaleString()}</b></li>`).join('') : `<li class="leaderboard-empty">No scores yet. ${currentPlayer() ? 'Play a game to take the first spot.' : 'Log in and play to join the board.'}</li>`;
  } catch {
    if (!list.isConnected) return;
    list.innerHTML = '<li class="leaderboard-empty">Leaderboard is temporarily unavailable. <button class="secondary-button" data-action="retry-leaderboard">Retry</button></li>';
  } finally {
    list.setAttribute('aria-busy', 'false');
  }
}

function card(game: GameCatalogEntry): string {
  const best = Math.max(shell.bestScore(game.slug), progressView.get(game.slug)?.best ?? 0);
  const available = Boolean(gameLoader(game.slug));
  const searchable = `${game.title} ${game.description} ${game.mechanic} ${game.traits.join(' ')}`.toLowerCase();
  return `<article class="game-card" data-game-card data-title="${searchable}"><a href="${href(`play/${game.slug}/`)}" data-route aria-label="Play ${game.title}, ${categoryLabels[game.primaryCategory]}"><div class="cover" style="--accent:${game.accent}"><img class="cover-image" src="${gameArt(game.slug, 'cover')}" width="640" height="360" loading="lazy" decoding="async" alt="${game.title} gameplay screenshot" /><span class="cover-glyph" aria-hidden="true">${coverGlyph(game.slug)}</span>${!available ? '<small>Loading soon</small>' : ''}</div><div class="card-info"><p class="card-category">${categoryLabels[game.primaryCategory]}</p><h3>${game.title}</h3><div class="trait-chips">${traitChips(game)}</div><p class="card-mechanic">${taglines[game.slug] ?? game.mechanic}</p><span>${best ? `Best ${best.toLocaleString()}` : 'New game'}</span></div></a></article>`;
}

function traitChips(game: GameCatalogEntry): string { return game.traits.map((trait) => `<span class="trait-chip">${trait}</span>`).join(''); }
function resultMessage(count: number, label: string): string { return `${count} ${count === 1 ? 'game' : 'games'} in ${label}`; }

function coverGlyph(slug: string): string {
  const glyphs: Record<string, string> = { 'merge-2048': '2×2', 'block-drop': '▦', snake: '〰', mines: '✦', solitaire: '♠', sudoku: '9', 'word-grid': 'ABC', memory: '◒', stack: '▤', flap: '◓', breakout: '▰', invaders: '⌁', runner: '↗', platformer: '⌂', drive: '◉', 'fruit-merge': '◍', bubble: '●', 'hex-puzzle': '⬡', knife: '✣', arena: '✹', 'pad-pals': '✚', 'tank-clash': '⌖', 'tank-brawl-opus': '✸', 'pelican-bike': '🚴' };
  return glyphs[slug] ?? '•';
}
function gameArt(slug: string, kind: 'cover' | 'icon'): string { return href(`game-art/${slug}-${kind}.jpg`); }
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
  if (!stage.querySelector('.immersive-exit')) stage.insertAdjacentHTML('beforeend', '<button class="immersive-exit" data-action="exit-fullscreen" aria-label="Exit full screen">×</button>');
  if (showsStageShare(activeSlug) && !stage.querySelector('.immersive-share')) stage.insertAdjacentHTML('beforeend', `<button type="button" class="immersive-share" data-stage-share data-place="${stageSharePlace(activeSlug)}" data-action="share" aria-label="Share this game" title="Share this game">${shareIcon}</button>`);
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
  if (!game) { appRoot.innerHTML = layout(notFound()); return; }
  activeSlug = slug;
  const recommended = recommendationsFor(game);
  appRoot.innerHTML = layout(`<section class="play-page"><div class="play-bar"><nav class="breadcrumb" aria-label="Breadcrumb"><a href="${href()}" data-route>All games</a><span aria-hidden="true">/</span><a href="${categoryHref(game.primaryCategory)}" data-route>${categoryLabels[game.primaryCategory]}</a><span aria-hidden="true">/</span><span aria-current="page">${game.title}</span></nav><div class="play-actions"><button class="pad-pill" data-action="gamepad" hidden>🎮 <span data-pad-pill></span></button><button class="pad-pill" data-action="versus" hidden>👥 <span data-versus-label></span></button><button class="primary-button" data-action="fullscreen" aria-label="Play in full screen">Full screen</button><button class="secondary-button" data-action="share">Share</button><button class="secondary-button" data-action="help">How to play</button><button class="secondary-button" data-action="restart">Restart</button><button class="secondary-button" data-action="pause">Pause</button></div></div><div class="stage-wrap"><div class="game-stage" data-stage aria-busy="true"><span class="stage-loading">Loading game…</span></div><div class="pause-overlay" data-overlay hidden><p>Paused</p><button class="primary-button" data-action="resume">Resume</button><button class="secondary-button" data-action="restart">Restart</button></div></div><div class="game-title"><div><div class="game-kicker"><p class="eyebrow">${categoryLabels[game.primaryCategory]}</p><div class="trait-chips">${traitChips(game)}</div></div><div class="game-heading"><img class="game-logo" src="${gameArt(game.slug, 'icon')}" width="96" height="96" decoding="async" alt="" /><h1>${game.title}</h1></div><p>${game.description}</p></div></div><p class="share-status" data-share-status role="status" aria-live="polite"></p><div class="share-fallback" data-share-fallback hidden><p>Copy this game link manually:</p><div class="share-link-row"><input data-share-link aria-label="Game link" readonly /><button class="primary-button" data-action="copy-share-link">Copy link</button></div><button class="share-fallback-close" data-action="close-share-fallback">Close</button></div><aside class="help-sheet" data-help hidden><button class="close-button" data-action="help" aria-label="Close help">×</button><p class="eyebrow">How to play</p><h2>${game.title}</h2><p>${game.instructions}</p></aside><section class="related" aria-labelledby="recommended-heading"><p class="eyebrow">Curated for this cabinet</p><h2 id="recommended-heading">Recommended next</h2><p class="recommended-copy">Try a close mechanical cousin first, then branch into a useful new challenge.</p><div class="game-rail">${recommended.map(card).join('')}</div></section><integ-comments project-key="pk_games_web_v1_7b4e1a" resource="game:${game.slug}"></integ-comments></section>`);
  setGameActions(false);
  showProgressHint();
  const stage = appRoot.querySelector<HTMLElement>('[data-stage]');
  if (!stage || !gameLoader(slug)) {
    if (stage) stage.innerHTML = '<p class="stage-message">This game is on its way. Pick another cabinet while it arrives.</p>';
    return;
  }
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
    })); armGameStart(slug, stage); stage.append(overlay); setGameActions(true); if (document.hidden) pauseActiveGame(); if (stage.classList.contains('is-immersive')) ensureStageChrome(stage); shell.recordRecent(slug); stage.removeAttribute('aria-busy'); if (!versusActive) attachGamepad(slug, stage); syncVersusButton(slug); };
    const mobileStart = isMobilePlay();
    if (mobileStart) {
      stage.removeAttribute('aria-busy');
      stage.innerHTML = `<div class="start-screen"><img src="${gameArt(slug, 'icon')}" width="96" height="96" alt="" /><h2>${game.title}</h2><p>Play in full screen for the best controls.</p><button class="primary-button" data-action="start-game">Start game</button></div>`;
      pendingStart = async () => { pendingStart = undefined; await enterImmersive(stage); await opened.ready(); if (token !== viewToken || !stage.isConnected) return; stage.innerHTML = ''; mountGame(); };
    } else {
      await opened.ready();
      if (token !== viewToken || !stage.isConnected) return;
      mountGame();
    }
  } catch (error) {
    console.error(error);
    stage.innerHTML = '<p class="stage-message">This cabinet could not start. Please refresh and try again.</p>';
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
  const games = status.games.map((slug) => findGame(slug)?.title ?? slug).join(tr(', ', '、'));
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
    return `<a class="continue-card" href="${href(`play/${game.slug}/`)}" data-route data-continue-card="${game.slug}" style="--accent:${game.accent}"><img src="${gameArt(game.slug, 'icon')}" width="56" height="56" loading="lazy" decoding="async" alt="" /><span class="continue-text"><strong>${game.title}</strong><small>${escapeHTML(where || tr('Pick up where you stopped', '接着上次玩'))}</small></span><span class="continue-go" aria-hidden="true">▶</span></a>`;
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
    return `<li class="progress-item${asking ? ' is-asking' : ''}" data-progress-item="${summary.slug}"><img src="${gameArt(summary.slug, 'icon')}" width="48" height="48" loading="lazy" decoding="async" alt="" /><div class="progress-text"><strong>${game.title}</strong><small>${escapeHTML([where, played].filter(Boolean).join(' · '))}</small></div><div class="progress-actions"><a class="secondary-button" href="${href(`play/${summary.slug}/`)}" data-route>${tr('Play', '去玩')}</a><button class="secondary-button" data-action="forget" data-slug="${summary.slug}" aria-expanded="${asking}">${tr('Forget', '清除')}</button></div>${asking ? confirm(summary.slug, tr(`Forget ${game.title}? Its levels, scores and saves are removed ${everywhere}. This cannot be undone.`, `清除 ${game.title} 的进度？${everywhere}上的关卡、分数和存档都会删除，无法恢复。`)) : ''}</li>`;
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

function notFound(): string { return '<section class="not-found"><p class="eyebrow">404</p><h1>That cabinet is elsewhere.</h1><a class="primary-button" href="' + href() + '" data-route>Back to arcade</a></section>'; }

async function render(): Promise<void> {
  disposeHero?.(); disposeHero = undefined;
  disarmGameStart?.();
  shareBusy = false; shareHoldUntil = 0;
  paused = false; shell.stopActiveSound(); gamepadPanel?.destroy(); gamepadPanel = undefined; gamepad?.destroy(); gamepad = undefined; controller?.destroy(); controller = undefined; activeSlug = undefined;
  leavingView = true; gameSession?.close(); gameSession = undefined; leavingView = false; // after destroy: a game may save as it goes
  readProgressView(); forgetAsk = undefined; forgetFailed = false;
  void exitImmersive();
  pendingStart = undefined;
  versusActive = versusRequested; versusRequested = false;
  const token = ++viewToken;
  const current = route();
  if (current === '/' || current === '') { applyPageMetadata(); appRoot.innerHTML = home(); const pond = appRoot.querySelector<HTMLElement>('[data-hero-pond]'); if (pond) disposeHero = mountHomePond(pond); void hydrateLeaderboard(); if (appRoot.querySelector('[data-progress-hint]')) sync.hintShown(); nameUnits(); }
  else if (current.startsWith('/play/')) { const slug = decodeURIComponent(current.slice('/play/'.length)); applyPageMetadata(findGame(slug)); await gamePage(slug, token); }
  else { applyPageMetadata(); appRoot.innerHTML = layout(notFound()); }
  showUpdatePrompt();
}

document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-route], [data-action], [data-filter]') : null;
  if (!target) return;
  if (target.hasAttribute('data-route')) {
    event.preventDefault();
    const destination = new URL((target as HTMLAnchorElement).href);
    navigate(`${destination.pathname.replace(import.meta.env.BASE_URL.replace(/\/$/, ''), '')}${destination.search}`);
    return;
  }
  const action = target.dataset.action;
  if (action === 'retry-leaderboard') void hydrateLeaderboard();
  if (action === 'mute') {
    shell.setMuted(!shell.getMuted());
    target.textContent = shell.getMuted() ? '◌' : '♪';
    target.setAttribute('aria-pressed', String(shell.getMuted()));
    target.setAttribute('aria-label', shell.getMuted() ? 'Enable sound' : 'Mute sound');
  }
  if (action === 'update' && !activeSlug && updateReady) void updateSW(true);
  if (action === 'login') login();
  // Signing out: what has not reached the account yet is sent first (briefly); it stays on the device either way.
  if (action === 'logout') { void sync.flushAll(1500).then(() => logout()).catch(() => undefined).then(() => { sync.setUser(undefined); return render(); }); }
  if (action === 'hint-dismiss') { sync.hintShown(); target.closest('[data-progress-hint]')?.remove(); }
  if (action === 'forget' || action === 'forget-all') { forgetAsk = action === 'forget-all' ? '*' : target.dataset.slug; forgetFailed = false; paintProgressPage(); }
  if (action === 'forget-no') { forgetAsk = undefined; forgetFailed = false; paintProgressPage(); }
  if (action === 'forget-yes') void forget(target.dataset.slug ?? '');
  if (action === 'start-game') void pendingStart?.();
  if (action === 'exit-fullscreen') void exitImmersive();
  if (action === 'fullscreen') { const stage = appRoot.querySelector<HTMLElement>('[data-stage]'); if (stage) { if (pendingStart) void pendingStart(); else void enterImmersive(stage); } }
  if (action === 'gamepad') gamepadPanel?.toggle();
  if (action === 'versus') { versusRequested = !versusActive; void render(); }
  if (action === 'gamepad-home') void connectGamepadOnce().then((text) => { const status = appRoot.querySelector('[data-pad-home-status]'); if (status) status.textContent = text; });
  if (action === 'share') shareCurrentGame('bar');
  if (action === 'copy-share-link') void copyDisplayedShareLink();
  if (action === 'close-share-fallback') hideManualShare();
  if (action === 'pause') pauseActiveGame();
  if (action === 'resume' && !document.hidden) { controller?.resume(); togglePause(false); restoreFullscreenAfterShare(); }
  if (action === 'restart' && controller) { controller.restart(); const stage = appRoot.querySelector<HTMLElement>('[data-stage]'); stage?.dispatchEvent(new Event('integ:clear-controls')); togglePause(false); if (stage && activeSlug) armGameStart(activeSlug, stage); }
  if (action === 'help') { const help = appRoot.querySelector<HTMLElement>('[data-help]'); if (help) help.hidden = !help.hidden; }
  const filter = target.dataset.filter;
  if (filter) navigate(filter === 'all' ? '' : `?category=${filter}`);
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
    const control = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-stage-share]') : null;
    if (!control) { if (starts) stageSharePress = false; return; }
    if (starts) stageSharePress = true;
    if (ends && !stageSharePress) return;
    event.stopImmediatePropagation();
    if (type === 'keydown' && (event as KeyboardEvent).key === 'Escape') hideManualShare();
    if (type !== 'click') return;
    const actor = (event.target as Element).closest<HTMLElement>('[data-action]');
    const action = actor?.dataset.action;
    if (action === 'share') { shareCurrentGame('stage'); actor?.blur(); }
    if (action === 'copy-share-link') void copyDisplayedShareLink();
    if (action === 'close-share-fallback') hideManualShare();
  }, true);
}
const pauseActiveGame = () => { if (controller) { if (!paused) controller.pause(); shell.stopActiveSound(); togglePause(true); } };
appRoot.addEventListener('integ:pause-request', pauseActiveGame);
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
      const pill = appRoot.querySelector<HTMLElement>('[data-action=gamepad]');
      const summary = gamepadSummary(state);
      if (pill) { pill.hidden = !summary.show || !showsController(slug); pill.classList.toggle('is-on', summary.ready); }
      const label = appRoot.querySelector('[data-pad-pill]');
      if (label && label.textContent !== summary.pill) label.textContent = summary.pill;
      gamepadPanel?.refresh(state);
    }
  });
  gamepad = bridge;
  gamepadPanel?.destroy();
  gamepadPanel = createGamepadPanel(appRoot.querySelector('.play-page') ?? stage, { slug, bridge, storage });
}

function toggleShellPause() { if (paused) { if (!document.hidden) { controller?.resume(); togglePause(false); } } else pauseActiveGame(); }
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
    immersiveStage.insertAdjacentHTML('beforeend', '<div class="share-fallback stage-share-panel" data-stage-share data-share-fallback role="dialog" aria-label="Copy this game link" hidden><p>Copy this game link manually:</p><div class="share-link-row"><input data-share-link aria-label="Game link" readonly /><button type="button" class="primary-button" data-action="copy-share-link">Copy link</button></div><p class="stage-share-note" data-share-note role="status" aria-live="polite"></p><button type="button" class="share-fallback-close" data-action="close-share-fallback">Close</button></div>');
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

const manualShareHint = 'Select the link and copy it manually.';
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
  if (note) note.textContent = manualShareHint;
  else setShareStatus(manualShareHint);
}

async function copyDisplayedShareLink(): Promise<void> {
  const input = shareFallbackElement()?.querySelector<HTMLInputElement>('[data-share-link]');
  if (!input) return;
  if (await copyLink(input.value)) { hideManualShare(); setShareStatus('Game link copied.'); }
  else { input.focus(); input.select(); if (!immersiveStage) setShareStatus(manualShareHint); }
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
  const data = sharePayload(game, { language: navigator.language, search: location.search });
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
    if (outcome === 'native') setShareStatus('Game shared.');
    else if (outcome === 'copy') setShareStatus(data.kind === 'room' ? 'Room link copied.' : 'Game link copied.');
    else showManualShare(data.url);
  }).finally(() => { if (shareStartedAt !== started) return; shareBusy = false; shareHoldUntil = performance.now() + 1500; });
}
function filterGames(query: string) {
  const normalized = query.trim().toLowerCase();
  const cards = [...appRoot.querySelectorAll<HTMLElement>('[data-game-card]')];
  const visible = cards.filter((item) => item.dataset.title?.includes(normalized));
  cards.forEach((item) => { item.hidden = !visible.includes(item); });
  const category = selectedCategory();
  const label = category ? categoryLabels[category] : 'All games';
  const result = appRoot.querySelector<HTMLElement>('[data-results]');
  if (result) result.textContent = resultMessage(visible.length, label);
  const empty = appRoot.querySelector<HTMLElement>('[data-empty]');
  if (empty) empty.hidden = visible.length !== 0;
}

function showUpdatePrompt() {
  if (!updateReady || activeSlug || appRoot.querySelector('[data-action=update]')) return;
  const notice = document.createElement('p'); notice.setAttribute('role', 'status');
  notice.innerHTML = 'A new version is ready. <button class="secondary-button" data-action="update">Update now</button>';
  appRoot.querySelector('main')?.prepend(notice);
}
const updateSW = registerSW({ immediate: true, onNeedRefresh() { updateReady = true; document.documentElement.dataset.updateReady = 'true'; showUpdatePrompt(); } });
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
