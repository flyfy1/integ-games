import type { GameServices } from '../../core/game-types';
import { isLang } from './i18n';
import { LEVELS, RENEWED } from './levels';
import type { Find, Lang, LevelDef, Tier } from './types';

/**
 * Plus Pals progress: the save (versioned, tolerant of garbage), stars, unlock order and the parent-corner tiers.
 * Pure apart from `loadSave` / `writeSave`, which go through the shell's storage.
 */
export type { Tier };
export const TIERS: readonly Tier[] = ['sprout', 'sapling', 'tree'];
export const isTier = (v: unknown): v is Tier => v === 'sprout' || v === 'sapling' || v === 'tree';

/** How the hint button behaves: it waves by itself after a quiet while, it is simply there, or it has to be earned. */
export type HintMode = 'nudge' | 'button' | 'late';
export const TIER_DEFAULTS: Record<Tier, { dots: boolean; voice: boolean; hint: HintMode }> = {
  sprout: { dots: true, voice: true, hint: 'nudge' },
  sapling: { dots: true, voice: true, hint: 'button' },
  tree: { dots: false, voice: false, hint: 'late' }
};

export type Save = {
  v: 1;
  /** Best stars (1–3) per cleared level id. A cleared level is also that level's sticker. */
  stars: Record<string, number>;
  last?: string;
  lang?: Lang;
  tier: Tier;
  /** Parent overrides of the tier defaults; choosing a tier clears them. */
  voice?: boolean;
  dots?: boolean;
  /** Monster numbers on screen when a feed was refused (too many / too few): number → times. */
  missed: Record<string, number>;
  endlessBest: number;
};
export const SAVE_KEY = 'save';
export const emptySave = (): Save => ({ v: 1, stars: {}, tier: 'sprout', missed: {}, endlessBest: 0 });

/** Campaign order: by world, then as listed. Every screen walks this list, whatever its length. */
export const ordered = (levels: readonly LevelDef[] = LEVELS): LevelDef[] => [...levels].sort((a, b) => a.world - b.world);
const known = (id: string) => LEVELS.some(l => l.id === id);

export function parseSave(raw: unknown): Save {
  const save = emptySave();
  if (!raw || typeof raw !== 'object') return save;
  const r = raw as Record<string, unknown>;
  if (r.stars && typeof r.stars === 'object') {
    for (const [id, n] of Object.entries(r.stars as Record<string, unknown>)) if (typeof n === 'number' && Number.isFinite(n) && n >= 1 && known(id)) save.stars[id] = Math.min(3, Math.floor(n));
  }
  if (r.missed && typeof r.missed === 'object') {
    for (const [k, n] of Object.entries(r.missed as Record<string, unknown>)) if (/^\d{1,2}$/.test(k) && typeof n === 'number' && Number.isFinite(n) && n > 0) save.missed[k] = Math.floor(n);
  }
  if (typeof r.last === 'string' && known(r.last)) save.last = r.last;
  if (isLang(r.lang)) save.lang = r.lang;
  if (isTier(r.tier)) save.tier = r.tier;
  if (typeof r.voice === 'boolean') save.voice = r.voice;
  if (typeof r.dots === 'boolean') save.dots = r.dots;
  if (typeof r.endlessBest === 'number' && Number.isFinite(r.endlessBest) && r.endlessBest > 0) save.endlessBest = Math.floor(r.endlessBest);
  return save;
}
export function loadSave(services: GameServices): Save {
  try { return parseSave(services.storage.get<unknown>(SAVE_KEY, null)); } catch { return emptySave(); }
}
export function writeSave(services: GameServices, save: Save): void {
  try { services.storage.set(SAVE_KEY, save); } catch { /* storage full or blocked: play on */ }
}

/**
 * What this device has already shown: renewed levels that were opened (`seen`) and abilities already reported
 * (`did`). It stays on the device; losing it only means one more sparkle and one more report.
 */
