import type { GameServices } from '../../core/game-types';
import type { Cue, Lang } from './types';

/** PLACEHOLDER audio. The board agent replaces this file; the returned shape is the contract. */
export type PalsAudio = {
  cue(kind: Cue): void;
  /** Speak a short line (speechSynthesis). No-op when voice is off or unsupported. Cancels the line before it. */
  say(text: string, lang: Lang): void;
  /** "3 plus 2 is 5" / "3 加 2 等于 5". */
  sayMerge(a: number, b: number, lang: Lang): void;
  sayNumber(n: number, lang: Lang): void;
  setVoice(on: boolean): void;
  stop(): void;
};
export function createAudio(services: GameServices): PalsAudio {
  return { cue: kind => services.sound.play(kind === 'merge' ? 'merge' : kind === 'win' ? 'success' : kind === 'refuse' ? 'fail' : 'tap'), say() {}, sayMerge() {}, sayNumber() {}, setVoice() {}, stop() {} };
}
