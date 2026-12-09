#!/usr/bin/env node
/**
 * Records every spoken Plus Pals line (src/games/plus-pals/voice-lines.ts) with one ElevenLabs voice into
 * public/plus-pals-voice/<lang>/<key>.mp3 and writes src/games/plus-pals/voice-manifest.ts.
 *
 * The ElevenLabs key never reaches this machine or this repo: requests go through the LLM gateway, which holds it
 * (and which only lets a project use the voices listed for it). Only the lines themselves are sent.
 *   ssh -fN -L 8111:127.0.0.1:8111 pi            once; or LLM_GATEWAY=http://<gateway host>:8111/v1, which is faster
 *
 *   node scripts/plus-pals-voice.mjs plan        lines, characters, cost, what is already recorded
 *   node scripts/plus-pals-voice.mjs cast        four test lines with every candidate voice -> <work>/casting
 *   node scripts/plus-pals-voice.mjs all         generate -> process -> qa -> fix (re-record what QA flags) -> manifest
 *   node scripts/plus-pals-voice.mjs all --voice <voiceId>            the same with another voice (both languages)
 *   node scripts/plus-pals-voice.mjs all --voice-zh <id> --voice-en <id>
 * Single steps: generate | process | qa | fix | manifest. Options: --lang zh,en  --only sum.3.  --no-stt  --yes
 *
 * generate  one request per line with fixed settings and seed; raw answers are cached in <work>/raw by
 *           text + language + voice + model + settings + seed, so a re-run only fetches what changed
 * process   ffmpeg: cut to the speech (40 ms head, 120 ms tail), one speech level for every clip, mono 24 kHz mp3
 * qa        every shipped clip: length against its text, silence, clipping, level, head and tail, pauses, and a
 *           speech-to-text round trip (the numbers of a sum must come back exactly) -> <work>/qa/report.md
 * fix       gives a flagged line the next seed (scripts/plus-pals-voice.takes.json, kept in the repo) and repeats
 *
 * <work> is $PLUS_PALS_VOICE_WORK or /tmp/agent-tasks/plus-pals/voice. Needs ffmpeg on the PATH (or $FFMPEG).
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WORK = process.env.PLUS_PALS_VOICE_WORK ?? '/tmp/agent-tasks/plus-pals/voice';
const GATEWAY = process.env.LLM_GATEWAY ?? 'http://127.0.0.1:8111/v1';
const GATEWAY_PROJECT = process.env.LLM_GATEWAY_PROJECT ?? 'local';
const FFMPEG = process.env.FFMPEG ?? 'ffmpeg';
const OUT = join(ROOT, 'public/plus-pals-voice');
const LOCK = join(ROOT, 'scripts/plus-pals-voice.lock.json');
const TAKES = join(ROOT, 'scripts/plus-pals-voice.takes.json');
const MANIFEST = join(ROOT, 'src/games/plus-pals/voice-manifest.ts');

/** The cast voice (see <work>/casting/index.md for how it was chosen). `--voice` overrides it for one run. */
const VOICE = { zh: 'bhJUNIXWQQ94l8eI2VUf', en: 'bhJUNIXWQQ94l8eI2VUf' };
/** Voices tried at casting. Names as the gateway knows them, or voice ids. */
const CANDIDATES = [
  { name: 'Amy', id: 'bhJUNIXWQQ94l8eI2VUf', note: 'Mandarin native (Beijing), young female, "friendly, young and natural"; English verified' },
  { name: 'Lin', id: 'I23uc91tu5zY2PA1tKEN', note: 'Mandarin native (standard), young female, "gentle educational storyteller"; Chinese only verified' },
  { name: 'Qing', id: '5ZLkf46acXLkRYeRYnqr', note: 'Mandarin native (standard), young male, "warm bedtime storyteller"; English verified' },
  { name: 'Jessica', id: 'cgSgspJ2msm6clMCkdW9', note: 'American English native, young female, "playful, bright, warm"; Chinese verified' },
  { name: 'Sally', id: 'jkUnCsbErmJrcbWk1Hmh', note: 'British English native, young female, "youthful children\'s storyteller"; Chinese verified' }
];
const CAST_LINES = { zh: ['三加二等于五。', '太多啦！'], en: ['Three plus two is five.', 'Too many!'] };

