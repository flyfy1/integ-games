import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ProgressAdapter } from '../src/core/game-types';
import { unitRecord } from '../src/core/progress';
import { PUZZLES as ANT_PUZZLES } from '../src/games/ant-raid/puzzle/levels';
import { STAGE_IDS as ARENA_STAGES } from '../src/games/arena/data';
import { LEVELS as ASHFALL_LEVELS } from '../src/games/ashfall/levels.js';
import { ACT_IDS, DIFFICULTY_IDS, DIFFICULTY_NAMES, NUMERALS, STAGE_IDS } from '../src/games/ashfall/progress-adapter';
import { DIG_PUZZLES } from '../src/games/block-drop/modes';
import { EN as GEO_EN, ZH as GEO_ZH } from '../src/games/capital-quiz/i18n';
import { KIND_NAMES, PLAY_NAMES, STOP_NAMES } from '../src/games/capital-quiz/progress-adapter';
import { JOURNEY, STOPS } from '../src/games/capital-quiz/save';
import { LEVELS as FROST_LEVELS, levelCode } from '../src/games/frost-glide/levels';
import { JAR_PUZZLES } from '../src/games/fruit-merge/modes';
import { MODE_LABELS as FRUIT_MODES } from '../src/games/fruit-merge/progress-adapter';
import { LEVELS as LANTERN_LEVELS } from '../src/games/lantern-works/data/levels';
import { MODE_LABELS as BOARD_MODES } from '../src/games/merge-2048/progress-adapter';
import { MOVE_PUZZLES } from '../src/games/merge-2048/puzzles';
import { AFTER_HOURS, LEVEL_LIST as KITCHEN_NIGHTS, PUZZLES as KITCHEN_PUZZLES } from '../src/games/midnight-kitchen/data';
import { ALL_LEVELS as PAD_LEVELS, DIFFICULTIES as PAD_DIFFICULTIES, starKey } from '../src/games/pad-pals/levels';
import { HOLES } from '../src/games/pebble-putt/holes';
import { LEVELS as PELICAN_LEVELS } from '../src/games/pelican-bike/levels';
import { LEVELS as PLUS_LEVELS } from '../src/games/plus-pals/levels';
import { LESSONS, PUZZLES as POND_PUZZLES } from '../src/games/shove-pond/levels';
import { BOT_IDS, TOUR_STOPS } from '../src/games/tank-brawl-opus/career';
import { BOT_NAMES, MODE_LABELS as BRAWL_MODES } from '../src/games/tank-brawl-opus/progress-adapter';
import { t as clashText } from '../src/games/tank-clash/i18n';
import { COOP_STAGE_COUNT } from '../src/games/tank-clash/maps';
import { LEVELS as TIDE_LEVELS } from '../src/games/tide-bell/levels';
import { memoryStorage } from './fixtures/adapter-contract';

/**
 * `label` of every progress adapter: the name a player reads on the home page's Continue row and on "My progress"
 * in place of a unit id. Every level a game has must have one in English and in Chinese, and the wording is the
 * game's own (pinned below, a few per game).
 */
const modules = import.meta.glob<{ default: ProgressAdapter }>('../src/games/*/progress-adapter.ts', { eager: true });
const adapters = new Map(Object.entries(modules).map(([path, module]) => [path.split('/').at(-2)!, module.default]));

