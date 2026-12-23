/** What the Powers board (机关) shows besides the tiles: icons, one line per ability, and the little looping demo on its card. */
import { TILE_STYLES } from './logic';
import type { PowerId } from './powers';

const svg = (body: string) => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
export const PIN_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 13v9" stroke="#D7DEEE" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="8" r="6.5" fill="#FF4D5E" stroke="#7A0F1D" stroke-width="1.4"/><circle cx="9.8" cy="5.8" r="1.9" fill="#FFD0D5"/></svg>';
export const POWER_ICONS: Readonly<Record<PowerId | 'ricochet', string>> = {
  chain: svg('<path d="M10 14a4 4 0 0 0 5.7 0l3.1-3.1a4 4 0 0 0-5.7-5.7L11.500 6.800"/><path d="M14 10a4 4 0 0 0-5.700 0l-3.100 3.100a4 4 0 0 0 5.700 5.700l1.600-1.600"/>'),
  pin: PIN_SVG.replace('<svg ', '<svg width="24" height="24" '),
  sweep: svg('<path d="M19 3l-7.500 9"/><path d="M8.500 10.500l6 5c-1 3-3.500 5-7 5.500L3.500 17c2.500-1 4-3 5-6.500z"/><path d="M9 20l1.500-2.500M6 18.500L7.800 16"/>'),
  ricochet: svg('<path d="M20 5v14"/><path d="M4 7h9.500a4.500 4.500 0 0 1 0 9H6"/><path d="M9 12.500L5.500 16 9 19.500"/>')
};
/** One line per ability, [English, Chinese]: the card and the icon under the board say the same thing. */
export const POWER_TEXT: Readonly<Record<PowerId | 'ricochet' | 'secret', readonly [string, string]>> = {
  chain: ['Chain: a merged tile keeps merging', '连锁：合出来的还能接着合'],
  pin: ['Pin: tap a tile and it stays put for one move', '图钉：点一个方块，下一步它不动'],
  sweep: ['Sweep: a triple chain clears the smallest tiles', '清扫：连锁三段，扫掉最小的'],
  ricochet: ['Ricochet: end a chain on the pinned tile and the pin comes back', '回马枪：连锁撞上图钉，图钉马上回来'],
  secret: ['One more trick is hiding on this board', '这里还藏着一招']
};

type Hand = 'left' | 'right' | 'tap';
/** `t`: [id, value, x, y]; a tile that left the board between two frames fades out where it was. */
type Frame = { t: ReadonlyArray<readonly [number, number, number, number]>; hand?: Hand; pin?: number; broom?: boolean; ms: number };
const DEMOS: Readonly<Record<PowerId, { rows: number; frames: readonly Frame[] }>> = {
  chain: { rows: 1, frames: [
    { t: [[1, 2, 0, 0], [2, 2, 1, 0], [3, 4, 2, 0], [4, 8, 3, 0]], ms: 700 },
    { t: [[1, 2, 0, 0], [2, 2, 1, 0], [3, 4, 2, 0], [4, 8, 3, 0]], hand: 'left', ms: 450 },
    { t: [[1, 4, 0, 0], [3, 4, 1, 0], [4, 8, 2, 0]], ms: 420 },
    { t: [[1, 8, 0, 0], [4, 8, 1, 0]], ms: 420 },
    { t: [[1, 16, 0, 0]], ms: 1300 }
  ] },
  pin: { rows: 2, frames: [
    { t: [[1, 64, 0, 0], [2, 4, 0, 1]], hand: 'tap', ms: 750 },
    { t: [[1, 64, 0, 0], [2, 4, 0, 1]], pin: 1, ms: 550 },
    { t: [[1, 64, 0, 0], [2, 4, 0, 1]], pin: 1, hand: 'right', ms: 450 },
    { t: [[1, 64, 0, 0], [2, 4, 3, 1]], pin: 1, ms: 900 },
    { t: [[1, 64, 0, 0], [2, 4, 3, 1]], ms: 800 }
  ] },
  sweep: { rows: 2, frames: [
    { t: [[1, 4, 0, 0], [2, 4, 1, 0], [3, 8, 2, 0], [4, 16, 3, 0], [5, 2, 0, 1], [6, 64, 1, 1], [7, 2, 2, 1]], hand: 'left', ms: 900 },
    { t: [[1, 8, 0, 0], [3, 8, 1, 0], [4, 16, 2, 0], [5, 2, 0, 1], [6, 64, 1, 1], [7, 2, 2, 1]], ms: 350 },
    { t: [[1, 16, 0, 0], [4, 16, 1, 0], [5, 2, 0, 1], [6, 64, 1, 1], [7, 2, 2, 1]], ms: 350 },
    { t: [[1, 32, 0, 0], [5, 2, 0, 1], [6, 64, 1, 1], [7, 2, 2, 1]], ms: 500 },
    { t: [[1, 32, 0, 0], [6, 64, 1, 1]], broom: true, ms: 800 },
    { t: [[1, 32, 0, 0], [6, 64, 1, 1]], ms: 900 }
  ] }
};
const HAND: Readonly<Record<Hand, string>> = { left: '←', right: '→', tap: '☝' };

