# Frost Glide levels: pool, difficulty score, the set of 50

Written 2026-12-09. The level data is `src/games/frost-glide/level-data.ts` (5 chapters of 10). This note says how it
was produced, what the difficulty score is, and where the score is probably wrong.

**Read this first.** Everything below is computed from the game's own rules (`rules.ts`, `solver.ts`). The score is a
model of difficulty built from those numbers. No person has played these 50 levels; where this note says a level is
"easy" or "hard" it is either a number, or the designer's own opinion after solving a board by reasoning, and it says
which.

## Regenerate

```sh
npx vite-node scripts/frost-glide-gen.ts              # ~2 min on 16 cores: 144 jobs -> /tmp/agent-tasks/frost-glide/levels/pool.json (14,166 boards, 11 MB)
npx vite-node scripts/frost-glide-grade.ts -- pool    # the distribution tables below
npx vite-node scripts/frost-glide-grade.ts -- select  # chooses and orders 50 -> selection.json
npx vite-node scripts/frost-glide-grade.ts -- emit    # rewrites level-data.ts; names, tips and icons are kept (matched by rows)
npx vite-node scripts/frost-glide-grade.ts -- final   # the table of 50 below; exits 1 if a level breaks a hard rule
npx vite-node scripts/frost-glide-grade.ts -- show 4 7   # one level drawn, with metrics and a shortest solution
npx vitest run tests/frost-glide-levels.test.ts
```

- `scripts/frost-glide-metrics.ts` is the shared library: full state graph, idle-element test, `tidy()`, the 8
  rotations/mirrors, the difficulty signals and the score. It was ported from the prototype's `tools/gen.js` and
  imports the game's `rules.ts`, so there is one rule set.
- The pool is reproducible: every job (one mechanic mix, one board size) has a fixed seed and a fixed 400,000 tries,
  and the merge reads the jobs in order. Checked by rerunning 2 of the 144 jobs (37 and 101) on their own:
  byte-identical files. The other 142 were not rerun.
- Selection is deterministic given the pool. New names and tips are written by hand in `level-data.ts`; `emit` keeps
  them for every board that stays.
- The ten levels of the first release are listed in `frost-glide-grade.ts` (`ORIGINAL`); `emit` refuses to drop one.

## The pool

Random boards in four wall styles (scattered blocks, short bars, cut corners, mirror-symmetric), sizes 7x7, 7x9, 8x8,
8x10, 9x9, 9x11, 10x10, 11x11 (the non-square ones are portrait, like a phone), up to 4 shards, 1–2 amber gates, 0–2
violet gates, 1–2 switches. A board enters the pool only if all of this holds (`hardErrors` in the metrics file):

- solvable, par between 3 and 22;
- every shard, switch and gate is essential: removing it (a gate is also tried as a wall) changes the par or makes the
  level unsolvable. Nothing is decoration;
- with a switch: unsolvable without it, and at least one gate has to open;
- no ice that no slide ever crosses (`tidy()` turns such tiles into ice block first);
- at most 15% dead states (93% of the pool has none; all 50 chosen levels have none);
- the first move is not forced, no two shards side by side, and at most 28% of the interior is ice block;
- not a rotation or mirror image of a board already in the pool.

**The par histogram is flat by construction.** Each job keeps at most 8 boards per par value, so that the pool is
not 90% short boards. Counts per par therefore say how far the quota filled, not how common that par is among random
boards: a full row (256 or 320) means "plenty more where these came from", a short one means the 400,000 tries ran
out. Slide-only boards thin out above par 11 and gates-only above par 14; that is a real limit of random generation
at these sizes.

Pool: 14166 boards. "Score" is the difficulty score defined in the next section.

**By mechanic mix**

| mix | boards | par min–median–max | score p10 | median | p90 | max |
| --- | --- | --- | --- | --- | --- | --- |
| slide | 2459 | 3–7–18 | 7 | 23 | 47 | 80 |
| shards | 3744 | 5–12–22 | 16 | 44 | 75 | 117 |
| gates | 3502 | 5–10–22 | 17 | 40 | 69 | 115 |
| gates+shards | 4461 | 7–13–22 | 30 | 59 | 90 | 130 |

**By board size**

| size | slide | shards | gates | gates+shards | all |
| --- | --- | --- | --- | --- | --- |
| 7x7 | 214 | 343 | 328 | 429 | 1314 |
| 7x9 | 268 | 400 | 386 | 510 | 1564 |
| 8x8 | 274 | 426 | 395 | 516 | 1611 |
| 8x10 | 309 | 479 | 449 | 561 | 1798 |
| 9x9 | 307 | 477 | 452 | 580 | 1816 |
| 9x11 | 346 | 527 | 480 | 615 | 1968 |
| 10x10 | 350 | 524 | 488 | 622 | 1984 |
| 11x11 | 391 | 568 | 524 | 628 | 2111 |

