import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LIMITS, emptyGame, fitToLimits, isEmptyGame, mergeGame, mergeKey, mergeRecord, mergeResume, recordProblem, sameGame, sanitizeGame, sanitizeRecords, summarize, unitRecord, utf8Bytes, validateGame,
  type GameProgress, type ProgressRecord, type SaveKey
} from '../src/core/progress';
import { MockProgressServer } from '../src/core/progress-mock';
import { seededRandom } from '../src/core/services';

type Case = { name: string; a: GameProgress; b: GameProgress; want: GameProgress };
const fixture = (name: string) => resolve(process.cwd(), 'tests/fixtures', name);
type SummaryCase = { name: string; records: ProgressRecord[]; want: { cleared: number; units: number; stars: number; lastUnit: string } };
const summaryCases = JSON.parse(readFileSync(resolve(process.cwd(), 'tests/fixtures/progress-summary.json'), 'utf8')) as SummaryCase[];
const loadCases = (name: string) => JSON.parse(readFileSync(fixture(name), 'utf8')) as Case[];
/** Compare as the contract says: top-level `updatedAt` ignored, records sorted by unit. */
const shape = (game: GameProgress) => ({ ...game, updatedAt: 0, records: [...game.records].sort((x, y) => (x.unit < y.unit ? -1 : x.unit > y.unit ? 1 : 0)) });
function runCases(cases: Case[]) {
  for (const item of cases) {
    expect(shape(mergeGame(item.a, item.b)), `${item.name} (a, b)`).toEqual(shape(item.want));
    expect(shape(mergeGame(item.b, item.a)), `${item.name} (b, a)`).toEqual(shape(item.want));
    expect(shape(mergeGame(item.want, item.a)), `${item.name}: merging the result with a side changes nothing`).toEqual(shape(item.want));
  }
}

const rec = (unit: string, fields: Partial<ProgressRecord> = {}): ProgressRecord => ({ unit, kind: 'level', status: 0, stars: 0, plays: 0, firstClearedAt: 0, updatedAt: 0, ...fields });

describe('progress merge: the shared vectors', () => {
  it('passes the client\'s own cases in both orders', () => {
    const cases = loadCases('progress-merge-client.json');
    expect(cases.length).toBeGreaterThanOrEqual(12);
    runCases(cases);
  });

  // tests/fixtures/progress-merge.json is written by the backend from the same contract.
  // Both branches are merged now, so the file is required unless PROGRESS_FIXTURE_REQUIRED=0 says otherwise.
  const shared = fixture('progress-merge.json');
  const required = process.env.PROGRESS_FIXTURE_REQUIRED !== '0';
  it.skipIf(!existsSync(shared) && !required)('passes the backend\'s shared cases (tests/fixtures/progress-merge.json) in both orders', () => {
    if (!existsSync(shared)) throw new Error('tests/fixtures/progress-merge.json is missing. The backend writes this file and the client and the server must pass the same merge cases: restore it (PROGRESS_FIXTURE_REQUIRED=0 skips this test on a branch that really has no backend).');
    const cases = loadCases('progress-merge.json');
    expect(Array.isArray(cases) && cases.length > 0, 'the shared fixture must be a non-empty array of { name, a, b, want }').toBe(true);
    runCases(cases);
  });
});

