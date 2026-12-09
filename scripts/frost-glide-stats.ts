/**
 * Frost Glide: reads the measured difficulty of the levels and prints it in play order, next to the model score
 * (frost-glide-metrics.ts) that the order was built from.
 *
 *   npx vite-node scripts/frost-glide-stats.ts                                the production API
 *   npx vite-node scripts/frost-glide-stats.ts -- http://127.0.0.1:8177       another backend (or FROST_GLIDE_STATS=...)
 *   npx vite-node scripts/frost-glide-stats.ts -- stats.json                  a file: a saved answer of the API, or
 *                                                                             what Copy in the game's Stats view gives
 *   options: --min N   clears a level needs before it is ranked (default 5; a device file has 1 per level at most)
 *            --far N   how many places off its play-order place a level must rank to be listed (default: a fifth of
 *                      the ranked levels, at least 3)
 *
 * The API answers GET {base}/api/puzzle-stats?game=frost-glide with one row per level id (a hash of the level's
 * rows, see levels.ts): starts, clears and, over the first clears, median and average moves and time and average
 * hints, undos and resets. A device file holds one player's first clears, so every n is 0 or 1.
 *
 * Observed difficulty, for the ranking: the median time to the first clear (thinking included), longer = harder;
 * equal times are split by clear rate (clears / starts), lower = harder. Both come from players who got through, so
 * a level many give up on looks easier by time than it is: read the clear rate beside it.
 */
import { readFileSync } from 'node:fs';
import { LEVELS, levelCode, type LevelDef } from '../src/games/frost-glide/levels';
import { clock, type StatsExport } from '../src/games/frost-glide/stats';
import { analyse, score } from './frost-glide-metrics';

/** One row of the API's answer (backend/puzzle_stats.go, puzzleLevelStats). */
export type ServerRow = { level: string; par: number; starts: number; clears: number; avg_moves: number; median_moves: number; avg_ms: number; median_ms: number; avg_hints: number; avg_undos: number; avg_resets: number };
export type Source = { rows: ServerRow[]; from: string; note?: string };
export type Options = { min?: number; far?: number; modelScore?: (lv: LevelDef) => number };
export const DEFAULT_MIN = 5;

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
/** The API's answer, checked: anything that is not a row with a level id is dropped. */
export function fromServer(data: unknown, from: string): Source {
  if (!Array.isArray(data)) throw new Error('not an answer of /api/puzzle-stats: expected a JSON array');
  const rows = data.filter(r => r && typeof r === 'object' && typeof r.level === 'string').map((r: Record<string, unknown>) => ({
    level: r.level as string, par: num(r.par), starts: Math.round(num(r.starts)), clears: Math.round(num(r.clears)), avg_moves: num(r.avg_moves), median_moves: num(r.median_moves),
    avg_ms: num(r.avg_ms), median_ms: num(r.median_ms), avg_hints: num(r.avg_hints), avg_undos: num(r.avg_undos), avg_resets: num(r.avg_resets)
  }));
  return { rows, from };
}
/**
 * One device's table (the Stats view's Copy button) as rows of the same shape: a level counts one start when it was
 * attempted and one clear when it has a first-clear record. A level cleared before stats were kept has no such
 * record: it is left out of the numbers and named in the note (its best score is not its first clear).
 */
export function fromDevice(data: StatsExport, from: string): Source {
  if (!data || data.game !== 'frost-glide' || !Array.isArray(data.levels)) throw new Error('not a Frost Glide stats export: expected { game: "frost-glide", levels: [...] }');
  const rows: ServerRow[] = [], unmeasured: string[] = [];
  for (const l of data.levels) {
    if (!l || typeof l.id !== 'string') continue;
    const f = l.first;
    if (l.cleared && !f) { unmeasured.push(l.level); continue; }
    if (!f && !l.attempts) continue;
    rows.push({ level: l.id, par: num(l.par), starts: l.attempts > 0 || f ? 1 : 0, clears: f ? 1 : 0, avg_moves: num(f?.moves), median_moves: num(f?.moves), avg_ms: num(f?.ms), median_ms: num(f?.ms), avg_hints: num(f?.hints), avg_undos: num(f?.undos), avg_resets: num(f?.resets) });
  }
  return { rows, from: `${from} (one device, copied ${data.at ?? 'at an unknown time'}: every n is 0 or 1)`, note: unmeasured.length ? `Cleared on this device before stats were kept, so without a first-clear record: ${unmeasured.join(', ')}.` : undefined };
}
export function parseSource(text: string, from: string): Source {
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new Error(`${from} is not JSON`); }
  return Array.isArray(data) ? fromServer(data, from) : fromDevice(data as StatsExport, from);
}

const modelScores = new Map<string, number>();
/** The model difficulty score of a level in the set (frost-glide-metrics.ts), about 0 to 100. */
export function modelScore(lv: LevelDef): number {
  if (!modelScores.has(lv.id)) { const m = analyse(lv.rows); modelScores.set(lv.id, m ? score(m) : NaN); }
  return modelScores.get(lv.id)!;
}

