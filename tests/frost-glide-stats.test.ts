import { afterEach, describe, expect, it, vi } from 'vitest';
import { LEVELS } from '../src/games/frost-glide/levels';
import { clearPayload, createReporter, mayReport, MAX_TRIES, PRODUCTION_HOST, send, startPayload, type ReportDeps } from '../src/games/frost-glide/report';
import { clock, createTracker, emptyStat, MAX_MS, sanitizeStats, statsRows, type LevelStat } from '../src/games/frost-glide/stats';
import { mount, restore, storage } from './fixtures/frost-glide-mount';

// The shell runs on the synthetic set (two-move boards: right, then down), and its reporter gets a window and a
// fetch the tests control: `gate.win` decides whether the visit may report, `gate.fetch` plays the backend.
vi.mock('../src/games/frost-glide/level-data', async () => ({ CHAPTER_DATA: (await import('./fixtures/frost-glide-set')).FIXTURE }));
const gate = vi.hoisted(() => ({ win: undefined as unknown, fetch: undefined as unknown }));
vi.mock('../src/games/frost-glide/report', async (original) => {
  const real = await original<typeof import('../src/games/frost-glide/report')>();
  return { ...real, createReporter: (saved: () => void, deps: ReportDeps = {}) => real.createReporter(saved, { base: 'https://api.test', ...deps, ...(gate.win ? { win: gate.win as ReportDeps['win'] } : {}), ...(gate.fetch ? { fetch: gate.fetch as typeof fetch } : {}) }) };
});

const prodWin = (over: Record<string, unknown> = {}) => { const w: Record<string, unknown> = { location: { hostname: PRODUCTION_HOST }, integAnalyticsStarted: true, ...over }; w.top ??= w; w.self ??= w; return w as unknown as NonNullable<ReportDeps['win']>; };
const answer = (status: number) => vi.fn(async (..._request: unknown[]) => ({ status }) as Response);
const tick = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
const bodies = (f: ReturnType<typeof vi.fn>) => f.mock.calls.map(c => JSON.parse((c[1] as RequestInit).body as string));
let t = 0;
const clockAt = () => { t = 0; vi.spyOn(performance, 'now').mockImplementation(() => t); };
const hide = (hidden: boolean) => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden }); document.dispatchEvent(new Event('visibilitychange')); };
const id = (n: number) => LEVELS[n - 1].id;
afterEach(() => { gate.win = undefined; gate.fetch = undefined; delete (document as unknown as Record<string, unknown>).hidden; vi.unstubAllGlobals(); restore(); });

