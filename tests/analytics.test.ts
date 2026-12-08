import { describe, expect, it } from 'vitest';
import { GA_ROLLUP_ID, analyticsPath, externalReferrer, startAnalytics, trackEvent, utmQuery } from '../src/analytics';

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
      document: { createElement: () => script, head: { append() {} } },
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
      document: { referrer: 'https://www.google.com/search?q=x', createElement: () => ({}), head: { append() {} } },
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