function table(head: string[], body: string[][], left = 2): string {
  const w = head.map((h, i) => Math.max(h.length, ...body.map(r => r[i].length)));
  const line = (r: string[]) => r.map((c, i) => (i < left ? c.padEnd(w[i]) : c.padStart(w[i]))).join('  ').trimEnd();
  return [line(head), w.map(n => '-'.repeat(n)).join('  '), ...body.map(line)].join('\n');
}
function spearman(a: number[], b: number[]): number {
  const rank = (xs: number[]) => { const o = xs.map((x, i) => [x, i]).sort((p, q) => p[0] - q[0]), r = new Array<number>(xs.length); for (let i = 0; i < o.length;) { let j = i; while (j < o.length && o[j][0] === o[i][0]) j++; for (let k = i; k < j; k++) r[o[k][1]] = (i + j - 1) / 2; i = j; } return r; };
  const x = rank(a), y = rank(b), n = x.length, mx = x.reduce((s, v) => s + v, 0) / n, my = y.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : NaN;
}
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
const one = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
const rate = (r: ServerRow) => (r.starts > 0 ? r.clears / r.starts : NaN);
const pct = (v: number) => (Number.isNaN(v) ? '–' : `${Math.round(v * 100)}%`);

/** The whole readout as text. `levels` is the set in play order. */
export function readout(src: Source, levels: readonly LevelDef[] = LEVELS, opts: Options = {}): string {
  const min = Math.max(1, Math.round(opts.min ?? DEFAULT_MIN)), model = opts.modelScore ?? modelScore;
  const byId = new Map(src.rows.map(r => [r.level, r]));
  const known = new Set(levels.map(l => l.id));
  const out: string[] = [];
  const seen = levels.filter(l => byId.has(l.id)).length, starts = src.rows.filter(r => known.has(r.level)).reduce((n, r) => n + r.starts, 0), clears = src.rows.filter(r => known.has(r.level)).reduce((n, r) => n + r.clears, 0);
  out.push(`Frost Glide measured difficulty — ${src.from}`);
  out.push(`${seen} of ${levels.length} level${levels.length === 1 ? "" : "s"} have data: ${starts} start${starts === 1 ? "" : "s"}, ${clears} first clear${clears === 1 ? "" : "s"}.`);
  if (src.note) out.push(src.note);
  if (!seen) out.push('No level of the current set has any data yet. The table below shows the set with its model score only.');
  out.push('');

  // ---- the table, in play order
  const thin = (r: ServerRow, text: string) => (r.clears < min ? `(${text})` : text);
  const body = levels.map((lv) => {
    const r = byId.get(lv.id), dash = '–';
    const measured = r && r.clears > 0 ? [thin(r, one(r.median_moves)), thin(r, (r.median_moves / lv.par).toFixed(2)), thin(r, clock(r.median_ms)), thin(r, r.avg_hints.toFixed(1)), thin(r, r.avg_undos.toFixed(1)), thin(r, r.avg_resets.toFixed(1))] : [dash, dash, dash, dash, dash, dash];
    return [levelCode(lv), (lv.name?.en ?? '').slice(0, 18), String(lv.par), model(lv).toFixed(0), r ? String(r.starts) : dash, r ? String(r.clears) : dash, r ? pct(rate(r)) : dash, ...measured];
  });
  out.push(table(['level', 'name', 'par', 'model', 'starts', 'clears', 'rate', 'moves', '÷par', 'time', 'hints', 'undos', 'resets'], body));
  out.push('');
  out.push(`model = the difficulty score the play order was built from; rate = clears ÷ starts; moves and time = medians over first clears (clears is their n); ÷par = median moves ÷ par; hints, undos, resets = averages per first clear.`);
  if (min > 1) out.push(`Values in brackets rest on fewer than ${min} clears: too few to read anything into.`);
  if (src.rows.some(r => known.has(r.level) && r.starts > 0 && r.clears > r.starts)) out.push('A rate over 100% is possible: start and clear are sent separately, and a start can be lost when a clear is not.');
  const drift = levels.filter(l => byId.has(l.id) && byId.get(l.id)!.par !== l.par);
  if (drift.length) out.push(`Par differs between the server's newest row and the set: ${drift.map(l => `${levelCode(l)} (server ${byId.get(l.id)!.par}, set ${l.par})`).join(', ')}.`);
  out.push('');

  // ---- candidates for re-ordering
  out.push('Candidates for re-ordering');
  const ranked = levels.filter(l => (byId.get(l.id)?.clears ?? 0) >= min);
  if (ranked.length < 3) {
    out.push(`Not ranked: ${ranked.length} level${ranked.length === 1 ? ' has' : 's have'} at least ${min} first clear${min === 1 ? '' : 's'}, and a ranking needs three such levels.${min > 1 ? ' (--min lowers the bar; with one clear per level it is one person\'s afternoon, not a difficulty.)' : ''}`);
  } else {
    const far = Math.max(1, Math.round(opts.far ?? Math.max(3, Math.ceil(ranked.length / 5))));
    // Harder = longer median time; equal times: the lower clear rate is harder; then play order.
    const hard = (l: LevelDef) => byId.get(l.id)!;
    const observed = [...ranked].sort((a, b) => hard(a).median_ms - hard(b).median_ms || (Number.isNaN(rate(hard(b))) ? 1 : rate(hard(b))) - (Number.isNaN(rate(hard(a))) ? 1 : rate(hard(a))) || a.index - b.index);
    const place = new Map(observed.map((l, i) => [l.id, i + 1]));
    out.push(`Observed difficulty = median time to the first clear, ties split by the lower clear rate. Ranked: the ${ranked.length} levels with at least ${min} first clear${min === 1 ? '' : 's'}; a level's place in play order is counted among those ${ranked.length} only.`);
    if (min < DEFAULT_MIN) out.push(`Caution: with --min ${min} a rank can rest on ${min === 1 ? 'a single clear' : `${min} clears`}.`);
    out.push(`Agreement of the observed order with play order: Spearman ${spearman(ranked.map((_, i) => i), ranked.map(l => place.get(l.id)!)).toFixed(2)}; with the model score: ${spearman(ranked.map(l => model(l)), ranked.map(l => place.get(l.id)!)).toFixed(2)} (1 = same order).`);
    const off = ranked.map((l, i) => ({ l, play: i + 1, obs: place.get(l.id)!, r: hard(l) })).filter(x => Math.abs(x.obs - x.play) >= far).sort((a, b) => Math.abs(b.obs - b.play) - Math.abs(a.obs - a.play) || a.play - b.play);
    if (!off.length) out.push(`No level ranks ${far} or more places away from its place in play order.`);
    else {
      out.push(`${off.length} level${off.length === 1 ? '' : 's'} rank${off.length === 1 ? 's' : ''} ${far} or more places away from ${off.length === 1 ? 'its' : 'their'} place in play order:`);
      out.push(table(['level', 'name', 'plays', 'ranks', 'off', 'time', 'rate', 'n', 'model', ''], off.map(x => [levelCode(x.l), (x.l.name?.en ?? '').slice(0, 18), ordinal(x.play), ordinal(x.obs), `${x.obs > x.play ? '+' : ''}${x.obs - x.play}`, clock(x.r.median_ms), pct(rate(x.r)), String(x.r.clears), model(x.l).toFixed(0), x.obs > x.play ? 'harder than its place: move later?' : 'easier than its place: move earlier?'])));
    }
  }
  out.push('');

  // ---- ids the server has that the set does not
  const stray = src.rows.filter(r => !known.has(r.level));
  out.push('Ids not in the current set');
  if (!stray.length) out.push('None.');
  else {
    out.push('Retired boards (a level whose rows changed gets a new id) or junk posted to the public endpoint:');
    out.push(table(['id', 'par', 'starts', 'clears', 'moves', 'time'], stray.map(r => [r.level, String(r.par), String(r.starts), String(r.clears), r.clears ? one(r.median_moves) : '–', r.clears ? clock(r.median_ms) : '–']), 1));
  }
  return out.join('\n');
}

