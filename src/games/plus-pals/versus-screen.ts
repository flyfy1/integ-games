import type { GameServices } from '../../core/game-types';
import type { PalsAudio } from './audio';
import type { I18n } from './i18n';
import { iconSvg } from './icons';
import type { Tier } from './progress';

/**
 * Versus / 对战. PLACEHOLDER for the second wave: today it only says "coming soon". Whoever builds Versus fills in
 * `openVersus`; the shell gives it a host that covers the whole game, and expects back a function that tears
 * everything down (listeners, timers, boards). Call `ctx.exit()` to go back to the home screen.
 */
export type VersusContext = {
  services: GameServices;
  audio: PalsAudio;
  i18n: I18n;
  tier: Tier;
  dots: boolean;
  voice: boolean;
  exit(): void;
};

export function openVersus(host: HTMLElement, ctx: VersusContext): () => void {
  const box = document.createElement('div');
  box.className = 'pp-versus';
  box.innerHTML = `<div class="pp-versus-art">${iconSvg('versus')}</div><h2></h2><p></p><button type="button" class="pp-big" data-versus-exit>${iconSvg('back')}<b></b></button>`;
  box.querySelector('h2')!.textContent = ctx.i18n.t('versusTitle');
  box.querySelector('p')!.textContent = ctx.i18n.t('versusSoon');
  box.querySelector('b')!.textContent = ctx.i18n.t('back');
  const onClick = () => { ctx.audio.cue('tap'); ctx.exit(); };
  const button = box.querySelector<HTMLButtonElement>('[data-versus-exit]')!;
  button.addEventListener('click', onClick);
  host.append(box);
  return () => { button.removeEventListener('click', onClick); box.remove(); };
}
