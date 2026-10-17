export type AshfallSolid = { x: number; y: number; w: number; h: number; kind: string; oneway?: boolean };
export type AshfallZone = { id: string; name: string; sub: string; start: number; end: number; chapter: string; pit: string; fog: string; grade: string; ambient: number; hotAsh?: boolean };
export type AshfallLevel = {
  index: number;
  numeral: string;
  WORLD_END: number;
  ARENA: { left: number; right: number; trigger: number };
  ZONES: AshfallZone[];
  zoneIndexAt(x: number): number;
  buildSolids(): AshfallSolid[];
  PITS: { x: number; w: number; zone: number }[];
  ENEMIES: [string, number][];
  MEDKITS: [number, number][];
  CHECKPOINTS: number[];
  LIGHTS: { x: number; y: number; r: number; kind: string; tint?: string }[];
  PROPS: [string, number][];
  AMBUSHES: { x: number; l: number; r: number; wave: [string, number][] }[];
  enemyHp: number;
  tagline: string;
  boss: { variant: string; armor: number; hp: number; name: string; sub: string; bar2: string; card2: string; sub2: string };
  victory: { title: string; sub: string };
};

export const VIEW_W: number;
export const VIEW_H: number;
export const FLOOR: number;
export const LEVEL1: AshfallLevel;
