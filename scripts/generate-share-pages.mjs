import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE_ORIGIN = 'https://games.integ.life';
const SOCIAL_META_PATTERN = /<!-- social-meta:start -->[\s\S]*?<!-- social-meta:end -->/;
const STATIC_FALLBACK_PATTERN = /<!-- static-fallback:start -->[\s\S]*?<!-- static-fallback:end -->/;
const GAMES_LIST_MARKER = '<!-- games-list -->';
const catalogRows = JSON.parse(readFileSync(new URL('../src/core/catalog-data.json', import.meta.url), 'utf8'));
/** Search titles and descriptions, English and Chinese, one line per game ('/' is the home page). */
const seo = JSON.parse(readFileSync(new URL('../src/core/seo-data.json', import.meta.url), 'utf8'));
const repoRoot = fileURLToPath(new URL('..', import.meta.url));

// Copies of app data the build script cannot import from TypeScript; tests/share-pages.test.ts keeps them in sync.
/** `featuredSlugs` in src/core/catalog.ts: the games the arcade home lists, in display order. */
export const FEATURED_SLUGS = ['shove-pond', 'tide-bell', 'frost-glide', 'pebble-putt', 'plus-pals', 'midnight-kitchen', 'lantern-works', 'ant-raid', 'ashfall', 'pelican-bike', 'tank-brawl-opus', 'arena', 'block-drop', 'fruit-merge', 'merge-2048', 'capital-quiz', 'tank-clash', 'pad-pals'];
/** `categoryInfo` labels in src/core/catalog.ts. */
export const CATEGORY_LABELS = { 'puzzle-strategy': 'Puzzle & Strategy', 'match-build': 'Match & Build', 'quick-reflex': 'Quick Reflex', 'action-adventure': 'Action & Adventure' };
/** The same labels in Chinese (`categoryInfoZh` there). */
export const CATEGORY_LABELS_ZH = { 'puzzle-strategy': '解谜与策略', 'match-build': '消除与搭建', 'quick-reflex': '手速反应', 'action-adventure': '动作与冒险' };
/** `versusRules` in src/games/_shared/versus.ts: [finish, rank, seconds] for games with the split-screen Two players mode. */
export const VERSUS_RULES = {
  arena: ['timed', 'score', 120], 'block-drop': ['timed', 'score', 120], breakout: ['timed', 'score', 120], bubble: ['timed', 'score', 120], flap: ['timed', 'score', 120],
  'fruit-merge': ['timed', 'score', 120], 'hex-puzzle': ['timed', 'score', 120], invaders: ['timed', 'score', 120], snake: ['timed', 'score', 120], stack: ['timed', 'score', 120],
  drive: ['timed', 'progress', 120], runner: ['timed', 'progress', 120], knife: ['timed', 'progress', 120],
  'merge-2048': ['timed', 'score', 180], 'capital-quiz': ['timed', 'score', 180],
  memory: ['race', 'score', 300], mines: ['race', 'score', 300], solitaire: ['race', 'score', 600], sudoku: ['race', 'score', 600], 'word-grid': ['race', 'score', 300], platformer: ['race', 'score', 300],
  'pelican-bike': ['timed', 'score', 150]
};
const BOTH = ['SinglePlayer', 'MultiPlayer'];
/** Games with their own multiplayer modes (from each game's menus and instructions). */
const OWN_MULTIPLAYER = {
  'shove-pond': { mode: BOTH, text: 'Two to four players. Play online: open a room and share the link. Or use Pass &amp; play: 2-4 friends take turns planning on one phone. Bots fill the pond up to four frogs. Alone, play the Bot Ladder or the Pond Puzzles.', zh: '2 到 4 人。可以联机：开一个房间，把链接发给朋友；也可以 2-4 人轮流用同一台手机。人不够时由机器人补满四只青蛙。一个人可以打机器人天梯或池塘谜题。' },
  'tank-clash': { mode: BOTH, text: 'One or two players on one computer or device. Co-op Defense or Versus Duel (first to 5 rounds), each with 1 player and an AI ally, solo, or 2 players. Player 1 uses WASD, player 2 the arrow keys; two gamepads and touch controls also work.', zh: '一台设备，一人或两人。合作守卫或对决（先赢 5 局），可以单人加 AI 队友、独自一人或双人。玩家一用 WASD，玩家二用方向键；也支持两个手柄和触屏。' },
  'tank-brawl-opus': { mode: BOTH, text: 'One or two players on one device: Versus, co-op waves, or the 12-stop Solo Tour. One player plays against a bot ladder. Player 1 uses WASD, player 2 the arrow keys; controllers and touch also work.', zh: '一台设备，一人或两人：对战、合作闯波次，或 12 站单人巡回赛。一个人可以打机器人天梯。玩家一用 WASD，玩家二用方向键；手柄和触屏也能玩。' },
  'pad-pals': { mode: BOTH, text: 'Made for one child with a game controller. The two-player Tug of War takes a second controller, or the arrow keys.', zh: '主要给一个孩子配一个手柄玩。双人拔河需要第二个手柄，或者用方向键。' },
  'plus-pals': { mode: BOTH, text: 'One child, or two players on one device: a race with a board each, or taking turns on one board. One player can also race a robot.', zh: '一个孩子就能玩；两个人可以在同一台设备上一人一块板比快，或在同一块板上轮流走。也可以和机器人比。' },
  'pebble-putt': { mode: BOTH, text: 'Single player, or two to four players taking turns on one device with a shared scorecard.', zh: '可以一个人玩，也可以 2-4 人轮流用同一台设备，共用一张记分卡。' }
};

