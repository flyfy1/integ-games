/**
 * An in-memory stand-in for the progress API of games-api.integ.life (docs/PROGRESS_SYNC.md), for tests and
 * local development. It uses the real merge, the real limits and the same status codes. Not part of the app:
 * nothing in src/ imports it.
 *
 * - unit tests: `new MockProgressServer()` and pass `server.fetch` to the sync engine;
 * - Playwright: `page.route(`${apiBase}/api/**`, (route) => server.fulfill(route))`;
 * - by hand: `npx vite-node scripts/progress-mock-server.ts` serves it on 127.0.0.1:8104, where the dev build looks.
 */
import { GAME_PATTERN, LIMITS, emptyGame, isEmptyGame, mergeGame, sameGame, sanitizeGame, utf8Bytes, validateGame, type GameProgress } from './progress';

export type MockUser = { id: number; name: string };
export type MockReply = { status: number; headers: Record<string, string>; body: string };
export type MockRequest = { method: string; path: string; user?: MockUser; body?: string };
type RouteLike = { request(): { method(): string; url(): string; headers(): Record<string, string>; postData(): string | null }; fulfill(reply: { status: number; headers: Record<string, string>; body: string }): Promise<void> };

const CLOCK_SLACK_MS = 5 * 60_000;
const TOMBSTONE_MS = 90 * 24 * 3600_000;
export const PUTS_PER_MINUTE = 60;

export class MockProgressServer {
  /** Session token → user. `signIn` adds one. */
  readonly sessions = new Map<string, MockUser>();
  readonly games = new Map<number, Map<string, GameProgress>>();
  /** Every request that reached the server, in order. */
  readonly log: (MockRequest & { status: number })[] = [];
  /** Return a reply to answer a request with it instead (a failure to inject), or 'network' to fail the request. */
  intercept: ((request: MockRequest) => MockReply | 'network' | undefined) | undefined;
  now: () => number;
  private puts = new Map<number, { start: number; count: number }>();

  constructor(options: { now?: () => number } = {}) { this.now = options.now ?? (() => Date.now()); }

  signIn(user: MockUser, token = `mock-${user.id}`): string { this.sessions.set(token, user); return token; }
  stored(user: number, game: string): GameProgress | undefined { return this.games.get(user)?.get(game); }

  private reply(status: number, body?: unknown, headers: Record<string, string> = {}): MockReply {
    return {
      status,
      headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE, OPTIONS', 'Access-Control-Expose-Headers': 'Retry-After', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? '' : JSON.stringify(body)
    };
  }

  handle(method: string, path: string, authorization?: string | null, body?: string | null): MockReply | 'network' {
    const verb = method.toUpperCase(), route = path.replace(/\?.*$/, '').replace(/\/+$/, '');
    if (verb === 'OPTIONS') return this.reply(204);
    const user = this.sessions.get((authorization ?? '').replace(/^Bearer\s+/i, ''));
    const request: MockRequest = { method: verb, path: route, user, ...(body ? { body } : {}) };
    const forced = this.intercept?.(request);
    const reply = forced ?? this.answer(request);
    this.log.push({ ...request, status: reply === 'network' ? 0 : reply.status });
    return reply;
  }

