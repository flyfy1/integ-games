import type { Lang, Puzzle, State } from './types';

/**
 * Every line Plus Pals can say with its recorded voice, as data: the key a clip is stored under and the exact text
 * that is recorded for it. `scripts/plus-pals-voice.mjs` records this list into `public/plus-pals-voice/<lang>/`,
 * `voice-clips.ts` plays it, and `tests/plus-pals-voice.test.ts` checks that every line here has a clip.
 *
 * Numbers are spelled out in the recorded text (三加二等于五, "three plus two is five"), never as digits, so the
 * reading is not left to the speech model (二 not 两 in a sum; 十二, 二十).
 */
export const LANGS: readonly Lang[] = ['zh', 'en'];
/** Sums go up to this; so do the numbers said on their own. */
export const MAX_NUMBER = 20;

const ZH = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
const EN = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];

/** 12 → 十二 / "twelve". Whole numbers 0–99 in Chinese, 0–20 in English (others stay digits). */
export function numberWord(n: number, lang: Lang): string {
  if (!Number.isInteger(n) || n < 0) return String(n);
  if (lang === 'en') return EN[n] ?? String(n);
  if (n <= 10) return ZH[n];
  if (n >= 100) return String(n);
  const tens = Math.floor(n / 10), ones = n % 10;
  return `${tens === 1 ? '' : ZH[tens]}十${ones ? ZH[ones] : ''}`;
}

/** The text sent to the recorder for a line shown on screen: digits become words, spaces around them go in Chinese. */
export function spokenText(text: string, lang: Lang): string {
  return lang === 'zh'
    ? text.replace(/\s*(\d+)\s*/g, (_, d: string) => numberWord(Number(d), 'zh'))
    : text.replace(/\d+/g, d => numberWord(Number(d), 'en'));
}

/** "a plus b is a+b". The board names the pal that was dropped ON first, then the pal that was dragged. */
export const sumKey = (a: number, b: number) => `sum.${a}.${b}`;
/** "whole is left and whole-left", said when the scissors cut a pal. */
export const splitKey = (whole: number, left: number) => `split.${whole}.${left}`;
export const numberKey = (n: number) => `n.${n}`;
export const teachKey = (levelId: string) => `teach.${levelId}`;

export const sumText = (a: number, b: number, lang: Lang) => (lang === 'zh'
  ? `${numberWord(a, 'zh')}加${numberWord(b, 'zh')}等于${numberWord(a + b, 'zh')}。`
  : `${cap(numberWord(a, 'en'))} plus ${numberWord(b, 'en')} is ${numberWord(a + b, 'en')}.`);
export const splitText = (whole: number, left: number, lang: Lang) => (lang === 'zh'
  ? `${numberWord(whole, 'zh')}分成${numberWord(left, 'zh')}和${numberWord(whole - left, 'zh')}。`
  : `${cap(numberWord(whole, 'en'))} is ${numberWord(left, 'en')} and ${numberWord(whole - left, 'en')}.`);
export const numberText = (n: number, lang: Lang) => (lang === 'zh' ? `${numberWord(n, 'zh')}！` : `${cap(numberWord(n, 'en'))}!`);
function cap(s: string) { return s.charAt(0).toUpperCase() + s.slice(1); }
/**
 * A Chinese number on its own is one syllable or two. Asked for alone ("三！") the speech model lets a first-tone
 * number (一 三 七 八) fall like a fourth tone. Counted aloud in a row every number keeps its own tone, so the
 * numbers are recorded as two counting rows (1–10 and 11–20, each with one more number after it to carry the
 * falling end of the sentence) and cut apart at the pauses.
 */
function countingLine(n: number): VoiceLine {
  const first = n <= 10 ? 1 : 11;
  const row = Array.from({ length: 11 }, (_, i) => numberWord(first + i, 'zh'));
  return { key: numberKey(n), text: numberWord(n, 'zh'), kind: 'number', from: { text: `${row.join('，')}。`, index: n - first, count: 11 } };
}

/**
 * Short reactions. Each has two or three recordings so the same one is not heard twice in a row;
 * `voice.say('tooMany')` picks one, `voice.say('tooMany.2')` asks for a particular one.
 */
