import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE_ORIGIN = 'https://games.integ.life';
const SOCIAL_META_PATTERN = /<!-- social-meta:start -->[\s\S]*?<!-- social-meta:end -->/;
const STATIC_FALLBACK_PATTERN = /<!-- static-fallback:start -->[\s\S]*?<!-- static-fallback:end -->/;
const GAMES_LIST_MARKER = '<!-- games-list -->';
const catalogRows = JSON.parse(readFileSync(new URL('../src/core/catalog-data.json', import.meta.url), 'utf8'));
const repoRoot = fileURLToPath(new URL('..', import.meta.url));

// Copies of app data the build script cannot import from TypeScript; tests/share-pages.test.ts keeps them in sync.
/** `featuredSlugs` in src/core/catalog.ts: the games the arcade home lists, in display order. */
export const FEATURED_SLUGS = ['shove-pond', 'tide-bell', 'frost-glide', 'pebble-putt', 'plus-pals', 'midnight-kitchen', 'lantern-works', 'ant-raid', 'ashfall', 'pelican-bike', 'tank-brawl-opus', 'arena', 'block-drop', 'fruit-merge', 'merge-2048', 'capital-quiz', 'tank-clash', 'pad-pals'];
/** `categoryInfo` labels in src/core/catalog.ts. */
export const CATEGORY_LABELS = { 'puzzle-strategy': 'Puzzle & Strategy', 'match-build': 'Match & Build', 'quick-reflex': 'Quick Reflex', 'action-adventure': 'Action & Adventure' };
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
  'shove-pond': { mode: BOTH, text: 'Two to four players. Play online: open a room and share the link. Or use Pass &amp; play: 2-4 friends take turns planning on one phone. Bots fill the pond up to four frogs. Alone, play the Bot Ladder or the Pond Puzzles.' },
  'tank-clash': { mode: BOTH, text: 'One or two players on one computer or device. Co-op Defense or Versus Duel (first to 5 rounds), each with 1 player and an AI ally, solo, or 2 players. Player 1 uses WASD, player 2 the arrow keys; two gamepads and touch controls also work.' },
  'tank-brawl-opus': { mode: BOTH, text: 'One or two players on one device: Versus, co-op waves, or the 12-stop Solo Tour. One player plays against a bot ladder. Player 1 uses WASD, player 2 the arrow keys; controllers and touch also work.' },
  'pad-pals': { mode: BOTH, text: 'Made for one child with a game controller. The two-player Tug of War takes a second controller, or the arrow keys.' }
};

const escapeAttribute = (value) => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const escapeText = (value) => value.replace(/[&<>]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]);
const minutes = (seconds) => (seconds % 60 === 0 ? `${seconds / 60} minutes` : `${Math.floor(seconds / 60)} and a half minutes`);
const bySlug = new Map(catalogRows.map((row) => [row[0], row]));

/** Who can play, said the way the game's code does it. Returns schema.org playMode plus a sentence of HTML. */
export function playersOf(slug) {
  if (OWN_MULTIPLAYER[slug]) return OWN_MULTIPLAYER[slug];
  const rule = VERSUS_RULES[slug];
  if (!rule) return { mode: 'SinglePlayer', text: 'Single player.' };
  const [finish, rank, seconds] = rule;
  const winner = finish === 'race'
    ? `the first to finish wins (${minutes(seconds)} at most)`
    : rank === 'progress' ? `whoever gets further in ${minutes(seconds)} wins` : `the higher score after ${minutes(seconds)} wins`;
  return {
    mode: BOTH,
    text: `Single player, or two players on one computer: the Two players button splits the screen (player 1: WASD or controller 1; player 2: arrow keys or controller 2) and ${winner}.`
  };
}

function socialMetadata({ slug, title, description }) {
  const pageTitle = `${title} · Integ Games`;
  const url = `${SITE_ORIGIN}/play/${slug}/`;
  const image = `${SITE_ORIGIN}/game-art/${slug}-og.jpg`;
  return `<!-- social-meta:start -->
    <meta name="description" content="${escapeAttribute(description)}" />
    <link rel="canonical" href="${url}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Integ Games" />
    <meta property="og:title" content="${escapeAttribute(pageTitle)}" />
    <meta property="og:description" content="${escapeAttribute(description)}" />
    <meta property="og:url" content="${url}" />
    <meta property="og:image" content="${image}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="${escapeAttribute(`${title} gameplay screenshot`)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeAttribute(pageTitle)}" />
    <meta name="twitter:description" content="${escapeAttribute(description)}" />
    <meta name="twitter:image" content="${image}" />
    ${videoGameJsonLd(slug)}
    <!-- social-meta:end -->`;
}

/** schema.org VideoGame for one /play/ page; `<` is escaped so the JSON cannot close the script element. */
export function videoGameJsonLd(slug) {
  const [, title, , description, instructions, , mechanic, primaryCategory] = bySlug.get(slug);
  const data = {
    '@context': 'https://schema.org',
    '@type': 'VideoGame',
    name: title,
    description,
    url: `${SITE_ORIGIN}/play/${slug}/`,
    image: `${SITE_ORIGIN}/game-art/${slug}-og.jpg`,
    genre: [CATEGORY_LABELS[primaryCategory], mechanic],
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
  for (const row of catalogRows) {
    const [slug, title, , description] = row;
    const page = shell
      .replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeAttribute(`${title} · Integ Games`)}</title>`)
      .replace(SOCIAL_META_PATTERN, socialMetadata({ slug, title, description }))
      .replace(STATIC_FALLBACK_PATTERN, playFallback(slug));
    const directory = join(output, 'play', slug);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, 'index.html'), page);
  }
  writeSitemap(output);
  writeFileSync(join(output, 'llms.txt'), llmsText());
  return catalogRows.length;
}

/** Date (YYYY-MM-DD) of the last commit touching these paths; the build date if git history is unavailable. */
function lastModified(paths) {
  try {
    const date = execFileSync('git', ['log', '-1', '--format=%cs', '--', ...paths], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  } catch { /* not a git checkout */ }
  return new Date().toISOString().slice(0, 10);
}

// sitemap.xml: the hub plus every /play/<slug>/ share page (robots.txt in public/ points here).
export function writeSitemap(output) {
  const entries = [
    [`${SITE_ORIGIN}/`, lastModified(['index.html', 'src/main.ts', 'src/core/catalog-data.json'])],
    ...catalogRows.map(([slug]) => [`${SITE_ORIGIN}/play/${slug}/`, lastModified([`src/games/${slug}`])])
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
