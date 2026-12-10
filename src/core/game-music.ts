import type { GameCategory } from './game-types';
import { catalog } from './catalog';
import type { MusicTrackId } from './music-tracks';

/**
 * Which background music a game gets: the one place to change it.
 * A game gets the mood of its category unless it is listed in `gameMusic`. `'none'` = the shell plays nothing:
 * for games that bring their own music, or whose own sound is the music.
 */
export type GameMusic = MusicTrackId | 'none';

export const categoryMusic: Readonly<Record<GameCategory, MusicTrackId>> = {
  'puzzle-strategy': 'calm',
  'match-build': 'bright',
  'quick-reflex': 'quick',
  'action-adventure': 'drive'
};

export const gameMusic: Readonly<Record<string, GameMusic>> = {
  // They have a score of their own
  'midnight-kitchen': 'none', // its own sequenced score that follows the fight, with its own volume
  'ant-raid': 'none', // its own marching tune per scene, with its own music slider
  ashfall: 'none', // its own score per area and boss, over a wind bed
  'pelican-bike': 'none', // its own song per coast while riding
  // Their own sound is the music
  'lantern-works': 'none', // every machine plays a note on the beat: the factory is the tune
  'tide-bell': 'none', // the pitched bell over the sea's hush is the game's voice; a second key under it would clash
  // Young children, with a spoken voice over it
  'plus-pals': 'kids',
  'pad-pals': 'kids',
  // A party round one screen
  'shove-pond': 'cosy',
  // Fits another mood better than its category's
  arena: 'drive' // a survival fight, filed under quick reflex
};

/** The music for a game; `'none'` for a game the catalog does not know. */
export function musicFor(slug: string): GameMusic {
  if (Object.prototype.hasOwnProperty.call(gameMusic, slug)) return gameMusic[slug];
  const game = catalog.find((entry) => entry.slug === slug);
  return game ? categoryMusic[game.primaryCategory] : 'none';
}
