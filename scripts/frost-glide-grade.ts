/**
 * Frost Glide grading: scores the candidate pool (frost-glide-gen.ts), prints its distribution, proposes the level
 * set and writes it into src/games/frost-glide/level-data.ts. See docs/frost-glide-levels.md.
 *
 *   npx vite-node scripts/frost-glide-grade.ts -- pool      distribution tables of the pool (markdown)
 *   npx vite-node scripts/frost-glide-grade.ts -- select    choose and order the set from the pool -> selection.json
 *   npx vite-node scripts/frost-glide-grade.ts -- emit      write level-data.ts from selection.json; names, tips and
 *                                                           icons already in level-data.ts are kept (matched by rows)
 *   npx vite-node scripts/frost-glide-grade.ts -- final     table and difficulty curve of the set in level-data.ts
 *   npx vite-node scripts/frost-glide-grade.ts -- show 4 7  draw chapter 4 level 7 with its metrics and solution
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHAPTER_DATA, type ChapterData, type LevelData } from '../src/games/frost-glide/level-data';
import { analyse, hardErrors, moveImages, score, scoreParts, space, tricks, POOL_DIR, type Candidate, type Metrics } from './frost-glide-metrics';

type Mix = Metrics['mix'];
const MIXES: Mix[] = ['slide', 'shards', 'gates', 'gates+shards'];
const loadPool = () => JSON.parse(readFileSync(join(POOL_DIR, 'pool.json'), 'utf8')) as Candidate[];
const DATA_FILE = fileURLToPath(new URL('../src/games/frost-glide/level-data.ts', import.meta.url));

/** The ten levels of the first release. They all stay (the owner likes them); `emit` refuses to drop one. */
const ORIGINAL: string[][] = [
  ['#######', '#...S.#', '#.#E..#', '#.#...#', '#.....#', '#...#.#', '#######'],
  ['########', '#......#', '#S.....#', '#.#....#', '#....E##', '#......#', '##.....#', '########'],
  ['#########', '#..#.S..#', '#......##', '##......#', '#.......#', '#.......#', '#..#.#E.#', '#.......#', '#########'],
  ['########', '#...#..#', '#...S..#', '#*.....#', '#E...*.#', '#......#', '##....##', '########'],
  ['#########', '#.*#...E#', '#...*.#.#', '#..S....#', '#.......#', '#.......#', '#......*#', '#......##', '#########'],
  ['##########', '#.....#..#', '#........#', '#*..#....#', '##..S....#', '##...E...#', '#........#', '#....*...#', '#.*..#*..#', '##########'],
  ['########', '#...#E##', '#.S.BA.#', '#......#', '#......#', '#o.....#', '#......#', '########'],
  ['#########', '#....#.*#', '#..#.#..#', '#.......#', '#...E..B#', '##....SA#', '#.o.....#', '#*......#', '#########'],
  ['##########', '#........#', '#.......##', '#B..Eo...#', '#.....#A.#', '#.....*.A#', '#.###S...#', '#...*....#', '#....#...#', '##########'],
  ['###########', '#.o....#..#', '#E.....S..#', '#........*#', '#.*#A....##', '#...#*#..B#', '#B.....A..#', '#.........#', '##..####..#', '#.........#', '###########']
];
const key = (rows: readonly string[]) => rows.join('/');
/** "Sliding Past" (chapter 2), see HAND_SHIFT. */
const SLIDING_PAST = ['#########', '#*....E.#', '#....#..#', '##......#', '#S..##..#', '#*#.##..#', '#.......#', '#....*..#', '#.##.#..#', '#....#..#', '#########'];

// ---------- small statistics ----------
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
function pearson(a: number[], b: number[]) {
  const ma = mean(a), mb = mean(b); let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < a.length; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
  return sab / Math.sqrt(saa * sbb);
}
function ranks(xs: number[]) {
  const order = xs.map((x, i) => [x, i]).sort((p, q) => p[0] - q[0]), out = new Array<number>(xs.length);
  for (let i = 0; i < order.length;) { let j = i; while (j < order.length && order[j][0] === order[i][0]) j++; for (let k = i; k < j; k++) out[order[k][1]] = (i + j - 1) / 2; i = j; }
  return out;
}
const spearman = (a: number[], b: number[]) => pearson(ranks(a), ranks(b));
const quantile = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const row = (cells: (string | number)[]) => `| ${cells.join(' | ')} |`;
const table = (head: string[], body: (string | number)[][]) => [row(head), row(head.map(() => '---')), ...body.map(row)].join('\n');

