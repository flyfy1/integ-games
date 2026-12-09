/**
 * Frost Glide level set, shaped for the game: the content lives in level-data.ts (chapters of levels, plain data)
 * and this file numbers it. Any number of chapters and of levels per chapter works; an empty chapter is dropped.
 *
 * Progress and stats are saved per level by a hash of its rows, so moving a level to another chapter keeps its
 * record and replacing one level only forgets that level.
 */
import { CHAPTER_DATA, type ChapterData, type Icon, type LevelData, type Loc } from './level-data';

export type { ChapterData, Icon, LevelData, Loc };
export type LevelDef = LevelData & {
  /** Stable save key: a hash of the rows. */
  id: string;
  /** 0-based place in play order over the whole set (-1 for an ad-hoc board). */
  index: number;
  /** 0-based chapter, and 0-based place inside it. */
  chapter: number; pos: number;
};
export type Chapter = { index: number; name: Loc; blurb?: Loc; levels: LevelDef[] };

/** FNV-1a over the rows, base 36. */
export function levelId(rows: readonly string[]): string {
  let h = 0x811c9dc5;
  for (const ch of rows.join('/')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

/** Numbers chapter data in play order. Exported so tests can shape their own sets. */
export function buildChapters(data: readonly ChapterData[]): Chapter[] {
  const chapters: Chapter[] = [];
  let index = 0;
  for (const c of data) {
    if (!c.levels?.length) continue;
    const chapter: Chapter = { index: chapters.length, name: c.name, blurb: c.blurb, levels: [] };
    c.levels.forEach((d, pos) => chapter.levels.push({ ...d, id: levelId(d.rows), index: index++, chapter: chapter.index, pos }));
    chapters.push(chapter);
  }
  return chapters;
}

export const CHAPTERS: Chapter[] = buildChapters(CHAPTER_DATA);
/** Every level, in play order. */
export const LEVELS: LevelDef[] = CHAPTERS.flatMap(c => c.levels);
const BY_ID = new Map(LEVELS.map(l => [l.id, l]));
export const levelById = (id: string) => BY_ID.get(id);
/** The one way a level is numbered everywhere (HUD, win card, menu, stats): chapter-position, "3-4". */
export const levelCode = (lv: Pick<LevelDef, 'chapter' | 'pos'>) => `${lv.chapter + 1}-${lv.pos + 1}`;
