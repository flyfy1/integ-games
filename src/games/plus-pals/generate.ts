import { analyze, par } from './solver';
import type { Puzzle } from './types';

/**
 * Seeded puzzle generator for Daily, Endless and Versus. A puzzle is built backwards from its answer (each
 * monster's number is broken into pals, then extra pals are added, then perhaps two pals are glued into one that
 * needs the scissors) and is only returned after the solver has cleared it. Same rng stream, same puzzle.
 *
 * Tiers (the parent-corner difficulty):
 *   sprout  — sums to 5, one monster, 2–3 pals
 *   sapling — sums to 10, extra pals, sometimes two monsters, 3–5 pals
 *   tree    — sums to 20, up to three monsters and 6 pals, sometimes neighbours-only or scissors
 * `step` is the difficulty inside a tier, 0 (gentlest) … MAX_STEP; Endless raises it as the player succeeds.
 */
export type Tier = 'sprout' | 'sapling' | 'tree';
export type GenSpec = { tier: Tier; step?: number };
export const MAX_STEP = 4;
export const TIER_CAP: Record<Tier, number> = { sprout: 5, sapling: 10, tree: 20 };
/** Hard limits every generated puzzle of a tier stays inside (the tests hold the generator to these). */
export const TIER_LIMITS: Record<Tier, { minPals: number; maxPals: number; maxMonsters: number; gimmicks: boolean }> = {
  sprout: { minPals: 2, maxPals: 3, maxMonsters: 1, gimmicks: false },
  sapling: { minPals: 3, maxPals: 5, maxMonsters: 2, gimmicks: false },
  tree: { minPals: 3, maxPals: 6, maxMonsters: 3, gimmicks: true }
};

type Rng = () => number;
/** One way to build a puzzle: pals per monster, extra pals, and the special rule if any. */
type Shape = { groups: number[]; extras: number; rule?: 'adjacency' | 'scissors' };

const int = (rng: Rng, lo: number, hi: number) => lo + Math.floor(rng() * (hi - lo + 1));
const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)];
function shuffle<T>(rng: Rng, xs: T[]): T[] {
  for (let i = xs.length - 1; i > 0; i -= 1) { const j = Math.floor(rng() * (i + 1)); [xs[i], xs[j]] = [xs[j], xs[i]]; }
  return xs;
}

/** `total` as `parts` positive numbers, in random order. */
function breakUp(rng: Rng, total: number, parts: number): number[] {
  const cuts = shuffle(rng, Array.from({ length: total - 1 }, (_, i) => i + 1)).slice(0, parts - 1).sort((a, b) => a - b);
  return [...cuts, total].map((c, i) => c - (i ? cuts[i - 1] : 0));
}

const SHAPES: Record<Tier, Shape[][]> = {
  sprout: [
    [{ groups: [2], extras: 0 }],
    [{ groups: [2], extras: 0 }, { groups: [2], extras: 1 }],
    [{ groups: [2], extras: 1 }, { groups: [3], extras: 0 }],
    [{ groups: [2], extras: 1 }],
    [{ groups: [2], extras: 1 }]
  ],
  sapling: [
    [{ groups: [2], extras: 1 }],
    [{ groups: [2], extras: 2 }, { groups: [3], extras: 0 }, { groups: [3], extras: 1 }],
    [{ groups: [3], extras: 1 }, { groups: [2, 2], extras: 0 }, { groups: [2, 1], extras: 1 }],
    [{ groups: [2, 2], extras: 0 }, { groups: [2, 2], extras: 1 }, { groups: [3, 2], extras: 0 }],
    [{ groups: [2, 2], extras: 1 }, { groups: [3, 2], extras: 0 }]
  ],
  tree: [
    [{ groups: [2], extras: 2 }, { groups: [3], extras: 1 }, { groups: [2, 2], extras: 0 }],
    [{ groups: [2, 2], extras: 0 }, { groups: [2, 2], extras: 1 }, { groups: [3, 2], extras: 0 }],
    [{ groups: [3, 2], extras: 0 }, { groups: [2, 2], extras: 1 }, { groups: [2, 2], extras: 1, rule: 'adjacency' }, { groups: [3, 2], extras: 0, rule: 'scissors' }],
    [{ groups: [2, 2, 1], extras: 0 }, { groups: [2, 2, 2], extras: 0 }, { groups: [3, 2], extras: 0, rule: 'adjacency' }, { groups: [2, 2, 2], extras: 0, rule: 'scissors' }, { groups: [3, 2], extras: 1, rule: 'scissors' }],
    [{ groups: [2, 2, 2], extras: 0 }, { groups: [3, 2, 1], extras: 0 }, { groups: [2, 2, 2], extras: 0, rule: 'adjacency' }, { groups: [3, 2, 2], extras: 0, rule: 'scissors' }, { groups: [3, 2, 1], extras: 0, rule: 'adjacency' }]
  ]
};

