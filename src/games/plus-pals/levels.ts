import { par } from './solver';
import type { LevelDef } from './types';

/**
 * The Plus Pals campaign: 5 worlds × 8 levels. Each world brings one idea in its first level in the plainest
 * form, varies it, and ends on a small boss. `scripts/plus-pals-grade.ts` prints the difficulty table these were
 * tuned with. `par` is never typed here: the solver fills it in below.
 *
 * A board is written the way it looks: rows split by '/', cells by spaces, '.' for an empty cell.
 */
export const WORLDS = [
  { id: 1, name: { en: 'Sprout Meadow', zh: '小芽草地' } },
  { id: 2, name: { en: 'Orchard', zh: '果园' } },
  { id: 3, name: { en: 'Pond', zh: '池塘' } },
  { id: 4, name: { en: 'Star Hill', zh: '星星山' } },
  { id: 5, name: { en: 'Moon', zh: '月亮' } }
] as const;

type Extra = { adjacency?: boolean; scissors?: number; teach?: { en: string; zh: string }; rain?: number; teachFrom?: string; demo?: boolean };
type Row = [board: string, monsters: number[], extra?: Extra];

/** The biggest number a world may show; also its merge cap. */
const CAPS = [5, 10, 10, 10, 20];

function board(text: string): Pick<LevelDef, 'cols' | 'rows' | 'pieces'> {
  const rows = text.split('/').map(r => r.trim().split(/\s+/));
  const cols = rows[0].length;
  const pieces: { value: number; cell: number }[] = [];
  rows.forEach((r, y) => {
    if (r.length !== cols) throw new Error(`plus-pals level "${text}": uneven rows`);
    r.forEach((c, x) => { if (c !== '.') pieces.push({ value: Number(c), cell: y * cols + x }); });
  });
  return { cols, rows: rows.length, pieces };
}