function poolTables() {
  const pool = loadPool(), sc = pool.map(c => score(c.m));
  const out: string[] = [];
  out.push(`Pool: ${pool.length} boards.\n`);
  out.push('**By mechanic mix**\n');
  out.push(table(['mix', 'boards', 'par min–median–max', 'score p10', 'median', 'p90', 'max'], MIXES.map(mix => {
    const cs = pool.filter(c => c.m.mix === mix), s = cs.map(c => score(c.m)), p = cs.map(c => c.m.par);
    return [mix, cs.length, `${Math.min(...p)}–${quantile(p, .5)}–${Math.max(...p)}`, quantile(s, .1).toFixed(0), quantile(s, .5).toFixed(0), quantile(s, .9).toFixed(0), Math.max(...s).toFixed(0)];
  })));
  out.push('\n**By board size**\n');
  const sizes = [...new Set(pool.map(c => `${c.m.w}x${c.m.h}`))];
  out.push(table(['size', ...MIXES, 'all'], sizes.map(sz => { const cs = pool.filter(c => `${c.m.w}x${c.m.h}` === sz); return [sz, ...MIXES.map(mix => cs.filter(c => c.m.mix === mix).length), cs.length]; })));
  out.push('\n**Par histogram** (boards per shortest-solution length)\n');
  const pars = [...new Set(pool.map(c => c.m.par))].sort((a, b) => a - b);
  out.push(table(['par', ...MIXES, 'all', 'mean score'], pars.map(p => { const cs = pool.filter(c => c.m.par === p); return [p, ...MIXES.map(mix => cs.filter(c => c.m.mix === mix).length), cs.length, mean(cs.map(c => score(c.m))).toFixed(1)]; })));
  out.push('\n**Difficulty-score histogram**\n');
  const bins: number[] = []; for (let b = 0; b <= Math.max(...sc); b += 10) bins.push(b);
  out.push(table(['score', ...MIXES, 'all', 'mean par'], bins.map(b => { const cs = pool.filter(c => { const s = score(c.m); return s >= b && s < b + 10; }); return [`${b}–${b + 10}`, ...MIXES.map(mix => cs.filter(c => c.m.mix === mix).length), cs.length, cs.length ? mean(cs.map(c => c.m.par)).toFixed(1) : '']; })));
  out.push('\n**Correlation of par with the score**\n');
  out.push(table(['boards', 'n', 'Pearson r', 'Spearman rho'], [['all', ...[pool]], ...MIXES.map(mix => [mix, pool.filter(c => c.m.mix === mix)])].map(([name, cs]) => {
    const list = cs as Candidate[], a = list.map(c => c.m.par), b = list.map(c => score(c.m));
    return [name as string, list.length, pearson(a, b).toFixed(2), spearman(a, b).toFixed(2)];
  })));
  out.push('\n**Spread of the score at a fixed par** (all mixes)\n');
  out.push(table(['par', 'n', 'score p5', 'median', 'p95'], [6, 8, 10, 12, 14, 16, 18, 20, 22].map(p => { const s = pool.filter(c => c.m.par === p).map(c => score(c.m)); return [p, s.length, quantile(s, .05).toFixed(0), quantile(s, .5).toFixed(0), quantile(s, .95).toFixed(0)]; })));
  out.push('\n**Correlation between the signals** (Pearson, all boards)\n');
  const sig: Record<string, (m: Metrics) => number> = { score, par: m => m.par, 'log2 walk': m => Math.log2(m.walk), bits: m => m.bits, space, 'log2 states': m => Math.log2(m.states), stops: m => m.stops, tricks, 'log2 optimal': m => Math.log2(m.optCount) };
  const names = Object.keys(sig), cols = names.map(n => pool.map(c => sig[n](c.m)));
  out.push(table(['', ...names], names.map((n, i) => [n, ...names.map((_, j) => pearson(cols[i], cols[j]).toFixed(2))])));
  out.push('\n**Signal percentiles** (the 5th and 95th of par, log2 walk, bits, space and tricks are the score\'s scale)\n');
  out.push(table(['signal', 'p5', 'p25', 'median', 'p75', 'p95', 'max'], names.slice(1).map((n, i) => [n, ...[.05, .25, .5, .75, .95, .99999].map(q => quantile(cols[i + 1], q).toFixed(2))])));
  out.push(`\nBoards with no dead state: ${(100 * pool.filter(c => c.m.dead === 0).length / pool.length).toFixed(1)}%.`);
  console.log(out.join('\n'));
}

