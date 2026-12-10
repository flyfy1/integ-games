/**
 * Account progress on the client (docs/PROGRESS_SYNC.md, "Client"): the local store that every game's storage
 * writes go through, and the engine that merges it with the account.
 *
 * Where things live in localStorage:
 * - a game's values stay where they always were: `integ-games:v1:game:<slug>:<key>`;
 * - `integ-games:ps1:t:<slug>:<key>`  the key's stamp: when it was written (and a digest of the value, so a write
 *   that did not go through this file, such as an old tab, is noticed), or that it was removed;
 * - `integ-games:ps1:g:<slug>`        the game's records, epoch and "continue" point;
 * - `integ-games:ps1:d:<slug>`        "this game has changes the account has not confirmed";
 * - `integ-games:ps1:p:<slug>`        a merged reply that arrived while the game was running, for its next open;
 * - `integ-games:ps1:a:<user>:<slug>` another account's copy of a game, set aside while someone else is signed in;
 * - `integ-games:ps1:run:<slug>:<tab>` "a tab is running this game" (so no other tab changes its save under it);
 * - `integ-games:ps1:meta`            whose data the live copy is, and the one-time flags.
 *
 * Time, the network, timers and storage are all handed in, so every path can be tested without real ones.
 */
import type { GameStorage, ProgressAdapter } from './game-types';
import {
  LIMITS, emptyGame, fitToLimits, isEmptyGame, isGameSlug, isUnit, mergeGame, mergeRecord, sameGame, sanitizeGame, sanitizeRecords, summarize, utf8Bytes,
  type GameProgress, type ProgressRecord, type ProgressSummary, type Resume, type SaveKey
} from './progress';

const VALUE_PREFIX = 'integ-games:v1:game:';
const SHELL_PREFIX = 'integ-games:v1:shell:';
const PS = 'integ-games:ps1:';
const META_KEY = `${PS}meta`;

/** The stamp given to saves that were on the device before sync existed: anything newer wins over them. */
export const OLD_TIME = 1;
/** Keys that are device state, never progress, in any game. */
export const SHELL_DEVICE_KEYS: readonly string[] = ['seed'];
/**
 * Device state the shell knows without loading a game's adapter: controller calibration and write probes. These
 * are the machine's, whoever plays on it: they are never sent, never forgotten and never set aside. (The other
 * keys an adapter lists as `deviceKeys` are never sent either, but they are the player's: a replay, a typed name,
 * an old save waiting to be moved. They go with the player when the game is forgotten or another account signs in.)
 */
export const SHELL_DEVICE_KEYS_BY_GAME: Readonly<Record<string, readonly string[]>> = { 'pad-pals': ['button-maps'], 'tank-clash': ['button-maps'], ashfall: ['ashfall-save-probe'] };

export const OPEN_WAIT_MS = 2500;
export const PUSH_DEBOUNCE_MS = 3000;
export const RESET_PUSH_MS = 300;
export const BACKOFF_BASE_MS = 5000;
export const BACKOFF_MAX_MS = 5 * 60_000;
export const REQUEST_TIMEOUT_MS = 15_000;
export const RATE_LIMIT_DEFAULT_MS = 60_000;
export const RATE_LIMIT_MAX_MS = 10 * 60_000;
export const SIGN_IN_PARALLEL = 3;
/** Browsers refuse a `keepalive` request whose body is larger than 64 KiB. */
export const KEEPALIVE_BYTES = 60 * 1024;
/** A removed key is remembered this long, as on the server. */
export const TOMBSTONE_MS = 90 * 24 * 3600_000;
const LEASE_MS = 150_000;
const LEASE_RENEW_MS = 45_000;

export const valueKey = (slug: string, key: string) => `${VALUE_PREFIX}${slug}:${key}`;
const stampKey = (slug: string, key: string) => `${PS}t:${slug}:${key}`;
const gameKey = (slug: string) => `${PS}g:${slug}`;
const dirtyKey = (slug: string) => `${PS}d:${slug}`;
const pendingKey = (slug: string) => `${PS}p:${slug}`;
const asideKey = (user: number, slug: string) => `${PS}a:${user}:${slug}`;
const bestKey = (slug: string) => `${SHELL_PREFIX}best:${slug}`;
const RECENT_KEY = `${SHELL_PREFIX}recent`;

function digest(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 0x01000193); }
  return `${text.length}.${(hash >>> 0).toString(36)}`;
}

type Stamp = { t: number; h?: string; gone?: 1 };
type Meta = { stamped: boolean; owner: number | null; hint: 0 | 1 | 2 };
/** What a game calls one of its units, in both languages (kept so the home page needs no game code to show it). */
export type UnitLabel = { unit: string; en: string; zh: string };
export type LocalGame = {
  epoch: number; records: ProgressRecord[]; resume?: Resume;
  /** The game's own name for the unit "continue" points at (`summarize(...).lastUnit`), from its adapter. */
  label?: UnitLabel;
  /** The server's `updatedAt` at the last exchange, and when that was by this device's clock. */
  serverAt: number; syncedAt: number;
  /** The adapter has read this game's save into records at least once. */
  derived: boolean;
};
export type StoreEnv = { storage?: () => Storage; now?: () => number; tab?: string };
export type LocalSummary = ProgressSummary & {
  slug: string;
  /** The game's name for `lastUnit` ('' when the game has no name for it); undefined when nobody has asked the game yet. */
  label?: { en: string; zh: string };
  /** The game's adapter has read this save into records at least once (false: a save from before records existed). */
  derived: boolean;
};
const LABEL_CHARS = 64;

/** The local side: stamps, records, and the copies set aside for other accounts. Never throws. */
export class ProgressStore {
  private readonly storageOf: () => Storage;
  readonly now: () => number;
  private readonly tab: string;
  private readonly listeners = new Set<(slug: string, key: string) => void>();
  private readonly adapterDeviceKeys = new Map<string, readonly string[]>();
  private readonly seqs = new Map<string, number>();
  private metaRaw: string | null | undefined;
  private metaValue: Meta = { stamped: false, owner: null, hint: 0 };
  private expected: number | null | undefined;

  constructor(env: StoreEnv = {}) {
    this.storageOf = env.storage ?? (() => localStorage);
    this.now = env.now ?? (() => Date.now());
    this.tab = env.tab ?? Math.random().toString(36).slice(2, 10);
  }

  // ------------------------------------------------------------------ raw access (storage may throw or be absent)
  read(key: string): string | null { try { return this.storageOf().getItem(key); } catch { return null; } }
  write(key: string, value: string): boolean { try { this.storageOf().setItem(key, value); return true; } catch { return false; } }
  del(key: string): void { try { this.storageOf().removeItem(key); } catch { /* nothing to remove */ } }
  allKeys(): string[] {
    try {
      const storage = this.storageOf(), out: string[] = [];
      for (let i = 0; i < storage.length; i += 1) { const key = storage.key(i); if (key !== null) out.push(key); }
      return out;
    } catch { return []; }
  }
  private json<T>(key: string): T | undefined { const raw = this.read(key); if (raw === null) return undefined; try { return JSON.parse(raw) as T; } catch { return undefined; } }

