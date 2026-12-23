import { catalog } from './core/catalog';
import { gtmEvent, gtmPage, internalVisit, startGtm, type GtmPage } from './gtm';
const measurementId = 'G-FZ76Z2ZFKD';
/** integ.life all-sites rollup ("Integ Life Portal"): receives the same page views and events as measurementId. */
export const GA_ROLLUP_ID = 'G-S3SWEL5RC8';
const sendTo = [measurementId, GA_ROLLUP_ID];
const productionHost = 'games.integ.life';
const plainPaths = ['/', ...catalog.map(game => `/play/${game.slug}/`)];
const publicPaths = new Set([...plainPaths, ...plainPaths.map(path => `/zh${path}`)]);

type AnalyticsWindow = Window & {
  dataLayer?: unknown[];
  integAnalyticsStarted?: boolean;
  integAnalyticsEvents?: number;
};

const MAX_EVENTS = 40;
const SAFE_NAME = /^[a-z][a-z0-9_]{0,39}$/;
const SAFE_VALUE = /^[a-z0-9][a-z0-9_-]{0,39}$/;

/**
 * A game event (e.g. `ace`). A no-op until `startAnalytics` has run, so only the production host reports. Param values
 * must be numbers or short enum strings (never free text), and a page load sends at most 40 events.
 */
export function trackEvent(name: string, params: Record<string, number | string> = {}, win: AnalyticsWindow = window) {
  if (!win.integAnalyticsStarted || !win.dataLayer || !SAFE_NAME.test(name)) return false;
  if ((win.integAnalyticsEvents ?? 0) >= MAX_EVENTS) return false;
  const clean: Record<string, number | string> = {};
  for (const [k, v] of Object.entries(params)) {
    if (!SAFE_NAME.test(k)) continue;
    if (typeof v === 'number' && Number.isFinite(v)) clean[k] = v;
    else if (typeof v === 'string' && SAFE_VALUE.test(v)) clean[k] = v;
  }
  win.integAnalyticsEvents = (win.integAnalyticsEvents ?? 0) + 1;
  // The Google tag reads the Arguments object, not a plain array.
  (function gtag(..._args: unknown[]) { win.dataLayer!.push(arguments); })('event', name, { ...clean, send_to: sendTo });
  return true;
}

const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];

/** Only the utm_* campaign params, in a fixed order; every other query param stays out of analytics. */
export function utmQuery(search: string) {
  const params = new URLSearchParams(search);
  const kept = new URLSearchParams();
  for (const key of UTM_KEYS) if (params.has(key)) kept.set(key, params.get(key)!);
  const query = kept.toString();
  return query ? `?${query}` : '';
}

/** The referring site's origin (`https://www.google.com/`) when it is another host; '' for same-host or none. */
export function externalReferrer(referrer: string, hostname: string) {
  if (!referrer) return '';
  try {
    const url = new URL(referrer);
    return url.hostname === hostname || url.origin === 'null' ? '' : `${url.origin}/`;
  } catch {
    return '';
  }
}

export function analyticsPath(pathname: string) {
  const path = pathname.endsWith('/') ? pathname : `${pathname}/`;
  return publicPaths.has(path) ? path : '/not-found';
}

export function startAnalytics(win: AnalyticsWindow = window) {
  if (win.location.hostname !== productionHost || win.top !== win.self || win.integAnalyticsStarted) return;
  // The owner's own devices (?internal=1 cookie for all of .integ.life, gtm.ts): nothing queued, no tag loaded.
  if (internalVisit(win)) return;
  win.integAnalyticsStarted = true;
  win.dataLayer = win.dataLayer || [];
  // The Google tag consumes the standard gtag Arguments command format.
  function gtag(..._args: unknown[]) { win.dataLayer!.push(arguments); }
  gtag('js', new Date());
  gtag('set', { allow_google_signals: false, allow_ad_personalization_signals: false });
  const pageLocation = () => `https://${productionHost}${analyticsPath(win.location.pathname)}${utmQuery(win.location.search)}`;
  let referrer = externalReferrer(win.document.referrer, win.location.hostname);
  const initialPage = {
    send_page_view: false,
    page_location: pageLocation(),
    page_referrer: referrer,
    page_title: 'Integ Games',
  };
  gtag('config', measurementId, initialPage);
  gtag('config', GA_ROLLUP_ID, initialPage);
  let previous = '';
  let first: GtmPage | null = null;
  const track = () => {
    const path = analyticsPath(win.location.pathname);
    if (path === previous) return;
    previous = path;
    // Only the first page_view of a page load carries the external referrer.
    const page = { page_location: pageLocation(), page_referrer: referrer, page_title: 'Integ Games' };
    referrer = '';
    gtag('set', page);
    gtag('event', 'page_view', { send_to: sendTo, ...page });
    // the family GTM container's universal events follow the current page (it never sends page_view itself)
    if (first) gtmPage(page);
    else first = page;
  };
  for (const method of ['pushState', 'replaceState'] as const) {
    const original = win.history[method];
    win.history[method] = function (...args: Parameters<History[typeof method]>) {
      original.apply(this, args);
      track();
    };
  }
  win.addEventListener('popstate', track);
  track();
  const script = win.document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${measurementId}`;
  win.document.head.append(script);
  // The family GTM container and the universal events (gtm.ts, shared file), with the same sanitized page fields.
  if (first) startGtm({ ga_id: measurementId, kind: 'game', ...(first as GtmPage) }, win);
}

export type GameResult = 'win' | 'lose' | 'draw';

/**
 * The family conversions for a game (plan §2.2): `game_start` when a player actually begins (first input on the
 * mounted game), `game_complete` when a round ends. item = the catalog slug; result and value only where the game
 * has them (value = score). A no-op until analytics started, so preview hosts and internal devices stay silent.
 */
export function gameStart(slug: string, win: AnalyticsWindow = window) {
  if (!win.integAnalyticsStarted || !publicPaths.has(`/play/${slug}/`)) return false;
  gtmEvent('game_start', { item: slug });
  return true;
}

export function gameComplete(slug: string, end: { result?: GameResult; value?: number } = {}, win: AnalyticsWindow = window) {
  if (!win.integAnalyticsStarted || !publicPaths.has(`/play/${slug}/`)) return false;
  const result = end.result === 'win' || end.result === 'lose' || end.result === 'draw' ? end.result : undefined;
  const value = typeof end.value === 'number' && Number.isFinite(end.value) ? Math.round(end.value) : undefined;
  gtmEvent('game_complete', { item: slug, result, value });
  return true;
}