describe('frost glide stats: the tracker', () => {
  /** A tracker on a fresh record; `shown` puts the level on screen at once, as the shell does when it can be played. */
  const at = (shown = true) => { let now = 0; const stat = emptyStat(), tr = createTracker(stat, false, () => now); if (shown) tr.setActive(true); return { stat, tr, go: (ms: number) => { now += ms; } }; };

  it('counts time from the moment the level can be played, thinking included, and only while it can', () => {
    const { stat, tr, go } = at(false);
    go(3000); tr.flush(); // a new tracker waits to be told the level is on screen
    expect(stat.ms).toBe(0);
    tr.setActive(true);
    go(5000); // studying the board before the first slide: counted, it is the best sign of a hard level
    tr.flush(); expect(stat.ms).toBe(5000);
    expect(stat.attempts).toBe(0); // but looking is not an attempt
    expect(tr.move()).toBe(true);
    go(1000); tr.setActive(false); // paused, hidden or a menu over the board
    go(60000); tr.setActive(true);
    go(2000); tr.setActive(false); tr.setActive(false); // told twice: counted once
    go(9000); tr.setActive(true); tr.setActive(true);
    go(500); tr.flush();
    expect(stat.ms).toBe(8500);
    go(250);
    expect(tr.win(7)).toEqual({ moves: 7, attempts: 1, ms: 8750, hints: 0, undos: 0, resets: 0 });
    go(4000); tr.flush();
    expect(stat.ms).toBe(8750); // nothing is added after the clear
  });

  it('does not run while inactive whatever is slid, and keeps the time of a level that was only looked at', () => {
    const { stat, tr, go } = at(false);
    go(100); tr.move(); go(5000); // a slide alone does not start the clock: being on screen does
    tr.flush(); expect(stat.ms).toBe(0);
    tr.setActive(true); go(700); tr.flush();
    expect(stat.ms).toBe(700);
    const look = at();
    look.go(42000); look.tr.setActive(false); look.go(9000); look.tr.flush();
    expect(look.stat).toEqual({ attempts: 0, ms: 42000, hints: 0, undos: 0, resets: 0 });
  });

  it('stops a level\'s time at 30 minutes and ignores a clock that runs backwards', () => {
    const { stat, tr, go } = at();
    tr.move(); go(MAX_MS + 5 * 60000); tr.flush();
    expect(stat.ms).toBe(MAX_MS);
    const back = at(); back.tr.move(); back.go(-500); back.tr.flush();
    expect(back.stat.ms).toBe(0);
  });

  it('counts attempts, hints, undos and resets, and freezes them at the first clear only', () => {
    const { stat, tr, go } = at();
    expect(tr.move()).toBe(true); expect(tr.move()).toBe(false);
    tr.undo(); tr.hint(); tr.hint(); go(1000);
    tr.reset();
    expect(tr.move()).toBe(true); // a reset ends the attempt
    go(1000);
    const first = tr.win(4);
    expect(first).toEqual({ moves: 4, attempts: 2, ms: 2000, hints: 2, undos: 1, resets: 1 });
    expect(tr.counting).toBe(false);
    // Playing on after the clear: a new attempt is counted, nothing else moves.
    expect(tr.move()).toBe(true); tr.undo(); tr.hint(); tr.reset(); go(3000);
    expect(tr.win(2)).toBeNull();
    expect(stat).toEqual({ attempts: 3, ms: 2000, hints: 2, undos: 1, resets: 1, first: { moves: 4, attempts: 2, ms: 2000, hints: 2, undos: 1, resets: 1 } });
  });

  it('carries the totals over visits, and gives a level cleared before stats existed no first-clear record', () => {
    const stat: LevelStat = { attempts: 2, ms: 4000, hints: 1, undos: 3, resets: 1 };
    let now = 0;
    const tr = createTracker(stat, false, () => now);
    tr.setActive(true); tr.move(); now += 1500;
    expect(tr.win(9)).toEqual({ moves: 9, attempts: 3, ms: 5500, hints: 1, undos: 3, resets: 1 });
    const old = emptyStat(), legacy = createTracker(old, true, () => now);
    legacy.setActive(true); now += 20000; legacy.move(); legacy.undo(); legacy.hint(); now += 900;
    expect(legacy.win(5)).toBeNull();
    expect(old).toEqual({ attempts: 1, ms: 0, hints: 0, undos: 0, resets: 0 });
  });

  it('reads stored stats defensively', () => {
    const known = (k: string) => k !== 'gone';
    expect(sanitizeStats(undefined, known)).toEqual({});
    expect(sanitizeStats('x', known)).toEqual({});
    expect(sanitizeStats({
      a: { attempts: 2.4, ms: 1e12, hints: -1, undos: 'x', resets: 3, first: { moves: 5, attempts: 0, ms: 10.6, hints: 1, undos: 0, resets: NaN }, sent: { start: true, clear: 'yes' }, tries: { start: 1, clear: 0 } },
      b: { first: { moves: 0 }, sent: {} }, gone: { attempts: 1 }, c: null
    }, known)).toEqual({
      a: { attempts: 2, ms: MAX_MS, hints: 0, undos: 0, resets: 3, first: { moves: 5, attempts: 1, ms: 11, hints: 1, undos: 0, resets: 0 }, sent: { start: true }, tries: { start: 1 } },
      b: { attempts: 0, ms: 0, hints: 0, undos: 0, resets: 0 }
    });
  });

  it('lays the table out one row per level', () => {
    const rows = statsRows(LEVELS, { [id(1)]: 2, [id(2)]: 5 }, { [id(1)]: { attempts: 3, ms: 9000, hints: 1, undos: 2, resets: 1, first: { moves: 4, attempts: 2, ms: 9000, hints: 1, undos: 2, resets: 1 } }, [id(3)]: { attempts: 1, ms: 1200, hints: 0, undos: 1, resets: 0 } });
    expect(rows).toHaveLength(LEVELS.length);
    expect(rows[0]).toEqual({ id: id(1), level: '1-1', n: 1, chapter: 1, name: 'Named One', par: 2, cleared: true, best: 2, attempts: 3, first: { moves: 4, attempts: 2, ms: 9000, hints: 1, undos: 2, resets: 1 }, open: null });
    expect(rows[1]).toMatchObject({ level: '1-2', name: null, cleared: true, best: 5, attempts: 0, first: null, open: null }); // cleared before stats existed
    expect(rows[2]).toMatchObject({ level: '2-1', cleared: false, best: null, attempts: 1, first: null, open: { ms: 1200, hints: 0, undos: 1, resets: 0 } });
    expect(rows[3]).toMatchObject({ level: '2-2', cleared: false, best: null, attempts: 0, first: null, open: null });
    expect([clock(0), clock(59400), clock(75000), clock(MAX_MS)]).toEqual(['0:00', '0:59', '1:15', '30:00']);
  });
});

