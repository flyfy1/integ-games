import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { toys } from '../src/core/toys';

const root = process.cwd();
const read = (file: string) => readFileSync(resolve(root, file), 'utf8');

describe('static deployment assets', () => {
  it('uses the production custom domain and a client-side deep-link fallback', () => {
    expect(read('public/CNAME').trim()).toBe('games.integ.life');
    const fallback = read('404.html');
    expect(fallback).toContain('<script type="module">');
    expect(fallback).toContain("sessionStorage.setItem('integ-games:redirect'");
    expect(fallback).toContain('location.replace(import.meta.env.BASE_URL)');
    expect(read('vite.config.ts')).toContain("fallback: fileURLToPath(new URL('./404.html', import.meta.url))");
  });

  it('runs the basic gates and deploys Pages from the built arcade', () => {
    const workflow = read('.github/workflows/pages.yml');
    for (const command of ['npm ci', 'npm run typecheck', 'npm run test:smoke', 'npm run build']) expect(workflow).toContain(command);
    // The full unit suite and the browser tests stay off GitHub (owner's decision, 2026-12-10): they run locally, npm run check.
    for (const command of ['npm test\n', 'test:e2e', 'playwright']) expect(workflow).not.toContain(command);
    expect(workflow).toContain('actions/upload-pages-artifact@v4');
    expect(workflow).toContain('actions/deploy-pages@v4');
    expect(workflow).toContain('VITE_BASE: ${{ vars.PAGES_BASE_PATH || \'/\' }}');
    expect(read('package.json')).toContain('node scripts/generate-share-pages.mjs dist');
  });

  it('lists every stress-relief toy in the Toys / 小玩具 section and the crawlable fallback (moved off the integ.life home 2026-12-10)', () => {
    const all = ['boom', 'cart', 'charge', 'chop', 'clack', 'crunch', 'fan', 'fog', 'hop', 'kick', 'knock', 'knot', 'pack', 'pan', 'peel', 'pop', 'pour', 'purr', 'roll', 'scoop', 'scratch', 'silk', 'skip', 'smash', 'sneak', 'snip', 'split', 'squish', 'stack', 'stamp', 'sweep', 'thread', 'twirl', 'void', 'yoink', 'zip'];
    expect(toys.map(([host]) => host).sort()).toEqual(all);
    for (const [host, en, zh, enLine, zhLine] of toys) for (const text of [host, en, zh, enLine, zhLine]) expect(text.trim(), host).not.toBe('');
    const index = read('index.html');
    expect(index).toContain('<nav id="toys"');
    for (const host of all) expect(index).toContain(`<a href="https://${host}.integ.life/">`);
    expect(read('src/main.ts')).toContain('id="toys"');
  });

  it('defines complete default social preview metadata', () => {
    const index = read('index.html');
    for (const metadata of ['rel="canonical"', 'property="og:title"', 'property="og:description"', 'property="og:image"', 'name="twitter:card"', 'name="twitter:image"']) expect(index).toContain(metadata);
  });

  it('loads the shared comments component for each game', () => {
    expect(read('index.html')).toContain('https://discuss.integ.life/sdk/v1/comments.js');
    expect(read('src/main.ts')).toContain('project-key="pk_games_web_v1_7b4e1a"');
    expect(read('src/main.ts')).toContain('resource="game:${game.slug}"');
  });

  it('activates a newly deployed service worker for returning players', () => {
    expect(read('src/main.ts')).toContain('immediate: true');
    expect(read('src/main.ts')).toContain('updateSW(true)');
  });
});
