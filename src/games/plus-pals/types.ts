/**
 * Plus Pals contract. Shared by rules, solver, levels, board, shell and versus. Change it only through the Lead.
 *
 * The game: number dumplings ("pals") sit on a small grid. Drag one onto another and they merge into their sum.
 * Feed a pal to a monster that wants exactly that number. Every monster fed = level won. Nothing ever fails:
 * a wrong move is refused with a reason, and undo is free.
 */
export type Lang = 'en' | 'zh';

export type Piece = { id: number; value: number; cell: number };
export type Monster = { id: number; want: number; fed: boolean };

/** A level or generated puzzle, as data. Cells are row-major indexes into a cols × rows grid. */
export type Puzzle = {
  cols: number; rows: number;
  pieces: readonly { value: number; cell: number }[];
  /** The numbers the monsters want, left to right. 1–3 monsters. */
  monsters: readonly number[];
  /** A merge above this is refused ("too big"). 5, 10 or 20. */
  cap: number;
  /** true: only orthogonally adjacent pals can merge (the result sits on the target's cell). */
  adjacency: boolean;
  /** How many scissor cuts the player has (0 in most levels). */
  scissors: number;
};

export type LevelDef = Puzzle & {
  /** '1-1' … '5-8'. */
  id: string;
  world: number;
  /** Fewest moves (merges + feeds + splits) that win; from the solver. */
  par: number;
  /** One short spoken/visible line when the level introduces something. */
  teach?: { en: string; zh: string };
};

export type State = {
  cols: number; rows: number; cap: number; adjacency: boolean;
  pieces: Piece[]; monsters: Monster[];
  scissors: number; moves: number; nextId: number;
};

export type Move =
  /** Pal `a` is dropped on pal `b`; the sum stays on b's cell and keeps b's id. */
  | { t: 'merge'; a: number; b: number }
  | { t: 'feed'; piece: number; monster: number }
  /** Cut `piece` into `left` (stays put, keeps the id) and value-left (new id, lands on empty `cell`). */
  | { t: 'split'; piece: number; left: number; cell: number };

export type Refusal = 'too-big' | 'not-adjacent' | 'too-many' | 'too-few' | 'already-fed' | 'no-scissors' | 'bad-split' | 'invalid';

export type MoveResult = { ok: true; state: State } | { ok: false; why: Refusal };

/** board.ts: one playable board in a host element. It owns its state, input, animation, sound and voice. */
export type BoardOptions = {
  puzzle: Puzzle;
  lang: Lang;
  /** Dots on each pal (ten-frame layout). Off for the hardest tier. */
  showDots: boolean;
  /** Speak "3 plus 2 is 5" on a merge. */
  voice: boolean;
  /** Rotate 180° for the far player in same-screen versus. */
  flipped?: boolean;
  /** Seed for the monster looks (see art.ts); one per monster, defaults to something stable. */
  monsterSeeds?: readonly number[];
  /** After every applied move (player, applyMove or undo). `move` is null for undo/reset. */
  onChange?(state: State, move: Move | null): void;
  /** A move the rules refused. `move` is what was tried (for a refused cut: the pal that was tapped). */
  onRefused?(why: Refusal, move: Move): void;
  /** Fired once, after the last monster's eating animation has finished. */
  onWin?(state: State): void;
};

export type BoardHandle = {
  getState(): State;
  /** Play a move from outside (bot, remote player), animated. Returns false when the rules refuse it. */
  applyMove(move: Move): boolean;
  undo(): boolean;
  canUndo(): boolean;
  reset(): void;
  /** Wiggle the pals/monster this move involves. */
  hint(move: Move): void;
  /** Arm the scissors: the next tap on a pal opens the split chooser. */
  armScissors(on: boolean): void;
  /**
   * Tell the board that no line wins from here: the hungry monsters look worried and glance aside, and the board
   * plays one soft cue. Optional so that stand-in boards need not have it; the real board always does.
   */
  setStuck?(on: boolean): void;
  setLocked(locked: boolean): void;
  setOptions(patch: Partial<Pick<BoardOptions, 'lang' | 'showDots' | 'voice'>>): void;
  destroy(): void;
};

/** audio.ts cues. The board plays its own; the shell plays the ui ones. */
export type Cue = 'tap' | 'pick' | 'merge' | 'gold' | 'refuse' | 'munch' | 'cut' | 'undo' | 'win' | 'star' | 'sticker' | 'point' | 'countdown' | 'go' | 'stuck';
export type MonsterMood = 'hungry' | 'happy' | 'no' | 'sleepy' | 'cheer' | 'worried';

/** The parent-corner difficulty (generate.ts) and the versus bot's strength (bot.ts), for everyone who codes against the contract. */
export type { Tier } from './generate';
export type { BotLevel } from './bot';
