import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import catalogRows from '../src/core/catalog-data.json';

const output = mkdtempSync(join(tmpdir(), 'integ-games-share-pages-'));
cpSync(resolve('index.html'), join(output, 'index.html'));
execFileSync(process.execPath, [resolve('scripts/generate-share-pages.mjs'), output]);

afterAll(() => rmSync(output, { recursive: true, force: true }));

describe('static social preview pages', () => {
  it('generates one crawlable page per catalog game', () => {
    expect(catalogRows).toHaveLength(33);
    for (const [rawSlug] of catalogRows) {
      const slug = String(rawSlug);
      expect(readFileSync(join(output, 'play', slug, 'index.html'), 'utf8')).toContain(`https://games.integ.life/play/${slug}/`);
    }
  });

  it('renders game-specific Open Graph and Twitter metadata', () => {
    const page = readFileSync(join(output, 'play', 'arena', 'index.html'), 'utf8');
    expect(page).toContain('<title>Pocket Survivor · Integ Games</title>');
    expect(page).toContain('<meta property="og:title" content="Pocket Survivor · Integ Games" />');
    expect(page).toContain('<meta property="og:image" content="https://games.integ.life/game-art/arena-og.jpg" />');
    expect(page).toContain('<meta property="og:image:width" content="1200" />');
    expect(page).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(page).toContain('<link rel="canonical" href="https://games.integ.life/play/arena/" />');
  });
});

describe('static content of each game page', () => {
  const page = (slug: string) => readFileSync(join(output, 'play', slug, 'index.html'), 'utf8');
  const fallback = (html: string) => html.match(/<!-- static-fallback:start -->[\s\S]*?<!-- static-fallback:end -->/)?.[0] ?? '';

  it('gives every game page its own single H1, how-to-play text, players line and VideoGame JSON-LD', () => {
    for (const row of catalogRows) {
      const [slug, title, , , instructions] = row as unknown as string[];
      const html = page(slug);
      const block = fallback(html);
      expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
      expect(block).toContain(`<h1>${title.replace(/&/g, '&amp;')}</h1>`);
      expect(block).toContain('<h2>How to play</h2>');
      expect(block).toContain(instructions.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));
      expect(block).toContain('<h2>Players</h2>');
      expect(block).toContain('<a href="/">See all games on Integ Games</a>');
      expect(block).not.toContain('Stress-relief toys');
      const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
      expect(ld).not.toBeNull();
      const data = JSON.parse(ld![1]);
      expect(data['@type']).toBe('VideoGame');
      expect(data.name).toBe(title);
      expect(data.url).toBe(`https://games.integ.life/play/${slug}/`);
    }
  });

  it('says who can play from the game code', () => {
    expect(fallback(page('mines'))).toContain('Two players button');
    expect(fallback(page('midnight-kitchen'))).toContain('Single player.');
    expect(fallback(page('shove-pond'))).toContain('Play online');
  });

  it('gives the home page exactly one H1 and the listed games', () => {
    const home = readFileSync(join(output, 'index.html'), 'utf8');
    expect(home.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(home).toContain('<a href="/play/shove-pond/">Shove Pond</a>');
    expect(home).toContain('Stress-relief toys');
    expect(home).not.toContain('<!-- games-list -->');
  });

  it('writes a sitemap with lastmod and an llms.txt', () => {
    const sitemap = readFileSync(join(output, 'sitemap.xml'), 'utf8');
    expect(sitemap.match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/g)).toHaveLength(catalogRows.length + 1);
    const llms = readFileSync(join(output, 'llms.txt'), 'utf8');
    expect(llms).toContain('# Integ Games');
    expect(llms).toContain('https://games.integ.life/play/tide-bell/');
  });
});

describe('build-script copies of app data stay in sync', () => {
  it('matches featured games, category labels and versus rules', async () => {
    // The script reads files next to itself, so load it in plain Node rather than under jsdom.
    const generator = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
      "const m = await import(process.env.GENERATOR); console.log(JSON.stringify({ FEATURED_SLUGS: m.FEATURED_SLUGS, CATEGORY_LABELS: m.CATEGORY_LABELS, VERSUS_RULES: m.VERSUS_RULES }));",
    ], { encoding: 'utf8', env: { ...process.env, GENERATOR: pathToFileURL(resolve('scripts/generate-share-pages.mjs')).href } }));
    const { featuredSlugs, categoryLabels } = await import('../src/core/catalog');
    const { versusRules } = await import('../src/games/_shared/versus');
    expect(generator.FEATURED_SLUGS).toEqual([...featuredSlugs]);
    expect(generator.CATEGORY_LABELS).toEqual(categoryLabels);
    expect(generator.VERSUS_RULES).toEqual(Object.fromEntries(Object.entries(versusRules).map(([slug, rule]) => [slug, [rule.finish, rule.rank, rule.seconds]])));
  });
});
