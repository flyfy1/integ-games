import type { ProgressRecord } from './progress';

/** Shared, intentionally small boundary between the arcade shell and games. */
/** Internal game-module grouping retained for backwards-compatible game metadata. */
export type GameModuleCategory = 'puzzle' | 'arcade' | 'action' | 'cards-logic';

/** Visitor-facing, mechanic-led arcade taxonomy. */
export type GameCategory = 'puzzle-strategy' | 'match-build' | 'quick-reflex' | 'action-adventure';

export type GameMeta = {
  slug: string;
  title: string;
  category: GameModuleCategory;
  description: string;
  instructions: string;
  accent: string;
  mechanic: string;
};

/** What the page says about a game, in one language. */
export type GameCatalogText = { title: string; description: string; instructions: string; mechanic: string; traits: readonly [string, string] };

export type GameCatalogEntry = GameMeta & {
  primaryCategory: GameCategory;
  traits: readonly [string, string];
  recommendations: readonly [string, string, string, string];
  /** The same words in Simplified Chinese (the top-level fields are English: SEO, share pages, analytics). */
  zh: GameCatalogText;
};

export type GameStorage = {
  get<T>(key: string, fallback: T): T;
  set<T>(key: string, value: T): void;
  remove(key: string): void;
};

export type GameSound = {
  play(kind: 'tap' | 'move' | 'merge' | 'collect' | 'clear' | 'jump' | 'shoot' | 'hit' | 'upgrade' | 'success' | 'fail'): void;
  setMuted(muted: boolean): void;
  stop(): void;
  readonly muted: boolean;
};

export type GameServices = {
  storage: GameStorage;
  sound: GameSound;
  random: () => number;
  reportScore(score: number): void;
  reportComplete(progress?: number): void;
  /**
   * A round is over (won, lost or drawn): the analytics `game_complete`. Call once per round, at the moment it
   * ends; value = the round's score where there is one. Optional: games that never end simply do not call it.
   */
  reportEnd?(end?: { result?: 'win' | 'lose' | 'draw'; value?: number }): void;
  isReducedMotion: boolean;
  /** Analytics event (production only; params are numbers or short enums, never free text). */
  track?(name: string, params: Record<string, number | string>): void;
  /**
   * The game's own "reset progress": call it first, then clear the game's own keys. It starts a new epoch for
   * this game (docs/PROGRESS_SYNC.md), drops its records and its "continue" point, so the reset reaches the
   * player's other devices instead of being undone by them.
   */
  resetProgress?(): void;
  /**
   * The arcade's background music (src/core/music.ts), for a game that speaks: `duck(ms)` when a spoken line of
   * `ms` milliseconds starts, and the music drops under it and comes back by itself; `duck(0)` when the line is cut
   * short. Optional, and safe to call when there is no music.
   */
  music?: { duck(ms: number): void };
};

/**
 * How a level game shows its levels to the account (docs/PROGRESS_SYNC.md, how-to in docs/PROGRESS_ADAPTERS.md).
 * It lives in `src/games/<slug>/progress-adapter.ts` (default export) so the shell can load it without the game.
 */
export type ProgressAdapter = {
  /** Read the game's own save (through the storage it is given) and list its units. Pure, no side effects. */
  toRecords(storage: GameStorage): ProgressRecord[];
  /** Raise the game's own save so it includes these (already merged) records: unlock what they clear, keep the
   *  better stars/bests. Must never lower anything in the save. Runs before mount. */
  absorb(storage: GameStorage, records: readonly ProgressRecord[]): void;
  /** The unit "continue" should open, read from the save (for example the last level played). */
  resumeUnit?(storage: GameStorage): string | undefined;
  /** A name a player can read for one of this game's units, in English or Chinese: "Hole 3", "Night 1-1", the
   *  level's own name where levels have names. Pure and cheap (the level list only): the shell calls it for the
   *  Continue row and "My progress" and keeps the answer. `undefined` for a unit the game does not know. */
  label?(unit: string, lang: 'en' | 'zh'): string | undefined;
  /** Keys in this game's storage that must not be synced. */
  deviceKeys?: readonly string[];
  /** Keys that hold level progress, i.e. what toRecords/absorb cover. On a merge the per-key newest-wins result
   *  is written first, then `absorb` raises it, so a stale copy of such a key can never lower progress. */
  progressKeys?: readonly string[];
};

export type GameController = {
  pause(): void;
  resume(): void;
  restart(): void;
  destroy(): void;
};

export type GameModule = {
  meta: GameMeta;
  mount(host: HTMLElement, services: GameServices): GameController;
  /** Level games: the adapter from the game's `progress-adapter.ts`. */
  progress?: ProgressAdapter;
};

export type GameModuleLoader = () => Promise<{ default: GameModule }>;