const escapeAttribute = (value) => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const escapeText = (value) => value.replace(/[&<>]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]);
const minutes = (seconds) => (seconds % 60 === 0 ? `${seconds / 60} minutes` : `${Math.floor(seconds / 60)} and a half minutes`);
const bySlug = new Map(catalogRows.map((row) => [row[0], row]));

/** Who can play, said the way the game's code does it. Returns schema.org playMode plus a sentence of HTML. */
export function playersOf(slug) {
  if (OWN_MULTIPLAYER[slug]) return OWN_MULTIPLAYER[slug];
  const rule = VERSUS_RULES[slug];
  if (!rule) return { mode: 'SinglePlayer', text: 'Single player.', zh: '单人游戏。' };
  const [finish, rank, seconds] = rule;
  const winner = finish === 'race'
    ? `the first to finish wins (${minutes(seconds)} at most)`
    : rank === 'progress' ? `whoever gets further in ${minutes(seconds)} wins` : `the higher score after ${minutes(seconds)} wins`;
  const time = seconds % 60 === 0 ? `${seconds / 60} 分钟` : `${Math.floor(seconds / 60)} 分半`;
  const winnerZh = finish === 'race' ? `先完成的人赢（最多 ${time}）` : rank === 'progress' ? `${time}内走得更远的人赢` : `${time}后分数高的人赢`;
  return {
    mode: BOTH,
    zh: `可以一个人玩，也可以两个人用一台电脑：点“双人”按钮分屏（玩家一用 WASD 或手柄 1，玩家二用方向键或手柄 2），${winnerZh}。`,
    text: `Single player, or two players on one computer: the Two players button splits the screen (player 1: WASD or controller 1; player 2: arrow keys or controller 2) and ${winner}.`
  };
}

/** hreflang links: each page and its Chinese version name each other. */
const alternates = (path) => `<link rel="alternate" hreflang="en" href="${SITE_ORIGIN}${path}" />
    <link rel="alternate" hreflang="zh" href="${SITE_ORIGIN}/zh${path}" />
    <link rel="alternate" hreflang="x-default" href="${SITE_ORIGIN}${path}" />`;
const pageTitleOf = (key, zh) => `${zh ? seo[key].zhTitle : seo[key].title} | Integ Games`;