/** The numbers a tier's monsters ask for. */
const WANTS: Record<Tier, [number, number]> = { sprout: [2, 5], sapling: [5, 10], tree: [9, 20] };

type Draft = { values: number[]; monsters: number[]; rule?: Shape['rule'] };

function draft(rng: Rng, tier: Tier, shape: Shape, fixedWant?: number, step = 0): Draft | null {
  const cap = TIER_CAP[tier];
  // "1 and 1 make 2" is only for the very first step.
  const [lo, hi] = [WANTS[tier][0] + (tier === 'sprout' && step > 0 ? 1 : 0), WANTS[tier][1]];
  const values: number[] = [];
  const monsters: number[] = [];
  shape.groups.forEach((size, i) => {
    const want = i === 0 && fixedWant !== undefined ? fixedWant : int(rng, Math.max(lo, size), hi);
    monsters.push(want);
    values.push(...breakUp(rng, want, size));
  });
  const top = Math.max(...monsters);
  for (let i = 0; i < shape.extras; i += 1) values.push(int(rng, 1, Math.min(cap, top) - 1));
  if (shape.rule === 'scissors') {
    // Glue two pals into one: now the level needs a cut.
    shuffle(rng, values);
    const a = values.pop()!, b = values.pop()!;
    if (a + b > cap) return null;
    values.push(a + b);
  }
  return { values, monsters: monsters.sort((a, b) => a - b), rule: shape.rule };
}

function layout(rng: Rng, tier: Tier, d: Draft): Puzzle {
  const n = d.values.length;
  const cols = tier === 'tree' && n >= 6 && d.rule !== 'adjacency' ? 4 : n <= 4 && d.rule === 'adjacency' ? 2 : 3;
  const rows = 2;
  const cells = shuffle(rng, Array.from({ length: cols * rows }, (_, i) => i)).slice(0, n);
  const values = shuffle(rng, [...d.values]);
  return {
    cols, rows, cap: TIER_CAP[tier], adjacency: d.rule === 'adjacency', scissors: d.rule === 'scissors' ? 1 : 0, monsters: d.monsters,
    pieces: values.map((value, i) => ({ value, cell: cells[i] })).sort((a, b) => a.cell - b.cell)
  };
}

/** The gentlest puzzle of a tier; only used if the dice fail many times in a row. */
function fallback(tier: Tier, want?: number): Puzzle {
  const w = want ?? { sprout: 3, sapling: 7, tree: 12 }[tier];
  const a = Math.max(1, Math.floor(w / 2));
  const pieces = [{ value: a, cell: 0 }, { value: w - a, cell: 2 }];
  if (tier !== 'sprout') pieces.push({ value: Math.max(1, w - a - 1) === a ? 1 : Math.max(1, w - a - 1), cell: 4 });
  return { cols: 3, rows: 2, cap: TIER_CAP[tier], adjacency: false, scissors: 0, monsters: [w], pieces };
}

function withinLimits(tier: Tier, p: Puzzle): boolean {
  const lim = TIER_LIMITS[tier];
  return p.pieces.length >= lim.minPals && p.pieces.length <= lim.maxPals && p.pieces.every(q => q.value >= 1 && q.value <= p.cap) && p.monsters.every(m => m <= p.cap);
}