// ---------- selection ----------
type Slot = { mix: Mix; target: number; /** Fewest and most switch passes the shortest solution may need. */ minToggles?: number; maxToggles?: number };
type Plan = { maxArea: number; maxPar: number; maxDead: number; keep: number[]; slots: Slot[] };
const ramp = (mix: Mix, from: number, to: number, n: number): Slot[] => Array.from({ length: n }, (_, i) => ({ mix, target: from + (to - from) * i / (n - 1) }));
/**
 * The shape of the set. `keep` lists the original levels (1-based) that live in the chapter; the first one listed
 * with a minus sign opens the chapter. A slot is filled by the pool board nearest its target score, after the
 * original levels have taken the slots nearest their own scores.
 */
const PLAN: Plan[] = [
  { maxArea: 81, maxPar: 12, maxDead: 0, keep: [-1, 2, 3], slots: [{ mix: 'slide', target: 7 }, ...ramp('slide', 10, 40, 9)] },
  { maxArea: 100, maxPar: 15, maxDead: 0, keep: [-4, 5, 6], slots: [{ mix: 'shards', target: 16 }, ...ramp('shards', 22, 64, 9)] },
  { maxArea: 100, maxPar: 16, maxDead: 0, keep: [-7], slots: [{ mix: 'gates', target: 20 }, ...ramp('gates', 30, 68, 9).map((s, i) => i < 3 ? { ...s, maxToggles: 1 } : i === 4 ? { ...s, minToggles: 2 } : s)] }, // one switch pass until the idea has settled, then a level that needs two
  { maxArea: 100, maxPar: 19, maxDead: .05, keep: [8, 9], slots: [{ mix: 'gates+shards', target: 42 }, ...ramp('gates+shards', 50, 86, 9)] },
  {
    maxArea: 121, maxPar: 22, maxDead: .05, keep: [10], slots: [
      { mix: 'slide', target: 70 }, { mix: 'shards', target: 64 }, { mix: 'slide', target: 78 }, { mix: 'gates', target: 74 }, { mix: 'shards', target: 78 },
      { mix: 'gates+shards', target: 86 }, { mix: 'gates', target: 90 }, { mix: 'shards', target: 94 }, { mix: 'gates+shards', target: 99 }, { mix: 'gates+shards', target: 103 }
    ]
  }
];

function lev(a: string, b: string) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const cur = [i]; for (let j = 1; j <= b.length; j++) cur.push(Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))); prev = cur; }
  return prev[b.length];
}
/** 0 for the same move sequence (up to turning and mirroring the board), towards 1 for unrelated ones. */
export const routeDistance = (a: string, b: string) => Math.min(...moveImages(b).map(img => lev(a, img))) / Math.max(a.length, b.length);
/** The interior walls as a fraction of the interior. */
const wallFrac = (m: Metrics) => m.walls / (m.walls + m.ice);

type Pick = { rows: string[]; m: Metrics; score: number; original?: number };
/**
 * Hand corrections to the play order, each a number of score points and a reason (docs/frost-glide-levels.md,
 * "Known weaknesses"). They move a level within its chapter; they do not change its score or which board is chosen.
 */
const SLIDE_FINALE_SHIFT = -12; // slide-only boards with one narrow route: the walker cannot read them backwards, a person can
const HAND_SHIFT: { rows: string[]; shift: number; why: string }[] = [
  { rows: SLIDING_PAST, shift: -12, why: 'one idea (cross the closed light gate); solved by reasoning in a minute, the score says 58' }
];
const shiftOf = (p: Pick, chapter: number) => (HAND_SHIFT.find(h => key(h.rows) === key(p.rows))?.shift ?? 0) + (chapter === 4 && p.m.mix === 'slide' ? SLIDE_FINALE_SHIFT : 0);
/** Two levels that should not be played back to back: the same board size, or shortest solutions that are nearly the same moves. */
const tooAlike = (a: Metrics, b: Metrics) => (a.w === b.w && a.h === b.h) || routeDistance(a.sol, b.sol) < .34;

