import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import catalogRows from '../src/core/catalog-data.json';
import seo from '../src/core/seo-data.json';

const output = mkdtempSync(join(tmpdir(), 'integ-games-share-pages-'));
cpSync(resolve('index.html'), join(output, 'index.html'));
execFileSync(process.execPath, [resolve('scripts/generate-share-pages.mjs'), output]);

afterAll(() => rmSync(output, { recursive: true, force: true }));

describe('static social preview pages', () => {
  it('generates one crawlable page per catalog game', () => {
    expect(catalogRows).toHaveLength(34);
    for (const [rawSlug] of catalogRows) {
      const slug = String(rawSlug);
      expect(readFileSync(join(output, 'play', slug, 'index.html'), 'utf8')).toContain(`https://games.integ.life/play/${slug}/`);
    }
  });

  it('renders game-specific Open Graph and Twitter metadata', () => {
    const page = readFileSync(join(output, 'play', 'arena', 'index.html'), 'utf8');
    expect(page).toContain('<title>Pocket Survivor: Auto-Attack Survival Game | Integ Games</title>');
    expect(page).toContain('<meta property="og:title" content="Pocket Survivor: Auto-Attack Survival Game | Integ Games" />');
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
    expect(fallback(page('plus-pals'))).toContain('race a robot');
    expect(fallback(page('pebble-putt'))).toContain('two to four players');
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
    expect(sitemap.match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/g)).toHaveLength(2 * (catalogRows.length + 1));
    const llms = readFileSync(join(output, 'llms.txt'), 'utf8');
    expect(llms).toContain('# Integ Games');
    expect(llms).toContain('https://games.integ.life/play/tide-bell/');
  });
});

describe('search titles, descriptions and Chinese pages', () => {
  const rows = catalogRows as unknown as [string, string, ...unknown[]][];
  const read = (...path: string[]) => readFileSync(join(output, ...path, 'index.html'), 'utf8');
  const meta = (html: string) => html.match(/name="description" content="([^"]*)"/)?.[1] ?? '';

  it('gives every page its own title and description, starting with the name of the game', () => {
    expect(Object.keys(seo).sort()).toEqual(['/', ...rows.map(([slug]) => slug)].sort());
    const entries = Object.values(seo);
    for (const key of ['title', 'description', 'zhTitle', 'zhDescription'] as const) expect(new Set(entries.map((entry) => entry[key])).size).toBe(entries.length);
    for (const row of rows) {
      const entry = seo[row[0] as keyof typeof seo], zh = row[10] as unknown as { title: string };
      expect(entry.title.startsWith(`${row[1]}: `), row[0]).toBe(true);
      expect(entry.zhTitle.startsWith(`${zh.title}：`), row[0]).toBe(true);
      expect(entry.description.length, row[0]).toBeLessThanOrEqual(160);
    }
  });

  it('writes a Chinese page per game, linked both ways, that names no other game in its head', () => {
    for (const [slug] of rows) {
      const zh = read('zh', 'play', slug), en = read('play', slug), entry = seo[slug as keyof typeof seo];
      expect(zh).toContain('<html lang="zh-CN">');
      expect(zh).toContain(`<title>${entry.zhTitle} | Integ Games</title>`);
      expect(meta(zh)).toBe(entry.zhDescription);
      expect(zh).toContain(`rel="canonical" href="https://games.integ.life/zh/play/${slug}/"`);
      for (const html of [zh, en]) {
        expect(html).toContain(`hreflang="en" href="https://games.integ.life/play/${slug}/"`);
        expect(html).toContain(`hreflang="zh" href="https://games.integ.life/zh/play/${slug}/"`);
        expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
        // the toy list on every play page made Crumb Raiders answer a search for another product (2026-12-23)
        expect(html).not.toContain('捏捏团子');
      }
    }
    expect(read('zh')).toContain('<a href="/zh/play/plus-pals/">加加团</a>');
    expect(read('zh')).toContain('rel="canonical" href="https://games.integ.life/zh/"');
  });
});

describe('build-script copies of app data stay in sync', () => {
  it('matches featured games, category labels and versus rules', async () => {
    // The script reads files next to itself, so load it in plain Node rather than under jsdom.
    const generator = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
      "const m = await import(process.env.GENERATOR); console.log(JSON.stringify({ FEATURED_SLUGS: m.FEATURED_SLUGS, CATEGORY_LABELS: m.CATEGORY_LABELS, CATEGORY_LABELS_ZH: m.CATEGORY_LABELS_ZH, VERSUS_RULES: m.VERSUS_RULES }));",
    ], { encoding: 'utf8', env: { ...process.env, GENERATOR: pathToFileURL(resolve('scripts/generate-share-pages.mjs')).href } }));
    const { featuredSlugs, categoryLabels, categoryText } = await import('../src/core/catalog');
    const { versusRules } = await import('../src/games/_shared/versus');
    expect(generator.FEATURED_SLUGS).toEqual([...featuredSlugs]);
    expect(generator.CATEGORY_LABELS).toEqual(categoryLabels);
    for (const [key, label] of Object.entries(generator.CATEGORY_LABELS_ZH)) expect(categoryText(key as keyof typeof categoryLabels, 'zh').label).toBe(label);
    expect(generator.VERSUS_RULES).toEqual(Object.fromEntries(Object.entries(versusRules).map(([slug, rule]) => [slug, [rule.finish, rule.rank, rule.seconds]])));
  });
});
