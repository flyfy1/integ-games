import { describe, expect, it } from 'vitest';
import { BOT_DELAY, botPace, botPlan, type BotLevel } from '../src/games/plus-pals/bot';
import { MAX_STEP, TIER_CAP, TIER_LIMITS, generate, generateVersusPair, type Tier } from '../src/games/plus-pals/generate';
import { LEVELS } from '../src/games/plus-pals/levels';
import { initialState, isWon } from '../src/games/plus-pals/rules';
import { analyze, par } from '../src/games/plus-pals/solver';
import type { Puzzle, State } from '../src/games/plus-pals/types';
import { bruteDistance, play, rng } from './plus-pals-helpers';

const TIERS: Tier[] = ['sprout', 'sapling', 'tree'];
const STEPS = Array.from({ length: MAX_STEP + 1 }, (_, i) => i);
const SEEDS = 60;

function expectValid(p: Puzzle, tier: Tier, note: string) {
  const lim = TIER_LIMITS[tier];
  expect(p.cap, note).toBe(TIER_CAP[tier]);
  expect(p.cols <= 4 && p.rows <= 3, note).toBe(true);
  expect(p.pieces.length, note).toBeGreaterThanOrEqual(lim.minPals);
  expect(p.pieces.length, note).toBeLessThanOrEqual(lim.maxPals);
  expect(p.monsters.length, note).toBeGreaterThanOrEqual(1);
  expect(p.monsters.length, note).toBeLessThanOrEqual(lim.maxMonsters);
  const cells = p.pieces.map(q => q.cell);
  expect(new Set(cells).size, note).toBe(cells.length);
  for (const q of p.pieces) { expect(q.value >= 1 && q.value <= p.cap, note).toBe(true); expect(q.cell >= 0 && q.cell < p.cols * p.rows, note).toBe(true); }
  for (const m of p.monsters) expect(m >= 1 && m <= p.cap, note).toBe(true);
  if (!lim.gimmicks) expect([p.adjacency, p.scissors], note).toEqual([false, 0]);
  expect(p.scissors, note).toBeLessThanOrEqual(1);
  expect(par(p), note).toBeGreaterThanOrEqual(2);
}

describe('plus pals generator', () => {
  it.each(TIERS)('%s: every puzzle over 300 seeds is solvable and inside the tier', tier => {
    const seen = new Set<string>();
    let adjacency = 0, scissors = 0, twoMonsters = 0, extras = 0;
    for (const step of STEPS) for (let seed = 1; seed <= SEEDS; seed += 1) {
      const p = generate(rng(seed * 31 + step), { tier, step });
      const note = `${tier} step ${step} seed ${seed}: ${JSON.stringify(p)}`;
      expectValid(p, tier, note);
      const a = analyze(p);
      if (p.scissors) { scissors += 1; expect(a.needsScissors, note).toBe(true); }
      if (p.adjacency) adjacency += 1;
      if (p.monsters.length > 1) twoMonsters += 1;
      if (p.pieces.reduce((n, q) => n + q.value, 0) > p.monsters.reduce((n, m) => n + m, 0)) extras += 1;
      // From step 1 there is a way to go wrong (a two-pal sprout puzzle cannot have one).
      if (step >= 1 && p.pieces.length > 2) expect(a.first.winning, note).toBeLessThan(a.first.legal);
      seen.add(JSON.stringify(p));
    }
    expect(seen.size).toBeGreaterThan(tier === 'sprout' ? 25 : 200);
    expect(extras).toBeGreaterThan(40);
    if (tier === 'sprout') expect(twoMonsters).toBe(0);
    else expect(twoMonsters).toBeGreaterThan(40);
    if (tier === 'tree') { expect(adjacency).toBeGreaterThan(15); expect(scissors).toBeGreaterThan(15); }
  });

  it('agrees with the brute-force search on what it hands out', () => {
    for (const tier of TIERS) for (let seed = 1; seed <= 25; seed += 1) {
      const p = generate(rng(seed), { tier, step: seed % (MAX_STEP + 1) });
      expect(par(p), JSON.stringify(p)).toBe(bruteDistance(initialState(p)));
    }
  });

  it('is deterministic for a seed and clamps the step', () => {
    for (const tier of TIERS) for (let seed = 1; seed <= 20; seed += 1) {
      expect(generate(rng(seed), { tier, step: 2 })).toEqual(generate(rng(seed), { tier, step: 2 }));
      expect(generate(rng(seed), { tier, step: 99 })).toEqual(generate(rng(seed), { tier, step: MAX_STEP }));
      expect(generate(rng(seed), { tier, step: -3 })).toEqual(generate(rng(seed), { tier }));
    }
  });

  it('gets harder with the step: more pals and longer lines on average', () => {
    for (const tier of TIERS) {
      const mean = (step: number, f: (p: Puzzle) => number) => { let n = 0; for (let seed = 1; seed <= SEEDS; seed += 1) n += f(generate(rng(seed * 7), { tier, step })); return n / SEEDS; };
      expect(mean(MAX_STEP, p => p.pieces.length), tier).toBeGreaterThan(mean(0, p => p.pieces.length));
      if (tier !== 'sprout') expect(mean(MAX_STEP, par), tier).toBeGreaterThan(mean(0, par));
    }
  });

  it('makes a fair versus pair: one monster with the same number, the same par, each side in its own tier', () => {
    for (const a of TIERS) for (const b of TIERS) for (let seed = 1; seed <= 40; seed += 1) {
      const [pa, pb] = generateVersusPair(rng(seed * 13), a, b);
      const note = `${a} vs ${b} seed ${seed}: ${JSON.stringify([pa, pb])}`;
      expectValid(pa, a, note);
      expectValid(pb, b, note);
      expect(pa.monsters, note).toHaveLength(1);
      expect(pb.monsters, note).toEqual(pa.monsters);
      expect(pa.monsters[0], note).toBeLessThanOrEqual(Math.min(TIER_CAP[a], TIER_CAP[b]));
      expect(par(pb), note).toBe(par(pa));
      expect([pa.adjacency, pa.scissors, pb.adjacency, pb.scissors], note).toEqual([false, 0, false, 0]);
      if (a === b) expect(pb.pieces.map(q => q.value).sort(), note).toEqual(pa.pieces.map(q => q.value).sort());
      expect(generateVersusPair(rng(seed * 13), a, b), note).toEqual([pa, pb]);
    }
  });
});