  // ------------------------------------------------------------------------------------------------- meta
  meta(): Meta {
    const raw = this.read(META_KEY);
    if (raw !== this.metaRaw) {
      this.metaRaw = raw;
      let parsed: Partial<Meta> | null = null;
      try { parsed = raw === null ? null : JSON.parse(raw) as Partial<Meta>; } catch { parsed = null; }
      const ok = parsed && typeof parsed === 'object';
      this.metaValue = {
        stamped: ok ? parsed!.stamped === true : false,
        owner: ok && typeof parsed!.owner === 'number' && Number.isFinite(parsed!.owner) ? parsed!.owner : null,
        hint: ok && (parsed!.hint === 1 || parsed!.hint === 2) ? parsed!.hint : 0
      };
    }
    return { ...this.metaValue };
  }
  setMeta(change: Partial<Meta>): boolean {
    const next = { ...this.meta(), ...change };
    const ok = this.write(META_KEY, JSON.stringify(next));
    if (ok && 'owner' in change) this.expected = next.owner;
    return ok;
  }
  /**
   * True when another tab has handed the live data to a different account since this tab started: this tab's
   * game must not write into it (and nothing of it may be sent with this tab's session).
   */
  frozen(): boolean {
    const owner = this.meta().owner;
    if (this.expected === undefined || this.expected === null) { this.expected = owner; return false; }
    return owner !== this.expected;
  }

  // -------------------------------------------------------------------------------------------- game storage
  setDeviceKeys(slug: string, keys: readonly string[] | undefined): void { this.adapterDeviceKeys.set(slug, keys ?? []); }
  /** Never sent to the account: the machine's own keys, and the keys the game's adapter keeps on the device. */
  isDeviceKey(slug: string, key: string): boolean {
    return this.isMachineKey(slug, key) || (this.adapterDeviceKeys.get(slug)?.includes(key) ?? false);
  }
  /** The machine's own (calibration, probes): stays put when a game is forgotten or an account is set aside. */
  isMachineKey(slug: string, key: string): boolean {
    return SHELL_DEVICE_KEYS.includes(key) || (SHELL_DEVICE_KEYS_BY_GAME[slug]?.includes(key) ?? false);
  }
  onWrite(listener: (slug: string, key: string) => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  /** Counts local changes of a game, so a push can tell whether anything changed while it was in flight. */
  seq(slug: string): number { return this.seqs.get(slug) ?? 0; }
  private stamp(slug: string, key: string): Stamp | undefined {
    const stamp = this.json<Stamp>(stampKey(slug, key));
    return stamp && typeof stamp === 'object' && typeof stamp.t === 'number' && Number.isFinite(stamp.t) && stamp.t >= 0 ? stamp : undefined;
  }
  private changed(slug: string, key: string): void {
    this.markDirty(slug);
    for (const listener of [...this.listeners]) { try { listener(slug, key); } catch { /* a listener must not break a save */ } }
  }

  /** The storage a game is given: same keys and values as before, plus a stamp per write. */
  gameStorage(slug: string): GameStorage {
    const store = this;
    return {
      get<T>(key: string, fallback: T): T {
        try { const raw = store.storageOf().getItem(valueKey(slug, key)); return raw === null ? fallback : JSON.parse(raw) as T; } catch { return fallback; }
      },
      set<T>(key: string, value: T) {
        const text = JSON.stringify(value);
        if (text === undefined) store.removeValue(slug, key); else store.setValue(slug, key, text);
      },
      remove(key: string) { store.removeValue(slug, key); }
    };
  }
  setValue(slug: string, key: string, text: string): boolean {
    if (this.frozen()) return false;
    const device = this.isDeviceKey(slug, key);
    const previous = device ? undefined : this.stamp(slug, key);
    const mark = digest(text);
    if (previous && !previous.gone && previous.h === mark && this.read(valueKey(slug, key)) === text) return true; // the same value again
    if (!this.write(valueKey(slug, key), text)) return false; // storage full or blocked: nothing changed
    if (device) return true;
    this.write(stampKey(slug, key), JSON.stringify({ t: Math.max(this.now(), (previous?.t ?? 0) + 1), h: mark } satisfies Stamp));
    this.changed(slug, key);
    return true;
  }
  removeValue(slug: string, key: string): void {
    if (this.frozen()) return;
    const had = this.read(valueKey(slug, key)) !== null;
    this.del(valueKey(slug, key));
    if (this.isDeviceKey(slug, key)) return;
    const previous = this.stamp(slug, key);
    if (!had && (!previous || previous.gone)) return; // it was never there: no tombstone
    this.write(stampKey(slug, key), JSON.stringify({ t: Math.max(this.now(), (previous?.t ?? 0) + 1), gone: 1 } satisfies Stamp));
    this.changed(slug, key);
  }

  /** Names of a game's value keys and stamped keys. */
  private keyNames(slug: string): string[] {
    const values = `${VALUE_PREFIX}${slug}:`, stamps = `${PS}t:${slug}:`, names = new Set<string>();
    for (const key of this.allKeys()) {
      if (key.startsWith(values)) names.add(key.slice(values.length));
      else if (key.startsWith(stamps)) names.add(key.slice(stamps.length));
    }
    return [...names].sort();
  }

  /**
   * The game's save keys as the account should see them. A value with no stamp is an old save (before the
   * one-time stamping) or was written behind this file's back (after it): old saves get OLD_TIME, the others
   * "now". A value that vanished without a `remove()` is simply not mentioned: it is never reported as removed.
   */
  keysView(slug: string): Record<string, SaveKey> {
    const keys: Record<string, SaveKey> = {}, stamped = this.meta().stamped;
    for (const name of this.keyNames(slug)) {
      if (this.isDeviceKey(slug, name)) continue;
      const raw = this.read(valueKey(slug, name)), stamp = this.stamp(slug, name);
      if (raw !== null) {
        const mark = digest(raw);
        if (stamp && !stamp.gone && stamp.h === mark) { keys[name] = { t: stamp.t, v: raw }; continue; }
        const t = !stamp && !stamped ? OLD_TIME : Math.max(this.now(), (stamp?.t ?? 0) + 1);
        this.write(stampKey(slug, name), JSON.stringify({ t, h: mark } satisfies Stamp));
        if (t !== OLD_TIME) this.markDirty(slug);
        keys[name] = { t, v: raw };
      } else if (stamp?.gone && stamp.t >= this.now() - TOMBSTONE_MS) keys[name] = { t: stamp.t, gone: true };
      else this.del(stampKey(slug, name)); // a removal that has done its work (the server drops these too), or a value that vanished
    }
    return keys;
  }

  readGame(slug: string): LocalGame {
    const raw = this.json<Record<string, unknown>>(gameKey(slug));
    const clean = sanitizeGame(raw);
    const time = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0);
    const out: LocalGame = { epoch: clean.epoch, records: clean.records, serverAt: time(raw?.serverAt), syncedAt: time(raw?.syncedAt), derived: raw?.derived === true };
    if (clean.resume) out.resume = clean.resume;
    const label = raw?.label as Partial<UnitLabel> | null | undefined;
    if (label && typeof label === 'object' && typeof label.unit === 'string' && typeof label.en === 'string' && typeof label.zh === 'string') out.label = { unit: label.unit, en: label.en.slice(0, LABEL_CHARS), zh: label.zh.slice(0, LABEL_CHARS) };
    return out;
  }
  writeGame(slug: string, game: LocalGame): boolean { return this.write(gameKey(slug), JSON.stringify(game)); }
  /** Everything this device holds of a game, in the shape the API carries. */
  localGame(slug: string): GameProgress {
    const game = this.readGame(slug);
    const out: GameProgress = { epoch: game.epoch, records: game.records, keys: this.keysView(slug), updatedAt: 0 };
    if (game.resume) out.resume = game.resume;
    return out;
  }