describe('mergeRecord: every rule and tie-break', () => {
  it('takes the larger status, stars, plays and updatedAt, each on its own', () => {
    const merged = mergeRecord(rec('u', { status: 2, stars: 1, plays: 9, updatedAt: 5 }), rec('u', { status: 1, stars: 3, plays: 2, updatedAt: 8 }));
    expect(merged).toEqual(rec('u', { status: 2, stars: 3, plays: 9, updatedAt: 8 }));
  });
  it('keeps the better best in the direction both sides agree on', () => {
    expect(mergeRecord(rec('u', { best: 5, better: 'high' }), rec('u', { best: 9, better: 'high' })).best).toBe(9);
    expect(mergeRecord(rec('u', { best: 5, better: 'low' }), rec('u', { best: 9, better: 'low' })).best).toBe(5);
    expect(mergeRecord(rec('u', { best: -5, better: 'high' }), rec('u', { best: 0, better: 'high' })).best).toBe(0);
    expect(mergeRecord(rec('u', { best: 0, better: 'low' }), rec('u', { best: 3, better: 'low' })).best).toBe(0);
  });
  it('keeps the only best there is, with its direction, and none when neither has one', () => {
    const only = mergeRecord(rec('u', { updatedAt: 9 }), rec('u', { best: 3, better: 'low', updatedAt: 1 }));
    expect([only.best, only.better]).toEqual([3, 'low']);
    const none = mergeRecord(rec('u'), rec('u'));
    expect('best' in none).toBe(false); expect('better' in none).toBe(false);
  });
  it('lets the newer side win best and better together when the sides disagree on better', () => {
    const high = rec('u', { best: 900, better: 'high', updatedAt: 10 }), low = rec('u', { best: 12, better: 'low', updatedAt: 20 });
    expect(mergeRecord(high, low)).toMatchObject({ best: 12, better: 'low' });
    expect(mergeRecord(low, high)).toMatchObject({ best: 12, better: 'low' });
    expect(mergeRecord({ ...high, updatedAt: 30 }, low)).toMatchObject({ best: 900, better: 'high' });
  });
  it('breaks a better disagreement on the same updatedAt the same way in both orders (the larger string, "low", wins)', () => {
    const high = rec('u', { best: 900, better: 'high', updatedAt: 10 }), low = rec('u', { best: 12, better: 'low', updatedAt: 10 });
    expect(mergeRecord(high, low)).toMatchObject({ best: 12, better: 'low' });
    expect(mergeRecord(low, high)).toMatchObject({ best: 12, better: 'low' });
  });
  it('takes the smaller non-zero firstClearedAt', () => {
    expect(mergeRecord(rec('u', { firstClearedAt: 0 }), rec('u', { firstClearedAt: 0 })).firstClearedAt).toBe(0);
    expect(mergeRecord(rec('u', { firstClearedAt: 0 }), rec('u', { firstClearedAt: 70 })).firstClearedAt).toBe(70);
    expect(mergeRecord(rec('u', { firstClearedAt: 90 }), rec('u', { firstClearedAt: 70 })).firstClearedAt).toBe(70);
  });
  it('takes kind from the newer side, and the larger string on the same updatedAt', () => {
    expect(mergeRecord(rec('u', { kind: 'level', updatedAt: 9 }), rec('u', { kind: 'mode', updatedAt: 3 })).kind).toBe('level');
    expect(mergeRecord(rec('u', { kind: 'level', updatedAt: 3 }), rec('u', { kind: 'mode', updatedAt: 9 })).kind).toBe('mode');
    expect(mergeRecord(rec('u', { kind: 'game', updatedAt: 3 }), rec('u', { kind: 'level', updatedAt: 3 })).kind).toBe('level');
    expect(mergeRecord(rec('u', { kind: 'mode', updatedAt: 3 }), rec('u', { kind: 'level', updatedAt: 3 })).kind).toBe('mode');
  });
  it('does not change its inputs', () => {
    const a = Object.freeze(rec('u', { best: 1, better: 'high', updatedAt: 1 })), b = Object.freeze(rec('u', { best: 2, better: 'high', updatedAt: 2 }));
    expect(() => mergeRecord(a, b)).not.toThrow();
  });
});