function chooseChapters(pool: Pick[], originals: Pick[], banned: Set<string>): Pick[][] {
  const used = new Set(originals.map(o => o.m.canon)), usedSol = new Set(originals.map(o => o.m.canonSol));
  const chapters: Pick[][] = [];
  for (const plan of PLAN) {
    const slots = plan.slots.map(s => ({ ...s, pick: null as Pick | null }));
    for (const k of plan.keep) {
      const o = originals[Math.abs(k) - 1];
      const free = slots.filter(s => !s.pick && (k < 0 ? s === slots[0] : s !== slots[0]));
      free.sort((a, b) => Math.abs(a.target - o.score) - Math.abs(b.target - o.score))[0].pick = o;
    }
    slots.forEach((slot, i) => {
      if (slot.pick) return;
      const near = [slots[i - 1]?.pick, slots[i + 1]?.pick, i === 0 ? chapters.at(-1)?.at(-1) : null].filter((p): p is Pick => !!p);
      let best: Pick | null = null, bestCost = Infinity;
      for (const c of pool) {
        const m = c.m;
        if (m.mix !== slot.mix || m.w * m.h > plan.maxArea || m.par > plan.maxPar || m.deadFrac > plan.maxDead || m.loops) continue;
        if (m.minToggles > (slot.maxToggles ?? 99) || m.minToggles < (slot.minToggles ?? 0)) continue;
        if (Math.abs(c.score - slot.target) > 6 || used.has(m.canon) || usedSol.has(m.canonSol) || banned.has(m.canon)) continue;
        if (near.some(p => tooAlike(p.m, m))) continue;
        // Near the target score, prefer the board that gets there with a shorter solution on less ice and fewer blocks,
        // and a board size the chapter has not used much yet.
        const sameSize = slots.filter(o => o.pick && o.pick.m.w === m.w && o.pick.m.h === m.h).length;
        const cost = Math.abs(c.score - slot.target) + .2 * m.par + .02 * m.w * m.h + 25 * wallFrac(m) + 100 * m.deadFrac + (m.optCount > 2 ? 2 : 0) + 1.5 * sameSize;
        if (cost < bestCost) { best = c; bestCost = cost; }
      }
      if (!best) throw new Error(`no board for chapter ${chapters.length + 1} slot ${i + 1} (${slot.mix}, target ${slot.target})`);
      slot.pick = best; used.add(best.m.canon); usedSol.add(best.m.canonSol);
    });
    // Play order: the opener, then by score (with the hand corrections), Aurora last.
    const picks = slots.map(s => s.pick!), last = plan.keep.includes(10) ? picks.find(p => p.original === 10) : undefined, ci = chapters.length;
    const rest = picks.slice(1).filter(p => p !== last).sort((a, b) => a.score + shiftOf(a, ci) - b.score - shiftOf(b, ci));
    chapters.push([picks[0], ...rest, ...(last ? [last] : [])]);
  }
  return chapters;
}

function select() {
  const pool = loadPool().map(c => ({ rows: c.rows, m: c.m, score: score(c.m) }) as Pick);
  const originals = ORIGINAL.map((rows, i) => { const m = analyse(rows)!; return { rows, m, score: score(m), original: i + 1 } as Pick; });
  // Slots are filled in target order but played in score order, so neighbours are checked again in play order (and
  // across chapter ends). A pool board that ends up beside a level too like it is set aside and the choice is redone.
  const banned = new Set<string>();
  let chapters: Pick[][] = [];
  for (let round = 0; ; round++) {
    chapters = chooseChapters(pool, originals, banned);
    const flat = chapters.flat(), clash = flat.findIndex((p, i) => i > 0 && tooAlike(flat[i - 1].m, p.m));
    if (clash < 0) break;
    const drop = flat[clash].original ? flat[clash - 1] : flat[clash];
    if (drop.original || round > 40) throw new Error(`levels ${clash} and ${clash + 1} in play order are too alike and cannot be replaced`);
    console.log(`round ${round + 1}: level ${clash + (drop === flat[clash] ? 1 : 0)} in play order is too like its neighbour; set aside`);
    banned.add(drop.m.canon);
  }
  writeFileSync(join(POOL_DIR, 'selection.json'), JSON.stringify(chapters.map(ch => ch.map(p => p.rows))));
  chapters.forEach((ch, ci) => ch.forEach((p, i) => console.log(`${ci + 1}.${String(i + 1).padStart(2)} ${`${p.m.w}x${p.m.h}`.padEnd(6)} par ${String(p.m.par).padStart(2)} score ${p.score.toFixed(1).padStart(5)} ${p.m.mix.padEnd(12)} ${p.original ? `original ${p.original}` : ''}${shiftOf(p, ci) ? ` ordered as ${(p.score + shiftOf(p, ci)).toFixed(1)}` : ''}`)));
  console.log(`-> ${join(POOL_DIR, 'selection.json')}`);
}