/** Where the numbers come from: a file, or an API base. */
export async function load(source: string): Promise<Source> {
  if (!/^https?:\/\//.test(source)) return parseSource(readFileSync(source, 'utf8'), source);
  const url = `${source.replace(/\/$/, '')}/api/puzzle-stats?game=frost-glide`;
  let res: Response;
  try { res = await fetch(url, { signal: AbortSignal.timeout(10000) }); } catch (e) { throw new Error(`could not reach ${url}: ${(e as Error).cause instanceof Error ? ((e as Error).cause as Error).message : (e as Error).message}`); }
  if (res.status !== 200) throw new Error(`${url} answered ${res.status}${res.status === 404 ? ' (a backend without the puzzle-stats route?)' : ''}`);
  let data: unknown;
  try { data = await res.json(); } catch { throw new Error(`${url} did not answer JSON`); }
  return fromServer(data, url);
}

async function main(args: string[]) {
  const opt = (name: string) => { const i = args.indexOf(name); if (i < 0) return undefined; const v = Number(args[i + 1]); args.splice(i, 2); if (!Number.isFinite(v) || v < 1) throw new Error(`${name} needs a number of 1 or more`); return v; };
  const min = opt('--min'), far = opt('--far');
  // Without a source it is the production API, at the base the site itself uses: core/online.ts picks it by hostname when it loads.
  const production = async () => { (globalThis as unknown as { location: unknown }).location ??= { hostname: 'games.integ.life' }; return (await import('../src/core/online')).apiBase; };
  const source = args.find(a => a !== '--') ?? process.env.FROST_GLIDE_STATS ?? await production();
  console.log(readout(await load(source), LEVELS, { min, far }));
}
// Run as a script (vite-node), not when a test imports the functions above.
if (!process.env.VITEST) main(process.argv.slice(2)).catch((e) => { console.error(`frost-glide-stats: ${(e as Error).message}`); process.exit(1); });