describe('mergeKey, mergeResume and mergeGame', () => {
  const v = (t: number, text: string): SaveKey => ({ t, v: text }), gone = (t: number): SaveKey => ({ t, gone: true });
  it('keys: larger t; on a tie a value beats gone; of two values the larger string by code units', () => {
    expect(mergeKey(v(1, 'a'), v(2, 'A'))).toEqual(v(2, 'A'));
    expect(mergeKey(gone(5), v(2, 'x'))).toEqual(gone(5));
    expect(mergeKey(gone(5), v(5, 'x'))).toEqual(v(5, 'x'));
    expect(mergeKey(v(5, 'x'), gone(5))).toEqual(v(5, 'x'));
    expect(mergeKey(v(5, 'b'), v(5, 'a'))).toEqual(v(5, 'b'));
    expect(mergeKey(v(5, 'a'), v(5, 'b'))).toEqual(v(5, 'b'));
    expect(mergeKey(v(5, 'Z'), v(5, 'a'))).toEqual(v(5, 'a')); // 'a' (97) is larger than 'Z' (90)
    expect(mergeKey(v(5, 'é'), v(5, 'z'))).toEqual(v(5, 'é'));
    expect(mergeKey(v(5, ''), gone(5))).toEqual(v(5, ''));
    expect(mergeKey(gone(5), gone(5))).toEqual(gone(5));
  });
  it('resume: larger t, then the larger unit', () => {
    expect(mergeResume({ unit: 'a', t: 2 }, { unit: 'b', t: 1 })).toEqual({ unit: 'a', t: 2 });
    expect(mergeResume({ unit: 'a', t: 2 }, { unit: 'b', t: 2 })).toEqual({ unit: 'b', t: 2 });
    expect(mergeResume(undefined, { unit: 'b', t: 2 })).toEqual({ unit: 'b', t: 2 });
    expect(mergeResume(undefined, undefined)).toBeUndefined();
  });
  it('a larger epoch replaces everything of the other side, whichever side it is', () => {
    const reset: GameProgress = { epoch: 3, records: [], keys: { save: v(5, '{}') }, updatedAt: 0 };
    const old: GameProgress = { epoch: 2, records: [rec('1-1', { status: 2, stars: 3, updatedAt: 99999 })], keys: { save: v(99999, '{"big":1}'), extra: v(9, '1') }, resume: { unit: '1-2', t: 99999 }, updatedAt: 0 };
    for (const merged of [mergeGame(reset, old), mergeGame(old, reset)]) {
      expect(merged.epoch).toBe(3); expect(merged.records).toEqual([]); expect(merged.keys).toEqual({ save: v(5, '{}') }); expect(merged.resume).toBeUndefined();
    }
  });
  it('a side that lists a unit twice is folded', () => {
    const merged = mergeGame({ epoch: 0, keys: {}, updatedAt: 0, records: [rec('a', { stars: 1 }), rec('a', { stars: 3 })] }, emptyGame());
    expect(merged.records).toEqual([rec('a', { stars: 3 })]);
  });
  it('sameGame ignores record order and the top-level updatedAt', () => {
    const a: GameProgress = { epoch: 0, keys: { k: v(1, 'x') }, updatedAt: 5, records: [rec('b'), rec('a')] };
    const b: GameProgress = { epoch: 0, keys: { k: v(1, 'x') }, updatedAt: 9, records: [rec('a'), rec('b')] };
    expect(sameGame(a, b)).toBe(true);
    expect(sameGame(a, { ...b, keys: { k: v(2, 'x') } })).toBe(false);
    expect(sameGame(a, { ...b, resume: { unit: 'a', t: 1 } })).toBe(false);
  });
});

// ------------------------------------------------------------------------------------------------ properties
function generator(seed: number, options: { agreeOnBetter: boolean }) {
  const random = seededRandom(seed);
  const int = (max: number) => Math.floor(random() * max);
  const pick = <T>(list: readonly T[]) => list[int(list.length)];
  const units = ['', '1-1', '1-2', '2-1', 'daily', 'endless', 'hole-7'];
  // Few distinct times and values, so ties happen all the time.
  const time = () => pick([0, 1, 1, 50, 50, 99, 1000]);
  const record = (unit: string): ProgressRecord => {
    const out = rec(unit, { kind: pick(['level', 'mode', 'game'] as const), status: pick([0, 1, 2] as const), stars: int(4), plays: int(5), firstClearedAt: pick([0, 0, 10, 20, 30]), updatedAt: time() });
    if (random() < 0.7) { out.best = pick([-3, 0, 0, 7, 7, 120]); out.better = options.agreeOnBetter ? (unit.length % 2 ? 'low' : 'high') : pick(['high', 'low'] as const); }
    return out;
  };
  const key = (): SaveKey => (random() < 0.25 ? { t: time(), gone: true } : { t: time(), v: pick(['', '0', '1', '{"a":1}', '{"a":2}', '"x"']) });
  const game = (): GameProgress => {
    const out: GameProgress = { epoch: pick([0, 0, 0, 1, 1, 2]), records: units.filter(() => random() < 0.5).map(record), keys: {}, updatedAt: 0 };
    for (const name of ['save', 'daily', 'run', 'settings']) if (random() < 0.5) out.keys[name] = key();
    if (random() < 0.5) out.resume = { unit: pick(units), t: time() };
    return out;
  };
  return { game, record, pick, units };
}

