/** Geo Quiz question bank: the countries (countries.ts) and, here, the ones that have an outline. */
import { COUNTRIES, type CountryEntry } from './countries';
import { SHAPE_ROWS } from './shapes';

export * from './countries';

/** Countries that have a silhouette in shapes.ts, with the outline difficulty (not the capital difficulty). */
export type ShapeEntry = CountryEntry & { path: string };
const byIso = new Map(COUNTRIES.map((c) => [c.iso, c]));
export const SHAPE_COUNTRIES: readonly ShapeEntry[] = SHAPE_ROWS.map(([iso, difficulty, path]) => {
  const c = byIso.get(iso);
  if (!c) throw new Error(`Outline ${iso} has no matching country`);
  return { ...c, difficulty, path };
});
