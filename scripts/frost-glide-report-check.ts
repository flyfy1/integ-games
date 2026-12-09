/**
 * Frost Glide: joins the client's difficulty reports to a real backend. It runs the game's own tracker (stats.ts),
 * payload builders, reporter and sender (report.ts) under node, with `fetch` going to a backend you started locally,
 * then reads the aggregate back and compares it with what was sent. Nothing here is typed by hand: the bodies are the
 * ones the game builds. It refuses any base that is not this machine.
 *
 *   (cd backend && GAMES_ADDR=127.0.0.1:8177 GAMES_DB_PATH=/tmp/agent-tasks/frost-glide/join/join.db go run .) &
 *   API=http://127.0.0.1:8177 npx vite-node scripts/frost-glide-report-check.ts
 */
const base = (process.env.API ?? '').replace(/\/$/, '');
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) { console.error('set API to a local backend, e.g. API=http://127.0.0.1:8177'); process.exit(2); }
// core/online.ts (imported by report.ts for the default API base) reads `location` when it loads.
(globalThis as unknown as { location: unknown }).location ??= { hostname: 'localhost' };
const { LEVELS, levelCode } = await import('../src/games/frost-glide/levels');
const { createReporter, clearPayload, startPayload, PRODUCTION_HOST, REPORT_PATH } = await import('../src/games/frost-glide/report');
const { createTracker, emptyStat } = await import('../src/games/frost-glide/stats');

type Row = { level: string; par: number; starts: number; clears: number; avg_moves: number; median_moves: number; avg_ms: number; median_ms: number; avg_hints: number; avg_undos: number; avg_resets: number };
const aggregate = async (): Promise<Row[]> => { const r = await fetch(`${base}${REPORT_PATH}?game=frost-glide`); if (r.status !== 200) throw new Error(`GET ${REPORT_PATH} answered ${r.status}`); return await r.json() as Row[]; };
const problems: string[] = [];
const check = (ok: boolean, what: string) => { if (!ok) { problems.push(what); console.log(`FAIL ${what}`); } };

// The requests as they leave, and the answers as they come back.
const seen: { body: string; status: number }[] = [];
const wire: typeof fetch = async (input, init) => {
  const res = await fetch(input, init);
  seen.push({ body: String(init?.body), status: res.status });
  console.log(`POST ${String(input)} ${String(init?.body)} -> ${res.status}`);
  return res;
};
// A visit that may report: the production host with the site analytics running (report.ts, mayReport).
const win: Record<string, unknown> = { location: { hostname: PRODUCTION_HOST }, integAnalyticsStarted: true }; win.top = win; win.self = win;
let saves = 0;
const reporter = createReporter(() => { saves++; }, { win: win as never, base, fetch: wire });
const settle = async (n: number) => { for (let i = 0; i < 200 && seen.length < n; i++) await new Promise(r => setTimeout(r, 25)); };

const lv = LEVELS[1];
const before = (await aggregate()).find(r => r.level === lv.id);
console.log(`level ${levelCode(lv)} "${lv.name?.en ?? ''}" id ${lv.id} par ${lv.par}; rows before: ${JSON.stringify(before ?? null)}`);

// One player's first clear, through the tracker on a clock we turn by hand: 20 s of thinking, a slide, a hint, an
// undo, a reset, a second attempt, 41 s in all.
let now = 0;
const stat = emptyStat(), tracker = createTracker(stat, false, () => now);
tracker.setActive(true);
now += 20000;
check(tracker.move(), 'the first slide starts an attempt');
check(reporter.report(stat, startPayload(lv.id, lv.par)), 'the start is dispatched');
now += 6000; tracker.hint(); tracker.undo(); tracker.reset();
now += 5000; tracker.move();
now += 10000;
const first = tracker.win(lv.par + 2)!;
check(reporter.report(stat, clearPayload(lv.id, lv.par, first)), 'the clear is dispatched');
await settle(2);
check(seen.length === 2 && seen.every(s => s.status === 204), `both events are answered 204 (${seen.map(s => s.status).join(', ')})`);
check(stat.sent?.start === true && stat.sent?.clear === true && saves === 2, `the record remembers both as sent (${JSON.stringify(stat.sent)}, ${saves} saves)`);
// The same events again, from the same page and from a later one (a reload keeps `sent`): nothing leaves.
reporter.report(stat, startPayload(lv.id, lv.par)); reporter.report(stat, clearPayload(lv.id, lv.par, first));
createReporter(() => {}, { win: win as never, base, fetch: wire }).retry(lv.id, lv.par, stat, true);
await new Promise(r => setTimeout(r, 200));
check(seen.length === 2, `no event is sent twice (${seen.length} requests)`);

const after = (await aggregate()).find(r => r.level === lv.id);
console.log(`GET ${base}${REPORT_PATH}?game=frost-glide -> row ${JSON.stringify(after ?? null)}`);
check(!!after && after.par === lv.par && after.starts === (before?.starts ?? 0) + 1 && after.clears === (before?.clears ?? 0) + 1, 'the aggregate has one more start and one more clear at the level\'s par');
if (after && !before) {
  // A fresh database: the one clear is the whole aggregate, so every number must be exactly what was sent.
  const want = { level: lv.id, par: lv.par, starts: 1, clears: 1, avg_moves: first.moves, median_moves: first.moves, avg_ms: first.ms, median_ms: first.ms, avg_hints: first.hints, avg_undos: first.undos, avg_resets: first.resets };
  check(JSON.stringify(after) === JSON.stringify(want), `the row is exactly what the client sent: want ${JSON.stringify(want)}`);
  check(first.ms === 41000 && first.hints === 1 && first.undos === 1 && first.resets === 1 && first.attempts === 2, `the first clear is ${JSON.stringify(first)}`);
} else console.log('(the database already had rows for this level: only the counts were compared)');
console.log(problems.length ? `report check: ${problems.length} problems` : 'report check: ok');
process.exit(problems.length ? 1 : 0);
