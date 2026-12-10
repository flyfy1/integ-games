import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameServices } from '../src/core/game-types';
import { LIMITS, unitRecord, type ProgressRecord } from '../src/core/progress';
import game from '../src/games/capital-quiz';
import { COUNTRIES, SHAPE_COUNTRIES } from '../src/games/capital-quiz/data';
import { cleanAtlas, emptyAtlas, MODES, type Atlas } from '../src/games/capital-quiz/logic';
import { JOURNEY, STOPS, cleanJourney, continentOpen, emptyJourney, nextStop, recordStop, type Journey } from '../src/games/capital-quiz/modes';
import adapter from '../src/games/capital-quiz/progress-adapter';
import { adapterContract, memoryStorage, type MemoryStorage } from './fixtures/adapter-contract';
import { flagRecord } from '../src/games/_shared/progress-kit';

const stamp = (records: ProgressRecord[]) => records.map((record) => ({ ...record, updatedAt: 5000, firstClearedAt: record.status === 2 ? 4000 : 0, plays: record.status === 2 ? Math.max(1, record.plays) : record.plays }));
/** Journeys as the game's own `recordStop` builds them: [continent, stop, right answers]. */
const travelled = (stops: [Journey extends { cleared: Partial<Record<infer R, number>> } ? R : never, number, number][], from: Journey = emptyJourney()) => stops.reduce((journey, [region, stop, correct]) => recordStop(journey, region, stop, correct).journey, from);
const atlasOf = (capital: string[], flag: string[] = [], shape: string[] = []): Atlas => ({ capital, flag, shape });
const daily = { lastKey: '2026-12-09', streak: 3, bestStreak: 6, played: 11, scores: { '2026-12-09': 1480 } };
const early = travelled([['Europe', 0, 6], ['Europe', 1, 7], ['Europe', 2, 5]]); // the exam was tried and failed
const middle = travelled([['Europe', 0, 9], ['Europe', 1, 9], ['Europe', 2, 9], ['North America', 0, 4]]);
const whole = JOURNEY.reduce((journey, region) => travelled([[region, 0, 10], [region, 1, 10], [region, 2, 10]], journey), emptyJourney());
const everyAtlas = atlasOf(COUNTRIES.map((c) => c.iso), COUNTRIES.map((c) => c.iso), SHAPE_COUNTRIES.map((c) => c.iso));

adapterContract('Geo Quiz', adapter, {
  saveKeys: ['journey', 'atlas'],
  samples: [
    { name: 'a new player', keys: {} },
    { name: 'a few classic rounds: an atlas, a review list and two bests', keys: { lang: 'en', atlas: atlasOf(['FR', 'JP', 'BR'], ['FR'], ['IT']), review: atlasOf(['DE'], ['JP']), 'capital-quiz-best': 1320, 'capital-quiz-best-flag': 900.5 } },
    { name: 'Europe travelled, its exam failed once', keys: { journey: early, atlas: atlasOf(['FR', 'DE', 'ES']), 'daily-ten': daily, 'daily-ten-last': { day: '2026-12-09', correct: 8 }, 'capital-quiz-best-daily': 1480 } },
    { name: 'Europe stamped, North America begun, a round in progress', keys: { journey: middle, atlas: atlasOf(['FR', 'US'], ['US', 'CA'], ['JP', 'AU']), review: atlasOf(['MX']), 'capital-quiz-best-blitz': 2400, 'capital-quiz-best-survival': 3100, 'capital-quiz-best-type': 800, 'capital-quiz-best-mix': 1200, 'capital-quiz-best-shape': 700, save: { mode: 'capital', round: [], index: 0, score: 0, streak: 0, correct: 0, missed: [] } } },
    { name: 'the whole passport and the whole atlas', keys: { journey: whole, atlas: everyAtlas, 'daily-ten': { ...daily, bestStreak: 40, played: 90 }, 'capital-quiz-best': 2000 } }
  ]
});

function mount(storage: MemoryStorage) {
  let seed = 11;
  const services: GameServices = { storage, sound: { muted: true, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() }, random: () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 2 ** 32; }, reportScore: vi.fn(), reportComplete: vi.fn(), isReducedMotion: true };
  const host = document.createElement('div'); document.body.append(host);
  return { host, controller: game.mount(host, services) };
}
const click = (host: HTMLElement, selector: string) => host.querySelector<HTMLButtonElement>(selector)!.click();
afterEach(() => { document.body.innerHTML = ''; });