export const REACTIONS = {
  /** Refusal 'too-many': the pal is bigger than the monster's number. */
  tooMany: { zh: ['太多啦！', '哎呀，太多啦！', '多了一点点！'], en: ['Too many!', 'Oops, too many!', "That's too many!"] },
  /** Refusal 'too-few'. */
  tooFew: { zh: ['太少啦！', '还不够哦！', '再多一点！'], en: ['Too few!', 'Not enough yet!', 'A little more!'] },
  /** Refusal 'too-big': the merge would go over the cap. */
  tooBig: { zh: ['太大啦！', '哎呀，太大啦！', '这个数太大了！'], en: ['Too big!', 'Oops, too big!', "That's too big!"] },
  /** Refusal 'not-adjacent'. */
  notNext: { zh: ['要挨在一起才能抱抱哦。', '离得太远啦！'], en: ['They have to be next to each other.', 'Too far apart!'] },
  /** Refusal 'already-fed'. */
  full: { zh: ['我吃饱啦！', '已经吃饱啦！'], en: ["I'm full!", 'All full now!'] },
  /** Refusal 'no-scissors'. */
  noSnips: { zh: ['剪刀用完啦。', '没有剪刀啦。'], en: ['No more snips.', 'The scissors are all used up.'] },
  /** A monster was fed. */
  yum: { zh: ['好吃！', '真好吃！', '哇，真香呀！'], en: ['Yum!', 'Yummy!', 'Mmm, delicious!'] },
  /** A merge made a golden ten. */
  madeTen: { zh: ['凑成十啦！', '哇，凑成十啦！', '是十！金色的十！'], en: ['You made ten!', 'Wow, that makes ten!', 'Ten! A golden ten!'] },
  /** Level cleared. */
  wellDone: { zh: ['太棒了！', '你真棒！', '做得好！'], en: ['Well done!', 'Great job!', 'You did it!'] },
  /** No winning line from here: said with the pulsing undo button. */
  stuck: { zh: ['要不要退一步？', '我们退一步试试吧。'], en: ["Let's go back one.", 'Shall we go back one step?'] },
  /** Versus. */
  ready: { zh: ['预备！', '准备好了吗？'], en: ['Ready?', 'Get ready!'] },
  go: { zh: ['开始！', '出发！'], en: ['Go!', 'Off we go!'] },
  point: { zh: ['得一分！', '加一分！', '漂亮，得分！'], en: ['Point!', 'One point!', 'Nice, a point!'] },
  soClose: { zh: ['就差一点！', '好可惜，就差一点点！'], en: ['So close!', 'Ooh, so close!'] },
  youWin: { zh: ['你赢啦！', '赢啦，太厉害了！'], en: ['You win!', 'You won, amazing!'] }
} as const satisfies Record<string, Record<Lang, readonly string[]>>;
export type ReactionKey = keyof typeof REACTIONS;
export const REACTION_KEYS = Object.keys(REACTIONS) as ReactionKey[];
export const reactionCount = (key: ReactionKey) => REACTIONS[key].zh.length;
export const isReaction = (key: string): key is ReactionKey => Object.prototype.hasOwnProperty.call(REACTIONS, key);

export type VoiceLine = {
  key: string; text: string; kind: 'sum' | 'split' | 'number' | 'reaction' | 'teach';
  /** Not recorded on its own: it is item `index` of `count`, cut at the pauses out of one recording of `text`. */
  from?: { text: string; index: number; count: number };
};
export type TeachSource = { id: string; teach?: { en: string; zh: string } };

/** The whole inventory for one language, in a fixed order. `levels` supplies the campaign's teach lines. */
export function voiceLines(lang: Lang, levels: readonly TeachSource[]): VoiceLine[] {
  const out: VoiceLine[] = [];
  for (let n = 1; n <= MAX_NUMBER; n += 1) out.push(lang === 'zh' ? countingLine(n) : { key: numberKey(n), text: numberText(n, lang), kind: 'number' });
  for (let a = 1; a < MAX_NUMBER; a += 1) for (let b = 1; a + b <= MAX_NUMBER; b += 1) out.push({ key: sumKey(a, b), text: sumText(a, b, lang), kind: 'sum' });
  for (let whole = 2; whole <= MAX_NUMBER; whole += 1) for (let left = 1; left < whole; left += 1) out.push({ key: splitKey(whole, left), text: splitText(whole, left, lang), kind: 'split' });
  for (const key of REACTION_KEYS) REACTIONS[key][lang].forEach((text, i) => out.push({ key: `${key}.${i + 1}`, text, kind: 'reaction' }));
  for (const level of levels) if (level.teach) out.push({ key: teachKey(level.id), text: spokenText(level.teach[lang], lang), kind: 'teach' });
  return out;
}

/** The clips every level may need whatever its numbers are: the reactions. About 40 small files. */
export function reactionClipKeys(keys: readonly ReactionKey[] = REACTION_KEYS): string[] {
  return keys.flatMap(key => REACTIONS[key].zh.map((_, i) => `${key}.${i + 1}`));
}

/**
 * The sentences a puzzle can make the board say, nearest first: every "a plus b is c" a merge can produce from
 * here (both orders: either pal can be the one that is dragged), every "c is a and b" its scissors can produce, and
 * the numbers its monsters want. Call `voice.preload(keysForPuzzle(puzzle))` when the puzzle opens.
 *
 * It walks the positions the rules allow (feeding is left out: it only removes pals, so it never makes a new
 * sentence possible). Without scissors the walk is exact, including `adjacency`. With scissors the cells are
 * ignored, which can list a few sentences a tight board cannot reach, never too few.
 *
 * `limit` caps the list, about 12 KB a clip: what the next move can say comes first, then the move after it, and
 * merges come before cuts (a cut is chosen in a dialog, which leaves time to fetch its sentence). A big late level
 * can say more than the default 40, so call `keysForState` after each move to stay one move ahead; a sentence that
 * was never preloaded is still said, only a moment later the first time.
 */