function socialMetadata(slug, zh = false) {
  const title = zh ? bySlug.get(slug)[10].title : bySlug.get(slug)[1];
  const description = zh ? seo[slug].zhDescription : seo[slug].description;
  const pageTitle = pageTitleOf(slug, zh);
  const path = `/play/${slug}/`;
  const url = `${SITE_ORIGIN}${zh ? '/zh' : ''}${path}`;
  const image = `${SITE_ORIGIN}/game-art/${slug}-og.jpg`;
  return `<!-- social-meta:start -->
    <meta name="description" content="${escapeAttribute(description)}" />
    <link rel="canonical" href="${url}" />
    ${alternates(path)}
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Integ Games" />
    <meta property="og:title" content="${escapeAttribute(pageTitle)}" />
    <meta property="og:description" content="${escapeAttribute(description)}" />
    <meta property="og:url" content="${url}" />
    <meta property="og:image" content="${image}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="${escapeAttribute(zh ? `${title} 游戏截图` : `${title} gameplay screenshot`)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeAttribute(pageTitle)}" />
    <meta name="twitter:description" content="${escapeAttribute(description)}" />
    <meta name="twitter:image" content="${image}" />
    ${videoGameJsonLd(slug, zh)}
    <!-- social-meta:end -->`;
}

/** schema.org VideoGame for one /play/ page; `<` is escaped so the JSON cannot close the script element. */
export function videoGameJsonLd(slug, zh = false) {
  const row = bySlug.get(slug), primaryCategory = row[7];
  const { title, instructions, mechanic } = zh ? row[10] : { title: row[1], instructions: row[4], mechanic: row[6] };
  const data = {
    '@context': 'https://schema.org',
    '@type': 'VideoGame',
    name: title,
    alternateName: zh ? row[1] : row[10].title,
    description: zh ? seo[slug].zhDescription : seo[slug].description,
    inLanguage: zh ? 'zh-CN' : 'en',
    url: `${SITE_ORIGIN}${zh ? '/zh' : ''}/play/${slug}/`,
    image: `${SITE_ORIGIN}/game-art/${slug}-og.jpg`,
    genre: [(zh ? CATEGORY_LABELS_ZH : CATEGORY_LABELS)[primaryCategory], mechanic],
    gamePlatform: 'Web browser',
    applicationCategory: 'Game',
    operatingSystem: 'Any',
    playMode: playersOf(slug).mode,
    gameTip: instructions,
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    isPartOf: { '@type': 'WebSite', name: 'Integ Games', url: `${SITE_ORIGIN}/` },
    publisher: { '@type': 'Organization', name: 'Integ Life', url: 'https://integ.life/' }
  };
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

const gameLink = (slug) => {
  const [, title, , description] = bySlug.get(slug);
  return `<li><a href="/play/${slug}/">${escapeText(title)}</a> — ${escapeText(description)}</li>`;
};

/** The crawlable content of one /play/<slug>/ page: the app replaces it on first render, like the home fallback. */
export function playFallback(slug) {
  const [, title, , description, instructions, , mechanic, primaryCategory, traits, recommendations] = bySlug.get(slug);
  const category = CATEGORY_LABELS[primaryCategory];
  return `<!-- static-fallback:start -->
      <main data-static-fallback>
      <nav aria-label="Breadcrumb"><a href="/">All games</a> / ${escapeText(category)} / ${escapeText(title)}</nav>
      <h1>${escapeText(title)}</h1>
      <p>${escapeText(description)}</p>
      <p>${escapeText(category)} · ${escapeText(mechanic)} · ${traits.map(escapeText).join(' · ')}. Free to play in the browser on phones, tablets and computers.</p>
      <h2>How to play</h2>
      <p>${escapeText(instructions)}</p>
      <h2>Players</h2>
      <p>${playersOf(slug).text}</p>
      <h2>Recommended next</h2>
      <ul>
        ${recommendations.filter((next) => bySlug.has(next)).map(gameLink).join('\n        ')}
      </ul>
      <p><a href="/">See all games on Integ Games</a></p>
      </main>
      <!-- static-fallback:end -->`;
}

const gameLinkZh = (slug) => {
  const { title, description } = bySlug.get(slug)[10];
  return `<li><a href="/zh/play/${slug}/">${escapeText(title)}</a>（${escapeText(bySlug.get(slug)[1])}）：${escapeText(description)}</li>`;
};

/** The same block for /zh/play/<slug>/, from the catalog's Chinese text. */
export function playFallbackZh(slug) {
  const row = bySlug.get(slug), category = CATEGORY_LABELS_ZH[row[7]];
  const { title, description, instructions, mechanic, traits } = row[10];
  return `<!-- static-fallback:start -->
      <main data-static-fallback>
      <nav aria-label="当前位置"><a href="/zh/">全部游戏</a> / ${escapeText(category)} / ${escapeText(title)}</nav>
      <h1>${escapeText(title)}</h1>
      <p>${escapeText(description)}</p>
      <p>英文名 ${escapeText(row[1])}。${escapeText(category)} · ${escapeText(mechanic)} · ${traits.map(escapeText).join(' · ')}。手机、平板、电脑打开浏览器就能免费玩。</p>
      <h2>玩法</h2>
      <p>${escapeText(instructions)}</p>
      <h2>人数</h2>
      <p>${playersOf(slug).zh}</p>
      <h2>接着玩</h2>
      <ul>
        ${row[9].filter((next) => bySlug.has(next)).map(gameLinkZh).join('\n        ')}
      </ul>
      <p><a href="/zh/">看 Integ Games 的全部游戏</a></p>
      <p><a href="/play/${slug}/" hreflang="en">English</a></p>
      </main>
      <!-- static-fallback:end -->`;
}

/** /zh/: the Chinese home page. */
function homeZh(built) {
  const { zhDescription } = seo['/'], title = pageTitleOf('/', true);
  const head = built.match(SOCIAL_META_PATTERN)[0]
    .replace(/(name="description" content=")[^"]*/, `$1${escapeAttribute(zhDescription)}`)
    .replace(/((?:og|twitter):title" content=")[^"]*/g, `$1${escapeAttribute(title)}`)
    .replace(/((?:og|twitter):description" content=")[^"]*/g, `$1${escapeAttribute(zhDescription)}`)
    .replace(/(rel="canonical" href=")[^"]*/, `$1${SITE_ORIGIN}/zh/`)
    .replace(/(property="og:url" content=")[^"]*/, `$1${SITE_ORIGIN}/zh/`);
  const body = `<!-- static-fallback:start -->
      <main data-static-fallback>
      <h1>Integ Games 网页小游戏</h1>
      <p>${escapeText(zhDescription)}</p>
      <h2>游戏</h2>
      <ul>
        ${FEATURED_SLUGS.map(gameLinkZh).join('\n        ')}
      </ul>
      <p><a href="/" hreflang="en">English</a></p>
      </main>
      <!-- static-fallback:end -->`;
  return zhShell(built).replace(/<title>[\s\S]*?<\/title>/, () => `<title>${escapeText(title)}</title>`).replace(SOCIAL_META_PATTERN, () => head).replace(STATIC_FALLBACK_PATTERN, () => body);
}
const zhShell = (html) => html.replace('<html lang="en">', '<html lang="zh-CN">');

function homeGamesList() {
  return `<h2>Games</h2>
      <ul>
        ${FEATURED_SLUGS.map(gameLink).join('\n        ')}
      </ul>`;
}

export function generateSharePages(outputDirectory) {
  const output = resolve(outputDirectory);
  const built = readFileSync(join(output, 'index.html'), 'utf8');
  if (!SOCIAL_META_PATTERN.test(built)) throw new Error('Built index.html is missing the social metadata markers');
  if (!STATIC_FALLBACK_PATTERN.test(built) || !built.includes(GAMES_LIST_MARKER)) throw new Error('Built index.html is missing the static fallback markers');
  const shell = built.replace(GAMES_LIST_MARKER, homeGamesList());
  writeFileSync(join(output, 'index.html'), shell);
  mkdirSync(join(output, 'zh'), { recursive: true });
  writeFileSync(join(output, 'zh', 'index.html'), homeZh(shell));
  for (const row of catalogRows) {
    const [slug] = row;
    for (const zh of [false, true]) {
      const page = (zh ? zhShell(shell) : shell)
        .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${escapeText(pageTitleOf(slug, zh))}</title>`)
        .replace(SOCIAL_META_PATTERN, () => socialMetadata(slug, zh))
        .replace(STATIC_FALLBACK_PATTERN, () => (zh ? playFallbackZh(slug) : playFallback(slug)));
      const directory = join(output, ...(zh ? ['zh'] : []), 'play', slug);
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, 'index.html'), page);
    }
  }
  writeSitemap(output);
  writeFileSync(join(output, 'llms.txt'), llmsText());
  return catalogRows.length;
}

/**
 * Date (YYYY-MM-DD) of the last commit touching these paths; the build date if git history is unavailable. With
 * `line` (a regex), only commits that changed a matching line count: a game's own row in a shared data file.
 */
function lastModified(paths, line) {
  try {
    const date = execFileSync('git', ['log', '-1', '--format=%cs', ...(line ? [`-G${line}`] : []), '--', ...paths], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  } catch { /* not a git checkout */ }
  return new Date().toISOString().slice(0, 10);
}

// sitemap.xml: the hub plus every /play/<slug>/ share page (robots.txt in public/ points here).
export function writeSitemap(output) {
  const home = lastModified(['index.html', 'src/main.ts', 'src/core/catalog-data.json', 'src/core/seo-data.json']);
  // The page's words live in the shared data files, so an edited title or description must move the date too.
  const games = catalogRows.map(([slug]) => [slug, [lastModified([`src/games/${slug}`]), lastModified(['src/core/catalog-data.json', 'src/core/seo-data.json'], `^ *\\[?"${slug}"[,:]`)].sort().at(-1)]);
  const entries = [
    [`${SITE_ORIGIN}/`, home],
    [`${SITE_ORIGIN}/zh/`, home],
    ...games.map(([slug, date]) => [`${SITE_ORIGIN}/play/${slug}/`, date]),
    ...games.map(([slug, date]) => [`${SITE_ORIGIN}/zh/play/${slug}/`, date])
  ];
  const body = entries.map(([url, date]) => `  <url><loc>${escapeAttribute(url)}</loc><lastmod>${date}</lastmod></url>`).join('\n');
  writeFileSync(
    join(output, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`,
  );
}

/** llms.txt: a plain summary of the site for AI readers, from the same catalog the pages use. */
export function llmsText() {
  const line = (slug) => {
    const [, title, , description] = bySlug.get(slug);
    return `- [${title}](${SITE_ORIGIN}/play/${slug}/): ${description}`;
  };
  const others = catalogRows.map(([slug]) => slug).filter((slug) => !FEATURED_SLUGS.includes(slug));
  return `# Integ Games

> Integ Games (${SITE_ORIGIN}/) is a small arcade of original browser games made for any screen. Each one explains itself in ten seconds. They are free.

Integ Games is made by Integ Life (https://integ.life/). Games run in the browser on phones, tablets and computers. Each game page says how to play and how many can play. Many games also have a split-screen Two players mode on a computer, and Shove Pond has online rooms.

## Games

${FEATURED_SLUGS.map(line).join('\n')}

## More games (direct links)

${others.map(line).join('\n')}

## 中文页面

${[...FEATURED_SLUGS, ...others].map((slug) => `- [${bySlug.get(slug)[10].title}](${SITE_ORIGIN}/zh/play/${slug}/)：${seo[slug].zhDescription}`).join('\n')}

## Elsewhere at Integ Life

- [Integ Life](https://integ.life/): all Integ Life sites
- [Integ Lab](https://lab.integ.life/): small web toys, puzzles, visual essays and tools, still being tried out
`;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const outputDirectory = process.argv[2] ?? 'dist';
  const count = generateSharePages(outputDirectory);
  console.log(`Generated ${count} game pages, sitemap.xml and llms.txt in ${resolve(outputDirectory)}`);
}
