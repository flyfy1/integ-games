import { describe, expect, it } from 'vitest';
import { CHAPTERS, LEVELS, levelCode, levelId } from '../src/games/frost-glide/levels';
import { DIRS, isWon, parseLevel, replay, slide, solve, starsFor, startState, stateKey, withoutSwitches, type State } from '../src/games/frost-glide/rules';
import { analyze, distanceOf, hintFrom } from '../src/games/frost-glide/solver';

/** Small seeded walk, so the hint test visits the same states every run. */
function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }
const at = (x: number, y: number, m = 0, g = 0): State => ({ x, y, m, g });

describe('frost glide rules', () => {
  it('slides until a block or the edge stops it, and a move into a wall is no move', () => {
    const L = parseLevel(['S...#.E']);
    const r = slide(L, startState(L), 'R')!;
    expect([r.x, r.y]).toEqual([3, 0]);
    expect(r.path.map(c => c.x)).toEqual([1, 2, 3]);
    expect(r.win).toBe(false);
    expect(slide(L, r, 'R')).toBeNull(); // against the block
    expect(slide(L, r, 'U')).toBeNull(); // outside the grid is wall
    const back = slide(L, r, 'L')!;
    expect(back.x).toBe(0); // the edge of the grid stops it too
  });

  it('collects a star shard by passing over it, once', () => {
    const L = parseLevel(['S.*.*.#', '......E']);
    const r = slide(L, startState(L), 'R')!;
    expect(r.x).toBe(5);
    expect(r.m).toBe(L.full);
    expect(r.path.filter(c => c.gem >= 0).map(c => [c.x, c.gem])).toEqual([[2, 0], [4, 1]]);
    const again = slide(L, r, 'L')!;
    expect(again.m).toBe(L.full);
    expect(again.path.every(c => c.gem < 0)).toBe(true);
  });

  it('passes straight over the closed light gate and stops in it once it is open', () => {
    const L = parseLevel(['S.E.*.#']);
    const out = slide(L, startState(L), 'R')!;
    expect(out.win).toBe(false);
    expect(out.x).toBe(5); // went over the gate at x=2, picked the shard up at x=4
    expect(out.m).toBe(L.full);
    const home = slide(L, out, 'L')!;
    expect(home.win).toBe(true);
    expect([home.x, home.y]).toEqual([L.ex, L.ey]); // the open gate stops the slide
    expect(isWon(L, home)).toBe(true);
    // A shard picked up on the way in opens the gate for that same slide.
    const M = parseLevel(['S*E..']);
    expect(slide(M, startState(M), 'R')!.win).toBe(true);
    // With no shards the gate is open from the start.
    const N = parseLevel(['S.E..']);
    const n = slide(N, startState(N), 'R')!;
    expect(n.win).toBe(true); expect(n.x).toBe(2);
  });

  it('treats a closed gate as a wall: amber starts closed, violet starts open', () => {
    const L = parseLevel(['S.A...', '.....E']);
    expect(slide(L, startState(L), 'R')!.x).toBe(1);
    expect(slide(L, at(0, 0, 0, 1), 'R')!.x).toBe(5);
    const V = parseLevel(['S.B...', '.....E']);
    expect(slide(V, startState(V), 'R')!.x).toBe(5);
    expect(slide(V, at(0, 0, 0, 1), 'R')!.x).toBe(1);
  });

  it('swaps the gates in the middle of a slide, every time a switch is crossed', () => {
    // Crossing the switch opens the amber gate ahead and the slide carries on through it.
    const L = parseLevel(['So.A..#', '......E']);
    const r = slide(L, startState(L), 'R')!;
    expect(r.x).toBe(5); expect(r.g).toBe(1);
    expect(r.path.filter(c => c.sw).map(c => c.x)).toEqual([1]);
    // Crossing it closes the violet gate ahead: the slide stops short of it.
    const V = parseLevel(['So.B..#', '......E']);
    const v = slide(V, startState(V), 'R')!;
    expect(v.x).toBe(2); expect(v.g).toBe(1);
    // Two switches in one slide cancel out.
    const T = parseLevel(['Soo.A.#', '......E']);
    const t = slide(T, startState(T), 'R')!;
    expect(t.g).toBe(0); expect(t.x).toBe(3);
    // A gate may close while you are inside it; you slide out as usual.
    const I = parseLevel(['S.Bo..#', '......E']);
    const inside = slide(I, at(2, 0), 'R')!;
    expect(inside.x).toBe(5); expect(inside.g).toBe(1);
    const back = slide(I, inside, 'L')!; // crossing the switch again on the way back reopens the violet gate just in time
    expect(back.x).toBe(0); expect(back.g).toBe(0);
  });

  it('rejects malformed levels', () => {
    expect(() => parseLevel(['S..', '..'])).toThrow();
    expect(() => parseLevel(['S..'])).toThrow();
    expect(() => parseLevel(['S.EE'])).toThrow();
    expect(() => parseLevel(['S.E?'])).toThrow();
    expect(() => parseLevel([])).toThrow();
  });

  it('gives three stars at par, two within one and a half times par, one beyond', () => {
    expect(starsFor(10, 10)).toBe(3); expect(starsFor(9, 10)).toBe(3);
    expect(starsFor(11, 10)).toBe(2); expect(starsFor(15, 10)).toBe(2); expect(starsFor(16, 10)).toBe(1);
    expect(starsFor(6, 4)).toBe(2); expect(starsFor(11, 7)).toBe(2); expect(starsFor(12, 7)).toBe(1);
  });
});

