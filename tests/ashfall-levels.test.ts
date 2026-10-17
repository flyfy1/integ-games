import { describe, expect, it } from 'vitest';
import { FLOOR, LEVEL1, type AshfallSolid as Solid } from '../src/games/ashfall/level.js';
import { LEVEL2 } from '../src/games/ashfall/level2.js';

const levels = [LEVEL1, LEVEL2];
const groundAt = (solids: Solid[], x: number) => solids.some((s) => !s.oneway && s.kind !== 'car' && x > s.x && x < s.x + s.w && s.y >= FLOOR - 60);

describe('ashfall level data', () => {
  it.each(levels.map((l) => [l.numeral, l] as const))('level %s has three titled zones that tile the world', (_n, level) => {
    expect(level.ZONES).toHaveLength(3);
    level.ZONES.forEach((z, i) => {
      expect(z.sub).toMatch(/\S \S/);
      expect(z.start).toBe(i === 0 ? 0 : level.ZONES[i - 1].end);
    });
    expect(level.ZONES[2].end).toBe(level.WORLD_END);
    expect(level.ARENA.right).toBe(level.WORLD_END);
  });

  it.each(levels.map((l) => [l.numeral, l] as const))('level %s pits are real gaps and checkpoints stand on ground', (_n, level) => {
    const solids = level.buildSolids();
    for (const pit of level.PITS) expect(groundAt(solids, pit.x + pit.w / 2)).toBe(false);
    for (const cp of level.CHECKPOINTS) expect(groundAt(solids, cp)).toBe(true);
  });

  it.each(levels.map((l) => [l.numeral, l] as const))('level %s ambushes are sealed on open floor', (_n, level) => {
    const solids = level.buildSolids();
    expect(level.AMBUSHES.length).toBeGreaterThanOrEqual(2);
    if (level === LEVEL1) return; // level I predates the rule and stays untouched
    for (const a of level.AMBUSHES) {
      expect(a.x).toBeGreaterThan(a.l); expect(a.x).toBeLessThan(a.r);
      const blocks = solids.filter((s) => !s.oneway && s.y < FLOOR && s.x < a.r && s.x + s.w > a.l);
      expect(blocks).toEqual([]);
    }
  });

  it('level II ramps above level I', () => {
    const foes = (l: typeof LEVEL1) => l.ENEMIES.length + l.AMBUSHES.reduce((n, a) => n + a.wave.length, 0);
    expect(foes(LEVEL2)).toBeGreaterThan(foes(LEVEL1));
    expect(LEVEL2.enemyHp).toBeGreaterThan(LEVEL1.enemyHp);
    expect(LEVEL2.boss.armor + LEVEL2.boss.hp).toBeGreaterThan(LEVEL1.boss.armor + LEVEL1.boss.hp);
    expect(LEVEL2.boss.variant).toBe('reforged');
  });
});
