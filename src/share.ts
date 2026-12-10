/**
 * The shell's Share: one invite ("come play this game") for every cabinet, sent from the play bar or from the
 * in-stage button that immersive mode shows next to the ×. Web Share first, then the clipboard, then a link to
 * copy by hand. Side-effect free, so it can be unit-tested; `main.ts` owns the DOM.
 */
import { trackEvent } from './analytics';
import { SHARE_EVENT, shareEventParams, type ShareKind, type ShareMethod, type ShareSource } from './games/_shared/resultLine';

export const siteOrigin = 'https://games.integ.life';

/**
 * Cabinets that get no in-stage Share button (their play-bar button stays). Plus Pals is for ages 4 to 7 and keeps
 * everything that leaves the game behind a hold-to-open parent corner: an always-visible button that opens the
 * system share sheet would work against that.
 */
export const noStageShareSlugs: ReadonlySet<string> = new Set(['plus-pals']);
export function showsStageShare(slug: string | undefined): boolean { return !!slug && !noStageShareSlugs.has(slug); }

/**
 * Where the in-stage button sits. Everywhere it is directly under the ×: the polished cabinets keep the × corner of
 * their top bar clear and fill the rest of that bar with their own buttons. These cabinets are the other way round
 * on an upright phone: an empty top row beside the ×, and a HUD line, a touch pad or the playfield's corner under
 * it. For them the button sits beside the × in portrait ('beside'); Ashfall and Tank Clash also have their title
 * and HUD under the × on a phone held sideways, so there it stays beside the × in both orientations ('beside-all').
 * Chosen from the collision sweep of all 34 cabinets at 360×640 and of the landscape cabinets at 740×360.
 */
export type StageSharePlace = 'under' | 'beside' | 'beside-all';
const besideExitSlugs: Readonly<Record<string, StageSharePlace>> = {
  ashfall: 'beside-all', 'tank-clash': 'beside-all',
  'pad-pals': 'beside', 'tank-brawl-opus': 'beside', flap: 'beside', snake: 'beside', stack: 'beside', breakout: 'beside', bubble: 'beside', invaders: 'beside'
};
export function stageSharePlace(slug: string | undefined): StageSharePlace { return (slug && Object.hasOwn(besideExitSlugs, slug) && besideExitSlugs[slug]) || 'under'; }

/** Games on the room relay put their room in the address (`?room=ABCD`, four letters): then the link to share is the room. */
const roomSlugs: ReadonlySet<string> = new Set(['shove-pond']);
export function roomCode(slug: string, search: string): string | undefined {
  if (!roomSlugs.has(slug)) return undefined;
  let value: string | null = null;
  try { value = new URLSearchParams(search).get('room'); } catch { return undefined; }
  return value && /^[A-Za-z]{4}$/.test(value) ? value.toUpperCase() : undefined;
}

export type SharePayload = { title: string; text: string; url: string; kind: Exclude<ShareKind, 'result'> };

/** Title, invite line (zh or en) and the game's own /play/<slug>/ link on the public site; a room link inside a room. */
export function sharePayload(game: { slug: string; title: string }, context: { language?: string; search?: string } = {}): SharePayload {
  const zh = /^zh\b/i.test(context.language || '');
  const url = new URL(`/play/${game.slug}/`, siteOrigin);
  const room = roomCode(game.slug, context.search ?? '');
  if (room) url.searchParams.set('room', room);
  return {
    title: `${game.title} · Integ Games`,
    text: zh ? `来玩 ${game.title}，浏览器里直接开，陪我来一局：` : `${game.title}, free in the browser. One round with me?`,
    url: url.href,
    kind: room ? 'room' : 'game'
  };
}

export type ShareAttempt = ShareMethod | 'cancelled';
type ShareNavigator = { share?: (data: ShareData) => Promise<void>; clipboard?: { writeText?: (text: string) => Promise<void> } };

/**
 * 'native' (the system sheet took it), 'copy' (link on the clipboard), 'manual' (neither worked: show the link) or
 * 'cancelled' (the player closed the sheet: nothing is copied). `navigator.share` is called before this function
 * first yields, so call it straight from the click and the share keeps its user activation.
 */
export function attemptShare(data: { title: string; text: string; url: string }, nav: ShareNavigator = navigator): Promise<ShareAttempt> {
  let native: Promise<void> | undefined;
  if (typeof nav.share === 'function') {
    try { native = nav.share({ title: data.title, text: data.text, url: data.url }); } catch (error) { native = Promise.reject(error); }
  }
  return (async () => {
    if (native) {
      try { await native; return 'native'; } catch (error) { if ((error as { name?: string } | null)?.name === 'AbortError') return 'cancelled'; }
    }
    return (await copyLink(data.url, nav)) ? 'copy' : 'manual';
  })();
}

export async function copyLink(url: string, nav: ShareNavigator = navigator): Promise<boolean> {
  if (!nav.clipboard?.writeText) return false;
  try { await nav.clipboard.writeText(url); return true; } catch { return false; }
}

/** One GA `share` event per share that went somewhere (never for a cancelled sheet). Never carries the room code. */
export function reportShare(slug: string, method: ShareMethod, kind: ShareKind, source: ShareSource, win?: Window): boolean {
  return trackEvent(SHARE_EVENT, { ...shareEventParams(slug, method, kind, source), slug }, win);
}
