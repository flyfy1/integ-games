/**
 * A small world for testing account progress without real time, storage or network: a clock with timers that
 * only move when told, a localStorage with a quota that can be made to throw, a network that can be held, cut or
 * answered by the mock server, and "devices" (one storage each) with one or more "tabs" (one engine each).
 */
import type { GameStorage, ProgressAdapter } from '../../src/core/game-types';
import { unitRecord } from '../../src/core/progress';
import { MockProgressServer, type MockUser } from '../../src/core/progress-mock';
import { ProgressStore, ProgressSync, type GameSession } from '../../src/core/progress-sync';

export class FakeStorage implements Storage {
  readonly map = new Map<string, string>();
  /** Total characters (keys + values) the storage holds before `setItem` throws. */
  quota = Infinity;
  /** Private mode: every access throws. */
  broken = false;
  private guard() { if (this.broken) throw new DOMException('The operation is insecure.', 'SecurityError'); }
  get length() { this.guard(); return this.map.size; }
  key(index: number) { this.guard(); return [...this.map.keys()][index] ?? null; }
  getItem(key: string) { this.guard(); return this.map.get(key) ?? null; }
  setItem(key: string, value: string) {
    this.guard();
    let used = 0;
    for (const [k, v] of this.map) if (k !== key) used += k.length + v.length;
    if (used + key.length + value.length > this.quota) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    this.map.set(key, String(value));
  }
  removeItem(key: string) { this.guard(); this.map.delete(key); }
  clear() { this.guard(); this.map.clear(); }
  used() { let used = 0; for (const [k, v] of this.map) used += k.length + v.length; return used; }
  [name: string]: unknown;
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export type Call = { method: string; path: string; keepalive: boolean; body?: string; token: string };

export function createWorld(start = 1_800_000_000_000) {
  let now = start, ids = 0;
  const timers: { id: number; at: number; run: () => void }[] = [];
  const server = new MockProgressServer({ now: () => now });
  const waiting: (() => void)[] = [];
  const world = {
    server,
    get now() { return now; },
    set now(value: number) { now = value; },
    setTimeout(run: () => void, ms: number): unknown { ids += 1; timers.push({ id: ids, at: now + Math.max(0, ms), run }); return ids; },
    clearTimeout(handle: unknown) { const index = timers.findIndex((timer) => timer.id === handle); if (index >= 0) timers.splice(index, 1); },
    pendingTimers: () => timers.length,
    /** Let promises run. */
    settle,
    /** Move the clock, running every timer that comes due, in order, and letting promises run in between. */
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        await settle();
        const next = timers.filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
        if (!next) break;
        timers.splice(timers.indexOf(next), 1);
        now = Math.max(now, next.at);
        next.run();
      }
      now = end;
      await settle();
    },
    // ---- the network
    calls: [] as Call[],
    /** Requests reach the server but their answers wait for `release()`. */
    held: false,
    /** Requests fail as if there were no network. */
    down: false,
    /** Requests neither fail nor answer. */
    hung: false,
    inFlight: 0, maxInFlight: 0,
    async release() { world.held = false; while (waiting.length) waiting.shift()!(); await settle(); },
    fetch: async (url: string, init: RequestInit = {}): Promise<Response> => {
      const headers = new Headers(init.headers);
      world.calls.push({ method: init.method ?? 'GET', path: new URL(url).pathname, keepalive: init.keepalive === true, body: typeof init.body === 'string' ? init.body : undefined, token: (headers.get('Authorization') ?? '').replace('Bearer ', '') });
      if (world.down) throw new TypeError('Failed to fetch');
      if (world.hung) return new Promise<Response>(() => undefined);
      world.inFlight += 1; world.maxInFlight = Math.max(world.maxInFlight, world.inFlight);
      try {
        const response = await server.fetch(url, init);
        if (world.held) await new Promise<void>((resolve) => waiting.push(resolve));
        return response;
      } finally { world.inFlight -= 1; }
    },
    puts: (slug?: string) => world.calls.filter((call) => call.method === 'PUT' && (!slug || call.path === `/api/progress/${slug}`)),
    /** A browser: one localStorage. `tab()` gives an engine on it. */
    device(storage = new FakeStorage()) {
      let tabs = 0;
      const session = { token: null as string | null };
      const tab = (adapters: Record<string, ProgressAdapter> = { hop: hopAdapter }) => {
        tabs += 1;
        const store = new ProgressStore({ storage: () => storage, now: () => now, tab: `tab${tabs}` });
        const unauthorized = { count: 0 };
        const sync = new ProgressSync({
          store, fetch: world.fetch, setTimeout: world.setTimeout, clearTimeout: world.clearTimeout, apiBase: 'https://api.test', token: () => session.token,
          adapterFor: async (slug) => adapters[slug],
          onUnauthorized: () => { unauthorized.count += 1; session.token = null; }
        });
        return {
          store, sync, unauthorized, adapters,
          storage: (slug: string) => store.gameStorage(slug),
          /** Sign in on this browser (sets the session token) and tell the engine. */
          signIn(user: MockUser) { session.token = server.signIn(user); sync.setUser({ id: user.id }); },
          signOut() { session.token = null; sync.setUser(undefined); },
          /** Open a game the way the shell does and wait until it may mount. */
          async play(slug = 'hop') {
            const opened = sync.open(slug, adapters[slug]);
            await opened.ready();
            return new HopGame(store.gameStorage(slug), opened);
          }
        };
      };
      return { storage, session, tab };
    }
  };
  return world;
}

