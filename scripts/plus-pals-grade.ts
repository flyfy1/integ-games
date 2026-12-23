/**
 * Plus Pals level grader: one line per campaign level, for tuning the difficulty curve.
 *   npx vite-node scripts/plus-pals-grade.ts            every level
 *   npx vite-node scripts/plus-pals-grade.ts 3          one world
 *   npx vite-node scripts/plus-pals-grade.ts 3-4        one level, with its shortest solution
 *
 * Columns: pals and monsters as numbers; par; "first" = first moves that can still win / all different first
 * moves (moves that lead to the same position count once), then how many of them are on a shortest line;
 * "dead" = dead-end positions / all reachable positions; "naive" = does a player who feeds whenever a pal fits and
 * otherwise pushes the leftmost pal onto the next one to its right clear the level.
 */
import { LEVELS } from '../src/games/plus-pals/levels';
import { applyMove, initialState } from '../src/games/plus-pals/rules';
import { analyze, solve } from '../src/games/plus-pals/solver';
import type { LevelDef, Move, State } from '../src/games/plus-pals/types';

function describe(s: State, m: Move): string {
  const v = (id: number) => s.pieces.find(p => p.id === id)!.value;
  if (m.t === 'merge') return `${v(m.a)}+${v(m.b)}`;
  if (m.t === 'feed') return `feed ${v(m.piece)}`;
  if (m.t === 'rain') return 'rain';
  return `cut ${v(m.piece)} into ${m.left}|${v(m.piece) - m.left}`;
}

function solutionText(l: LevelDef): string {
  let s = initialState(l);
  const out: string[] = [];
  for (const m of solve(s) ?? []) { out.push(describe(s, m)); const r = applyMove(s, m); if (r.ok) s = r.state; }
  return out.join(', ');
}

function gradeRow(l: LevelDef): string[] {
  const t0 = performance.now();
  const a = analyze(l);
  const ms = performance.now() - t0;
  const rule = [l.adjacency ? 'adj' : '', l.scissors ? `cut${l.scissors}` : ''].filter(Boolean).join('+') || '-';
  return [
    l.id, `${l.cols}x${l.rows}`, [...l.pieces].map(p => p.value).sort((x, y) => x - y).join(' '), l.monsters.join(' '), rule, String(l.par),
    `${a.first.winning}/${a.first.legal}`, String(a.first.best), `${a.dead}/${a.states}`, String(a.lines), a.naive ? 'wins' : 'no',
    a.par === l.par ? '' : `PAR MISMATCH ${a.par}`, ms > 20 ? `${ms.toFixed(0)}ms` : ''
  ];
}

function main() {
  const arg = process.argv[2] ?? '';
  const levels = LEVELS.filter(l => !arg || l.id === arg || String(l.world) === arg);
  const head = ['level', 'grid', 'pals', 'monsters', 'rule', 'par', 'first', 'best', 'dead', 'lines', 'naive', '', ''];
  const rows = [head, ...levels.map(gradeRow)];
  const width = head.map((_, c) => Math.max(...rows.map(r => r[c].length)));
  let world = 0;
  for (const r of rows) {
    const w = Number(r[0][0]);
    if (w && w !== world) { world = w; console.log(''); }
    console.log(r.map((x, c) => x.padEnd(width[c])).join('  ').trimEnd());
  }
  if (levels.length === 1) console.log(`\nsolution: ${solutionText(levels[0])}`);
}

main();
