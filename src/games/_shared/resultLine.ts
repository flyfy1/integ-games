/**
 * One shared end-of-round result line for every game with a Daily (and Shove Pond's match result): a short,
 * brag-able line in zh or en with the score (or emoji grid), the streak, the game's name, one small joke, and the
 * game's own /play/<slug>/ link. `shareResult` sends it through the Web Share API and falls back to the clipboard;
 * cancelling the system share never falls through to copying.
 */
const SITE = 'https://games.integ.life';

type Flavour = {
  /** Name in the line (games without a Chinese title keep their English one in zh too, as their UI does). */
  name: [en: string, zh: string];
  /** The joke after the score: [en, zh] on a good day, and optionally a gentler one when it went badly. */
  good: [string, string];
  bad?: [string, string];
};

export const RESULT_FLAVOURS = {
  'block-drop': { name: ['Block Drop', 'Block Drop'], good: ['Not one row was spared.', '一行都没放过。'] },
  'merge-2048': { name: ['Merge 2048', 'Merge 2048'], good: ['Started from a 2, now we are here.', '从一个 2 白手起家。'] },
  'fruit-merge': { name: ['Fruit Orbit', 'Fruit Orbit'], good: ['The fruit has reached orbit.', '水果已经上天了。'] },
  'capital-quiz': {
    name: ['Geo Quiz', 'Geo Quiz'],
    good: ['My geography teacher would be proud.', '地理老师看了都点头。'],
    bad: ['Borders are a social construct anyway.', '国界线这东西，我不认。']
  },
  'tide-bell': {
    name: ['Tide Bell', '潮汐铃'],
    good: ['The sea did exactly as it was told.', '大海很听我的话。'],
    bad: ['The sea took some convincing.', '大海被我说服了，花了点时间。']
  },
  arena: { name: ['Pocket Survivor', 'Pocket Survivor'], good: ['Survived, pockets intact.', '活下来了，口袋还在。'] },
  'midnight-kitchen': { name: ['Midnight Kitchen', '深夜厨房'], good: ['The cake outlasted my diet.', '蛋糕比我的减肥计划撑得久。'] },
  'ant-raid': { name: ['Crumb Raiders', '蚂蚁进攻'], good: ['Every crumb carried home.', '面包屑全部扛回了家。'] },
  'lantern-works': { name: ['Lantern Works', '灯笼工坊'], good: ['Lanterns lit, orders out the door.', '灯笼点亮，订单出门。'] },
  'shove-pond': { name: ['Shove Pond', '荷塘推推蛙'], good: ['', ''] },
  'plus-pals': {
    name: ['Plus Pals', '加加团'],
    good: ['Every monster fed. Fingers were counted.', '怪兽全喂饱了，手指头也数完了。'],
    bad: ['The monster ate. The lightbulb helped.', '怪兽吃上了，小灯泡帮了忙。']
  }
} satisfies Record<string, Flavour>;

export type ResultGame = keyof typeof RESULT_FLAVOURS;

export type ResultFacts = {
  /** A number (shown with digit grouping) or a ready-made score such as "7/10 🟩🟥… 1,234". */
  score: string | number;
  /** The Daily's YYYY-MM-DD; omit for a non-daily result. */
  day?: string;
  /** Shown from 2 days up ("5-day streak" / "连续 5 天"). */
  streak?: number;
  zh: boolean;
  /** False picks the game's gentler joke, when it has one. */
  good?: boolean;
};

export type ResultLine = {
  slug: string;
  /** The share sheet title. */
  title: string;
  /** The line without the link (the share sheet adds the url itself). */
  text: string;
  url: string;
  /** Text plus link, for the clipboard. */
  copy: string;
};

export function gameName(slug: ResultGame, zh: boolean): string { return RESULT_FLAVOURS[slug].name[zh ? 1 : 0]; }
export function playUrl(slug: string): string { return `${SITE}/play/${slug}/`; }

function line(slug: string, title: string, text: string): ResultLine {
  const url = playUrl(slug);
  return { slug, title, text, url, copy: `${text} ${url}` };
}

