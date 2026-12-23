import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameServices } from '../src/core/game-types';
import { createAudio } from '../src/games/plus-pals/audio';
import { LEVELS } from '../src/games/plus-pals/levels';
import { applyMove, initialState, legalMoves } from '../src/games/plus-pals/rules';
import type { Lang, Puzzle, State } from '../src/games/plus-pals/types';
import { VOICE_CLIPS, VOICE_DIR, createClipVoice, keysForPuzzle, keysForState } from '../src/games/plus-pals/voice-clips';
import { LANGS, REACTIONS, REACTION_KEYS, keyForText, numberKey, numberText, numberWord, reactionClipKeys, splitKey, splitText, spokenText, sumKey, sumText, teachKey, voiceLines } from '../src/games/plus-pals/voice-lines';
import { rng } from './plus-pals-helpers';

const FOLDER = join(process.cwd(), 'public', VOICE_DIR);
const LOCK = JSON.parse(readFileSync(join(process.cwd(), 'scripts/plus-pals-voice.lock.json'), 'utf8')) as { clips: Record<string, { text: string; ms: number; bytes: number }> };

describe('plus pals voice: the line inventory', () => {
  it('spells numbers out so the reading is never left to the speech model', () => {
    expect([1, 2, 10, 11, 12, 19, 20].map(n => numberWord(n, 'zh'))).toEqual(['一', '二', '十', '十一', '十二', '十九', '二十']);
    expect([1, 2, 12, 20].map(n => numberWord(n, 'en'))).toEqual(['one', 'two', 'twelve', 'twenty']);
    expect(sumText(3, 2, 'zh')).toBe('三加二等于五。');
    expect(sumText(3, 2, 'en')).toBe('Three plus two is five.');
    expect(sumText(2, 10, 'zh')).toBe('二加十等于十二。');
    expect(sumText(12, 8, 'zh')).toBe('十二加八等于二十。');
    expect(splitText(5, 2, 'zh')).toBe('五分成二和三。');
    expect(splitText(5, 2, 'en')).toBe('Five is two and three.');
    expect(numberText(7, 'zh')).toBe('七！');
    expect(spokenText('三只团子！哪两只合起来是 3？', 'zh')).toBe('三只团子！哪两只合起来是三？');
    expect(spokenText('Three pals! Which two make 3?', 'en')).toBe('Three pals! Which two make three?');
  });

  it.each(LANGS)('%s has 190 sums in both orders, 190 cuts, 1–20, every reaction and every teach line', lang => {
    const lines = voiceLines(lang, LEVELS);
    const count = (kind: string) => lines.filter(l => l.kind === kind).length;
    expect(count('sum')).toBe(190);
    expect(count('split')).toBe(190);
    expect(count('number')).toBe(20);
    expect(count('reaction')).toBe(REACTION_KEYS.reduce((n, key) => n + REACTIONS[key][lang].length, 0));
    expect(count('teach')).toBe(LEVELS.filter(l => l.teach).length);
    expect(new Set(lines.map(l => l.key)).size).toBe(lines.length);
    for (const line of lines) { expect(line.text, line.key).not.toMatch(/\d/); expect(line.key).toMatch(/^[A-Za-z0-9.-]+$/); }
    // Chinese numbers are cut out of two counted rows (see countingLine); everything else is recorded as it is.
    const cut = lines.filter(l => l.from);
    expect(cut.map(l => l.key)).toEqual(lang === 'zh' ? lines.filter(l => l.kind === 'number').map(l => l.key) : []);
    expect(new Set(cut.map(l => l.from!.text))).toEqual(new Set(lang === 'zh' ? ['一，二，三，四，五，六，七，八，九，十，十一。', '十一，十二，十三，十四，十五，十六，十七，十八，十九，二十，二十一。'] : []));
    for (const line of cut) expect(line.from!.text.split('，')[line.from!.index]).toBe(line.text);
    for (const key of REACTION_KEYS) { expect(REACTIONS[key][lang].length).toBeGreaterThanOrEqual(2); expect(REACTIONS[key].zh.length).toBe(REACTIONS[key].en.length); }
  });
});