type Spec = {
  /** Every level unit the game has, through the adapter's own unit naming. */
  levels: string[];
  /** Units that are not levels (modes, flags of a level) and must be named too. */
  others: string[];
  /** Keys that make `resumeUnit` answer where a fresh save or a full one would not. */
  resume?: Record<string, unknown>;
  /** The unit ids say nothing to a player (a hash): no label may show one. */
  opaque?: boolean;
  /** [unit, English, Chinese]. */
  exact: [string, string, string][];
};
const numbered = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`);
const slug = (region: string) => region.toLowerCase().replace(/ /g, '-');
const ashfallRun = { version: 3, difficulty: 'hard', level: 3, start: 1, run: { score: 10, kills: 1, deaths: 0, playT: 60, forge: { edge: 0, guard: 0, reload: 0 }, results: [1, 2].map((id) => ({ id, time: 30, kills: 1, falls: 0, score: 5 })) } };
const unnamedFrost = FROST_LEVELS.find((level) => !level.name);

const SPECS: Record<string, Spec> = {
  'ant-raid': {
    levels: ANT_PUZZLES.map((puzzle) => puzzle.id), others: [],
    exact: [['1-1', '1-1 · First Crumbs', '1-1 · 第一口面包屑'], ['1-2', '1-2 · Round the Plate', '1-2 · 绕过盘子'], ['1-4', '1-4 · Eight Legs', '1-4 · 八条腿']]
  },
  arena: {
    levels: [...ARENA_STAGES], others: ['best-run', 'daily'],
    exact: [['bamboo', 'Bamboo Grove', '竹林'], ['fortress', 'Fortress Courtyard', '要塞庭院'], ['march', 'The Long March', '长征'], ['daily', 'Daily Battle', '每日战役'], ['best-run', 'Best run', '最佳战绩']]
  },
  ashfall: {
    levels: DIFFICULTY_IDS.flatMap((d) => STAGE_IDS.map((id) => `${d}:${id}`)),
    others: DIFFICULTY_IDS.flatMap((d) => [...STAGE_IDS.flatMap((id) => [`${d}:${id}:glass`, `${d}:${id}:double`, `${d}:${id}:noshot`, `${d}:run-${id}`]), ...ACT_IDS.map((act) => `${d}:rush-${act}`)]),
    resume: { 'ashfall-difficulty': 'hard', 'ashfall-resume-v3-hard': ashfallRun },
    exact: [
      ['normal:2', 'Level II', '第 II 关'], ['hard:7', 'Level VII · Hard', '第 VII 关 · 困难'], ['easy:20', 'Level XX · Easy', '第 XX 关 · 简单'],
      ['easy:20:glass', 'Level XX · Glass · Easy', '第 XX 关 · 玻璃 · 简单'], ['normal:4:noshot', 'Level IV · No shotgun', '第 IV 关 · 禁用霰弹枪'],
      ['hard:18:double', 'XVIII · Double enemies · Hard', '第 XVIII 关 · 双倍敌人 · 困难'],
      ['normal:rush-0', 'Boss rush · Act 1', '守卫连战 · 第 1 章'], ['hard:run-3', 'Campaign run · III · Hard', '战役挑战 · 第 III 关 · 困难']
    ]
  },
  'block-drop': {
    levels: numbered('dig-', DIG_PUZZLES.length), others: ['marathon', 'sprint', 'ultra', 'zen', 'daily'], resume: { mode: 'dig', 'dig-index': 3 },
    exact: [['dig-1', 'Dig 1 · Open seam', '挖掘 1 · 一道缝'], ['dig-4', 'Dig 4 · Two wells', '挖掘 4 · 两口井'], ['marathon', 'Marathon', '马拉松'], ['sprint', 'Sprint 40', '竞速四十行'], ['daily', 'Daily', '每日']]
  },
  'capital-quiz': {
    levels: JOURNEY.flatMap((region) => numbered(`${slug(region)}-`, STOPS)),
    others: ['capital', 'flag', 'shape', 'mix', 'blitz', 'survival', 'type', 'daily', 'daily-score', 'capital:FR', 'flag:JP', 'shape:BR'],
    exact: [
      ['europe-1', 'Europe · Stop 1', '欧洲 · 第一站'], ['europe-2', 'Europe · Stop 2', '欧洲 · 第二站'], ['north-america-2', 'North America · Stop 2', '北美洲 · 第二站'],
      ['oceania-3', 'Oceania · Exam', '大洋洲 · 考试'], ['flag:FR', 'France · flag', '法国 · 国旗'], ['shape:FR', 'France · outline', '法国 · 轮廓'], ['blitz', 'Blitz 60', '六十秒快答'], ['daily', 'Daily Ten', '每日十题']
    ]
  },
  'frost-glide': {
    levels: FROST_LEVELS.map((level) => level.id), others: [], opaque: true,
    exact: [
      [FROST_LEVELS[0].id, '1-1 · First Snow', '1-1 · 初雪'], [FROST_LEVELS[1].id, '1-2 · Warm-up', '1-2 · 热身'], [FROST_LEVELS[2].id, '1-3 · Turnabout', '1-3 · 回旋'],
      ...(unnamedFrost ? [[unnamedFrost.id, `Level ${levelCode(unnamedFrost)}`, `第 ${levelCode(unnamedFrost)} 关`] as [string, string, string]] : [])
    ]
  },
  'fruit-merge': {
    levels: numbered('jar-', JAR_PUZZLES.length), others: ['classic', 'daily', 'discovered'], resume: { mode: 'puzzle', 'puzzle-index': 3 },
    exact: [['jar-1', 'Jar 1 · First pair', '罐子 1 · 第一对'], ['jar-4', 'Jar 4 · Peach stack', '罐子 4 · 蜜桃叠叠'], ['classic', 'Classic', '经典'], ['daily', 'Daily jar', '每日一罐']]
  },
  'lantern-works': {
    levels: LANTERN_LEVELS.map((level) => level.id), others: ['night', 'daily', ...LANTERN_LEVELS.flatMap((level) => [`${level.id}:tidy`, `${level.id}:swift`, `${level.id}:parts`])],
    exact: [['1-1', '1-1 · First Belt', '1-1 · 第一条带子'], ['1-2', '1-2 · Fold', '1-2 · 折一折'], ['1-2:tidy', '1-2 · Tidy', '1-2 · 省料'], ['1-3:swift', '1-3 · Swift', '1-3 · 快手'], ['night', 'Night Shift', '夜班'], ['daily', 'Daily Order', '每日订单']]
  },
  'merge-2048': {
    levels: numbered('puzzle-', MOVE_PUZZLES.length), others: ['powers', 'powers-tile', 'classic', 'small', 'large', 'stones', 'classic-tile', 'daily'], resume: { mode: 'puzzle', 'puzzle-index': 6 },
    exact: [['puzzle-1', 'Puzzle 1', '第 1 题'], ['puzzle-7', 'Puzzle 7', '第 7 题'], ['powers', 'Powers', '机关'], ['classic', 'Classic', '经典'], ['stones', 'Stones', '石块'], ['daily', 'Daily', '每日']]
  },
  'midnight-kitchen': {
    levels: [...KITCHEN_NIGHTS, ...AFTER_HOURS, ...KITCHEN_PUZZLES.map((puzzle) => puzzle.level)].map((level) => level.id),
    others: ['endless', 'endless:wave', 'daily', ...[...KITCHEN_NIGHTS, ...AFTER_HOURS].flatMap((level) => [`${level.id}:flawless`, `${level.id}:bonus`, `${level.id}:chef`]), 'c1-1:challenge'],
    exact: [
      ['c1-1', '1-1 · Midnight', '1-1 · 午夜'], ['ah-3', 'After Hours · Double Time', '加班夜 · 双倍速'], ['p4', 'Chef\'s Table · The Soft Wall', '主厨考题 · 软软的墙'], ['endless', 'Endless Night', '无尽之夜'],
      ['c1-1:flawless', '1-1 · No slice lost', '1-1 · 一块都没丢'], ['c1-1:challenge', '1-1 · Chef\'s Challenge', '1-1 · 主厨挑战'], ['ah-3:chef', 'After Hours 3 · Chef', '加班夜 3 · 主厨'], ['daily', 'Daily Night', '每日一夜']
    ]
  },
  'pad-pals': {
    levels: PAD_LEVELS.flatMap((level) => PAD_DIFFICULTIES.map((d) => starKey(level.id, d))), others: ['remix'], resume: { difficulty: 2 },
    exact: [['hello:0', 'Hello Flowers', '你好小花'], ['hello:1', 'Hello Flowers · Bunny', '你好小花 · 小兔'], ['two:2', 'Frog Pond · Tiger', '青蛙池塘 · 老虎'], ['boss:0', 'Silly Robot', '呆萌机器人'], ['remix', 'Surprise Remix', '每日惊喜']]
  },
  'pebble-putt': {
    levels: HOLES.map((hole) => `hole-${hole.id}`), others: [],
    exact: [['hole-1', 'Hole 1 · Straight', '第 1 洞 · 直道'], ['hole-3', 'Hole 3 · Lean', '第 3 洞 · 斜坡'], ['hole-18', 'Hole 18 · Moon Bridge', '第 18 洞 · 月桥']]
  },
  'pelican-bike': {
    levels: PELICAN_LEVELS.flatMap((level) => [level.id, `storm-${level.id}`]),
    others: ['score', 'old-chain', ...PELICAN_LEVELS.flatMap((level) => [`${level.id}:fish`, `${level.id}:par`, `storm-${level.id}:fish`, `storm-${level.id}:par`])],
    exact: [
      ['dawn-beach', '1-1 · Dawn Beach', '1-1 · 晨光海滩'], ['breezy-dunes', '1-2 · Breezy Dunes', '1-2 · 微风沙丘'], ['storm-breezy-dunes', 'Storm · 1-2 · Breezy Dunes', '风暴 · 1-2 · 微风沙丘'],
      ['the-last-gull', '4-3 · The Last Gull', '4-3 · 最后的海鸥'], ['dawn-beach:fish', '1-1 · fish', '1-1 · 小鱼'], ['storm-dawn-beach:par', 'Storm · 1-1 · par time', '风暴 · 1-1 · 标准用时'], ['score', 'High score', '最高分']
    ]
  },
  'plus-pals': {
    levels: PLUS_LEVELS.map((level) => level.id), others: ['endless', 'daily'],
    exact: [['1-1', 'Level 1-1', '第 1-1 关'], ['2-3', 'Level 2-3', '第 2-3 关'], ['endless', 'Endless', '无尽练习'], ['daily', 'Daily', '每日']]
  },
  'shove-pond': {
    levels: [...LESSONS.map((lesson) => `lesson-${lesson.id}`), ...POND_PUZZLES.map((puzzle) => `puzzle-${puzzle.id}`), ...numbered('ladder-', 3)], others: ['match'],
    exact: [
      ['lesson-hop', 'Lesson 1', '第 1 课'], ['lesson-line', 'Lesson 5', '第 5 课'], ['puzzle-corner', 'Puzzle 1 · Down the drain', '第 1 题 · 顺流而下'],
      ['puzzle-rush', 'Puzzle 10 · Rush hour', '第 10 题 · 早高峰'], ['ladder-2', 'Ladder 2: Croakers', '天梯 2：呱呱蛙']
    ]
  },
  'tank-brawl-opus': {
    levels: [...numbered('tour-', TOUR_STOPS), ...BOT_IDS.map((id) => `bot-${id}`)], others: ['solo', 'streak', 'coop', 'coop-score'],
    exact: [['tour-2', 'Tour · Stop 2', '巡回赛 · 第 2 站'], ['tour-12', 'Tour · Stop 12', '巡回赛 · 第 12 站'], ['bot-easy', 'Easy bot', '简单电脑'], ['bot-boss', 'Boss bot', '魔王电脑'], ['coop', 'Co-op Waves', '合作闯关']]
  },
  'tank-clash': {
    levels: numbered('stage-', COOP_STAGE_COUNT), others: ['score', ...numbered('stage-', COOP_STAGE_COUNT).map((unit) => `${unit}:hard`)],
    exact: [['stage-1', 'Stage 1', '第 1 关'], ['stage-3', 'Stage 3', '第 3 关'], ['stage-3:hard', 'Stage 3 · Hard', '第 3 关 · 困难'], ['score', 'Best score', '最高分']]
  },
  'tide-bell': {
    levels: TIDE_LEVELS.map((level) => level.id), others: [],
    exact: [['1-1', '1-1 · The Bell', '1-1 · 铃铛'], ['1-2', '1-2 · Driftwood', '1-2 · 浮木'], ['1-4', '1-4 · Do Not Push', '1-4 · 别推']]
  }
};

const CJK = /[㐀-鿿]/;
const LANGS = ['en', 'zh'] as const;
/** A label a card can show: a short line of text. */
function expectLabel(slug: string, adapter: ProgressAdapter, unit: string, max = 32) {
  for (const lang of LANGS) {
    const text = adapter.label!(unit, lang);
    expect(typeof text, `${slug} ${unit} (${lang})`).toBe('string');
    expect(text!.trim(), `${slug} ${unit} (${lang})`).toBe(text);
    expect(text!.length, `${slug} ${unit} (${lang}): "${text}"`).toBeGreaterThan(0);
    expect(text!.length, `${slug} ${unit} (${lang}): "${text}"`).toBeLessThanOrEqual(max);
    if (lang === 'en') expect(CJK.test(text!), `${slug} ${unit}: "${text}"`).toBe(false);
  }
}
/** A save in which every level is cleared, made by the adapter itself from the level list. */
function fullSave(adapter: ProgressAdapter, spec: Spec) {
  const storage = memoryStorage();
  adapter.absorb(storage, spec.levels.map((unit) => ({ ...unitRecord(unit, { stars: 3, plays: 1 }), updatedAt: 2000, firstClearedAt: 1000 })));
  return storage;
}

it('every game with a progress adapter is covered here', () => {
  expect([...adapters.keys()].sort()).toEqual(Object.keys(SPECS).sort());
  expect(adapters.size).toBe(18);
});

describe.each(Object.keys(SPECS))('%s: label', (slug) => {
  const adapter = adapters.get(slug)!, spec = SPECS[slug];

  it('names every level the game has, in English and in Chinese, each one differently', () => {
    expect(typeof adapter.label).toBe('function');
    expect(spec.levels.length).toBeGreaterThan(0);
    expect(new Set(spec.levels).size).toBe(spec.levels.length);
    for (const unit of spec.levels) {
      expectLabel(slug, adapter, unit);
      const zh = adapter.label!(unit, 'zh')!;
      expect(CJK.test(zh) || /\d/.test(zh), `${slug} ${unit}: "${zh}"`).toBe(true);
      if (spec.opaque) for (const lang of LANGS) expect(adapter.label!(unit, lang)).not.toContain(unit);
    }
    for (const lang of LANGS) expect(new Set(spec.levels.map((unit) => adapter.label!(unit, lang))).size, lang).toBe(spec.levels.length);
  });

  it('names the modes and the flags of a level it can report', () => {
    // An atlas entry carries a country's name, which can be long.
    for (const unit of spec.others) expectLabel(slug, adapter, unit, /^(capital|flag|shape):/.test(unit) ? 60 : 32);
  });

  it('names every record of a full save and every unit "continue" can open', () => {
    const full = fullSave(adapter, spec), records = adapter.toRecords(full);
    const levels = records.filter((record) => record.kind === 'level');
    expect(levels.length).toBeGreaterThan(0);
    for (const record of levels) { expect(spec.levels, `${slug} reports a level this file does not list`).toContain(record.unit); expectLabel(slug, adapter, record.unit); }
    for (const record of records) expect(adapter.label!(record.unit, 'en'), `${slug} ${record.unit}`).toEqual(expect.any(String));
    const resumes = [memoryStorage(), full, memoryStorage(spec.resume ?? {})].map((storage) => adapter.resumeUnit?.(storage)).filter((unit): unit is string => unit !== undefined);
    expect(resumes.length, `${slug}: no save in this test has a unit to continue`).toBeGreaterThan(0);
    for (const unit of resumes) expectLabel(slug, adapter, unit);
    if (spec.opaque) for (const unit of resumes) expect(adapter.label!(unit, 'en')).not.toBe(unit);
  });

  it('answers undefined for what it does not know, and never throws', () => {
    for (const lang of LANGS) {
      expect(adapter.label!('', lang)).toBeUndefined();
      expect(adapter.label!('no-such-unit', lang)).toBeUndefined();
      for (const junk of ['x'.repeat(60), undefined as never, null as never, 7 as never, {} as never, '1-1:nonsense', ':', '::', 'constructor', '__proto__', 'toString', `${spec.levels[0]}:nonsense`, `${spec.levels[0]}:a:b:c`, ` ${spec.levels[0]}`]) {
        const answer = adapter.label!(junk, lang);
        expect(answer === undefined || typeof answer === 'string', `${slug} ${String(junk)}`).toBe(true);
      }
      for (const junk of ['constructor', '__proto__', 'toString', `${spec.levels[0]}:nonsense`, ` ${spec.levels[0]}`]) expect(adapter.label!(junk, lang), `${slug} "${junk}"`).toBeUndefined();
    }
    expect(adapter.label!(spec.levels[0], 'fr' as never)).toBe(adapter.label!(spec.levels[0], 'en'));
  });

  it.each(spec.exact)('%s reads "%s" / "%s"', (unit, en, zh) => {
    expect(adapter.label!(unit, 'en')).toBe(en);
    expect(adapter.label!(unit, 'zh')).toBe(zh);
  });
});

describe('the words an adapter repeats are the game\'s own', () => {
  const source = (path: string) => readFileSync(`src/games/${path}`, 'utf8');

  it('Ashfall: the numerals and the difficulty names of campaign.js', () => {
    expect(NUMERALS).toEqual(ASHFALL_LEVELS.map((level) => level.numeral));
    const campaign = source('ashfall/campaign.js');
    expect(Object.keys(DIFFICULTY_NAMES).sort()).toEqual([...DIFFICULTY_IDS].sort());
    for (const [id, [en, zh]] of Object.entries(DIFFICULTY_NAMES)) expect(campaign).toContain(`${id}: { label: ['${en}', '${zh}']`);
    expect(source('ashfall/ui.js')).toContain('t(`START LEVEL ${selected.numeral}`,`开始第 ${selected.numeral} 关`)');
  });

  it('Geo Quiz: the stops, the plays and the kinds of i18n.ts', () => {
    const tables = [GEO_EN, GEO_ZH];
    tables.forEach((table, i) => {
      expect(STOP_NAMES.map((names) => names[i])).toEqual([table['journey.stop0'].split(' · ')[0], table['journey.stop1'].split(' · ')[0], table['journey.stop2']]);
      for (const mode of ['capital', 'flag', 'shape', 'mix'] as const) expect(PLAY_NAMES[mode][i]).toBe(table[`mode.${mode}.name`]);
      for (const mode of ['blitz', 'survival', 'type'] as const) expect(PLAY_NAMES[mode][i]).toBe(table[`ch.${mode}.name`]);
      expect(PLAY_NAMES.daily[i]).toBe(table['daily.name']);
      expect(PLAY_NAMES['daily-score'][i].startsWith(`${table['daily.name']} · `)).toBe(true);
      for (const mode of ['capital', 'flag', 'shape'] as const) expect(KIND_NAMES[mode][i]).toBe(table[`mode.${mode}.short`]);
    });
  });

  it('Fruit Orbit, 2048 Merge, Block Drop: the readouts and mode names of index.ts', () => {
    const fruit = source('fruit-merge/index.ts');
    expect(fruit).toContain(`tr('${FRUIT_MODES.classic[0]}', '${FRUIT_MODES.classic[1]}')`);
    expect(fruit).toContain(`tr('${FRUIT_MODES.daily[0]}', '${FRUIT_MODES.daily[1]}')`);
    expect(fruit).toContain('`${tr(\'Jar\', \'罐子\')} ${puzzleIndex + 1} · ${tr(...JAR_PUZZLES[puzzleIndex].name)}`');
    const boards = source('merge-2048/index.ts');
    for (const id of ['powers', 'classic', 'small', 'large', 'stones', 'daily']) expect(boards).toContain(`${id}: { label: ['${BOARD_MODES[id][0]}', '${BOARD_MODES[id][1]}']`);
    expect(boards).toContain('tr(`Puzzle ${puzzleIndex + 1} solved`, `第 ${puzzleIndex + 1} 题完成`)');
    expect(source('block-drop/index.ts')).toContain('`${tr(\'Dig\', \'挖掘\')} ${digIndex + 1} · ${tr(...DIG_PUZZLES[digIndex].name)}`');
  });

  it('Tank Brawl, Tank Clash, Pocket Survivor, Pelican Pedal: the names their screens use', () => {
    const brawl = source('tank-brawl-opus/index.ts');
    expect(brawl).toContain(`[${BOT_NAMES.map(([en, zh]) => `tr('${en}', '${zh}')`).join(', ')}]`);
    expect(brawl).toContain(`tr('🤝 ${BRAWL_MODES.coop[0]}', '🤝 ${BRAWL_MODES.coop[1]}')`);
    expect(brawl).toContain('tr(`stop ${stopIndex + 2}`, `第 ${stopIndex + 2} 站`)');
    expect(clashText('en', 'hud.stage', { n: 3 }).toLowerCase()).toBe('stage 3');
    expect(clashText('zh', 'hud.stage', { n: 3 })).toBe('第 3 关');
    expect([clashText('en', 'diff.hard'), clashText('zh', 'diff.hard')]).toEqual(['Hard', '困难']);
    expect(source('arena/menu.ts')).toContain('tr(\'Daily Battle\', \'每日战役\')');
    expect(source('pelican-bike/render.ts')).toContain('(isZh ? \'风暴 · \' : \'Storm · \')');
  });
});
