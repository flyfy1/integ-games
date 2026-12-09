import type { Tier } from './progress';
import type { Puzzle } from './types';

/**
 * The shell's only door to the puzzle generator (Daily and Endless). TEMPORARY body: correct by construction
 * (pick each monster's number, break it into addends, sometimes add one pal nobody needs). No adjacency and no
 * scissors here. The Lead points `makePuzzle` at the brain's generate.ts when merging.
 */
export const MAX_STEP = 6;
/** Where an Endless run starts, and the fixed difficulty of the Daily. */
export const START_STEP = 1;
export const DAILY_STEP = 3;

type Recipe = { max: number; cap: number; monsters: number; addends: [number, number]; spare: boolean };
function recipe(tier: Tier, step: number): Recipe {
  if (tier === 'sprout') {
    const max = step < 2 ? 5 : step < 4 ? 7 : 10;
    return { max, cap: max <= 5 ? 5 : 10, monsters: step >= 6 ? 2 : 1, addends: [2, step >= 3 ? 3 : 2], spare: step >= 1 && step < 6 };
  }
  if (tier === 'sapling') {
    const monsters = step >= 3 ? 2 : 1;
    return { max: 10, cap: 10, monsters, addends: [2, step >= 1 ? 3 : 2], spare: monsters === 1 ? step >= 1 : step >= 5 };
  }
  const monsters = step >= 5 ? 3 : step >= 1 ? 2 : 1;
  return { max: step < 2 ? 10 : 20, cap: step < 2 ? 10 : 20, monsters, addends: [2, monsters === 3 ? 2 : 3], spare: step % 2 === 0 };
}

/** One solvable puzzle. `rng` is a 0–1 stream (seeded for the Daily), `step` 0…MAX_STEP is the drift within a tier. */
export function makePuzzle(rng: () => number, tier: Tier, step: number): Puzzle {
  const r = recipe(tier, Math.max(0, Math.min(MAX_STEP, Math.round(step))));
  const int = (lo: number, hi: number) => lo + Math.floor(rng() * (hi - lo + 1));
  const monsters: number[] = [], values: number[] = [];
  for (let m = 0; m < r.monsters; m += 1) {
    const parts = int(r.addends[0], r.addends[1]);
    const want = int(Math.max(parts, 3), r.max);
    monsters.push(want);
    // A random way to break `want` into `parts` pals of at least 1.
    let left = want;
    for (let i = parts; i > 1; i -= 1) { const v = int(1, Math.min(9, left - (i - 1))); values.push(v); left -= v; }
    while (left > 9) { const v = int(1, 9); values.push(v); left -= v; }
    values.push(left);
  }
  if (r.spare) values.push(int(1, Math.min(9, r.max - 1)));
  const cols = values.length <= 6 ? 3 : 4, rows = values.length <= 8 ? 2 : 3;
  const cells = Array.from({ length: cols * rows }, (_, i) => i);
  for (let i = cells.length - 1; i > 0; i -= 1) { const j = Math.floor(rng() * (i + 1)); [cells[i], cells[j]] = [cells[j], cells[i]]; }
  const pieces = values.map((value, i) => ({ value, cell: cells[i] })).sort((a, b) => a.cell - b.cell);
  return { cols, rows, pieces, monsters, cap: r.cap, adjacency: false, scissors: 0 };
}