const MODEL = 'elevenlabs/eleven_v4';
const USD_PER_1K_CHARS = 0.08;
const USD_PER_STT_MINUTE = 0.0045;
/** Fixed for every clip so the tone does not wander: fairly stable, no style exaggeration, a little slower than normal. */
const SETTINGS = { stability: 0.6, similarity_boost: 0.8, style: 0, use_speaker_boost: true, speed: 0.9 };
const SEED = 20261209;
/** What ElevenLabs is asked for. Opus at 64 kbit/s is transparent for one voice and six times smaller to fetch than PCM. */
const RAW_FORMAT = 'opus_48000_64';
const RATE = 24000; // everything is measured, cut and shipped at 24 kHz mono
const HEAD_S = 0.04, TAIL_S = 0.12;
const TARGET_RMS_DB = -20, PEAK_CEILING_DB = -1.5;
const MP3_ARGS = ['-c:a', 'libmp3lame', '-b:a', '48k', '-ar', String(RATE), '-ac', '1', '-map_metadata', '-1', '-id3v2_version', '0', '-write_xing', '1'];
const MAX_TAKES = 4;

const args = process.argv.slice(2);
const command = args[0] && !args[0].startsWith('--') ? args[0] : 'plan';
const opt = name => { const i = args.indexOf(`--${name}`); return i < 0 ? undefined : args[i + 1]; };
const flag = name => args.includes(`--${name}`);
const langs = (opt('lang') ?? 'zh,en').split(',');
const voices = { zh: opt('voice-zh') ?? opt('voice') ?? VOICE.zh, en: opt('voice-en') ?? opt('voice') ?? VOICE.en };
const sha = (data, n = 40) => createHash('sha1').update(data).digest('hex').slice(0, n);
const readJson = (file, fallback) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback);
const sleep = ms => new Promise(done => setTimeout(done, ms));
for (const dir of ['raw', 'stt', 'qa', 'casting']) mkdirSync(join(WORK, dir), { recursive: true });

/** The game's own TypeScript (line inventory, levels) is loaded through Vite, as the tests load it. */
async function loadGame() {
  const { createServer } = await import('vite');
  const server = await createServer({ root: ROOT, configFile: false, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
  try {
    const lines = await server.ssrLoadModule('/src/games/plus-pals/voice-lines.ts');
    const { LEVELS } = await server.ssrLoadModule('/src/games/plus-pals/levels.ts');
    return { lines, levels: LEVELS.map(l => ({ id: l.id, teach: l.teach })) };
  } finally { await server.close(); }
}

// ---------------------------------------------------------------- gateway

const headers = task => ({ 'X-Integ-Project': GATEWAY_PROJECT, 'X-Integ-Environment': 'dev', 'X-Integ-Task-Type': task });

async function withRetry(what, run) {
  for (let attempt = 1; ; attempt += 1) {
    try { return await run(); } catch (error) {
      if (error.fatal || attempt >= 5) throw error;
      console.warn(`  retry ${attempt} ${what}: ${error.message}`);
      await sleep(1500 * 2 ** (attempt - 1));
    }
  }
}

/** One recording, as ElevenLabs sends it. Only the line itself, the voice id and the settings leave this machine. */
function speak(text, lang, voice, seed) {
  return withRetry(`tts "${text}"`, async () => {
    const response = await fetch(`${GATEWAY}/audio/speech`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers('tts') },
      body: JSON.stringify({ model: MODEL, voice, input: text, response_format: RAW_FORMAT, language_code: lang, voice_settings: SETTINGS, seed })
    });
    if (!response.ok) {
      const error = new Error(`speech ${response.status}: ${(await response.text()).slice(0, 300)}`);
      error.fatal = response.status < 500 && response.status !== 429 && response.status !== 408;
      throw error;
    }
    const audio = Buffer.from(await response.arrayBuffer());
    if (audio.length < 800) throw new Error(`speech answer too short (${audio.length} bytes)`);
    return audio;
  });
}

function transcribe(file, lang) {
  const cached = join(WORK, 'stt', `${sha(readFileSync(file))}.${lang}.json`);
  if (existsSync(cached)) return Promise.resolve(readJson(cached).text);
  return withRetry(`stt ${file}`, async () => {
    const form = new FormData();
    form.set('model', 'default-transcribe');
    form.set('language', lang);
    form.set('file', new Blob([readFileSync(file)], { type: 'audio/mpeg' }), 'clip.mp3');
    const response = await fetch(`${GATEWAY}/audio/transcriptions`, { method: 'POST', headers: headers('transcribe'), body: form });
    if (!response.ok) {
      const error = new Error(`transcription ${response.status}: ${(await response.text()).slice(0, 300)}`);
      error.fatal = response.status < 500 && response.status !== 429 && response.status !== 408;
      throw error;
    }
    const text = (await response.json()).text ?? '';
    writeFileSync(cached, JSON.stringify({ text }));
    return text;
  });
}

