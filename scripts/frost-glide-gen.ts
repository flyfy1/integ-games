/**
 * Frost Glide candidate pool. Random boards per (mechanic mix, board size, wall style), kept when they pass the hard
 * filters in frost-glide-metrics.ts (solvable, every shard/gate/switch essential, switch required, no unreachable
 * ice, few dead states, ...) and are not mostly ice block. Every job has its own fixed seed and a fixed number of tries, so the pool is the same
 * on every run however many processes share the work.
 *
 *   npx vite-node scripts/frost-glide-gen.ts                 all jobs, in parallel, then merge into pool.json
 *   npx vite-node scripts/frost-glide-gen.ts -- --job 17     one job (writes job-017.json)
 *   npx vite-node scripts/frost-glide-gen.ts -- --merge      only merge the job files
 *   options: --tries N (per job, default 400000)  --procs N (default: cores - 2)  --out DIR
 *
 * Output: /tmp/agent-tasks/frost-glide/levels/pool.json (not in the repo: a few MB). Then run frost-glide-grade.ts.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseLevel, solve } from '../src/games/frost-glide/rules';
import { analyse, hardErrors, rng, tidy, POOL_DIR, type Candidate, type Metrics } from './frost-glide-metrics';


type Mix = Metrics['mix'];
const MIXES: Mix[] = ['slide', 'shards', 'gates', 'gates+shards'];
/** Width x height. A phone is taller than wide, so the non-square boards are portrait. */
const SIZES: [number, number][] = [[7, 7], [7, 9], [8, 8], [8, 10], [9, 9], [9, 11], [10, 10], [11, 11]];
const STYLES = ['scatter', 'bars', 'notch', 'mirror'] as const;
/** Shortest solution lengths worth keeping per mix, and how many boards of one length one job may keep. */
const PAR: Record<Mix, [number, number]> = { slide: [3, 22], shards: [5, 22], gates: [5, 22], 'gates+shards': [7, 22] };
const PER_PAR = 8;
/** Repeats of every (mix, size): the harder mixes are rarer, so they get more. */
const REPS: Record<Mix, number> = { slide: 4, shards: 4, gates: 5, 'gates+shards': 5 };
/** After tidy() a board may be mostly ice block; those look like corridors, not a frozen lake. Interior blocks / interior tiles. */
const MAX_WALLS = .28;

type Job = { id: number; mix: Mix; w: number; h: number; seed: number };
const JOBS: Job[] = [];
for (const mix of MIXES) for (const [w, h] of SIZES) for (let r = 0; r < REPS[mix]; r++) JOBS.push({ id: JOBS.length, mix, w, h, seed: 20261209 + JOBS.length * 7919 });

function board(job: Job, R: () => number): { rows: string[]; style: string } | null {
  const { w, h, mix } = job, style = STYLES[Math.floor(R() * STYLES.length)];
  const g: string[][] = [];
  const d = style === 'scatter' ? .05 + R() * .10 : .02 + R() * .07;
  for (let y = 0; y < h; y++) { g.push([]); for (let x = 0; x < w; x++) g[y].push(x === 0 || y === 0 || x === w - 1 || y === h - 1 || R() < d ? '#' : '.'); }
  if (style === 'bars') {
    for (let k = 2 + Math.floor(R() * 3); k > 0; k--) {
      const len = 2 + Math.floor(R() * 2), horiz = R() < .5, x = 1 + Math.floor(R() * (w - 2)), y = 1 + Math.floor(R() * (h - 2));
      for (let i = 0; i < len; i++) { const xx = x + (horiz ? i : 0), yy = y + (horiz ? 0 : i); if (xx < w - 1 && yy < h - 1) g[yy][xx] = '#'; }
    }
  } else if (style === 'notch') {
    for (let k = 1 + Math.floor(R() * 3); k > 0; k--) {
      const nw = 1 + Math.floor(R() * 2), nh = 1 + Math.floor(R() * 3), left = R() < .5, top = R() < .5;
      for (let j = 0; j < nh; j++) for (let i = 0; i < nw; i++) g[top ? 1 + j : h - 2 - j][left ? 1 + i : w - 2 - i] = '#';
    }
  } else if (style === 'mirror') {
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (x > (w - 1) / 2) g[y][x] = g[y][w - 1 - x];
  }
  const free: [number, number][] = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (g[y][x] === '.') free.push([x, y]);
  for (let i = free.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [free[i], free[j]] = [free[j], free[i]]; }
  const items = ['S', 'E'];
  const gated = mix === 'gates' || mix === 'gates+shards';
  if (mix === 'shards') for (let k = 1 + Math.floor(R() * 4); k > 0; k--) items.push('*');
  if (mix === 'gates+shards') for (let k = 1 + Math.floor(R() * 3); k > 0; k--) items.push('*');
  if (gated) {
    const nA = 1 + Math.floor(R() * 2), nB = Math.floor(R() * 3), nO = R() < .8 ? 1 : 2;
    for (let k = 0; k < nA; k++) items.push('A');
    for (let k = 0; k < nB; k++) items.push('B');
    for (let k = 0; k < nO; k++) items.push('o');
  }
  if (free.length < items.length + 8) return null;
  items.forEach((c, i) => { g[free[i][1]][free[i][0]] = c; });
  return { rows: g.map(r => r.join('')), style };
}