export function keysForPuzzle(puzzle: Puzzle, limit = 40): string[] {
  const keys: string[] = [];
  const seenKey = new Set<string>();
  const add = (key: string) => { if (!seenKey.has(key)) { seenKey.add(key); keys.push(key); } };
  const cap = Math.min(puzzle.cap, MAX_NUMBER);
  const positional = puzzle.scissors <= 0 && !puzzle.rain;
  type Pos = { pals: (readonly [value: number, cell: number])[]; cuts: number; drops: number };
  const idOf = (p: Pos) => `${p.cuts}|${p.drops}|${p.pals.map(q => (positional ? `${q[0]}@${q[1]}` : q[0])).sort().join(',')}`;
  const near = (a: number, b: number) => Math.abs(a % puzzle.cols - b % puzzle.cols) + Math.abs(Math.floor(a / puzzle.cols) - Math.floor(b / puzzle.cols)) === 1;

  let frontier: Pos[] = [{ pals: puzzle.pieces.map(q => [q.value, q.cell] as const), cuts: Math.max(0, puzzle.scissors), drops: puzzle.rain ?? 0 }];
  const seen = new Set(frontier.map(idOf));
  let visited = 0;
  while (frontier.length && visited < 4000 && keys.length < limit * 4) {
    const next: Pos[] = [];
    const push = (p: Pos) => { const id = idOf(p); if (!seen.has(id)) { seen.add(id); next.push(p); } };
    visited += frontier.length;
    for (const pos of frontier) {
      pos.pals.forEach((a, i) => pos.pals.forEach((b, j) => {
        // `a` is dragged onto `b`: the sum stays on b's cell and the board says "b plus a".
        if (i === j || a[0] + b[0] > cap) return;
        if (positional && puzzle.adjacency && !near(a[1], b[1])) return;
        add(sumKey(b[0], a[0]));
        push({ pals: pos.pals.filter((_, k) => k !== i).map(q => (q === b ? [a[0] + b[0], b[1]] as const : q)), cuts: pos.cuts, drops: pos.drops });
      }));
      // A drop from the cloud says "one" and leaves a 1 that can be merged next.
      if (pos.drops > 0) { add(numberKey(1)); push({ pals: [...pos.pals, [1, -1] as const], cuts: pos.cuts, drops: pos.drops - 1 }); }
    }
    for (const pos of frontier) {
      if (pos.cuts > 0) pos.pals.forEach((p, i) => {
        for (let left = 1; left < p[0]; left += 1) {
          if (p[0] <= MAX_NUMBER) add(splitKey(p[0], left));
          push({ pals: [...pos.pals.map((q, k) => (k === i ? [left, q[1]] as const : q)), [p[0] - left, -1] as const], cuts: pos.cuts - 1, drops: pos.drops });
        }
      });
    }
    frontier = next;
  }
  const wants = [...new Set(puzzle.monsters)].filter(n => n >= 1 && n <= MAX_NUMBER).map(numberKey);
  return [...wants, ...keys.slice(0, Math.max(0, limit - wants.length))];
}

/** The same list from where a game stands now: `voice.preload(keysForState(board.getState()))` after every move. */
export function keysForState(state: State, limit = 24): string[] {
  return keysForPuzzle({
    cols: state.cols, rows: state.rows, cap: state.cap, adjacency: state.adjacency, scissors: state.scissors, rain: state.rain,
    pieces: state.pieces.map(p => ({ value: p.value, cell: p.cell })), monsters: state.monsters.filter(m => !m.fed).map(m => m.want)
  }, limit);
}

const bare = (text: string) => text.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
const lookups: Partial<Record<Lang, Map<string, string>>> = {};

/**
 * The clip for a line the game already has as text, so `audio.say(text, lang)` can keep its callers:
 * "5 分成 2 和 3" → 'split.5.2', "Too many!" → 'tooMany' (any of its recordings), "3 plus 2 is 5" → 'sum.3.2',
 * "7" → 'n.7', a level's teach line → 'teach.<id>' (pass the levels for those). Undefined when nothing was recorded.
 */
export function keyForText(text: string, lang: Lang, levels: readonly TeachSource[] = []): string | undefined {
  const digits = text.match(/\d+/g)?.map(Number) ?? [];
  const rest = bare(text.replace(/\d+/g, '0'));
  const inRange = (n: number) => Number.isInteger(n) && n >= 1 && n <= MAX_NUMBER;
  if (rest === '0' && inRange(digits[0])) return numberKey(digits[0]);
  if (digits.length === 3 && digits.every(inRange)) {
    const [x, y, z] = digits;
    if ((rest === '0加0等于0' || rest === '0plus0is0') && x + y === z) return sumKey(x, y);
    if ((rest === '0分成0和0' || rest === '0is0and0') && y + z === x) return splitKey(x, y);
  }
  let table = lookups[lang];
  if (!table) {
    table = lookups[lang] = new Map();
    for (const key of REACTION_KEYS) for (const line of REACTIONS[key][lang]) if (!table.has(bare(line))) table.set(bare(line), key);
  }
  const want = bare(text);
  return table.get(want) ?? levels.find(level => level.teach && bare(level.teach[lang]) === want)?.id.replace(/^/, 'teach.');
}
