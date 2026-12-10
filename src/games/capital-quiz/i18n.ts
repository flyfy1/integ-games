import { siteLang } from '../../core/site-lang';
/** Geo Quiz in-game localisation (English / 简体中文). Scoped to this game on purpose; the site shell stays English. */
import { COUNTRIES, type CountryEntry, type Region } from './data';
import { NAMES_ZH, REGION_ZH } from './names-zh';

export type Lang = 'en' | 'zh';
export const LANGS: readonly Lang[] = ['en', 'zh'];
export const isLang = (v: unknown): v is Lang => v === 'en' || v === 'zh';
/** Chinese browsers start in Chinese, everyone else in English; the in-game toggle overrides and is remembered. */
/** The site language (src/core/site-lang.ts): the page and the game speak the same one. */
export const defaultLang = (): Lang => siteLang();

export const EN = {
  'lang.label': 'Language', 'lang.en': 'EN', 'lang.zh': '中文',
  'menu.title': 'Geo Quiz', 'menu.sub': '10 questions, easy to hard. Pick a mode.',
  'menu.rules': 'Right answers score {a} / {b} / {c} by difficulty · 🔥 answers in a row add +25 more each, up to +100',
  'menu.timer': '⏳ Beat the clock: {a}s easy, {b}s medium, {c}s hard per question. The sooner you answer, the more it scores — never less than 40% of the base points. Time out and it counts as wrong.',
  'menu.best': 'Best', 'menu.notYet': 'Not yet', 'menu.how': 'How scoring works',
  'mode.mix.name': 'World tour', 'mode.mix.blurb': 'Capitals, flags and outlines mixed', 'mode.mix.again': 'World traveller!', 'mode.mix.short': 'world tour',
  'atlas.count': 'Atlas {n}/{total}', 'atlas.aria': '{n} of {total} collected in your atlas', 'atlas.new': '🌍 New · atlas {n}/{total}', 'atlas.retry': '↩ Second chance',
  'result.atlas': 'New in atlas', 'result.recapNote': 'Missed ones come back sooner in later rounds.',
  'mode.capital.name': 'Guess the capital', 'mode.capital.blurb': 'A country, four capitals', 'mode.capital.choices': 'Capital choices', 'mode.capital.again': 'Capital genius!', 'mode.capital.short': 'capital',
  'mode.flag.name': 'Guess the flag', 'mode.flag.blurb': 'A flag, four countries', 'mode.flag.choices': 'Country choices', 'mode.flag.again': 'Flag master!', 'mode.flag.short': 'flag',
  'mode.shape.name': 'Guess the outline', 'mode.shape.blurb': 'A silhouette, four countries', 'mode.shape.choices': 'Country choices', 'mode.shape.again': 'Cartographer!', 'mode.shape.short': 'outline',
  'hud.question': 'Question', 'hud.score': 'Score', 'hud.progress': 'Progress',
  'streak.none': 'Streak', 'streak.aria': 'Streak {n}', 'streak.fresh': 'Fresh start', 'streak.max': 'Max +100', 'streak.bonus': 'Bonus +{n}',
  'diff.1': 'Easy', 'diff.2': 'Medium', 'diff.3': 'Hard', 'diff.aria': '{name}, up to {pts} points', 'diff.pts': 'up to {pts} pts',
  'timer.label': 'Time left', 'timer.worth': 'Worth now', 'timer.secs': '{n}s', 'timer.aria': 'Time left {n} seconds, worth {pts} points now', 'timer.expired': "Time's up", 'timer.earned': 'Earned',
  'card.flagAria': 'A national flag', 'card.shapeAria': 'A country outline',
  'prompt.capital': 'What is its capital?', 'prompt.flag': "Which country's flag is this?", 'prompt.shape': 'Which country has this outline?',
  'reveal.capital': 'Capital: {name}',
  'fb.correct': 'Correct! +{n}', 'fb.bonus': 'Base {base} → {timed} with {left}s left, + {bonus} streak bonus · {streak} in a row', 'fb.plain': '{diff} · base {base} → {timed} with {left}s left',
  'fb.timeoutCapital': "Time's up — it's {name}.", 'fb.timeoutCountry': "Time's up — that was {name}.", 'fb.timeoutHint': 'No points this time — the right answer is lit up in green.',
  'fb.wrongCapital': "Not quite — it's {name}.", 'fb.wrongCountry': 'Not quite — that was {name}.',
  'fb.lostRun': 'Your {n}-in-a-row run ends here — a new streak starts next question.', 'fb.hint': 'The right answer is lit up in green.',
  'btn.next': 'Next', 'btn.results': 'See results', 'btn.again': 'Play again', 'btn.menu': 'Change mode',
  'result.mid': 'Nicely navigated!', 'result.low': 'Good start — keep exploring!',
  'result.perfect': 'A perfect round — no misses!', 'result.recap': 'Worth remembering', 'result.totalAria': 'Total score {n}',
  'result.correct': 'Correct', 'result.bestStreak': 'Best streak', 'result.base': 'Base points', 'result.timeLoss': 'Time penalty', 'result.bonus': 'Streak bonus',
  'vs.first': '🏆 First {mode} best: {score}', 'vs.none': 'No best yet — every round is practice', 'vs.new': '🏆 New best! +{gain} over {prior}',
  'vs.match': 'Matched your best of {prior}', 'vs.behind': 'Best {prior} · {gap} to beat it',
  'menu.classic': 'Classic rounds', 'menu.challenges': 'Challenges',
  'daily.name': 'Daily Ten', 'daily.blurb': 'The same ten for everyone today, borders included', 'daily.streak': '🔥 {n}-day streak', 'daily.done': 'Today {score} · {correct}/10',
  'daily.new': 'New today', 'daily.pause': 'Miss a day and your streak just waits.', 'daily.title': 'Geo Quiz Daily Ten',
  'share.btn': 'Share result', 'share.copied': 'Copied!', 'share.shared': 'Shared!', 'share.manual': 'Select and copy:',
  'journey.name': 'Journey', 'journey.blurb': 'Continent by continent: collect passport stamps', 'journey.stamps': 'Stamps {n}/{total}',
  'journey.title': 'Passport', 'journey.sub': 'Two stops on each continent, then an exam. {pass} of 10 right earns the stamp and opens the next continent.',
  'journey.stop0': 'Stop 1 · Arrive', 'journey.stop1': 'Stop 2 · Explore', 'journey.stop2': 'Exam', 'journey.locked': 'Stamp {name} first',
  'journey.examBest': 'Best exam {n}/10', 'journey.stamped': 'Stamped', 'journey.replay': 'Retake exam', 'journey.back': 'Back',
  'result.passed': '🛂 Stamp earned: {name}!', 'result.failed': 'The exam needs {pass}/10. One more go!', 'result.stopDone': '✔ {stop} done', 'result.examAgain': 'Exam passed again',
  'result.allStamps': 'All six continents stamped. A true world traveller!', 'btn.passport': 'Passport', 'btn.continue': 'Continue',
  'ch.blitz.name': 'Blitz 60', 'ch.blitz.blurb': 'As many as you can in 60 seconds · a miss costs 3s', 'ch.blitz.short': 'Blitz',
  'ch.survival.name': 'Survival', 'ch.survival.blurb': 'Endless and getting harder · three lives', 'ch.survival.short': 'Survival',
  'ch.type.name': 'Type the capital', 'ch.type.blurb': 'Hard mode: no options, type it in (accents optional)', 'ch.type.short': 'type-in',
  'ch.daily.name': 'Daily Ten', 'ch.journey.name': 'Journey',
  'type.placeholder': 'Type the capital…', 'type.check': 'Check', 'type.pass': "Don't know", 'type.close': 'Accepted: it is spelled {name}', 'type.yours': 'You typed “{text}”',
  'type.label': 'Your answer',
  'prompt.type': 'Type its capital', 'prompt.border': 'Which of these borders it?', 'reveal.border': '{a} borders {b}', 'mode.border.choices': 'Country choices',
  'hud.lives': 'Lives', 'hud.right': 'Right', 'hud.time': 'Time',
  'timer.blitz': 'Blitz clock', 'fb.penalty': '−3s on the clock', 'fb.lifeLost': 'A life lost · {n} left',
  'result.timeUp': "Time's up!", 'result.outOfLives': 'Out of lives!', 'result.endless': '{n} right · {asked} asked', 'result.noBoard': 'Endless modes keep their own best here.'
} as const;
export type Key = keyof typeof EN;

