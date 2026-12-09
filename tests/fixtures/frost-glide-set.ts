import type { ChapterData } from '../../src/games/frost-glide/level-data';

/** A two-move board (right, then down into the gate); `k` only changes its width, so every k has its own id. */
export const board = (k: number): string[] => [`S${'.'.repeat(k + 1)}`, `${'#'.repeat(k + 1)}E`];

/**
 * A small synthetic set for the shell tests, so they do not depend on the shipped content: three chapters of 2, 3
 * and 2 levels (par 2 each), with and without names, tips, icons and a chapter blurb.
 */
export const FIXTURE: ChapterData[] = [
  {
    name: { en: 'Alpha', zh: '甲章' }, blurb: { en: 'Where it starts.', zh: '从这里开始。' },
    levels: [
      { rows: board(1), par: 2, name: { en: 'Named One', zh: '有名一' }, tip: { en: 'A <b>tip</b> in English.', zh: '中文<b>提示</b>。' }, icon: 'slide' },
      { rows: board(2), par: 2 }
    ]
  },
  {
    name: { en: 'Beta', zh: '乙章' },
    levels: [
      { rows: board(3), par: 2, tip: { en: 'A tip with no icon.', zh: '没有图标的提示。' } },
      { rows: board(4), par: 2, name: { en: 'Named Four', zh: '有名四' } },
      { rows: board(5), par: 2 }
    ]
  },
  { name: { en: 'Gamma', zh: '丙章' }, levels: [{ rows: board(6), par: 2 }, { rows: board(7), par: 2 }] }
];
