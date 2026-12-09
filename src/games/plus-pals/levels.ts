import type { LevelDef } from './types';

/** PLACEHOLDER: three sample levels so the board and shell can run. The brain agent replaces this file. */
export const WORLDS = [
  { id: 1, name: { en: 'Sprout Meadow', zh: '小芽草地' } },
  { id: 2, name: { en: 'Orchard', zh: '果园' } },
  { id: 3, name: { en: 'Pond', zh: '池塘' } },
  { id: 4, name: { en: 'Star Hill', zh: '星星山' } },
  { id: 5, name: { en: 'Moon', zh: '月亮' } }
] as const;

export const LEVELS: readonly LevelDef[] = [
  { id: '1-1', world: 1, cols: 3, rows: 2, pieces: [{ value: 1, cell: 0 }, { value: 2, cell: 2 }], monsters: [3], cap: 5, adjacency: false, scissors: 0, par: 2, teach: { en: 'Push two pals together!', zh: '把两只团子推到一起！' } },
  { id: '2-1', world: 2, cols: 3, rows: 2, pieces: [{ value: 1, cell: 0 }, { value: 2, cell: 1 }, { value: 3, cell: 3 }, { value: 4, cell: 5 }], monsters: [6], cap: 10, adjacency: false, scissors: 0, par: 2 },
  { id: '3-1', world: 3, cols: 3, rows: 2, pieces: [{ value: 1, cell: 0 }, { value: 2, cell: 1 }, { value: 3, cell: 4 }], monsters: [3, 3], cap: 10, adjacency: false, scissors: 0, par: 3 }
];

export const levelById = (id: string) => LEVELS.find(l => l.id === id);
export const levelsOfWorld = (world: number) => LEVELS.filter(l => l.world === world);
