// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoomListener } from '../src/games/_shared/rooms';

/** A stand-in for the relay: `createRoom` / `joinRoom` answer what the test queued, and the test plays the room's status. */
const relay = vi.hoisted(() => ({ next: [] as unknown[], rooms: [] as { code: string; closed: boolean; listener?: unknown }[] }));
vi.mock('../src/games/_shared/rooms', () => {
  const room = (code: string) => {
    const r = {
      code, seat: 0, token: 't', log: [], online: new Set([0]), status: 'live', closed: false, listener: undefined as unknown,
      on(listener: unknown) { r.listener = listener; return () => { r.listener = undefined; }; },
      connect() {}, close() { r.closed = true; }, serverNow: () => 0, open: async () => {}, seal: async () => {}, send: async () => {}, emote: async () => {}
    };
    relay.rooms.push(r);
    return r;
  };
  const answer = (code: string) => { const reply = relay.next.shift() ?? 'ok'; return reply === 'ok' ? room(code) : reply; };
  return {
    relayAvailable: async () => true,
    createRoom: async () => answer('WXYZ'),
    joinRoom: async (code: string) => answer(code)
  };
});

import { inviteLine, shareInvite } from '../src/games/_shared/invite';
import { roomCode, sharePayload } from '../src/share';
import { createOnline, forgetRoomInAddress } from '../src/games/shove-pond/net';

const address = () => `${location.pathname}${location.search}${location.hash}`;
const online = () => createOnline({
  t: (key) => key, name: () => 'Moss', onState() {}, onStart() {}, onSeats() {}, onOpen() {}, onReveal() {}, onReady() {}, onPresence() {},
  onEmote() {}, onGone() {}, onLobby() {}, isBusy: () => false, currentState: () => null
});
/** What the arcade's Share button would send from this address. */
const shellShares = () => sharePayload({ slug: 'shove-pond', title: 'Shove Pond' }, { search: location.search });

describe('Shove Pond: the address says which room the player is in', () => {
  beforeEach(() => { relay.next = []; relay.rooms = []; history.replaceState(null, '', '/play/shove-pond/'); });

  it('takes only ?room= out, keeps the other parameters and the hash, and only for the room that was left', () => {
    history.replaceState({ kept: 1 }, '', '/play/shove-pond/?utm_source=chat&room=abcd&lang=zh#top');
    forgetRoomInAddress('WXYZ');
    expect(address()).toBe('/play/shove-pond/?utm_source=chat&room=abcd&lang=zh#top');
    forgetRoomInAddress('ABCD');
    expect(address()).toBe('/play/shove-pond/?utm_source=chat&lang=zh#top');
    expect(history.state).toEqual({ kept: 1 });
    forgetRoomInAddress('ABCD');
    expect(address()).toBe('/play/shove-pond/?utm_source=chat&lang=zh#top');
  });

  it('creating a room writes it, leaving takes it out, and the shell stops sharing a room link', async () => {
    const link = online();
    expect(await link.create()).toBe(true);
    expect(location.search).toBe('?room=WXYZ');
    expect(shellShares()).toMatchObject({ kind: 'room', url: 'https://games.integ.life/play/shove-pond/?room=WXYZ' });
    link.leave();
    expect(relay.rooms[0].closed).toBe(true);
    expect(address()).toBe('/play/shove-pond/');
    expect(shellShares()).toMatchObject({ kind: 'game', url: 'https://games.integ.life/play/shove-pond/' });
  });

  it('a room that ends (status gone) takes itself out of the address', async () => {
    history.replaceState(null, '', '/play/shove-pond/?from=chat&room=abcd#top');
    const link = online();
    expect(await link.join('ABCD')).toBe('ok');
    expect(address()).toBe('/play/shove-pond/?from=chat&room=ABCD#top');
    (relay.rooms[0].listener as RoomListener).status?.('gone');
    expect(link.code).toBe('');
    expect(address()).toBe('/play/shove-pond/?from=chat#top');
  });

  it('an invitee who has not joined keeps the invite in the address, also when the game leaves "no room"', () => {
    history.replaceState(null, '', '/play/shove-pond/?room=abcd');
    const link = online();
    link.leave(); // startScenario / startLocalMatch do this on the way into solo play
    expect(location.search).toBe('?room=abcd');
    expect(roomCode('shove-pond', location.search)).toBe('ABCD');
  });

  it('joining from the invite keeps the room; a join that finds no such room takes it out; a full or unreachable room stays', async () => {
    history.replaceState(null, '', '/play/shove-pond/?room=abcd');
    const link = online();
    relay.next = ['full', 'down', 'limit', 'ok'];
    expect(await link.join('ABCD')).toBe('full');
    expect(await link.join('ABCD')).toBe('down');
    expect(await link.join('ABCD')).toBe('limit');
    expect(location.search).toBe('?room=abcd');
    expect(await link.join('ABCD')).toBe('ok');
    expect(location.search).toBe('?room=ABCD');

    history.replaceState(null, '', '/play/shove-pond/?room=abcd&lang=zh');
    const late = online();
    relay.next = ['missing'];
    expect(await late.join('ABCD')).toBe('missing');
    expect(address()).toBe('/play/shove-pond/?lang=zh');
  });

  it('a failed join to another room leaves the room the player is in alone, and moving rooms follows the new one', async () => {
    const link = online();
    await link.create();
    relay.next = ['missing', 'ok'];
    expect(await link.join('QQQQ')).toBe('missing');
    expect(location.search).toBe('?room=WXYZ');
    expect(await link.join('KLMN')).toBe('ok');
    expect(relay.rooms[0].closed).toBe(true);
    expect(location.search).toBe('?room=KLMN');
  });

  it('tearing the game down closes the room and leaves the address alone (a reload rejoins the seat)', async () => {
    const link = online();
    await link.create();
    link.dispose();
    expect(relay.rooms[0].closed).toBe(true);
    expect(location.search).toBe('?room=WXYZ');
  });
});

