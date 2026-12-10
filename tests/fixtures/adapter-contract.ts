/**
 * The checks every progress adapter must pass (docs/PROGRESS_ADAPTERS.md). Call `adapterContract` from the
 * game's adapter test with a few saves the game can really produce; add the game's own cases next to it.
 */
import { describe, expect, it } from 'vitest';
import type { GameStorage, ProgressAdapter } from '../../src/core/game-types';
import { mergeRecord, recordProblem, type ProgressRecord } from '../../src/core/progress';

export type MemoryStorage = GameStorage & { values: Map<string, unknown>; writes: string[] };
/** A game storage in memory that remembers which keys were written (values are copied, as JSON would). */
export function memoryStorage(initial: Record<string, unknown> = {}): MemoryStorage {
  const values = new Map<string, unknown>(Object.entries(JSON.parse(JSON.stringify(initial)) as Record<string, unknown>)), writes: string[] = [];
  return {
    values, writes,
    get: <T>(key: string, fallback: T) => (values.has(key) ? JSON.parse(JSON.stringify(values.get(key))) as T : fallback),
    set: (key, value) => { writes.push(key); const text = JSON.stringify(value); if (text === undefined) values.delete(key); else values.set(key, JSON.parse(text)); },
    remove: (key) => { writes.push(key); values.delete(key); }
  };
}
const snapshot = (storage: MemoryStorage) => JSON.stringify([...storage.values.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));

/** Junk an account can never hold but an adapter must survive. */
export const GARBAGE_RECORDS: unknown[] = [
  null, undefined, 7, 'x', [], {}, { unit: 5 }, { unit: 'no such level anywhere', kind: 'level', status: 2, stars: 3 },
  { unit: '1-1', kind: 'level', status: 2, stars: 'three', best: 'fast', better: 'sideways', plays: -1 },
  { unit: '1-1', kind: 'level', status: 2, stars: NaN, best: Infinity, better: 'low' },
  { unit: '1-1', kind: 'level', status: 2, stars: -5, best: -1e99, better: 'high' },
  { unit: '1-1', kind: 'level', status: 9, stars: 1e9 },
  { unit: '', kind: 'game', status: 2, stars: 50, best: 1e12, better: 'high', plays: 1e9 },
  { unit: 'daily', kind: 'mode', status: 2, stars: 0, best: 'x', better: 'high', plays: 'many' },
  { unit: 'endless', kind: 'mode', status: 1, stars: 0, best: NaN, better: 'high' }
];
export const GARBAGE_SAVES: unknown[] = [null, 'garbage', 42, [], { v: 99 }, { stars: 'x', best: 7, last: {}, ghosts: 'no' }, { stars: { 'not-a-level': 3 }, best: { 'not-a-level': 1 } }];

export type AdapterSample = { name: string; keys: Record<string, unknown> };