  /**
   * Make the local copy equal to `final` (the merge of `local` with something). Keys that `final` no longer has
   * are removed (an epoch replaced them). Returns false when a write did not fit; whatever could not be written
   * keeps its old value and stamp, so the next exchange brings it again.
   */
  applyFinal(slug: string, final: GameProgress, local: GameProgress): boolean {
    let ok = true;
    for (const name of Object.keys(local.keys)) {
      if (final.keys[name] || this.isDeviceKey(slug, name)) continue;
      this.del(valueKey(slug, name)); this.del(stampKey(slug, name));
    }
    for (const [name, key] of Object.entries(final.keys)) {
      if (this.isDeviceKey(slug, name) || name.length > LIMITS.keyNameChars) continue;
      const have = local.keys[name];
      if (have && have.t === key.t && !!have.gone === !!key.gone && have.v === key.v) continue;
      if (key.gone) { this.del(valueKey(slug, name)); ok = this.write(stampKey(slug, name), JSON.stringify({ t: key.t, gone: 1 } satisfies Stamp)) && ok; continue; }
      const text = key.v ?? '';
      if (!this.write(valueKey(slug, name), text)) { ok = false; continue; }
      this.write(stampKey(slug, name), JSON.stringify({ t: key.t, h: digest(text) } satisfies Stamp));
    }
    const game = this.readGame(slug);
    game.epoch = final.epoch; game.records = final.records;
    if (final.resume) game.resume = final.resume; else delete game.resume;
    return this.writeGame(slug, game) && ok;
  }

  // ------------------------------------------------------------------------------------------ dirty, pending
  markDirty(slug: string): void { this.seqs.set(slug, this.seq(slug) + 1); this.write(dirtyKey(slug), '1'); }
  clearDirty(slug: string): void { this.del(dirtyKey(slug)); }
  isDirty(slug: string): boolean { return this.read(dirtyKey(slug)) !== null; }
  pending(slug: string): GameProgress | undefined { const raw = this.json<unknown>(pendingKey(slug)); return raw === undefined ? undefined : sanitizeGame(raw); }
  setPending(slug: string, game: GameProgress): boolean { return this.write(pendingKey(slug), JSON.stringify(game)); }
  clearPending(slug: string): void { this.del(pendingKey(slug)); }

  // -------------------------------------------------------------------------------------------- shell values
  shellBest(slug: string): number { const value = this.json<unknown>(bestKey(slug)); return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0; }
  clearShellBest(slug: string): void { this.del(bestKey(slug)); }
  private dropRecent(slug: string): void {
    const recent = this.json<unknown>(RECENT_KEY);
    if (Array.isArray(recent) && recent.includes(slug)) this.write(RECENT_KEY, JSON.stringify(recent.filter((item) => item !== slug)));
  }

  // ------------------------------------------------------------------------------------------------ listing
  /**
   * Every game this device holds anything of (values, stamps or records). A game of which only device keys are
   * here is left out, unless `withDeviceData`: then only the machine's own keys do not count.
   */
  slugs(withDeviceData = false): string[] {
    const out = new Set<string>();
    for (const key of this.allKeys()) {
      let rest: string | undefined;
      if (key.startsWith(VALUE_PREFIX)) rest = key.slice(VALUE_PREFIX.length);
      else if (key.startsWith(`${PS}t:`)) rest = key.slice(PS.length + 2);
      else if (key.startsWith(`${PS}g:`)) rest = key.slice(PS.length + 2);
      if (rest === undefined) continue;
      const slug = rest.split(':', 1)[0];
      if (!isGameSlug(slug)) continue;
      if (key.startsWith(VALUE_PREFIX) && (withDeviceData ? this.isMachineKey(slug, rest.slice(slug.length + 1)) : this.isDeviceKey(slug, rest.slice(slug.length + 1)))) continue;
      out.add(slug);
    }
    return [...out].sort();
  }
  /** What the home page and the progress list show, read from this device only. */
  summaries(): LocalSummary[] {
    const out: LocalSummary[] = [];
    for (const slug of this.slugs()) {
      const game = this.readGame(slug), summary = summarize(game);
      // A game that was forgotten leaves only its epoch behind: nothing to show.
      if (game.records.length === 0 && !this.keyNames(slug).some((name) => !this.isDeviceKey(slug, name) && this.read(valueKey(slug, name)) !== null)) continue;
      const row: LocalSummary = { slug, ...summary, best: Math.max(summary.best, this.shellBest(slug)), derived: game.derived };
      if (game.label && game.label.unit === summary.lastUnit) row.label = { en: game.label.en, zh: game.label.zh };
      out.push(row);
    }
    return out;
  }

  /**
   * Once, when sync first runs on a device: every save that is already here gets the fixed old stamp (so the
   * account's newer copy wins per key, and keys only this device has are kept), and every score the shell
   * remembered becomes that game's whole-game record.
   */
  stampExisting(): void {
    if (this.meta().stamped) return;
    const keys = this.allKeys();
    for (const key of keys) {
      if (!key.startsWith(VALUE_PREFIX)) continue;
      const rest = key.slice(VALUE_PREFIX.length), slug = rest.split(':', 1)[0], name = rest.slice(slug.length + 1);
      if (!isGameSlug(slug) || rest.length === slug.length || this.isDeviceKey(slug, name) || this.stamp(slug, name)) continue;
      const raw = this.read(key);
      if (raw !== null) this.write(stampKey(slug, name), JSON.stringify({ t: OLD_TIME, h: digest(raw) } satisfies Stamp));
    }
    for (const key of keys) {
      if (!key.startsWith(`${SHELL_PREFIX}best:`)) continue;
      const slug = key.slice(SHELL_PREFIX.length + 5), best = this.shellBest(slug);
      if (!isGameSlug(slug) || best <= 0) continue;
      const game = this.readGame(slug);
      if (game.records.some((record) => record.unit === '')) continue;
      game.records.push({ unit: '', kind: 'game', status: 1, stars: 0, best: Math.round(best), better: 'high', plays: 0, firstClearedAt: 0, updatedAt: OLD_TIME });
      this.writeGame(slug, game);
    }
    this.setMeta({ stamped: true });
  }

  // ------------------------------------------------------------------------------- forgetting and setting aside
  /**
   * Remove a game from the live copy: values, stamps, records, and what the game kept on the device for this
   * player (a replay, a typed name, an old save not moved yet: left behind, the game would read it back as the
   * next player's). Only the machine's own keys stay (controller calibration).
   */
  wipeLive(slug: string): void {
    for (const name of this.keyNames(slug)) {
      if (this.isMachineKey(slug, name)) continue;
      this.del(valueKey(slug, name)); this.del(stampKey(slug, name));
    }
    this.del(gameKey(slug)); this.del(dirtyKey(slug)); this.del(pendingKey(slug)); this.del(bestKey(slug));
    this.dropRecent(slug);
  }

