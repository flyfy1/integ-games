import { describe, expect, it } from 'vitest';
import { dailyKey, dailySeed, dailyRandom, daysBetween, readDaily, recordDaily, playedToday } from '../src/games/_shared/daily';
import { RESULT_FLAVOURS, resultLine, shareResult, type ResultGame } from '../src/games/_shared/resultLine';
import { inviteHead, inviteLine, mountLobbyTag } from '../src/games/_shared/invite';
import type { GameStorage } from '../src/core/game-types';

function memory(): GameStorage {
  const map = new Map<string, unknown>();
  return { get: (k, f) => (map.has(k) ? (map.get(k) as never) : f), set: (k, v) => void map.set(k, structuredClone(v)), remove: (k) => void map.delete(k) };
}

describe('daily kit', () => {
  it('formats local dates and seeds deterministically per game and date', () => {
    expect(dailyKey(new Date(2026, 10, 4))).toBe('2026-11-04');
    expect(dailySeed('block-drop', '2026-11-24')).toBe(dailySeed('block-drop', '2026-11-24'));
    expect(dailySeed('block-drop', '2026-11-24')).not.toBe(dailySeed('block-drop', '2026-11-25'));
    expect(dailySeed('block-drop', '2026-11-24')).not.toBe(dailySeed('fruit-merge', '2026-11-24'));
    const a = dailyRandom('x', '2026-01-01'); const b = dailyRandom('x', '2026-01-01');
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it('counts days across month and year boundaries', () => {
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1);
    expect(daysBetween('2026-02-27', '2026-03-01')).toBe(2);
  });

  it('grows the streak once per day and pauses it on a missed day', () => {
    const s = memory();
    expect(readDaily(s).streak).toBe(0);
    recordDaily(s, 10, '', '2026-11-20');
    recordDaily(s, 30, '', '2026-11-20');
    expect(readDaily(s)).toMatchObject({ streak: 1, played: 1, scores: { '2026-11-20': 30 } });
    recordDaily(s, 5, '', '2026-11-21');
    recordDaily(s, 5, '', '2026-11-24');
    expect(readDaily(s)).toMatchObject({ streak: 3, bestStreak: 3, played: 3 });
    expect(playedToday(s, '', '2026-11-24')).toBe(true);
    expect(playedToday(s, 'sprint', '2026-11-24')).toBe(false);
  });

  it('survives malformed storage and keeps only 30 scores', () => {
    const s = memory();
    s.set('daily', 'garbage');
    expect(readDaily(s).streak).toBe(0);
    for (let d = 1; d <= 35; d += 1) recordDaily(s, d, '', dailyKey(new Date(2026, 0, d)));
    expect(Object.keys(readDaily(s).scores).length).toBeLessThanOrEqual(30);
  });

});

describe('result line', () => {
  it('builds one brag-able line per game in both languages, with the game link', () => {
    const en = resultLine('block-drop', { score: 12340, day: '2026-11-24', streak: 5, zh: false });
    expect(en.text).toBe('Block Drop Daily 2026-11-24 · 12,340 · 5-day streak. Not one row was spared.');
    expect(en.url).toBe('https://games.integ.life/play/block-drop/');
    expect(en.copy).toBe(`${en.text} ${en.url}`);
    const zh = resultLine('tide-bell', { score: '9 步（最短 7）', day: '2026-11-24', streak: 2, zh: true, good: false });
    expect(zh.text).toBe('潮汐铃 每日挑战 2026-11-24 · 9 步（最短 7） · 连续 2 天。大海被我说服了，花了点时间。');
    // A first day shows no streak.
    expect(resultLine('arena', { score: 10, day: '2026-11-24', streak: 1, zh: false }).text).not.toContain('streak');
    for (const slug of Object.keys(RESULT_FLAVOURS) as ResultGame[]) {
      for (const zhOn of [false, true]) {
        const line = resultLine(slug, { score: 1, day: '2026-11-24', streak: 3, zh: zhOn });
        expect(line.url).toBe(`https://games.integ.life/play/${slug}/`);
        expect(line.text).toContain(zhOn ? '连续 3 天' : '3-day streak');
        expect(line.text.length).toBeLessThan(120);
      }
    }
  });

  it('shares through the share sheet, falls back to the clipboard, and copies nothing on cancel', async () => {
    const line = resultLine('merge-2048', { score: 2048, day: '2026-11-24', zh: false });
    const events: unknown[] = [];
    const track = (name: string, params: Record<string, number | string>) => void events.push([name, params]);
    const writes: string[] = [];
    const nav = globalThis.navigator as Navigator & { share?: unknown };
    const original = { share: Object.getOwnPropertyDescriptor(nav, 'share'), clipboard: Object.getOwnPropertyDescriptor(nav, 'clipboard') };
    Object.defineProperty(nav, 'clipboard', { configurable: true, value: { writeText: async (t: string) => void writes.push(t) } });
    try {
      Object.defineProperty(nav, 'share', { configurable: true, value: async () => { throw new DOMException('Cancelled', 'AbortError'); } });
      expect(await shareResult(line, track)).toBe('cancelled');
      expect(writes).toEqual([]);
      expect(events).toEqual([]);
      Object.defineProperty(nav, 'share', { configurable: true, value: async () => undefined });
      expect(await shareResult(line, track)).toBe('shared');
      Object.defineProperty(nav, 'share', { configurable: true, value: undefined });
      expect(await shareResult(line, track)).toBe('copied');
      expect(writes).toEqual([line.copy]);
      // the arcade's one share event (the shell's Share button sends the same name and params)
      const params = (method: string) => ({ method, content_type: 'result', item_id: 'merge-2048', source: 'result' });
      expect(events).toEqual([['share', params('native')], ['share', params('copy')]]);
      Object.defineProperty(nav, 'clipboard', { configurable: true, value: undefined });
      expect(await shareResult(line, track)).toBe('failed');
      expect(events[2]).toEqual(['share', params('manual')]);
    } finally {
      for (const [key, desc] of Object.entries(original)) {
        if (desc) Object.defineProperty(nav, key, desc); else delete (nav as unknown as Record<string, unknown>)[key];
      }
    }
  });
});

describe('room invite', () => {
  it('the shared invite line and the lobby tag say the same thing', async () => {
    expect(inviteHead('shove-pond', '4F2K', 1, true)).toBe('荷塘推推蛙 · 房间 4F2K · 1 人在等你');
    expect(inviteLine('shove-pond', '4F2K', 1, true)).toBe('荷塘推推蛙 · 房间 4F2K · 1 人在等你。池塘就差你这只蛙了：');
    expect(inviteLine('shove-pond', '4F2K', 2, false)).toBe('Shove Pond · Room 4F2K · 2 waiting for you. The pond is one frog short:');
    const host = document.createElement('div');
    let joins = 0;
    const tag = mountLobbyTag(host, { slug: 'shove-pond', code: '4F2K', waiting: 1, zh: true, join: async () => { joins += 1; return true; } });
    expect(tag.textContent).toContain(inviteHead('shove-pond', '4F2K', 1, true));
    tag.querySelector<HTMLButtonElement>('[data-lobby-join]')!.click();
    await Promise.resolve(); await Promise.resolve();
    expect(joins).toBe(1);
    expect(host.querySelector('[data-lobby-tag]')).toBeNull();
  });
});