async function pool(items, size, work) {
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next]; next += 1;
      await work(item);
      done += 1;
      if (done % 25 === 0 || done === items.length) console.log(`  ${done}/${items.length}`);
    }
  }));
}

// ---------------------------------------------------------------- audio measurements

const toSamples = pcm => new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.length / 2));
const db = x => (x > 0 ? 20 * Math.log10(x) : -120);
const round = (x, d = 1) => Math.round(x * 10 ** d) / 10 ** d;

/** Where the speech starts and ends, how loud it is, whether it clips, and roughly how high the voice is. */
function measure(samples) {
  const win = Math.round(RATE * 0.01), count = Math.floor(samples.length / win);
  const level = new Float64Array(count);
  let peak = 0, clipped = 0;
  for (let w = 0; w < count; w += 1) {
    let sum = 0;
    for (let i = w * win; i < (w + 1) * win; i += 1) { const v = samples[i] / 32768; sum += v * v; const a = Math.abs(v); if (a > peak) peak = a; if (a >= 0.999) clipped += 1; }
    level[w] = db(Math.sqrt(sum / win));
  }
  const loudest = count ? Math.max(...level) : -120;
  const edge = Math.max(-52, loudest - 38);
  let first = -1, last = -1;
  for (let w = 0; w < count - 1; w += 1) if (level[w] > edge && level[w + 1] > edge) { first = w; break; }
  for (let w = count - 1; w > 0; w -= 1) if (level[w] > edge && level[w - 1] > edge) { last = w; break; }
  // Speech level: the RMS of the windows within 25 dB of the loudest one, so pauses do not count.
  let sum = 0, n = 0, longestGap = 0, gap = 0;
  for (let w = Math.max(first, 0); w <= last; w += 1) {
    if (level[w] > loudest - 25) { sum += 10 ** (level[w] / 10); n += 1; }
    if (level[w] <= edge) { gap += 1; longestGap = Math.max(longestGap, gap); } else gap = 0;
  }
  return {
    seconds: samples.length / RATE, start: first < 0 ? 0 : (first * win) / RATE, end: last < 0 ? 0 : ((last + 1) * win) / RATE,
    speech: first < 0 ? 0 : ((last + 1 - first) * win) / RATE, silent: first < 0 || loudest < -45,
    peakDb: db(peak), rmsDb: n ? 10 * Math.log10(sum / n) : -120, clipped, longestGap: (longestGap * win) / RATE
  };
}

/** Median pitch of the voiced parts (autocorrelation, 80–450 Hz). Only a rough guide to how bright a voice is. */
function pitchOf(samples) {
  const frame = Math.round(RATE * 0.04), hop = Math.round(RATE * 0.02), lo = Math.floor(RATE / 450), hi = Math.ceil(RATE / 80), found = [];
  for (let at = 0; at + frame + hi < samples.length; at += hop) {
    let energy = 0;
    for (let i = 0; i < frame; i += 1) energy += samples[at + i] ** 2;
    if (Math.sqrt(energy / frame) < 700) continue;
    let best = 0, bestLag = 0;
    for (let lag = lo; lag <= hi; lag += 1) {
      let c = 0, e = 0;
      for (let i = 0; i < frame; i += 1) { c += samples[at + i] * samples[at + i + lag]; e += samples[at + i + lag] ** 2; }
      const r = c / Math.sqrt(energy * e + 1);
      if (r > best) { best = r; bestLag = lag; }
    }
    if (best > 0.6) found.push(RATE / bestLag);
  }
  found.sort((a, b) => a - b);
  return found.length ? Math.round(found[Math.floor(found.length / 2)]) : 0;
}

function ffmpeg(argv, input) {
  const run = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...argv], { input, maxBuffer: 1 << 28 });
  if (run.status !== 0) throw new Error(`ffmpeg failed: ${run.stderr?.toString().slice(0, 400)}`);
  return run.stdout;
}
const silentPcm = () => Buffer.alloc(RATE); // half a second of nothing: QA flags it and the line is recorded again