describe('frost glide solver', () => {
  it('finds a shortest solution and reports an impossible board', () => {
    const L = parseLevel(['#####', '#S..#', '#.#.#', '#..E#', '#####']);
    const sol = solve(L)!;
    expect(sol).toHaveLength(2); // R then D, or D then R
    expect(replay(L, sol).won).toBe(true);
    expect(solve(parseLevel(['S#E']))).toBeNull();
    expect(analyze(parseLevel(['S#E'])).par).toBeNull();
    expect(solve(L, { x: L.ex, y: L.ey, m: 0, g: 0 })).toEqual([]);
  });

  it('knows a dead position: no hint, distance -1, and it is counted', () => {
    // Sliding right crosses the switch and shuts the violet gate behind you: nowhere left to go.
    const L = parseLevel(['S.Bo#', '..E##']), a = analyze(L);
    expect(a.par).toBe(2);
    expect(a.dead).toBe(1);
    const trapped = slide(L, startState(L), 'R')!;
    expect([trapped.x, trapped.y, trapped.g]).toEqual([3, 0, 1]);
    expect(DIRS.every(d => slide(L, trapped, d) === null)).toBe(true);
    expect(distanceOf(L, a, trapped)).toBe(-1);
    expect(hintFrom(L, trapped, a).move).toBeNull();
    expect(hintFrom(L, trapped).move).toBeNull();
    expect(hintFrom(L, startState(L), a)).toEqual({ move: 'D', left: 2 });
  });

  it('keys every state of a level differently', () => {
    const L = parseLevel(LEVELS[LEVELS.length - 1].rows);
    const seen = new Set<number>();
    for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) for (let g = 0; g < 2; g++) for (let m = 0; m <= L.full; m++) seen.add(stateKey(L, { x, y, m, g }));
    expect(seen.size).toBe(L.w * L.h * 2 * (L.full + 1));
  });
});

