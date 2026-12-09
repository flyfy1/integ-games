/** Frost Glide interface text (English / 简体中文). Level names and tips carry their own pairs in levels.ts. */
export type Lang = 'en' | 'zh';
export const isLang = (v: unknown): v is Lang => v === 'en' || v === 'zh';
export const defaultLang = (): Lang => (typeof navigator !== 'undefined' && /^zh\b/i.test(navigator.language || '') ? 'zh' : 'en');

const EN = {
  title: 'Frost Glide',
  undo: 'Undo', reset: 'Reset', hint: 'Hint', levels: 'Levels', next: 'Next', replay: 'Play again', back: 'Back',
  level: 'Level {n} / {total}', moves: 'Moves {n}', par: 'Par {n}',
  stuck: 'The light gate is out of reach from here.', stuckUndo: 'Undo',
  hintGo: 'Slide {dir} · shortest from here is {n}',
  dirU: 'up', dirD: 'down', dirL: 'left', dirR: 'right',
  clear: 'Cleared!', perfect: 'Perfect!', allClear: 'Every lake crossed!',
  result: '<b>{n}</b> moves · shortest is {par}', hintsUsed: '{n} hints used', hintsUsed1: '1 hint used',
  remarkPerfect: 'That is the shortest route. Lovely.', remarkMore: 'There is a shorter way. Think it over once more?',
  totalStars: '{n} of {total} stars',
  menuTitle: 'Choose a level', menuSub: '{n} / {total} stars · match the shortest route for three',
  locked: 'Clear the one before',
  keys: 'Arrows / WASD slide · Z undo · R reset · H hint · L levels',
  lang: '中文'
};
const ZH: typeof EN = {
  title: '冰湖灯灵',
  undo: '撤销', reset: '重来', hint: '提示', levels: '选关', next: '下一关', replay: '再挑战一次', back: '返回',
  level: '第 {n} / {total} 关', moves: '{n} 步', par: '最优 {n}',
  stuck: '从这里已经走不到光门了。', stuckUndo: '撤销',
  hintGo: '往{dir}滑 · 从这里最少还要 {n} 步',
  dirU: '上', dirD: '下', dirL: '左', dirR: '右',
  clear: '过关！', perfect: '完美！', allClear: '全部通关！',
  result: '用了 <b>{n}</b> 步，最优解是 {par} 步', hintsUsed: '用了 {n} 次提示', hintsUsed1: '用了 1 次提示',
  remarkPerfect: '这就是最短路线，漂亮。', remarkMore: '还有更短的走法，要不要再想想？',
  totalStars: '总星数 {n} / {total}',
  menuTitle: '选择关卡', menuSub: '已收集 {n} / {total} 颗星 · 步数等于最优解拿三星',
  locked: '先通过前一关',
  keys: '方向键 / WASD 滑行 · Z 撤销 · R 重来 · H 提示 · L 选关',
  lang: 'EN'
};
export type Key = keyof typeof EN;
export function createI18n(lang: Lang) {
  const table = lang === 'zh' ? ZH : EN;
  return { lang, t(key: Key, vars: Record<string, string | number> = {}) { return table[key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? '')); } };
}
export type I18n = ReturnType<typeof createI18n>;
