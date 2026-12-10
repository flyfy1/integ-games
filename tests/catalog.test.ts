import { describe, expect, it } from 'vitest';
import { arcade, catalog, categoryInfo, countWord, featuredSlugs, findGame, gamesInCategory, isListed, recommendationsFor } from '../src/core/catalog';

describe('arcade catalog', () => {
  it('contains exactly the 30 launch cabinets with unique slugs', () => {
    expect(catalog).toHaveLength(34);
    expect(new Set(catalog.map((game) => game.slug)).size).toBe(34);
  });

  it('spells the arcade count instead of typing it', () => {
    expect(countWord(16)).toBe('Sixteen');
    expect(countWord(9)).toBe('Nine');
    expect(countWord(31)).toBe('31');
  });

  it('finds the reference game by route slug', () => {
    expect(findGame('merge-2048')?.title).toBe('Merge 2048');
  });

  it('lists the featured cabinets in order and keeps the rest installed but hidden', () => {
    expect(arcade.map((game) => game.slug)).toEqual([...featuredSlugs]);
    expect(arcade).toHaveLength(18);
    expect(new Set(featuredSlugs).size).toBe(18);
    expect(isListed('ashfall')).toBe(true);
    expect(isListed('snake')).toBe(false);
    expect(findGame('snake')?.title).toBe('Neon Snake');
    const listedByCategory = Object.keys(categoryInfo).flatMap((category) => gamesInCategory(category as keyof typeof categoryInfo));
    expect(listedByCategory.map((game) => game.slug).sort()).toEqual([...featuredSlugs].sort());
    for (const category of Object.keys(categoryInfo)) expect(gamesInCategory(category as keyof typeof categoryInfo).length).toBeGreaterThanOrEqual(2);
  });

  it('only ever recommends listed cabinets, four at a time, even from a hidden game', () => {
    for (const game of catalog) {
      const picks = recommendationsFor(game);
      expect(picks).toHaveLength(4);
      expect(new Set(picks.map((item) => item.slug)).size).toBe(4);
      expect(picks.every((item) => isListed(item.slug) && item.slug !== game.slug)).toBe(true);
    }
    for (const game of arcade) expect(recommendationsFor(game).map((item) => item.slug)).toEqual(game.recommendations);
  });

  it('gives every game one category, two traits, and four valid editorial recommendations', () => {
    const slugs = new Set(catalog.map((game) => game.slug));
    for (const game of catalog) {
      expect(categoryInfo[game.primaryCategory]).toBeDefined();
      expect(game.traits).toHaveLength(2);
      expect(new Set(game.traits).size).toBe(2);
      expect(game.recommendations).toHaveLength(4);
      expect(new Set(game.recommendations).size).toBe(4);
      expect(game.recommendations).not.toContain(game.slug);
      expect(game.recommendations.every((slug) => slugs.has(slug))).toBe(true);
    }
  });
});

describe('controller entry point', () => {
  it('is hidden only for pointer-first games', async () => {
    const { showsController } = await import('../src/core/catalog');
    for (const slug of ['midnight-kitchen', 'ant-raid', 'lantern-works', 'capital-quiz', 'pebble-putt', 'plus-pals']) expect(showsController(slug)).toBe(false);
    for (const slug of ['ashfall', 'block-drop', 'pelican-bike', 'arena']) expect(showsController(slug)).toBe(true);
  });
});

describe('catalog in Chinese', () => {
  const HAN = /[一-鿿]/;
  it('every game has a Chinese title, description, instructions, mechanic and two traits; the English fields hold no Chinese', async () => {
    const { gameText, cardLine, categoryText, countText, countWordZh } = await import('../src/core/catalog');
    for (const game of catalog) {
      for (const value of [game.zh.title, game.zh.description, game.zh.instructions, game.zh.mechanic, ...game.zh.traits]) expect(value, game.slug).toMatch(HAN);
      expect(game.zh.traits, game.slug).toHaveLength(2);
      for (const value of [game.title, game.description, game.instructions, game.mechanic, ...game.traits]) expect(value, game.slug).not.toMatch(HAN);
      expect(gameText(game, 'zh')).toBe(game.zh);
      expect(gameText(game, 'en').title).toBe(game.title);
      expect(cardLine(game, 'zh'), game.slug).toMatch(HAN);
      expect(cardLine(game, 'en'), game.slug).not.toMatch(HAN);
    }
    expect(new Set(catalog.map((game) => game.zh.title)).size).toBe(catalog.length);
    for (const category of Object.keys(categoryInfo) as (keyof typeof categoryInfo)[]) {
      expect(categoryText(category, 'zh').label).toMatch(HAN);
      expect(categoryText(category, 'zh').promise).toMatch(HAN);
      expect(categoryText(category, 'en')).toBe(categoryInfo[category]);
    }
    expect([0, 2, 9, 10, 11, 18, 20, 21, 36, 40, 99, 100].map(countWordZh)).toEqual(['零', '二', '九', '十', '十一', '十八', '二十', '二十一', '三十六', '四十', '九十九', '100']);
    expect(countText(18, 'en')).toBe('Eighteen');
    expect(countText(18, 'zh')).toBe('十八');
  });
  it('uses the names the games call themselves in Chinese', () => {
    const zh = (slug: string) => findGame(slug)?.zh.title;
    expect(['plus-pals', 'shove-pond', 'tide-bell', 'pebble-putt', 'lantern-works', 'ant-raid', 'frost-glide', 'midnight-kitchen', 'pad-pals', 'tank-clash', 'tank-brawl-opus', 'pelican-bike'].map(zh))
      .toEqual(['加加团', '荷塘推推蛙', '潮汐铃', '石子推杆', '灯笼工坊', '蚂蚁进攻', '冰湖灯灵', '深夜厨房', '手柄小伙伴', '双人坦克大战', '坦克大乱斗', '鹈鹕骑行记']);
  });
});
