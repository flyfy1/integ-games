import type { Move, MoveResult, Puzzle, State } from './types';

/** Plus Pals rules: pure, no DOM. See types.ts for the game in three lines. */
export function initialState(p: Puzzle): State {
  return {
    cols: p.cols, rows: p.rows, cap: p.cap, adjacency: p.adjacency,
    pieces: p.pieces.map((q, i) => ({ id: i + 1, value: q.value, cell: q.cell })),
    monsters: p.monsters.map((want, i) => ({ id: i + 1, want, fed: false })),
    scissors: p.scissors, moves: 0, nextId: p.pieces.length + 1
  };
}

export const isWon = (s: State) => s.monsters.every(m => m.fed);

export function adjacent(s: State, a: number, b: number): boolean {
  const ax = a % s.cols, ay = Math.floor(a / s.cols), bx = b % s.cols, by = Math.floor(b / s.cols);
  return Math.abs(ax - bx) + Math.abs(ay - by) === 1;
}

export function emptyCells(s: State): number[] {
  const used = new Set(s.pieces.map(p => p.cell));
  const out: number[] = [];
  for (let c = 0; c < s.cols * s.rows; c += 1) if (!used.has(c)) out.push(c);
  return out;
}

export function applyMove(s: State, m: Move): MoveResult {
  const piece = (id: number) => s.pieces.find(p => p.id === id);
  if (m.t === 'merge') {
    const a = piece(m.a), b = piece(m.b);
    if (!a || !b || a === b) return { ok: false, why: 'invalid' };
    if (s.adjacency && !adjacent(s, a.cell, b.cell)) return { ok: false, why: 'not-adjacent' };
    if (a.value + b.value > s.cap) return { ok: false, why: 'too-big' };
    return { ok: true, state: { ...s, moves: s.moves + 1, pieces: s.pieces.filter(p => p !== a).map(p => (p === b ? { ...b, value: a.value + b.value } : p)) } };
  }
  if (m.t === 'feed') {
    const p = piece(m.piece), mon = s.monsters.find(x => x.id === m.monster);
    if (!p || !mon) return { ok: false, why: 'invalid' };
    if (mon.fed) return { ok: false, why: 'already-fed' };
    if (p.value !== mon.want) return { ok: false, why: p.value > mon.want ? 'too-many' : 'too-few' };
    return { ok: true, state: { ...s, moves: s.moves + 1, pieces: s.pieces.filter(q => q !== p), monsters: s.monsters.map(x => (x === mon ? { ...mon, fed: true } : x)) } };
  }
  const p = piece(m.piece);
  if (!p) return { ok: false, why: 'invalid' };
  if (s.scissors <= 0) return { ok: false, why: 'no-scissors' };
  if (!Number.isInteger(m.left) || m.left < 1 || m.left >= p.value || !emptyCells(s).includes(m.cell)) return { ok: false, why: 'bad-split' };
  return {
    ok: true,
    state: { ...s, moves: s.moves + 1, scissors: s.scissors - 1, nextId: s.nextId + 1, pieces: [...s.pieces.map(q => (q === p ? { ...p, value: m.left } : q)), { id: s.nextId, value: p.value - m.left, cell: m.cell }] }
  };
}
