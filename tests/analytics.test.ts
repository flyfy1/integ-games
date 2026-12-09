import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { GA_ROLLUP_ID, analyticsPath, externalReferrer, gameComplete, gameStart, startAnalytics, trackEvent, utmQuery } from '../src/analytics';

describe('production page analytics', () => {
  it('only reports public game paths', () => {
    expect(analyticsPath('/play/merge-2048')).toBe('/play/merge-2048/');
    expect(analyticsPath('/private-player-id')).toBe('/not-found');
    expect(analyticsPath('/play/unknown-game')).toBe('/not-found');
  });
  it('does not load the tag on a preview origin', () => {
    startAnalytics(window);
    expect(document.querySelector('script[src*="googletagmanager"]')).toBeNull();
  });
  it('sends game events only after the tag started, with numbers and enums only, at most 40 a page', () => {
    const fake = { dataLayer: [] as unknown[] } as unknown as Window & { dataLayer: unknown[]; integAnalyticsStarted?: boolean };
    expect(trackEvent('ace', { hole: 3 }, fake)).toBe(false);
    fake.integAnalyticsStarted = true;
    expect(trackEvent('ace', { hole: 3, tries: 2, slug: 'pebble-putt', note: 'Free text!' }, fake)).toBe(true);
    const args = Array.from(fake.dataLayer[0] as ArrayLike<unknown>);
    expect(args[0]).toBe('event');
    expect(args[1]).toBe('ace');
    expect(args[2]).toMatchObject({ hole: 3, tries: 2, slug: 'pebble-putt' });
    expect(args[2]).not.toHaveProperty('note');
    expect((args[2] as { send_to: unknown }).send_to).toEqual(['G-FZ76Z2ZFKD', GA_ROLLUP_ID]);
    for (let i = 0; i < 60; i++) trackEvent('ace', { hole: 1 }, fake);
    expect(fake.dataLayer).toHaveLength(40);
  });
  it('configures the site property and the integ.life rollup, with one page_view sent to both', () => {
    const script: { async?: boolean; src?: string } = {};
    const fake = {
      location: { hostname: 'games.integ.life', pathname: '/play/merge-2048/' },
      history: { pushState() {}, replaceState() {} },
      addEventListener() {},
      setInterval() {},
      document: { cookie: '', addEventListener() {}, createElement: () => script, head: { append() {} } },
    } as unknown as Window & { dataLayer: unknown[] };
    (fake as unknown as { top: unknown; self: unknown }).top = fake;
    (fake as unknown as { top: unknown; self: unknown }).self = fake;
    startAnalytics(fake);
    const calls = fake.dataLayer.map(a => Array.from(a as ArrayLike<unknown>));
    const configs = calls.filter(c => c[0] === 'config');
    expect(GA_ROLLUP_ID).toBe('G-S3SWEL5RC8');
    expect(configs.map(c => c[1])).toEqual(['G-FZ76Z2ZFKD', GA_ROLLUP_ID]);
    for (const c of configs) expect(c[2]).toMatchObject({ send_page_view: false, page_location: 'https://games.integ.life/play/merge-2048/', page_referrer: '' });
    const views = calls.filter(c => c[0] === 'event' && c[1] === 'page_view');
    expect(views).toHaveLength(1);
    expect(views[0][2]).toMatchObject({ send_to: ['G-FZ76Z2ZFKD', GA_ROLLUP_ID], page_location: 'https://games.integ.life/play/merge-2048/' });
  });
  it('keeps only utm params and sends an external referrer as its origin, on the first page_view only', () => {
    expect(utmQuery('?foo=bar&utm_medium=test&utm_source=sitecheck')).toBe('?utm_source=sitecheck&utm_medium=test');
    expect(utmQuery('?foo=bar')).toBe('');
    expect(externalReferrer('https://www.google.com/search?q=x', 'games.integ.life')).toBe('https://www.google.com/');
    expect(externalReferrer('https://games.integ.life/play/merge-2048/', 'games.integ.life')).toBe('');
    expect(externalReferrer('', 'games.integ.life')).toBe('');
    const fake = {
      location: { hostname: 'games.integ.life', pathname: '/', search: '?utm_source=sitecheck&foo=bar&utm_medium=test' },
      history: { pushState() {}, replaceState() {} },
      addEventListener() {},
      setInterval() {},
      document: { cookie: '', addEventListener() {}, referrer: 'https://www.google.com/search?q=x', createElement: () => ({}), head: { append() {} } },
    } as unknown as Window & { dataLayer: unknown[] };
    (fake as unknown as { top: unknown; self: unknown }).top = fake;
    (fake as unknown as { top: unknown; self: unknown }).self = fake;
    startAnalytics(fake);
    (fake.location as unknown as { pathname: string; search: string }).pathname = '/play/merge-2048/';
    (fake.location as unknown as { pathname: string; search: string }).search = '';
    fake.history.pushState({}, '', '/play/merge-2048/');
    const calls = fake.dataLayer.map(a => Array.from(a as ArrayLike<unknown>));
    for (const c of calls.filter(c => c[0] === 'config')) expect(c[2]).toMatchObject({ page_location: 'https://games.integ.life/?utm_source=sitecheck&utm_medium=test', page_referrer: 'https://www.google.com/' });
    const views = calls.filter(c => c[0] === 'event' && c[1] === 'page_view').map(c => c[2]);
    expect(views).toEqual([
      expect.objectContaining({ page_location: 'https://games.integ.life/?utm_source=sitecheck&utm_medium=test', page_referrer: 'https://www.google.com/' }),
      expect.objectContaining({ page_location: 'https://games.integ.life/play/merge-2048/', page_referrer: '' }),
    ]);
    expect(JSON.stringify(calls)).not.toContain('foo');
  });
});