describe('frost glide levels', () => {
  it('ships at least one chapter of levels, each level with its own id; names and tips are optional but come in both languages', () => {
    expect(LEVELS.length).toBeGreaterThan(0);
    expect(new Set(LEVELS.map(l => l.id)).size).toBe(LEVELS.length);
    expect(CHAPTERS.flatMap(c => c.levels)).toEqual(LEVELS);
    for (const ch of CHAPTERS) {
      expect(ch.levels.length).toBeGreaterThan(0);
      for (const text of [ch.name.en, ch.name.zh, ...(ch.blurb ? [ch.blurb.en, ch.blurb.zh] : [])]) expect(text.trim().length).toBeGreaterThan(0);
    }
    LEVELS.forEach((lv, i) => {
      expect(lv.id).toBe(levelId(lv.rows));
      expect(lv.index).toBe(i);
      expect(CHAPTERS[lv.chapter].levels[lv.pos]).toBe(lv);
      expect(levelCode(lv)).toBe(`${lv.chapter + 1}-${lv.pos + 1}`);
      for (const text of [lv.name?.en, lv.name?.zh, lv.tip?.en, lv.tip?.zh]) if (text !== undefined) expect(text.trim().length).toBeGreaterThan(0);
      // Tips go into the page as markup: only <b> and <b class="..."> are allowed.
      for (const tip of [lv.tip?.en ?? '', lv.tip?.zh ?? '']) expect(tip.replace(/<b( class="(gem|sw|amber|violet)")?>|<\/b>/g, '')).not.toMatch(/[<>]/);
    });
  });

  it.each(LEVELS.map(l => [l.index + 1, levelCode(l), l] as const))('level %i (%s) is solvable, its par is the optimum, and the solution wins when replayed', (_n, _name, lv) => {
    const L = parseLevel(lv.rows);
    const sol = solve(L);
    expect(sol, 'no solution').not.toBeNull();
    expect(lv.par).toBe(sol!.length);
    // The backward analysis agrees with the forward search.
    const a = analyze(L);
    expect(a.par).toBe(sol!.length);
    // Replaying the solution: every move is a real move, only the last one wins, and it ends in the gate with every shard.
    let s = startState(L);
    sol!.forEach((d, i) => {
      const r = slide(L, s, d);
      expect(r, `move ${i + 1} (${d}) is blocked`).not.toBeNull();
      expect(r!.win).toBe(i === sol!.length - 1);
      s = { x: r!.x, y: r!.y, m: r!.m, g: r!.g };
    });
    expect(isWon(L, s)).toBe(true);
    const played = replay(L, sol!.join(''));
    expect(played.won).toBe(true); expect(played.made).toBe(sol!.length);
    // One move fewer never wins.
    expect(replay(L, sol!.slice(0, -1)).won).toBe(false);
  });

  const withSwitch = LEVELS.filter(l => l.rows.some(r => r.includes('o')));
  it.each(withSwitch.map(l => [l.index + 1, levelCode(l), l] as const))('level %i (%s) cannot be solved without its switches', (_n, _name, lv) => {
    expect(parseLevel(lv.rows).hasSwitch).toBe(true);
    expect(solve(parseLevel(withoutSwitches(lv.rows)))).toBeNull();
  });

  it('levels with gates all have a switch (a gate that can never change is just a wall or a floor)', () => {
    for (const lv of LEVELS) if (lv.rows.some(r => /[AB]/.test(r))) expect(lv.rows.some(r => r.includes('o')), `level ${lv.index + 1}`).toBe(true);
  });

  it('the hint always lowers the distance to the gate by exactly one, and dead positions say so', () => {
    for (const lv of LEVELS) {
      const L = parseLevel(lv.rows), a = analyze(L), rand = rng(lv.index + 7);
      let s = startState(L);
      for (let i = 0; i < 120; i++) {
        const here = distanceOf(L, a, s);
        expect(here, 'every state reached by play is in the analysis').not.toBeUndefined();
        const hnt = hintFrom(L, s, a);
        if (here === -1) { expect(hnt.move).toBeNull(); expect(solve(L, s)).toBeNull(); }
        else if (here! > 0) {
          expect(hnt.left).toBe(here);
          expect(solve(L, s)!.length).toBe(here);
          const n = slide(L, s, hnt.move!)!;
          expect(distanceOf(L, a, n)).toBe(here! - 1);
        }
        if (isWon(L, s)) { s = startState(L); continue; }
        const moves = DIRS.map(d => slide(L, s, d)).filter(r => r !== null);
        if (!moves.length) { s = startState(L); continue; }
        const pick = moves[Math.floor(rand() * moves.length)]!;
        s = { x: pick.x, y: pick.y, m: pick.m, g: pick.g };
      }
      // Without an analysis the hint falls back to a fresh search and agrees.
      expect(hintFrom(L, startState(L)).left).toBe(lv.par);
    }
  });
});
