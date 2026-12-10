import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameServices, GameStorage } from '../src/core/game-types';
import { unitRecord, type ProgressRecord } from '../src/core/progress';
import game from '../src/games/shove-pond';
import { LESSONS, PUZZLES } from '../src/games/shove-pond/levels';
import adapter from '../src/games/shove-pond/progress-adapter';
import { migrateSave, parseSave, readName, readSave, type Save } from '../src/games/shove-pond/save';
import { adapterContract, memoryStorage, type MemoryStorage } from './fixtures/adapter-contract';
import { relayAvailable } from '../src/games/_shared/rooms';
import { FakeStorage, createWorld } from './fixtures/progress-world';

const stamp = (records: ProgressRecord[]) => records.map((record) => ({ ...record, updatedAt: 5000, firstClearedAt: record.status === 2 ? 4000 : 0, plays: record.status === 2 ? Math.max(1, record.plays) : record.plays }));
const pond = (more: Partial<Save> = {}): Save => ({ v: 1, lang: 'en', school: 0, puzzles: [], ladder: 0, matches: 0, wins: 0, best: 0, ...more });
const ALL = PUZZLES.map((puzzle) => puzzle.id);
const NAME = 'Zoë Q. Tester';

adapterContract('Shove Pond', adapter, {
  saveKeys: ['pond'],
  samples: [
    { name: 'a new player', keys: {} },
    { name: 'two lessons in', keys: { pond: pond({ school: 2 }) } },
    { name: 'an old save not moved yet (with a name in it)', keys: { save: { v: 1, lang: 'zh', school: 5, puzzles: ['corner', 'wrongpad'], ladder: 1, name: NAME, matches: 4, wins: 1, best: 5 } } },
    { name: 'school done, puzzles out of order, a ladder step, a name on the device', keys: { pond: pond({ school: 5, puzzles: ['sweep', 'corner', 'bump'], ladder: 2, matches: 9, wins: 4, best: 7 }), name: NAME } },
    { name: 'everything done', keys: { pond: pond({ school: 5, puzzles: ALL, ladder: 3, matches: 40, wins: 22, best: 12 }) } }
  ]
});