/** The stretches of sound in a recording, split wherever it is quiet for 60 ms or more. In seconds. */
function soundsIn(samples) {
  const win = Math.round(RATE * 0.01), count = Math.floor(samples.length / win), level = [];
  for (let w = 0; w < count; w += 1) { let sum = 0; for (let i = w * win; i < (w + 1) * win; i += 1) sum += (samples[i] / 32768) ** 2; level.push(db(Math.sqrt(sum / win))); }
  const edge = Math.max(-52, Math.max(...level) - 38), out = [];
  let from = -1;
  for (let w = 0; w <= count; w += 1) {
    const on = w < count && level[w] > edge;
    if (on && from < 0) from = w;
    if (!on && from >= 0) { const last = out.at(-1); if (last && from - last[1] < 6) last[1] = w; else out.push([from, w]); from = -1; }
  }
  return out.filter(([a, b]) => b - a >= 5).map(([a, b]) => [a * win / RATE, b * win / RATE]);
}
/** Item `index` of a counted row ("一，二，三，…"), with the quiet around it; null when the row did not come out as `count` items. */
function cutItem(pcm, index, count) {
  const sounds = soundsIn(toSamples(pcm));
  if (sounds.length !== count) return null;
  const [start, end] = sounds[index];
  const from = Math.max(index ? (sounds[index - 1][1] + start) / 2 : 0, start - 0.1), to = Math.min(index + 1 < count ? (end + sounds[index + 1][0]) / 2 : pcm.length / 2 / RATE, end + 0.2);
  return pcm.subarray(Math.floor(from * RATE) * 2, Math.floor(to * RATE) * 2);
}
/** Any audio file as 24 kHz mono 16-bit PCM. */
const pcmOf = file => Buffer.from(ffmpeg(['-i', file, '-f', 's16le', '-ar', String(RATE), '-ac', '1', '-']));
const decode = file => toSamples(pcmOf(file));

/**
 * Raw PCM -> the shipped clip: cut to the speech with a 40 ms head and a 120 ms tail, bring the speech to one level
 * (never past the peak ceiling), a gentle fade on both ends so a cut never clicks, mono 24 kHz 48 kbit/s mp3.
 */
function processClip(pcm, file) {
  const m = measure(toSamples(pcm));
  const from = Math.max(0, m.start - HEAD_S), to = Math.min(m.seconds, m.end + TAIL_S);
  const head = HEAD_S - (m.start - from), tail = TAIL_S - (to - m.end);
  const gain = m.silent ? 0 : Math.min(TARGET_RMS_DB - m.rmsDb, PEAK_CEILING_DB - m.peakDb);
  const length = to - from + head + tail;
  const filters = [
    `atrim=start=${from.toFixed(4)}:end=${to.toFixed(4)}`, 'asetpts=PTS-STARTPTS', 'highpass=f=60', `volume=${gain.toFixed(2)}dB`,
    ...(head > 0.001 ? [`adelay=${Math.round(head * 1000)}:all=1`] : []), ...(tail > 0.001 ? [`apad=pad_dur=${tail.toFixed(3)}`] : []),
    'afade=t=in:d=0.01', `afade=t=out:st=${Math.max(0, length - 0.08).toFixed(3)}:d=0.08`
  ];
  mkdirSync(dirname(file), { recursive: true });
  ffmpeg(['-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', '-', '-af', filters.join(','), ...MP3_ARGS, file], pcm);
  return { gain: round(gain, 2), raw: m };
}

// ---------------------------------------------------------------- comparing a transcript with the line

const ZH_DIGITS = { 零: 0, 〇: 0, 一: 1, 壹: 1, 幺: 1, 二: 2, 两: 2, 兩: 2, 贰: 2, 三: 3, 叁: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const EN_NUMBERS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20 };
/** Transcripts sometimes come back in traditional characters; these are the ones our lines can produce. */
const TRADITIONAL = Object.fromEntries(['來来', '這这', '個个', '數数', '還还', '夠够', '點点', '們们', '試试', '隻只', '團团', '餵喂', '給给', '獸兽', '變变', '圓圆', '緊紧', '現现', '開开', '準准', '備备', '預预', '嗎吗', '嗚呜', '贏赢', '厲厉', '兩两', '餓饿', '飽饱', '經经', '離离', '遠远', '湊凑', '麼么', '對对', '齊齐', '嘩哗', '請请', '邊边', '過过', '會会', '後后', '裡里', '裏里', '於于', '說说', '説说', '滿满', '顆颗', '個个', '歲岁', '塊块', '雙双', '應应', '該该', '時时', '間间', '見见', '壞坏', '樣样', '錯错', '嚐尝', '嘗尝', '髮发', '發发', '隨随', '題题', '數数', '學学', '習习', '歡欢', '東东', '長长', '緊紧', '啟启', '動动', '剛刚', '惡恶', '獎奖', '勵励', '級级', '課课', '難难', '簡简', '單单', '幫帮', '氣气', '樂乐', '愛爱', '親亲', '寶宝', '貝贝', '聽听', '讓让', '從从', '進进', '萬万', '與与', '為为'].map(pair => [...pair]));
const simplify = text => [...text].map(c => TRADITIONAL[c] ?? c).join('');