const clampStep = (step: number | undefined) => Math.max(0, Math.min(MAX_STEP, Math.floor(step ?? 0)));

/** A solver-checked puzzle for a tier and difficulty step. Deterministic for a given rng stream. */
export function generate(rng: Rng, spec: GenSpec): Puzzle {
  const tier = spec.tier, step = clampStep(spec.step);
  const pals = (p: Puzzle) => p.pieces.length;
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const shape = pick(rng, SHAPES[tier][step]);
    const d = draft(rng, tier, shape, undefined, step);
    if (!d) continue;
    const p = layout(rng, tier, d);
    if (!withinLimits(tier, p)) continue;
    const a = analyze(p);
    // Solvable, not already solved by one feed, and no pal that is simply a monster's number in a one-monster puzzle.
    if (a.par < 2) continue;
    if (p.monsters.length === 1 && p.pieces.some(q => q.value === p.monsters[0])) continue;
    if (p.scissors > 0 && !a.needsScissors) continue;
    // From step 1 on there must be a way to go wrong; from step 3 on, at least as many wrong first moves as right ones.
    const wrong = a.first.legal - a.first.winning;
    if (step >= 1 && pals(p) > 2 && wrong < 1) continue;
    if (step >= 3 && wrong < a.first.winning && attempt < 200) continue;
    return p;
  }
  return fallback(tier);
}

/**
 * Two puzzles for a fair race, one per player, each in that player's tier. Both feed one monster that wants the
 * same number (taken from the easier tier's range, so the younger player can count it) and both have the same par.
 * The stronger tier gets more extra pals to look past. Same tier on both sides: the same pals on different cells.
 */
export function generateVersusPair(rng: Rng, tierA: Tier, tierB: Tier): [Puzzle, Puzzle] {
  const order: Tier[] = ['sprout', 'sapling', 'tree'];
  const low = order[Math.min(order.indexOf(tierA), order.indexOf(tierB))];
  const extras: Record<Tier, [number, number]> = { sprout: [0, 1], sapling: [1, 2], tree: [2, 3] };
  const side = (tier: Tier, want: number, size: number): Puzzle | null => {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const maxExtras = Math.min(extras[tier][1], TIER_LIMITS[tier].maxPals - size);
      const d = draft(rng, low, { groups: [size], extras: 0 }, want);
      if (!d) continue;
      // Extra pals come from the player's own tier, so a tree player sees teens next to a small target.
      for (let i = int(rng, Math.min(extras[tier][0], maxExtras), maxExtras); i > 0; i -= 1) d.values.push(int(rng, 1, tier === low ? Math.max(1, want - 1) : TIER_CAP[tier] - 1));
      if (d.values.length < TIER_LIMITS[tier].minPals) d.values.push(int(rng, 1, Math.max(1, want - 1)));
      const p = layout(rng, tier, d);
      if (withinLimits(tier, p) && par(p) === size) return p;
    }
    return null;
  };
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const [lo, hi] = WANTS[low];
    const size = low === 'sprout' ? (rng() < 0.75 ? 2 : 3) : int(rng, 2, 3);
    const want = int(rng, Math.max(lo, size + 1), hi);
    const a = side(tierA, want, size);
    if (!a) continue;
    if (tierA === tierB) {
      const cells = shuffle(rng, Array.from({ length: a.cols * a.rows }, (_, i) => i)).slice(0, a.pieces.length);
      const values = shuffle(rng, a.pieces.map(q => q.value));
      return [a, { ...a, pieces: values.map((value, i) => ({ value, cell: cells[i] })).sort((x, y) => x.cell - y.cell) }];
    }
    const b = side(tierB, want, size);
    if (b) return [a, b];
  }
  const w = { sprout: 4, sapling: 7, tree: 12 }[low];
  return [{ ...fallback(tierA, w), cap: TIER_CAP[tierA] }, { ...fallback(tierB, w), cap: TIER_CAP[tierB] }];
}