/** The looping demo on an ability's card. `stop` must be called when the card goes. */
export function powerDemo(id: PowerId): { element: HTMLElement; stop(): void } {
  const { rows, frames } = DEMOS[id], element = document.createElement('div'), tiles = new Map<number, HTMLElement>();
  element.className = 'm48-demo'; element.setAttribute('aria-hidden', 'true'); element.style.setProperty('--rows', String(rows));
  for (let i = 0; i < rows * 4; i++) { const cell = document.createElement('i'); cell.style.setProperty('--x', String(i % 4)); cell.style.setProperty('--y', String(Math.floor(i / 4))); element.append(cell); }
  const hand = document.createElement('span'); hand.className = 'm48-demo-hand';
  const broom = document.createElement('span'); broom.className = 'm48-demo-broom'; broom.innerHTML = POWER_ICONS.sweep;
  element.append(hand, broom);
  let at = 0, timer: number | undefined;
  const show = () => {
    const frame = frames[at], live = new Set(frame.t.map(([tile]) => tile));
    if (at === 0) { tiles.forEach((el) => el.remove()); tiles.clear(); }
    tiles.forEach((el, tile) => el.classList.toggle('is-gone', !live.has(tile)));
    for (const [tile, value, x, y] of frame.t) {
      let el = tiles.get(tile);
      if (!el) { el = document.createElement('b'); tiles.set(tile, el); element.append(el); }
      if (el.dataset.v !== String(value)) {
        const grew = Boolean(el.dataset.v), style = TILE_STYLES[value];
        el.dataset.v = String(value); el.textContent = String(value); el.style.background = style.bg; el.style.color = style.fg; el.classList.toggle('is-grown', grew);
      } else el.classList.remove('is-grown');
      el.style.setProperty('--x', String(x)); el.style.setProperty('--y', String(y));
      if (frame.pin === tile) { if (!el.querySelector('svg')) el.insertAdjacentHTML('beforeend', PIN_SVG); } else el.querySelector('svg')?.remove();
    }
    hand.textContent = frame.hand ? HAND[frame.hand] : ''; hand.dataset.hand = frame.hand ?? '';
    broom.classList.toggle('is-on', Boolean(frame.broom));
    at = (at + 1) % frames.length;
    timer = window.setTimeout(show, frame.ms);
  };
  show();
  return { element, stop() { if (timer !== undefined) window.clearTimeout(timer); timer = undefined; } };
}