// ------------------------------------------------------------------------------------------ a tiny level game
export type HopSave = { stars: Record<string, number>; theme?: string };
export const HOP_LEVELS = ['L1', 'L2', 'L3', 'L4', 'L5'];
const readHop = (storage: GameStorage): HopSave => {
  const raw = storage.get<Partial<HopSave> | null>('save', null), stars: Record<string, number> = {};
  if (raw && raw.stars && typeof raw.stars === 'object') for (const [id, n] of Object.entries(raw.stars)) if (HOP_LEVELS.includes(id) && typeof n === 'number') stars[id] = n;
  return { stars, ...(typeof raw?.theme === 'string' ? { theme: raw.theme } : {}) };
};
export const hopAdapter: ProgressAdapter = {
  progressKeys: ['save'],
  deviceKeys: ['cache'],
  toRecords: (storage) => Object.entries(readHop(storage).stars).map(([id, stars]) => unitRecord(id, { stars })),
  absorb(storage, records) {
    const save = readHop(storage);
    let rose = false;
    for (const record of records) if (record.kind === 'level' && record.status === 2 && HOP_LEVELS.includes(record.unit) && (save.stars[record.unit] ?? 0) < Math.max(1, record.stars)) { save.stars[record.unit] = Math.max(1, record.stars); rose = true; }
    if (rose) storage.set('save', save);
  },
  resumeUnit: (storage) => { const save = readHop(storage); return HOP_LEVELS.find((id) => save.stars[id] === undefined) ?? HOP_LEVELS[HOP_LEVELS.length - 1]; }
};
/** The game as it runs: it reads its save once when mounted and writes its own copy back, as real games do. */
export class HopGame {
  save: HopSave;
  constructor(readonly storage: GameStorage, readonly session: GameSession) { this.save = readHop(storage); }
  clear(id: string, stars = 3) { this.save.stars[id] = Math.max(this.save.stars[id] ?? 0, stars); this.storage.set('save', this.save); }
  theme(name: string) { this.save.theme = name; this.storage.set('save', this.save); }
  leave() { this.session.close(); }
  get cleared() { return Object.keys(this.save.stars).sort(); }
}
export const savedStars = (storage: GameStorage) => readHop(storage).stars;