// ---------- level-data.ts ----------
const HEADER = `export type Loc = { en: string; zh: string };
export type Icon = 'slide' | 'brake' | 'exit' | 'gem' | 'hint' | 'switch' | 'gate' | 'aurora';
/** name/tip/icon are optional: give a tip only where a level introduces or sharpens an idea. */
export type LevelData = { rows: string[]; par: number; name?: Loc; tip?: Loc; icon?: Icon };
export type ChapterData = { name: Loc; blurb?: Loc; levels: LevelData[] };
`;
const q = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const loc = (l: { en: string; zh: string }) => `{ en: ${q(l.en)}, zh: ${q(l.zh)} }`;
function emit() {
  const selection = JSON.parse(readFileSync(join(POOL_DIR, 'selection.json'), 'utf8')) as string[][][];
  const text = new Map<string, LevelData>(); for (const ch of CHAPTER_DATA) for (const lv of ch.levels) text.set(key(lv.rows), lv);
  const all = new Set(selection.flat().map(key));
  for (const rows of ORIGINAL) if (!all.has(key(rows))) throw new Error('an original level is missing from the selection');
  let out = HEADER + `export const CHAPTER_DATA: ChapterData[] = [\n`;
  selection.forEach((levels, ci) => {
    const ch: ChapterData | undefined = CHAPTER_DATA[ci];
    if (!ch) throw new Error(`level-data.ts has no chapter ${ci + 1} to take the name from`);
    out += `  {\n    name: ${loc(ch.name)},\n${ch.blurb ? `    blurb: ${loc(ch.blurb)},\n` : ''}    levels: [\n`;
    levels.forEach((rows, i) => {
      const m = analyse(rows); if (!m) throw new Error('unsolvable level in the selection');
      const t = text.get(key(rows));
      out += `      {\n        rows: [${rows.map(q).join(', ')}], par: ${m.par}`;
      if (t?.name || t?.icon) out += `,\n        ${[t.name ? `name: ${loc(t.name)}` : '', t.icon ? `icon: ${q(t.icon)}` : ''].filter(Boolean).join(', ')}`;
      if (t?.tip) out += `,\n        tip: {\n          en: ${q(t.tip.en)},\n          zh: ${q(t.tip.zh)}\n        }`;
      out += `\n      }${i < levels.length - 1 ? ',' : ''}\n`;
    });
    out += `    ]\n  }${ci < selection.length - 1 ? ',' : ''}\n`;
  });
  out += `];
/*
 * Frost Glide level set, in play order: five chapters of ten. Tiles are explained in rules.ts.
 * Chosen from a solved pool by a difficulty score; see docs/frost-glide-levels.md. scripts/frost-glide-grade.ts
 * rewrites this file and keeps the names, tips and icons (matched by rows).
 * par is the solver's shortest solution length; tests/frost-glide-levels.test.ts fails if it is not exact.
 */
`;
  writeFileSync(DATA_FILE, out);
  console.log(`wrote ${DATA_FILE}: ${selection.map(c => c.length).join(' + ')} levels`);
}

