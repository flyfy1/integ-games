/**
 * Frost Glide anonymous difficulty reports: two events per level per device, `start` and `clear`, posted to the
 * site backend so the owner can see how hard each level is. No cookie, no token, no user or device id is sent
 * (this deliberately does not use the `api()` helper of core/online.ts, which attaches the login token).
 * Fire-and-forget: one request, a short timeout, no retry within a page load, and every failure is swallowed; play
 * never waits on it. Ad-hoc boards are never reported (they have no stats record at all).
 */
import { apiBase } from '../../core/online';
import type { FirstClear, LevelStat } from './stats';

export const PRODUCTION_HOST = 'games.integ.life';
export const REPORT_PATH = '/api/puzzle-stats';
const TIMEOUT_MS = 4000;

type GateWindow = { location: { hostname: string }; top?: unknown; self?: unknown; integAnalyticsStarted?: boolean };

/**
 * May this visit send difficulty reports? The one switch. Only on the production host, and only when the site's
 * analytics started for this visitor: `startAnalytics` (src/analytics.ts) sets `integAnalyticsStarted` on the
 * production host, outside frames, and not on the owner's internal devices (`integ_internal` cookie, src/gtm.ts).
 * So localhost, preview hosts, embeds and internal devices all stay silent.
 */
export function mayReport(win: GateWindow | undefined = typeof window === 'undefined' ? undefined : (window as unknown as GateWindow)): boolean {
  try {
    return !!win && win.location.hostname === PRODUCTION_HOST && win.top === win.self && win.integAnalyticsStarted === true;
  } catch {
    return false;
  }
}

export type StartPayload = { game: 'frost-glide'; level: string; event: 'start'; par: number };
export type ClearPayload = { game: 'frost-glide'; level: string; event: 'clear'; par: number; moves: number; ms: number; hints: number; undos: number; resets: number };
export type Payload = StartPayload | ClearPayload;
const int = (n: number) => (Number.isFinite(n) && n > 0 ? Math.round(n) : 0);

export const startPayload = (level: string, par: number): StartPayload => ({ game: 'frost-glide', level, event: 'start', par: int(par) });
export const clearPayload = (level: string, par: number, f: FirstClear): ClearPayload => ({
  game: 'frost-glide', level, event: 'clear', par: int(par), moves: int(f.moves), ms: int(f.ms), hints: int(f.hints), undos: int(f.undos), resets: int(f.resets)
});

export type ReportDeps = { win?: GateWindow; fetch?: typeof fetch; base?: string };

/**
 * Posts one event with a bare `fetch` (no credentials). Returns whether a request was dispatched; never throws and
 * never rejects. `answered` hears whether the backend took it (204); every other answer (400, 404 while the backend
 * is not deployed, 429, 500), a network error and a timeout all just mean "not this time".
 */
export function send(payload: Payload, deps: ReportDeps = {}, answered?: (ok: boolean) => void): boolean {
  try {
    const doFetch = deps.fetch ?? (typeof fetch === 'function' ? fetch : undefined);
    if (!doFetch) return false;
    const abort = typeof AbortController === 'function' ? new AbortController() : undefined;
    const timer = abort ? setTimeout(() => { try { abort.abort(); } catch { /* nothing to stop */ } }, TIMEOUT_MS) : undefined;
    const done = (ok: boolean) => { if (timer !== undefined) clearTimeout(timer); try { answered?.(ok); } catch { /* the game's own trouble, not the player's */ } };
    const sent = doFetch(`${deps.base ?? apiBase}${REPORT_PATH}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      keepalive: true, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: abort?.signal
    });
    Promise.resolve(sent).then((res) => done(res?.status === 204), () => done(false));
    return true;
  } catch {
    return false;
  }
}

/** A level's event is given up for good after this many requests (one per page load) went unanswered by a 204. */
export const MAX_TRIES = 3;

export type Reporter = {
  /** Sends the event if it may go out now. Returns true when the record changed (the caller then saves). */
  report(stat: LevelStat, payload: Payload): boolean;
  /** Tries again what an earlier page load could not deliver for this level. Returns true when the record changed. */
  retry(level: string, par: number, stat: LevelStat, cleared: boolean): boolean;
};

/**
 * One reporter per page load (per mounted game). An event goes out at most once per level per device:
 *   - not when the backend already took it (`stat.sent`, set only on a 204 and then saved through `saved`),
 *   - not twice in one page load, whatever the answer was (no retry loop),
 *   - not when the gate is shut,
 *   - and not after MAX_TRIES page loads tried in vain (`stat.tries`).
 */
export function createReporter(saved: () => void, deps: ReportDeps = {}): Reporter {
  const tried = new Set<string>();
  const report = (stat: LevelStat, payload: Payload): boolean => {
    try {
      const ev = payload.event, key = `${payload.level}:${ev}`;
      if (stat.sent?.[ev] || tried.has(key) || (stat.tries?.[ev] ?? 0) >= MAX_TRIES || !mayReport(deps.win)) return false;
      tried.add(key);
      const out = send(payload, deps, (ok) => { if (!ok) return; stat.sent = { ...stat.sent, [ev]: true }; saved(); });
      if (!out) return false;
      stat.tries = { ...stat.tries, [ev]: (stat.tries?.[ev] ?? 0) + 1 };
      return true;
    } catch {
      return false;
    }
  };
  return {
    report,
    retry(level, par, stat, cleared) {
      // Only what really happened: a start needs an attempt, a clear needs a first-clear record. A level that is
      // cleared but has no first-clear record was cleared before stats existed: it never reports anything.
      if (cleared && !stat.first) return false;
      let changed = false;
      if (stat.attempts > 0 && !stat.sent?.start) changed = report(stat, startPayload(level, par)) || changed;
      if (stat.first && !stat.sent?.clear) changed = report(stat, clearPayload(level, par, stat.first)) || changed;
      return changed;
    }
  };
}