describe('merge properties on generated data', () => {
  it('is idempotent and commutative, whatever the data (2,000 pairs, full of ties)', () => {
    const gen = generator(20261210, { agreeOnBetter: false });
    for (let i = 0; i < 2000; i += 1) {
      const a = gen.game(), b = gen.game();
      const ab = mergeGame(a, b);
      expect(ab, `commutative #${i}`).toEqual(mergeGame(b, a));
      expect(mergeGame(a, a), `idempotent #${i}`).toEqual(mergeGame(a, emptyGame().epoch === a.epoch ? emptyGame() : a));
      expect(mergeGame(ab, a), `absorbing a #${i}`).toEqual(ab);
      expect(mergeGame(ab, b), `absorbing b #${i}`).toEqual(ab);
      expect(mergeGame(ab, ab), `stable #${i}`).toEqual(ab);
    }
  });
  it('is associative when a unit keeps one direction of "better" (2,000 triples)', () => {
    const gen = generator(77, { agreeOnBetter: true });
    for (let i = 0; i < 2000; i += 1) {
      const a = gen.game(), b = gen.game(), c = gen.game();
      expect(mergeGame(mergeGame(a, b), c), `associative #${i}`).toEqual(mergeGame(a, mergeGame(b, c)));
    }
  });
  it('record merge alone: commutative and idempotent on 5,000 pairs', () => {
    const gen = generator(5, { agreeOnBetter: false });
    for (let i = 0; i < 5000; i += 1) {
      const a = gen.record('u'), b = gen.record('u');
      expect(mergeRecord(a, b)).toEqual(mergeRecord(b, a));
      expect(mergeRecord(a, a)).toEqual(a);
    }
  });
  it('never lowers status, stars or plays, and never moves a first clear later', () => {
    const gen = generator(9, { agreeOnBetter: false });
    for (let i = 0; i < 3000; i += 1) {
      const a = gen.record('u'), b = gen.record('u'), m = mergeRecord(a, b);
      for (const side of [a, b]) {
        expect(m.status).toBeGreaterThanOrEqual(side.status); expect(m.stars).toBeGreaterThanOrEqual(side.stars); expect(m.plays).toBeGreaterThanOrEqual(side.plays);
        if (side.firstClearedAt) expect(m.firstClearedAt).toBeLessThanOrEqual(side.firstClearedAt);
        if (side.best !== undefined) expect(m.best).toBeDefined();
      }
    }
  });
  it('documents the one place the contract\'s rules are not associative: a unit whose "better" flips between devices', () => {
    // (a ∘ b) ∘ c keeps c's 1 (c is newest and disagrees with the low best it meets); a ∘ (b ∘ c) keeps a's 5
    // (by then both sides say "high"). Both orders agree on `better`; only `best` differs. A game does not flip
    // the direction of a unit in normal life, and the server's stored copy is the one every device converges on.
    const a = rec('u', { best: 5, better: 'high', updatedAt: 1 }), b = rec('u', { best: 3, better: 'low', updatedAt: 2 }), c = rec('u', { best: 1, better: 'high', updatedAt: 3 });
    expect(mergeRecord(mergeRecord(a, b), c)).toMatchObject({ best: 1, better: 'high' });
    expect(mergeRecord(a, mergeRecord(b, c))).toMatchObject({ best: 5, better: 'high' });
  });
});

