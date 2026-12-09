/**
 * Frost Glide per-level difficulty stats: what one device did on each level, kept in the game's save. Pure: no DOM,
 * the clock is a parameter. report.ts sends the two anonymous events; index.ts drives the tracker and shows the table.
 *
 * Per level (LevelStat):
 *   attempts                    attempts started, ever: an attempt starts with the first slide after the level is
 *                               opened, reset, or won
 *   ms, hints, undos, resets    running totals of the effort spent while the level was not cleared yet, over every
 *                               attempt and every visit; they stop for good at the first clear
 *   first                       the first clear: its moves, how many attempts it took, and the totals above at that
 *                               moment. Never written for a level that was already cleared before stats existed.
 *   sent                        which anonymous events the backend took (204), so a reload does not send them again
 *   tries                       how many page loads sent each event; after three without a 204 it is given up
 *
 * Time is active time on the level, thinking included: it runs from the moment the level is on screen and playable,
 * before any slide, for as long as it stays so (no menu, stats view or win card over it, the tab visible, the game
 * not paused), on every visit until the first clear. A level's total stops at 30 minutes. Looking is not an attempt:
 * a level that was only studied (for a second or more) has time and no attempts, and no `start` is reported for it.
 */
import { levelCode, type LevelDef } from './levels';

export const MAX_MS = 30 * 60 * 1000;
/** A level that was only looked at gets a record once it was on screen this long (the shell decides, see index.ts). */
export const LOOK_MS = 1000;
export type Effort = { ms: number; hints: number; undos: number; resets: number };
export type FirstClear = Effort & { moves: number; attempts: number };
export type LevelStat = Effort & { attempts: number; first?: FirstClear; sent?: { start?: true; clear?: true }; tries?: { start?: number; clear?: number } };
export type Stats = Record<string, LevelStat>;

export const emptyStat = (): LevelStat => ({ attempts: 0, ms: 0, hints: 0, undos: 0, resets: 0 });

const count = (v: unknown, max = 1e6) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(max, Math.round(v)) : 0);
const effort = (r: Record<string, unknown>): Effort => ({ ms: count(r.ms, MAX_MS), hints: count(r.hints), undos: count(r.undos), resets: count(r.resets) });

/** Reads the stats out of a stored save: unknown levels and junk are dropped, numbers are clamped. */
export function sanitizeStats(raw: unknown, known: (id: string) => boolean): Stats {
  const out: Stats = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!known(id) || !v || typeof v !== 'object') continue;
    const r = v as Record<string, unknown>;
    const stat: LevelStat = { attempts: count(r.attempts), ...effort(r) };
    const f = r.first as Record<string, unknown> | undefined;
    if (f && typeof f === 'object' && count(f.moves) > 0) stat.first = { moves: count(f.moves), attempts: Math.max(1, count(f.attempts)), ...effort(f) };
    const s = r.sent as Record<string, unknown> | undefined;
    if (s && typeof s === 'object' && (s.start === true || s.clear === true)) stat.sent = { ...(s.start === true ? { start: true as const } : {}), ...(s.clear === true ? { clear: true as const } : {}) };
    const t = r.tries as Record<string, unknown> | undefined;
    if (t && typeof t === 'object' && (count(t.start) || count(t.clear))) stat.tries = { ...(count(t.start) ? { start: count(t.start, 99) } : {}), ...(count(t.clear) ? { clear: count(t.clear, 99) } : {}) };
    out[id] = stat;
  }
  return out;
}

export type Tracker = {
  /** A slide was made. True when it started a new attempt. */
  move(): boolean;
  undo(): void; reset(): void; hint(): void;
  /**
   * The level is on screen and playable right now (no card over it, tab visible, not paused) or not: the clock
   * follows, whether or not a slide has been made. A new tracker is not active until it is told so.
   */
  setActive(on: boolean): void;
  /** Adds the time since the last flush to the record (call before saving). */
  flush(): void;
  /** The winning slide. Returns the first-clear record when this was the first clear, else null. */
  win(moves: number): FirstClear | null;
  /** True while effort still counts: the level has not been cleared. */
  readonly counting: boolean;
};

/**
 * Follows one visit to one level and writes into its record. `cleared` is whether the level already has a best
 * score: then only attempts are counted (a level cleared before stats existed never gets a first-clear record).
 */
export function createTracker(stat: LevelStat, cleared: boolean, now: () => number): Tracker {
  let counting = !cleared && !stat.first;
  let inAttempt = false, active = false;
  let since: number | null = null;
  const flush = () => {
    if (since === null) return;
    const t = now(), d = t - since;
    since = t;
    if (counting && d > 0) stat.ms = Math.min(MAX_MS, Math.round(stat.ms + d));
  };
  return {
    get counting() { return counting; },
    move() {
      const fresh = !inAttempt;
      if (fresh) { inAttempt = true; stat.attempts++; }
      return fresh;
    },
    undo() { if (counting) stat.undos++; },
    reset() { inAttempt = false; if (counting) stat.resets++; },
    hint() { if (counting) stat.hints++; },
    setActive(on) {
      if (on === active) return;
      if (!on) { flush(); since = null; }
      active = on;
      if (on) since = now();
    },
    flush,
    win(moves) {
      flush();
      inAttempt = false;
      if (!counting) return null;
      counting = false;
      stat.first = { moves, attempts: Math.max(1, stat.attempts), ms: stat.ms, hints: stat.hints, undos: stat.undos, resets: stat.resets };
      return stat.first;
    }
  };
}

export type StatsRow = {
  /** Row-hash level id (the save key, and the `level` of the reported events). */
  id: string;
  /** Chapter-position, "3-4"; n is the 1-based place in play order. */
  level: string; n: number; chapter: number; name: string | null;
  par: number; cleared: boolean;
  /** Fewest moves so far, null while uncleared. */
  best: number | null;
  attempts: number;
  /** The first clear (null while uncleared, and for levels cleared before stats were kept). */
  first: FirstClear | null;
  /** Effort so far on a level that is not cleared yet (null once cleared). */
  open: Effort | null;
};

/** One row per level in play order: the stats view, the Copy button and the `__fg.stats()` debug hook all use it. */
export function statsRows(levels: readonly LevelDef[], best: Record<string, number>, stats: Stats): StatsRow[] {
  return levels.map((lv) => {
    const s = stats[lv.id], b = best[lv.id], cleared = b !== undefined;
    return {
      id: lv.id, level: levelCode(lv), n: lv.index + 1, chapter: lv.chapter + 1, name: lv.name?.en ?? null,
      par: lv.par, cleared, best: cleared ? b : null, attempts: s?.attempts ?? 0,
      first: s?.first ? { ...s.first } : null,
      open: cleared || !s ? null : { ms: s.ms, hints: s.hints, undos: s.undos, resets: s.resets }
    };
  });
}
export type StatsExport = { game: 'frost-glide'; v: 1; at: string; levels: StatsRow[] };
export const statsExport = (rows: StatsRow[], at = new Date()): StatsExport => ({ game: 'frost-glide', v: 1, at: at.toISOString(), levels: rows });

/** 75 000 -> "1:15". */
export function clock(ms: number): string {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