describe('frost glide stats: may this visit report?', () => {
  it('only on the production host with the site analytics running', () => {
    expect(mayReport(prodWin())).toBe(true);
    for (const hostname of ['localhost', '127.0.0.1', 'integ-games.pages.dev', 'preview.games.integ.life', 'integ.life', '']) expect(mayReport(prodWin({ location: { hostname } })), hostname).toBe(false);
    expect(mayReport(prodWin({ integAnalyticsStarted: false }))).toBe(false); // an internal device: analytics never started
    expect(mayReport(prodWin({ integAnalyticsStarted: undefined }))).toBe(false);
    expect(mayReport(prodWin({ integAnalyticsStarted: 1 }))).toBe(false);
    expect(mayReport(prodWin({ top: {} }))).toBe(false); // inside a frame
    expect(mayReport({ get location(): never { throw new Error('no'); } })).toBe(false);
    expect(mayReport()).toBe(false); // the test page itself is localhost
    (window as unknown as { integAnalyticsStarted?: boolean }).integAnalyticsStarted = true;
    expect(mayReport()).toBe(false);
    delete (window as unknown as { integAnalyticsStarted?: boolean }).integAnalyticsStarted;
  });
});

describe('frost glide stats: the request', () => {
  it('has exactly the agreed shape, integers only, and carries nothing that names the player', async () => {
    expect(startPayload('abc', 6)).toEqual({ game: 'frost-glide', level: 'abc', event: 'start', par: 6 });
    expect(clearPayload('abc', 6, { moves: 9, attempts: 2, ms: 1234.6, hints: 1, undos: 2.2, resets: -3 })).toEqual({ game: 'frost-glide', level: 'abc', event: 'clear', par: 6, moves: 9, ms: 1235, hints: 1, undos: 2, resets: 0 });
    const fetchMock = answer(204), heard = vi.fn();
    expect(send(clearPayload('abc', 6, { moves: 9, attempts: 2, ms: 1500, hints: 0, undos: 0, resets: 0 }), { fetch: fetchMock as unknown as typeof fetch, base: 'https://api.test' }, heard)).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.test/api/puzzle-stats');
    expect(init).toMatchObject({ method: 'POST', keepalive: true, credentials: 'omit', headers: { 'Content-Type': 'application/json' } });
    expect(Object.keys(init.headers as object)).toEqual(['Content-Type']); // no Authorization
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body as string)).toEqual({ game: 'frost-glide', level: 'abc', event: 'clear', par: 6, moves: 9, ms: 1500, hints: 0, undos: 0, resets: 0 });
    expect((init.body as string).length).toBeLessThan(2048);
    await tick();
    expect(heard).toHaveBeenCalledWith(true);
  });

  it('treats every answer but 204, a network error, a throw and silence as "not this time", without throwing', async () => {
    const p = startPayload('abc', 6);
    for (const status of [400, 404, 429, 500, 200]) {
      const heard = vi.fn();
      expect(send(p, { fetch: answer(status) as unknown as typeof fetch, base: '' }, heard)).toBe(true);
      await tick();
      expect(heard, String(status)).toHaveBeenCalledWith(false);
    }
    const heard = vi.fn();
    expect(send(p, { fetch: vi.fn(() => Promise.reject(new TypeError('offline'))) as unknown as typeof fetch, base: '' }, heard)).toBe(true);
    await tick();
    expect(heard).toHaveBeenCalledWith(false);
    expect(send(p, { fetch: vi.fn(() => { throw new Error('blocked'); }) as unknown as typeof fetch, base: '' })).toBe(false);
    expect(send(p, { fetch: vi.fn(async () => ({ status: 204 }) as Response) as unknown as typeof fetch, base: '' }, () => { throw new Error('listener'); })).toBe(true);
    await tick();
    // A request that is never answered is cut off by the timeout.
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    send(p, { fetch: vi.fn((_u: string, init: RequestInit) => { signal = init.signal!; return new Promise<Response>(() => undefined); }) as unknown as typeof fetch, base: '' });
    expect(signal!.aborted).toBe(false);
    vi.advanceTimersByTime(4000);
    expect(signal!.aborted).toBe(true);
    // No fetch at all (an old browser).
    vi.useRealTimers();
    vi.stubGlobal('fetch', undefined);
    expect(send(p, { base: '' })).toBe(false);
  });
});