**Par histogram** (boards per shortest-solution length)

| par | slide | shards | gates | gates+shards | all | mean score |
| --- | --- | --- | --- | --- | --- | --- |
| 3 | 256 | 0 | 0 | 0 | 256 | 8.5 |
| 4 | 256 | 0 | 0 | 0 | 256 | 9.8 |
| 5 | 254 | 256 | 320 | 0 | 830 | 15.0 |
| 6 | 256 | 256 | 320 | 0 | 832 | 18.7 |
| 7 | 255 | 256 | 320 | 320 | 1151 | 24.9 |
| 8 | 256 | 256 | 320 | 320 | 1152 | 30.1 |
| 9 | 245 | 256 | 320 | 320 | 1141 | 34.2 |
| 10 | 227 | 256 | 320 | 320 | 1123 | 39.0 |
| 11 | 188 | 256 | 320 | 320 | 1084 | 43.9 |
| 12 | 127 | 256 | 311 | 320 | 1014 | 49.3 |
| 13 | 72 | 256 | 276 | 320 | 924 | 54.1 |
| 14 | 41 | 254 | 237 | 320 | 852 | 58.4 |
| 15 | 17 | 238 | 168 | 319 | 742 | 63.2 |
| 16 | 8 | 221 | 132 | 311 | 672 | 67.5 |
| 17 | 0 | 197 | 65 | 294 | 556 | 72.4 |
| 18 | 1 | 171 | 38 | 261 | 471 | 76.8 |
| 19 | 0 | 137 | 20 | 228 | 385 | 81.4 |
| 20 | 0 | 102 | 7 | 196 | 305 | 84.8 |
| 21 | 0 | 69 | 5 | 168 | 242 | 90.2 |
| 22 | 0 | 51 | 3 | 124 | 178 | 94.6 |

**Difficulty-score histogram**

| score | slide | shards | gates | gates+shards | all | mean par |
| --- | --- | --- | --- | --- | --- | --- |
| 0–10 | 480 | 149 | 86 | 3 | 718 | 4.6 |
| 10–20 | 620 | 399 | 429 | 91 | 1539 | 6.1 |
| 20–30 | 510 | 492 | 597 | 345 | 1944 | 7.7 |
| 30–40 | 411 | 599 | 649 | 524 | 2183 | 9.4 |
| 40–50 | 247 | 556 | 606 | 710 | 2119 | 11.1 |
| 50–60 | 125 | 529 | 489 | 651 | 1794 | 13.0 |
| 60–70 | 55 | 451 | 336 | 684 | 1526 | 14.9 |
| 70–80 | 10 | 333 | 199 | 582 | 1124 | 16.9 |
| 80–90 | 1 | 169 | 87 | 430 | 687 | 18.3 |
| 90–100 | 0 | 52 | 15 | 275 | 342 | 19.5 |
| 100–110 | 0 | 13 | 7 | 131 | 151 | 20.2 |
| 110–120 | 0 | 2 | 2 | 30 | 34 | 21.1 |
| 120–130 | 0 | 0 | 0 | 4 | 4 | 21.5 |
| 130–140 | 0 | 0 | 0 | 1 | 1 | 21.0 |

**Correlation of par with the score**

| boards | n | Pearson r | Spearman rho |
| --- | --- | --- | --- |
| all | 14166 | 0.91 | 0.91 |
| slide | 2459 | 0.87 | 0.87 |
| shards | 3744 | 0.92 | 0.92 |
| gates | 3502 | 0.86 | 0.86 |
| gates+shards | 4461 | 0.89 | 0.90 |

**Spread of the score at a fixed par** (all mixes)

| par | n | score p5 | median | p95 |
| --- | --- | --- | --- | --- |
| 6 | 832 | 8 | 17 | 33 |
| 8 | 1152 | 16 | 30 | 47 |
| 10 | 1123 | 24 | 39 | 57 |
| 12 | 1014 | 34 | 49 | 67 |
| 14 | 852 | 40 | 59 | 77 |
| 16 | 672 | 50 | 67 | 85 |
| 18 | 471 | 61 | 76 | 97 |
| 20 | 305 | 67 | 83 | 105 |
| 22 | 178 | 77 | 95 | 114 |

**Correlation between the signals** (Pearson, all boards)

