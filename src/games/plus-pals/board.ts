import type { GameServices } from '../../core/game-types';
import { monsterSvg, palSvg } from './art';
import type { PalsAudio } from './audio';
import { applyMove, initialState, isWon } from './rules';
import type { BoardHandle, BoardOptions, Move, State } from './types';

/**
 * PLACEHOLDER board: tap a pal, then tap another pal (merge) or a monster (feed). No animation, no drag, no
 * scissors UI. The board agent replaces this file; `createBoard`'s signature and BoardHandle are the contract.
 */
export function createBoard(host: HTMLElement, services: GameServices, audio: PalsAudio, options: BoardOptions): BoardHandle {
  void services;
  let opts = { ...options };
  let state: State = initialState(opts.puzzle);
  let history: State[] = [];
  let picked: number | null = null;
  let locked = false;
  let won = false;
  const root = document.createElement('div');
  root.dataset.ppBoard = '';
  if (opts.flipped) root.style.transform = 'rotate(180deg)';
  host.append(root);

  const commit = (move: Move, fromOutside = false): boolean => {
    const r = applyMove(state, move);
    if (!r.ok) { if (!fromOutside) { audio.cue('refuse'); opts.onRefused?.(r.why); } return false; }
    history.push(state); state = r.state;
    audio.cue(move.t === 'feed' ? 'munch' : 'merge');
    draw(); opts.onChange?.(state, move);
    if (!won && isWon(state)) { won = true; opts.onWin?.(state); }
    return true;
  };
  function draw() {
    root.innerHTML = '';
    const mons = document.createElement('div'); mons.style.cssText = 'display:flex;gap:12px;justify-content:center';
    state.monsters.forEach((m, i) => {
      const b = document.createElement('button'); b.type = 'button'; b.dataset.ppMonster = String(m.id); b.style.cssText = 'width:96px;height:96px;border:0;background:none';
      b.innerHTML = monsterSvg(opts.monsterSeeds?.[i] ?? i, m.fed ? 'happy' : 'hungry', m.fed ? undefined : m.want);
      b.onclick = () => { if (locked || picked === null) return; const p = picked; picked = null; commit({ t: 'feed', piece: p, monster: m.id }); draw(); };
      mons.append(b);
    });
    const grid = document.createElement('div'); grid.style.cssText = `display:grid;grid-template-columns:repeat(${state.cols},72px);gap:8px;justify-content:center;margin-top:12px`;
    for (let c = 0; c < state.cols * state.rows; c += 1) {
      const p = state.pieces.find(q => q.cell === c);
      const b = document.createElement('button'); b.type = 'button'; b.style.cssText = `width:72px;height:72px;border:0;border-radius:16px;background:${p && picked === p.id ? '#fff3' : '#0001'}`;
      if (p) {
        b.dataset.ppPal = String(p.id); b.dataset.value = String(p.value); b.innerHTML = palSvg(p.value, { dots: opts.showDots });
        b.onclick = () => {
          if (locked) return;
          if (picked === null || picked === p.id) { picked = picked === p.id ? null : p.id; audio.cue('pick'); draw(); return; }
          const a = picked; picked = null; commit({ t: 'merge', a, b: p.id }); draw();
        };
      }
      grid.append(b);
    }
    root.append(mons, grid);
  }
  draw();
  return {
    getState: () => state,
    applyMove: move => commit(move, true),
    undo() { const prev = history.pop(); if (!prev || won) return false; state = prev; picked = null; audio.cue('undo'); draw(); opts.onChange?.(state, null); return true; },
    canUndo: () => history.length > 0 && !won,
    reset() { state = initialState(opts.puzzle); history = []; picked = null; won = false; draw(); opts.onChange?.(state, null); },
    hint() {}, armScissors() {},
    setLocked(v) { locked = v; },
    setOptions(patch) { opts = { ...opts, ...patch }; draw(); },
    destroy() { root.remove(); }
  };
}
