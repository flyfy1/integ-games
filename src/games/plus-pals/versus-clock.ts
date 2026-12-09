/**
 * Timers for versus that can be frozen: the countdown, the robot's think time and the pauses between rounds all
 * run on one of these, so pausing the game stops every one of them where it is and `clear` leaves nothing behind.
 */
export type Clock = {
  /** Run `fn` after `ms` of unpaused time. Returns an id for `cancel`. */
  after(ms: number, fn: () => void): number;
  cancel(id: number): void;
  pause(): void;
  resume(): void;
  /** Drop every pending timer. */
  clear(): void;
  readonly paused: boolean;
  /** Pending timers (for tests). */
  readonly size: number;
};

type Entry = { fn: () => void; left: number; since: number; handle: ReturnType<typeof setTimeout> | null };

export function createClock(): Clock {
  const entries = new Map<number, Entry>();
  let paused = false, next = 1;
  const arm = (id: number, e: Entry) => {
    e.since = Date.now();
    e.handle = setTimeout(() => { entries.delete(id); e.handle = null; e.fn(); }, Math.max(0, e.left));
  };
  return {
    after(ms, fn) {
      const id = next++, e: Entry = { fn, left: ms, since: 0, handle: null };
      entries.set(id, e);
      if (!paused) arm(id, e);
      return id;
    },
    cancel(id) { const e = entries.get(id); if (!e) return; if (e.handle !== null) clearTimeout(e.handle); entries.delete(id); },
    pause() {
      if (paused) return;
      paused = true;
      for (const e of entries.values()) if (e.handle !== null) { clearTimeout(e.handle); e.handle = null; e.left = Math.max(0, e.left - (Date.now() - e.since)); }
    },
    resume() {
      if (!paused) return;
      paused = false;
      for (const [id, e] of entries) arm(id, e);
    },
    clear() { for (const e of entries.values()) if (e.handle !== null) clearTimeout(e.handle); entries.clear(); },
    get paused() { return paused; },
    get size() { return entries.size; }
  };
}
