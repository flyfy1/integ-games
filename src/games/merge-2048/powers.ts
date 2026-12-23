/**
 * Pure rules of the Powers board (机关). It starts as plain 2048; the biggest tile of the game switches abilities on:
 * chains from 16, the pin from 64, the sweep from 256. Every other board keeps using `resolveMove` in logic.ts.
 */
import { SIZE, boardFromTiles, lineCells, openCells, resolveMove, type Cell, type Direction, type Motion, type MoveResult, type Tile } from './logic';

export type PowerId = 'chain' | 'pin' | 'sweep';
export const POWER_ORDER: readonly PowerId[] = ['chain', 'pin', 'sweep'];
/** The biggest tile of the game that switches each ability on. Derived from `peak`, so nothing extra is saved. */
export const POWER_AT: Readonly<Record<PowerId, number>> = { chain: 16, pin: 64, sweep: 256 };
export const powerOn = (power: PowerId, peak: number) => peak >= POWER_AT[power];
/** The ability a rise of the biggest tile from `from` to `to` switches on, if any. */
export const powerGained = (from: number, to: number): PowerId | undefined => POWER_ORDER.find((id) => from < POWER_AT[id] && to >= POWER_AT[id]);

/** Moves that bring a used pin back, and the links a chain needs before it sweeps the board. */
export const PIN_CHARGE = 12;
export const SWEEP_CHAIN = 3;
/** `charge` stays full while the pin sits on a tile; it is spent by the move that uses it. */
export type PinState = { pin: Cell | null; charge: number };
export const freshPin = (): PinState => ({ pin: null, charge: PIN_CHARGE });

/** One beat of a move: where every tile slides, and what is on the board once the merges of this beat are done. */
export type Stage = { motions: Motion[]; tiles: Tile[]; merges: number[]; gained: number };
export type ChainResult = MoveResult & {
  stages: Stage[];
  /** The longest chain of this move (1 = plain merges only) and the tile it ended in. */
  chain: number; chainTile?: Tile;
  /** Tiles this move merged, and how many links ended on the pinned cell. */
  links: Map<number, number>; pinChain: number;
};

type Node = { tile: Omit<Tile, 'x' | 'y'>; depth: number; from?: readonly [Node, Node] };

/**
 * Slides every line towards `direction`, and a merged tile goes on merging as long as the next one matches it.
 * The pinned tile stays where it is: tiles in front of it slide on without it, tiles behind it stop against it or merge into it.
 */
export function resolveMoveChained(source: Tile[], direction: Direction, nextId: () => number, size = SIZE, pin: Cell | null = null): ChainResult {
  const runs: Array<{ cells: Cell[]; stack: Node[] }> = [];
  for (let line = 0; line < size; line++) {
    const cells = lineCells(direction, line, size), at = pin ? cells.findIndex((c) => c.x === pin.x && c.y === pin.y) : -1;
    for (const part of at > 0 ? [cells.slice(0, at), cells.slice(at)] : [cells]) {
      const stack: Node[] = [];
      for (const cell of part) {
        const tile = source.find((t) => t.x === cell.x && t.y === cell.y);
        if (!tile) continue;
        stack.push({ tile: { id: tile.id, value: tile.value }, depth: 0 });
        while (stack.length > 1 && stack[stack.length - 1].tile.value === stack[stack.length - 2].tile.value) {
          const back = stack.pop()!, front = stack.pop()!;
          stack.push({ tile: { id: nextId(), value: front.tile.value * 2 }, depth: Math.max(front.depth, back.depth) + 1, from: [front, back] });
        }
      }
      runs.push({ cells: part, stack });
    }
  }
  const beats = Math.max(1, ...runs.flatMap((run) => run.stack.map((node) => node.depth)));
  /** The tiles a node still consists of after `beat` beats, front first. */
  const open = (node: Node, beat: number): Node[] => (node.depth <= beat || !node.from ? [node] : [...open(node.from[0], beat), ...open(node.from[1], beat)]);
  const stages: Stage[] = [];
  for (let beat = 1; beat <= beats; beat++) {
    const stage: Stage = { motions: [], tiles: [], merges: [], gained: 0 };
    for (const { cells, stack } of runs) {
      stack.flatMap((node) => open(node, beat)).forEach((node, index) => {
        const { x, y } = cells[index];
        stage.tiles.push({ ...node.tile, x, y });
        if (node.depth === beat) { stage.merges.push(node.tile.id); stage.gained += node.tile.value; }
        for (const part of open(node, beat - 1)) stage.motions.push({ id: part.tile.id, x, y });
      });
    }
    stages.push(stage);
  }
  const last = stages[stages.length - 1], nodes = runs.flatMap((run) => run.stack), gained = stages.reduce((sum, stage) => sum + stage.gained, 0);
  const longest = nodes.reduce<Node | undefined>((best, node) => (node.depth > (best?.depth ?? 0) || (best && node.depth === best.depth && node.tile.value > best.tile.value) ? node : best), undefined);
  const links = new Map(nodes.filter((node) => node.depth > 0).map((node) => [node.tile.id, node.depth]));
  const onPin = pin && last.tiles.find((tile) => tile.x === pin.x && tile.y === pin.y);
  const changed = gained > 0 || stages[0].motions.some((motion) => { const old = source.find((tile) => tile.id === motion.id)!; return old.x !== motion.x || old.y !== motion.y; });
  return {
    tiles: last.tiles.map((tile) => ({ ...tile })), board: boardFromTiles(last.tiles, size), gained, changed, motions: stages[0].motions, merges: [...links.keys()],
    stages, chain: longest?.depth ?? 0, chainTile: longest && last.tiles.find((tile) => tile.id === longest.tile.id), links, pinChain: onPin ? links.get(onPin.id) ?? 0 : 0
  };
}

