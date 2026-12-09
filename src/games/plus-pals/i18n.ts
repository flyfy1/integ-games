/** Plus Pals interface text (English / 简体中文). Short and plain: the child plays from icons, the words are for the grown-up. */
import type { Lang } from './types';

export type { Lang };
export const isLang = (v: unknown): v is Lang => v === 'en' || v === 'zh';
export const defaultLang = (): Lang => (typeof navigator !== 'undefined' && /^zh\b/i.test(navigator.language || '') ? 'zh' : 'en');

const EN = {
  title: 'Plus Pals',
  play: 'Play', map: 'Map', stickers: 'Stickers', daily: 'Daily', endless: 'Endless', versus: 'Versus', soon: 'Coming soon', parent: 'Grown-ups',
  back: 'Back', home: 'Home', undo: 'Undo', hint: 'Hint', restart: 'Again', scissors: 'Cut', next: 'Next', replay: 'Again', close: 'Close',
  world: 'World {n}', locked: 'Clear the one before', comingSoon: 'More levels soon',
  levelLabel: 'Level {id}', dailyLabel: 'Daily {day}', endlessLabel: 'Endless',
  streak: 'Streak {n}', dayStreak: '{n} days in a row', dailyDone: 'Done today', dailyNew: 'New today',
  best: 'Best {n}', share: 'Share result',
  cleared: 'Yum!', worldDone: '{name} is full of happy monsters!', allDone: 'Every monster is fed. Thank you for playing!', newSticker: 'New sticker',
  stickerCount: '{n} of {total}', stickerWants: 'This one eats {n}',
  gateTitle: 'Grown-ups only', gateAsk: 'Tap these numbers in order:', gateWrong: 'Not quite. Try the new numbers.',
  parentTitle: 'Parent corner', tier: 'Difficulty', tierSprout: 'Sprout', tierSapling: 'Sapling', tierTree: 'Tree',
  tierSproutHelp: 'Small sums, dots and voice on, and the hint button waves when your child waits a while.',
  tierSaplingHelp: 'Sums to 10, dots and voice on, hints when asked.',
  tierTreeHelp: 'Sums to 20, no dots, no voice, and hints only after a real try.',
  tierNote: 'The {n} campaign levels are the same at every tier. The tier changes the helpers, and what Daily and Endless make.',
  voice: 'Voice', dots: 'Dots on pals', language: 'Language', on: 'On', off: 'Off',
  progress: 'Progress', levelsCleared: 'Levels cleared', starsEarned: 'Stars', dailyStreak: 'Daily streak', endlessBest: 'Best Endless run',
  tricky: 'Numbers that took a few tries', trickyNone: 'Nothing yet.', times: '{n}×',
  reset: 'Reset progress', resetAsk: 'Erase all stars and stickers?', resetYes: 'Erase', resetNo: 'Keep',
  versusTitle: 'Versus', versusSoon: 'Two players, one screen. Coming soon.',
  numberWords: 'zero,one,two,three,four,five,six,seven,eight,nine'
};
const ZH: typeof EN = {
  title: '加加团',
  play: '开始', map: '地图', stickers: '贴纸', daily: '每日', endless: '无尽', versus: '对战', soon: '即将开放', parent: '家长',
  back: '返回', home: '首页', undo: '撤销', hint: '提示', restart: '重来', scissors: '剪刀', next: '下一关', replay: '再玩', close: '关闭',
  world: '第 {n} 世界', locked: '先通过前一关', comingSoon: '更多关卡马上来',
  levelLabel: '第 {id} 关', dailyLabel: '每日 {day}', endlessLabel: '无尽练习',
  streak: '连胜 {n}', dayStreak: '连续 {n} 天', dailyDone: '今天已完成', dailyNew: '今天的新题',
  best: '最高 {n}', share: '分享成绩',
  cleared: '好吃！', worldDone: '{name}的怪兽都吃饱啦！', allDone: '所有怪兽都喂饱了，谢谢你来玩！', newSticker: '新贴纸',
  stickerCount: '{n} / {total}', stickerWants: '它爱吃 {n}',
  gateTitle: '家长专用', gateAsk: '请按顺序点这几个数字：', gateWrong: '不对哦，换了一组数字再试试。',
  parentTitle: '家长角', tier: '难度', tierSprout: '小芽', tierSapling: '小树', tierTree: '大树',
  tierSproutHelp: '小数目，显示圆点、有语音；孩子停久了，提示按钮会招手。',
  tierSaplingHelp: '10 以内，显示圆点、有语音；需要时可以点提示。',
  tierTreeHelp: '20 以内，不显示圆点、没有语音；认真试过之后才有提示。',
  tierNote: '{n} 个闯关关卡在每个难度下都一样。难度只改变辅助，以及每日和无尽出的题。',
  voice: '语音', dots: '团子上的圆点', language: '语言', on: '开', off: '关',
  progress: '进度', levelsCleared: '已通过关卡', starsEarned: '星星', dailyStreak: '每日连续', endlessBest: '无尽最高连胜',
  tricky: '多试了几次的数字', trickyNone: '还没有。', times: '{n} 次',
  reset: '重置进度', resetAsk: '清空所有星星和贴纸吗？', resetYes: '清空', resetNo: '保留',
  versusTitle: '对战', versusSoon: '两个人，一块屏幕。即将开放。',
  numberWords: '零,一,二,三,四,五,六,七,八,九'
};
export type Key = keyof typeof EN;
export function createI18n(lang: Lang) {
  const table = lang === 'zh' ? ZH : EN;
  return { lang, t(key: Key, vars: Record<string, string | number> = {}) { return table[key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? '')); } };
}
export type I18n = ReturnType<typeof createI18n>;