/** Every number a transcript mentions, in order: digits, Chinese numerals up to 99, English number words. */
function numbersIn(text, lang) {
  const out = [];
  if (lang === 'zh') {
    for (const [token] of simplify(text).matchAll(/\d+|[零〇一壹幺二两贰三叁四五六七八九十]+/g)) {
      if (/^\d+$/.test(token)) { out.push(Number(token)); continue; }
      if (!token.includes('十')) { for (const c of token) out.push(ZH_DIGITS[c]); continue; }
      const [tens, ones] = token.split('十');
      out.push((tens ? ZH_DIGITS[tens.at(-1)] : 1) * 10 + (ones ? ZH_DIGITS[ones[0]] : 0));
    }
    return out;
  }
  for (const [token] of text.toLowerCase().matchAll(/\d+|[a-z]+/g)) {
    if (/^\d+$/.test(token)) out.push(Number(token));
    else if (token in EN_NUMBERS) out.push(EN_NUMBERS[token]);
  }
  return out;
}
const plain = (text, lang) => (lang === 'zh' ? simplify(text).replace(/[^\p{Script=Han}0-9]/gu, '') : text.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim());
function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = row[0]; row[0] = i;
    for (let j = 1; j <= b.length; j += 1) { const keep = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1)); diagonal = keep; }
  }
  return row[b.length];
}

/** '' when the transcript says the line; otherwise why not. Number lines must give exactly the line's numbers. */
function heardWrong(line, heard, lang) {
  if (line.kind === 'reaction' || line.kind === 'teach') {
    const want = plain(line.text, lang), got = plain(heard, lang);
    const off = distance([...want], [...got]) / Math.max(1, [...want].length);
    return off <= (line.kind === 'teach' ? 0.2 : 0.34) ? '' : `heard "${heard}"`;
  }
  const want = numbersIn(line.text, lang), got = numbersIn(heard, lang);
  if (want.join() !== got.join()) return `heard "${heard}" (numbers ${got.join(' ') || 'none'}, want ${want.join(' ')})`;
  if (line.kind !== 'number') {
    const words = lang === 'zh' ? (line.kind === 'sum' ? /加|\+/ : /分/) : (line.kind === 'sum' ? /plus|\+/i : /\band\b|&/i);
    if (!words.test(heard)) return `heard "${heard}" (the joining word is missing)`;
  }
  return '';
}

// ---------------------------------------------------------------- the job list

const units = (text, lang) => (lang === 'zh' ? [...text].filter(c => /\p{Script=Han}/u.test(c)).length : text.replace(/[^a-z]/gi, '').length / 3);
const rawFile = job => join(WORK, 'raw', `${job.hash}.audio`);
const clipFile = job => join(OUT, job.lang, `${job.key}.mp3`);

async function jobs() {
  const game = await loadGame();
  const takes = readJson(TAKES, {});
  const only = opt('only');
  const out = [];
  for (const lang of langs) {
    for (const line of game.lines.voiceLines(lang, game.levels)) {
      if (only && !line.key.startsWith(only)) continue;
      // A line cut out of a longer recording shares that recording, and its take number, with the others cut from it.
      const voice = voices[lang], id = `${lang}/${line.key}`, recorded = line.from?.text ?? line.text;
      const takeId = line.from ? `${lang}/@${line.from.text}` : id, take = takes[voice]?.[takeId] ?? 1;
      const seed = SEED + (take - 1) * 7919;
      out.push({ ...line, lang, id, voice, take, takeId, seed, recorded, hash: sha(JSON.stringify([recorded, lang, voice, MODEL, SETTINGS, seed])) });
    }
  }
  return out;
}
/** One per recording: the lines cut from one recording are fetched together. */
const recordings = list => [...new Map(list.map(job => [job.hash, job])).values()];
const characters = list => recordings(list).reduce((sum, job) => sum + [...job.recorded].length, 0);
const usd = chars => (chars / 1000) * USD_PER_1K_CHARS;