describe('plus pals voice: keyForText', () => {
  it('finds the clip for the lines the board and the shell already say as text', () => {
    expect(keyForText('3 加 2 等于 5', 'zh')).toBe('sum.3.2');
    expect(keyForText('3 plus 2 is 5', 'en')).toBe('sum.3.2');
    expect(keyForText('5 分成 2 和 3', 'zh')).toBe('split.5.2');
    expect(keyForText('5 is 2 and 3', 'en')).toBe('split.5.2');
    expect(keyForText('12', 'zh')).toBe('n.12');
    expect(keyForText('太多啦', 'zh')).toBe('tooMany');
    expect(keyForText('太少啦', 'zh')).toBe('tooFew');
    expect(keyForText('Too many!', 'en')).toBe('tooMany');
    expect(keyForText('Too few!', 'en')).toBe('tooFew');
    for (const level of LEVELS) if (level.teach) for (const lang of LANGS) expect(keyForText(level.teach[lang], lang, LEVELS)).toBe(teachKey(level.id));
  });
  it('gives nothing for a line that was never recorded', () => {
    expect(keyForText('3 plus 2 is 6', 'en')).toBeUndefined();
    expect(keyForText('21', 'en')).toBeUndefined();
    expect(keyForText('30 plus 2 is 32', 'en')).toBeUndefined();
    expect(keyForText('Hello there', 'en', LEVELS)).toBeUndefined();
    expect(keyForText('', 'zh', LEVELS)).toBeUndefined();
  });
});

describe('plus pals voice: the recorded clips', () => {
  it.each(LANGS)('%s: every line has a clip in the manifest and on disk, recorded from the text the game has now', lang => {
    const lines = voiceLines(lang, LEVELS), ms = VOICE_CLIPS[lang].ms;
    expect(Object.keys(ms).sort()).toEqual(lines.map(l => l.key).sort());
    for (let a = 1; a < 20; a += 1) for (let b = 1; a + b <= 20; b += 1) expect(ms[sumKey(a, b)], sumKey(a, b)).toBeGreaterThan(300);
    for (let n = 1; n <= 20; n += 1) expect(ms[numberKey(n)], numberKey(n)).toBeGreaterThan(300);
    for (const key of reactionClipKeys()) expect(ms[key], key).toBeGreaterThan(300);
    for (const level of LEVELS) if (level.teach) expect(ms[teachKey(level.id)], level.id).toBeGreaterThan(800);
    let bytes = 0;
    for (const line of lines) {
      const file = join(FOLDER, lang, `${line.key}.mp3`), lock = LOCK.clips[`${lang}/${line.key}`];
      expect(existsSync(file), file).toBe(true);
      const size = statSync(file).size;
      expect(size, file).toBeGreaterThan(1500);
      expect(size, file).toBeLessThan(60_000);
      // A teach line edited in levels.ts (or any other line) must be recorded again: `node scripts/plus-pals-voice.mjs all`.
      expect(lock?.text, `${lang}/${line.key} was recorded from other words`).toBe(line.text);
      expect(lock.ms).toBe(ms[line.key]);
      bytes += size;
    }
    expect(readdirSync(join(FOLDER, lang)).length).toBe(lines.length);
    expect(VOICE_CLIPS[lang].bytes).toBe(bytes);
    expect(VOICE_CLIPS[lang].version).toMatch(/^[0-9a-f]{8}$/);
  });
});

const puzzle = (cols: number, rows: number, pieces: [value: number, cell: number][], monsters: number[], cap: number, extra: Partial<Puzzle> = {}): Puzzle =>
  ({ cols, rows, pieces: pieces.map(([value, cell]) => ({ value, cell })), monsters, cap, adjacency: false, scissors: 0, ...extra });