export function adapterContract(title: string, adapter: ProgressAdapter, options: {
  /** Saves the game really writes: an empty one, one in the middle, a full one. Key → value as passed to storage.set. */
  samples: AdapterSample[];
  /** The key(s) the game's own save lives in, where garbage is planted. */
  saveKeys: string[];
}) {
  const stamped = (records: ProgressRecord[]) => records.map((record) => ({ ...record, updatedAt: 1000, firstClearedAt: record.status === 2 ? 900 : 0 }));

  describe(`${title}: the adapter contract`, () => {
    it('declares the keys it covers, and never a key as both progress and device state', () => {
      expect(adapter.progressKeys?.length ?? 0).toBeGreaterThan(0);
      for (const key of adapter.deviceKeys ?? []) expect(adapter.progressKeys ?? []).not.toContain(key);
      for (const key of options.saveKeys) expect(adapter.progressKeys).toContain(key);
    });

    it.each(options.samples)('$name: lists valid records, one per unit, and reads without writing', (sample) => {
      const storage = memoryStorage(sample.keys);
      const records = adapter.toRecords(storage);
      for (const record of records) expect(recordProblem(record), JSON.stringify(record)).toBeNull();
      expect(new Set(records.map((record) => record.unit)).size).toBe(records.length);
      expect(records.every((record) => record.unit !== ''), 'the whole-game record belongs to the shell').toBe(true);
      // A flag or a second best of a level ('1-1:tidy') is not a level: it is a mode record (`flagRecord`), so
      // the account's "levels cleared" counts each level once (docs/PROGRESS_SYNC.md, "What counts as a level").
      const levels = new Set(records.filter((record) => record.kind === 'level').map((record) => record.unit));
      for (const unit of levels) for (let at = unit.indexOf(':'); at >= 0; at = unit.indexOf(':', at + 1)) expect(levels.has(unit.slice(0, at)), `${unit} is a level record on top of the level ${unit.slice(0, at)}`).toBe(false);
      expect(adapter.toRecords(storage)).toEqual(records);
      adapter.resumeUnit?.(storage);
      expect(storage.writes, 'toRecords and resumeUnit are pure').toEqual([]);
      const unit = adapter.resumeUnit?.(storage);
      if (unit !== undefined) expect(recordProblem({ unit, kind: 'level', status: 0, stars: 0, plays: 0, firstClearedAt: 0, updatedAt: 0 })).toBeNull();
    });

    it.each(options.samples)('$name: absorbing its own records changes nothing and writes nothing', (sample) => {
      const storage = memoryStorage(sample.keys), before = snapshot(storage);
      adapter.absorb(storage, stamped(adapter.toRecords(storage)));
      expect(snapshot(storage)).toBe(before);
      expect(storage.writes, 'no write when nothing rises (a write would be pushed to the account)').toEqual([]);
    });

    it.each(options.samples)('$name: absorbing nothing, or worse records, changes nothing', (sample) => {
      const storage = memoryStorage(sample.keys), before = snapshot(storage), own = adapter.toRecords(storage);
      adapter.absorb(storage, []);
      const worse = own.map((record) => ({ ...record, status: 0 as const, stars: 0, plays: 0, ...(record.best === undefined ? {} : { best: record.better === 'low' ? record.best + 1000 : record.best - 1000 }) }));
      adapter.absorb(storage, stamped(worse));
      expect(snapshot(storage)).toBe(before);
      expect(adapter.toRecords(storage)).toEqual(own);
    });

    it('absorbing any sample\'s records into any other never lowers a unit, and doing it twice is the same as once', () => {
      for (const from of options.samples) for (const into of options.samples) {
        const source = stamped(adapter.toRecords(memoryStorage(from.keys)));
        const storage = memoryStorage(into.keys), before = adapter.toRecords(storage);
        adapter.absorb(storage, source);
        const after = adapter.toRecords(storage), byUnit = new Map(after.map((record) => [record.unit, record]));
        for (const old of before) {
          const now = byUnit.get(old.unit);
          expect(now, `${from.name} → ${into.name}: ${old.unit} vanished`).toBeDefined();
          expect(mergeRecord(now!, old), `${from.name} → ${into.name}: ${old.unit} was lowered`).toEqual(now);
        }
        // everything cleared in the source is at least cleared now
        for (const record of source) if (record.status === 2) expect(byUnit.get(record.unit)?.status, `${from.name} → ${into.name}: ${record.unit} not raised`).toBe(2);
        const once = snapshot(storage); storage.writes.length = 0;
        adapter.absorb(storage, source);
        expect(snapshot(storage)).toBe(once); expect(storage.writes).toEqual([]);
      }
    });

    it('tolerates garbage: junk records, a junk save, both at once', () => {
      for (const sample of options.samples) {
        const storage = memoryStorage(sample.keys), before = adapter.toRecords(storage);
        expect(() => adapter.absorb(storage, GARBAGE_RECORDS as ProgressRecord[])).not.toThrow();
        expect(() => adapter.absorb(storage, 'nonsense' as unknown as ProgressRecord[])).not.toThrow();
        const after = new Map(adapter.toRecords(storage).map((record) => [record.unit, record]));
        for (const old of before) expect(mergeRecord(after.get(old.unit)!, old)).toEqual(after.get(old.unit));
        for (const record of after.values()) expect(recordProblem(record), JSON.stringify(record)).toBeNull();
      }
      for (const junk of GARBAGE_SAVES) for (const key of options.saveKeys) {
        const storage = memoryStorage({ [key]: junk });
        let records: ProgressRecord[] = [];
        expect(() => { records = adapter.toRecords(storage); adapter.resumeUnit?.(storage); }, JSON.stringify(junk)).not.toThrow();
        for (const record of records) expect(recordProblem(record)).toBeNull();
        expect(() => adapter.absorb(storage, GARBAGE_RECORDS as ProgressRecord[]), JSON.stringify(junk)).not.toThrow();
        const full = stamped(adapter.toRecords(memoryStorage(options.samples[options.samples.length - 1].keys)));
        expect(() => adapter.absorb(storage, full)).not.toThrow();
        for (const record of adapter.toRecords(storage)) expect(recordProblem(record)).toBeNull();
      }
    });
  });
}
