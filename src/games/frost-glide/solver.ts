import { DIRS, isWon, slide, solve, startState, stateKey, type Dir, type Level, type State } from './rules';

/**
 * Whole-level analysis: every state reachable from the start and its distance to the open gate (forward flood,
 * then a backward breadth-first search). The game uses it for the hint and the "out of reach" notice; the tests
 * use it to check the stored pars. Levels are small (tiles x 2 gate states x shard subsets), so this is instant.
 */
export type Analysis = {
  ids: Map<number, number>;
  /** Moves to the gate per state id; -1 means the gate can no longer be reached from there. */
  dist: Int32Array;
  states: number; dead: number; par: number | null;
};

export function analyze(L: Level, from: State = startState(L)): Analysis {
  const ids = new Map<number, number>(), queue: State[] = [], preds: number[][] = [], won: number[] = [];
  const add = (s: State) => {
    const k = stateKey(L, s); let id = ids.get(k);
    if (id === undefined) { id = queue.length; ids.set(k, id); preds.push([]); queue.push(s); if (isWon(L, s)) won.push(id); }
    return id;
  };
  add(from);
  for (let i = 0; i < queue.length; i++) {
    const s = queue[i]; if (isWon(L, s)) continue;
    for (const d of DIRS) { const r = slide(L, s, d); if (r) preds[add({ x: r.x, y: r.y, m: r.m, g: r.g })].push(i); }
  }
  const dist = new Int32Array(queue.length).fill(-1);
  let layer = won.slice(); for (const id of won) dist[id] = 0;
  for (let depth = 1; layer.length; depth++) {
    const next: number[] = [];
    for (const id of layer) for (const p of preds[id]) if (dist[p] < 0) { dist[p] = depth; next.push(p); }
    layer = next;
  }
  let dead = 0; for (const d of dist) if (d < 0) dead++;
  return { ids, dist, states: queue.length, dead, par: dist[0] >= 0 ? dist[0] : null };
}

/** Distance to the gate: a number, -1 for a dead state, or undefined when the analysis never saw this state. */
export function distanceOf(L: Level, a: Analysis | null | undefined, s: State): number | undefined {
  if (!a) return undefined;
  const id = a.ids.get(stateKey(L, s));
  return id === undefined ? undefined : a.dist[id];
}

export type Hint = { move: Dir; left: number } | { move: null; left: null };

/** The first move of a shortest solution from here, or null when the gate can no longer be reached (or you are in it). */
export function hintFrom(L: Level, s: State, analysis?: Analysis | null): Hint {
  const here = distanceOf(L, analysis, s);
  if (here !== undefined) {
    if (here <= 0) return { move: null, left: null };
    for (const d of DIRS) { const r = slide(L, s, d); if (r && distanceOf(L, analysis, r) === here - 1) return { move: d, left: here }; }
  }
  const sol = solve(L, s);
  return sol && sol.length ? { move: sol[0], left: sol.length } : { move: null, left: null };
}