|  | score | par | log2 walk | bits | space | log2 states | stops | tricks | log2 optimal |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| score | 1.00 | 0.91 | 0.88 | 0.91 | 0.78 | 0.73 | 0.63 | 0.70 | 0.09 |
| par | 0.91 | 1.00 | 0.70 | 0.81 | 0.67 | 0.66 | 0.47 | 0.68 | 0.21 |
| log2 walk | 0.88 | 0.70 | 1.00 | 0.76 | 0.60 | 0.52 | 0.59 | 0.52 | 0.04 |
| bits | 0.91 | 0.81 | 0.76 | 1.00 | 0.72 | 0.67 | 0.63 | 0.51 | 0.04 |
| space | 0.78 | 0.67 | 0.60 | 0.72 | 1.00 | 0.97 | 0.75 | 0.29 | 0.29 |
| log2 states | 0.73 | 0.66 | 0.52 | 0.67 | 0.97 | 1.00 | 0.56 | 0.30 | 0.32 |
| stops | 0.63 | 0.47 | 0.59 | 0.63 | 0.75 | 0.56 | 1.00 | 0.17 | 0.10 |
| tricks | 0.70 | 0.68 | 0.52 | 0.51 | 0.29 | 0.30 | 0.17 | 1.00 | 0.00 |
| log2 optimal | 0.09 | 0.21 | 0.04 | 0.04 | 0.29 | 0.32 | 0.10 | 0.00 | 1.00 |

**Signal percentiles** (the 5th and 95th of par, log2 walk, bits, space and tricks are the score's scale)

| signal | p5 | p25 | median | p75 | p95 | max |
| --- | --- | --- | --- | --- | --- | --- |
| par | 5.00 | 8.00 | 11.00 | 15.00 | 20.00 | 22.00 |
| log2 walk | 3.69 | 4.88 | 5.80 | 6.71 | 8.28 | 13.47 |
| bits | 3.58 | 6.17 | 8.75 | 12.17 | 17.34 | 28.02 |
| space | 3.81 | 4.35 | 4.78 | 5.28 | 6.05 | 7.22 |
| log2 states | 3.91 | 4.58 | 5.21 | 6.09 | 7.43 | 9.08 |
| stops | 12.00 | 16.00 | 20.00 | 24.00 | 30.00 | 46.00 |
| tricks | 0.00 | 1.00 | 2.00 | 4.50 | 9.00 | 21.00 |
| log2 optimal | 0.00 | 0.00 | 0.00 | 1.00 | 1.58 | 4.58 |

Boards with no dead state: 93.2%.

## The difficulty score

Six signals, each computed exactly from the level's full state graph (position x shards held x gate bit):

| signal | weight | what it is | why it is there |
| --- | --- | --- | --- |
| walk | 25 | log2 of the expected number of moves of a random walker that never takes the move straight back to the state it just left, and restarts when it lands in a dead state. Exact (a probability vector pushed forward until 1e-9 is left), not sampled | how unlikely it is to stumble on the way: narrow routes and wide wrong regions both raise it |
| space | 20 | log2(stop tiles) + ½·log2(states per stop tile) | how much there is to explore and hold in mind. Each shard and the gate bit double the states without doubling what the eye sees, so that factor counts half |
| par | 20 | the shortest solution's length | how long a plan has to be held |
| tricks | 15 | on the kindest shortest solution: 1.5 x (switch passes beyond the first) + stops against a closed gate + ½ x stops on a tile already stopped on + ½ x moves that end farther from the nearest missing shard (or the gate) without picking anything up | moves a player does not try first |
| bits | 15 | along the easiest shortest solution, the sum of log2(moves on offer / moves that stay on a shortest solution), the move straight back not counted | wrong turns on offer; a forced move costs nothing |
| unique | 5 | 5 when there is one shortest solution, 0 when there are four or more | several shortest routes forgive |

Each of the first five is rescaled so that the pool's 5th percentile is 0 and its 95th is 1 (constants frozen in
`frost-glide-metrics.ts`: par 5–20, log2 walk 3.69–8.28, space 3.81–6.05, tricks 0–9, bits 3.58–17.34), capped at
1.5, multiplied by its weight and summed. The result runs from about 0 to 100; 1.3% of the pool is above 100.

"States" is counted as `solver.ts` `analyze()` counts it (the won states are states). The prototype's generator did
not count them, which is why The Long Way has 285 states here and 284 in the earlier notes.

### How the weights were set, and changed once

The first version was: walk 30, par 20, tricks 20, bits 15, log2(states) 10, unique 5. It was written down before
any score was computed, but not blind: the ten original levels' raw signals (par, states, walk, bits, tricks) had
already been printed while checking the port. It was then checked against the boards it picked, and it failed in one clear way: it gave
86 points (finale territory) to a 7x7 gates board with 21 states, because its random walk is long (651 moves) and its
shortest solution is full of gate tricks. A person is not a random walker: with undo, 21 states can be tried
exhaustively in a couple of minutes. So the weight of the state space was doubled, taken from walk and tricks, and
the raw state count was replaced by the "space" signal above so that four shards do not count as sixteen times the
board. The weights were changed that once and not tuned further; with ten known levels and no play data, more tuning
would only fit noise.