  /**
   * Another account is signing in: move everything live into `user`'s set-aside copies. Copies are written
   * first and the live data removed only when all of them fit; if there is no room, games the account already
   * holds in full are let go and only the unsynced ones are kept. False (and nothing changed) when even that
   * does not fit.
   *
   * What a game keeps on the device for its player (the adapter's device keys: a replay, a typed name, an old
   * save the game has not moved yet) goes along as it is, in `device`: it is not on the server, and left in place
   * the game would hand it to the next account (Shove Pond would move the first player's old `save` into the
   * second player's progress). Only the machine's own keys stay.
   */
  setAsideAll(user: number): boolean {
    const slugs = this.slugs(true);
    const entries = slugs.map((slug) => {
      const dirty = this.isDirty(slug);
      let game = this.localGame(slug);
      const earlier = this.json<AsideCopy>(asideKey(user, slug));
      if (earlier) game = mergeGame(game, sanitizeGame(earlier.game));
      const best = Math.max(this.shellBest(slug), typeof earlier?.best === 'number' ? earlier.best : 0);
      const device: Record<string, string> = { ...asideDevice(earlier) };
      for (const name of this.keyNames(slug)) {
        if (this.isMachineKey(slug, name) || !this.isDeviceKey(slug, name)) continue;
        const raw = this.read(valueKey(slug, name));
        if (raw !== null) device[name] = raw;
      }
      // (a game with device data is never "held in full by the account": its copy is kept when room is short)
      const keep = dirty || earlier?.dirty === true || Object.keys(device).length > 0;
      return { slug, dirty: keep, previous: this.read(asideKey(user, slug)), text: JSON.stringify({ game, dirty: dirty || earlier?.dirty === true, best, device } satisfies AsideCopy) };
    });
    const attempt = (list: typeof entries): boolean => {
      const done: typeof entries = [];
      for (const entry of list) {
        if (this.write(asideKey(user, entry.slug), entry.text)) { done.push(entry); continue; }
        for (const undo of done) { if (undo.previous === null) this.del(asideKey(user, undo.slug)); else this.write(asideKey(user, undo.slug), undo.previous); }
        return false;
      }
      return true;
    };
    if (!attempt(entries) && !attempt(entries.filter((entry) => entry.dirty))) return false;
    const recent = this.read(RECENT_KEY);
    if (recent !== null) { this.write(asideKey(user, '~recent'), recent); this.del(RECENT_KEY); }
    for (const slug of slugs) this.wipeLive(slug);
    return true;
  }

  /** Bring `user`'s set-aside copies back, merged with whatever is live. A copy that did not fit stays set aside. */
  restoreAside(user: number): string[] {
    const prefix = `${PS}a:${user}:`, restored: string[] = [];
    for (const key of this.allKeys()) {
      if (!key.startsWith(prefix)) continue;
      const slug = key.slice(prefix.length);
      if (slug === '~recent') { const raw = this.read(key); if (raw !== null && this.read(RECENT_KEY) === null) this.write(RECENT_KEY, raw); this.del(key); continue; }
      if (!isGameSlug(slug)) { this.del(key); continue; }
      const aside = this.json<AsideCopy>(key);
      const local = this.localGame(slug), hadLocal = !isEmptyGame(local), copy = sanitizeGame(aside?.game);
      let ok = this.applyFinal(slug, mergeGame(local, copy), local);
      // The player's device data comes back where nothing took its place meanwhile. (A key that was set aside as
      // a save key before its adapter was known, and is a device key now, is one of these too.)
      const device = { ...asideDevice(aside) };
      for (const [name, entry] of Object.entries(copy.keys)) if (entry.v !== undefined && this.isDeviceKey(slug, name) && !(name in device)) device[name] = entry.v;
      for (const [name, raw] of Object.entries(device)) {
        if (this.isMachineKey(slug, name) || this.read(valueKey(slug, name)) !== null) continue;
        ok = this.write(valueKey(slug, name), raw) && ok;
      }
      if (typeof aside?.best === 'number' && aside.best > this.shellBest(slug)) this.write(bestKey(slug), JSON.stringify(aside.best));
      const game = this.readGame(slug);
      game.serverAt = 0; // the account may have moved on meanwhile: exchange again
      this.writeGame(slug, game);
      if (aside?.dirty === true || hadLocal) this.markDirty(slug);
      if (ok) { this.del(key); restored.push(slug); }
    }
    return restored;
  }

  // ------------------------------------------------------------------------------------------------- leases
  private leaseKey(slug: string, tab = this.tab) { return `${PS}run:${slug}:${tab}`; }
  touchLease(slug: string): void { this.write(this.leaseKey(slug), String(this.now())); }
  dropLease(slug: string): void { this.del(this.leaseKey(slug)); }
  /** Another tab of this browser has the game open right now. */
  runningElsewhere(slug: string): boolean {
    const prefix = `${PS}run:${slug}:`, mine = this.leaseKey(slug), now = this.now();
    let found = false;
    for (const key of this.allKeys()) {
      if (!key.startsWith(prefix) || key === mine) continue;
      const at = Number(this.read(key));
      if (Number.isFinite(at) && Math.abs(now - at) < LEASE_MS) found = true; else this.del(key);
    }
    return found;
  }
}

type AsideCopy = { game?: unknown; dirty?: unknown; best?: unknown; device?: unknown };
/** The device values of a set-aside copy: key → the stored text. Anything else in there is dropped. */
function asideDevice(copy: AsideCopy | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = copy?.device;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) for (const [name, value] of Object.entries(raw as Record<string, unknown>)) if (typeof value === 'string') out[name] = value;
  return out;
}

// ============================================================================================== the engine

export type SyncState =
  /** Not signed in: progress is on this device only. */
  | 'local'
  | 'syncing' | 'saved'
  /** Signed in, nothing exchanged yet. */
  | 'idle'
  | 'offline' | 'limited'
  /** The server refused a game as too big (or otherwise unacceptable): it stays on this device. */
  | 'too-big'
  /** Another account's unsynced progress is on this device and there was no room to set it aside. */
  | 'no-room'
  /** Another tab signed in as someone else: this tab has stopped saving until it is reloaded. */
  | 'stale';
export type SyncStatus = { state: SyncState; at: number; games: string[] };

export type SyncEnv = {
  store: ProgressStore;
  fetch(url: string, init: RequestInit): Promise<Response>;
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  apiBase: string;
  token(): string | null;
  /** False when the browser knows it is offline. */
  online?(): boolean;
  /** Load a game's adapter without the game (for exchanges that happen away from the game's page). */
  adapterFor?(slug: string): Promise<ProgressAdapter | undefined>;
  /** The server said the session is no longer valid. */
  onUnauthorized?(): void;
};

export type GameSession = {
  /** Resolves when the game may mount: the account's copy is merged in, or the wait is over. */
  ready(): Promise<void>;
  /** The game was left (or never mounted). */
  close(): void;
};

type Session = { slug: string; adapter: ProgressAdapter | undefined; phase: 'opening' | 'running' | 'closed'; startedAt: number; synced: Promise<void>; settled: boolean; lease?: unknown; close?: () => void };