type Handle = { save(): Save; menu(): void };
function mount(storage: GameStorage, extra: Partial<GameServices> = {}) {
  let queued: FrameRequestCallback | undefined, now = 0;
  globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) => { queued = callback; return 1; }) as typeof requestAnimationFrame;
  const services: GameServices = { storage, sound: { muted: true, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() }, random: () => 0.5, reportScore: vi.fn(), reportComplete: vi.fn(), isReducedMotion: true, ...extra };
  const host = document.createElement('div'); document.body.append(host);
  const controller = game.mount(host, services), root = host.querySelector<HTMLElement>('[data-shove-pond]')!;
  const frames = (count: number) => { for (let i = 0; i < count; i++) { now += 1000 / 60; queued!(now); } };
  const key = (name: string) => { root.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })); frames(2); };
  return { root, controller, frames, key, handle: (root as unknown as { __sp: Handle }).__sp };
}
const raf = globalThis.requestAnimationFrame;
afterEach(() => { globalThis.requestAnimationFrame = raf; document.body.replaceChildren(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const offline = () => vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
const KEYS: Record<string, string> = { U: 'ArrowUp', R: 'ArrowRight', D: 'ArrowDown', L: 'ArrowLeft', B: ' ' };
/** Play the scenario on screen with its stored solution, through the game's own keys, until the scene changes or a card shows. */
function solve(run: ReturnType<typeof mount>, solution: string) {
  const scene = run.root.dataset.scene;
  for (const step of solution) run.key(KEYS[step]);
  run.key('Enter');
  for (let i = 0; i < 60 * 30 && run.root.dataset.scene === scene && run.root.dataset.phase !== 'card'; i++) run.frames(1);
  vi.advanceTimersByTime(1000); run.frames(2);
}

describe('Shove Pond adapter', () => {
  it('reports lessons, puzzles and ladder steps under the game\'s own ids, and the best match score', () => {
    const storage = memoryStorage({ pond: pond({ school: 5, puzzles: ['sweep', 'corner', 'not-a-puzzle'], ladder: 2, matches: 9, wins: 4, best: 7 }), name: NAME });
    expect(adapter.toRecords(storage)).toEqual([
      ...['hop', 'shove', 'lead', 'brace', 'line'].map((id) => unitRecord(`lesson-${id}`)),
      unitRecord('puzzle-corner'), unitRecord('puzzle-sweep'), unitRecord('ladder-1'), unitRecord('ladder-2'),
      unitRecord('match', { kind: 'mode', status: 1, best: 7, better: 'high', plays: 9 })
    ]);
    expect(LESSONS.map((lesson) => lesson.id)).toEqual(['hop', 'shove', 'lead', 'brace', 'line']);
    expect(adapter.progressKeys).toEqual(['pond']);
    expect(adapter.deviceKeys).toEqual(['name', 'save']);
  });

  it('resumeUnit: the lesson the game opens on, then the first unsolved puzzle, then the ladder, then nothing', () => {
    expect(adapter.resumeUnit!(memoryStorage())).toBe('lesson-hop');
    expect(adapter.resumeUnit!(memoryStorage({ pond: pond({ school: 3 }) }))).toBe('lesson-brace');
    expect(adapter.resumeUnit!(memoryStorage({ pond: pond({ school: 5, puzzles: ['corner', 'wrongpad'] }) }))).toBe('puzzle-sweep');
    expect(adapter.resumeUnit!(memoryStorage({ pond: pond({ school: 5, puzzles: ALL, ladder: 1 }) }))).toBe('ladder-2');
    expect(adapter.resumeUnit!(memoryStorage({ pond: pond({ school: 5, puzzles: ALL, ladder: 3 }) }))).toBeUndefined();
  });

  it('a better remote raises the save: the lesson counter and the ladder go to the furthest cleared, puzzles are added; language and counters stay', () => {
    const storage = memoryStorage({ pond: pond({ lang: 'zh', school: 1, puzzles: ['sweep'], matches: 3, wins: 1, best: 2 }), name: NAME });
    adapter.absorb(storage, stamp([
      unitRecord('lesson-hop'), unitRecord('lesson-brace'), unitRecord('lesson-line', { status: 1 }), unitRecord('puzzle-corner'), unitRecord('puzzle-rush'), unitRecord('puzzle-wall', { status: 0 }), unitRecord('puzzle-nope'),
      unitRecord('ladder-2'), unitRecord('ladder-9'), unitRecord('match', { kind: 'mode', status: 1, best: 6, plays: 50 })
    ]));
    expect(storage.get('pond', null)).toEqual(pond({ lang: 'zh', school: 4, puzzles: ['sweep', 'corner', 'rush'], ladder: 2, matches: 3, wins: 1, best: 6 }));
    expect(storage.writes).toEqual(['pond']);
    expect(storage.get('name', null)).toBe(NAME);
    expect(adapter.resumeUnit!(storage)).toBe('lesson-line');
  });

  it('never lowers, and clamps what the game cannot produce', () => {
    const keys = { pond: pond({ school: 5, puzzles: ['corner'], ladder: 3, best: 8, matches: 5, wins: 5 }) };
    const storage = memoryStorage(keys);
    adapter.absorb(storage, stamp([unitRecord('lesson-hop'), unitRecord('ladder-1'), unitRecord('puzzle-corner'), unitRecord('match', { kind: 'mode', status: 1, best: 3 }), unitRecord('match', { kind: 'level', best: 99 }), unitRecord('puzzle-sweep', { kind: 'mode' })]));
    expect(Object.fromEntries(storage.values)).toEqual(keys); expect(storage.writes).toEqual([]);
    adapter.absorb(storage, stamp([unitRecord('match', { kind: 'mode', status: 1, best: 1e12 })]));
    expect(readSave(storage).best).toBe(9999);
  });

  it('reads saves the game no longer writes: the old key (through to it, without the name), odd numbers, repeats', () => {
    const old = memoryStorage({ save: { v: 1, school: 2.7, puzzles: ['corner', 'corner', 5], ladder: '2', name: NAME, matches: -3, wins: 'x', best: 4 } });
    expect(readSave(old)).toEqual({ v: 1, lang: undefined, school: 2, puzzles: ['corner'], ladder: 2, matches: 0, wins: 0, best: 4 });
    expect(JSON.stringify(parseSave(old.get('save', null)))).not.toContain('name');
    expect(readName(old)).toBe(NAME);
    expect(old.writes).toEqual([]);
    adapter.absorb(old, stamp([unitRecord('lesson-lead')]));
    expect(old.writes).toEqual(['pond']); // the current key only, and no name in it
    expect(old.get('pond', null)).toEqual({ v: 1, school: 3, puzzles: ['corner'], ladder: 2, matches: 0, wins: 0, best: 4 });
  });

  it('moving an old save loses nothing: progress to `pond`, the name to this device, and what the account already brought is kept', () => {
    const legacy = { v: 1, lang: 'zh', school: 5, puzzles: ['corner', 'wrongpad'], ladder: 1, name: NAME, matches: 4, wins: 1, best: 5 };
    const fresh = memoryStorage({ save: legacy });
    migrateSave(fresh);
    expect(Object.fromEntries(fresh.values)).toEqual({ pond: pond({ lang: 'zh', school: 5, puzzles: ['corner', 'wrongpad'], ladder: 1, matches: 4, wins: 1, best: 5 }), name: NAME });
    fresh.writes.length = 0; migrateSave(fresh); expect(fresh.writes).toEqual([]);
    // the account's copy arrived first (another device), with its own name already chosen here
    const both = memoryStorage({ save: legacy, pond: pond({ school: 2, puzzles: ['sweep'], ladder: 3, matches: 30, wins: 9, best: 2 }), name: 'Pip' });
    migrateSave(both);
    expect(Object.fromEntries(both.values)).toEqual({ pond: pond({ school: 5, puzzles: ['sweep', 'corner', 'wrongpad'], ladder: 3, matches: 30, wins: 9, best: 5 }), name: 'Pip' });
    // a device that cannot write keeps the old key
    const stuck = memoryStorage({ save: legacy }); stuck.set = () => undefined;
    migrateSave(stuck);
    expect(stuck.values.has('save')).toBe(true); expect(readSave(stuck).school).toBe(5); expect(readName(stuck)).toBe(NAME);
  });

  it('a real save: the game plays its own first two lessons, and a second device continues at the third', () => {
    vi.useFakeTimers(); offline();
    const first = memoryStorage();
    const run = mount(first);
    expect(run.root.dataset.scene).toBe('lesson-1');
    solve(run, LESSONS[0].solution);
    expect(run.root.dataset.scene).toBe('lesson-2');
    solve(run, LESSONS[1].solution);
    expect(run.root.dataset.scene).toBe('lesson-3');
    run.controller.destroy();
    const saved = first.get<Save | null>('pond', null)!;
    expect(saved).toEqual({ v: 1, school: 2, puzzles: [], ladder: 0, matches: 0, wins: 0, best: 0 });
    expect(first.values.has('save')).toBe(false);
    expect(adapter.toRecords(first)).toEqual([unitRecord('lesson-hop'), unitRecord('lesson-shove')]);

    const second = memoryStorage({ pond: pond({ lang: 'en' }) });
    adapter.absorb(second, stamp(adapter.toRecords(first)));
    const other = mount(second);
    expect(other.root.dataset.scene).toBe('lesson-3');
    other.controller.destroy();
  });

  it('"continue" in the game itself: a second device that absorbed the account shows the same menu and puzzle grid', () => {
    offline();
    const first = memoryStorage({ pond: pond({ school: 5, puzzles: ['corner', 'sweep', 'column'], ladder: 2, matches: 9, wins: 4, best: 7 }) });
    const second = memoryStorage({ pond: pond({ lang: 'en', school: 1 }) });
    adapter.absorb(second, stamp(adapter.toRecords(first)));
    const run = mount(second);
    expect(run.handle.save()).toMatchObject({ school: 5, puzzles: ['corner', 'sweep', 'column'], ladder: 2, best: 7 });
    expect(run.root.dataset.scene).not.toMatch(/^lesson-/); // school is over: practice under the menu
    const buttons = () => [...run.root.querySelectorAll<HTMLButtonElement>('.sp-card .sp-btn')];
    const labelled = (text: string) => buttons().find((button) => button.textContent!.includes(text))!;
    expect(labelled('Tadpole School').textContent).toContain('5/5');
    expect(labelled('Pond Puzzles').textContent).toContain('3 of 10 solved');
    expect(labelled('Bot Ladder').textContent).toContain('Step 3 of 3');
    expect(labelled('Quick match').classList.contains('primary')).toBe(true);
    labelled('Pond Puzzles').click();
    const cells = [...run.root.querySelectorAll<HTMLButtonElement>('.sp-grid button')];
    expect(cells.map((cell) => cell.classList.contains('done'))).toEqual([true, true, false, true, false, false, false, false, false, false]);
    expect(cells.map((cell) => cell.disabled)).toEqual([false, false, false, false, false, true, true, true, true, true]);
    cells[2].click();
    expect(run.root.dataset.scene).toBe('puzzle-3'); // the first unsolved one, which is what the account shows
    expect(adapter.resumeUnit!(second)).toBe('puzzle-wrongpad');
    run.controller.destroy();
  });

  it('the game keeps the frog name in the device key, and never puts it in `pond`', () => {
    offline();
    const storage = memoryStorage({ save: { v: 1, lang: 'en', school: 5, puzzles: [], ladder: 0, name: NAME, matches: 1, wins: 0, best: 1 } });
    const run = mount(storage);
    expect(storage.values.has('save')).toBe(false);
    expect(storage.get('name', null)).toBe(NAME);
    [...run.root.querySelectorAll<HTMLButtonElement>('.sp-card .sp-btn')].find((button) => button.textContent!.includes('Pond Puzzles'))!.click();
    run.root.querySelector<HTMLButtonElement>('.sp-grid button')!.click();
    vi.useFakeTimers();
    solve(run, PUZZLES[0].solution);
    expect(readSave(storage).puzzles).toEqual(['corner']);
    expect(JSON.stringify(storage.get('pond', null))).not.toContain('Zo');
    run.controller.destroy();
  });
});

describe('Shove Pond privacy: the frog name never leaves the device', () => {
  const ANN = { id: 1, name: 'Ann' };
  const VALUE = (key: string) => `integ-games:v1:game:shove-pond:${key}`;
  const sent = (world: ReturnType<typeof createWorld>) => JSON.stringify([world.calls, [...world.server.games.values()].map((games) => [...games.entries()])]);

  it('an old save with a name in it: signing in, the push before the game mounts and every push while playing carry progress, never the name', async () => {
    // The room relay is up (so the online card, where the name is typed, can be opened); nothing else answers.
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => ({ status: (init?.method ?? 'GET') === 'GET' && String(url).endsWith('/api/rooms') ? 200 : 500, json: async () => ({ relay: 'rooms/v1' }) })));
    await relayAvailable(200, true);
    const world = createWorld(), disk = new FakeStorage();
    disk.setItem(VALUE('save'), JSON.stringify({ v: 1, lang: 'en', school: 5, puzzles: ['corner'], ladder: 1, name: NAME, matches: 4, wins: 1, best: 5 }));
    const tab = world.device(disk).tab({ 'shove-pond': adapter });
    tab.signIn(ANN);
    await world.advance(10_000);
    // A game whose only key is device state is not exchanged before it is opened: nothing of it has left yet.
    const stored = () => world.server.stored(ANN.id, 'shove-pond')!;
    expect(world.puts('shove-pond')).toEqual([]);
    expect(sent(world)).not.toContain('Zo');

    // Opening it pushes before the game mounts (so before the old key is moved): progress as records, no keys.
    const session = tab.sync.open('shove-pond', adapter);
    await session.ready();
    expect(world.puts('shove-pond').length).toBe(1);
    expect(stored().records.filter((record) => record.status === 2).map((record) => record.unit)).toEqual(['ladder-1', 'lesson-brace', 'lesson-hop', 'lesson-lead', 'lesson-line', 'lesson-shove', 'puzzle-corner']);
    expect(Object.keys(stored().keys)).toEqual([]);
    expect(sent(world)).not.toContain('Zo');
    const run = mount(tab.storage('shove-pond'));
    expect(disk.getItem(VALUE('save'))).toBeNull();
    expect(JSON.parse(disk.getItem(VALUE('name'))!)).toBe(NAME);
    // The player types a new name in the online card (the room relay answers, creating a room fails), and solves a puzzle.
    await world.settle(); run.handle.menu();
    [...run.root.querySelectorAll<HTMLButtonElement>('.sp-card .sp-btn')].find((button) => button.textContent!.includes('Play online'))!.click();
    const input = run.root.querySelector<HTMLInputElement>('input.name')!;
    expect(input.value).toBe(NAME);
    input.value = '  Zoë the Second with a very long tail ';
    run.root.querySelector<HTMLButtonElement>('.sp-card button.sp-small.primary')!.click();
    await world.settle();
    expect(JSON.parse(disk.getItem(VALUE('name'))!)).toBe('Zoë the Second');
    run.handle.menu();
    [...run.root.querySelectorAll<HTMLButtonElement>('.sp-card .sp-btn')].find((button) => button.textContent!.includes('Pond Puzzles'))!.click();
    run.root.querySelectorAll<HTMLButtonElement>('.sp-grid button')[1].click();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    solve(run, PUZZLES[1].solution);
    vi.useRealTimers();
    await world.advance(10_000);
    session.close(); run.controller.destroy();
    await world.advance(10_000);

    expect(Object.keys(stored().keys)).toEqual(['pond']);
    expect(JSON.parse(stored().keys.pond.v!)).toMatchObject({ school: 5, puzzles: ['corner', 'sweep'], ladder: 1, matches: 4, wins: 1, best: 5 });
    expect(world.puts('shove-pond').length).toBeGreaterThanOrEqual(2);
    expect(sent(world)).not.toContain('Zo');
    expect(sent(world)).not.toContain('"name"');
    expect(disk.getItem(VALUE('name'))).toContain('Zo'); // still here, on this device

    // A second device of the same account gets the progress and no name.
    const other = world.device().tab({ 'shove-pond': adapter }); other.signIn(ANN);
    const opened = other.sync.open('shove-pond', adapter); await opened.ready();
    expect(readSave(other.storage('shove-pond'))).toMatchObject({ school: 5, puzzles: ['corner', 'sweep'], ladder: 1 });
    expect(readName(other.storage('shove-pond'))).toBeUndefined();
    opened.close();
    offline(); await relayAvailable(200, true); // (the probe is cached per page: leave it as the other tests expect)
  });
});
