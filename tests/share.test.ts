import { describe, expect, it } from 'vitest';
import { attemptShare, copyLink, noStageShareSlugs, reportShare, roomCode, sharePayload, showsStageShare, stageSharePlace } from '../src/share';
import { catalog } from '../src/core/catalog';

const merge = { slug: 'merge-2048', title: 'Merge 2048' };

describe('the shell Share button', () => {
  it('shares the game page on the public site with the zh or en invite line', () => {
    expect(sharePayload(merge, { language: 'en-US' })).toEqual({ title: 'Merge 2048 · Integ Games', text: 'Merge 2048, free in the browser. One round with me?', url: 'https://games.integ.life/play/merge-2048/', kind: 'game' });
    expect(sharePayload(merge, { language: 'zh-CN' }).text).toBe('来玩 Merge 2048，浏览器里直接开，陪我来一局：');
    // every cabinet gets a link, and nothing from the address (utm, internal flags) rides along
    for (const game of catalog) expect(sharePayload(game, { search: '?utm_source=x&internal=1&room=ABCD' }).url).toMatch(new RegExp(`^https://games\\.integ\\.life/play/${game.slug}/(\\?room=ABCD)?$`));
  });

  it('shares the room invite link inside a Shove Pond room, and only there', () => {
    const pond = { slug: 'shove-pond', title: 'Shove Pond' };
    expect(sharePayload(pond, { search: '?room=abcd' })).toMatchObject({ url: 'https://games.integ.life/play/shove-pond/?room=ABCD', kind: 'room' });
    expect(sharePayload(pond, { search: '' })).toMatchObject({ url: 'https://games.integ.life/play/shove-pond/', kind: 'game' });
    expect(roomCode('shove-pond', '?room=AB1D')).toBeUndefined();
    expect(roomCode('shove-pond', '?room=ABCDE')).toBeUndefined();
    expect(roomCode('shove-pond', '?room=<b>')).toBeUndefined();
    expect(roomCode('merge-2048', '?room=ABCD')).toBeUndefined();
    expect(sharePayload(merge, { search: '?room=ABCD' })).toMatchObject({ url: 'https://games.integ.life/play/merge-2048/', kind: 'game' });
  });

  it('calls navigator.share before it yields, so the click keeps its user activation', async () => {
    const calls: ShareData[] = [];
    const pending = attemptShare(sharePayload(merge), { share: async (data) => { calls.push(data); } });
    expect(calls).toEqual([{ title: 'Merge 2048 · Integ Games', text: 'Merge 2048, free in the browser. One round with me?', url: 'https://games.integ.life/play/merge-2048/' }]);
    expect(await pending).toBe('native');
  });

  it('falls back to the clipboard, then to a manual link, and copies nothing when the sheet is cancelled', async () => {
    const data = sharePayload(merge);
    const copied: string[] = [];
    const clipboard = { writeText: async (text: string) => { copied.push(text); } };
    expect(await attemptShare(data, { share: async () => { throw new DOMException('Cancelled', 'AbortError'); }, clipboard })).toBe('cancelled');
    expect(copied).toEqual([]);
    expect(await attemptShare(data, { clipboard })).toBe('copy');
    expect(await attemptShare(data, { share: async () => { throw new DOMException('Blocked', 'NotAllowedError'); }, clipboard })).toBe('copy');
    expect(await attemptShare(data, { share: () => { throw new TypeError('bad data'); }, clipboard })).toBe('copy');
    expect(copied).toEqual([data.url, data.url, data.url]);
    expect(await attemptShare(data, {})).toBe('manual');
    expect(await attemptShare(data, { clipboard: { writeText: async () => { throw new Error('denied'); } } })).toBe('manual');
    expect(await copyLink(data.url, {})).toBe(false);
  });

  it('keeps the in-stage button off Plus Pals only', () => {
    expect([...noStageShareSlugs]).toEqual(['plus-pals']);
    expect(showsStageShare('plus-pals')).toBe(false);
    expect(showsStageShare(undefined)).toBe(false);
    expect(catalog.filter((game) => !showsStageShare(game.slug)).map((game) => game.slug)).toEqual(['plus-pals']);
  });

  it('sits under the × by default, and beside it only for the cabinets the sweep singled out', () => {
    expect(stageSharePlace('frost-glide')).toBe('under');
    expect(stageSharePlace(undefined)).toBe('under');
    expect(stageSharePlace('constructor')).toBe('under');
    const placed = (place: string) => catalog.filter((game) => stageSharePlace(game.slug) === place).map((game) => game.slug).sort();
    expect(placed('beside-all')).toEqual(['ashfall', 'tank-clash']);
    expect(placed('beside')).toEqual(['breakout', 'bubble', 'flap', 'invaders', 'pad-pals', 'snake', 'stack', 'tank-brawl-opus']);
    expect(placed('under')).toHaveLength(24);
  });

  it('reports one GA share event with enum values only, and only once analytics started', () => {
    const fake = { dataLayer: [] as unknown[] } as unknown as Window & { dataLayer: unknown[]; integAnalyticsStarted?: boolean };
    expect(reportShare('shove-pond', 'native', 'room', 'stage', fake)).toBe(false);
    fake.integAnalyticsStarted = true;
    expect(reportShare('shove-pond', 'native', 'room', 'stage', fake)).toBe(true);
    const args = Array.from(fake.dataLayer[0] as ArrayLike<unknown>);
    expect(args.slice(0, 2)).toEqual(['event', 'share']);
    expect(args[2]).toMatchObject({ method: 'native', content_type: 'room', item_id: 'shove-pond', source: 'stage', slug: 'shove-pond' });
    expect(JSON.stringify(args[2])).not.toMatch(/ABCD|room=/);
  });
});