export class ProgressSync {
  readonly store: ProgressStore;
  private user: { id: number } | undefined;
  private gen = 0;
  private noRoom = false;
  private readonly sessions = new Map<string, Session>();
  private readonly adapters = new Map<string, ProgressAdapter | null>();
  private readonly inflight = new Map<string, Promise<void>>();
  private readonly again = new Set<string>();
  private readonly followed = new Set<string>();
  private readonly debounces = new Map<string, { handle: unknown; urgent: boolean }>();
  private readonly refused = new Map<string, { status: number; bytes: number }>();
  private readonly resets = new Map<string, number>();
  private readonly listeners = new Set<() => void>();
  private readonly hintListeners = new Set<() => void>();
  private busy = 0;
  private failures = 0;
  private retryTimer: unknown;
  private retryAt = 0;
  private limitedUntil = 0;
  private lastOkAt = 0;
  private allRunning = false;

  constructor(private readonly env: SyncEnv) {
    this.store = env.store;
    this.store.onWrite((slug) => this.schedule(slug));
    this.store.stampExisting();
    for (const summary of this.store.slugs()) this.lastOkAt = Math.max(this.lastOkAt, this.store.readGame(summary).syncedAt);
  }

  // ---------------------------------------------------------------------------------------------- observers
  onChange(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  onHint(listener: () => void): () => void { this.hintListeners.add(listener); return () => this.hintListeners.delete(listener); }
  private notify(): void { for (const listener of [...this.listeners]) { try { listener(); } catch { /* the UI must not break sync */ } } }

  status(): SyncStatus {
    const games = [...this.refused.keys()].sort();
    const state: SyncState = !this.user ? 'local'
      : this.noRoom ? 'no-room'
      : this.store.frozen() || this.store.meta().owner !== this.user.id ? 'stale'
      : this.busy > 0 ? 'syncing'
      : this.limitedUntil > this.env.store.now() ? 'limited'
      : this.failures > 0 ? 'offline'
      : games.length ? 'too-big'
      : this.lastOkAt > 0 ? 'saved' : 'idle';
    return { state, at: this.lastOkAt, games };
  }
  signedIn(): boolean { return !!this.user; }

  // ------------------------------------------------------------------------------------------------ accounts
  /**
   * Who is signed in now (after `/api/me`, and after signing out). Only localStorage is touched here; call
   * `syncAll()` afterwards (after the first paint) to exchange with the account.
   *
   * - A browser that never had an account: its guest data becomes this account's (all of it is pushed).
   * - The same account as before: nothing moves.
   * - A different account: the previous account's data is set aside under its id, never merged into this one.
   * - Signing out: the data stays, and still belongs to the account that was signed in.
   */
  setUser(user: { id: number } | undefined): void {
    if (user?.id === this.user?.id && !!user === !!this.user) return;
    this.cancelNetwork();
    this.user = user;
    this.noRoom = false;
    if (user) {
      const owner = this.store.meta().owner;
      if (owner === null) {
        this.store.setMeta({ owner: user.id });
        for (const slug of this.store.slugs()) this.store.markDirty(slug);
      } else if (owner !== user.id) {
        if (this.store.setAsideAll(owner)) this.store.setMeta({ owner: user.id });
        else this.noRoom = true;
      } else this.store.setMeta({ owner: user.id });
      if (!this.noRoom) this.store.restoreAside(user.id);
    }
    this.notify();
  }
  private cancelNetwork(): void {
    this.gen += 1;
    this.inflight.clear(); this.again.clear(); this.followed.clear(); this.refused.clear();
    this.busy = 0; this.failures = 0; this.limitedUntil = 0; this.retryAt = 0; this.allRunning = false;
    if (this.retryTimer !== undefined) { this.env.clearTimeout(this.retryTimer); this.retryTimer = undefined; }
  }
  private canSync(): boolean {
    return !!this.user && !this.noRoom && !!this.env.token() && !this.store.frozen() && this.store.meta().owner === this.user.id;
  }

  // ------------------------------------------------------------------------------------------- game sessions
  /**
   * A game's module is loaded and it is about to be mounted. Anything kept from last time is applied, the save
   * is raised to the local records, and (signed in) this device's view is exchanged with the account. Await
   * `ready()` right before mounting: from then on nothing is changed under the game.
   */
  open(slug: string, adapter?: ProgressAdapter): GameSession {
    this.sessions.get(slug)?.close?.();
    this.adapters.set(slug, adapter ?? null);
    this.store.setDeviceKeys(slug, adapter?.deviceKeys);
    this.followed.delete(slug);
    const session: Session = { slug, adapter, phase: 'opening', startedAt: this.store.now(), synced: Promise.resolve(), settled: false };
    this.sessions.set(slug, session);
    if (!this.store.frozen() && !this.store.runningElsewhere(slug)) {
      this.refresh(slug, adapter); // a save from before sync is read once here, before anything is played
      const kept = this.store.pending(slug);
      if (kept) { const local = this.store.localGame(slug); this.applyMerged(slug, local, mergeGame(local, kept), undefined); this.store.clearPending(slug); }
      this.absorb(slug, adapter);
    }
    const exchange = this.canSync() && isGameSlug(slug) && this.env.online?.() !== false;
    session.synced = (exchange ? this.syncGame(slug) : Promise.resolve()).catch(() => undefined).then(() => { session.settled = true; });
    const start = () => {
      if (session.phase !== 'opening') return;
      session.phase = 'running';
      this.store.touchLease(slug);
      const renew = () => { if (session.phase !== 'running') return; this.store.touchLease(slug); session.lease = this.env.setTimeout(renew, LEASE_RENEW_MS); };
      session.lease = this.env.setTimeout(renew, LEASE_RENEW_MS);
    };
    const handle: GameSession = {
      ready: async () => {
        if (session.phase !== 'opening') return;
        const left = OPEN_WAIT_MS - (this.store.now() - session.startedAt);
        if (!session.settled && left > 0) {
          await new Promise<void>((resolve) => {
            const timer = this.env.setTimeout(() => { start(); resolve(); }, left);
            void session.synced.then(() => { this.env.clearTimeout(timer); resolve(); });
          });
        }
        start();
      },
      close: () => {
        if (session.phase === 'closed') return;
        const wasRunning = session.phase === 'running';
        session.phase = 'closed';
        if (session.lease !== undefined) this.env.clearTimeout(session.lease);
        if (this.sessions.get(slug) === session) this.sessions.delete(slug);
        this.store.dropLease(slug);
        const timer = this.debounces.get(slug);
        if (timer) { this.env.clearTimeout(timer.handle); this.debounces.delete(slug); }
        if (!wasRunning) return;
        this.refresh(slug, adapter);
        if (this.canSync() && this.store.isDirty(slug) && this.retryAt <= this.store.now()) void this.syncGame(slug);
      }
    };
    session.close = handle.close;
    return handle;
  }
  private running(slug: string): boolean { return this.sessions.get(slug)?.phase === 'running'; }

  // ------------------------------------------------------------------------------- the shell's whole-game record
  /** The first real input of a round. */
  noteStarted(slug: string): void { this.touchGame(slug, () => undefined); }
  noteScore(slug: string, score: number): void {
    if (!Number.isFinite(score)) return;
    const value = Math.max(-LIMITS.bestAbs, Math.min(LIMITS.bestAbs, Math.round(score)));
    this.touchGame(slug, (record) => { if (record.better === 'low' || record.best === undefined || value > record.best) { record.best = value; record.better = 'high'; } });
  }
  noteComplete(slug: string, progress?: number): void {
    this.touchGame(slug, (record, now) => {
      if (progress !== 1 || record.status === 2) return;
      record.status = 2; record.firstClearedAt = record.firstClearedAt || now;
      this.clearedForTheFirstTime();
    });
  }
  noteEnd(slug: string): void { this.touchGame(slug, (record) => { record.plays = Math.min(LIMITS.playsMax, record.plays + 1); }); }
  private touchGame(slug: string, change: (record: ProgressRecord, now: number) => void): void {
    if (this.store.frozen() || !this.sessions.has(slug)) return;
    const game = this.store.readGame(slug), now = this.store.now();
    let record = game.records.find((item) => item.unit === '');
    if (!record) { record = { unit: '', kind: 'game', status: 1, stars: 0, plays: 0, firstClearedAt: 0, updatedAt: now }; game.records.push(record); }
    if (record.status === 0) record.status = 1;
    change(record, now);
    record.updatedAt = Math.max(now, record.updatedAt);
    this.store.writeGame(slug, game);
    this.store.markDirty(slug);
    this.schedule(slug);
  }

  /**
   * A game's own "reset progress" (`services.resetProgress`): a new epoch with no records and no "continue"
   * point. The game clears its own keys right after; the push waits a moment so it carries them.
   */
  resetProgress(slug: string): void {
    if (this.store.frozen()) return;
    const wanted = Math.max(this.store.readGame(slug).epoch, this.resets.get(slug) ?? 0) + 1;
    this.resets.set(slug, wanted);
    this.applyReset(slug);
    this.store.clearPending(slug);
    this.store.clearShellBest(slug);
    this.store.markDirty(slug);
    this.followed.delete(slug);
    this.schedule(slug, RESET_PUSH_MS, true);
    this.notify();
  }
  /** Writes a wanted reset into the local copy; tried again later if storage had no room for it. */
  private applyReset(slug: string): void {
    const wanted = this.resets.get(slug);
    if (wanted === undefined) return;
    const game = this.store.readGame(slug);
    if (game.epoch >= wanted) { this.resets.delete(slug); return; }
    const next: LocalGame = { epoch: wanted, records: [], serverAt: game.serverAt, syncedAt: game.syncedAt, derived: true };
    if (this.store.writeGame(slug, next)) this.resets.delete(slug);
  }

  // ---------------------------------------------------------------------------------------- records and hint
  /**
   * Bring the local records up to the game's own save (through its adapter). A record only ever rises here;
   * what changed gets "now". The very first reading of a save that predates sync gets the old stamp instead,
   * so it does not pose as something just played.
   */
  refresh(slug: string, adapter: ProgressAdapter | undefined | null): void {
    this.applyReset(slug);
    if (!adapter || this.store.frozen()) return;
    const storage = this.store.gameStorage(slug);
    let listed: ProgressRecord[], unit: string | undefined;
    try { listed = sanitizeRecords(adapter.toRecords(storage)); } catch { return; }
    try { unit = adapter.resumeUnit?.(storage); } catch { unit = undefined; }
    const game = this.store.readGame(slug), first = !game.derived, now = first ? OLD_TIME : this.store.now();
    const have = new Map(game.records.map((record) => [record.unit, record]));
    let changed = first, cleared = false;
    for (const candidate of listed) {
      if (candidate.unit === '') continue; // the whole-game record is the shell's
      const old = have.get(candidate.unit);
      const next = old ? mergeRecord(old, { ...candidate, updatedAt: old.updatedAt, kind: candidate.kind }) : { ...candidate };
      next.kind = candidate.kind;
      if (next.status === 2 && next.plays === 0) next.plays = 1;
      const rose = !old || next.status !== old.status || next.stars !== old.stars || next.best !== old.best || next.better !== old.better || next.kind !== old.kind || next.plays !== old.plays;
      if (!rose) continue;
      next.updatedAt = Math.max(now, candidate.updatedAt, old?.updatedAt ?? 0);
      if (next.status === 2 && !next.firstClearedAt) next.firstClearedAt = now;
      if (next.status === 2 && old?.status !== 2 && !first) cleared = true;
      have.set(next.unit, next);
      changed = true;
    }
    // (a game nobody has played yet has no "continue" point worth telling the account)
    if (unit !== undefined && isUnit(unit) && unit !== game.resume?.unit && have.size > 0) { game.resume = { unit, t: Math.max(now, (game.resume?.t ?? 0) + (first ? 0 : 1)) }; changed = true; }
    if (!changed) { this.relabel(slug, adapter); return; }
    game.records = [...have.values()].sort((a, b) => (a.unit < b.unit ? -1 : a.unit > b.unit ? 1 : 0));
    game.derived = true;
    this.store.writeGame(slug, game);
    this.store.markDirty(slug);
    this.relabel(slug, adapter);
    if (cleared) this.clearedForTheFirstTime();
  }
  /**
   * Keep the game's own name for its "continue" unit next to its records ("Hole 3", "第 3 洞"), so the home page
   * can show it without loading any game code. Asked again whenever the unit changes; a unit the game has no
   * name for is remembered as nameless. Display only: it is not sent and does not mark the game as changed.
   */
  private relabel(slug: string, adapter: ProgressAdapter | undefined | null): boolean {
    if (!adapter || this.store.frozen()) return false;
    const game = this.store.readGame(slug), unit = summarize(game).lastUnit;
    const name = (lang: 'en' | 'zh'): string => { try { const text = unit ? adapter.label?.(unit, lang) : undefined; return typeof text === 'string' ? text.trim() : ''; } catch { return ''; } };
    const next = { unit, en: name('en'), zh: name('zh') };
    if (game.label && game.label.unit === next.unit && game.label.en === next.en && game.label.zh === next.zh) return false;
    game.label = next;
    return this.store.writeGame(slug, game);
  }
  /**
   * Name the "continue" units of these games (the ones the page is showing without a name: saves and records
   * that arrived before this device asked the game). A save from before records existed is read into records
   * here, as opening the game would (with the old stamp: it does not pose as just played), so a returning player
   * sees where they are in every game at once. Loads each game's small adapter file, not the game. True when
   * something was added, so the caller repaints.
   */
  async labelGames(slugs: readonly string[]): Promise<boolean> {
    let named = false;
    for (const slug of slugs) {
      let adapter = this.adapters.get(slug);
      if (adapter === undefined && this.env.adapterFor) {
        try { adapter = (await this.env.adapterFor(slug)) ?? null; } catch { continue; }
        this.adapters.set(slug, adapter);
        this.store.setDeviceKeys(slug, adapter?.deviceKeys);
      }
      if (!adapter) continue;
      const before = this.store.readGame(slug).derived;
      if (!before && !this.running(slug) && !this.store.runningElsewhere(slug)) this.refresh(slug, adapter);
      if (this.relabel(slug, adapter) || this.store.readGame(slug).derived !== before) named = true;
    }
    return named;
  }
  private clearedForTheFirstTime(): void {
    if (this.user || this.store.meta().hint !== 0) return;
    this.store.setMeta({ hint: 1 });
    for (const listener of [...this.hintListeners]) { try { listener(); } catch { /* optional */ } }
  }
  /** The one-time "sign in to keep it" hint is waiting to be shown. */
  hintDue(): boolean { return !this.user && this.store.meta().hint === 1; }
  hintShown(): void { if (this.store.meta().hint !== 2) this.store.setMeta({ hint: 2 }); }

  private absorb(slug: string, adapter: ProgressAdapter | undefined | null): void {
    if (!adapter) return;
    try { adapter.absorb(this.store.gameStorage(slug), this.store.readGame(slug).records); } catch { /* a faulty adapter must not stop the game */ }
  }
  /** Write a merge result into the local copy, then let the adapter raise the save to the merged records. */
  private applyMerged(slug: string, local: GameProgress, final: GameProgress, adapter: ProgressAdapter | undefined | null): void {
    this.store.applyFinal(slug, final, local);
    if (final.epoch !== local.epoch) this.store.clearShellBest(slug);
    this.absorb(slug, adapter);
    this.relabel(slug, adapter);
  }

  // ------------------------------------------------------------------------------------------------ pushing
  private schedule(slug: string, delay = PUSH_DEBOUNCE_MS, urgent = false): void {
    if (!urgent && !this.running(slug)) return;
    const existing = this.debounces.get(slug);
    if (existing && existing.urgent && !urgent) return; // a reset is on its way out: later writes ride along, they do not delay it
    if (existing) this.env.clearTimeout(existing.handle);
    this.debounces.set(slug, { urgent, handle: this.env.setTimeout(() => { this.debounces.delete(slug); this.tick(slug); }, delay) });
  }
  private tick(slug: string): void {
    const session = this.sessions.get(slug);
    if (session?.phase === 'running') this.store.touchLease(slug);
    this.followed.delete(slug);
    this.refresh(slug, session ? session.adapter : this.adapters.get(slug));
    if (this.canSync() && this.store.isDirty(slug) && this.retryAt <= this.store.now()) void this.syncGame(slug);
    this.notify();
  }

  /**
   * The page is being hidden or closed: send what the running game has, in a request that outlives the page.
   * `leaving` (pagehide: a reload, a navigation, a closed tab) also gives up this tab's claim on the game, so
   * the page that comes next is not told the game is "running elsewhere".
   */
  flush(keepalive = true, leaving = false): void {
    for (const session of this.sessions.values()) {
      if (session.phase !== 'running') continue;
      this.refresh(session.slug, session.adapter);
      if (this.canSync() && this.store.isDirty(session.slug)) void this.syncGame(session.slug, keepalive);
      if (leaving) this.store.dropLease(session.slug);
    }
  }
  /** The page is shown again (it came back from the back/forward cache): the running game is claimed again. */
  shown(): void { for (const session of this.sessions.values()) if (session.phase === 'running') this.store.touchLease(session.slug); }
  /** Push every game with unconfirmed changes and wait for it, but no longer than `capMs` (before signing out). */
  async flushAll(capMs: number): Promise<void> {
    if (!this.canSync()) return;
    const work = Promise.all(this.store.slugs().filter((slug) => this.store.isDirty(slug)).map((slug) => this.syncGame(slug).catch(() => undefined)));
    await new Promise<void>((resolve) => { const timer = this.env.setTimeout(resolve, capMs); void work.then(() => { this.env.clearTimeout(timer); resolve(); }); });
  }

  /**
   * Exchange with the account, in the background: ask what it holds (one request), then push every game with
   * unconfirmed changes and fetch every game that changed there, a few at a time.
   */
  async syncAll(): Promise<void> {
    if (!this.canSync() || this.allRunning || this.limitedUntil > this.store.now()) return;
    const gen = this.gen;
    this.allRunning = true;
    try {
      const response = await this.call('GET', '/api/progress');
      if (!response || gen !== this.gen) return;
      const remote = new Map<string, number>();
      try {
        const body = await response.json() as { games?: Record<string, { updatedAt?: unknown }> };
        for (const [slug, info] of Object.entries(body?.games ?? {})) if (isGameSlug(slug)) remote.set(slug, typeof info?.updatedAt === 'number' ? info.updatedAt : 0);
      } catch { this.networkFailed(); return; }
      if (gen !== this.gen) return;
      this.succeeded();
      const local = this.store.slugs();
      const targets = [...new Set([...local, ...remote.keys()])].filter((slug) => this.store.isDirty(slug) || (remote.has(slug) && remote.get(slug) !== this.store.readGame(slug).serverAt)).sort();
      let next = 0;
      const worker = async () => {
        while (next < targets.length && gen === this.gen && this.failures === 0 && this.limitedUntil <= this.store.now()) {
          const slug = targets[next]; next += 1;
          await this.syncGame(slug).catch(() => undefined);
        }
      };
      await Promise.all(Array.from({ length: SIGN_IN_PARALLEL }, worker));
    } finally {
      if (gen === this.gen) this.allRunning = false;
      this.notify();
    }
  }
  /** The browser is back online. */
  retryNow(): void {
    if (this.failures === 0 || !this.canSync()) return;
    if (this.retryTimer !== undefined) { this.env.clearTimeout(this.retryTimer); this.retryTimer = undefined; }
    this.retryAt = 0;
    void this.syncAll();
  }

  private syncGame(slug: string, keepalive = false): Promise<void> {
    if (!keepalive) {
      const running = this.inflight.get(slug);
      if (running) { this.again.add(slug); return running; }
    }
    const gen = this.gen;
    const run = this.exchange(slug, keepalive).catch(() => undefined).then(() => {
      if (keepalive || gen !== this.gen) return;
      this.inflight.delete(slug);
      if (this.again.delete(slug) && this.canSync() && this.failures === 0 && this.limitedUntil <= this.store.now()) void this.syncGame(slug);
    });
    if (!keepalive) this.inflight.set(slug, run);
    return run;
  }

  private async exchange(slug: string, keepalive: boolean): Promise<void> {
    if (!this.canSync() || !isGameSlug(slug) || this.limitedUntil > this.store.now()) return;
    const gen = this.gen;
    let adapter = this.adapters.get(slug);
    if (adapter === undefined) {
      if (this.env.adapterFor) {
        try { adapter = (await this.env.adapterFor(slug)) ?? null; } catch { this.networkFailed(); return; }
        if (gen !== this.gen) return;
      } else adapter = null;
      this.adapters.set(slug, adapter);
      this.store.setDeviceKeys(slug, adapter?.deviceKeys);
    }
    this.refresh(slug, adapter);
    const local = this.store.localGame(slug);
    const fetchOnly = isEmptyGame(local);
    const fitted = fitToLimits(local);
    const body = JSON.stringify({ ...fitted.game, updatedAt: 0 });
    const bytes = utf8Bytes(body);
    if (!fetchOnly) {
      if (bytes > LIMITS.bodyBytes) { this.refused.set(slug, { status: 413, bytes }); this.notify(); return; }
      const refused = this.refused.get(slug);
      if (refused && (refused.status !== 413 || bytes >= refused.bytes)) return; // refused before: wait until it is smaller
    }
    const seq = this.store.seq(slug);
    const response = await this.call(fetchOnly ? 'GET' : 'PUT', `/api/progress/${slug}`, fetchOnly ? undefined : body, keepalive && bytes <= KEEPALIVE_BYTES, (status) => {
      if (status !== 413 && status !== 400 && status !== 422) return false;
      this.refused.set(slug, { status, bytes });
      return true;
    });
    if (!response || gen !== this.gen) return;
    let merged: GameProgress;
    try { merged = sanitizeGame(await response.json()); } catch { this.networkFailed(); return; }
    if (gen !== this.gen || !this.canSync()) return;
    this.succeeded();
    this.refused.delete(slug);
    this.receive(slug, merged, fitted.game, adapter, seq);
    this.notify();
  }

  /** A merged reply for a game. Applied at once unless the game is running (here or in another tab): then kept. */
  private receive(slug: string, merged: GameProgress, sent: GameProgress, adapter: ProgressAdapter | null, seq: number): void {
    const local = this.store.localGame(slug);
    const final = mergeGame(local, merged);
    if (this.running(slug) || this.store.runningElsewhere(slug)) {
      if (sameGame(final, local)) this.store.clearPending(slug); else this.store.setPending(slug, merged);
    } else {
      if (!sameGame(final, local)) this.applyMerged(slug, local, final, adapter); else this.absorb(slug, adapter);
      this.store.clearPending(slug);
    }
    const game = this.store.readGame(slug);
    game.serverAt = merged.updatedAt; game.syncedAt = this.store.now();
    this.store.writeGame(slug, game);
    if (this.store.seq(slug) === seq) { if (sameGame(mergeGame(sent, merged), merged)) this.store.clearDirty(slug); }
    else if (!this.running(slug) && !this.followed.has(slug)) { this.followed.add(slug); this.again.add(slug); } // the adapter raised the save: send that once
  }

  /**
   * One request. Returns the response when it is a success; otherwise handles the failure (and returns
   * undefined): 401 ends the session, 429 waits as long as the server says, a refusal of the body is left to
   * `refusal`, anything else is "offline" with a growing wait. Nothing here retries by itself in a loop.
   */
  private async call(method: string, path: string, body?: string, keepalive = false, refusal?: (status: number) => boolean): Promise<Response | undefined> {
    const gen = this.gen;
    const headers: Record<string, string> = { Authorization: `Bearer ${this.env.token() ?? ''}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    this.busy += 1; this.notify();
    let response: Response | undefined;
    try {
      response = await new Promise<Response>((resolve, reject) => {
        const timer = this.env.setTimeout(() => reject(new Error('timeout')), REQUEST_TIMEOUT_MS);
        this.env.fetch(`${this.env.apiBase}${path}`, { method, headers, ...(body !== undefined ? { body } : {}), ...(keepalive ? { keepalive: true } : {}) })
          .then((value) => { this.env.clearTimeout(timer); resolve(value); }, (error) => { this.env.clearTimeout(timer); reject(error); });
      });
    } catch { response = undefined; }
    if (gen !== this.gen) return undefined;
    this.busy = Math.max(0, this.busy - 1);
    if (!response) { this.networkFailed(); return undefined; }
    if (response.status === 401) { this.unauthorized(); return undefined; }
    if (response.status === 429) { this.rateLimited(response); return undefined; }
    if (refusal?.(response.status)) { this.notify(); return undefined; }
    if (!response.ok) { this.networkFailed(); return undefined; }
    return response;
  }
  private succeeded(): void {
    this.failures = 0; this.retryAt = 0; this.lastOkAt = this.store.now();
    if (this.retryTimer !== undefined && this.limitedUntil <= this.store.now()) { this.env.clearTimeout(this.retryTimer); this.retryTimer = undefined; }
  }
  private armRetry(delay: number): void {
    if (this.retryTimer !== undefined) this.env.clearTimeout(this.retryTimer);
    this.retryAt = this.store.now() + delay;
    this.retryTimer = this.env.setTimeout(() => { this.retryTimer = undefined; this.retryAt = 0; void this.syncAll(); }, delay);
  }
  private networkFailed(): void {
    this.failures += 1;
    this.armRetry(Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.min(this.failures - 1, 20)));
    this.notify();
  }
  private rateLimited(response: Response): void {
    const seconds = Number(response.headers.get('Retry-After'));
    const wait = Number.isFinite(seconds) && seconds > 0 ? Math.min(RATE_LIMIT_MAX_MS, seconds * 1000) : RATE_LIMIT_DEFAULT_MS;
    this.limitedUntil = this.store.now() + wait;
    this.armRetry(wait);
    this.notify();
  }
  private unauthorized(): void {
    this.cancelNetwork();
    this.user = undefined;
    try { this.env.onUnauthorized?.(); } catch { /* optional */ }
    this.notify();
  }

  // --------------------------------------------------------------------------------------------- forgetting
  /**
   * "Forget" in the progress list. Signed in, it is a reset that reaches every device: this device's copy is
   * cleared and a new, empty epoch is pushed, so other devices replace theirs at their next sync (the DELETE
   * endpoints are not used: a device that still held the game would simply upload it again). It needs no
   * network to take effect here; the push follows when it can. Signed out, only this device's copy is cleared
   * and no epoch is started: a guest must never be able to empty an account they sign in to later.
   */
  async forgetGame(slug: string): Promise<boolean> {
    if (this.store.frozen() || this.sessions.has(slug) || (this.user && !this.canSync())) return false;
    const gen = this.gen;
    for (let round = 0; round < 3; round += 1) {
      const epoch = this.store.readGame(slug).epoch;
      this.store.wipeLive(slug);
      this.refused.delete(slug); this.resets.delete(slug); this.followed.delete(slug);
      if (!this.user) break;
      this.store.writeGame(slug, { epoch: epoch + 1, records: [], serverAt: 0, syncedAt: 0, derived: true });
      this.store.markDirty(slug);
      if (this.retryAt > this.store.now() || this.env.online?.() === false) break;
      await this.syncGame(slug);
      if (gen !== this.gen) return true;
      // The account was at a later epoch than this device knew: what came back replaced the empty copy. Again.
      const now = this.store.localGame(slug);
      if (now.records.length === 0 && Object.keys(now.keys).length === 0) break;
    }
    this.notify();
    return true;
  }
  /** Forget every game: those on this device and, signed in, those only the account holds (it is asked first). */
  async forgetEverything(): Promise<boolean> {
    if (this.store.frozen() || this.sessions.size > 0 || (this.user && !this.canSync())) return false;
    const gen = this.gen;
    if (this.user) {
      const response = await this.call('GET', '/api/progress');
      if (!response || gen !== this.gen) return false;
      try {
        const body = await response.json() as { games?: Record<string, { epoch?: unknown }> };
        for (const [slug, info] of Object.entries(body?.games ?? {})) {
          if (!isGameSlug(slug)) continue;
          const game = this.store.readGame(slug), epoch = typeof info?.epoch === 'number' && Number.isSafeInteger(info.epoch) ? info.epoch : 0;
          this.store.writeGame(slug, { ...game, epoch: Math.max(epoch, game.epoch) }); // (also makes a game only the account holds known here)
        }
      } catch { return false; }
      if (gen !== this.gen) return false;
    }
    await Promise.all(this.store.slugs(true).map((slug) => this.forgetGame(slug))); // (a game of which only device data is left, too)
    this.notify();
    return true;
  }
}

export { emptyGame };
