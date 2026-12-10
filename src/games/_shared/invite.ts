import { gameName, shareResult, type ResultGame, type ShareOutcome } from './resultLine';

/**
 * Room invites for games on the room relay (`rooms.ts`): the line the host shares and the small lobby tag the
 * invited person sees, built from one head so they always match:
 *   share: "荷塘推推蛙 · 房间 4F2K · 1 人在等你。池塘就差你这只蛙了："
 *   tag:   "荷塘推推蛙 · 房间 4F2K · 1 人在等你  [加入]"
 * The tag is never a modal: the game keeps running under it, one tap joins, ✕ hides it.
 */
const TAILS: Partial<Record<ResultGame, [en: string, zh: string]>> = {
  'shove-pond': ['The pond is one frog short:', '池塘就差你这只蛙了：']
};

/** "Shove Pond · Room 4F2K · 1 waiting for you" / "荷塘推推蛙 · 房间 4F2K · 1 人在等你". */
export function inviteHead(slug: ResultGame, code: string, waiting: number, zh: boolean): string {
  return headParts(slug, code, waiting, zh).join(' · ');
}
function headParts(slug: ResultGame, code: string, waiting: number, zh: boolean): string[] {
  const who = waiting > 0 ? (zh ? `${waiting} 人在等你` : `${waiting} waiting for you`) : (zh ? '房间开着' : 'room open');
  return [gameName(slug, zh), zh ? `房间 ${code}` : `Room ${code}`, who];
}

/** The text the host shares with the room link. */
export function inviteLine(slug: ResultGame, code: string, waiting: number, zh: boolean): string {
  const tail = (TAILS[slug] ?? ['Come play:', '来一局：'])[zh ? 1 : 0];
  return `${inviteHead(slug, code, waiting, zh)}${zh ? '。' : '. '}${tail}`;
}

/**
 * A game's own room-invite button: the system share sheet, else the clipboard (line plus link). Reports
 * `share {method: native | copy | manual, content_type: room, item_id: <slug>, source: invite}`, nothing when the
 * sheet is cancelled, and never the room code. Call it straight from the click (user activation).
 */
export function shareInvite(slug: ResultGame, invite: { title: string; text: string; url: string }, track?: (name: string, params: Record<string, number | string>) => void): Promise<ShareOutcome> {
  return shareResult({ slug, ...invite, copy: `${invite.text} ${invite.url}` }, track, 'room', 'invite');
}

export type LobbyTagOptions = {
  slug: ResultGame;
  code: string;
  waiting: number;
  zh: boolean;
  /** Joins the room; resolves true when it worked (the tag then removes itself). */
  join(): Promise<boolean>;
  /** Flow inside `host` (e.g. the game's top HUD column) instead of floating over its top edge. */
  inline?: boolean;
  /** Called once when the tag goes for good (joined or hidden), e.g. so a HUD that re-renders stops re-adding it. */
  onGone?(): void;
};

/** The invitee's lobby tag: a slim pill near the top of `host`, with Join and ✕. Returns it (already appended). */
export function mountLobbyTag(host: HTMLElement, o: LobbyTagOptions): HTMLElement {
  const tag = document.createElement('div');
  tag.dataset.lobbyTag = '';
  tag.setAttribute('role', 'status');
  tag.style.cssText = `${o.inline ? 'align-self:center;' : 'position:absolute;left:50%;top:56px;transform:translateX(-50%);z-index:4;'}display:flex;align-items:center;gap:8px;box-sizing:border-box;width:max-content;max-width:94%;`
    + 'padding:5px 6px 5px 12px;border-radius:18px;background:rgba(6,20,26,.86);color:#eafcff;font:600 13px/1.25 system-ui,-apple-system,"Segoe UI",sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.28)';
  const label = document.createElement('span');
  // On a narrow phone the line wraps between its parts, never inside one, and never cuts off who is waiting.
  headParts(o.slug, o.code, o.waiting, o.zh).forEach((part, i) => {
    if (i) label.append(' · ');
    const piece = document.createElement('span');
    piece.textContent = part;
    piece.style.whiteSpace = 'nowrap';
    label.append(piece);
  });
  label.style.cssText = 'min-width:0';
  const join = document.createElement('button');
  join.type = 'button';
  join.dataset.lobbyJoin = '';
  join.textContent = o.zh ? '加入' : 'Join';
  join.style.cssText = 'flex:none;border:0;border-radius:999px;padding:5px 12px;background:#ffd84a;color:#10303a;font-family:inherit;font-weight:800;font-size:13px;line-height:1.2;cursor:pointer';
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '✕';
  close.setAttribute('aria-label', o.zh ? '收起' : 'Hide');
  close.style.cssText = 'flex:none;border:0;background:none;color:inherit;opacity:.7;font-size:13px;padding:2px 4px;cursor:pointer';
  // Taps on the tag must not reach the game's own pointer handlers underneath.
  for (const type of ['pointerdown', 'pointerup', 'touchstart', 'click']) tag.addEventListener(type, (e) => e.stopPropagation());
  join.addEventListener('click', () => {
    join.disabled = true;
    void o.join().then((ok) => { if (ok) { tag.remove(); o.onGone?.(); } else join.disabled = false; });
  });
  close.addEventListener('click', () => { tag.remove(); o.onGone?.(); });
  tag.append(label, join, close);
  host.append(tag);
  return tag;
}