export const ZH: Record<Key, string> = {
  'lang.label': '语言', 'lang.en': 'EN', 'lang.zh': '中文',
  'menu.title': 'Geo Quiz', 'menu.sub': '共 10 题，由易到难。选一个模式开始。',
  'menu.rules': '按难度答对得 {a} / {b} / {c} 分 · 🔥 连续答对每题再加 25 分，最多 +100',
  'menu.timer': '⏳ 限时作答：简单 {a} 秒、中等 {b} 秒、困难 {c} 秒。答得越快得分越高，最低保留基础分的 40%；超时算答错。',
  'menu.best': '最佳', 'menu.notYet': '暂无', 'menu.how': '计分规则',
  'mode.mix.name': '环球之旅', 'mode.mix.blurb': '首都、国旗、轮廓混合出题', 'mode.mix.again': '环球旅行家！', 'mode.mix.short': '环球之旅',
  'atlas.count': '图鉴 {n}/{total}', 'atlas.aria': '图鉴已收录 {n}/{total}', 'atlas.new': '🌍 新收录 · 图鉴 {n}/{total}', 'atlas.retry': '↩ 再来一次',
  'result.atlas': '图鉴新增', 'result.recapNote': '答错的题会在之后的回合更早再次出现。',
  'mode.capital.name': '猜首都', 'mode.capital.blurb': '给出国家，四选一首都', 'mode.capital.choices': '首都选项', 'mode.capital.again': '首都达人！', 'mode.capital.short': '首都',
  'mode.flag.name': '猜国旗', 'mode.flag.blurb': '给出国旗，四选一国家', 'mode.flag.choices': '国家选项', 'mode.flag.again': '国旗大师！', 'mode.flag.short': '国旗',
  'mode.shape.name': '猜轮廓', 'mode.shape.blurb': '给出轮廓，四选一国家', 'mode.shape.choices': '国家选项', 'mode.shape.again': '地图高手！', 'mode.shape.short': '轮廓',
  'hud.question': '题号', 'hud.score': '得分', 'hud.progress': '进度',
  'streak.none': '连对', 'streak.aria': '连对 {n}', 'streak.fresh': '重新开始', 'streak.max': '满额 +100', 'streak.bonus': '奖励 +{n}',
  'diff.1': '简单', 'diff.2': '中等', 'diff.3': '困难', 'diff.aria': '{name}，最高 {pts} 分', 'diff.pts': '最高 {pts} 分',
  'timer.label': '剩余时间', 'timer.worth': '现在可得', 'timer.secs': '{n} 秒', 'timer.aria': '剩余 {n} 秒，现在答对可得 {pts} 分', 'timer.expired': '时间到', 'timer.earned': '本题得分',
  'card.flagAria': '一面国旗', 'card.shapeAria': '一个国家的轮廓',
  'prompt.capital': '它的首都是哪里？', 'prompt.flag': '这是哪个国家的国旗？', 'prompt.shape': '这是哪个国家的轮廓？',
  'reveal.capital': '首都：{name}',
  'fb.correct': '答对了！+{n}', 'fb.bonus': '基础 {base} → 剩余 {left} 秒折算 {timed}，加连对奖励 {bonus} · 连对 {streak} 题', 'fb.plain': '{diff} · 基础 {base} → 剩余 {left} 秒折算 {timed}',
  'fb.timeoutCapital': '时间到——答案是{name}。', 'fb.timeoutCountry': '时间到——这是{name}。', 'fb.timeoutHint': '本题不得分——正确答案已用绿色标出。',
  'fb.wrongCapital': '差一点——答案是{name}。', 'fb.wrongCountry': '差一点——这是{name}。',
  'fb.lostRun': '连对 {n} 题的纪录到此为止——下一题重新累计。', 'fb.hint': '正确答案已用绿色标出。',
  'btn.next': '下一题', 'btn.results': '查看结果', 'btn.again': '再来一局', 'btn.menu': '换模式',
  'result.mid': '漂亮的环球之旅！', 'result.low': '好的开始——继续探索吧！',
  'result.perfect': '满分一局——全部答对！', 'result.recap': '值得记住', 'result.totalAria': '总分 {n}',
  'result.correct': '答对', 'result.bestStreak': '最长连对', 'result.base': '基础分', 'result.timeLoss': '用时折损', 'result.bonus': '连对奖励',
  'vs.first': '🏆 首个{mode}模式最佳：{score}', 'vs.none': '还没有最佳成绩——每一局都是练习', 'vs.new': '🏆 新纪录！比 {prior} 高 {gain}',
  'vs.match': '与你的最佳 {prior} 持平', 'vs.behind': '最佳 {prior} · 还差 {gap} 分超越',
  'menu.classic': '经典模式', 'menu.challenges': '挑战',
  'daily.name': '每日十题', 'daily.blurb': '今天所有人同一套十题，含邻国题', 'daily.streak': '🔥 连续 {n} 天', 'daily.done': '今日 {score} · 答对 {correct}/10',
  'daily.new': '今日未玩', 'daily.pause': '漏玩一天也没关系，连续天数会等你。', 'daily.title': 'Geo Quiz 每日十题',
  'share.btn': '分享成绩', 'share.copied': '已复制！', 'share.shared': '已分享！', 'share.manual': '请选中复制：',
  'journey.name': '护照之旅', 'journey.blurb': '一个大洲一个大洲地走，收集护照印章', 'journey.stamps': '印章 {n}/{total}',
  'journey.title': '护照', 'journey.sub': '每个大洲先走两站，再参加考试。答对 {pass}/10 即可盖章，并解锁下一个大洲。',
  'journey.stop0': '第一站 · 抵达', 'journey.stop1': '第二站 · 探索', 'journey.stop2': '考试', 'journey.locked': '先拿到{name}的印章',
  'journey.examBest': '考试最佳 {n}/10', 'journey.stamped': '已盖章', 'journey.replay': '重考', 'journey.back': '返回',
  'result.passed': '🛂 获得印章：{name}！', 'result.failed': '考试需要答对 {pass}/10，再来一次！', 'result.stopDone': '✔ {stop} 完成', 'result.examAgain': '再次通过考试',
  'result.allStamps': '六个大洲全部盖章，真正的环球旅行家！', 'btn.passport': '护照', 'btn.continue': '继续',
  'ch.blitz.name': '六十秒快答', 'ch.blitz.blurb': '60 秒内能答多少答多少 · 答错扣 3 秒', 'ch.blitz.short': '快答',
  'ch.survival.name': '三条命', 'ch.survival.blurb': '无尽模式，越来越难 · 共三条命', 'ch.survival.short': '三条命',
  'ch.type.name': '拼写首都', 'ch.type.blurb': '困难模式：没有选项，直接输入（可不写重音符号）', 'ch.type.short': '拼写',
  'ch.daily.name': '每日十题', 'ch.journey.name': '护照之旅',
  'type.placeholder': '输入首都名称…', 'type.check': '确定', 'type.pass': '不知道', 'type.close': '算你对：正确写法是{name}', 'type.yours': '你输入的是“{text}”',
  'type.label': '你的答案',
  'prompt.type': '输入它的首都', 'prompt.border': '下面哪个国家与它接壤？', 'reveal.border': '{a}与{b}接壤', 'mode.border.choices': '国家选项',
  'hud.lives': '生命', 'hud.right': '答对', 'hud.time': '时间',
  'timer.blitz': '快答计时', 'fb.penalty': '计时扣 3 秒', 'fb.lifeLost': '失去一条命 · 还剩 {n} 条',
  'result.timeUp': '时间到！', 'result.outOfLives': '生命用完了！', 'result.endless': '答对 {n} 题 · 共 {asked} 题', 'result.noBoard': '无尽模式的最佳成绩单独记录。'
};

const DICTS: Record<Lang, Record<Key, string>> = { en: EN, zh: ZH };
export function t(lang: Lang, key: Key, params: Record<string, string | number> = {}): string {
  return DICTS[lang][key].replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? ''));
}

const byCountry = new Map<string, CountryEntry>(COUNTRIES.map((c) => [c.country, c]));
const byCapital = new Map<string, CountryEntry>(COUNTRIES.map((c) => [c.capital, c]));
export const countryName = (entry: CountryEntry, lang: Lang): string => (lang === 'zh' ? NAMES_ZH[entry.iso]?.[0] ?? entry.country : entry.country);
export const capitalName = (entry: CountryEntry, lang: Lang): string => (lang === 'zh' ? NAMES_ZH[entry.iso]?.[1] ?? entry.capital : entry.capital);
export const regionName = (region: Region, lang: Lang): string => (lang === 'zh' ? REGION_ZH[region] : region);
/** Options are stored as English strings (stable across language switches and old saves); translate for display. */
export const countryLabel = (english: string, lang: Lang): string => { const e = byCountry.get(english); return e ? countryName(e, lang) : english; };
export const capitalLabel = (english: string, lang: Lang): string => { const e = byCapital.get(english); return e ? capitalName(e, lang) : english; };
