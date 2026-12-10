import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { catalog } from '../src/core/catalog';
import { categoryMusic, gameMusic, musicFor } from '../src/core/game-music';
import { CROSSFADE_S, DUCK_DOWN_TC, DUCK_LEVEL, DUCK_UP_TC, FADE_IN_S, FADE_OUT_S, LEAVE_GRACE_MS, MUSIC_GAIN, PAUSE_FADE_S, createMusic, type MusicOptions } from '../src/core/music';
import { MUSIC_DIR, MUSIC_TRACKS, isMusicTrackId, type MusicTrackId } from '../src/core/music-tracks';
import { ProgressStore } from '../src/core/progress-sync';
import { createShellServices, storageFor } from '../src/core/services';

/** The little of WebAudio the player uses. Every curve asked of a gain is recorded; nothing makes a sound. */
type Curve = ['cancel', number] | ['set', number, number] | ['ramp', number, number] | ['target', number, number, number];
function param(value: number) {
  const curves: Curve[] = [];
  return {
    value, curves,
    cancelScheduledValues(t: number) { curves.push(['cancel', t]); },
    setValueAtTime(v: number, t: number) { this.value = v; curves.push(['set', v, t]); },
    linearRampToValueAtTime(v: number, t: number) { this.value = v; curves.push(['ramp', v, t]); },
    setTargetAtTime(v: number, t: number, tc: number) { this.value = v; curves.push(['target', v, t, tc]); }
  };
}
function fakeAudio(state: AudioContextState = 'running') {
  const gains: { gain: ReturnType<typeof param>; to?: unknown }[] = [];
  const sources: { buffer: unknown; loop: boolean; loopStart: number; loopEnd: number; started?: [number, number]; stopped: boolean; gain?: ReturnType<typeof param> }[] = [];
  const ctx = {
    state, currentTime: 10, destination: { name: 'speakers' }, onstatechange: null as null | (() => void),
    resume: vi.fn(async () => { ctx.state = 'running'; ctx.onstatechange?.(); }),
    suspend: vi.fn(async () => { ctx.state = 'suspended'; ctx.onstatechange?.(); }),
    decodeAudioData: vi.fn(async (bytes: ArrayBuffer) => ({ duration: 200, bytes: bytes.byteLength })),
    createGain() { const node = { gain: param(1), to: undefined as unknown, connect(to: unknown) { node.to = to; }, disconnect: vi.fn() }; gains.push(node); return node; },
    createBufferSource() {
      const source = { buffer: null as unknown, loop: false, loopStart: 0, loopEnd: 0, started: undefined as [number, number] | undefined, stopped: false, gain: undefined as ReturnType<typeof param> | undefined,
        connect(to: { gain: ReturnType<typeof param> }) { source.gain = to.gain; }, disconnect: vi.fn(), start(when: number, offset: number) { source.started = [when, offset]; }, stop() { source.stopped = true; } };
      sources.push(source); return source;
    }
  };
  /** The player's two bus gains, in the order it makes them: output (volume), then the duck. */
  return { ctx, gains, sources, out: () => gains[0].gain, duck: () => gains[1].gain, createContext: vi.fn(() => ctx as unknown as AudioContext) };
}
const okFetch = () => vi.fn(async (_url: RequestInfo | URL) => new Response(new Uint8Array(64)));
const last = <T>(list: readonly T[]) => list[list.length - 1];
const shellStore = () => storageFor('shell');
function player(extra: Partial<MusicOptions> = {}, state: AudioContextState = 'running') {
  const audio = fakeAudio(state), fetch = okFetch();
  const music = createMusic({ storage: shellStore(), createContext: audio.createContext, fetch, baseUrl: '/', saveData: () => false, ...extra });
  return { audio, fetch: (extra.fetch ?? fetch) as ReturnType<typeof okFetch>, music };
}
const url = (id: MusicTrackId) => `/${MUSIC_DIR}/${MUSIC_TRACKS[id].file}?v=${MUSIC_TRACKS[id].version}`;
/** Let the fetch and decode promises run (no time passes). */
const loaded = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); localStorage.clear(); });