### Against the ten original levels

| level | par | states | walk | tricks | score |
| --- | --- | --- | --- | --- | --- |
| 1 First Snow | 4 | 10 | 7 | 1 | 6.7 |
| 2 Turnabout | 6 | 15 | 19 | 1 | 11.9 |
| 3 Ice Corridor | 9 | 20 | 41 | 2 | 32.3 |
| 4 Gathering Light | 8 | 45 | 17 | 0.5 | 16.0 |
| 5 Three Shards | 11 | 92 | 54 | 0.5 | 50.8 |
| 6 The Long Way | 13 | 285 | 78 | 1.5 | 63.8 |
| 7 Gates | 6 | 21 | 27 | 1.5 | 19.9 |
| 8 Light and Shade | 12 | 92 | 113 | 2 | 57.7 |
| 9 Crossings | 14 | 118 | 103 | 4 | 71.3 |
| 10 Aurora | 18 | 268 | 373 | 7.5 | 103.4 |

- The three openers (1, 4, 7) score lowest in their groups, as intended.
- The earlier designer suspected that levels 8 and 9 (par 12 and 14, about 100 states) play easier than level 6
  (par 13, 285 states). The score agrees for level 8 (57.7 < 63.8) and **disagrees for level 9** (71.3 > 63.8): level
  9 needs two switch passes, a stop on a closed gate and more wrong turns are on offer. Which is right is a question
  for play data. If the suspicion is right, the score still overrates gate tricks.
- Aurora scores above 99.2% of the whole pool, so the finale chapter cannot go far beyond it without longer
  solutions or bigger boards. It stays the last level (its tip says so), and it is also the highest score in the set.

### Six boards solved by reasoning (the designer's opinion, one solver, not a playtest)

I worked these from the grid, mostly backwards from the light gate. For all six I had already seen the solver's
move string in a listing, so these are not blind solves; only the comparison of effort between them is worth
anything. Two of the six boards were later replaced when the selection was rerun; they are marked.

| level | score | what it took | my rating against the score |
| --- | --- | --- | --- |
| 1.7 Staircase (par 6) | 26 | "I must stop somewhere in the gate's row"; three forward tries | about right |
| Sliding Past (par 8), then at 2.9 | 58 | one idea: slide across the closed light gate to reach the last shard, then come back. The plan fell out in a minute | **overrated**, I would say about 45. 148 states and a long random walk, but the three shards can only be taken one way. Acted on: moved down to 2.7 |
| 3.2 in the first draft, a 14-state "bounce off the wall to cross the switch twice" board | 30 | the trick is everything; small, but it is a real "aha" | about right as a number, **too early as the second gates level**; the plan now allows only one switch pass in levels 3.2–3.4 and that board is no longer in the set |
| 3.10 Small Room (par 12, 18 states) | 67 | I did not find it without the solution: the two violet gates must be closed and used as brakes in the right row | about right for "think", though 18 states can also be brute-forced with undo |
| 4.1 Both at Once (par 7) | 40 | follow the wall round; the closing violet gate stops you on the switch | **overrated**, about 25–30. Good for an opener, so the position is right even if the number is not |
| a slide-only 10x10 board, par 12, at 5.2 in the first draft (since replaced by a similar one, now 5.1) | 71 | backward chain from the gate gives the last seven moves with no branching; the first five need search | **overrated**, about 55. Acted on: slide-only boards open chapter 5 instead of sitting in its middle |

## Known weaknesses of the score

1. **It is not validated against people.** All of the above is model plus one designer's opinion.
2. **It is close to par.** Over the pool the score correlates 0.91 with par (table below). What it adds is the spread
   at a fixed par: about ±17 points between the 5th and 95th percentile, i.e. a par-12 board can score like a typical
   par-8 or a typical par-16 one. Whether that spread tracks human difficulty is unproven.
3. **The walker does not reason backwards.** Slide-only boards with one narrow route (5.1, 5.3) get a very long walk
   (600–770 moves) although much of the route can be read off backwards from the gate. Likely overrated by 10–15
   points; the play order corrects for it by hand (next section), the score does not.
4. **Small boards with many gate tricks.** Even after the reweighting, boards like 3.10 (18 states, 67), 5.4 (7x7,
   24 states, 71) and 5.9
   (7x7, 80 states, walk 2,766, score 98) get most of their score from walk and tricks. With undo they can be
   searched by hand. They may play as fiddly rather than deep.
5. **The space signal is a guess.** "A shard counts half" has no evidence behind it. It makes multi-shard boards
   (2.7, 4.1) score high even when the shards lie on one obvious tour.