describe("Shove Pond: the room card's invite button reports the arcade's share event", () => {
  const nav = globalThis.navigator as Navigator & { share?: unknown };
  const original = { share: Object.getOwnPropertyDescriptor(nav, 'share'), clipboard: Object.getOwnPropertyDescriptor(nav, 'clipboard') };
  const set = (key: 'share' | 'clipboard', value: unknown) => Object.defineProperty(nav, key, { configurable: true, value });
  afterEach(() => {
    for (const [key, desc] of Object.entries(original)) {
      if (desc) Object.defineProperty(nav, key, desc); else delete (nav as unknown as Record<string, unknown>)[key];
    }
  });

  const url = 'https://games.integ.life/play/shove-pond/?room=ABCD';
  const invite = { title: 'Shove Pond', text: inviteLine('shove-pond', 'ABCD', 1, false), url };
  const params = (method: string) => ({ method, content_type: 'room', item_id: 'shove-pond', source: 'invite' });

  it('native, copy and manual each send one event; a cancelled sheet sends and copies nothing; the room code never goes', async () => {
    const events: [string, Record<string, number | string>][] = [];
    const track = (name: string, p: Record<string, number | string>) => void events.push([name, p]);
    const writes: string[] = [], sheets: ShareData[] = [];
    set('clipboard', { writeText: async (text: string) => void writes.push(text) });

    set('share', async () => { throw new DOMException('Cancelled', 'AbortError'); });
    expect(await shareInvite('shove-pond', invite, track)).toBe('cancelled');
    expect(events).toEqual([]);
    expect(writes).toEqual([]);

    set('share', async (data: ShareData) => void sheets.push(data));
    expect(await shareInvite('shove-pond', invite, track)).toBe('shared');
    expect(sheets).toEqual([invite]);
    expect(writes).toEqual([]);

    set('share', undefined);
    expect(await shareInvite('shove-pond', invite, track)).toBe('copied');
    expect(writes).toEqual([`${invite.text} ${url}`]);

    set('clipboard', undefined);
    expect(await shareInvite('shove-pond', invite, track)).toBe('failed');

    expect(events).toEqual([['share', params('native')], ['share', params('copy')], ['share', params('manual')]]);
    expect(JSON.stringify(events)).not.toMatch(/ABCD|room=/i);
  });

  it('a share sheet that fails for another reason falls back to the clipboard and reports copy', async () => {
    const events: unknown[] = [];
    set('share', async () => { throw new Error('NotAllowedError'); });
    set('clipboard', { writeText: async () => undefined });
    expect(await shareInvite('shove-pond', invite, (name, p) => void events.push([name, p]))).toBe('copied');
    expect(events).toEqual([['share', params('copy')]]);
  });

  it('opens the share sheet before it first yields, so the click keeps its user activation', () => {
    const share = vi.fn(async () => undefined);
    set('share', share);
    void shareInvite('shove-pond', invite);
    expect(share).toHaveBeenCalledTimes(1);
  });
});