describe('music: which game gets which track', () => {
  it('gives every catalog game a known track or none', () => {
    expect(catalog.length).toBeGreaterThanOrEqual(34);
    for (const game of catalog) { const track = musicFor(game.slug); expect(track === 'none' || isMusicTrackId(track), game.slug).toBe(true); }
    for (const track of Object.values(categoryMusic)) expect(isMusicTrackId(track)).toBe(true);
  });
  it('overrides name real games only, and every track is used by a game', () => {
    for (const slug of Object.keys(gameMusic)) expect(catalog.some((game) => game.slug === slug), slug).toBe(true);
    expect(new Set(catalog.map((game) => musicFor(game.slug)).filter((track) => track !== 'none'))).toEqual(new Set(Object.keys(MUSIC_TRACKS)));
  });
  it('follows the category, except where a game is listed', () => {
    expect(musicFor('sudoku')).toBe('calm');
    expect(musicFor('block-drop')).toBe('bright');
    expect(musicFor('snake')).toBe('quick');
    expect(musicFor('invaders')).toBe('drive');
    expect(musicFor('plus-pals')).toBe('kids'); // a puzzle by category, but for a five-year-old with a voice over it
    expect(musicFor('pad-pals')).toBe('kids');
    expect(musicFor('shove-pond')).toBe('cosy');
    for (const own of ['midnight-kitchen', 'ant-raid', 'ashfall', 'pelican-bike', 'lantern-works', 'tide-bell']) expect(musicFor(own), own).toBe('none');
    expect(musicFor('no-such-game')).toBe('none');
  });
});

describe('music: the files', () => {
  const folder = join(process.cwd(), 'public', MUSIC_DIR);
  /** Length of an mp3 from its frame headers (MPEG-1 layer III: 1152 samples a frame). */
  function mp3Seconds(file: string): number {
    const data = readFileSync(file), rates = [44100, 48000, 32000], kbps = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
    let at = 0, frames = 0, rate = 44100;
    while (at + 4 <= data.length) {
      if (data[at] !== 0xff || (data[at + 1] & 0xfe) !== 0xfa) { at += 1; continue; }
      const bitrate = kbps[data[at + 2] >> 4], sampleRate = rates[(data[at + 2] >> 2) & 3];
      if (!bitrate || !sampleRate) { at += 1; continue; }
      rate = sampleRate; frames += 1;
      at += Math.floor(144000 * bitrate / sampleRate) + ((data[at + 2] >> 1) & 1);
    }
    return frames * 1152 / rate;
  }
  it('are exactly the manifest\'s, each as long as its line says, small, and with room round the loop', () => {
    expect(readdirSync(folder).sort()).toEqual(Object.values(MUSIC_TRACKS).map((track) => track.file).sort());
    for (const track of Object.values(MUSIC_TRACKS)) {
      const file = join(folder, track.file), seconds = mp3Seconds(file);
      expect(Math.abs(seconds - track.seconds), `${track.file}: ${seconds.toFixed(3)} s on disk`).toBeLessThan(0.12); // (the encoder's own padding)
      expect(statSync(file).size, track.file).toBeLessThanOrEqual(900 * 1024);
      const loop = track.loopEnd - track.loopStart;
      expect(loop, track.file).toBeGreaterThanOrEqual(60);
      expect(loop, track.file).toBeLessThanOrEqual(120);
      // the loop window keeps clear of both ends, so whatever a decoder trims or adds, it is inside the audio
      expect(track.loopStart, track.file).toBeGreaterThanOrEqual(0.3);
      expect(track.seconds - track.loopEnd, track.file).toBeGreaterThanOrEqual(0.3);
      // whole samples at 44.1 and 48 kHz: the loop is exact after the browser resamples
      expect(Math.abs(loop * 300 - Math.round(loop * 300)), track.file).toBeLessThan(1e-3);
      expect(track.mood.en).toMatch(/^[A-Za-z ]+$/); expect(track.mood.zh).toMatch(/^[一-鿿]+$/);
    }
  });
  it('are never precached by the service worker, and are kept once played', () => {
    const config = readFileSync(join(process.cwd(), 'vite.config.ts'), 'utf8');
    expect(/globPatterns: \[[^\]]*mp3/.test(config)).toBe(false);
    const rule = /urlPattern: (\/\\\/music.*?\/), handler: 'CacheFirst'/.exec(config);
    expect(rule).not.toBeNull();
    const pattern = new RegExp(rule![1].slice(1, -1));
    for (const id of Object.keys(MUSIC_TRACKS) as MusicTrackId[]) expect(pattern.test(`https://games.integ.life${url(id)}`), id).toBe(true);
    expect(pattern.test('https://games.integ.life/plus-pals-voice/en/n.1.mp3')).toBe(false);
  });
});