6. **"Away" uses straight-line distance**, which means little on ice; it is half-weighted for that reason.
7. **Tricks are counted on the shortest solution only.** A level may have a longer solution with none; the player
   sees stars, not tricks. The 2-star band (1.5 x par) is not modelled.
8. **Selection bias.** Picking the board nearest a target score out of thousands favours boards whose score is
   overstated. Hand review caught one case (above); there may be more.

## The set of 50

### Hand corrections to the order

The score orders each chapter, with two corrections that come from the hand solves above and are written into the
grade script (`SLIDE_FINALE_SHIFT`, `HAND_SHIFT`), so `select` stays reproducible:

- slide-only boards in chapter 5 are placed as if they scored 12 less. One of them opens the chapter (the breather
  after 4.10), the other is third;
- Sliding Past is placed as if it scored 12 less: 2.7 instead of 2.9.

These are one person's opinion. They are why the score curve below is not monotone inside chapters 2 and 5. Nothing
else was moved: 4.1 is also overrated in my view, but it is an opener and sits first anyway.

### How the set is built

Shape: (1) sliding only, (2) shards, (3) switch and gates, (4) switch, gates and shards, (5) all four mixes at the
top of the range, ending on Aurora. The chapter's first slot dips; the other nine follow a straight ramp of target
scores (`PLAN` in the grade script): 10→40, 22→64, 30→68, 50→86, 70→103. The original levels take the slots nearest
their own scores, each remaining slot takes a pool board within 6 points of its target, and the chapter is then
sorted by score. In chapter 3 the levels 3.2–3.4 may need only one switch pass and one middle slot must need two.
Limits per chapter: board area (81, 100, 100, 100, 121 tiles), par (12, 15, 16, 19, 22). Among
boards near the target the choice prefers a shorter par, less ice, fewer blocks, and a board size the chapter has
not used much. It rejects: any rotation or mirror of a chosen board; a shortest solution that is the same move
sequence as a chosen level's after turning or mirroring; the same size as the level before or after; a solution
within 34% edit distance (best of the 8 images) of a neighbour's. Because the chapter is sorted after the slots are
filled, the last two rules are checked again in play order, across chapter ends; a pool board that fails is set aside
and the choice is redone (it did not happen on this pool). `final` reports the check.

Measured on the final set (not opinions): pars 3–19, boards 7x7 to 11x11 (two 11x11), no dead states anywhere, 45 of
50 with a single shortest solution, par/score correlation 0.88; of the 49 pairs of neighbours none has the same board
size and the closest pair of solutions is at route distance 0.36.

Things the owner should know about the set:

- **Chapter 3 is mostly one idea.** Seven of its ten levels need exactly one switch pass (3.1–3.5, 3.7, 3.9), usually
  with stops against closed gates; 3.6 needs two passes, 3.8 and 3.10 three. With one switch and a handful of gates
  there are not many distinct ideas, and the 0.34 route-distance test does not see ideas.
- **Two reused tips arrive late.** "A closed gate is a brake too" (Light and Shade, now 4.4) and "cross it twice and
  nothing has changed" (Crossings, now 4.7) keep their original wording as asked, but chapter 3 already requires both
  moves. New tips at 3.2 and 3.6 cover the ideas earlier in other words; the two old ones now read as reminders.
- **Chapter 5 mixes the four kinds** (2 slide-only, 3 shards, 2 gates, 3 gates and shards), so its first levels have
  fewer mechanics on the board than chapter 4's last ones.
- The tips on new levels were written for the board they sit on; if a board is swapped, reread its tip.

Not checked by anything: that neighbours *feel* different. The distance test is on move strings, and two boards can
share an idea with different strings.

Columns: walk = the random walker's expected moves; tricks and bits as defined above; the last column lists what the kindest shortest solution needs ("away" = moves ending farther from the current target; "placed as" = a hand correction to the order).