const CAMPAIGN: Row[][] = [
  // 1 Sprout Meadow: sums to 5. Two pals make one; then pick the right two.
  [
    ['1 . 2', [3], { teach: { en: 'Push two pals together. Then feed the monster!', zh: '把两只团子推到一起，再喂给小怪兽！' } }],
    ['2 . 2', [4]],
    ['. 2 .', [3], { rain: 1, demo: true }], // the rain cloud: one pal, so the cloud is the only other thing to touch
    ['1 . 2 / . 4 .', [3], { teach: { en: 'Three pals! Which two make 3?', zh: '三只团子！哪两只合起来是 3？' } }],
    ['2 1 . / . . 2', [4]],
    ['3 . 1', [5], { rain: 1 }],
    ['2 3 . / . 1 1', [5]],
    ['2 1 2 / . 3 .', [4]]
  ],
  // 2 Orchard: sums to 10. Extra pals, then three pals in a row.
  [
    ['6 . 5 / . 2 .', [7], { teach: { en: 'Bigger numbers now. Count the dots!', zh: '数字变大啦，数一数小圆点！' } }],
    ['3 4 . / . . 5', [9]],
    ['4 . .', [6], { rain: 2 }], // count on: four, five, six
    ['1 . 3 / . 2 .', [6], { teach: { en: 'This time it takes all three.', zh: '这一次，三只团子要一起来。' } }],
    ['4 . 6 / . 3 .', [10], { teachFrom: '4-1' }], // the first golden ten
    ['3 1 3 / . 3 .', [9]],
    ['. 8 .', [4, 4], { scissors: 1, teachFrom: '5-1', demo: true }], // the scissors; the chooser opens on 4 and 4
    ['1 5 . / 2 . 2', [9]]
  ],
  // 3 Pond: two monsters. Share the pals so both get fed.
  [
    ['1 2 . / . 3 .', [3, 3], { teach: { en: 'Two hungry monsters! Feed them both.', zh: '两只小怪兽都饿了，把它们都喂饱！' } }],
    ['1 2 / 3 4', [5, 5]],
    ['2 3 . / . 3 2', [4, 6]],
    ['6 2 . / 3 . 1', [5, 7]],
    ['6 . .', [4, 3], { scissors: 1, rain: 1 }], // both at once
    ['2 4 5 / 3 1 .', [7, 8]],
    ['5 1 4 / 5 2 .', [8, 9]],
    ['5 3 . / 2 1 5', [6, 8]]
  ],
  // 4 Star Hill: make ten. From 4-4 only neighbours can merge.
  [
    ['4 . 6', [10], { teach: { en: 'Make ten! Ten is golden.', zh: '凑成十！十是金色的。' } }],
    ['3 5 . / . . 7', [10]],
    ['1 2 / 8 9', [10, 10]],
    ['3 . 7 / . . 3', [10], { adjacency: true, teach: { en: 'Now pals only hug the pal right next to them.', zh: '现在，团子只能和紧挨着的团子抱抱。' } }],
    ['5 2 / 3 .', [10], { adjacency: true }],
    ['6 3 / 1 4', [10], { adjacency: true }],
    ['1 6 3 / 5 . 4', [10], { adjacency: true }],
    ['5 4 . / 1 8 2', [10, 10], { adjacency: true }]
  ],
  // 5 Moon: sums to 20. Scissors, then three monsters.
  [
    ['. 10 .', [5, 5], { scissors: 1, teach: { en: 'Snip! The scissors cut a pal in two.', zh: '咔嚓！剪刀能把一只团子剪成两只。' } }],
    ['9 . 8', [12], { scissors: 1 }],
    ['11 . 12 / 6 . 7', [11, 12, 13], { teach: { en: 'Three monsters! Give each one its number.', zh: '三只小怪兽！每一只都要吃到自己的数字。' } }],
    ['1 5 7 / 2 6 .', [7, 7, 7]],
    ['8 . 4 / . 6 .', [6, 6, 6], { scissors: 1 }],
    ['12 . 9', [8, 13], { scissors: 1 }],
    ['2 7 4 / 6 3 9', [9, 10, 12]],
    ['5 8 6 / 10 . 7', [11, 12, 13], { scissors: 1 }]
  ]
];

export const LEVELS: readonly LevelDef[] = CAMPAIGN.flatMap((rows, w) => rows.map(([text, monsters, extra = {}], i): LevelDef => {
  const puzzle = { ...board(text), monsters, cap: CAPS[w], adjacency: extra.adjacency ?? false, scissors: extra.scissors ?? 0, ...(extra.rain ? { rain: extra.rain } : {}) };
  return { ...puzzle, id: `${w + 1}-${i + 1}`, world: w + 1, par: par(puzzle), ...(extra.teach ? { teach: extra.teach } : {}), ...(extra.teachFrom ? { teachFrom: extra.teachFrom } : {}), ...(extra.demo ? { demo: true } : {}) };
}));

/** The six levels whose puzzle was replaced on 2026-12-23 (same ids, same stars): the map sparkles on them until they have been opened. */
export const RENEWED: readonly string[] = ['1-3', '1-6', '2-3', '2-5', '2-7', '3-5'];

export const levelById = (id: string) => LEVELS.find(l => l.id === id);
export const levelsOfWorld = (world: number) => LEVELS.filter(l => l.world === world);
/** The teaching line of a level and the level whose recording says it: its own, or the one it borrows. */
export function teachOf(level: LevelDef): { id: string; teach: { en: string; zh: string } } | undefined {
  const from = level.teach ? level : level.teachFrom ? levelById(level.teachFrom) : undefined;
  return from?.teach ? { id: from.id, teach: from.teach } : undefined;
}
/** The level after this one, across worlds; null after the last. */
export function nextLevelId(id: string): string | null {
  const i = LEVELS.findIndex(l => l.id === id);
  return i >= 0 && i + 1 < LEVELS.length ? LEVELS[i + 1].id : null;
}