// ------------------------------------------------------------------------------------- validation and limits
describe('validation and limits', () => {
  const ok: GameProgress = { epoch: 0, records: [rec('1-1', { status: 2, stars: 3, best: 4, better: 'low', plays: 1, firstClearedAt: 5, updatedAt: 6 })], keys: { save: { t: 1, v: '{}' }, old: { t: 2, gone: true } }, resume: { unit: '1-2', t: 3 }, updatedAt: 0 };
  const refusal = (game: unknown) => { const verdict = validateGame(game); return verdict.ok ? null : verdict.limit; };

  it('accepts a well-formed game and the empty one', () => {
    expect(validateGame(ok)).toEqual({ ok: true });
    expect(validateGame(emptyGame())).toEqual({ ok: true });
    expect(isEmptyGame(emptyGame())).toBe(true); expect(isEmptyGame(ok)).toBe(false);
  });
  it('unit: at most 48 characters of [A-Za-z0-9._:-], and the empty unit is the whole game', () => {
    for (const unit of ['', 'a', '1-1', 'hole-7', 'w1:l2', 'A.b_c', 'x'.repeat(48)]) expect(recordProblem(rec(unit)), unit).toBeNull();
    for (const unit of ['x'.repeat(49), 'a b', 'a/b', 'a+b', '关卡', 'a\n']) expect(recordProblem(rec(unit)), unit).toBe('unit');
    expect(refusal({ ...ok, records: [rec('bad unit')] })).toBe('shape'); // a malformed body (400), not a size (413)
  });
  it('record numbers: stars 0–99, plays up to 1e9, best finite within ±1e12, whole counts only', () => {
    expect(recordProblem(rec('u', { stars: 99 }))).toBeNull();
    expect(recordProblem(rec('u', { stars: 100 }))).toBe('stars');
    expect(recordProblem(rec('u', { stars: -1 }))).toBe('stars');
    expect(recordProblem(rec('u', { stars: 1.5 }))).toBe('stars');
    expect(recordProblem(rec('u', { updatedAt: 1.5 }))).toBe('updatedAt');
    expect(recordProblem(rec('u', { best: 1.5, better: 'low' }))).toBeNull(); // only `best` may be a fraction
    expect(recordProblem(rec('u', { plays: 1e9 }))).toBeNull();
    expect(recordProblem(rec('u', { plays: 1e9 + 1 }))).toBe('plays');
    expect(recordProblem(rec('u', { best: 1e12, better: 'high' }))).toBeNull();
    expect(recordProblem(rec('u', { best: -1e12, better: 'low' }))).toBeNull();
    expect(recordProblem(rec('u', { best: 1e12 + 1, better: 'high' }))).toBe('best');
    expect(recordProblem(rec('u', { best: Infinity, better: 'high' }))).toBe('best');
    expect(recordProblem(rec('u', { best: NaN, better: 'high' }))).toBe('best');
    expect(recordProblem(rec('u', { best: 3 }))).toBe('better');
    expect(recordProblem(rec('u', { better: 'low' }))).toBeNull(); // a `better` without `best` means nothing
    expect(recordProblem({ ...rec('u'), status: 3 })).toBe('status');
    expect(recordProblem({ ...rec('u'), kind: 'boss' })).toBe('kind');
    expect(recordProblem({ ...rec('u'), updatedAt: -1 })).toBe('updatedAt');
    expect(recordProblem(null)).toBe('record');
  });
  it('at most 2,000 records; a unit listed twice is accepted (it is merged with itself)', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => rec(`u${i}`));
    expect(refusal({ ...ok, records: many(2000) })).toBeNull();
    expect(refusal({ ...ok, records: many(2001) })).toBe('records_per_game');
    expect(refusal({ ...ok, records: [rec('a'), rec('a')] })).toBeNull();
    expect(validateGame({ ...ok, records: many(2001) })).toMatchObject({ limit: 'records_per_game', max: 2000 });
  });
  it('keys: name up to 64 characters, value up to 64 KB, 256 KB of values in all, 200 keys (a removed one counts)', () => {
    expect(refusal({ ...ok, keys: { ['k'.repeat(64)]: { t: 1, v: '1' } } })).toBeNull();
    expect(refusal({ ...ok, keys: { ['k'.repeat(65)]: { t: 1, v: '1' } } })).toBe('key_name_chars');
    expect(refusal({ ...ok, keys: { '': { t: 1, v: '1' } } })).toBeNull(); // a name may be empty
    expect(refusal({ ...ok, keys: { big: { t: 1, v: 'x'.repeat(LIMITS.valueBytes) } } })).toBeNull();
    expect(refusal({ ...ok, keys: { big: { t: 1, v: 'x'.repeat(LIMITS.valueBytes + 1) } } })).toBe('key_value_bytes');
    expect(refusal({ ...ok, keys: { big: { t: 1, v: '汉'.repeat(LIMITS.valueBytes / 2) } } })).toBe('key_value_bytes'); // counted in bytes, not characters
    const five = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`k${i}`, { t: 1, v: 'x'.repeat(60 * 1024) }]));
    expect(refusal({ ...ok, keys: five })).toBe('keys_total_bytes');
    const count = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, { t: 1, v: '1' }]));
    expect(refusal({ ...ok, keys: count(200) })).toBeNull();
    expect(refusal({ ...ok, keys: count(201) })).toBe('keys_per_game');
  });
  it('refuses the wrong shape', () => {
    for (const bad of [null, 5, [], { ...ok, epoch: -1 }, { ...ok, epoch: 1.5 }, { ...ok, records: {} }, { ...ok, keys: [] }, { ...ok, keys: { a: { t: 1 } } }, { ...ok, keys: { a: { t: 1, v: 5 } } }, { ...ok, keys: { a: { t: 1, v: 'x', gone: true } } }, { ...ok, keys: { a: { t: -1, v: 'x' } } }, { ...ok, resume: { unit: 'bad unit', t: 1 } }, { ...ok, resume: { unit: 'a' } }]) expect(refusal(bad), JSON.stringify(bad)?.slice(0, 60)).toBe('shape');
  });
  it('utf8Bytes counts what the wire carries', () => {
    expect(utf8Bytes('')).toBe(0); expect(utf8Bytes('abc')).toBe(3); expect(utf8Bytes('é')).toBe(2); expect(utf8Bytes('汉')).toBe(3); expect(utf8Bytes('😀')).toBe(4);
    for (const text of ['a汉😀é', '\ud83d', 'x'.repeat(100)]) expect(utf8Bytes(text)).toBe(new TextEncoder().encode(text).length);
  });

  it('sanitizeGame keeps what is valid, drops the rest, and never throws', () => {
    for (const junk of [undefined, null, 0, 'x', [], { records: 'no', keys: 7, resume: 'x', epoch: 'many' }]) expect(sanitizeGame(junk)).toEqual(emptyGame());
    const cleaned = sanitizeGame({
      epoch: 2, updatedAt: 9, extra: 'dropped',
      records: [rec('ok', { stars: 2 }), { unit: 'bad unit', kind: 'level' }, null, 'x', { ...rec('odd'), stars: 500, status: 7, plays: -3, best: 'nine', updatedAt: 12.9 }, { ...rec('b'), best: 4 }, rec('ok', { stars: 3 })],
      keys: { fine: { t: 1, v: '{}' }, gone: { t: 2, gone: true }, novalue: { t: 3 }, frac: { t: 1.5, v: '1' }, badt: { t: 'x', v: '1' }, ['k'.repeat(65)]: { t: 1, v: '1' }, both: { t: 4, v: 'x', gone: true } },
      resume: { unit: 'ok', t: 5 }
    });
    expect(cleaned.epoch).toBe(2); expect(cleaned.updatedAt).toBe(9);
    expect(cleaned.records).toEqual([{ ...rec('b'), best: 4, better: 'high' }, rec('odd', { stars: 99, status: 2, plays: 0, updatedAt: 12 }), rec('ok', { stars: 3 })]);
    expect(cleaned.keys).toEqual({ fine: { t: 1, v: '{}' }, gone: { t: 2, gone: true }, both: { t: 4, gone: true } });
    expect(cleaned.resume).toEqual({ unit: 'ok', t: 5 });
    expect(validateGame(cleaned)).toEqual({ ok: true });
    expect(sanitizeRecords('nope')).toEqual([]);
  });

  it('fitToLimits sends what fits and names what stays behind', () => {
    const game: GameProgress = { epoch: 1, records: [rec('a')], keys: { small: { t: 5, v: '1' }, huge: { t: 9, v: 'x'.repeat(LIMITS.valueBytes + 1) }, gone: { t: 1, gone: true } }, updatedAt: 0 };
    const fitted = fitToLimits(game);
    expect(fitted.droppedKeys).toEqual(['huge']);
    expect(Object.keys(fitted.game.keys)).toEqual(['gone', 'small']);
    expect(validateGame(fitted.game)).toEqual({ ok: true });
    // too many keys: the newest 200 stay
    const many: GameProgress = { epoch: 0, records: [], updatedAt: 0, keys: Object.fromEntries(Array.from({ length: 205 }, (_, i) => [`k${String(i).padStart(3, '0')}`, { t: i, v: '1' }])) };
    const fewer = fitToLimits(many);
    expect(fewer.droppedKeys).toEqual(['k000', 'k001', 'k002', 'k003', 'k004']);
    expect(validateGame(fewer.game)).toEqual({ ok: true });
    // too many bytes in all: the largest go first
    const heavy: GameProgress = { epoch: 0, records: [], updatedAt: 0, keys: { a: { t: 1, v: 'x'.repeat(60_000) }, b: { t: 1, v: 'x'.repeat(63_000) }, c: { t: 1, v: 'x'.repeat(62_000) }, d: { t: 1, v: 'x'.repeat(61_000) }, e: { t: 1, v: 'x'.repeat(50_000) } } };
    const lighter = fitToLimits(heavy);
    expect(lighter.droppedKeys).toEqual(['b']);
    expect(validateGame(lighter.game)).toEqual({ ok: true });
    // too many records: cleared and recent ones stay
    const crowded: GameProgress = { epoch: 0, keys: {}, updatedAt: 0, records: [...Array.from({ length: 2000 }, (_, i) => rec(`c${i}`, { status: 2, updatedAt: 10 })), rec('seen-old', { updatedAt: 1 }), rec('seen-new', { updatedAt: 99 })] };
    const trimmed = fitToLimits(crowded);
    expect(trimmed.droppedRecords).toBe(2);
    expect(trimmed.game.records.some((record) => record.unit.startsWith('seen'))).toBe(false);
    expect(fitToLimits(ok).droppedKeys).toEqual([]);
  });

  it('summarize: levels cleared, their stars, where to continue, the whole-game best and the last time played', () => {
    const summary = summarize({ records: [rec('', { kind: 'game', best: 300, better: 'high', updatedAt: 50 }), rec('1-1', { status: 2, stars: 3, updatedAt: 10 }), rec('1-2', { status: 1, stars: 0, updatedAt: 40 }), rec('daily', { kind: 'mode', status: 2, stars: 2, updatedAt: 60 })] });
    // The mode record is not a level: it is not counted, its stars are not counted, but playing it is "last played".
    expect(summary).toEqual({ cleared: 1, units: 2, counted: 'level', stars: 3, lastUnit: '1-2', best: 300, lastAt: 60 });
    expect(summarize({ records: [rec('1-1', { status: 2, updatedAt: 10 })], resume: { unit: '1-2', t: 70 } })).toMatchObject({ lastUnit: '1-2', lastAt: 70 });
    expect(summarize({ records: [] })).toEqual({ cleared: 0, units: 0, counted: 'game', stars: 0, lastUnit: '', best: 0, lastAt: 0 });
    // A game without levels: its whole-game record is what is counted, as on the server.
    expect(summarize({ records: [rec('', { kind: 'game', status: 2, best: 9, better: 'high', updatedAt: 5 }), rec('endless', { kind: 'mode', status: 1, stars: 4, updatedAt: 6 })] })).toEqual({ cleared: 1, units: 1, counted: 'game', stars: 0, lastUnit: '', best: 9, lastAt: 6 });
  });
  it.each(summaryCases)('summary, the rule shared with the server: $name', ({ records, want }) => {
    for (const record of records) expect(recordProblem(record), JSON.stringify(record)).toBeNull();
    const { cleared, units, stars, lastUnit } = summarize({ records });
    expect({ cleared, units, stars, lastUnit }).toEqual(want);
    // ...and the in-memory server used by the browser tests answers the same.
    const server = new MockProgressServer();
    const token = server.signIn({ id: 1, name: 'Ann' });
    const call = (method: string, path: string, body?: unknown) => server.handle(method, path, `Bearer ${token}`, body === undefined ? undefined : JSON.stringify(body)) as { status: number; body: string };
    if (records.length) expect(call('PUT', '/api/progress/hop', { epoch: 0, records, keys: {}, updatedAt: 0 }).status).toBe(200);
    const list = JSON.parse(call('GET', '/api/progress').body) as { games: Record<string, { summary: unknown }> };
    if (records.length) expect(list.games.hop.summary).toEqual(want); else expect(list.games).toEqual({});
  });
  it('unitRecord builds what an adapter reports', () => {
    expect(unitRecord('1-1', { stars: 2 })).toEqual(rec('1-1', { status: 2, stars: 2 }));
    expect(unitRecord('endless', { kind: 'mode', status: 1, best: 9 })).toEqual({ ...rec('endless', { kind: 'mode', status: 1 }), best: 9, better: 'high' });
    expect(recordProblem(unitRecord('1-1', { best: 4, better: 'low' }))).toBeNull();
  });
});
