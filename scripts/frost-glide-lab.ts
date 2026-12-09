/**
 * Frost Glide level lab: prints every level's true par, a shortest solution, the number of reachable states and
 * dead positions, and whether its switches are needed. Run it after editing src/games/frost-glide/levels.ts and
 * copy the pars into the data (the unit tests fail when a stored par is not the solver's optimum).
 *
 *   npx vite-node scripts/frost-glide-lab.ts        every level
 *   npx vite-node scripts/frost-glide-lab.ts 7      one level, drawn
 */
import { LEVELS } from '../src/games/frost-glide/levels';
import { parseLevel, solve, withoutSwitches } from '../src/games/frost-glide/rules';
import { analyze } from '../src/games/frost-glide/solver';

const only = Number(process.argv[2]) || 0;
let wrong = 0;
for (const lv of LEVELS) {
  if (only && lv.index + 1 !== only) continue;
  const L = parseLevel(lv.rows), sol = solve(L), a = analyze(L);
  const needs = !L.hasSwitch ? '-' : solve(parseLevel(withoutSwitches(lv.rows))) ? 'NOT NEEDED' : 'needed';
  const ok = sol !== null && sol.length === lv.par;
  if (!ok) wrong++;
  console.log(`${String(lv.index + 1).padStart(2)} ${lv.name.en.padEnd(16)} ${L.w}x${L.h}  par ${sol ? sol.length : 'UNSOLVABLE'}${ok ? '' : ` (stored ${lv.par})`}  shards ${L.gems.length}  states ${a.states}  dead ${a.dead}  switch ${needs}  ${sol ? sol.join('') : ''}`);
  if (only) console.log(lv.rows.join('\n'));
}
if (wrong) { console.error(`${wrong} level(s) with a wrong or missing par`); process.exitCode = 1; }
