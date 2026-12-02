import { gameName, type ResultGame } from './resultLine';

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
  const who = waiting > 0 ? (zh ? `${waiting} 人在等你` : `${waiting} waiting for you`) : (zh ? '房间开着' : 'room open');
  return [gameName(slug, zh), zh ? `房间 ${code}` : `Room ${code}`, who].join(' · ');
}

/** The text the host shares with the room link. */
export function inviteLine(slug: ResultGame, code: string, waiting: number, zh: boolean): string {
  const tail = (TAILS[slug] ?? ['Come play:', '来一局：'])[zh ? 1 : 0];
  return `${inviteHead(slug, code, waiting, zh)}${zh ? '。' : '. '}${tail}`;
}

export type LobbyTagOptions = {
  slug: ResultGame;
  code: string;
  waiting: number;
  zh: boolean;
  /** Joins the room; resolves true when it worked (the tag then removes itself). */
  join(): Promise<boolean>;
};

/** The invitee's lobby tag: a slim pill near the top of `host`, with Join and ✕. Returns it (already appended). */
export function mountLobbyTag(host: HTMLElement, o: LobbyTagOptions): HTMLElement {
  const tag = document.createElement('div');
  tag.dataset.lobbyTag = '';
  tag.setAttribute('role', 'status');
  tag.style.cssText = 'position:absolute;left:50%;top:56px;transform:translateX(-50%);z-index:4;display:flex;align-items:center;gap:8px;max-width:calc(100% - 20px);padding:5px 6px 5px 12px;border-radius:999px;background:rgba(6,20,26,.86);color:#eafcff;font:600 13px/1.2 system-ui,-apple-system,"Segoe UI",sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.28);white-space:nowrap';
  const label = document.createElement('span');
  label.textContent = inviteHead(o.slug, o.code, o.waiting, o.zh);
  label.style.cssText = 'overflow:hidden;text-overflow:ellipsis';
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
    void o.join().then((ok) => { if (ok) tag.remove(); else join.disabled = false; });
  });
  close.addEventListener('click', () => tag.remove());
  tag.append(label, join, close);
  host.append(tag);
  return tag;
}
