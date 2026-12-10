import { siteLang } from '../../core/site-lang';
/** Frost Glide interface text (English / 简体中文). Chapter and level names and tips carry their own pairs in level-data.ts. */
export type Lang = 'en' | 'zh';
export const isLang = (v: unknown): v is Lang => v === 'en' || v === 'zh';
/** The site language (src/core/site-lang.ts): the page and the game speak the same one. */
export const defaultLang = (): Lang => siteLang();

const EN = {
  title: 'Frost Glide',
  undo: 'Undo', reset: 'Reset', hint: 'Hint', levels: 'Levels', next: 'Next', replay: 'Play again', back: 'Back',
  levelN: 'Level {code}', chapterN: 'Chapter {n}', testBoard: 'Test board', moves: 'Moves {n}', par: 'Par {n}',
  stuck: 'The light gate is out of reach from here.', stuckUndo: 'Undo',
  hintGo: 'Slide {dir} · shortest from here is {n}',
  dirU: 'up', dirD: 'down', dirL: 'left', dirR: 'right',
  clear: 'Cleared!', perfect: 'Perfect!', allClear: 'Every lake crossed!',
  result: '<b>{n}</b> moves · shortest is {par}', hintsUsed: '{n} hints used', hintsUsed1: '1 hint used',
  remarkPerfect: 'That is the shortest route. Lovely.', remarkMore: 'There is a shorter way. Think it over once more?',
  totalStars: '{n} of {total} stars',
  chapterDone: 'Chapter {n} · {name} complete · ★ {stars}/{total}',
  chapterClear: 'Chapter {n} complete!', chapterCleared: 'Chapter complete', chapterPerfect: 'Every level at par: a golden crest.', nextChapter: 'Next: chapter {n} · {name}',
  chapterEnd: 'End of chapter {n} · {name} · {left} levels here still to clear', chapterEnd1: 'End of chapter {n} · {name} · 1 level here still to clear',
  leftToClear: 'That was the last lake. {n} levels are still to clear.', leftToClear1: 'That was the last lake. 1 level is still to clear.',
  menuTitle: 'Choose a level', menuSub: '★ {n} / {total} · {done} / {levels} cleared · match the shortest route for three stars',
  locked: 'Locked',
  lockedWhy: '{code} is locked: clear {n} more of the earlier levels first. You can leave two behind.',
  lockedWhy1: '{code} is locked: clear one more of the earlier levels first. You can leave two behind.',
  stats: 'Stats', statsTitle: 'Level stats', statsSub: 'This device only. Time runs while a level is on screen, thinking before the first move included. Time, hints, undos and resets are counted up to the first clear.',
  copy: 'Copy', copied: 'Copied', copyFailed: 'Could not copy',
  stLevel: 'Level', stPar: 'Par', stMoves: 'Moves', stTime: 'Time', stHints: 'Hints', stUndos: 'Undos', stResets: 'Resets', stTries: 'Tries',
  keys: 'Arrows / WASD slide · Z undo · R reset · H hint · L levels',
  lang: '中文'
};
const ZH: typeof EN = {
  title: '冰湖灯灵',
  undo: '撤销', reset: '重来', hint: '提示', levels: '选关', next: '下一关', replay: '再挑战一次', back: '返回',
  levelN: '第 {code} 关', chapterN: '第 {n} 章', testBoard: '测试关', moves: '{n} 步', par: '最优 {n}',
  stuck: '从这里已经走不到光门了。', stuckUndo: '撤销',
  hintGo: '往{dir}滑 · 从这里最少还要 {n} 步',
  dirU: '上', dirD: '下', dirL: '左', dirR: '右',
  clear: '过关！', perfect: '完美！', allClear: '全部通关！',
  result: '用了 <b>{n}</b> 步，最优解是 {par} 步', hintsUsed: '用了 {n} 次提示', hintsUsed1: '用了 1 次提示',
  remarkPerfect: '这就是最短路线，漂亮。', remarkMore: '还有更短的走法，要不要再想想？',
  totalStars: '总星数 {n} / {total}',
  chapterDone: '第 {n} 章 · {name} 完成 · ★ {stars}/{total}',
  chapterClear: '第 {n} 章通关！', chapterCleared: '本章已通关', chapterPerfect: '全章步步最优，拿下金色徽章。', nextChapter: '接下来：第 {n} 章 · {name}',
  chapterEnd: '第 {n} 章 · {name} 到此结束 · 本章还有 {left} 关没过', chapterEnd1: '第 {n} 章 · {name} 到此结束 · 本章还有 1 关没过',
  leftToClear: '这是最后一片湖了，还有 {n} 关没过。', leftToClear1: '这是最后一片湖了，还有 1 关没过。',
  menuTitle: '选择关卡', menuSub: '★ {n} / {total} · 已过 {done} / {levels} 关 · 步数等于最优解拿三星',
  locked: '未解锁',
  lockedWhy: '{code} 还没解锁：再通过前面的 {n} 关就行，最多可以留两关不过。',
  lockedWhy1: '{code} 还没解锁：再通过前面的 1 关就行，最多可以留两关不过。',
  stats: '统计', statsTitle: '关卡统计', statsSub: '只记录这台设备。关卡一出现就开始计时，动手前的思考也算。用时、提示、撤销、重来都算到第一次过关为止。',
  copy: '复制', copied: '已复制', copyFailed: '复制失败',
  stLevel: '关卡', stPar: '最优', stMoves: '步数', stTime: '用时', stHints: '提示', stUndos: '撤销', stResets: '重来', stTries: '尝试',
  keys: '方向键 / WASD 滑行 · Z 撤销 · R 重来 · H 提示 · L 选关',
  lang: 'EN'
};
export type Key = keyof typeof EN;
export function createI18n(lang: Lang) {
  const table = lang === 'zh' ? ZH : EN;
  return { lang, t(key: Key, vars: Record<string, string | number> = {}) { return table[key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? '')); } };
}
export type I18n = ReturnType<typeof createI18n>;
