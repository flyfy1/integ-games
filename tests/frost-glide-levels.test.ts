import { describe, expect, it } from 'vitest';
import { CHAPTER_DATA, type Loc } from '../src/games/frost-glide/level-data';
import { parseLevel, replay, solve, withoutSwitches } from '../src/games/frost-glide/rules';
import { analyze } from '../src/games/frost-glide/solver';

/**
 * The level set as data. Nothing here names a level, a par or a solution: everything is derived from the solver,
 * so the set can be replaced without touching this file (only the shape, five chapters of ten, is fixed).
 */
const ALL = CHAPTER_DATA.flatMap((ch, c) => ch.levels.map((lv, i) => ({ ...lv, where: `chapter ${c + 1} level ${i + 1}` })));
const count = (rows: readonly string[], ch: string) => rows.join('').split(ch).length - 1;

/** A quarter turn clockwise; works for boards that are not square. */
function turn(rows: readonly string[]): string[] {
  const out: string[] = [];
  for (let x = 0; x < rows[0].length; x++) { let r = ''; for (let y = rows.length - 1; y >= 0; y--) r += rows[y][x]; out.push(r); }
  return out;
}
/** The smallest of a board's 8 images (4 turns, each mirrored or not): equal for boards that are turns or mirrors of each other. */
function canonical(rows: readonly string[]): string {
  const images: string[] = [];
  let cur = rows.slice();
  for (let i = 0; i < 4; i++) {
    images.push(cur.join('/'), cur.map(r => [...r].reverse().join('')).join('/'));
    cur = turn(cur);
  }
  return images.sort()[0];
}
const both = (l: Loc | undefined) => l === undefined || (typeof l.en === 'string' && l.en.trim() !== '' && typeof l.zh === 'string' && l.zh.trim() !== '');

describe('frost glide level set', () => {
  it('is five chapters of ten levels', () => {
    expect(CHAPTER_DATA.map(ch => ch.levels.length)).toEqual([10, 10, 10, 10, 10]);
  });

  it('gives every chapter name, blurb, level name and tip in both languages', () => {
    for (const ch of CHAPTER_DATA) {
      expect(ch.name.en.trim() && ch.name.zh.trim(), 'chapter name').toBeTruthy();
      expect(both(ch.blurb), `blurb of ${ch.name.en}`).toBe(true);
    }
    for (const lv of ALL) {
      expect(both(lv.name), `name of ${lv.where}`).toBe(true);
      expect(both(lv.tip), `tip of ${lv.where}`).toBe(true);
    }
  });

  it('writes tips as plain text with only <b> and the four tint classes', () => {
    for (const lv of ALL) for (const text of lv.tip ? [lv.tip.en, lv.tip.zh] : []) {
      const rest = text.replace(/<b(?: class="(?:gem|sw|amber|violet)")?>[^<>]*<\/b>/g, '');
      expect(/[<>]/.test(rest), `${lv.where}: ${text}`).toBe(false);
    }
  });

  it('has rectangular boards of known tiles with one start and one light gate, at most 12 by 12', () => {
    for (const lv of ALL) {
      const w = lv.rows[0].length;
      expect(lv.rows.every(r => r.length === w), lv.where).toBe(true);
      expect(/^[#.SE*oAB]+$/.test(lv.rows.join('')), lv.where).toBe(true);
      expect([count(lv.rows, 'S'), count(lv.rows, 'E')], lv.where).toEqual([1, 1]);
      expect(Math.max(w, lv.rows.length), lv.where).toBeLessThanOrEqual(12);
      expect(Math.min(w, lv.rows.length), lv.where).toBeGreaterThanOrEqual(7);
      expect(() => parseLevel(lv.rows), lv.where).not.toThrow();
    }
  });

  it('can be solved, and stores the shortest solution length as par', () => {
    for (const lv of ALL) {
      const L = parseLevel(lv.rows), sol = solve(L);
      expect(sol, `${lv.where} is unsolvable`).not.toBeNull();
      expect(sol!.length, `par of ${lv.where}`).toBe(lv.par);
      expect(analyze(L).par, `analysis of ${lv.where}`).toBe(lv.par);
      expect(replay(L, sol!).won, `replay of ${lv.where}`).toBe(true);
    }
  });

  it('needs its switch wherever it has one, and has no gates without a switch', () => {
    for (const lv of ALL) {
      const gates = count(lv.rows, 'A') + count(lv.rows, 'B'), switches = count(lv.rows, 'o');
      if (!switches) { expect(gates, `${lv.where} has gates but no switch`).toBe(0); continue; }
      expect(gates, `${lv.where} has a switch but no gate`).toBeGreaterThan(0);
      expect(solve(parseLevel(withoutSwitches(lv.rows))), `${lv.where} is solvable without its switch`).toBeNull();
    }
  });

  it('needs every star shard: without any one of them the route is shorter', () => {
    for (const lv of ALL) lv.rows.forEach((r, y) => {
      for (let x = 0; x < r.length; x++) {
        if (r[x] !== '*') continue;
        const without = lv.rows.map((row, j) => j === y ? row.slice(0, x) + '.' + row.slice(x + 1) : row);
        expect(solve(parseLevel(without))!.length, `${lv.where}: shard at ${x},${y} is on the way anyway`).toBeLessThan(lv.par);
      }
    });
  });

  it('has no two levels that are the same board turned or mirrored', () => {
    const seen = new Map<string, string>();
    for (const lv of ALL) {
      const k = canonical(lv.rows);
      expect(seen.get(k), `${lv.where} repeats ${seen.get(k)}`).toBeUndefined();
      seen.set(k, lv.where);
    }
    // the check itself: a board equals its own quarter turn and mirror image under canonical()
    const sample = ALL[ALL.length - 1].rows;
    expect(canonical(turn(sample))).toBe(canonical(sample));
    expect(canonical(sample.map(r => [...r].reverse().join('')))).toBe(canonical(sample));
    expect(canonical(sample.slice().reverse())).toBe(canonical(sample));
  });
});
