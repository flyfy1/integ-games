import { siteLang } from '../../core/site-lang';
/** Pad Pals in-game localisation (English / 简体中文), scoped to this game like Geo Quiz. SPOKEN lines also ship as recorded audio. */
export type Lang = 'en' | 'zh';
export const isLang = (v: unknown): v is Lang => v === 'en' || v === 'zh';
/** The site language (src/core/site-lang.ts): the page and the game speak the same one. */
export const defaultLang = (): Lang => siteLang();

const EN = {
  'title': 'Pad Pals', 'title.sub': 'Learn your game controller, one button at a time',
  'title.press': 'Press any button to start!', 'title.keys': 'No controller? Keyboard, mouse and touch work too.',
  'map.stars': 'Stars {n}', 'map.lab': 'Playground', 'map.help': 'Move to pick · Bottom button to go · L / R shoulders change difficulty',
  'world.0': 'Buttons', 'world.1': 'Directions', 'world.2': 'Shoulders', 'world.3': 'Both hands', 'world.4': 'Party',
  'diff.0': 'Chick', 'diff.1': 'Bunny', 'diff.2': 'Tiger',
  'ready': 'Get ready…', 'locked': 'Finish the level before this one first',
  'result.great': 'Amazing!', 'result.good': 'Well done!', 'result.ok': 'You did it!', 'result.misses': 'Oops: {n}',
  'result.next': 'Next', 'result.again': 'Again', 'result.map': 'Map', 'result.best': 'New best!', 'result.sticker': 'New sticker!', 'result.toSticker': 'Next sticker',
  'map.album': 'Stickers', 'album.title': 'Sticker Book', 'album.next': '{n} more ⭐ for the next sticker', 'album.full': 'You found every sticker!', 'album.back': 'Press any button to go back',
  'master.title': 'Controller Master!', 'master.sub': 'You finished every {name} level!', 'master.go': 'Press any button',
  'tug.join': 'Player 2: press an arrow key to join!', 'tug.two': 'Bear: W A S D  ·  Bunny: arrow keys',
  'result.p1': 'Bear wins!', 'result.p2': 'Bunny wins!',
  'lab.title': 'Playground', 'lab.hint': 'Press everything! Your stickers pop out. Start goes back.',
  'calib.title': 'Set up buttons', 'calib.press': 'Press: {name}', 'calib.done': 'All set!', 'calib.nopad': 'Press a button on the controller. No controller? Tap Cancel.',
  'btn.connect': '🎮 Connect 2-in-1 receiver', 'btn.map': 'Map', 'btn.skip': 'Skip level', 'btn.setup': 'Set up buttons', 'btn.skipButton': 'No such button', 'btn.cancel': 'Cancel',
  'pad.none': 'No controller', 'pad.on': 'P{n} ready', 'pad.wait': 'P{n}: press a button', 'pad.needConnect': 'Click Connect to use both pads', 'pad.lost': 'Controller unplugged. Plug it back in.', 'pad.fail': 'Could not connect: {error}',
  'name.south': 'bottom button', 'name.east': 'right button', 'name.west': 'left button', 'name.north': 'top button',
  'name.l1': 'left shoulder', 'name.r1': 'right shoulder', 'name.l2': 'left trigger', 'name.r2': 'right trigger', 'name.select': 'select button', 'name.start': 'start button', 'name.l3': 'press the left stick', 'name.r3': 'press the right stick',
  'level.hello': 'Hello Flowers', 'hint.hello': 'Press any button to grow a flower!',
  'level.two': 'Frog Pond', 'hint.two': 'Press the button that glows!',
  'level.mole': 'Mole Party', 'hint.mole': 'Moles match the four buttons. Bonk them!',
  'level.maze': 'Carrot Path', 'hint.maze': 'Use the cross pad to walk to the carrot.',
  'level.roam': 'Star Flight', 'hint.roam': 'Push the left stick to fly. A little push goes slow!',
  'level.flick': 'Balloon Arrows', 'hint.flick': 'Push the stick the way the arrow points.',
  'level.catch': 'Apple Catch', 'hint.catch': 'Your fingers on top! Left shoulder or right shoulder?',
  'level.hold': 'Big Balloon', 'hint.hold': 'Hold the trigger to pump. Let go in the green!',
  'level.simon': 'Copy Parrot', 'hint.simon': 'Watch the parrot, then press the same buttons.',
  'level.aim': 'Bubble Cannon', 'hint.aim': 'Right stick aims. Right shoulder fires!',
  'level.hop': 'Kangaroo Run', 'hint.hop': 'Left stick runs. Bottom button jumps!',
  'level.rhythm': 'Music Rain', 'hint.rhythm': 'Press when the note lands on the line.',
  'level.boss': 'Silly Robot', 'hint.boss': 'Do what the robot asks!',
  'level.tug': 'Tug of War', 'hint.tug': 'Press the glowing button first to pull!',
  'simon.watch': 'Watch the parrot…', 'simon.turn': 'Your turn!', 'simon.again': 'Almost! Try again.',
  'calib.press.south': 'Press the bottom button', 'calib.press.east': 'Press the right button', 'calib.press.west': 'Press the left button', 'calib.press.north': 'Press the top button', 'calib.press.l1': 'Press the left shoulder', 'calib.press.r1': 'Press the right shoulder', 'calib.press.l2': 'Press the left trigger', 'calib.press.r2': 'Press the right trigger', 'calib.press.select': 'Press the select button', 'calib.press.start': 'Press the start button',
  'world.combo': 'Combos',
  'level.rocket': 'Rocket Launch', 'hint.rocket': 'Hold the trigger for fuel, then tap the button to fly!',
  'level.surf': 'Wave Rider', 'hint.surf': 'Push the stick and tap the button together!',
  'level.paint': 'Twin Painter', 'hint.paint': 'Point both sticks the way the arrows show!',
  'level.disco': 'Disco Robot', 'hint.disco': 'Do both moves at the same time!',
  'level.carry': 'Balloon Carry', 'hint.carry': 'Bump the balloon when it floats down to you!',
  'level.race': 'Button Race', 'hint.race': 'Press the button over your head to run!',
  'party.join': 'Player 2: press an arrow key or Enter to join!', 'party.two': 'Bear: I J K L  ·  Bunny: arrow keys and Enter',
  'map.scene': 'Sticker Scene', 'map.remix': 'Surprise',
  'scene.title': 'Sticker Scene', 'scene.hint': 'Pick a sticker with the shoulders, move it, and press the bottom button to stick it!',
  'scene.help': 'L / R: sticker · Bottom: stick · Top: undo · Triggers: new picture · Start: back', 'scene.empty': 'Earn stars to get stickers!',
  'remix.title': 'Surprise Remix', 'remix.hint': 'Five quick games, a new mix every day!', 'remix.round': 'Round {n} of {total}',
  'remix.done': 'Remix done!', 'remix.streak': 'Day streak {n}', 'remix.locked': 'Finish a level first', 'remix.today': 'Done today', 'remix.gift': 'Surprise sticker!',
  'result.team': 'Teamwork!'
} as const;
export type Key = keyof typeof EN;