export type Finds = { seen: string[]; did: Find[] };
export const FINDS_KEY = 'finds';
export function loadFinds(services: GameServices): Finds {
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  try { const r = services.storage.get<Partial<Finds> | null>(FINDS_KEY, null); return { seen: list(r?.seen), did: list(r?.did) as Find[] }; } catch { return { seen: [], did: [] }; }
}
export function writeFinds(services: GameServices, finds: Finds): void {
  try { services.storage.set(FINDS_KEY, finds); } catch { /* storage full or blocked: play on */ }
}
/** A renewed level this device has not opened yet. */
export const isNews = (id: string, finds: Finds) => RENEWED.includes(id) && !finds.seen.includes(id);

/** The helpers in force: the tier's defaults unless the parent flipped a switch. */
export function settingsOf(save: Save): { dots: boolean; voice: boolean; hint: HintMode } {
  const d = TIER_DEFAULTS[save.tier];
  return { dots: save.dots ?? d.dots, voice: save.voice ?? d.voice, hint: d.hint };
}

/** 1 for clearing, 2 without a hint, 3 without a hint in par moves or fewer (undone moves never count). */
export function starsFor(run: { hinted: boolean; moves: number; par: number }): 1 | 2 | 3 {
  if (run.hinted) return 1;
  return run.moves <= run.par ? 3 : 2;
}

export const totalStars = (save: Save) => LEVELS.reduce((n, l) => n + (save.stars[l.id] ?? 0), 0);
export const clearedCount = (save: Save) => LEVELS.filter(l => save.stars[l.id] !== undefined).length;

/** Levels open in order: the first one, any cleared one, and the one after a cleared one. A world opens with its first level. */
export function unlockedIds(stars: Record<string, number>, levels: readonly LevelDef[] = LEVELS): Set<string> {
  const open = new Set<string>(), list = ordered(levels);
  list.forEach((l, i) => { if (i === 0 || stars[l.id] !== undefined || stars[list[i - 1].id] !== undefined) open.add(l.id); });
  return open;
}
export function worldOpen(world: number, stars: Record<string, number>, levels: readonly LevelDef[] = LEVELS): boolean {
  const first = ordered(levels).find(l => l.world === world);
  return !!first && unlockedIds(stars, levels).has(first.id);
}
export function worldComplete(world: number, stars: Record<string, number>, levels: readonly LevelDef[] = LEVELS): boolean {
  const own = levels.filter(l => l.world === world);
  return own.length > 0 && own.every(l => stars[l.id] !== undefined);
}
/** The big play button's target: the first level not cleared yet (the last one again when everything is). */
export function nextUnplayed(save: Save, levels: readonly LevelDef[] = LEVELS): LevelDef | undefined {
  const list = ordered(levels);
  return list.find(l => save.stars[l.id] === undefined) ?? list[list.length - 1];
}
export function levelAfter(id: string, levels: readonly LevelDef[] = LEVELS): LevelDef | undefined {
  const list = ordered(levels), i = list.findIndex(l => l.id === id);
  return i < 0 ? undefined : list[i + 1];
}

/** A level's monster: its place in campaign order, so the same level always has the same friend and sticker. */
export function levelSeed(id: string, levels: readonly LevelDef[] = LEVELS): number {
  return Math.max(0, ordered(levels).findIndex(l => l.id === id));
}
/** One seed per monster of a level; the first is the level's sticker. */
export function monsterSeeds(id: string, count: number, levels: readonly LevelDef[] = LEVELS): number[] {
  const base = levelSeed(id, levels);
  return Array.from({ length: count }, (_, i) => base + i * 17);
}

export function noteMissed(save: Save, wants: readonly number[]): void {
  for (const n of new Set(wants)) if (Number.isInteger(n) && n > 0 && n < 100) save.missed[String(n)] = (save.missed[String(n)] ?? 0) + 1;
}
export function topMissed(save: Save, count = 3): { n: number; times: number }[] {
  return Object.entries(save.missed).map(([k, times]) => ({ n: Number(k), times })).sort((a, b) => b.times - a.times || a.n - b.n).slice(0, count);
}