export const POWER_CSS = `
/* isolate: the board's layers (card, panels, effects) stay among themselves, under the shell's pause overlay and its Resume button. */
.merge-game .m48-table{isolation:isolate;position:relative;display:grid;justify-items:center;gap:12px;width:min(100%,440px)}
.game-stage.is-immersive.merge-game .m48-table{width:100%;max-width:440px}
.merge-game .m48-powers{display:flex;justify-content:center;gap:14px;width:min(100%,440px)}
.merge-game .m48-powers button{position:relative;display:grid;place-items:center;width:46px;height:46px;padding:0;border:0;border-radius:50%;background:#182039;color:#70F0C2;font-weight:900;font-size:.92rem;touch-action:manipulation}
.merge-game .m48-powers button::before{content:'';position:absolute;inset:0;border-radius:50%;border:2px solid #52617f}
.merge-game .m48-powers button.is-locked{background:#1c2542;border-radius:12px;color:#A8B1C5}.merge-game .m48-powers button.is-locked::before{border-radius:12px;border-color:#273149}
.merge-game .m48-powers button[data-power=pin]:not(.is-locked)::before{border:0;background:conic-gradient(#FF7A88 calc(var(--p,1)*360deg),#273149 0);-webkit-mask:radial-gradient(closest-side,#0000 calc(100% - 3px),#000 0);mask:radial-gradient(closest-side,#0000 calc(100% - 3px),#000 0)}
.merge-game .m48-powers button.is-empty svg{opacity:.35}
.merge-game .m48-powers button[data-power=sweep]{color:#FFDA74}.merge-game .m48-powers button[data-power=ricochet]{color:#A2D4FF}.merge-game .m48-powers button.is-locked{color:#A8B1C5}
.merge-game .m48-powers button:focus-visible{outline:3px solid #70F0C2;outline-offset:2px}
.merge-game .m48-gift{margin-left:-2px;font-size:1.05rem;letter-spacing:0}
.merge-game .merge-tile.is-pinned{transform:translateY(2px);box-shadow:inset 0 0 0 3px #FF4D5E,inset 0 3px 6px #0005}
.merge-game .m48-pin{position:absolute;left:-7%;top:-13%;width:44%;height:44%;pointer-events:none}.merge-game .m48-pin svg{display:block;width:100%;height:100%}
.merge-game .m48-cursor{position:absolute;z-index:3;width:calc(var(--cell));height:calc(var(--cell));left:calc(var(--g) + var(--x)*(var(--cell) + var(--g)));top:calc(var(--g) + var(--y)*(var(--cell) + var(--g)));border-radius:12px;outline:4px solid #FF7A88;outline-offset:1px;pointer-events:none}
.merge-game .m48-fx .m48-chain{position:absolute;padding:4px 11px;border:2px solid #70F0C2;border-radius:99px;background:#12192A;white-space:nowrap;color:#FFF;font-size:1.05rem;font-weight:900;line-height:1.2}
.merge-game .m48-fx .m48-broom{position:absolute;top:0;bottom:0;left:0;width:26%;display:grid;place-items:center;color:#FFDA74;background:linear-gradient(90deg,#FFDA7400,#FFDA7466)}.merge-game .m48-fx .m48-broom svg{width:64px;height:64px;filter:drop-shadow(0 2px 4px #000a)}
.merge-game .m48-find{position:absolute;left:8px;right:8px;top:8px;z-index:5;display:grid;grid-template-columns:minmax(0,1fr);justify-items:center;gap:8px;padding:10px 12px 12px;border:2px solid #70F0C2;border-radius:16px;background:#12192A;box-shadow:0 14px 40px #000c;text-align:center;cursor:pointer}
.merge-game .m48-find-x{position:absolute;top:4px;right:10px;color:#A8B1C5;font-size:1.4rem;line-height:1}
.merge-game .m48-find p{display:flex;max-width:100%;padding:0 16px;align-items:center;justify-content:center;gap:8px;margin:0;color:#F7F9FF;font-weight:800;font-size:1rem;line-height:1.25}
.merge-game .m48-find p svg{flex:none;width:28px;height:28px;color:#70F0C2}
.merge-game .m48-demo{--c:clamp(30px,11vw,44px);--d:5px;position:relative;width:calc(4*var(--c) + 3*var(--d));height:calc(var(--rows)*(var(--c) + var(--d)) - var(--d));margin:2px 34px}
.merge-game .m48-demo i,.merge-game .m48-demo b{position:absolute;width:var(--c);height:var(--c);left:calc(var(--x)*(var(--c) + var(--d)));top:calc(var(--y)*(var(--c) + var(--d)));border-radius:8px}
.merge-game .m48-demo i{background:#1c2542}
.merge-game .m48-demo b{display:grid;place-items:center;font-size:1.05rem;font-weight:900;z-index:1}
.merge-game .m48-demo b svg{position:absolute;left:-8%;top:-22%;width:56%;height:56%}
.merge-game .m48-demo b.is-gone{opacity:0;transform:scale(.3)}
.merge-game .m48-demo-hand{position:absolute;z-index:3;top:50%;color:#FFDA74;font-size:2rem;font-weight:900;line-height:1;transform:translateY(-50%)}
.merge-game .m48-demo-hand[data-hand=left]{left:-34px}.merge-game .m48-demo-hand[data-hand=right]{right:-34px}.merge-game .m48-demo-hand[data-hand=tap]{left:calc(var(--c)*.5);top:calc(var(--c)*.95)}
.merge-game .m48-demo-broom{position:absolute;z-index:2;left:-10%;bottom:-4px;color:#FFDA74;opacity:0}.merge-game .m48-demo-broom svg{width:40px;height:40px}
.merge-game .m48-demo-broom.is-on{opacity:1;left:85%}
.merge-game.is-motion .m48-demo b{transition:left .24s ease-out,top .24s ease-out,opacity .3s,transform .3s}
.merge-game.is-motion .m48-demo b.is-grown{animation:m48-grow .3s ease-out}
.merge-game.is-motion .m48-demo-broom.is-on{transition:left .6s linear}
.merge-game.is-motion .m48-find{animation:m48-find .28s .3s ease-out both}
@keyframes m48-grow{40%{transform:scale(1.22)}}
@keyframes m48-find{from{opacity:0;transform:translateY(-26px) scale(.9)}}
`;