/** Play a whole puzzle the way the versus screen would: apply each step, keep an undo stack, add up the delays. */
function runBot(p: Puzzle, level: BotLevel, seed: number) {
  const r = rng(seed);
  const history: State[] = [];
  let s = initialState(p), steps = 0, undos = 0, time = 0, moves = 0;
  while (!isWon(s)) {
    const plan = botPlan(s, level, r);
    expect(plan.length, 'the bot always has something to do before the win').toBeGreaterThan(0);
    for (const step of plan) {
      steps += 1; time += step.delay;
      expect(step.delay).toBeGreaterThan(0);
      if (step.t === 'undo') { undos += 1; s = history.pop()!; expect(s).toBeDefined(); } else { history.push(s); s = play(s, step.move); moves += 1; }
    }
    if (steps > 400) throw new Error(`bot did not finish ${JSON.stringify(p)}`);
  }
  return { steps, undos, time, moves };
}

describe('plus pals bot', () => {
  const puzzles: Puzzle[] = [...LEVELS, ...TIERS.flatMap(tier => STEPS.flatMap(step => [1, 2, 3, 4].map(seed => generate(rng(seed * 101 + step), { tier, step }))))];

  it.each(['easy', 'normal', 'hard'] as BotLevel[])('%s always finishes, on every campaign level and 60 generated puzzles', level => {
    let undos = 0, extra = 0;
    puzzles.forEach((p, i) => {
      const run = runBot(p, level, i + 1);
      undos += run.undos;
      extra += run.moves - run.undos - par(p);
      if (level === 'hard') { expect(run.steps).toBe(par(p)); expect(run.time).toBeLessThanOrEqual(par(p) * BOT_DELAY.hard[1]); }
      if (level !== 'easy') expect(run.undos).toBe(0);
    });
    // Easy fumbles and takes it back; normal wanders; neither is ever stuck for good.
    if (level === 'easy') { expect(undos).toBeGreaterThan(10); expect(extra).toBe(0); }
    if (level === 'normal') expect(extra).toBeGreaterThan(0);
    if (level === 'hard') expect(extra).toBe(0);
  });

  it('is pure: the same state and rng give the same plan, and the state is not touched', () => {
    const s = initialState(LEVELS[20]);
    const before = JSON.stringify(s);
    for (const level of ['easy', 'normal', 'hard'] as BotLevel[]) expect(botPlan(s, level, rng(5))).toEqual(botPlan(s, level, rng(5)));
    expect(JSON.stringify(s)).toBe(before);
  });

  it('answers a won state with nothing and a dead end with an undo', () => {
    const s = initialState(LEVELS[16]);
    const dead = play(s, { t: 'merge', a: 1, b: 3 });
    expect(botPlan(dead, 'hard', rng(1)).map(x => x.t)).toEqual(['undo']);
    let won = s;
    for (let plan = botPlan(won, 'hard', rng(1)); plan.length; plan = botPlan(won, 'hard', rng(1))) for (const step of plan) if (step.t === 'move') won = play(won, step.move);
    expect(isWon(won)).toBe(true);
    expect(botPlan(won, 'easy', rng(1))).toEqual([]);
  });

  it('easy is the slowest and hard the fastest', () => {
    expect(BOT_DELAY.easy[0]).toBeGreaterThan(BOT_DELAY.normal[1]);
    expect(BOT_DELAY.normal[0]).toBeGreaterThan(BOT_DELAY.hard[1]);
    expect(botPace('easy', 3)).toBeGreaterThan(botPace('normal', 3));
    for (const level of ['easy', 'normal', 'hard'] as BotLevel[]) for (let seed = 1; seed <= 30; seed += 1) for (const step of botPlan(initialState(LEVELS[9]), level, rng(seed))) {
      if (step.t === 'move') { expect(step.delay).toBeGreaterThanOrEqual(BOT_DELAY[level][0]); expect(step.delay).toBeLessThanOrEqual(BOT_DELAY[level][1]); }
    }
  });
});