describe('Geo Quiz adapter', () => {
  it('reports each Journey stop, the exam with its best, every atlas country per kind, the bests and the daily', () => {
    const storage = memoryStorage({ journey: travelled([['North America', 0, 3], ['North America', 2, 6]], middle), atlas: atlasOf(['FR', 'US'], ['CA'], ['JP']), review: atlasOf(['MX']), 'capital-quiz-best': 1320, 'capital-quiz-best-blitz': 2400, 'capital-quiz-best-daily': 1480, 'daily-ten': daily });
    expect(adapter.toRecords(storage)).toEqual([
      unitRecord('europe-1'), unitRecord('europe-2'), unitRecord('europe-3', { stars: 1, best: 9, better: 'high' }),
      unitRecord('north-america-1'), unitRecord('north-america-3', { status: 1, best: 6, better: 'high' }), // an exam tried out of turn does not count as a stop
      flagRecord('capital:FR'), flagRecord('capital:US'), flagRecord('flag:CA'), flagRecord('shape:JP'),
      unitRecord('capital', { kind: 'mode', status: 1, best: 1320, better: 'high' }), unitRecord('daily-score', { kind: 'mode', status: 1, best: 1480, better: 'high' }), unitRecord('blitz', { kind: 'mode', status: 1, best: 2400, better: 'high' }),
      unitRecord('daily', { kind: 'mode', status: 2, best: 6, better: 'high', plays: 11 })
    ]);
    expect(adapter.deviceKeys).toBeUndefined();
    expect(adapter.progressKeys).toEqual(['journey', 'atlas', 'review', 'daily-ten', 'capital-quiz-best', 'capital-quiz-best-flag', 'capital-quiz-best-shape', 'capital-quiz-best-mix', 'capital-quiz-best-daily', 'capital-quiz-best-blitz', 'capital-quiz-best-survival', 'capital-quiz-best-type']);
  });

  it('stays far under the 2,000 records a game may have, with every unit id valid', () => {
    const records = adapter.toRecords(memoryStorage({ journey: whole, atlas: everyAtlas, 'daily-ten': daily, ...Object.fromEntries(adapter.progressKeys!.filter((key) => key.startsWith('capital-quiz-best')).map((key) => [key, 5])) }));
    expect(records.length).toBe(18 + 155 + 155 + 61 + 8 + 1);
    expect(records.length).toBeLessThan(LIMITS.recordsPerGame / 4);
    expect(JOURNEY.length * STOPS).toBe(18);
    expect(COUNTRIES.every((c) => /^[A-Z]{2}$/.test(c.iso))).toBe(true);
  });

  it('resumeUnit: the next stop of the first open continent that is not stamped; nothing once the passport is full', () => {
    expect(adapter.resumeUnit!(memoryStorage())).toBe('europe-1');
    expect(adapter.resumeUnit!(memoryStorage({ journey: early }))).toBe('europe-3');
    expect(adapter.resumeUnit!(memoryStorage({ journey: middle }))).toBe('north-america-2');
    expect(adapter.resumeUnit!(memoryStorage({ journey: whole }))).toBeUndefined();
  });

  it('a better remote raises the save: stops, exam bests, the atlas (off the review list), bests and the daily; the rest is untouched', () => {
    const storage = memoryStorage({ lang: 'zh', journey: travelled([['Europe', 0, 5]]), atlas: atlasOf(['FR'], [], ['IT']), review: atlasOf(['DE', 'ES'], ['JP']), 'capital-quiz-best': 900, 'daily-ten': { ...daily, bestStreak: 1, played: 1 }, 'daily-ten-last': { day: '2026-12-09', correct: 8 }, save: { mode: 'flag' } });
    adapter.absorb(storage, stamp([
      unitRecord('europe-2'), unitRecord('europe-3', { stars: 1, best: 9, better: 'high' }), unitRecord('north-america-1'), unitRecord('north-america-3', { status: 1, best: 6, better: 'high' }), unitRecord('asia-3', { stars: 1 }), unitRecord('mars-1'),
      flagRecord('capital:DE'), flagRecord('capital:FR'), flagRecord('flag:BR'), flagRecord('shape:JP'), flagRecord('capital:ZZ'), flagRecord('border:FR'), flagRecord('flag:US', { status: 1 }),
      unitRecord('capital', { kind: 'mode', status: 1, best: 1500 }), unitRecord('type', { kind: 'mode', status: 1, best: 640 }), unitRecord('daily-score', { kind: 'mode', status: 1, best: 1480 }), unitRecord('daily', { kind: 'mode', best: 9, plays: 20 })
    ]));
    const journey = cleanJourney(storage.get('journey', null));
    expect(journey).toEqual({ cleared: { Europe: 3, 'North America': 1, Asia: 3 }, bestExam: { Europe: 9, 'North America': 6, Asia: 8 } }); // a passed exam with no number was passed with 8
    expect(JOURNEY.map((region) => continentOpen(journey, region))).toEqual([true, true, false, false, true, false]); // Asia's own stamp opens Africa; Asia itself waits for South America
    expect(nextStop(journey, 'North America')).toBe(1);
    expect(storage.get('atlas', null)).toEqual(atlasOf(['FR', 'DE'], ['BR'], ['IT', 'JP']));
    expect(cleanAtlas(storage.get('atlas', null))).toEqual(atlasOf(['FR', 'DE'], ['BR'], ['IT', 'JP'])); // all of it is in the game's own pools
    expect(storage.get('review', null)).toEqual(atlasOf(['ES'], ['JP']));
    expect(storage.get('capital-quiz-best', 0)).toBe(1500); expect(storage.get('capital-quiz-best-type', 0)).toBe(640); expect(storage.get('capital-quiz-best-daily', 0)).toBe(1480);
    expect(storage.get('daily-ten', null)).toEqual({ ...daily, bestStreak: 9, played: 20 });
    expect(storage.get('lang', null)).toBe('zh'); expect(storage.get('save', null)).toEqual({ mode: 'flag' }); expect(storage.get('daily-ten-last', null)).toEqual({ day: '2026-12-09', correct: 8 });
  });

  it('never lowers, writes nothing for worse records, and clamps what the game cannot produce', () => {
    const keys = { journey: middle, atlas: atlasOf(['FR', 'US']), review: atlasOf(['MX']), 'capital-quiz-best': 1500, 'daily-ten': daily };
    const storage = memoryStorage(keys);
    adapter.absorb(storage, stamp([unitRecord('europe-1'), unitRecord('europe-3', { stars: 1, best: 8, better: 'high' }), unitRecord('north-america-2', { status: 1 }), flagRecord('capital:FR'), flagRecord('capital:MX', { status: 1 }), unitRecord('capital', { kind: 'mode', status: 1, best: 100 }), { ...flagRecord('capital:US'), kind: 'game' as const }, unitRecord('daily', { kind: 'mode', best: 2, plays: 3 })]));
    expect(Object.fromEntries(storage.values)).toEqual(keys); expect(storage.writes).toEqual([]);
    adapter.absorb(storage, stamp([unitRecord('north-america-3', { status: 1, best: 99, better: 'high' }), unitRecord('africa-3', { status: 1, best: 4, better: 'low' }), unitRecord('capital', { kind: 'mode', status: 1, best: 9e15 })]));
    expect(cleanJourney(storage.get('journey', null)).bestExam).toEqual({ Europe: 9, 'North America': 10 });
    expect(storage.get('capital-quiz-best', 0)).toBe(1e12);
  });

  it('a real save: the game itself travels the first stop of Europe, and a second device continues at the second', () => {
    const first = memoryStorage({ lang: 'en' });
    const a = mount(first);
    click(a.host, '[data-challenge="journey"]');
    click(a.host, '[data-region="Europe"]');
    for (let i = 0; i < 10; i++) { a.host.querySelector<HTMLButtonElement>('.cq-option')!.click(); click(a.host, '[data-next-btn]'); }
    expect(a.host.querySelector('.cq-result')).not.toBeNull();
    a.controller.destroy();
    const saved = first.get<Journey | null>('journey', null)!;
    expect(saved).toEqual({ cleared: { Europe: 1 }, bestExam: {} });
    const atlas = cleanAtlas(first.get('atlas', null));
    expect(first.get('atlas', null)).toEqual(atlas); // what the game writes is what its parser reads
    const records = adapter.toRecords(first);
    expect(records[0]).toEqual(unitRecord('europe-1'));
    expect(records.filter((record) => record.unit.includes(':')).map((record) => record.unit)).toEqual(MODES.flatMap((mode) => atlas[mode].map((iso) => `${mode}:${iso}`)));

    const second = memoryStorage({ lang: 'en', atlas: atlasOf(['JP']) });
    adapter.absorb(second, stamp(records));
    const b = mount(second);
    click(b.host, '[data-challenge="journey"]');
    const europe = b.host.querySelector<HTMLElement>('.cq-leg')!;
    expect([...europe.querySelectorAll('.cq-stops i')].map((dot) => dot.className.replace(' is-exam', ''))).toEqual(['is-on', 'is-now', '']);
    expect(europe.querySelector('[data-region="Europe"]')!.textContent).toBe('Stop 2 · Explore');
    expect(b.host.querySelectorAll('.cq-leg.is-locked')).toHaveLength(5);
    click(b.host, '[data-region="Europe"]');
    expect(b.host.querySelector('.cq-card')).not.toBeNull(); // the second stop is being asked
    b.controller.destroy();
    expect(cleanAtlas(second.get('atlas', null)).capital).toEqual(expect.arrayContaining(['JP', ...atlas.capital]));
  });

  it('"continue" in the game itself: a second device that absorbed the account shows the same passport, atlas counts and bests', () => {
    const first = memoryStorage({ lang: 'en', journey: middle, atlas: atlasOf(['FR', 'US', 'JP'], ['US', 'CA'], ['JP', 'AU']), 'capital-quiz-best': 1320, 'capital-quiz-best-blitz': 2400 });
    const second = memoryStorage({ lang: 'en', journey: travelled([['Europe', 0, 2]]), atlas: atlasOf(['BR']), 'capital-quiz-best': 400 }); // its own, newer copies of the keys
    adapter.absorb(second, stamp(adapter.toRecords(first)));
    const { host, controller } = mount(second);
    expect(host.querySelector('[data-challenge="journey"] .cq-stamps small')!.textContent).toContain('1');
    expect([...host.querySelectorAll('[data-challenge="journey"] .cq-stamps i')].map((stampDot) => stampDot.classList.contains('is-on'))).toEqual([true, false, false, false, false, false]);
    expect(host.querySelector('[data-mode="capital"] .cq-atlas small')!.textContent).toBe(`Atlas 4/${COUNTRIES.length}`); // BR here + FR, US, JP from the account
    expect(host.querySelector('[data-mode="flag"] .cq-atlas small')!.textContent).toBe(`Atlas 2/${COUNTRIES.length}`);
    expect(host.querySelector('[data-mode="shape"] .cq-atlas small')!.textContent).toBe(`Atlas 2/${SHAPE_COUNTRIES.length}`);
    expect(host.querySelector('[data-mode="capital"] .cq-best b')!.textContent).toBe('1,320');
    expect(host.querySelector('[data-challenge="blitz"] b')!.textContent).toContain('2,400');
    click(host, '[data-challenge="journey"]');
    const legs = [...host.querySelectorAll<HTMLElement>('.cq-leg')];
    expect(legs.map((leg) => leg.classList.contains('is-stamped'))).toEqual([true, false, false, false, false, false]);
    expect(legs.map((leg) => leg.classList.contains('is-locked'))).toEqual([false, false, true, true, true, true]);
    expect(legs[1].querySelector('[data-region]')!.textContent).toBe('Stop 2 · Explore');
    expect(adapter.resumeUnit!(second)).toBe('north-america-2');
    controller.destroy();
  });

  it('older and broken saves: missing keys, wrong types, countries that are not in the bank', () => {
    const storage = memoryStorage({ journey: { cleared: { Europe: 7.9, Asia: 'x', Atlantis: 3 }, bestExam: { Europe: 99 } }, atlas: { capital: ['FR', 'FR', 'ZZ', 5], flag: 'all', extra: ['US'] }, 'capital-quiz-best': 'high', 'capital-quiz-best-flag': -5 });
    expect(adapter.toRecords(storage)).toEqual([unitRecord('europe-1'), unitRecord('europe-2'), unitRecord('europe-3', { stars: 1, best: 10, better: 'high' }), flagRecord('capital:FR')]);
    adapter.absorb(storage, stamp([flagRecord('flag:FR')]));
    expect(storage.get('atlas', null)).toEqual(emptyAtlasWith({ capital: ['FR'], flag: ['FR'] }));
  });
});
const emptyAtlasWith = (more: Partial<Atlas>): Atlas => ({ ...emptyAtlas(), ...more });