function runJob(job: Job, tries: number): Candidate[] {
  const R = rng(job.seed), out: Candidate[] = [], kept = new Map<number, number>(), seen = new Set<string>();
  const [lo, hi] = PAR[job.mix];
  for (let t = 0; t < tries; t++) {
    const b = board(job, R); if (!b) continue;
    const sol = solve(parseLevel(b.rows));
    if (!sol || sol.length < lo || sol.length > hi || (kept.get(sol.length) ?? 0) >= PER_PAR) continue;
    const rows = tidy(b.rows), m = analyse(rows);
    if (!m || m.mix !== job.mix || m.walls > MAX_WALLS * (m.walls + m.ice) || hardErrors(rows, m).length || seen.has(m.canon)) continue;
    seen.add(m.canon); kept.set(m.par, (kept.get(m.par) ?? 0) + 1);
    out.push({ rows, job: job.id, style: b.style, m });
  }
  return out;
}

const jobFile = (dir: string, id: number) => join(dir, `job-${String(id).padStart(3, '0')}.json`);

function merge(dir: string) {
  const all: Candidate[] = [], seen = new Set<string>();
  for (const job of JOBS) {
    if (!existsSync(jobFile(dir, job.id))) throw new Error(`job ${job.id} has not run`);
    for (const c of JSON.parse(readFileSync(jobFile(dir, job.id), 'utf8')) as Candidate[]) if (!seen.has(c.m.canon)) { seen.add(c.m.canon); all.push(c); }
  }
  writeFileSync(join(dir, 'pool.json'), JSON.stringify(all));
  console.log(`pool: ${all.length} boards from ${JOBS.length} jobs -> ${join(dir, 'pool.json')}`);
}

async function main() {
  const argv = process.argv.slice(2), arg = (name: string) => { const i = argv.indexOf(`--${name}`); return i < 0 ? undefined : argv[i + 1]; };
  const dir = arg('out') ?? POOL_DIR, tries = Number(arg('tries') ?? 400000);
  mkdirSync(dir, { recursive: true });
  if (argv.includes('--merge')) return merge(dir);
  if (arg('job') !== undefined) {
    const job = JOBS[Number(arg('job'))], t0 = Date.now(), out = runJob(job, tries);
    writeFileSync(jobFile(dir, job.id), JSON.stringify(out));
    const pars = new Map<number, number>(); for (const c of out) pars.set(c.m.par, (pars.get(c.m.par) ?? 0) + 1);
    console.log(`job ${job.id} ${job.mix} ${job.w}x${job.h}: ${out.length} kept in ${((Date.now() - t0) / 1000).toFixed(0)}s  par:count ${[...pars].sort((a, b) => a[0] - b[0]).map(([p, n]) => `${p}:${n}`).join(' ')}`);
    return;
  }
  const procs = Number(arg('procs') ?? Math.max(1, cpus().length - 2)), self = fileURLToPath(import.meta.url);
  let nextJob = 0;
  await Promise.all(Array.from({ length: procs }, async () => {
    while (nextJob < JOBS.length) {
      const id = nextJob++;
      await new Promise<void>((resolve, reject) => {
        const p = spawn('npx', ['vite-node', self, '--', '--job', String(id), '--tries', String(tries), '--out', dir], { stdio: 'inherit' });
        p.on('exit', code => code === 0 ? resolve() : reject(new Error(`job ${id} exited with ${code}`)));
      });
    }
  }));
  merge(dir);
}

void main();