| ch | # | name | size | par | states | stops | score | walk | bits | tricks | mix | what the shortest route needs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1 | First Snow | 7x7 | 4 | 10 | 10 | 6.7 | 7 | 2.6 | 1 | slide | 2 away (original 1) |
| 1 | 2 | Warm-up | 8x10 | 3 | 19 | 19 | 8.9 | 13 | 3.6 | 0 | slide |  |
| 1 | 3 | Turnabout | 8x8 | 6 | 15 | 15 | 11.9 | 19 | 3.6 | 1 | slide | 2 away (original 2) |
| 1 | 4 | Zigzag | 7x9 | 8 | 17 | 17 | 18.1 | 28 | 5.6 | 0.5 | slide | 1 away; 2 shortest routes |
| 1 | 5 | Step Back | 8x8 | 7 | 13 | 13 | 22.1 | 30 | 7.6 | 2 | slide | 4 away |
| 1 | 6 | Small Pond | 7x7 | 10 | 14 | 14 | 24.5 | 44 | 5.0 | 1 | slide | 2 away |
| 1 | 7 | Staircase | 8x10 | 6 | 24 | 24 | 26.2 | 54 | 5.2 | 0 | slide |  |
| 1 | 8 | Ice Corridor | 9x9 | 9 | 20 | 20 | 32.3 | 41 | 8.2 | 2 | slide | 4 away (original 3) |
| 1 | 9 | Hairpin | 7x9 | 11 | 20 | 20 | 36.9 | 53 | 8.8 | 1.5 | slide | 3 away |
| 1 | 10 | Frozen Bay | 9x9 | 10 | 21 | 21 | 40.2 | 111 | 7.2 | 1.5 | slide | 3 away |
| 2 | 1 | Gathering Light | 8x8 | 8 | 45 | 15 | 16.0 | 17 | 3.6 | 0.5 | shards | 2 shards, one order; 1 away; 3 shortest routes (original 4) |
| 2 | 2 | Single Spark | 7x9 | 5 | 30 | 20 | 21.1 | 22 | 7.2 | 0.5 | shards | 1 shard; 1 away |
| 2 | 3 | Twin Stars | 7x7 | 9 | 35 | 14 | 25.3 | 25 | 7.2 | 0 | shards | 2 shards, one order |
| 2 | 4 | Out of the Way | 9x11 | 8 | 40 | 22 | 32.4 | 25 | 9.2 | 1.5 | shards | 1 shard; 1 revisit; 2 away |
| 2 | 5 | Far Corner | 8x10 | 8 | 34 | 22 | 37.0 | 52 | 9.8 | 1 | shards | 1 shard; 2 away |
| 2 | 6 | Back and Forth | 7x7 | 14 | 27 | 15 | 42.7 | 52 | 7.6 | 3.5 | shards | 1 shard; 3 revisits; 4 away |
| 2 | 7 | Sliding Past | 9x11 | 8 | 148 | 25 | 58.3 | 264 | 8.2 | 1 | shards | 3 shards, one order; 1 revisit; 1 away — placed as 46 |
| 2 | 8 | Three Shards | 9x9 | 11 | 92 | 21 | 50.8 | 54 | 13.8 | 0.5 | shards | 3 shards, one order; 1 away (original 5) |
| 2 | 9 | Constellation | 7x9 | 13 | 116 | 18 | 52.7 | 101 | 9.6 | 1 | shards | 3 shards; 1 revisit; 1 away; 2 shortest routes |
| 2 | 10 | The Long Way | 10x10 | 13 | 285 | 27 | 63.8 | 78 | 10.8 | 1.5 | shards | 4 shards, one order; 3 away (original 6) |
| 3 | 1 | Gates | 8x8 | 6 | 21 | 15 | 19.9 | 27 | 5.6 | 1.5 | gates | 1 switch pass; 1 gate brake; 1 away (original 7) |
| 3 | 2 | Violet First | 7x9 | 7 | 22 | 15 | 29.7 | 35 | 6.8 | 4.5 | gates | 1 switch pass; 3 gate brakes; 1 revisit; 2 away |
| 3 | 3 | Doorstop | 8x10 | 6 | 34 | 22 | 33.9 | 44 | 8.3 | 2.5 | gates | 1 switch pass; 2 gate brakes; 1 away |
| 3 | 4 | Four Stops | 7x7 | 12 | 20 | 14 | 38.6 | 30 | 8.6 | 6 | gates | 1 switch pass; 4 gate brakes; 1 revisit; 3 away |
| 3 | 5 | Side Door | 8x10 | 6 | 28 | 22 | 44.0 | 125 | 8.2 | 4.5 | gates | 1 switch pass; 3 gate brakes; 3 away |
| 3 | 6 | Twice Over | 9x11 | 8 | 31 | 23 | 50.6 | 232 | 8.8 | 3 | gates | 2 switch passes; 1 gate brake; 1 away |
| 3 | 7 | Gatehouse | 9x9 | 13 | 29 | 22 | 54.8 | 122 | 11.8 | 3 | gates | 1 switch pass; 1 gate brake; 4 away |
| 3 | 8 | Thrice Over | 8x8 | 10 | 28 | 21 | 58.6 | 179 | 9.8 | 7.5 | gates | 3 switch passes; 3 gate brakes; 3 away |
| 3 | 9 | Long Hall | 10x10 | 14 | 40 | 24 | 61.9 | 150 | 13.9 | 2.5 | gates | 1 switch pass; 5 away |
| 3 | 10 | Small Room | 7x7 | 12 | 18 | 13 | 67.1 | 674 | 7.2 | 10 | gates | 3 switch passes; 3 gate brakes; 3 revisits; 5 away |
| 4 | 1 | Both at Once | 7x9 | 7 | 84 | 19 | 40.4 | 64 | 8.2 | 1 | gates+shards | 2 shards, one order; 1 switch pass; 1 gate brake |
| 4 | 2 | Tight Quarters | 7x7 | 13 | 51 | 14 | 50.3 | 36 | 7.3 | 8.5 | gates+shards | 2 shards, one order; 3 switch passes; 2 gate brakes; 3 revisits; 4 away |
| 4 | 3 | Second Thoughts | 8x10 | 13 | 67 | 19 | 54.7 | 50 | 10.2 | 5.5 | gates+shards | 2 shards, one order; 2 switch passes; 1 gate brake; 3 revisits; 3 away |
| 4 | 4 | Light and Shade | 9x9 | 12 | 92 | 21 | 57.7 | 113 | 11.2 | 2 | gates+shards | 2 shards, one order; 1 switch pass; 1 gate brake; 1 revisit; 1 away (original 8) |
| 4 | 5 | Lockwork | 8x8 | 14 | 89 | 23 | 64.0 | 60 | 11.8 | 6.5 | gates+shards | 2 shards, one order; 1 switch pass; 4 gate brakes; 1 revisit; 4 away |
| 4 | 6 | Amber Hour | 8x10 | 12 | 67 | 25 | 68.4 | 214 | 10.3 | 6.5 | gates+shards | 1 shard; 2 switch passes; 3 gate brakes; 1 revisit; 3 away |
| 4 | 7 | Crossings | 10x10 | 14 | 118 | 26 | 71.3 | 103 | 16.1 | 4 | gates+shards | 2 shards, one order; 2 switch passes; 1 gate brake; 3 away (original 9) |
| 4 | 8 | Three Wishes | 9x11 | 13 | 209 | 31 | 77.7 | 168 | 17.5 | 2.5 | gates+shards | 3 shards, one order; 1 switch pass; 1 gate brake; 1 revisit; 2 away |
| 4 | 9 | Revolving Door | 7x9 | 18 | 73 | 15 | 80.6 | 132 | 13.3 | 11 | gates+shards | 2 shards, one order; 3 switch passes; 4 gate brakes; 5 revisits; 3 away |
| 4 | 10 | Dusk | 9x9 | 19 | 120 | 23 | 85.1 | 68 | 19.3 | 8.5 | gates+shards | 2 shards, one order; 3 switch passes; 3 gate brakes; 3 revisits; 2 away |
| 5 | 1 | Bare Ice | 10x10 | 13 | 26 | 26 | 70.1 | 606 | 13.9 | 3 | slide | 6 away — placed as 58 |
| 5 | 2 | Deep Winter | 8x8 | 13 | 67 | 19 | 63.1 | 258 | 12.9 | 1 | shards | 2 shards, one order; 2 away |
| 5 | 3 | Whiteout | 11x11 | 14 | 34 | 34 | 75.9 | 773 | 12.3 | 3.5 | slide | 7 away — placed as 64 |
| 5 | 4 | Latchkey | 7x7 | 12 | 24 | 16 | 71.2 | 495 | 11.8 | 9 | gates | 3 switch passes; 4 gate brakes; 1 revisit; 3 away |
| 5 | 5 | Star Trail | 9x9 | 18 | 121 | 22 | 77.3 | 212 | 15.3 | 3.5 | shards | 3 shards, one order; 3 revisits; 4 away; 2 shortest routes |
| 5 | 6 | Clockwork | 7x9 | 17 | 121 | 23 | 85.2 | 225 | 14.8 | 7.5 | gates+shards | 2 shards, one order; 3 switch passes; 2 gate brakes; 3 revisits; 2 away |
| 5 | 7 | Labyrinth | 9x11 | 15 | 46 | 29 | 91.2 | 627 | 14.3 | 11 | gates | 3 switch passes; 2 gate brakes; 5 revisits; 7 away |
| 5 | 8 | Long Night | 10x10 | 19 | 204 | 30 | 95.8 | 369 | 19.9 | 3.5 | shards | 3 shards, one order; 3 revisits; 4 away |
| 5 | 9 | Needle's Eye | 7x7 | 16 | 80 | 15 | 98.2 | 2766 | 14.5 | 12 | gates+shards | 2 shards; 3 switch passes; 5 gate brakes; 4 revisits; 4 away; 2 shortest routes |
| 5 | 10 | Aurora | 11x11 | 18 | 268 | 31 | 103.4 | 373 | 20.1 | 7.5 | gates+shards | 3 shards, one order; 2 switch passes; 3 gate brakes; 2 revisits; 4 away (original 10) |

