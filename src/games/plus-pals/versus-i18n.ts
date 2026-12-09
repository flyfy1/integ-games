import type { Lang } from './types';

/** Versus text (English / 简体中文). Kept apart from i18n.ts so the two can change independently. */
const EN = {
  title: 'Versus', back: 'Back', home: 'Home', setup: 'Change players',
  modeRace: 'Two players', modeTurns: 'Take turns', modeRobot: 'Play the robot',
  modeRaceHelp: 'Each has a board. First to feed their monster gets the point.',
  modeTurnsHelp: 'One board, one move each. Whoever feeds a monster gets the point.',
  modeRobotHelp: 'Race a robot. Watch its pals move above yours.',
  player: 'Player {n}', changeMonster: 'Another monster',
  tierSprout: 'Sprout', tierSapling: 'Sapling', tierTree: 'Tree',
  robotEasy: 'Dozy', robotNormal: 'Beep', robotHard: 'Zoom',
  robotEasyHelp: 'sleepy', robotNormalHelp: 'steady', robotHardHelp: 'quick',
  firstTo: 'First to {n}', facing: 'Face to face', side: 'Side by side',
  go: 'Go!', undo: 'Undo', scissors: 'Cut', pause: 'Pause', resume: 'Keep playing', rematch: 'Again',
  youWin: 'You win!', soClose: 'So close!', robotWins: '{name} wins!',
  score: '{a} : {b}', wants: 'wants {n}', turnOf: 'Player {n} to move',
  win1: 'Burp! Best lunch ever!', win2: 'Yum yum, my tummy is so full!', win3: 'More! Oh wait, I am full.',
  lose1: 'My tummy is still rumbling. Again?', lose2: 'I was one bite away from dessert!', lose3: 'Next time I eat first!',
  robotLost: 'Bzzt… you are too fast for me!', robotWon: 'Beep! That was a good game!'
};
const ZH: typeof EN = {
  title: '对战', back: '返回', home: '首页', setup: '换人换难度',
  modeRace: '两个人比', modeTurns: '轮流来', modeRobot: '和机器人比',
  modeRaceHelp: '一人一块板，谁先喂饱自己的怪兽，谁得一分。',
  modeTurnsHelp: '同一块板，一人走一步。谁把怪兽喂饱，谁得一分。',
  modeRobotHelp: '和机器人比快，它的团子就在你上面动。',
  player: '玩家 {n}', changeMonster: '换一只怪兽',
  tierSprout: '小芽', tierSapling: '小树', tierTree: '大树',
  robotEasy: '呼呼', robotNormal: '嘀嘀', robotHard: '飞飞',
  robotEasyHelp: '爱打瞌睡', robotNormalHelp: '不快不慢', robotHardHelp: '飞快',
  firstTo: '先得 {n} 分', facing: '面对面', side: '并排坐',
  go: '开始！', undo: '撤销', scissors: '剪刀', pause: '暂停', resume: '接着玩', rematch: '再来一局',
  youWin: '赢啦！', soClose: '就差一点点！', robotWins: '{name}赢了！',
  score: '{a} : {b}', wants: '想要 {n}', turnOf: '轮到玩家 {n}',
  win1: '嗝～这顿吃得最香！', win2: '好吃好吃，肚子圆滚滚！', win3: '还要！哦不，我饱了。',
  lose1: '我的肚子还在咕咕叫，再来？', lose2: '差一口就吃到甜点了！', lose3: '下次我要先吃到！',
  robotLost: '嘀嘀……你太快啦，我追不上！', robotWon: '嘀！这一局真好玩！'
};
export type VKey = keyof typeof EN;
export function versusText(lang: Lang) {
  const table = lang === 'zh' ? ZH : EN;
  return (key: VKey, vars: Record<string, string | number> = {}) => table[key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}
export const WIN_LINES: readonly VKey[] = ['win1', 'win2', 'win3'];
export const LOSE_LINES: readonly VKey[] = ['lose1', 'lose2', 'lose3'];
