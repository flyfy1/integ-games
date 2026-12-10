import type { GameCatalogEntry, GameCategory, GameModule, GameModuleCategory, GameModuleLoader, ProgressAdapter } from './game-types';
import rawCatalogRows from './catalog-data.json';

type CatalogGame = GameCatalogEntry;
type CatalogRow = [string, string, GameModuleCategory, string, string, string, string, GameCategory, [string, string], [string, string, string, string]];

const catalogRows = rawCatalogRows as unknown as readonly CatalogRow[];

export const catalog: readonly CatalogGame[] = catalogRows.map(([slug, title, category, description, instructions, accent, mechanic, primaryCategory, traits, recommendations]) => ({
  slug, title, category: category as GameModuleCategory, description, instructions, accent, mechanic,
  primaryCategory: primaryCategory as GameCategory,
  traits,
  recommendations
}));

/**
 * The cabinets the arcade lists, in display order (the home page derives its count from this list). Every other catalog entry stays installed and playable
 * from its direct link, but is hidden from the home grid, search, category counts and recommendations.
 */
/** Pointer-first games where a controller is a poor fit: the play page hides its controller entry point. */
export const noControllerSlugs: ReadonlySet<string> = new Set(['midnight-kitchen', 'ant-raid', 'lantern-works', 'capital-quiz', 'pebble-putt', 'plus-pals']);
export function showsController(slug: string): boolean { return !noControllerSlugs.has(slug); }

export const featuredSlugs = ['shove-pond', 'tide-bell', 'frost-glide', 'pebble-putt', 'plus-pals', 'midnight-kitchen', 'lantern-works', 'ant-raid', 'ashfall', 'pelican-bike', 'tank-brawl-opus', 'arena', 'block-drop', 'fruit-merge', 'merge-2048', 'capital-quiz', 'tank-clash', 'pad-pals'] as const;
const featuredSet = new Set<string>(featuredSlugs);

export function isListed(slug: string): boolean { return featuredSet.has(slug); }

/** Card lines with a voice for the polished games; every other card shows its mechanic. */
export const taglines: Readonly<Record<string, string>> = {
  'shove-pond': 'Friendship-tested. Results vary.',
  'tide-bell': 'A raincoat, a bell, and a sea that does as it is told.',
  'frost-glide': 'A small lantern on a big lake. It stops when the ice says so.',
  'plus-pals': 'Three plus two is one happy monster.'
};

const NUMBER_WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen', 'Twenty'];
/** "Sixteen" for 16: the arcade's count, spelled out for the start of a sentence (digits past twenty). */
export function countWord(n: number): string { return NUMBER_WORDS[n] ?? String(n); }

/** The visible arcade: the featured cabinets in display order. */
export const arcade: readonly CatalogGame[] = featuredSlugs.map((slug) => {
  const game = catalog.find((entry) => entry.slug === slug);
  if (!game) throw new Error(`Featured game missing from catalog: ${slug}`);
  return game;
});

const loaders = import.meta.glob<{ default: GameModule }>('../games/*/index.ts');

export function gameLoader(slug: string): GameModuleLoader | undefined {
  return loaders[`../games/${slug}/index.ts`];
}

export async function loadGame(slug: string): Promise<GameModule> {
  const loader = gameLoader(slug);
  if (!loader) throw new Error(`Game module not installed: ${slug}`);
  const module = await loader();
  if (module.default.meta.slug !== slug) throw new Error(`Game module slug mismatch: ${slug}`);
  return module.default;
}

/** Level games keep their progress adapter in its own small file, so the shell can load it without the game. */
const adapterLoaders = import.meta.glob<{ default: ProgressAdapter }>('../games/*/progress-adapter.ts');
export function hasProgressAdapter(slug: string): boolean { return `../games/${slug}/progress-adapter.ts` in adapterLoaders; }
export async function loadProgressAdapter(slug: string): Promise<ProgressAdapter | undefined> {
  const loader = adapterLoaders[`../games/${slug}/progress-adapter.ts`];
  return loader ? (await loader()).default : undefined;
}

export function findGame(slug: string): CatalogGame | undefined {
  return catalog.find((game) => game.slug === slug);
}

export const categoryInfo: Record<GameCategory, { label: string; promise: string }> = {
  'puzzle-strategy': { label: 'Puzzle & Strategy', promise: 'Think, plan, remember, or deduce.' },
  'match-build': { label: 'Match & Build', promise: 'Combine pieces, clear patterns, and build upward.' },
  'quick-reflex': { label: 'Quick Reflex', promise: 'Short runs driven by timing and reactions.' },
  'action-adventure': { label: 'Action & Adventure', promise: 'Move through worlds, hazards, and escalating challenges.' }
};

export const categoryLabels: Record<GameCategory, string> = Object.fromEntries(
  Object.entries(categoryInfo).map(([key, value]) => [key, value.label])
) as Record<GameCategory, string>;

export function isGameCategory(value: string | null): value is GameCategory {
  return value !== null && value in categoryInfo;
}

export function gamesInCategory(category: GameCategory): readonly CatalogGame[] {
  return arcade.filter((game) => game.primaryCategory === category);
}

/** Up to four listed games to try next: the editorial picks that are still listed, topped up in arcade order. */
export function recommendationsFor(game: CatalogGame): readonly CatalogGame[] {
  const picks = game.recommendations.map((slug) => findGame(slug)).filter((item): item is CatalogGame => item !== undefined && item.slug !== game.slug && isListed(item.slug));
  for (const candidate of arcade) {
    if (picks.length >= 4) break;
    if (candidate.slug !== game.slug && !picks.includes(candidate)) picks.push(candidate);
  }
  return picks.slice(0, 4);
}