### Difficulty curve, in play order

- neighbours in play order (49 pairs, chapter ends included): 0 too alike (same size, or route distance under 0.34); smallest route distance 0.36
- scores: 7, 9, 12, 18, 22, 24, 26, 32, 37, 40, 16, 21, 25, 32, 37, 43, 58, 51, 53, 64, 20, 30, 34, 39, 44, 51, 55, 59, 62, 67, 40, 50, 55, 58, 64, 68, 71, 78, 81, 85, 70, 63, 76, 71, 77, 85, 91, 96, 98, 103
- pars: 4, 3, 6, 8, 7, 10, 6, 9, 11, 10, 8, 5, 9, 8, 8, 14, 8, 11, 13, 13, 6, 7, 6, 12, 6, 8, 13, 10, 14, 12, 7, 13, 13, 12, 14, 12, 14, 13, 18, 19, 13, 13, 14, 12, 18, 17, 15, 19, 16, 18
- par/score over the set: Pearson 0.88, Spearman 0.87

## Measuring real difficulty

The score above is a model. Three things measure what players actually do, and they share one vocabulary: a level
is named by its **id, a hash of its rows** (`levelId` in `levels.ts`), not by its place. Moving a level to another
chapter keeps its numbers; changing one tile of it makes a new id that starts from nothing, and the old id stays
behind on the server as a retired board.