describe('family GTM container', () => {
  // real windows on the production URL, with a cookie jar (jsdom ships no type declarations)
  const { JSDOM, CookieJar } = createRequire(import.meta.url)('jsdom') as {
    JSDOM: new (html: string, options: object) => { window: unknown };
    CookieJar: new () => { getCookieStringSync(url: string): string };
  };
  type Win = Window & { dataLayer?: unknown[]; integAnalyticsStarted?: boolean };
  const plain = (win: Win) => (win.dataLayer ?? []).filter((v): v is Record<string, unknown> => typeof (v as { event?: unknown }).event === 'string');
  const open = (url: string, jar = new CookieJar()) => new JSDOM('', { url, referrer: 'https://www.google.com/search?q=PRIVATE_QUERY', cookieJar: jar }).window as unknown as Win;

  it('starts after the page_view with the same sanitized page, follows route changes, never sends page_view', async () => {
    const win = open('https://games.integ.life/play/snake/?w=PRIVATE_TEXT&utm_source=a');
    startAnalytics(win);
    const init = plain(win)[0] as { event: string; integ: Record<string, unknown> };
    expect(init.event).toBe('integ_init');
    expect(init.integ).toMatchObject({ ga_id: 'G-FZ76Z2ZFKD', kind: 'game', page_title: 'Integ Games', page_location: 'https://games.integ.life/play/snake/?utm_source=a', page_referrer: 'https://www.google.com/' });
    win.history.pushState({}, '', '/?q=PRIVATE_QUERY');
    expect(plain(win).at(-1)).toMatchObject({ event: 'integ_page', integ: { page_location: 'https://games.integ.life/', page_referrer: '' } });
    expect(plain(win).some(v => v.event === 'page_view')).toBe(false);
    expect(JSON.stringify(win.dataLayer)).not.toMatch(/PRIVATE_/);
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(Array.from(win.document.scripts, s => s.src).filter(src => src.includes('gtm.js'))).toEqual(['https://www.googletagmanager.com/gtm.js?id=GTM-WCW8475B']);
  });

  it('game_start / game_complete: catalog slug, fixed result words, whole-number value', () => {
    const win = open('https://games.integ.life/play/mines/');
    startAnalytics(win);
    expect(gameStart('mines', win)).toBe(true);
    expect(JSON.parse(JSON.stringify(plain(win).at(-1)))).toEqual({ event: 'integ_event', integ_ev: { name: 'game_start', item: 'mines' } });
    expect(gameComplete('mines', { result: 'win', value: 70.4 }, win)).toBe(true);
    expect(JSON.parse(JSON.stringify(plain(win).at(-1)))).toEqual({ event: 'integ_event', integ_ev: { name: 'game_complete', item: 'mines', result: 'win', value: 70 } });
    gameComplete('mines', { result: 'Free text' as never, value: Number.NaN }, win);
    expect(JSON.parse(JSON.stringify(plain(win).at(-1)))).toEqual({ event: 'integ_event', integ_ev: { name: 'game_complete', item: 'mines' } });
    expect(gameStart('not-a-game', win)).toBe(false);
    expect(gameStart('mines', { dataLayer: [] } as unknown as Win)).toBe(false);
  });

  it('?internal=1 marks the device for all of .integ.life: nothing queued, no tag loaded, until ?internal=0', () => {
    const jar = new CookieJar();
    const first = open('https://games.integ.life/play/snake/?internal=1', jar);
    startAnalytics(first);
    expect(first.dataLayer).toBeUndefined();
    expect(first.integAnalyticsStarted).toBeUndefined();
    expect(first.document.querySelectorAll('script')).toHaveLength(0);
    expect(gameStart('snake', first)).toBe(false);
    expect(jar.getCookieStringSync('https://lab.integ.life/')).toBe('integ_internal=1');
    const again = open('https://games.integ.life/', jar);
    startAnalytics(again);
    expect(again.dataLayer).toBeUndefined();
    const back = open('https://games.integ.life/?internal=0', jar);
    startAnalytics(back);
    expect(jar.getCookieStringSync('https://games.integ.life/')).toBe('');
    expect(plain(back)[0]).toMatchObject({ event: 'integ_init' });
  });
});