/** Every sentence the real rules can make the board say from a puzzle (all positions, feeds included). */
function spokenByRules(p: Puzzle): Set<string> {
  const said = new Set<string>();
  const id = (s: State) => `${s.pieces.map(q => `${q.cell}:${q.value}`).sort().join(',')}|${s.monsters.map(m => m.fed).join()}|${s.scissors}`;
  let frontier = [initialState(p)];
  const seen = new Set(frontier.map(id));
  while (frontier.length) {
    const next: State[] = [];
    for (const s of frontier) for (const move of legalMoves(s)) {
      const value = (pieceId: number) => s.pieces.find(q => q.id === pieceId)!.value;
      if (move.t === 'merge') said.add(sumKey(value(move.b), value(move.a)));
      if (move.t === 'split') said.add(splitKey(value(move.piece), move.left));
      const result = applyMove(s, move);
      if (result.ok && !seen.has(id(result.state))) { seen.add(id(result.state)); next.push(result.state); }
    }
    frontier = next;
  }
  return said;
}
const sentences = (keys: string[]) => keys.filter(key => !key.startsWith('n.'));

describe('plus pals voice: keysForPuzzle', () => {
  it('lists both orders of the one sum in level 1-1, after the number the monster wants', () => {
    expect(keysForPuzzle(LEVELS[0])).toEqual(['n.3', 'sum.2.1', 'sum.1.2']);
  });
  it('follows chains, honours the cap, and puts the nearest sentences first', () => {
    expect(sentences(keysForPuzzle(puzzle(3, 1, [[3, 0], [4, 2]], [7], 5)))).toEqual([]);
    const keys = sentences(keysForPuzzle(puzzle(3, 1, [[1, 0], [2, 1], [3, 2]], [6], 10)));
    expect(new Set(keys)).toEqual(new Set(['sum.1.2', 'sum.2.1', 'sum.1.3', 'sum.3.1', 'sum.2.3', 'sum.3.2', 'sum.3.3', 'sum.4.2', 'sum.2.4', 'sum.5.1', 'sum.1.5']));
    expect(keys.indexOf('sum.3.3')).toBeGreaterThan(keys.indexOf('sum.2.3'));
  });
  it('only pairs neighbours when the puzzle says so', () => {
    const row = puzzle(4, 1, [[3, 0], [7, 2], [3, 3]], [10], 10, { adjacency: true });
    expect(new Set(sentences(keysForPuzzle(row)))).toEqual(new Set(['sum.7.3', 'sum.3.7']));
    expect(sentences(keysForPuzzle({ ...row, adjacency: false }))).toContain('sum.3.3');
  });
  it('adds what the scissors can say', () => {
    const keys = keysForPuzzle(puzzle(3, 2, [[10, 1]], [5, 5], 20, { scissors: 1 }));
    const want = ['n.5'];
    for (let left = 1; left <= 9; left += 1) want.push(splitKey(10, left), sumKey(left, 10 - left));
    expect(new Set(keys)).toEqual(new Set(want));
  });
  it('keeps to the limit, numbers first', () => {
    const keys = keysForPuzzle(LEVELS[LEVELS.length - 1], 12);
    expect(keys.length).toBe(12);
    expect(keys.slice(0, 3).every(key => key.startsWith('n.'))).toBe(true);
  });
  it('matches the rules exactly on every campaign level without scissors', () => {
    for (const level of LEVELS.filter(l => l.scissors === 0 && !l.rain)) {
      expect(new Set(sentences(keysForPuzzle(level, 10_000))), level.id).toEqual(spokenByRules(level));
    }
  });
  it('never misses a sentence on a level with scissors or rain (random play)', () => {
    const random = rng(20261209);
    for (const level of LEVELS.filter(l => l.scissors > 0 || l.rain)) {
      const listed = new Set(keysForPuzzle(level, 10_000));
      for (let game = 0; game < 60; game += 1) {
        let s = initialState(level);
        for (let step = 0; step < 12; step += 1) {
          const moves = legalMoves(s);
          if (!moves.length) break;
          const move = moves[Math.floor(random() * moves.length)];
          const value = (pieceId: number) => s.pieces.find(q => q.id === pieceId)!.value;
          if (move.t === 'merge') expect(listed.has(sumKey(value(move.b), value(move.a))), `${level.id} ${sumKey(value(move.b), value(move.a))}`).toBe(true);
          if (move.t === 'split') expect(listed.has(splitKey(value(move.piece), move.left)), level.id).toBe(true);
          const result = applyMove(s, move);
          if (result.ok) s = result.state;
        }
      }
    }
  });
  it('puts what the next move can say first, merges before cuts', () => {
    const level = LEVELS[LEVELS.length - 1], state = initialState(level);
    const next = new Set<string>(), cuts = new Set<string>();
    for (const move of legalMoves(state)) {
      const value = (pieceId: number) => state.pieces.find(q => q.id === pieceId)!.value;
      if (move.t === 'merge') next.add(sumKey(value(move.b), value(move.a)));
      if (move.t === 'split') cuts.add(splitKey(value(move.piece), move.left));
    }
    const keys = sentences(keysForPuzzle(level, 10_000));
    expect(new Set(keys.slice(0, next.size))).toEqual(next);
    expect(new Set(keys.slice(next.size, next.size + cuts.size))).toEqual(cuts);
  });
  it('keysForState looks ahead from where the game stands', () => {
    const level = puzzle(3, 2, [[1, 0], [2, 1], [4, 2], [5, 5]], [6], 10);
    let state = initialState(level);
    expect(keysForState(state, 10_000)).toEqual(keysForPuzzle(level, 10_000));
    const merge = legalMoves(state).find(m => m.t === 'merge')!;
    const result = applyMove(state, merge);
    if (result.ok) state = result.state;
    const keys = keysForState(state);
    expect(keys.length).toBeLessThanOrEqual(24);
    for (const move of legalMoves(state)) if (move.t === 'merge') {
      const value = (pieceId: number) => state.pieces.find(q => q.id === pieceId)!.value;
      expect(keys).toContain(sumKey(value(move.b), value(move.a)));
    }
    const fed = { ...state, monsters: state.monsters.map(m => ({ ...m, fed: true })) };
    expect(keysForState(fed).some(key => key.startsWith('n.'))).toBe(false);
  });
  it('every key it returns has a clip, and a level preloads little', () => {
    for (const level of LEVELS) {
      const keys = keysForPuzzle(level);
      expect(keys.length, level.id).toBeLessThanOrEqual(40);
      for (const lang of LANGS) for (const key of keys) expect(VOICE_CLIPS[lang].ms[key], `${level.id} ${key}`).toBeGreaterThan(0);
    }
  });
});