function idea(m: Metrics): string {
  const out: string[] = [];
  if (m.gems) out.push(m.gems === 1 ? '1 shard' : `${m.gems} shards${m.gemOrders === 1 ? ', one order' : ''}`);
  if (m.nO) out.push(`${m.minToggles} switch pass${m.minToggles === 1 ? '' : 'es'}`);
  if (m.minGateBrakes) out.push(`${m.minGateBrakes} gate brake${m.minGateBrakes === 1 ? '' : 's'}`);
  if (m.minRevisits) out.push(`${m.minRevisits} revisit${m.minRevisits === 1 ? '' : 's'}`);
  if (m.minAway) out.push(`${m.minAway} away`);
  if (m.dead) out.push(`${m.dead} dead states`);
  if (m.optCount > 1) out.push(`${m.optCount} shortest routes`);
  return out.join('; ');
}
function final() {
  const body: (string | number)[][] = [], scores: number[] = [], pars: number[] = [];
  let problems = 0;
  CHAPTER_DATA.forEach((ch, ci) => ch.levels.forEach((lv, i) => {
    const m = analyse(lv.rows)!, s = score(m), errs = hardErrors(lv.rows, m);
    if (errs.length || m.par !== lv.par) { problems++; console.error(`${ci + 1}.${i + 1}: ${[...errs, m.par !== lv.par ? `stored par ${lv.par}, true par ${m.par}` : ''].filter(Boolean).join('; ')}`); }
    scores.push(Math.round(s)); pars.push(m.par);
    const orig = ORIGINAL.findIndex(r => key(r) === key(lv.rows)), shift = shiftOf({ rows: lv.rows, m, score: s }, ci);
    body.push([ci + 1, i + 1, lv.name?.en ?? '', `${m.w}x${m.h}`, m.par, m.states, m.stops, s.toFixed(1), Math.round(m.walk), m.bits.toFixed(1), tricks(m), m.mix, idea(m) + (orig >= 0 ? ` (original ${orig + 1})` : '') + (shift ? ` — placed as ${(s + shift).toFixed(0)}` : '')]);
  }));
  console.log(table(['ch', '#', 'name', 'size', 'par', 'states', 'stops', 'score', 'walk', 'bits', 'tricks', 'mix', 'what the shortest route needs'], body));
  const flat = CHAPTER_DATA.flatMap(ch => ch.levels).map(lv => analyse(lv.rows)!);
  let closest = 1, alike = 0;
  flat.forEach((m, i) => { if (!i) return; closest = Math.min(closest, routeDistance(flat[i - 1].sol, m.sol)); if (tooAlike(flat[i - 1], m)) { alike++; console.error(`levels ${i} and ${i + 1} in play order are too alike`); } });
  console.log(`\nneighbours in play order (49 pairs, chapter ends included): ${alike} too alike (same size, or route distance under 0.34); smallest route distance ${closest.toFixed(2)}`);
  if (alike) problems++;
  console.log(`\nscores: ${scores.join(', ')}`);
  console.log(`pars: ${pars.join(', ')}`);
  console.log(`par/score over the set: Pearson ${pearson(pars, scores).toFixed(2)}, Spearman ${spearman(pars, scores).toFixed(2)}`);
  if (problems) process.exitCode = 1;
}

function show(ci: number, li: number) {
  const lv = CHAPTER_DATA[ci - 1].levels[li - 1], m = analyse(lv.rows)!;
  console.log(lv.rows.join('\n'));
  console.log(`${m.w}x${m.h} ${m.mix} par ${m.par} states ${m.states} stops ${m.stops} dead ${m.dead} optimal routes ${m.optCount} walk ${m.walk.toFixed(0)} bits ${m.bits.toFixed(1)} decisions ${m.decisions} wrong ${m.wrong} traps ${m.traps}`);
  console.log(`toggles ${m.minToggles} gate brakes ${m.minGateBrakes} revisits ${m.minRevisits} away ${m.minAway} shard orders ${m.gemOrders}`);
  console.log(`score ${score(m).toFixed(1)}  ${Object.entries(scoreParts(m)).map(([k, v]) => `${k} ${v.toFixed(1)}`).join('  ')}`);
  console.log(`solution ${m.sol}`);
}

const [cmd, a, b] = process.argv.slice(2);
if (cmd === 'pool') poolTables();
else if (cmd === 'select') select();
else if (cmd === 'emit') emit();
else if (cmd === 'final') final();
else if (cmd === 'show') show(Number(a), Number(b));
else console.log('usage: frost-glide-grade.ts -- pool | select | emit | final | show <chapter> <level>');