async function plan() {
  const all = await jobs();
  console.log(`voice zh ${voices.zh}, en ${voices.en}; model ${MODEL}; settings ${JSON.stringify(SETTINGS)}; seed ${SEED}`);
  for (const lang of langs) {
    const mine = all.filter(job => job.lang === lang);
    const kinds = [...new Set(mine.map(job => job.kind))].map(kind => { const k = mine.filter(job => job.kind === kind); return `${kind} ${k.length} (${characters(k)} chars)`; });
    console.log(`${lang}: ${mine.length} lines, ${characters(mine)} characters: ${kinds.join(', ')}`);
  }
  const missing = recordings(all.filter(job => !existsSync(rawFile(job))));
  console.log(`total ${all.length} lines, ${characters(all)} characters, about ${usd(characters(all)).toFixed(2)} USD at ${USD_PER_1K_CHARS} USD per 1000 characters`);
  console.log(`not yet recorded: ${missing.length} recordings, ${characters(missing)} characters, about ${usd(characters(missing)).toFixed(2)} USD`);
  try {
    const spend = await (await fetch(`${GATEWAY.replace(/\/v1$/, '')}/gateway/spend?project=${GATEWAY_PROJECT}`)).json();
    const mine = spend.budgets?.find(b => b.project === GATEWAY_PROJECT && !b.provider);
    if (mine) console.log(`gateway project ${GATEWAY_PROJECT}: spent today ${mine.day_spent_usd} USD of ${mine.daily_budget_usd ?? 'no'} daily budget`);
  } catch { console.log('gateway not reachable: open the tunnel first (see the top of this file)'); }
  return { all, missing };
}

async function generate() {
  const { missing } = await plan();
  const cost = usd(characters(missing));
  if (cost > 5 && !flag('yes')) throw new Error(`this run would cost about ${cost.toFixed(2)} USD; pass --yes to go ahead`);
  await pool(missing, 3, async job => {
    const audio = await speak(job.recorded, job.lang, job.voice, job.seed);
    writeFileSync(rawFile(job).replace(/\.audio$/, '.json'), JSON.stringify({ id: job.takeId, text: job.recorded, voice: job.voice, model: MODEL, settings: SETTINGS, seed: job.seed, format: RAW_FORMAT }));
    writeFileSync(rawFile(job), audio);
  });
  console.log(`recorded ${missing.length} recordings (${characters(missing)} characters)`);
}