1. **The Stats view in the game** (level list → Stats; `stats.ts`). One device, kept in the game's save. Per level:
   attempts, and up to the first clear the active time, hints, undos and resets; the first clear freezes them as that
   level's first-clear record. Time runs from the moment the level is on screen and playable, so thinking before the
   first slide counts; it stops while a menu, the stats view or the win card is over the board, while the tab is
   hidden or the game paused, and at 30 minutes per level. An attempt starts with the first slide after the level is
   opened, reset or won: a level that was only looked at (for a second or more) has time and no attempt, and one
   passed through faster leaves no record. Copy puts the table on the clipboard as JSON.
2. **Anonymous reports** (`report.ts` → `POST /api/puzzle-stats`, `backend/puzzle_stats.go`). Two events per level
   per device: `start` at the first slide on a level not cleared yet, and `clear` at the first clear, carrying that
   first-clear record (moves, ms, hints, undos, resets) and the par. No account, cookie or device id is sent, so two
   events cannot be tied to one player. They leave only from `https://games.integ.life` with the site analytics
   started, which leaves out localhost, previews, embeds and the owner's `?internal=1` devices. An event the backend
   did not take is tried again on later page loads: three requests in all, then it is given up.
3. **The readout** (`scripts/frost-glide-stats.ts`) prints the server's aggregate in play order beside the model
   score, lists the levels whose measured rank is far from their place in play order, and names ids the server has
   that the set does not:

   ```sh
   npx vite-node scripts/frost-glide-stats.ts                          # the production API
   npx vite-node scripts/frost-glide-stats.ts -- http://127.0.0.1:8177 # a local backend
   npx vite-node scripts/frost-glide-stats.ts -- copied.json           # one device: the Stats view's Copy
   npx vite-node scripts/frost-glide-stats.ts -- copied.json --min 1 --far 2
   ```

   Observed difficulty there is the median time to the first clear, ties split by the lower clear rate
   (clears ÷ starts). Only levels with at least `--min` first clears (default 5) are ranked, and a level's place in
   play order is counted among those levels only. Both numbers come from players who got through, so a level many
   give up on looks easier by time than it is: read the clear rate beside it. A rate can pass 100%, because the two
   events are sent separately.

What the numbers cannot say:

- **A level cleared before stats existed never gets a first-clear record**, on the device or on the server. Its
  real first clear was not measured, so the game records only later attempts for it and reports nothing. This covers
  every clear in a save from the 10-level build (now 1-1, 1-3, 1-8, 2-1, 2-8, 2-10, 3-1, 4-4, 4-7, 5-10).
- Time is time with the level on screen, not attention: someone who leaves the tab open and visible is counted
  until the 30-minute stop. Use the median, as the readout does.
- Until 2026-12-09 the clock started at the first slide of a visit. That build was never published; first-clear
  records it wrote (a browser that played it on a dev server) lack the thinking time and stay as they are.
- Bots and curious people can post to a public endpoint. The backend bounds each number and the row counts; the
  readout shows junk ids apart, but junk posted under a real id is not detectable.

Checks that join the two halves (both need a backend started locally, neither touches production):
`scripts/frost-glide-report-check.ts` sends the events the game builds from node and compares the aggregate;
`scripts/frost-glide-report-roundtrip.mjs` plays a level in a real browser on the production origin, mapped to this
machine, and checks the preflight, the two POSTs and the row. `scripts/frost-glide-oldsave-probe.mjs` opens the game
with a save from the 10-level build.
