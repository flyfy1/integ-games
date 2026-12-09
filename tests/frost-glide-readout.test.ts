import { describe, expect, it } from 'vitest';
import { LEVELS, levelCode } from '../src/games/frost-glide/levels';
import type { StatsExport, StatsRow } from '../src/games/frost-glide/stats';
import { fromDevice, fromServer, modelScore, parseSource, readout, type ServerRow } from '../scripts/frost-glide-stats';

// The readout script's pure half: what it prints for an answer of GET /api/puzzle-stats and for a device's Copy JSON.
const row = (n: number, over: Partial<ServerRow> = {}): ServerRow => {
  const lv = LEVELS[n - 1];
  return { level: lv.id, par: lv.par, starts: 20, clears: 10, avg_moves: lv.par + 1, median_moves: lv.par + 1, avg_ms: n * 10000, median_ms: n * 10000, avg_hints: 0.5, avg_undos: 1, avg_resets: 0.25, ...over };
};
const flat = { modelScore: (l: { index: number }) => l.index };
const section = (text: string, title: string) => text.slice(text.indexOf(`\n${title}\n`) + 1).split('\n\n')[0];
const line = (text: string, code: string) => text.split('\n').find(l => l.startsWith(`${code} `))!.trim().split(/\s{2,}/);

describe('frost glide readout', () => {
  it('scores every level of the set with the model', () => {
    const scores = LEVELS.map(modelScore);
    expect(scores.every(Number.isFinite)).toBe(true);
    expect(scores[0]).toBeLessThan(scores[49]);
  });

  it('prints the whole set in play order when there is no data, and ranks nothing', () => {
    const text = readout(fromServer([], 'empty'), LEVELS, flat);
    expect(text).toContain('0 of 50 levels have data: 0 starts, 0 first clears.');
    expect(text).toContain('No level of the current set has any data yet.');
    expect(text.split('\n').filter(l => /^\d-\d+ /.test(l)).map(l => l.split(' ')[0])).toEqual(LEVELS.map(levelCode));
    expect(line(text, '1-1')).toEqual(['1-1', 'First Snow', '4', '0', '–', '–', '–', '–', '–', '–', '–', '–', '–']);
    expect(section(text, 'Candidates for re-ordering')).toContain('Not ranked: 0 levels have at least 5 first clears');
    expect(section(text, 'Ids not in the current set')).toContain('None.');
  });

  it('shows n, brackets what rests on too few clears, and prints no median where nothing was cleared', () => {
    const text = readout(fromServer([row(1, { starts: 9, clears: 9, median_moves: 4.5, median_ms: 75000 }), row(2, { starts: 4, clears: 3 }), row(3, { starts: 6, clears: 0, median_moves: 0, median_ms: 0 }), row(4, { starts: 2, clears: 3 })], 'tiny'), LEVELS, flat);
    expect(line(text, '1-1')).toEqual(['1-1', 'First Snow', '4', '0', '9', '9', '100%', '4.5', '1.13', '1:15', '0.5', '1.0', '0.3']);
    expect(line(text, '1-2').slice(4)).toEqual(['4', '3', '75%', '(4)', '(1.33)', '(0:20)', '(0.5)', '(1.0)', '(0.3)']);
    expect(line(text, '1-3').slice(4)).toEqual(['6', '0', '0%', '–', '–', '–', '–', '–', '–']);
    expect(line(text, '1-4').slice(4, 7)).toEqual(['2', '3', '150%']);
    expect(text).toContain('A rate over 100% is possible');
    // One level has five clears: nothing is ranked on that.
    expect(section(text, 'Candidates for re-ordering')).toContain('Not ranked: 1 level has at least 5 first clears');
  });

  it('lists the levels whose measured rank is far from their place in play order, by median time, then clear rate', () => {
    // Twenty levels whose time rises with play order, except: 1-3 takes longest of all, 2-8 is the quickest.
    const rows = LEVELS.slice(0, 20).map((_, i) => row(i + 1));
    rows[2].median_ms = 900000; rows[17].median_ms = 5000;
    // 1-6 and 1-7 take equally long; 1-6 is cleared less often, so it counts as the harder of the two.
    rows[5].median_ms = rows[6].median_ms = 65000; rows[5].clears = 5; rows[6].clears = 18;
    rows[19].clears = 4; // too few: not ranked, so 19 levels are
    const text = readout(fromServer(rows, 'planted'), LEVELS, flat), part = section(text, 'Candidates for re-ordering');
    expect(part).toContain('the 19 levels with at least 5 first clears');
    expect(part).toContain('2 levels rank 4 or more places away');
    const listed = part.split('\n').filter(l => /^\d-\d+ /.test(l)).map(l => l.trim().split(/\s{2,}/));
    expect(listed.map(l => [l[0], l[2], l[3], l[4], l[9]])).toEqual([
      ['2-8', '18th', '1st', '-17', 'easier than its place: move earlier?'],
      ['1-3', '3rd', '19th', '+16', 'harder than its place: move later?']
    ]);
    // With every level listed (--far 1), the tie shows: 1-7 ranks before 1-6.
    const all = section(readout(fromServer(rows, 'planted'), LEVELS, { ...flat, far: 1 }), 'Candidates for re-ordering').split('\n').filter(l => /^\d-\d+ /.test(l)).map(l => l.trim().split(/\s{2,}/));
    const rank = (code: string) => all.find(l => l[0] === code)![3];
    expect([rank('1-7'), rank('1-6')]).toEqual(['6th', '7th']);
    expect(readout(fromServer(rows, 'planted'), LEVELS, { ...flat, far: 18 })).toContain('No level ranks 18 or more places away');
  });

  it('names the ids the server has that the set does not, and a par that drifted', () => {
    const text = readout(fromServer([row(1, { par: 9 }), { ...row(2), level: 'retired0board', par: 7 }, { level: 'junk', par: 0, starts: 1, clears: 0 }, null, 'x', { par: 3 }], 'stray'), LEVELS, flat);
    const part = section(text, 'Ids not in the current set');
    expect(part).toMatch(/retired0board\s+7\s+20\s+10\s+4\s+0:20/);
    expect(part).toMatch(/junk\s+0\s+1\s+0\s+–\s+–/);
    expect(text).toContain('1 of 50 levels have data: 20 starts, 10 first clears.');
    expect(text).toContain('Par differs between the server\'s newest row and the set: 1-1 (server 9, set 4).');
    expect(() => fromServer({ error: 'invalid game' }, 'x')).toThrow('expected a JSON array');
  });

  it('reads a device\'s Copy JSON: n is 1, an unfinished level is a start, an old clear has no numbers', () => {
    const lv = (n: number, over: Partial<StatsRow>): StatsRow => { const l = LEVELS[n - 1]; return { id: l.id, level: levelCode(l), n, chapter: l.chapter + 1, name: l.name?.en ?? null, par: l.par, cleared: false, best: null, attempts: 0, first: null, open: null, ...over }; };
    const copy: StatsExport = { game: 'frost-glide', v: 1, at: '2026-12-09T15:00:00.000Z', levels: [
      lv(1, { cleared: true, best: 4 }),                                                                                       // cleared before stats were kept
      lv(2, { cleared: true, best: 3, attempts: 2, first: { moves: 5, attempts: 1, ms: 61000, hints: 2, undos: 1, resets: 0 } }), // best 3 came later: the first clear took 5
      lv(3, { attempts: 3, open: { ms: 240000, hints: 0, undos: 4, resets: 2 } }),                                             // tried, not cleared
      lv(4, { open: { ms: 5000, hints: 0, undos: 0, resets: 0 } }),                                                            // only looked at
      lv(5, {})
    ] };
    const src = parseSource(JSON.stringify(copy), 'copy.json');
    expect(src.rows.map(r => [r.level, r.starts, r.clears, r.median_moves, r.median_ms])).toEqual([[LEVELS[1].id, 1, 1, 5, 61000], [LEVELS[2].id, 1, 0, 0, 0]]);
    const text = readout(src, LEVELS, flat);
    expect(text).toContain('copy.json (one device, copied 2026-12-09T15:00:00.000Z: every n is 0 or 1)');
    expect(text).toContain('Cleared on this device before stats were kept, so without a first-clear record: 1-1.');
    expect(line(text, '1-1').slice(4)).toEqual(['–', '–', '–', '–', '–', '–', '–', '–', '–']);
    expect(line(text, '1-2').slice(4)).toEqual(['1', '1', '100%', '(5)', '(1.67)', '(1:01)', '(2.0)', '(1.0)', '(0.0)']);
    expect(line(text, '1-3').slice(4, 8)).toEqual(['1', '0', '0%', '–']);
    expect(line(text, '1-4').slice(4, 6)).toEqual(['–', '–']);
    expect(section(text, 'Candidates for re-ordering')).toContain('Not ranked');
    expect(() => parseSource('{"levels":[]}', 'x')).toThrow('not a Frost Glide stats export');
    expect(() => parseSource('nope', 'x.json')).toThrow('x.json is not JSON');
    expect(() => fromDevice(null as unknown as StatsExport, 'x')).toThrow();
  });
});