describe('music: a play session', () => {
  it('does nothing until a game starts: no context, no request', () => {
    const { audio, fetch, music } = player();
    expect(music.snapshot()).toMatchObject({ state: 'idle', track: null, wanted: null, gain: 0, requests: [], enabled: true, volume: 'low' });
    music.pause(); music.resume(); music.leave(); music.duck(500); music.setVolume('medium');
    expect(audio.createContext).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('fetches the one track the game needs, loops it inside the file and fades it in at the low volume', async () => {
    const { audio, fetch, music } = player();
    music.play('calm');
    expect(music.snapshot().state).toBe('loading');
    await loaded();
    expect(fetch.mock.calls.map((call) => String(call[0]))).toEqual([url('calm')]);
    expect(music.snapshot()).toMatchObject({ state: 'playing', track: 'calm', wanted: 'calm', gain: MUSIC_GAIN.low, requests: [url('calm')] });
    expect(MUSIC_GAIN.low).toBeLessThan(0.3); // the default is quiet
    const [source] = audio.sources;
    expect(source).toMatchObject({ loop: true, loopStart: MUSIC_TRACKS.calm.loopStart, loopEnd: MUSIC_TRACKS.calm.loopEnd, stopped: false });
    expect(source.started).toEqual([0, MUSIC_TRACKS.calm.loopStart + 0.5]); // from bar 1
    expect(last(source.gain!.curves)).toEqual(['ramp', 1, 10 + FADE_IN_S]);
    expect(FADE_IN_S).toBeCloseTo(1, 1);
    expect(audio.out().value).toBe(MUSIC_GAIN.low);
    expect(audio.out().curves.every((curve) => curve[0] !== 'ramp' || curve[1] <= MUSIC_GAIN.low)).toBe(true);
  });

  it('a file shorter than its manifest line loops whole instead of running off its end', async () => {
    const { audio, music } = player();
    audio.ctx.decodeAudioData = vi.fn(async () => ({ duration: 30, bytes: 1 }));
    music.play('calm');
    await loaded();
    expect(audio.sources[0]).toMatchObject({ loop: true, loopStart: 0, loopEnd: 0, started: [0, 0] });
  });

  it('pauses with the game (its own context only) and carries on from the same place', async () => {
    const { audio, fetch, music } = player();
    music.play('bright');
    await loaded();
    music.pause();
    expect(music.snapshot()).toMatchObject({ state: 'paused', track: 'bright', gain: 0 });
    expect(last(audio.out().curves)).toEqual(['ramp', 0, 10 + PAUSE_FADE_S]);
    expect(audio.ctx.suspend).not.toHaveBeenCalled(); // not before the short fade is over: no click
    await vi.advanceTimersByTimeAsync(PAUSE_FADE_S * 1000 + 100);
    expect(audio.ctx.suspend).toHaveBeenCalledTimes(1);
    expect(audio.ctx.state).toBe('suspended');
    music.resume();
    await loaded();
    expect(audio.ctx.resume).toHaveBeenCalled();
    expect(music.snapshot()).toMatchObject({ state: 'playing', track: 'bright', gain: MUSIC_GAIN.low });
    expect(audio.sources).toHaveLength(1); // the same source: not restarted
    expect(audio.sources[0].stopped).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('a pause that is taken back before the fade ends never suspends', async () => {
    const { audio, music } = player();
    music.play('bright');
    await loaded();
    music.pause(); music.resume();
    await vi.advanceTimersByTimeAsync(1000);
    expect(audio.ctx.suspend).not.toHaveBeenCalled();
    expect(music.snapshot().state).toBe('playing');
  });

  it('fades out when the game is left, then stops the source and rests the context', async () => {
    const { audio, music } = player();
    music.play('quick');
    await loaded();
    music.leave();
    expect(music.snapshot()).toMatchObject({ state: 'idle', wanted: null, gain: 0 });
    expect(audio.sources[0].stopped).toBe(false); // it holds a moment for the next game
    await vi.advanceTimersByTimeAsync(LEAVE_GRACE_MS + 10);
    expect(last(audio.sources[0].gain!.curves)).toEqual(['ramp', 0, 10 + FADE_OUT_S]);
    await vi.advanceTimersByTimeAsync(FADE_OUT_S * 1000 + 100);
    expect(audio.sources[0].stopped).toBe(true);
    expect(audio.ctx.suspend).toHaveBeenCalledTimes(1);
    expect(music.snapshot().track).toBeNull();
  });

  it('keeps playing, without a restart or a second request, when the next game uses the same track', async () => {
    const { audio, fetch, music } = player();
    music.play('calm');
    await loaded();
    music.leave();
    await vi.advanceTimersByTimeAsync(LEAVE_GRACE_MS / 2);
    music.play('calm');
    await vi.advanceTimersByTimeAsync(5000);
    expect(audio.sources).toHaveLength(1);
    expect(audio.sources[0].stopped).toBe(false);
    expect(audio.sources[0].gain!.curves.some((curve) => curve[0] === 'ramp' && curve[1] === 0)).toBe(false); // it never dipped
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(audio.ctx.suspend).not.toHaveBeenCalled();
    expect(music.snapshot()).toMatchObject({ state: 'playing', track: 'calm' });
  });

  it('comes back up when the same track is asked for while it is already fading out', async () => {
    const { audio, music } = player();
    music.play('calm');
    await loaded();
    music.leave();
    await vi.advanceTimersByTimeAsync(LEAVE_GRACE_MS + 200); // fading, not yet stopped: but the voice was let go
    music.play('calm');
    await loaded();
    expect(music.snapshot()).toMatchObject({ state: 'playing', track: 'calm' });
    expect(last(last(audio.sources).gain!.curves)![1]).toBe(1);
  });

  it('cross-fades when the next game uses another track', async () => {
    const { audio, fetch, music } = player();
    music.play('calm');
    await loaded();
    music.leave();
    music.play('drive');
    expect(audio.sources[0].stopped).toBe(false); // the old track plays on while the new one loads
    expect(music.snapshot()).toMatchObject({ state: 'loading', track: 'calm', wanted: 'drive' });
    await loaded();
    expect(fetch.mock.calls.map((call) => String(call[0]))).toEqual([url('calm'), url('drive')]);
    const [old, next] = audio.sources;
    expect(last(old.gain!.curves)).toEqual(['ramp', 0, 10 + CROSSFADE_S]);
    expect(last(next.gain!.curves)).toEqual(['ramp', 1, 10 + CROSSFADE_S]);
    expect(next).toMatchObject({ loopStart: MUSIC_TRACKS.drive.loopStart, loopEnd: MUSIC_TRACKS.drive.loopEnd });
    expect(music.snapshot()).toMatchObject({ state: 'playing', track: 'drive' });
    await vi.advanceTimersByTimeAsync(CROSSFADE_S * 1000 + 100);
    expect(old.stopped).toBe(true);
    expect(next.stopped).toBe(false);
    expect(audio.ctx.suspend).not.toHaveBeenCalled();
  });

  it('a game without music ends the last game\'s track and asks for nothing', async () => {
    const { audio, fetch, music } = player();
    music.play('calm');
    await loaded();
    music.leave();
    music.play('none');
    expect(music.snapshot()).toMatchObject({ state: 'idle', wanted: null });
    await vi.advanceTimersByTimeAsync(FADE_OUT_S * 1000 + 200);
    expect(audio.sources[0].stopped).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    const fresh = player();
    fresh.music.play('none');
    await loaded();
    expect(fresh.audio.createContext).not.toHaveBeenCalled();
    expect(fresh.fetch).not.toHaveBeenCalled();
  });

  it('a track that arrives after the player moved on is not started', async () => {
    const { audio, music } = player();
    music.play('calm');
    music.leave();
    music.play('none');
    await loaded();
    expect(audio.sources).toHaveLength(0);
    expect(music.snapshot().state).toBe('idle');
  });
});

describe('music: mute, the music switch and the volume', () => {
  it('the arcade mute silences the music too, and a muted arcade fetches nothing', async () => {
    const { audio, fetch, music } = player({ muted: true });
    music.play('calm');
    await loaded();
    expect(music.snapshot()).toMatchObject({ state: 'off', muted: true, gain: 0 });
    expect(fetch).not.toHaveBeenCalled();
    expect(audio.createContext).not.toHaveBeenCalled();
    music.setMuted(false);
    await loaded();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(music.snapshot().state).toBe('playing');
    music.setMuted(true);
    expect(music.snapshot()).toMatchObject({ state: 'off', gain: 0 });
    await vi.advanceTimersByTimeAsync(FADE_OUT_S * 1000 + 200);
    expect(audio.sources[0].stopped).toBe(true);
    expect(audio.ctx.suspend).toHaveBeenCalled();
  });

  it('music off stops it, is remembered on the device, and a later visit does not fetch', async () => {
    const { audio, music } = player();
    music.play('calm');
    await loaded();
    music.setEnabled(false);
    expect(music.enabled).toBe(false);
    expect(music.snapshot()).toMatchObject({ state: 'off', enabled: false, gain: 0 });
    expect(localStorage.getItem('integ-games:v1:shell:music')).toBe('false');
    await vi.advanceTimersByTimeAsync(FADE_OUT_S * 1000 + 200);
    expect(audio.sources[0].stopped).toBe(true);
    const visit = player();
    expect(visit.music.enabled).toBe(false);
    visit.music.play('calm');
    await loaded();
    expect(visit.fetch).not.toHaveBeenCalled();
    visit.music.setEnabled(true); // switched on inside a game: it starts
    await loaded();
    expect(visit.fetch).toHaveBeenCalledTimes(1);
    expect(visit.music.snapshot().state).toBe('playing');
    expect(localStorage.getItem('integ-games:v1:shell:music')).toBe('true');
  });

  it('the volume is low by default, changes at once and is remembered', async () => {
    const { audio, music } = player();
    expect(music.volume).toBe('low');
    music.play('calm');
    await loaded();
    music.setVolume('medium');
    expect(audio.out().value).toBe(MUSIC_GAIN.medium);
    expect(music.snapshot()).toMatchObject({ volume: 'medium', gain: MUSIC_GAIN.medium });
    expect(localStorage.getItem('integ-games:v1:shell:music-volume')).toBe('"medium"');
    expect(player().music.volume).toBe('medium');
    music.setVolume('loud' as never);
    expect(music.volume).toBe('medium');
    localStorage.setItem('integ-games:v1:shell:music-volume', '"deafening"');
    expect(player().music.volume).toBe('low');
    expect(MUSIC_GAIN.low).toBeLessThan(MUSIC_GAIN.medium); expect(MUSIC_GAIN.medium).toBeLessThan(MUSIC_GAIN.high); expect(MUSIC_GAIN.high).toBeLessThanOrEqual(1);
  });

  it('the two settings are device preferences: never stamped, listed or sent by progress sync', () => {
    const { music } = player();
    music.setEnabled(false); music.setVolume('high');
    storageFor('game:hop-probe').set('save', { stars: 1 });
    const store = new ProgressStore();
    store.stampExisting();
    expect(store.slugs()).toContain('hop-probe');
    expect(store.slugs().some((slug) => /shell|music/.test(slug))).toBe(false);
    const sent = JSON.stringify(store.slugs().map((slug) => store.localGame(slug)));
    expect(sent).toContain('stars'); // (the probe is in there, so the check below means something)
    expect(sent).not.toMatch(/music|\\"high\\"/);
    expect(Object.keys(localStorage).filter((key) => key.startsWith('integ-games:ps1:') && /shell|music/.test(key))).toEqual([]);
    expect(localStorage.getItem('integ-games:v1:shell:music')).toBe('false'); // and a full pass leaves them alone
    expect(localStorage.getItem('integ-games:v1:shell:music-volume')).toBe('"high"');
    storageFor('game:hop-probe').remove('save');
  });
});

describe('music: under a speaking voice', () => {
  it('drops to a third quickly, comes back slowly when the line is over, and a cut line releases it at once', async () => {
    const { audio, music } = player();
    music.play('kids');
    await loaded();
    music.duck(1500);
    expect(music.snapshot()).toMatchObject({ ducked: true, ducks: 1 });
    expect(last(audio.duck().curves)).toEqual(['target', DUCK_LEVEL, 10, DUCK_DOWN_TC]);
    expect(DUCK_LEVEL).toBeGreaterThan(0.25); expect(DUCK_LEVEL).toBeLessThan(0.4);
    expect(DUCK_DOWN_TC * 3).toBeCloseTo(0.15, 2); // three time constants: there in about 150 ms
    expect(DUCK_UP_TC * 3).toBeCloseTo(0.6, 2);
    await vi.advanceTimersByTimeAsync(1000);
    music.duck(1500); // the next line starts before the first is over: it stays down, on the new line's clock
    expect(audio.duck().curves.filter((curve) => curve[0] === 'target')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1400);
    expect(music.snapshot().ducked).toBe(true);
    await vi.advanceTimersByTimeAsync(200);
    expect(music.snapshot()).toMatchObject({ ducked: false, ducks: 2 });
    expect(last(audio.duck().curves)).toEqual(['target', 1, 10, DUCK_UP_TC]);
    music.duck(3000);
    music.duck(0);
    expect(music.snapshot().ducked).toBe(false);
    expect(last(audio.duck().curves)).toEqual(['target', 1, 10, DUCK_UP_TC]);
    expect(audio.out().value).toBe(MUSIC_GAIN.low); // the volume itself is not touched
  });

  it('reaches a game as services.music.duck', () => {
    const duck = vi.fn();
    const services = createShellServices({ music: { duck } }).createGameServices('plus-pals', { score() {}, complete() {} });
    services.music?.duck(900);
    expect(duck).toHaveBeenCalledWith(900);
    expect(createShellServices().createGameServices('mines', { score() {}, complete() {} }).music).toBeUndefined();
  });
});

describe('music: when it cannot play', () => {
  it('fetches nothing while the browser asks to save data, and says so', async () => {
    let saving = true;
    const { audio, fetch, music } = player({ saveData: () => saving });
    music.play('calm');
    await loaded();
    expect(music.snapshot()).toMatchObject({ state: 'off', saveData: true, gain: 0 });
    expect(music.saveData).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    expect(audio.createContext).not.toHaveBeenCalled();
    saving = false;
    music.leave(); music.play('calm');
    await loaded();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('reads the Save-Data hint from navigator.connection by default', () => {
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    expect(createMusic({ storage: shellStore(), createContext: () => null }).saveData).toBe(true);
    vi.stubGlobal('navigator', {});
    expect(createMusic({ storage: shellStore(), createContext: () => null }).saveData).toBe(false);
    vi.unstubAllGlobals();
  });

  it.each([
    ['offline', vi.fn(async () => { throw new TypeError('offline'); })],
    ['a 404', vi.fn(async () => new Response('', { status: 404 }))]
  ])('stays silent when the file cannot be fetched (%s), and the next game tries again', async (_name, broken) => {
    const { audio, music } = player({ fetch: broken as unknown as typeof fetch });
    music.play('calm');
    await loaded();
    expect(music.snapshot()).toMatchObject({ state: 'failed', track: null, wanted: 'calm' });
    expect(audio.sources).toHaveLength(0);
    music.pause(); music.resume(); // resuming the game tries once more
    await loaded();
    expect(broken).toHaveBeenCalledTimes(2);
    music.leave();
    music.play('calm');
    await loaded();
    expect(broken).toHaveBeenCalledTimes(3);
  });

  it('a failed cross-fade does not leave the last game\'s track on', async () => {
    const audio = fakeAudio();
    const fetch = vi.fn(async (address: RequestInfo | URL) => (String(address).includes('drive') ? new Response('', { status: 503 }) : new Response(new Uint8Array(64))));
    const music = createMusic({ storage: shellStore(), createContext: audio.createContext, fetch: fetch as unknown as typeof globalThis.fetch, baseUrl: '/', saveData: () => false });
    music.play('calm');
    await loaded();
    music.leave(); music.play('drive');
    await loaded();
    expect(music.snapshot()).toMatchObject({ state: 'failed', track: null });
    await vi.advanceTimersByTimeAsync(FADE_OUT_S * 1000 + 200);
    expect(audio.sources[0].stopped).toBe(true);
  });

  it('bytes that do not decode, or a browser without WebAudio, end in silence', async () => {
    const { audio, music } = player();
    audio.ctx.decodeAudioData = vi.fn(async () => { throw new Error('not audio'); });
    music.play('calm');
    await loaded();
    expect(music.snapshot().state).toBe('failed');
    const none = createMusic({ storage: shellStore(), createContext: () => null, fetch: okFetch(), saveData: () => false });
    none.play('calm'); none.pause(); none.resume(); none.duck(300); none.unlock(); none.leave();
    expect(none.snapshot().track).toBeNull();
  });

  it('a context the browser has not started yet is started by the next tap, also after an interruption', async () => {
    const { audio, music } = player({}, 'suspended');
    audio.ctx.resume = vi.fn(async () => undefined); // the browser refuses for now
    music.play('calm');
    await loaded();
    expect(music.snapshot()).toMatchObject({ state: 'blocked', track: 'calm' });
    audio.ctx.resume = vi.fn(async () => { audio.ctx.state = 'running'; audio.ctx.onstatechange?.(); });
    window.dispatchEvent(new Event('pointerdown'));
    await loaded();
    expect(music.snapshot().state).toBe('playing');
    // iOS takes the audio away (a call, Siri): the state changes under the player
    audio.ctx.state = 'interrupted' as AudioContextState; audio.ctx.onstatechange?.();
    expect(music.snapshot().state).toBe('blocked');
    window.dispatchEvent(new Event('touchend'));
    await loaded();
    expect(music.snapshot().state).toBe('playing');
    expect(audio.sources).toHaveLength(1);
    // while the game is paused a tap does not start it
    music.pause();
    await vi.advanceTimersByTimeAsync(500);
    const calls = audio.ctx.resume.mock.calls.length;
    window.dispatchEvent(new Event('pointerdown'));
    expect(audio.ctx.resume.mock.calls.length).toBe(calls);
    music.leave();
  });

  it('unlock() inside the starting tap wakes the context, unless music would not play anyway', () => {
    const { audio, music } = player({}, 'suspended');
    music.unlock();
    expect(audio.ctx.resume).toHaveBeenCalledTimes(1);
    const off = player({ muted: true }, 'suspended');
    off.music.unlock();
    expect(off.audio.createContext).not.toHaveBeenCalled();
    music.leave();
  });

  it('tells listeners about changes', async () => {
    const { music } = player();
    const heard: string[] = [];
    const stop = music.onChange(() => heard.push(music.snapshot().state));
    music.play('calm');
    await loaded();
    music.pause();
    expect(heard).toContain('loading'); expect(heard).toContain('playing'); expect(last(heard)).toBe('paused');
    stop();
    const count = heard.length;
    music.resume();
    expect(heard).toHaveLength(count);
  });
});