/** e.g. "Block Drop Daily 2026-12-02 · 12,340 · 5-day streak. Not one row was spared." */
export function resultLine(slug: ResultGame, facts: ResultFacts): ResultLine {
  const f: Flavour = RESULT_FLAVOURS[slug], zh = facts.zh;
  const name = f.name[zh ? 1 : 0];
  const score = typeof facts.score === 'number' ? facts.score.toLocaleString(zh ? 'zh-CN' : 'en-US') : facts.score;
  const parts = [facts.day ? (zh ? `${name} 每日挑战 ${facts.day}` : `${name} Daily ${facts.day}`) : name, score];
  if ((facts.streak ?? 0) >= 2) parts.push(zh ? `连续 ${facts.streak} 天` : `${facts.streak}-day streak`);
  const joke = (facts.good === false && f.bad ? f.bad : f.good)[zh ? 1 : 0];
  const text = `${parts.join(' · ')}${zh ? '。' : '.'}${joke ? `${zh ? '' : ' '}${joke}` : ''}`;
  return line(slug, `${name} · Integ Games`, text);
}

/** A ready-made line (e.g. Shove Pond's winner banter) with the game link. */
export function customResultLine(slug: ResultGame, text: string, zh: boolean): ResultLine {
  return line(slug, `${gameName(slug, zh)} · Integ Games`, text);
}

export type ShareOutcome = 'shared' | 'copied' | 'cancelled' | 'failed';
type Track = (name: string, params: Record<string, number | string>) => void;

/**
 * The one analytics event for every share in the arcade, from the shell's Share button (play bar or in-stage) and
 * from a game's "share result": GA's recommended `share` event.
 *   method        native (system share sheet) | copy (clipboard) | manual (neither worked: the text was shown to copy)
 *   content_type  game (the game link) | room (a room invite link) | result (an end-of-round result line)
 *   item_id       the game's slug
 *   source        bar | stage (the shell's two buttons) | result (a game's result screen) | invite (a game's own
 *                 room-invite button, see `shareInvite` in invite.ts)
 * A cancelled share sheet sends nothing.
 */
export const SHARE_EVENT = 'share';
export type ShareMethod = 'native' | 'copy' | 'manual';
export type ShareKind = 'game' | 'room' | 'result';
export type ShareSource = 'bar' | 'stage' | 'result' | 'invite';
export function shareEventParams(slug: string, method: ShareMethod, kind: ShareKind, source: ShareSource): Record<string, string> {
  return { method, content_type: kind, item_id: slug, source };
}

/**
 * Web Share first, then the clipboard. A cancelled share sheet returns 'cancelled' and copies nothing. Reports
 * `share {method: native | copy | manual, content_type: result, item_id: <slug>, source: result}` (nothing on
 * cancel); call it straight from the click so the share sheet keeps the user activation. `kind` and `source` are for
 * the other things shared this way (a room invite, see `shareInvite` in invite.ts).
 */
export async function shareResult(result: ResultLine, track?: Track, kind: ShareKind = 'result', source: ShareSource = 'result'): Promise<ShareOutcome> {
  const nav = typeof navigator === 'undefined' ? undefined : navigator;
  const report = (method: ShareMethod) => { try { track?.(SHARE_EVENT, shareEventParams(result.slug, method, kind, source)); } catch { /* analytics is optional */ } };
  if (nav && typeof nav.share === 'function') {
    try {
      await nav.share({ title: result.title, text: result.text, url: result.url });
      report('native');
      return 'shared';
    } catch (error) {
      if ((error as { name?: string } | null)?.name === 'AbortError') return 'cancelled';
    }
  }
  try {
    if (!nav?.clipboard?.writeText) throw new Error('no clipboard');
    await nav.clipboard.writeText(result.copy);
    report('copy');
    return 'copied';
  } catch {
    report('manual');
    return 'failed';
  }
}

/** The result-screen button label. */
export function shareButtonLabel(zh: boolean): string { return zh ? '分享成绩' : 'Share result'; }

/** Button text after a share: null keeps the label (cancelled), 'failed' shows the line to copy by hand. */
export function shareFeedback(outcome: ShareOutcome, result: ResultLine, zh: boolean): string | null {
  if (outcome === 'shared') return zh ? '已分享 ✓' : 'Shared ✓';
  if (outcome === 'copied') return zh ? '已复制 ✓' : 'Copied ✓';
  if (outcome === 'failed') return result.copy;
  return null;
}