const ZH: Record<Key, string> = {
  'title': '手柄小伙伴', 'title.sub': '一个按键一个按键，慢慢认识游戏手柄',
  'title.press': '按手柄上任意一个键开始！', 'title.keys': '没有手柄也可以用键盘、鼠标或触屏。',
  'map.stars': '星星 {n}', 'map.lab': '游乐场', 'map.help': '选关卡 · 下面的键进入 · 左右肩键换难度',
  'world.0': '认识按键', 'world.1': '学方向', 'world.2': '肩键扳机', 'world.3': '双手配合', 'world.4': '一起玩',
  'diff.0': '小鸡', 'diff.1': '小兔', 'diff.2': '老虎',
  'ready': '准备好…', 'locked': '先完成前面一关',
  'result.great': '太棒了！', 'result.good': '真不错！', 'result.ok': '完成啦！', 'result.misses': '小失误：{n}',
  'result.next': '下一关', 'result.again': '再玩一次', 'result.map': '回地图', 'result.best': '新纪录！', 'result.sticker': '新贴纸！', 'result.toSticker': '下一张贴纸',
  'map.album': '贴纸册', 'album.title': '贴纸册', 'album.next': '再拿 {n} 颗 ⭐ 就有新贴纸', 'album.full': '所有贴纸都集齐啦！', 'album.back': '按任意键返回',
  'master.title': '手柄小达人！', 'master.sub': '“{name}”难度的关卡全部完成啦！', 'master.go': '按任意键继续',
  'tug.join': '二号玩家：按方向键加入！', 'tug.two': '小熊：W A S D  ·  小兔：方向键',
  'result.p1': '小熊赢了！', 'result.p2': '小兔赢了！',
  'lab.title': '游乐场', 'lab.hint': '什么键都按按看，贴纸会蹦出来！开始键返回。',
  'calib.title': '设置按键', 'calib.press': '请按：{name}', 'calib.done': '设置好了！', 'calib.nopad': '请按手柄上的键。没有手柄？点“取消”。',
  'btn.connect': '🎮 连接一拖二接收器', 'btn.map': '地图', 'btn.skip': '跳过这关', 'btn.setup': '设置按键', 'btn.skipButton': '没有这个键', 'btn.cancel': '取消',
  'pad.none': '未检测到手柄', 'pad.on': '{n}号手柄正常', 'pad.wait': '{n}号：按一下手柄', 'pad.needConnect': '点“连接”才能用两个手柄', 'pad.lost': '手柄断开了，请重新插好。', 'pad.fail': '连接失败：{error}',
  'name.south': '下面的键', 'name.east': '右边的键', 'name.west': '左边的键', 'name.north': '上面的键',
  'name.l1': '左肩键', 'name.r1': '右肩键', 'name.l2': '左扳机', 'name.r2': '右扳机', 'name.select': '选择键', 'name.start': '开始键', 'name.l3': '按下左摇杆', 'name.r3': '按下右摇杆',
  'level.hello': '你好小花', 'hint.hello': '按任意一个键，小花就长出来！',
  'level.two': '青蛙池塘', 'hint.two': '哪个键在发光，就按哪个！',
  'level.mole': '地鼠派对', 'hint.mole': '地鼠的位置和四个键一样，敲它！',
  'level.maze': '萝卜小路', 'hint.maze': '用十字键走到胡萝卜那里。',
  'level.roam': '星星飞行', 'hint.roam': '推左摇杆飞起来，轻轻推就飞得慢！',
  'level.flick': '箭头气球', 'hint.flick': '箭头指哪边，摇杆就推哪边。',
  'level.catch': '接苹果', 'hint.catch': '手指放到手柄顶上！按左肩键还是右肩键？',
  'level.hold': '吹大气球', 'hint.hold': '按住扳机打气，到绿色就松手！',
  'level.simon': '学舌鹦鹉', 'hint.simon': '先看鹦鹉按，再照着按一遍。',
  'level.aim': '泡泡大炮', 'hint.aim': '右摇杆瞄准，右肩键发射！',
  'level.hop': '袋鼠快跑', 'hint.hop': '左摇杆跑，下面的键跳！',
  'level.rhythm': '音符雨', 'hint.rhythm': '音符落到线上时按下去。',
  'level.boss': '呆萌机器人', 'hint.boss': '机器人说什么，你就做什么！',
  'level.tug': '拔河比赛', 'hint.tug': '谁先按发光的键，谁就拉一下！',
  'simon.watch': '看鹦鹉怎么按…', 'simon.turn': '轮到你了！', 'simon.again': '差一点！再来一次。',
  'calib.press.south': '请按下面的键', 'calib.press.east': '请按右边的键', 'calib.press.west': '请按左边的键', 'calib.press.north': '请按上面的键', 'calib.press.l1': '请按左肩键', 'calib.press.r1': '请按右肩键', 'calib.press.l2': '请按左扳机', 'calib.press.r2': '请按右扳机', 'calib.press.select': '请按选择键', 'calib.press.start': '请按开始键',
  'world.combo': '组合技',
  'level.rocket': '火箭发射', 'hint.rocket': '按住扳机加油，再按按键发射！',
  'level.surf': '冲浪小将', 'hint.surf': '推摇杆的同时按按键！',
  'level.paint': '双手画家', 'hint.paint': '两个摇杆都推向箭头的方向！',
  'level.disco': '迪斯科机器人', 'hint.disco': '两个动作一起做！',
  'level.carry': '一起运气球', 'hint.carry': '气球飘到你这边时，把它顶起来！',
  'level.race': '按键赛跑', 'hint.race': '按头顶上的键就能往前跑！',
  'party.join': '二号玩家：按方向键或回车加入！', 'party.two': '小熊：I J K L  ·  小兔：方向键和回车',
  'map.scene': '贴纸画', 'map.remix': '惊喜',
  'scene.title': '贴纸画', 'scene.hint': '用肩键选贴纸，移到想放的地方，按下面的键贴上去！',
  'scene.help': '肩键：换贴纸 · 下键：贴上 · 上键：撤销 · 扳机：换图画 · 开始键：返回', 'scene.empty': '拿星星就能换贴纸！',
  'remix.title': '每日惊喜', 'remix.hint': '五个小游戏，每天都不一样！', 'remix.round': '第 {n} 关，共 {total} 关',
  'remix.done': '惊喜挑战完成！', 'remix.streak': '连续 {n} 天', 'remix.locked': '先完成一关吧', 'remix.today': '今天完成啦', 'remix.gift': '惊喜贴纸！',
  'result.team': '合作成功！'
};

/** Every line the game says out loud. scripts/generate-pad-pals-voice.mjs records one file per line and language. */
export const SPOKEN = [
  ...(['hello', 'two', 'mole', 'maze', 'roam', 'flick', 'catch', 'hold', 'simon', 'aim', 'hop', 'rhythm', 'boss', 'tug', 'rocket', 'surf', 'paint', 'disco', 'carry', 'race'] as const).map((id) => `hint.${id}` as const),
  ...(['south', 'east', 'west', 'north', 'l1', 'r1', 'l2', 'r2', 'select', 'start'] as const).map((id) => `calib.press.${id}` as const),
  'simon.watch', 'simon.turn', 'simon.again', 'diff.0', 'diff.1', 'diff.2', 'locked', 'calib.done', 'result.great', 'result.good', 'result.ok', 'result.p1', 'result.p2',
  'scene.hint', 'remix.hint', 'remix.done', 'result.team'
] as const;
export type SpokenKey = typeof SPOKEN[number];

export function t(lang: Lang, key: Key, params?: Record<string, string | number>) {
  const text: string = lang === 'zh' ? ZH[key] : EN[key];
  return params ? text.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? '')) : text;
}