describe('frost glide stats: once per level per device', () => {
  const deps = (f: unknown, win = prodWin()) => ({ win, fetch: f as typeof fetch, base: '' });

  it('marks an event as sent only when the backend took it, and never sends it again after that', async () => {
    const f = answer(204), saved = vi.fn(), stat = { ...emptyStat(), attempts: 1 };
    const r = createReporter(saved, deps(f));
    expect(r.report(stat, startPayload('a', 3))).toBe(true);
    expect(stat.sent).toBeUndefined(); expect(stat.tries).toEqual({ start: 1 });
    await tick();
    expect(stat.sent).toEqual({ start: true }); expect(saved).toHaveBeenCalledTimes(1);
    expect(r.report(stat, startPayload('a', 3))).toBe(false);
    expect(createReporter(saved, deps(f)).report(stat, startPayload('a', 3))).toBe(false); // a later page load
    expect(createReporter(saved, deps(f)).retry('a', 3, stat, false)).toBe(false);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('does not retry within a page load, retries once per later page load, and gives up after three', async () => {
    const f = answer(404), saved = vi.fn(), stat: LevelStat = { ...emptyStat(), attempts: 1 };
    const first = createReporter(saved, deps(f));
    expect(first.report(stat, startPayload('a', 3))).toBe(true);
    await tick();
    expect(first.report(stat, startPayload('a', 3))).toBe(false);
    expect(first.retry('a', 3, stat, false)).toBe(false);
    expect(f).toHaveBeenCalledTimes(1);
    expect(stat.sent).toBeUndefined(); expect(saved).not.toHaveBeenCalled();
    for (let load = 2; load <= MAX_TRIES + 2; load++) { const r = createReporter(saved, deps(f)); r.retry('a', 3, stat, false); r.retry('a', 3, stat, false); await tick(); }
    expect(f).toHaveBeenCalledTimes(MAX_TRIES);
    expect(stat.tries).toEqual({ start: MAX_TRIES });
    // The backend arrives later: a level that still has tries left gets through on a later load.
    const late: LevelStat = { ...emptyStat(), attempts: 2, first: { moves: 5, attempts: 2, ms: 900, hints: 0, undos: 1, resets: 0 }, tries: { start: 1, clear: 1 } };
    const ok = answer(204);
    expect(createReporter(saved, deps(ok)).retry('b', 4, late, true)).toBe(true);
    await tick();
    expect(bodies(ok)).toEqual([{ game: 'frost-glide', level: 'b', event: 'start', par: 4 }, { game: 'frost-glide', level: 'b', event: 'clear', par: 4, moves: 5, ms: 900, hints: 0, undos: 1, resets: 0 }]);
    expect(late.sent).toEqual({ start: true, clear: true });
  });

  it('sends nothing with the gate shut, keeps the level and the event apart, and only retries what happened', async () => {
    const f = answer(204), stat: LevelStat = { ...emptyStat(), attempts: 1 };
    const shut = createReporter(vi.fn(), deps(f, prodWin({ location: { hostname: 'localhost' } })));
    expect(shut.report(stat, startPayload('a', 3))).toBe(false);
    expect(shut.retry('a', 3, stat, false)).toBe(false);
    expect(f).not.toHaveBeenCalled(); expect(stat).toEqual({ ...emptyStat(), attempts: 1 });
    const r = createReporter(vi.fn(), deps(f));
    const other = emptyStat();
    expect(r.retry('z', 3, other, false)).toBe(false); // never attempted, never cleared: nothing to say
    expect(r.retry('legacy', 3, { ...emptyStat(), attempts: 4 }, true)).toBe(false); // cleared before stats existed, replayed since
    expect(f).not.toHaveBeenCalled();
    r.report(stat, startPayload('a', 3)); r.report(other, startPayload('b', 3));
    await tick();
    expect(bodies(f).map(b => `${b.level}:${b.event}`)).toEqual(['a:start', 'b:start']);
  });
});

describe('frost glide stats: through the game', () => {
  it('keeps active play time across pause, a hidden tab and the menu, and records the first clear only', () => {
    clockAt();
    const m = mount();
    t = 4000; m.key('ArrowRight'); // four seconds of thinking, then the first slide: the attempt starts, the clock was running
    expect(m.saved().stats![id(1)]).toMatchObject({ attempts: 1 });
    t = 5000; m.ctl.pause();
    expect(m.saved().stats![id(1)].ms).toBe(5000); // a pause writes the time down, the thinking with it
    t = 65000; m.ctl.resume();
    t = 66000; hide(true);
    t = 96000; hide(false);
    t = 97000; m.key('l'); // the level list is over the board
    t = 127000; m.key('l');
    t = 127500; m.key('h'); m.key('z'); m.key('ArrowRight'); m.key('r'); // a hint, an undo, a slide and a reset
    t = 128000; m.key('ArrowRight'); m.key('ArrowDown');
    expect(m.fg.won).toBe(true);
    const first = { moves: 2, attempts: 2, ms: 8000, hints: 1, undos: 1, resets: 1 };
    expect(m.saved().stats![id(1)]).toEqual({ attempts: 2, ms: 8000, hints: 1, undos: 1, resets: 1, first });
    expect(m.saved().best[id(1)]).toBe(2);
    // Playing it again changes the attempts and nothing else.
    m.key('Enter'); m.key('r');
    t = 200000; m.key('h'); m.key('ArrowRight'); t = 260000; m.key('z'); m.key('ArrowRight'); m.key('ArrowDown');
    expect(m.fg.won).toBe(true);
    expect(m.saved().stats![id(1)]).toEqual({ attempts: 3, ms: 8000, hints: 1, undos: 1, resets: 1, first });
  });

  it('keeps the totals of an uncleared level over a reload and a change of level, and the time of a level only looked at, without an attempt', () => {
    clockAt();
    const m = mount();
    expect(m.saved().stats).toEqual({}); // a level that has just appeared has no record yet
    t = 1000; m.key('ArrowRight'); t = 3000; m.key('z');
    t = 4000; m.fg.start(2); // leaving the level writes its time: on screen from 0 to 4 s
    expect(m.saved().stats![id(1)]).toEqual({ attempts: 1, ms: 4000, hints: 0, undos: 1, resets: 0 });
    expect(m.saved().stats![id(2)]).toBeUndefined();
    t = 9000; m.ctl.destroy(); // 1-2 was studied for five seconds and left untouched
    expect(m.saved().stats![id(2)]).toEqual({ attempts: 0, ms: 5000, hints: 0, undos: 0, resets: 0 });
    const again = mount(m.store);
    expect(again.fg.level).toBe(1);
    t = 20000; again.key('ArrowRight'); t = 20500; again.key('ArrowDown');
    expect(again.saved().stats![id(1)].first).toEqual({ moves: 2, attempts: 2, ms: 15500, hints: 0, undos: 1, resets: 0 });
    expect(Object.keys(again.saved().stats!)).toEqual([id(1), id(2)]);
    // The studied level shows its time in the table and still counts no try.
    again.key('Enter'); again.key('Enter'); again.key('l'); again.q('[data-act=stats]')!.click(); // win card, Next, level list, Stats
    expect([...again.all('.fg-table tbody tr')[1].children].map(c => c.textContent)).toEqual(['1-2', '2', '–', '0:05', '0', '0', '0', '–']);
  });

  it('counts the time of a level that is closed with the tab', () => {
    clockAt();
    const m = mount();
    t = 100; m.key('ArrowRight'); t = 2600; window.dispatchEvent(new Event('pagehide'));
    expect(m.saved().stats![id(1)].ms).toBe(2600);
    t = 9000; window.dispatchEvent(new Event('pagehide')); // the page was not hidden after all: the clock went on
    expect(m.saved().stats![id(1)].ms).toBe(9000);
  });

  it('leaves no stats for an ad-hoc board and reports nothing for it', () => {
    clockAt();
    gate.win = prodWin(); gate.fetch = answer(204);
    const m = mount();
    t = 1500; m.fg.adhoc(['S..', '##E']);
    t = 2000; m.key('h'); m.key('ArrowRight'); m.key('z'); m.key('ArrowRight'); t = 60000; m.key('ArrowDown');
    expect(m.fg.won).toBe(true);
    t = 90000; m.ctl.pause();
    // Only level 1, which was on screen for a second and a half before the test board replaced it.
    expect(m.saved().stats).toEqual({ [id(1)]: { attempts: 0, ms: 1500, hints: 0, undos: 0, resets: 0 } });
    expect(gate.fetch).not.toHaveBeenCalled();
  });

  it('shows the table in the stats view, copies it as JSON and exposes it on the debug hook', async () => {
    clockAt();
    const writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal('navigator', { language: 'en', clipboard: { writeText } });
    const m = mount();
    t = 1000; m.key('ArrowRight'); t = 76000; m.key('ArrowDown'); m.key('Enter');
    m.key('Enter'); // on to 1-2
    t = 80000; m.key('h'); m.key('ArrowRight');
    t = 83000; m.key('l');
    const link = m.q('[data-act=stats]')!;
    expect(link.textContent).toBe('Stats');
    link.click();
    expect(m.fg.screen).toBe('stats');
    expect(m.all('.fg-table thead th').map(c => c.textContent)).toEqual(['Level', 'Par', 'Moves', 'Time', 'Hints', 'Undos', 'Resets', 'Tries']);
    const rows = m.all('.fg-table tbody tr').map(r => [...r.children].map(c => c.textContent));
    expect(rows).toHaveLength(LEVELS.length);
    expect(m.q('.fg-panel.stats .fg-menusub')!.textContent).toContain('thinking before the first move included');
    expect(rows[0]).toEqual(['1-1', '2', '2', '1:16', '0', '0', '0', '1']);
    expect(rows[1]).toEqual(['1-2', '2', '–', '0:07', '1', '0', '0', '1']);
    expect(rows[2]).toEqual(['2-1', '2', '–', '–', '–', '–', '–', '–']);
    m.q('[data-act=copy]')!.click();
    await tick();
    const copied = JSON.parse(writeText.mock.calls[0][0]);
    expect(copied).toMatchObject({ game: 'frost-glide', v: 1 });
    expect(copied.levels).toHaveLength(LEVELS.length);
    expect(copied.levels[0]).toEqual({ id: id(1), level: '1-1', n: 1, chapter: 1, name: 'Named One', par: 2, cleared: true, best: 2, attempts: 1, first: { moves: 2, attempts: 1, ms: 76000, hints: 0, undos: 0, resets: 0 }, open: null });
    expect(copied.levels[1]).toMatchObject({ id: id(2), level: '1-2', par: 2, cleared: false, open: { ms: 7000, hints: 1, undos: 0, resets: 0 } });
    expect(m.q('[data-act=copy]')!.textContent).toBe('Copied');
    expect(m.fg.stats().levels).toEqual(copied.levels);
    m.key('z'); // back to the level list, then to the board
    expect(m.fg.screen).toBe('menu');
    m.q('[data-act=lang]')!.click(); m.q('[data-act=stats]')!.click();
    expect(m.q('.fg-panel.stats h2')!.textContent).toBe('关卡统计');
    expect(m.q('.fg-panel.stats .fg-menusub')!.textContent).toContain('动手前的思考也算');
    expect(m.all('.fg-table thead th').map(c => c.textContent)).toEqual(['关卡', '最优', '步数', '用时', '提示', '撤销', '重来', '尝试']);
    m.q('.fg-panel.stats [data-act=levels]')!.click();
    expect(m.fg.screen).toBe('menu');
  });

  it('copies without the clipboard API too, and says so when it cannot', () => {
    vi.stubGlobal('navigator', { language: 'en' });
    const m = mount();
    m.key('l'); m.q('[data-act=stats]')!.click();
    (document as unknown as { execCommand: unknown }).execCommand = vi.fn(() => true);
    m.q('[data-act=copy]')!.click();
    expect(m.q('[data-act=copy]')!.textContent).toBe('Copied');
    (document as unknown as { execCommand: unknown }).execCommand = vi.fn(() => { throw new Error('no'); });
    m.q('[data-act=copy]')!.click();
    expect(m.q('[data-act=copy]')!.textContent).toBe('Could not copy');
    delete (document as unknown as { execCommand?: unknown }).execCommand;
  });

  it('sends start on the first slide and clear on the first clear, once each, and remembers it over a reload', async () => {
    clockAt();
    const f = answer(204); gate.win = prodWin(); gate.fetch = f;
    const m = mount();
    t = 999; m.ctl.pause(); m.ctl.resume();
    expect(m.saved().stats).toEqual({}); // under a second on screen: passed through, no record
    t = 1000; m.ctl.pause(); m.ctl.resume(); // the level was looked at and its time written down
    expect(m.saved().stats![id(1)]).toEqual({ attempts: 0, ms: 1000, hints: 0, undos: 0, resets: 0 });
    expect(f).not.toHaveBeenCalled(); // a level merely displayed is not an attempt: nothing is sent
    t = 1000; m.key('ArrowRight');
    expect(bodies(f)).toEqual([{ game: 'frost-glide', level: id(1), event: 'start', par: 2 }]);
    m.key('z'); m.key('ArrowRight'); m.key('r'); m.key('ArrowRight'); // more slides and a second attempt: no second start
    t = 3600.4; m.key('ArrowDown');
    await tick();
    expect(bodies(f)).toEqual([
      { game: 'frost-glide', level: id(1), event: 'start', par: 2 },
      { game: 'frost-glide', level: id(1), event: 'clear', par: 2, moves: 2, ms: 3600, hints: 0, undos: 1, resets: 1 }
    ]);
    expect(f.mock.calls.every(c => c[0] === 'https://api.test/api/puzzle-stats')).toBe(true);
    expect(m.saved().stats![id(1)].sent).toEqual({ start: true, clear: true });
    m.key('Enter'); m.key('r'); m.solveIt(); // a replay of a cleared level
    m.ctl.destroy();
    const again = mount(m.store);
    again.fg.start(1); again.solveIt();
    await tick();
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('sends nothing from a host that is not production, or with analytics off, or for a level cleared before stats existed', async () => {
    const f = answer(204); gate.fetch = f;
    vi.stubGlobal('fetch', f);
    for (const win of [prodWin({ location: { hostname: 'localhost' } }), prodWin({ integAnalyticsStarted: false }), undefined /* the real jsdom window: localhost */]) {
      gate.win = win;
      const m = mount();
      m.solveIt();
      expect(m.fg.won).toBe(true);
      expect(m.saved().stats![id(1)].first).toMatchObject({ moves: 2 }); // tracked locally all the same
      expect(m.saved().stats![id(1)].sent).toBeUndefined();
      m.ctl.destroy();
    }
    gate.win = prodWin();
    const old = storage(); old.set('save', { v: 1, best: { [id(1)]: 2 } });
    const legacy = mount(old);
    legacy.fg.start(1); legacy.solveIt();
    await tick();
    expect(legacy.saved().stats![id(1)]).toEqual({ attempts: 1, ms: 0, hints: 0, undos: 0, resets: 0 });
    // Playing it again, reopening it, and a later page load: still nothing.
    legacy.key('Enter'); legacy.q('[data-act=replay]')!.click(); legacy.solveIt();
    legacy.ctl.restart(); legacy.fg.start(2); legacy.fg.start(1); legacy.key('ArrowRight');
    legacy.ctl.destroy();
    const later = mount(old);
    later.fg.start(1); later.solveIt();
    await tick();
    expect(later.saved().stats![id(1)]).toMatchObject({ attempts: 4 });
    expect(later.saved().stats![id(1)].first).toBeUndefined();
    expect(f).not.toHaveBeenCalled();
  });

  it('plays exactly the same with a missing, failing, throwing or silent backend', async () => {
    const run = async (f: unknown) => {
      clockAt();
      gate.win = prodWin(); gate.fetch = f;
      const m = mount();
      t = 500; m.key('ArrowRight'); t = 900; m.key('ArrowDown');
      await tick();
      m.key('Enter');
      const out = { won: m.fg.won, screen: m.fg.screen, stars: m.all('.fg-stars .lit').length, save: JSON.parse(JSON.stringify(m.saved())), score: (m.svc.reportScore as ReturnType<typeof vi.fn>).mock.calls };
      m.key('Enter');
      expect(m.fg.code).toBe('1-2');
      m.ctl.destroy(); restore();
      return out;
    };
    const strip = (o: Awaited<ReturnType<typeof run>>) => { for (const s of Object.values(o.save.stats) as LevelStat[]) { delete s.sent; delete s.tries; } return o; };
    const good = await run(answer(204));
    expect(good.save.stats[id(1)].sent).toEqual({ start: true, clear: true });
    expect(good).toMatchObject({ won: true, screen: 'win', stars: 3 });
    const want = strip(good);
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    for (const f of [answer(404), answer(500), answer(429), vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))), vi.fn(() => { throw new Error('blocked'); }), vi.fn(() => new Promise(() => undefined))]) {
      const got = await run(f);
      expect(got.save.stats[id(1)].sent).toBeUndefined(); // not delivered, so not marked
      expect(strip(got)).toEqual(want);
    }
    await new Promise(r => setTimeout(r, 0));
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('tries an undelivered event once more on a later page load, when its level is opened', async () => {
    const down = answer(404); gate.win = prodWin(); gate.fetch = down;
    const m = mount();
    m.solveIt(); await tick();
    expect(down).toHaveBeenCalledTimes(2);
    m.key('Enter'); m.key('r'); m.solveIt(); m.fg.start(1); await tick(); // same page load: no retry
    expect(down).toHaveBeenCalledTimes(2);
    m.ctl.destroy();
    const up = answer(204); gate.fetch = up;
    const again = mount(m.store); // opens on 1-2: nothing owed there
    expect(up).not.toHaveBeenCalled();
    again.fg.start(1); await tick();
    expect(bodies(up).map(b => b.event)).toEqual(['start', 'clear']);
    expect(bodies(up)[1]).toMatchObject({ level: id(1), moves: 2 });
    expect(again.saved().stats![id(1)].sent).toEqual({ start: true, clear: true });
    again.fg.start(2); again.fg.start(1); await tick();
    expect(up).toHaveBeenCalledTimes(2);
  });
});