async function processAll() {
  const all = await jobs();
  const lock = readJson(LOCK, { clips: {} });
  let made = 0;
  for (const job of all) {
    const was = lock.clips[job.id], raw = job.from ? `${job.hash}#${job.from.index}` : job.hash;
    if (was?.raw === raw && was.process === PROCESS_ID && existsSync(clipFile(job))) continue;
    if (!existsSync(rawFile(job))) throw new Error(`${job.id} has no recording yet: run generate`);
    const whole = pcmOf(rawFile(job));
    const done = processClip(job.from ? cutItem(whole, job.from.index, job.from.count) ?? silentPcm() : whole, clipFile(job));
    const final = measure(decode(clipFile(job)));
    lock.clips[job.id] = { text: job.text, voice: job.voice, take: job.take, raw, process: PROCESS_ID, ms: Math.round(final.seconds * 1000), bytes: statSync(clipFile(job)).size, sha: sha(readFileSync(clipFile(job)), 12), gainDb: done.gain };
    made += 1;
  }
  // Clips whose line is gone from the inventory are removed, so the folder is exactly the inventory.
  if (!opt('only')) {
    const wanted = new Set(all.map(job => job.id));
    for (const lang of langs) for (const name of existsSync(join(OUT, lang)) ? readdirSync(join(OUT, lang)) : []) {
      const id = `${lang}/${name.replace(/\.mp3$/, '')}`;
      if (!wanted.has(id)) { rmSync(join(OUT, lang, name)); delete lock.clips[id]; console.log(`  removed ${id}`); }
    }
  }
  lock.model = MODEL; lock.settings = SETTINGS; lock.seed = SEED;
  lock.clips = Object.fromEntries(Object.entries(lock.clips).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  writeFileSync(LOCK, `${JSON.stringify(lock, null, 1)}\n`);
  console.log(`processed ${made} clips, ${all.length - made} unchanged`);
}
const PROCESS_ID = sha(JSON.stringify([HEAD_S, TAIL_S, TARGET_RMS_DB, PEAK_CEILING_DB, MP3_ARGS, 2]), 8);

/** Checks every shipped clip. Returns the flagged ones; writes <work>/qa/report.{json,md}. */
async function qa() {
  const all = await jobs();
  const rows = all.map(job => ({ job, m: measure(decode(clipFile(job))), flags: [], doubts: [], heard: undefined }));
  // How long a line of this kind and language usually takes per unit of text; a clip far off that is suspicious.
  const pace = row => row.m.speech / (units(row.job.text, row.job.lang) + 1.5);
  const median = list => { const s = [...list].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? 0; };
  const usual = {};
  for (const row of rows) (usual[`${row.job.lang}/${row.job.kind}`] ??= []).push(pace(row));
  for (const key of Object.keys(usual)) usual[key] = median(usual[key]);
  for (const row of rows) {
    const { m, job, flags } = row, ratio = pace(row) / usual[`${job.lang}/${job.kind}`];
    if (m.silent) flags.push('silent');
    if (m.seconds < 0.3 || m.seconds > 9) flags.push(`duration ${round(m.seconds, 2)} s`);
    // Reactions are a mixed bag ("Go!" next to "Ooh, so close!"), so only a far-off one is suspicious.
    const [slow, fast] = job.kind === 'reaction' ? [2, 0.45] : [1.6, 0.6];
    if (ratio > slow || ratio < fast) flags.push(`pace ${round(ratio, 2)}x the usual for ${job.kind}`);
    if (m.clipped > 0 || m.peakDb > -0.3) flags.push(`clipped (${m.clipped} samples, peak ${round(m.peakDb)} dB)`);
    if (Math.abs(m.rmsDb - TARGET_RMS_DB) > 2.5) flags.push(`level ${round(m.rmsDb)} dB`);
    if (m.start > 0.11 || m.start < 0.015) flags.push(`head ${Math.round(m.start * 1000)} ms`);
    if (m.seconds - m.end > 0.2 || m.seconds - m.end < 0.06) flags.push(`tail ${Math.round((m.seconds - m.end) * 1000)} ms`);
    if (m.longestGap > (/[，,！!？?。.].+/u.test(job.text) ? 0.7 : 0.4)) flags.push(`pause of ${Math.round(m.longestGap * 1000)} ms inside`); // two phrases may breathe
  }
  if (!flag('no-stt')) {
    // A counted row is checked as a whole (its transcript must give the numbers in order): a single Chinese
    // syllable cut out of it is too short for speech-to-text to tell 三 from 散, so that mismatch is only a doubt.
    const rowsWrong = new Map();
    for (const job of recordings(all.filter(j => j.from))) {
      const file = join(WORK, 'qa', `row-${job.hash}.mp3`);
      if (!existsSync(file)) ffmpeg(['-i', rawFile(job), ...MP3_ARGS, file]);
      const heard = await transcribe(file, job.lang), want = numbersIn(job.recorded, job.lang), got = numbersIn(heard, job.lang);
      const sounds = soundsIn(decode(rawFile(job))).length;
      if (want.join() !== got.join()) rowsWrong.set(job.hash, `the row was heard as "${heard}"`);
      else if (sounds !== job.from.count) rowsWrong.set(job.hash, `the row has ${sounds} sounds, not ${job.from.count}`);
    }
    for (const row of rows) if (rowsWrong.has(row.job.hash) && row.job.from) row.flags.push(rowsWrong.get(row.job.hash));
    console.log(`transcribing ${rows.length} clips (cached ones are free; about ${(rows.reduce((s, r) => s + r.m.seconds, 0) / 60 * USD_PER_STT_MINUTE).toFixed(2)} USD when none is)`);
    await pool(rows, 4, async row => {
      row.heard = await transcribe(clipFile(row.job), row.job.lang);
      const wrong = heardWrong(row.job, row.heard, row.job.lang);
      if (wrong) (row.job.from ? row.doubts : row.flags).push(wrong);
    });
  }
  const flagged = rows.filter(row => row.flags.length);
  const table = rows.map(row => ({ id: row.job.id, text: row.job.text, take: row.job.take, seconds: round(row.m.seconds, 2), speech: round(row.m.speech, 2), rmsDb: round(row.m.rmsDb), peakDb: round(row.m.peakDb), heard: row.heard, flags: row.flags, doubts: row.doubts }));
  writeFileSync(join(WORK, 'qa/report.json'), JSON.stringify(table, null, 1));
  const stats = langs.map(lang => { const mine = rows.filter(r => r.job.lang === lang); return `- ${lang}: ${mine.length} clips, ${round(mine.reduce((s, r) => s + r.m.seconds, 0))} s, level ${round(Math.min(...mine.map(r => r.m.rmsDb)))} to ${round(Math.max(...mine.map(r => r.m.rmsDb)))} dB, highest peak ${round(Math.max(...mine.map(r => r.m.peakDb)))} dB, flagged ${mine.filter(r => r.flags.length).length}`; });
  writeFileSync(join(WORK, 'qa/report.md'), [`# Plus Pals voice QA`, '', `Voices: zh ${voices.zh}, en ${voices.en}. Speech-to-text check: ${flag('no-stt') ? 'skipped' : 'on every clip'}.`, '', ...stats, '', '| clip | take | line | seconds | flags |', '|---|---|---|---|---|',
    ...flagged.map(row => `| ${row.job.id} | ${row.job.take} | ${row.job.text} | ${round(row.m.seconds, 2)} | ${row.flags.join('; ').replace(/\|/g, '/')} |`), '',
    '## Not flagged, but the transcript of the single clip differs (too short for speech-to-text; the counted row it was cut from was heard right)', '', '| clip | line | heard |', '|---|---|---|',
    ...rows.filter(row => row.doubts.length && !row.flags.length).map(row => `| ${row.job.id} | ${row.job.text} | ${row.heard} |`), ''].join('\n'));
  console.log(stats.join('\n'));
  console.log(`flagged ${flagged.length} of ${rows.length}: ${join(WORK, 'qa/report.md')}`);
  for (const row of flagged) console.log(`  ${row.job.id} (take ${row.job.take}) "${row.job.text}": ${row.flags.join('; ')}`);
  return flagged.map(row => row.job);
}

/** Re-records what QA flags with the next seed, up to MAX_TAKES takes a line; the take numbers are kept in the repo. */
async function fix() {
  for (let round = 1; round <= MAX_TAKES; round += 1) {
    const flagged = (await qa()).filter(job => job.take < MAX_TAKES);
    if (!flagged.length) return;
    const takes = readJson(TAKES, {});
    for (const job of flagged) (takes[job.voice] ??= {})[job.takeId] = job.take + 1;
    writeFileSync(TAKES, `${JSON.stringify(takes, null, 1)}\n`);
    console.log(`fix round ${round}: re-recording for ${flagged.length} flagged lines`);
    await generate();
    await processAll();
  }
  await qa();
}

async function manifest() {
  const all = await jobs();
  const lock = readJson(LOCK, { clips: {} });
  const body = langs.map(lang => {
    const mine = all.filter(job => job.lang === lang);
    for (const job of mine) if (!lock.clips[job.id] || !existsSync(clipFile(job))) throw new Error(`${job.id} has no clip: run process`);
    const version = sha(mine.map(job => `${job.key}:${lock.clips[job.id].sha}`).join('|'), 8);
    const bytes = mine.reduce((sum, job) => sum + lock.clips[job.id].bytes, 0);
    return `  ${lang}: {\n    version: '${version}', bytes: ${bytes},\n    ms: { ${mine.map(job => `'${job.key}': ${lock.clips[job.id].ms}`).join(', ')} }\n  }`;
  });
  writeFileSync(MANIFEST, `// Generated by scripts/plus-pals-voice.mjs. Do not edit: re-run the script.
import type { Lang } from './types';

/** The folder under the site root that holds one mp3 per line: <dir>/<lang>/<key>.mp3. */
export const VOICE_DIR = 'plus-pals-voice';
/**
 * Every recorded clip and how long it lasts (ms). \`version\` changes whenever a clip of that language is re-recorded
 * and goes into the URL, so a cached old take is never played; \`bytes\` is the whole language on disk.
 */
export const VOICE_CLIPS: Record<Lang, { version: string; bytes: number; ms: Readonly<Record<string, number>> }> = {
${body.join(',\n')}
};
`);
  console.log(`wrote ${MANIFEST}`);
}

async function cast() {
  const rows = [];
  const candidates = opt('voice') ? [{ name: opt('voice'), id: opt('voice'), note: '' }] : CANDIDATES;
  for (const voice of candidates) {
    for (const lang of ['zh', 'en']) {
      for (const [i, text] of CAST_LINES[lang].entries()) {
        const base = join(WORK, 'casting', `${voice.name}-${lang}-${i + 1}`);
        if (!existsSync(`${base}.audio`)) writeFileSync(`${base}.audio`, await speak(text, lang, voice.id, SEED));
        const pcm = pcmOf(`${base}.audio`), raw = measure(toSamples(pcm));
        processClip(pcm, `${base}.mp3`);
        const heard = await transcribe(`${base}.mp3`, lang);
        rows.push({ voice, lang, text, file: `${voice.name}-${lang}-${i + 1}.mp3`, raw, pitch: pitchOf(toSamples(pcm)), heard, perUnit: raw.speech / units(text, lang) });
        console.log(`${voice.name} ${lang} "${text}": ${round(raw.speech, 2)} s speech, ${rows.at(-1).pitch} Hz, heard "${heard}"`);
      }
    }
  }
  writeFileSync(join(WORK, 'casting/measurements.json'), JSON.stringify(rows, null, 1));
  return rows;
}

const steps = { plan, cast, generate, process: processAll, qa, fix, manifest, all: async () => { await generate(); await processAll(); await fix(); await manifest(); } };
if (!steps[command]) { console.error(`unknown command ${command}`); process.exit(2); }
await steps[command]();
