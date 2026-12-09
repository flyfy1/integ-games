/**
 * Frost Glide level set: plain data, in play order. To change the set, edit only this array (any number of levels).
 *
 *   rows  the grid, see the legend in rules.ts
 *   par   the solver's shortest solution length; tests/frost-glide-rules.test.ts fails if it is not exact
 *         (print it with `npx vite-node scripts/frost-glide-lab.ts`)
 *   name  short level title
 *   tip   the one-line lesson under the title. Plain text plus <b>…</b>; <b class="gem|sw|amber|violet"> tints a word.
 *   icon  the small picture beside the tip (icons.ts)
 *
 * Progress is saved per level by a hash of its rows, so replacing one level only forgets that level's best.
 */
export type Loc = { en: string; zh: string };
export type Icon = 'slide' | 'brake' | 'exit' | 'gem' | 'hint' | 'switch' | 'gate' | 'aurora';
export type LevelData = { rows: string[]; par: number; name: Loc; tip: Loc; icon: Icon };
export type LevelDef = LevelData & { /** Stable save key: a hash of the rows. */ id: string; index: number };

const DATA: LevelData[] = [
  {
    rows: ['#######', '#.....#', '#..S.##', '##E...#', '#.....#', '#..##.#', '#######'], par: 4,
    name: { en: 'First Snow', zh: '初雪' }, icon: 'slide',
    tip: {
      en: '<b>Swipe, or use the arrow keys / WASD.</b> The spirit keeps sliding until an ice block stops it. Glide into the light gate.',
      zh: '<b>方向键 / WASD / 滑动屏幕</b>：灯灵在冰面上会一直滑，撞到冰块才停。滑进光门就过关。'
    }
  },
  {
    rows: ['########', '#E.#.#.#', '#...#..#', '#.#....#', '##.....#', '#....S.#', '#..#...#', '########'], par: 7,
    name: { en: 'Turnabout', zh: '回旋' }, icon: 'brake',
    tip: { en: 'You cannot stop on your own, so ice blocks are your brakes. Pick where to stop before you set off.', zh: '停不下来，所以要借冰块“刹车”。先想好在哪里停，再出发。' }
  },
  {
    rows: ['##########', '#.....#..#', '#........#', '##.......#', '#S...##.##', '#...#....#', '#...#E..##', '##...#..##', '#....#.#.#', '##########'], par: 12,
    name: { en: 'Ice Corridor', zh: '冰廊' }, icon: 'exit',
    tip: { en: 'Try working <b>backwards</b> from the light gate: which way must you slide in, and where must you stop before that?', zh: '试着从光门<b>倒着推</b>：要从哪个方向滑进去？那之前得停在哪？' }
  },
  {
    rows: ['#########', '#..S...##', '#.E.#.*.#', '###....##', '#.*..#..#', '#..#....#', '#.......#', '#.....#.#', '#########'], par: 9,
    name: { en: 'Gathering Light', zh: '拾光' }, icon: 'gem',
    tip: { en: 'New rule: the light gate opens only when you hold every <b class="gem">star shard</b>. Sliding over one picks it up.', zh: '新规则：先拿到所有<b class="gem">星屑</b>，光门才会打开。路过就能拿到。' }
  },
  {
    rows: ['##########', '#...#.#..#', '#..E#....#', '##...*.#.#', '#....##..#', '#.*#.....#', '##.......#', '#...#S...#', '#*.......#', '##########'], par: 13,
    name: { en: 'Three Shards', zh: '三颗星' }, icon: 'gem',
    tip: { en: 'The order you collect shards in matters: some spots can only be reached from one direction.', zh: '拿星屑的顺序很重要——有的位置只有从特定方向才到得了。' }
  },
  {
    rows: ['###########', '#.#..*#...#', '##........#', '##........#', '#S.....E..#', '#..#......#', '##...#...##', '#*...#.#.##', '#.#...*...#', '##*.#.#...#', '###########'], par: 18,
    name: { en: 'The Long Way', zh: '绕远路' }, icon: 'hint',
    tip: { en: 'The shortest route often takes a detour. Stuck? Press <b>Hint</b> (H) to see one move.', zh: '最短的路往往要“多绕一下”。卡住了就按<b>提示</b>（H）看一步。' }
  },
  {
    rows: ['#########', '#.....#.#', '##......#', '#...E#..#', '#...##.##', '#A..B#..#', '#A....o.#', '#...S.#.#', '#########'], par: 10,
    name: { en: 'Gates', zh: '闸门' }, icon: 'switch',
    tip: {
      en: 'New rule: slide over a <b class="sw">switch</b> and the <b class="amber">amber</b> and <b class="violet">violet</b> gates swap. A closed gate is a wall.',
      zh: '新规则：滑过<b class="sw">机关</b>，<b class="amber">橙闸</b>和<b class="violet">紫闸</b>会互换开合。关着的闸门就是墙。'
    }
  },
  {
    rows: ['##########', '##.....#.#', '#...*....#', '##.S..#..#', '#.......##', '#..*.....#', '#.#....#.#', '#..AAEB..#', '##oB...#.#', '##########'], par: 14,
    name: { en: 'Light and Shade', zh: '明暗' }, icon: 'gate',
    tip: { en: 'A closed gate is a brake too. Sometimes you have to shut a gate on purpose.', zh: '关着的闸门也能当“刹车”用。有时候得故意把门关上。' }
  },
  {
    rows: ['###########', '#..#.B...A#', '##.#....A.#', '#..#o..A.##', '#..*#.....#', '#S.....o..#', '#...*...E.#', '#.........#', '#*#...B...#', '#....##...#', '###########'], par: 18,
    name: { en: 'Crossings', zh: '交错' }, icon: 'switch',
    tip: { en: 'A switch flips every time you cross it. Cross it twice and nothing has changed.', zh: '机关每路过一次就切换一次，路过两次等于没动。' }
  },
  {
    rows: ['############', '#......#...#', '#...A.B..*.#', '#.....##...#', '#.*#..*.o..#', '#A.#..#...##', '#.#.S...#..#', '#..#o..B..B#', '#.......A#.#', '###......*.#', '#......#E#.#', '############'], par: 23,
    name: { en: 'Aurora', zh: '极光' }, icon: 'aurora',
    tip: { en: 'The last one. Shards, gates and braking spots: all of it counts.', zh: '最后一关。星屑、闸门、刹车点，全都要算进去。' }
  }
];

/** FNV-1a over the rows, base 36. */
export function levelId(rows: readonly string[]): string {
  let h = 0x811c9dc5;
  for (const ch of rows.join('/')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

export const LEVELS: LevelDef[] = DATA.map((d, index) => ({ ...d, id: levelId(d.rows), index }));
export const levelById = (id: string) => LEVELS.find(l => l.id === id);
