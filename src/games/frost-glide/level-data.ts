export type Loc = { en: string; zh: string };
export type Icon = 'slide' | 'brake' | 'exit' | 'gem' | 'hint' | 'switch' | 'gate' | 'aurora';
/** name/tip/icon are optional: give a tip only where a level introduces or sharpens an idea. */
export type LevelData = { rows: string[]; par: number; name?: Loc; tip?: Loc; icon?: Icon };
export type ChapterData = { name: Loc; blurb?: Loc; levels: LevelData[] };
export const CHAPTER_DATA: ChapterData[] = [
  {
    name: { en: 'First Frost', zh: '初霜' },
    blurb: { en: 'Slide, brake, arrive.', zh: '滑行，刹车，到达。' },
    levels: [
      {
        rows: ['#######', '#...S.#', '#.#E..#', '#.#...#', '#.....#', '#...#.#', '#######'], par: 4,
        name: { en: 'First Snow', zh: '初雪' }, icon: 'slide',
        tip: {
          en: '<b>Swipe, or use the arrow keys / WASD.</b> The spirit keeps sliding until an ice block stops it. Glide into the light gate.',
          zh: '<b>方向键 / WASD / 滑动屏幕</b>：灯灵在冰面上会一直滑，撞到冰块才停。滑进光门就过关。'
        }
      },
      {
        rows: ['########', '#......#', '#...#.S#', '##.....#', '#.E.#.##', '#.#....#', '#.#.#..#', '#.#.#..#', '#......#', '########'], par: 3,
        name: { en: 'Warm-up', zh: '热身' }
      },
      {
        rows: ['########', '#......#', '#S.....#', '#.#....#', '#....E##', '#......#', '##.....#', '########'], par: 6,
        name: { en: 'Turnabout', zh: '回旋' }, icon: 'brake',
        tip: {
          en: 'You cannot stop on your own, so ice blocks are your brakes. Pick where to stop before you set off.',
          zh: '停不下来，所以要借冰块“刹车”。先想好在哪里停，再出发。'
        }
      },
      {
        rows: ['#######', '#..#..#', '#E.##.#', '##....#', '#....##', '#....S#', '#.....#', '#....##', '#######'], par: 8,
        name: { en: 'Zigzag', zh: '之字路' }, icon: 'hint',
        tip: { en: 'Stuck? Press <b>Hint</b> (H) to see one move. Undo (Z) takes a slide back.', zh: '卡住了就按<b>提示</b>（H）看一步；走错了按撤销（Z）退一步。' }
      },
      {
        rows: ['########', '##.....#', '#.....##', '#.....S#', '#...E..#', '#.###..#', '#......#', '########'], par: 7,
        name: { en: 'Step Back', zh: '以退为进' }, icon: 'slide',
        tip: {
          en: 'The straight line is rarely the way in. Sometimes you have to slide <b>away</b> from the light gate first.',
          zh: '直奔光门往往行不通。有时得先滑得<b>离它更远</b>。'
        }
      },
      {
        rows: ['#######', '#.#...#', '#.....#', '#...E##', '#.....#', '#S.#..#', '#######'], par: 10,
        name: { en: 'Small Pond', zh: '小池塘' }
      },
      {
        rows: ['########', '#.....S#', '#..#.#.#', '##.....#', '#......#', '#....#.#', '#.#....#', '#.E....#', '#.###..#', '########'], par: 6,
        name: { en: 'Staircase', zh: '下台阶' }
      },
      {
        rows: ['#########', '#..#.S..#', '#......##', '##......#', '#.......#', '#.......#', '#..#.#E.#', '#.......#', '#########'], par: 9,
        name: { en: 'Ice Corridor', zh: '冰廊' }, icon: 'exit',
        tip: {
          en: 'Try working <b>backwards</b> from the light gate: which way must you slide in, and where must you stop before that?',
          zh: '试着从光门<b>倒着推</b>：要从哪个方向滑进去？那之前得停在哪？'
        }
      },
      {
        rows: ['#######', '#...S.#', '##....#', '#..####', '#.#...#', '#.#.E.#', '#.....#', '#..#..#', '#######'], par: 11,
        name: { en: 'Hairpin', zh: '发卡弯' }
      },
      {
        rows: ['#########', '#......##', '#S......#', '##......#', '#.....#.#', '#......##', '#..#E...#', '#..###..#', '#########'], par: 10,
        name: { en: 'Frozen Bay', zh: '冰湾' }
      }
    ]
  },
  {
    name: { en: 'Star Shards', zh: '拾星' },
    blurb: { en: 'Gather every shard before the gate will open.', zh: '集齐星屑，光门才开。' },
    levels: [
      {
        rows: ['########', '#...#..#', '#...S..#', '#*.....#', '#E...*.#', '#......#', '##....##', '########'], par: 8,
        name: { en: 'Gathering Light', zh: '拾光' }, icon: 'gem',
        tip: {
          en: 'New rule: the light gate opens only when you hold every <b class="gem">star shard</b>. Sliding over one picks it up.',
          zh: '新规则：先拿到所有<b class="gem">星屑</b>，光门才会打开。路过就能拿到。'
        }
      },
      {
        rows: ['#######', '#..E..#', '##..*.#', '#....##', '#..S..#', '#.....#', '#..#..#', '#.....#', '#######'], par: 5,
        name: { en: 'Single Spark', zh: '一点星火' }
      },
      {
        rows: ['#######', '#*....#', '##...S#', '#..E..#', '#.....#', '#.*..##', '#######'], par: 9,
        name: { en: 'Twin Stars', zh: '双星' }
      },
      {
        rows: ['#########', '#.E....##', '#.#.....#', '#....#..#', '#....#..#', '#....#.*#', '#.......#', '##......#', '#..S...##', '#......##', '#########'], par: 8,
        name: { en: 'Out of the Way', zh: '不顺路' }
      },
      {
        rows: ['########', '#E.....#', '#..S...#', '#......#', '##.....#', '#.....##', '#...*..#', '#...#..#', '#......#', '########'], par: 8,
        name: { en: 'Far Corner', zh: '远角' }
      },
      {
        rows: ['#######', '#.#...#', '#.....#', '#.*.E##', '#.....#', '#..#S.#', '#######'], par: 14,
        name: { en: 'Back and Forth', zh: '来来回回' }
      },
      {
        rows: ['#########', '#*....E.#', '#....#..#', '##......#', '#S..##..#', '#*#.##..#', '#.......#', '#....*..#', '#.##.#..#', '#....#..#', '#########'], par: 8,
        name: { en: 'Sliding Past', zh: '擦门而过' }, icon: 'exit',
        tip: {
          en: 'Until you hold every <b class="gem">star shard</b> the light gate will not stop you: you slide straight across it.',
          zh: '<b class="gem">星屑</b>没拿齐时，光门拦不住你——灯灵会直接从上面滑过去。'
        }
      },
      {
        rows: ['#########', '#.*#...E#', '#...*.#.#', '#..S....#', '#.......#', '#.......#', '#......*#', '#......##', '#########'], par: 11,
        name: { en: 'Three Shards', zh: '三颗星' }, icon: 'gem',
        tip: {
          en: 'The order you collect shards in matters: some spots can only be reached from one direction.',
          zh: '拿星屑的顺序很重要——有的位置只有从特定方向才到得了。'
        }
      },
      {
        rows: ['#######', '#..#..#', '#.....#', '#E...*#', '#.S...#', '#.*..##', '#.....#', '#...#*#', '#######'], par: 13,
        name: { en: 'Constellation', zh: '星座' }
      },
      {
        rows: ['##########', '#.....#..#', '#........#', '#*..#....#', '##..S....#', '##...E...#', '#........#', '#....*...#', '#.*..#*..#', '##########'], par: 13,
        name: { en: 'The Long Way', zh: '绕远路' }, icon: 'hint',
        tip: {
          en: 'The shortest route often takes a detour: four shards, and the order is everything.',
          zh: '最短的路往往要“多绕一下”：四颗星屑，顺序决定一切。'
        }
      }
    ]
  },
  {
    name: { en: 'Twin Gates', zh: '双闸' },
    blurb: { en: 'Cross a switch and the gates trade places.', zh: '滑过机关，两色闸门互换开合。' },
    levels: [
      {
        rows: ['########', '#...#E##', '#.S.BA.#', '#......#', '#......#', '#o.....#', '#......#', '########'], par: 6,
        name: { en: 'Gates', zh: '闸门' }, icon: 'switch',
        tip: {
          en: 'New rule: slide over a <b class="sw">switch</b> and the <b class="amber">amber</b> and <b class="violet">violet</b> gates swap. A closed gate is a wall.',
          zh: '新规则：滑过<b class="sw">机关</b>，<b class="amber">橙闸</b>和<b class="violet">紫闸</b>会互换开合。关着的闸门就是墙。'
        }
      },
      {
        rows: ['#######', '#..A..#', '#S....#', '#..E..#', '#..#.B#', '#.o...#', '#.B#..#', '#.....#', '#######'], par: 7,
        name: { en: 'Violet First', zh: '紫闸先开' }, icon: 'gate',
        tip: {
          en: '<b class="violet">Violet</b> gates start open, <b class="amber">amber</b> ones closed. One pass over the <b class="sw">switch</b> swaps them all at once.',
          zh: '<b class="violet">紫闸</b>一开始是开着的，<b class="amber">橙闸</b>是关着的。滑过一次<b class="sw">机关</b>，所有闸门一起互换。'
        }
      },
      {
        rows: ['########', '##.....#', '#..B..o#', '#..#...#', '#..E...#', '#......#', '#S....##', '#......#', '#.BA...#', '########'], par: 6,
        name: { en: 'Doorstop', zh: '门挡' }
      },
      {
        rows: ['#######', '#..B..#', '#...SA#', '#...A.#', '#.E..o#', '#.B...#', '#######'], par: 12,
        name: { en: 'Four Stops', zh: '四次急停' }
      },
      {
        rows: ['########', '#.....A#', '#......#', '#.#....#', '#......#', '#.E..Ao#', '#...S.B#', '###....#', '###....#', '########'], par: 6,
        name: { en: 'Side Door', zh: '侧门' }
      },
      {
        rows: ['#########', '#..o.B..#', '#.#..#..#', '#.......#', '#....#..#', '#.S.....#', '#A...E..#', '#..A....#', '#...##..#', '##......#', '#########'], par: 8,
        name: { en: 'Twice Over', zh: '两过机关' }, icon: 'switch',
        tip: {
          en: 'Every crossing of the <b class="sw">switch</b> swaps the gates again. Sometimes you open a gate to get through, then cross once more to shut it behind you.',
          zh: '每滑过一次<b class="sw">机关</b>，闸门就再互换一次。有时先把门打开穿过去，再过一次把它关上。'
        }
      },
      {
        rows: ['#########', '#.S.A#..#', '#....E.o#', '#.......#', '#.....#.#', '#...#.#.#', '#.......#', '#......A#', '#########'], par: 13,
        name: { en: 'Gatehouse', zh: '门房' }
      },
      {
        rows: ['########', '#....A.#', '#....o.#', '#..E..o#', '#....SB#', '#..##..#', '#..A...#', '########'], par: 10,
        name: { en: 'Thrice Over', zh: '三过机关' }
      },
      {
        rows: ['##########', '#........#', '##S..#...#', '#.o..#.E##', '#........#', '#..#.....#', '#..#.....#', '#........#', '#..B.B#A.#', '##########'], par: 14,
        name: { en: 'Long Hall', zh: '长厅' }
      },
      {
        rows: ['#######', '#..Ao.#', '#..E..#', '#.....#', '#.B...#', '#AS..B#', '#######'], par: 12,
        name: { en: 'Small Room', zh: '斗室' }
      }
    ]
  },
  {
    name: { en: 'Stars Behind Gates', zh: '闸后拾星' },
    blurb: { en: 'Shards behind gates: plan both at once.', zh: '星屑藏在闸门后，两样要一起算。' },
    levels: [
      {
        rows: ['#######', '#...*.#', '#..#..#', '#.E.S.#', '#.A...#', '#B...*#', '#o.#..#', '#.....#', '#######'], par: 7,
        name: { en: 'Both at Once', zh: '兼顾' }, icon: 'gem',
        tip: {
          en: '<b class="gem">Shards</b> and gates together. Before you move, ask which gate stands between you and each shard.',
          zh: '<b class="gem">星屑</b>和闸门一起上场。出发前先看清：每颗星屑前面挡着哪道闸。'
        }
      },
      {
        rows: ['#######', '#.....#', '#...*.#', '#o.B.S#', '#..*E.#', '#..BA.#', '#######'], par: 13,
        name: { en: 'Tight Quarters', zh: '方寸之间' }
      },
      {
        rows: ['########', '##B....#', '#......#', '#......#', '#*.....#', '#A...S.#', '#...E.*#', '#...o#.#', '#....###', '########'], par: 13,
        name: { en: 'Second Thoughts', zh: '回头再来' }
      },
      {
        rows: ['#########', '#....#.*#', '#..#.#..#', '#.......#', '#...E..B#', '##....SA#', '#.o.....#', '#*......#', '#########'], par: 12,
        name: { en: 'Light and Shade', zh: '明暗' }, icon: 'gate',
        tip: {
          en: 'With shards in play, a gate you shut on purpose can be the only brake that lines you up.',
          zh: '要拿星屑时，故意关上的闸门可能是唯一能让你对准的“刹车”。'
        }
      },
      {
        rows: ['########', '#......#', '#*.#..o#', '#..B...#', '##..A*##', '#..A.E.#', '#SB....#', '########'], par: 14,
        name: { en: 'Lockwork', zh: '连环闸' }
      },
      {
        rows: ['########', '#B.....#', '#...o..#', '#Ao.E..#', '#.A*...#', '#.S...##', '#......#', '#......#', '##.....#', '########'], par: 12,
        name: { en: 'Amber Hour', zh: '琥珀时分' }
      },
      {
        rows: ['##########', '#........#', '#.......##', '#B..Eo...#', '#.....#A.#', '#.....*.A#', '#.###S...#', '#...*....#', '#....#...#', '##########'], par: 14,
        name: { en: 'Crossings', zh: '交错' }, icon: 'switch',
        tip: {
          en: 'Count your crossings: each pass over the switch flips the gates, so plan which shards you take in which state.',
          zh: '数清楚过几次机关：每过一次闸门就换一次，想好哪颗星屑在哪种状态下拿。'
        }
      },
      {
        rows: ['#########', '#.......#', '#A...*..#', '#.....o##', '#...S...#', '#.......#', '#..A.*#*#', '##.....E#', '##......#', '#......##', '#########'], par: 13,
        name: { en: 'Three Wishes', zh: '三个愿望' }
      },
      {
        rows: ['#######', '#..B..#', '#E...o#', '#A.#..#', '#S....#', '#B*#..#', '#..*..#', '#.....#', '#######'], par: 18,
        name: { en: 'Revolving Door', zh: '旋转门' }
      },
      {
        rows: ['#########', '#E....B.#', '#B......#', '#.oA...##', '##.S....#', '#.#.#.*.#', '#*......#', '##......#', '#########'], par: 19,
        name: { en: 'Dusk', zh: '暮色' }
      }
    ]
  },
  {
    name: { en: 'Polar Night', zh: '极夜' },
    blurb: { en: 'Everything you have learned, at full stretch.', zh: '学过的一切，全都用上。' },
    levels: [
      {
        rows: ['##########', '#.....#..#', '#.......##', '#.##E....#', '#.###....#', '#......###', '#........#', '####.....#', '#.S.....##', '##########'], par: 13,
        name: { en: 'Bare Ice', zh: '素冰' }, icon: 'aurora',
        tip: {
          en: 'No new rules from here on, only harder ice. This one has no shards and no gates at all: read it <b>backwards</b> from the light gate.',
          zh: '后面没有新规则了，只有更难的冰面。这一关没有星屑也没有闸门：从光门<b>倒着推</b>。'
        }
      },
      {
        rows: ['########', '#*#....#', '#.E...*#', '#...##.#', '##.....#', '#....#.#', '#.S....#', '########'], par: 13,
        name: { en: 'Deep Winter', zh: '深冬' }
      },
      {
        rows: ['###########', '###.....###', '###.#.E.###', '#...#..S..#', '#......#..#', '##.......##', '#.....#...#', '#.....#...#', '#...##....#', '#......#..#', '###########'], par: 14,
        name: { en: 'Whiteout', zh: '白茫茫' }
      },
      {
        rows: ['#######', '#..B..#', '#.AE..#', '#B....#', '#...S.#', '#Ao...#', '#######'], par: 12,
        name: { en: 'Latchkey', zh: '门闩' }
      },
      {
        rows: ['#########', '#......*#', '##.#....#', '##..S...#', '#......##', '#.......#', '#...E...#', '#..*..#*#', '#########'], par: 18,
        name: { en: 'Star Trail', zh: '星轨' }
      },
      {
        rows: ['#######', '#.....#', '#*o*..#', '#.S.E.#', '#.BA..#', '##...##', '##o...#', '##A...#', '#######'], par: 17,
        name: { en: 'Clockwork', zh: '机巧' }
      },
      {
        rows: ['#########', '#.S.....#', '#..#.E..#', '#..#....#', '#.A...o##', '#B.....##', '#....A.##', '#......##', '#.....#.#', '##......#', '#########'], par: 15,
        name: { en: 'Labyrinth', zh: '迷城' }
      },
      {
        rows: ['##########', '###...*###', '#*...#..E#', '#.......##', '#.#.....S#', '#.#......#', '#.....#..#', '#.....*#.#', '##.......#', '##########'], par: 19,
        name: { en: 'Long Night', zh: '长夜' }
      },
      {
        rows: ['#######', '#B.E.A#', '#S....#', '#.B#..#', '#..*..#', '#.oAo*#', '#######'], par: 16,
        name: { en: 'Needle\'s Eye', zh: '针眼' }
      },
      {
        rows: ['###########', '#.o....#..#', '#E.....S..#', '#........*#', '#.*#A....##', '#...#*#..B#', '#B.....A..#', '#.........#', '##..####..#', '#.........#', '###########'], par: 18,
        name: { en: 'Aurora', zh: '极光' }, icon: 'aurora',
        tip: {
          en: 'The last one. Shards, gates and braking spots: all of it counts.',
          zh: '最后一关。星屑、闸门、刹车点，全都要算进去。'
        }
      }
    ]
  }
];
/*
 * Frost Glide level set, in play order: five chapters of ten. Tiles are explained in rules.ts.
 * Chosen from a solved pool by a difficulty score; see docs/frost-glide-levels.md. scripts/frost-glide-grade.ts
 * rewrites this file and keeps the names, tips and icons (matched by rows).
 * par is the solver's shortest solution length; tests/frost-glide-levels.test.ts fails if it is not exact.
 */