/** The little of WebAudio the voice uses, recording what was started and stopped. */
function fakeAudio(state: AudioContextState = 'running') {
  const started: { buffer: unknown; stopped: boolean; end(): void }[] = [];
  const ctx = {
    state, currentTime: 0, destination: {},
    resume: vi.fn(async () => { ctx.state = 'running'; }),
    close: vi.fn(async () => undefined),
    decodeAudioData: vi.fn(async (bytes: ArrayBuffer) => ({ bytes: bytes.byteLength })),
    createGain: () => ({ gain: { value: 1, cancelScheduledValues: vi.fn(), setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() }),
    createBufferSource: () => {
      const source = { buffer: null as unknown, onended: null as null | (() => void), connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(() => { started.push(record); }), stop: vi.fn(() => { record.stopped = true; }) };
      const record = { get buffer() { return source.buffer; }, stopped: false, end: () => source.onended?.() };
      return source;
    }
  };
  return { ctx, started, createContext: () => ctx as unknown as AudioContext };
}
const okFetch = () => vi.fn(async (_url: RequestInfo | URL) => new Response(new Uint8Array(64)));
const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise(done => setTimeout(done, 0)); };

describe('plus pals voice: playback', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('preloads only the active language, with the version in the URL, and then speaks at once', async () => {
    const audio = fakeAudio(), fetch = okFetch();
    const voice = createClipVoice('zh', { createContext: audio.createContext, fetch, baseUrl: '/arcade/' });
    await voice.preload(['sum.3.2', 'n.5', 'sum.3.2', 'no.such.line']);
    expect(fetch.mock.calls.map(c => String(c[0])).sort()).toEqual([`/arcade/${VOICE_DIR}/zh/n.5.mp3?v=${VOICE_CLIPS.zh.version}`, `/arcade/${VOICE_DIR}/zh/sum.3.2.mp3?v=${VOICE_CLIPS.zh.version}`]);
    expect(voice.sayMerge(3, 2)).toBe(true);
    expect(audio.started.length).toBe(1); // no waiting: the clip was ready
    expect(fetch).toHaveBeenCalledTimes(2);
    voice.setLang('en');
    expect(voice.lang).toBe('en');
    expect(voice.sayNumber(5)).toBe(true);
    await settle();
    expect(String(fetch.mock.calls[2][0])).toBe(`/arcade/${VOICE_DIR}/en/n.5.mp3?v=${VOICE_CLIPS.en.version}`);
    expect(audio.started.length).toBe(2);
  });

  it('a new line cuts the one before it, and stop() silences', async () => {
    const audio = fakeAudio();
    const voice = createClipVoice('en', { createContext: audio.createContext, fetch: okFetch() });
    await voice.preload(['sum.1.1', 'n.2']);
    voice.sayMerge(1, 1);
    voice.sayNumber(2);
    expect(audio.started.map(s => s.stopped)).toEqual([true, false]);
    voice.stop();
    expect(audio.started[1].stopped).toBe(true);
  });

  it('tells when a clip really sounds and for how long, and when it is cut, so the arcade music can step back', async () => {
    const audio = fakeAudio(), heard: number[] = [];
    audio.ctx.decodeAudioData = vi.fn(async (bytes: ArrayBuffer) => ({ bytes: bytes.byteLength, duration: 1.5 }));
    const voice = createClipVoice('en', { createContext: audio.createContext, fetch: okFetch(), onSound: ms => heard.push(ms) });
    await voice.preload(['sum.1.1', 'n.2']);
    expect(heard).toEqual([]); // fetching is not speaking
    voice.sayMerge(1, 1);
    expect(heard).toEqual([1500]);
    voice.sayNumber(2); // cuts the first: released, then the new line
    expect(heard).toEqual([1500, 0, 1500]);
    audio.started[1].end(); // a line that ends by itself needs no call: the duck was timed
    expect(heard).toEqual([1500, 0, 1500]);
    voice.sayNumber(2);
    voice.stop();
    expect(heard).toEqual([1500, 0, 1500, 1500, 0]);
    const muted = createClipVoice('en', { createContext: audio.createContext, fetch: okFetch(), muted: () => true, onSound: ms => heard.push(ms) });
    muted.sayNumber(2);
    await settle();
    expect(heard).toHaveLength(5); // a muted arcade says nothing, so nothing ducks
  });

  it('a line asked for before its clip arrived is said when it does, unless a newer line or stop() came first', async () => {
    const audio = fakeAudio();
    const voice = createClipVoice('en', { createContext: audio.createContext, fetch: okFetch() });
    expect(voice.sayMerge(4, 4)).toBe(true);
    expect(audio.started.length).toBe(0);
    await settle();
    expect(audio.started.length).toBe(1);
    voice.sayMerge(5, 5);
    voice.stop();
    await settle();
    expect(audio.started.length).toBe(1);
  });

  it('can let a line wait for the one that is playing', async () => {
    const audio = fakeAudio();
    const voice = createClipVoice('zh', { createContext: audio.createContext, fetch: okFetch(), random: () => 0 });
    await voice.preload(['sum.6.4', 'madeTen.1']);
    voice.sayMerge(6, 4);
    expect(voice.say('madeTen', { queue: true })).toBe(true);
    expect(audio.started.length).toBe(1);
    audio.started[0].end();
    expect(audio.started.length).toBe(2);
    expect(audio.started[0].stopped).toBe(false);
  });

  it('a waiting line also waits for a sentence that is still being fetched, and goes at once when that one never comes', async () => {
    const audio = fakeAudio();
    const said: string[] = [];
    const voice = createClipVoice('en', { createContext: audio.createContext, fetch: okFetch(), random: () => 0, onSay: line => said.push(`${line.lang}/${line.key}:${line.ready}`) });
    await voice.preload(['yum.1']);
    expect(voice.speaking).toBeNull();
    voice.sayMerge(6, 4); // not preloaded: on its way
    expect(voice.speaking).toBe('sum.6.4');
    voice.say('yum', { queue: true });
    expect(audio.started.length).toBe(0);
    await settle();
    expect(audio.started.length).toBe(1); // the sentence, not the reaction
    expect(voice.speaking).toBe('sum.6.4');
    audio.started[0].end();
    expect(audio.started.length).toBe(2);
    expect(voice.speaking).toBe('yum.1');
    audio.started[1].end();
    expect(voice.speaking).toBeNull();
    expect(said).toEqual(['en/sum.6.4:false', 'en/yum.1:true']); // in the order they sound, each once

    const broken = createClipVoice('en', { createContext: audio.createContext, fetch: vi.fn(async (url: RequestInfo | URL) => (String(url).includes('sum.') ? new Response('', { status: 404 }) : new Response(new Uint8Array(64)))), random: () => 0 });
    await broken.preload(['yum.1']);
    broken.sayMerge(1, 1);
    broken.say('yum', { queue: true });
    await settle();
    expect(audio.started.length).toBe(3);
    expect(broken.speaking).toBe('yum.1');
    broken.stop();
    expect(broken.speaking).toBeNull();
  });

  it('in the game a reaction never talks over a sum sentence, a sentence cuts anything, and a reaction cuts a reaction', async () => {
    const audio = fakeAudio();
    vi.stubGlobal('AudioContext', function AudioContext() { return audio.ctx; });
    vi.stubGlobal('fetch', okFetch());
    const speak = vi.fn();
    vi.stubGlobal('speechSynthesis', { speak, cancel: speak, getVoices: speak });
    const game = createAudio({ sound: { muted: false, setMuted: vi.fn(), stop: vi.fn(), play: vi.fn() } } as unknown as GameServices);
    game.preload(['sum.3.2', 'sum.5.5', ...reactionClipKeys(['yum', 'madeTen', 'wellDone', 'tooMany'])], 'en');
    await settle(); await settle();
    game.sayMerge(3, 2, 'en');
    game.react('yum', 'en'); // not queued by the caller: the sentence still wins
    expect(audio.started.map(s => s.stopped)).toEqual([false]);
    audio.started[0].end();
    expect(audio.started.map(s => s.stopped)).toEqual([false, false]);
    game.react('tooMany', 'en'); // a reaction over a reaction: at once
    expect(audio.started.map(s => s.stopped)).toEqual([false, true, false]);
    game.react('wellDone', 'en', true); // queued: waits even for a reaction
    expect(audio.started.length).toBe(3);
    game.sayMerge(5, 5, 'en'); // a sentence cuts the reaction and drops the line that waited
    expect(audio.started.map(s => s.stopped)).toEqual([false, true, true, false]);
    game.react('madeTen', 'en', true);
    game.react('wellDone', 'en', true); // only one line waits: the newest
    audio.started[3].end();
    expect(audio.started.length).toBe(5);
    audio.started[4].end();
    expect(audio.started.length).toBe(5);
    game.stop();
    expect(speak).not.toHaveBeenCalled();
  });

  it('stays silent when muted or switched off, and fetches nothing while off', async () => {
    const audio = fakeAudio(), fetch = okFetch();
    let muted = true;
    const voice = createClipVoice('en', { createContext: audio.createContext, fetch, muted: () => muted });
    await voice.preload(['n.1']);
    expect(voice.sayNumber(1)).toBe(false);
    expect(audio.started.length).toBe(0);
    muted = false;
    expect(voice.sayNumber(1)).toBe(true);
    expect(audio.started.length).toBe(1);
    voice.setEnabled(false);
    expect(audio.started[0].stopped).toBe(true);
    await voice.preload(['n.2']);
    expect(voice.sayNumber(2)).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('never throws for a missing clip, a failed download, bad audio or no WebAudio, and does not turn to the robot voice', async () => {
    const speak = vi.fn(), cancel = vi.fn();
    vi.stubGlobal('speechSynthesis', { speak, cancel });
    vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(public text: string) {} });
    const audio = fakeAudio();
    const offline = createClipVoice('zh', { createContext: audio.createContext, fetch: vi.fn(async () => { throw new TypeError('offline'); }) });
    expect(offline.say('sum.99.1')).toBe(false);
    expect(offline.say('nonsense')).toBe(false);
    expect(offline.has('sum.99.1')).toBe(false);
    expect(offline.duration('sum.99.1')).toBe(0);
    await expect(offline.preload(['sum.1.1', 'sum.99.1'])).resolves.toBeUndefined();
    expect(() => offline.sayMerge(1, 1)).not.toThrow();
    await settle();
    const notFound = createClipVoice('zh', { createContext: audio.createContext, fetch: vi.fn(async () => new Response('', { status: 404 })) });
    notFound.sayMerge(1, 1);
    const broken = fakeAudio();
    broken.ctx.decodeAudioData.mockRejectedValue(new Error('bad mp3'));
    createClipVoice('zh', { createContext: broken.createContext, fetch: okFetch() }).sayMerge(1, 1);
    const none = createClipVoice('zh', { createContext: () => null, fetch: okFetch() });
    expect(none.sayMerge(1, 1)).toBe(false);
    await expect(none.preload(['sum.1.1'])).resolves.toBeUndefined();
    expect(() => createClipVoice('en').say('yum')).not.toThrow(); // jsdom: no WebAudio at all
    await settle();
    expect(audio.started.length + broken.started.length).toBe(0);
    expect(speak).not.toHaveBeenCalled();
    for (const voice of [offline, notFound, none]) expect(() => { voice.stop(); voice.unlock(); voice.dispose(); voice.say('yum'); }).not.toThrow();
  });

  it('picks a reaction recording, never the same one twice running', async () => {
    const audio = fakeAudio(), fetch = okFetch();
    const voice = createClipVoice('zh', { createContext: audio.createContext, fetch, random: () => 0 });
    expect(voice.has('tooMany')).toBe(true);
    voice.say('tooMany'); await settle();
    voice.say('tooMany'); await settle();
    voice.say('tooMany.3'); await settle();
    expect(fetch.mock.calls.map(c => String(c[0]).match(/tooMany\.\d/)?.[0])).toEqual(['tooMany.1', 'tooMany.2', 'tooMany.3']);
  });

  it('does not blurt a line out later when the sound was still locked (iOS before the first tap)', async () => {
    const audio = fakeAudio('suspended');
    audio.ctx.resume.mockImplementation(async () => undefined); // stays locked
    const voice = createClipVoice('en', { createContext: audio.createContext, fetch: okFetch() });
    await voice.preload(['n.3']);
    voice.sayNumber(3);
    await settle();
    expect(audio.started.length).toBe(0);
    audio.ctx.resume.mockImplementation(async () => { audio.ctx.state = 'running'; });
    window.dispatchEvent(new Event('pointerdown'));
    await settle();
    expect(audio.started.length).toBe(0); // the old line is gone
    voice.sayNumber(3);
    expect(audio.started.length).toBe(1);
    voice.dispose();
  });

  it('knows the languages it was recorded in', () => {
    expect(Object.keys(VOICE_CLIPS).sort()).toEqual([...LANGS].sort() as Lang[]);
  });
});