  private answer({ method, path, user, body }: MockRequest): MockReply {
    if (!user) return this.reply(401, { error: 'unauthorized' });
    if (method === 'GET' && path === '/api/me') return this.reply(200, user);
    if (!path.startsWith('/api/progress')) return this.reply(404, { error: 'not found' });
    const mine = this.games.get(user.id) ?? new Map<string, GameProgress>();
    this.games.set(user.id, mine);
    if (path === '/api/progress') {
      if (method === 'DELETE') { mine.clear(); return this.reply(204); }
      if (method !== 'GET') return this.reply(405, { error: 'method' });
      const games: Record<string, unknown> = {};
      for (const [slug, game] of mine) {
        // The server counts the game's level records when it has any, otherwise its whole-game record; never modes.
        const levels = game.records.filter((record) => record.kind === 'level');
        const counted = levels.length ? levels : game.records.filter((record) => record.kind === 'game');
        const last = [...counted].sort((a, b) => b.updatedAt - a.updatedAt || (a.unit < b.unit ? 1 : -1))[0];
        const summary = { units: counted.length, cleared: counted.filter((record) => record.status === 2).length, stars: counted.reduce((sum, record) => sum + record.stars, 0), lastUnit: last?.unit ?? '' };
        games[slug] = { epoch: game.epoch, updatedAt: game.updatedAt, ...(game.resume ? { resume: game.resume } : {}), summary };
      }
      return this.reply(200, { games });
    }
    const slug = path.slice('/api/progress/'.length);
    if (!GAME_PATTERN.test(slug)) return this.reply(400, { error: 'bad game id' });
    if (method === 'GET') return this.reply(200, mine.get(slug) ?? emptyGame());
    if (method === 'DELETE') { mine.delete(slug); return this.reply(204); }
    if (method !== 'PUT') return this.reply(405, { error: 'method' });

    const now = this.now();
    // A fixed window of one minute per user, starting at the first push in it.
    let window = this.puts.get(user.id);
    if (!window || now - window.start >= 60_000) { window = { start: now, count: 0 }; this.puts.set(user.id, window); }
    if (window.count >= PUTS_PER_MINUTE) return this.reply(429, { error: 'rate' }, { 'Retry-After': String(Math.max(1, Math.ceil((window.start + 60_000 - now) / 1000))) });
    window.count += 1;
    if (utf8Bytes(body ?? '') > LIMITS.bodyBytes) return this.reply(413, { error: 'too large', limit: 'body_bytes', max: LIMITS.bodyBytes });
    let parsed: unknown;
    try { parsed = JSON.parse(body ?? ''); } catch { return this.reply(400, { error: 'not JSON' }); }
    const verdict = validateGame(parsed);
    if (!verdict.ok) return this.reply(verdict.limit === 'shape' ? 400 : 413, verdict.limit === 'shape' ? { error: verdict.detail } : { error: verdict.detail, limit: verdict.limit, max: verdict.max });
    if (!mine.has(slug) && mine.size >= LIMITS.gamesPerAccount) return this.reply(413, { error: 'too many games', limit: 'games_per_account', max: LIMITS.gamesPerAccount });
    // A wrong clock cannot pin a key forever: nothing is later than "server now + 5 min".
    const latest = now + CLOCK_SLACK_MS, clamp = (t: number) => Math.min(t, latest);
    const incoming = sanitizeGame(parsed);
    incoming.records = incoming.records.map((record) => ({ ...record, updatedAt: clamp(record.updatedAt), firstClearedAt: clamp(record.firstClearedAt) }));
    for (const key of Object.values(incoming.keys)) key.t = clamp(key.t);
    if (incoming.resume) incoming.resume.t = clamp(incoming.resume.t);
    const before = mine.get(slug) ?? emptyGame();
    const merged = mergeGame({ ...before, updatedAt: 0 }, { ...incoming, updatedAt: 0 });
    // Tombstones older than 90 days have done their work and are dropped.
    for (const [name, key] of Object.entries(merged.keys)) if (key.gone && key.t < now - TOMBSTONE_MS) delete merged.keys[name];
    // The per-game limits also apply to what would be stored.
    const fits = validateGame(merged);
    if (!fits.ok) return this.reply(413, { error: fits.detail, limit: fits.limit, max: fits.max });
    if (isEmptyGame(merged)) { mine.delete(slug); return this.reply(200, merged); } // nothing to keep: not stored, not listed
    merged.updatedAt = mine.has(slug) && sameGame(merged, before) ? before.updatedAt : now;
    mine.set(slug, merged);
    return this.reply(200, merged);
  }

  /** A `fetch` that talks to this server (any origin). */
  fetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const headers = new Headers(init.headers);
    const reply = this.handle(init.method ?? 'GET', new URL(url, 'http://mock.invalid').pathname, headers.get('Authorization'), typeof init.body === 'string' ? init.body : undefined);
    if (reply === 'network') throw new TypeError('Failed to fetch');
    const replyHeaders = new Headers(reply.headers);
    return { status: reply.status, ok: reply.status >= 200 && reply.status < 300, headers: replyHeaders, json: async () => JSON.parse(reply.body), text: async () => reply.body } as unknown as Response;
  };

  /** Answer a Playwright route with this server. */
  async fulfill(route: RouteLike): Promise<void> {
    const request = route.request();
    const reply = this.handle(request.method(), new URL(request.url()).pathname, request.headers().authorization, request.postData());
    if (reply === 'network') { await route.fulfill({ status: 503, headers: {}, body: '' }); return; }
    await route.fulfill(reply);
  }
}