/** A slide on the Powers board: exactly the classic one until chains are on. */
export function resolvePowerMove(source: Tile[], direction: Direction, nextId: () => number, peak: number, pin: Cell | null = null, size = SIZE): ChainResult {
  if (powerOn('chain', peak)) return resolveMoveChained(source, direction, nextId, size, powerOn('pin', peak) ? pin : null);
  const plain = resolveMove(source, direction, nextId, size), links = new Map(plain.merges.map((id) => [id, 1]));
  return { ...plain, stages: [{ motions: plain.motions, tiles: plain.tiles.map((tile) => ({ ...tile })), merges: plain.merges, gained: plain.gained }], chain: plain.merges.length ? 1 : 0, chainTile: undefined, links, pinChain: 0 };
}

/** The pin after a move that changed the board. A chain that ends on the pinned tile hands it straight back. */
export function pinAfterMove(state: PinState, peak: number, pinChain: number): PinState & { ricochet: boolean } {
  if (!powerOn('pin', peak)) return { ...freshPin(), ricochet: false };
  if (!state.pin) return { pin: null, charge: Math.min(PIN_CHARGE, state.charge + 1), ricochet: false };
  const ricochet = pinChain >= 2;
  return { pin: null, charge: ricochet ? PIN_CHARGE : 0, ricochet };
}

/** Tiles a long chain sweeps away: all of the smallest value, never the chained tile itself, and never down to a single tile. */
export function sweptTiles(tiles: readonly Tile[], links: ReadonlyMap<number, number>, peak: number): Tile[] {
  if (!powerOn('sweep', peak)) return [];
  const chained = tiles.filter((tile) => (links.get(tile.id) ?? 0) >= SWEEP_CHAIN);
  if (!chained.length) return [];
  const least = Math.min(...tiles.map((tile) => tile.value)), swept = tiles.filter((tile) => tile.value === least && !chained.includes(tile));
  return tiles.length - swept.length >= 2 ? swept : [];
}

/**
 * How often a new tile is a 4: the classic one in ten until chains switch on, then one in four. Chains alone made
 * middling play last half as long again; more 4s take most of that back (simulated 2026-12-23, 600 games a policy).
 */
export const fourChance = (peak: number): number => (powerOn('chain', peak) ? 0.25 : 0.1);
export function spawnPowerTile(tiles: Tile[], random: () => number, nextId: () => number, peak: number, size = SIZE): Tile {
  const open = openCells(tiles, size), point = open[Math.floor(random() * open.length)];
  const tile = { id: nextId(), value: random() < 1 - fourChance(peak) ? 2 : 4, ...point };
  tiles.push(tile); return tile;
}

/** The pin as saved: a full charge when nothing was stored, and never a pin on an empty cell. */
export function readPin(saved: unknown, board: readonly (readonly number[])[]): PinState {
  const s = (saved ?? {}) as { pin?: Partial<Cell> | null; pinCharge?: unknown }, x = Number(s.pin?.x), y = Number(s.pin?.y);
  const charge = typeof s.pinCharge === 'number' && Number.isFinite(s.pinCharge) ? Math.max(0, Math.min(PIN_CHARGE, Math.floor(s.pinCharge))) : PIN_CHARGE;
  return { pin: s.pin && charge === PIN_CHARGE && board[y]?.[x] ? { x, y } : null, charge };
}
