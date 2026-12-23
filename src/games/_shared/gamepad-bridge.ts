/**
 * Lets a controller play the keyboard-driven cabinets. Each game keeps its own input code: the bridge reads the
 * Gamepad Kit once per frame and sends the matching key events, like the mobile controls do for touch.
 * Pad Pals reads the kit directly because it needs every stick and trigger, so it stays out of this list.
 */
import { BUTTON_INDEX, createInput, startLoop, syntheticKeys, type ButtonName, type Direction, type PadState, type PadStatus } from './gamepad-kit';

export type BridgeControl = Exclude<ButtonName, 'start'> | Direction;
export type BridgeProfile = Partial<Record<BridgeControl, string>>;
type Label = readonly [en: string, zh: string];
type Repeat = { delay: number; every: number };

const ARROWS: BridgeProfile = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };
const ACTION: BridgeProfile = { ...ARROWS, south: ' ', select: 'r' };
const CHOICES: BridgeProfile = { ...ACTION, west: '1', north: '2', east: '3' };
export const gamepadProfiles: Record<string, BridgeProfile> = {
  'merge-2048': { ...ARROWS, north: 'u', west: 'm' }, 'block-drop': { ...ARROWS, south: 'ArrowUp', east: 'ArrowUp', north: ' ', r1: ' ', l1: 'c', l2: 'm', select: 'r' }, snake: { ...ARROWS, select: 'r' }, mines: { ...ACTION, south: 'Enter', east: 'f' },
  // Solitaire picks columns by number, so the seven columns sit across the buttons from left to right.
  solitaire: { l2: '1', l1: '2', west: '3', north: '4', east: '5', r1: '6', r2: '7', south: 'd', up: 'w', down: 'Enter', select: 'r' },
  sudoku: { ...ARROWS, south: '1', east: '2', west: '3', north: '4', l1: '5', r1: '6', l2: '7', r2: '8', select: '9', l3: 'Backspace', r3: 'r' },
  'word-grid': { ...ACTION, east: 'Enter' }, memory: { ...ACTION, south: 'Enter' }, stack: { south: ' ', select: 'r' }, flap: { south: ' ', select: 'r' }, breakout: { left: 'ArrowLeft', right: 'ArrowRight', south: ' ' }, invaders: { left: 'ArrowLeft', right: 'ArrowRight', south: ' ' },
  runner: { ...ACTION }, platformer: { ...ACTION }, drive: { left: 'ArrowLeft', right: 'ArrowRight', south: 'ArrowRight', west: 'ArrowLeft' }, 'fruit-merge': { left: 'ArrowLeft', right: 'ArrowRight', south: ' ', west: 'm', l1: 'q', r1: 'e', select: 'r' }, bubble: { ...ACTION }, 'hex-puzzle': { ...CHOICES }, knife: { south: ' ' }, arena: { ...CHOICES },
  // Face buttons answer 1-4; the d-pad walks the menu (Daily, Journey, Blitz, Survival, type-in) and R1 / L1 press the focused item.
  'capital-quiz': { ...ARROWS, north: '1', east: '2', south: '3', west: '4', r1: 'Enter', l1: 'Enter', select: 'm' },
  ashfall: { ...ARROWS, south: ' ', west: 'j', north: 'k', east: 'l', r1: 'r', l1: 'Enter', select: 'p' },
  'pelican-bike': { ...ARROWS, south: ' ', east: 'Shift', west: 'Shift', north: ' ', select: 'r' },
  'midnight-kitchen': { ...ARROWS, south: ' ', east: 'Escape', west: 'u', north: 'x', l1: 'q', r1: 'e', select: 'f' },
  'lantern-works': { ...ARROWS, south: ' ', east: 'x', west: 'r', north: 't', l1: 'q', r1: 'e', l2: 'z', r2: 'f', select: 'Enter' },
  'ant-raid': { ...ARROWS, south: ' ', east: 'x', west: 'c', north: 'h', l1: 'q', r1: 'e', r2: 'Enter', select: 'f' },
  'tide-bell': { ...ARROWS, south: 'Enter', east: 'z', west: 'r', north: 'h', l1: 'z', r1: 'h', select: 'l' },
  'frost-glide': { ...ARROWS, south: 'Enter', east: 'z', west: 'r', north: 'h', l1: 'z', r1: 'h', select: 'l' },
  'shove-pond': { ...ARROWS, south: 'Enter', west: ' ', east: 'Backspace', north: '1', l1: '2', r1: '3', select: 'Escape' },
  'pebble-putt': { ...ARROWS, south: ' ', west: 'r', select: 'r' },
  // Pointer-first (the play page hides its controller entry); the buttons still reach the shell's keys.
  'plus-pals': { south: 'Enter', east: 'z', west: 'r', north: 'h', select: 'Escape' }
};

/** Games that act once per key event need a held pad to repeat the way a keyboard does. Held-key games must not repeat. */
const CURSOR: Repeat = { delay: 0.26, every: 0.11 };
const cursorKeys = { ArrowUp: CURSOR, ArrowDown: CURSOR, ArrowLeft: CURSOR, ArrowRight: CURSOR };
export const gamepadRepeat: Record<string, Record<string, Repeat>> = {
  'block-drop': { ArrowLeft: { delay: 0.14, every: 0.04 }, ArrowRight: { delay: 0.14, every: 0.04 }, ArrowDown: { delay: 0.05, every: 0.04 } },
  mines: cursorKeys, memory: cursorKeys, 'ant-raid': cursorKeys, sudoku: cursorKeys, 'word-grid': cursorKeys, 'hex-puzzle': cursorKeys, 'lantern-works': cursorKeys, 'tide-bell': cursorKeys, 'frost-glide': cursorKeys,
  // Aim and power step once per key press, so a held d-pad repeats quickly to sweep the aim.
  'pebble-putt': { ArrowUp: { delay: 0.2, every: 0.05 }, ArrowDown: { delay: 0.2, every: 0.05 }, ArrowLeft: { delay: 0.2, every: 0.04 }, ArrowRight: { delay: 0.2, every: 0.04 } },
  bubble: { ArrowUp: { delay: 0.12, every: 0.03 }, ArrowDown: { delay: 0.12, every: 0.03 }, ArrowLeft: { delay: 0.12, every: 0.03 }, ArrowRight: { delay: 0.12, every: 0.03 } }
};

const COMMON_LABELS: Record<string, Label> = { ArrowUp: ['Up', '上'], ArrowDown: ['Down', '下'], ArrowLeft: ['Left', '左'], ArrowRight: ['Right', '右'], ' ': ['Action', '动作'], Enter: ['Confirm', '确认'], r: ['Restart', '重新开始'] };
const JUMP: Record<string, Label> = { ' ': ['Jump', '跳'], ArrowUp: ['Jump', '跳'] };
const numbered = (keys: string, label: Label) => Object.fromEntries([...keys].map((key) => [key, [`${label[0]} ${key}`, `${label[1]} ${key}`] as Label]));
const GAME_LABELS: Record<string, Record<string, Label>> = {
  'shove-pond': { Enter: ['Ready / confirm', '准备 / 确认'], ' ': ['Brace', '站稳'], Backspace: ['Undo', '撤销'], '1': ['Emote 😂', '表情 😂'], '2': ['Emote 😱', '表情 😱'], '3': ['Emote 👑', '表情 👑'], Escape: ['Menu', '菜单'] },
  'merge-2048': { u: ['Undo', '撤销'], m: ['Board / mode', '棋盘 / 模式'] },
  'block-drop': { ArrowUp: ['Rotate', '旋转'], ArrowDown: ['Soft drop', '加速下落'], ' ': ['Hard drop', '直接落下'], c: ['Hold', '暂存'], m: ['Modes', '模式'] },
  mines: { Enter: ['Reveal', '翻开'], f: ['Flag', '插旗'] }, solitaire: { ...numbered('1234567', ['Column', '牌列']), d: ['Draw', '翻牌'], w: ['Waste pile', '废牌堆'], Enter: ['To foundation', '收牌'] },
  sudoku: { ...numbered('123456789', ['Number', '数字']), Backspace: ['Erase', '擦除'] }, 'word-grid': { ' ': ['Pick letter', '选字母'], Enter: ['Submit word', '提交单词'] }, memory: { Enter: ['Flip', '翻牌'] },
  stack: { ' ': ['Drop', '落下'] }, flap: { ' ': ['Flap', '扇翅膀'] }, breakout: { ' ': ['Restart', '重新开始'] }, invaders: { ' ': ['Fire', '发射'] }, runner: { ...JUMP, ArrowDown: ['Duck', '下蹲'] }, platformer: JUMP,
  drive: { ArrowRight: ['Drive', '前进'], ArrowLeft: ['Brake', '刹车'] }, 'fruit-merge': { ' ': ['Drop', '落下'], m: ['Modes', '模式'], q: ['Shake', '摇一摇'], e: ['Pop smallest', '戳破最小'] }, bubble: { ' ': ['Shoot', '发射'] }, 'hex-puzzle': { ...numbered('123', ['Piece', '方块']), ' ': ['Place', '放置'] },
  knife: { ' ': ['Throw', '投掷'] }, arena: { ...numbered('123', ['Upgrade', '升级']), ' ': ['Burst / Restart', '爆发 / 重新开始'] }, 'capital-quiz': { ...numbered('1234', ['Answer', '答案']), Enter: ['Confirm / next', '确认 / 下一题'], m: ['Menu', '菜单'] },
  ashfall: { ...JUMP, j: ['Slash', '斩击'], k: ['Shotgun', '霰弹枪'], l: ['Roll', '翻滚'], r: ['Reload', '换弹'], p: ['Pause', '暂停'] },
  'pelican-bike': { ...JUMP, Shift: ['Sprint', '冲刺加速'] },
  'midnight-kitchen': { ' ': ['Place / confirm', '放置 / 确认'], Escape: ['Back', '返回'], u: ['Upgrade', '升级'], x: ['Spatula', '锅铲'], q: ['Previous card', '上一张牌'], e: ['Next card', '下一张牌'], f: ['Speed', '加速'] },
  'lantern-works': { ' ': ['Place (hold to draw) / confirm', '放置（按住连铺）/ 确认'], x: ['Remove / back', '拆除 / 返回'], r: ['Rotate', '旋转'], t: ['Setting', '设定'], q: ['Previous part', '上一个零件'], e: ['Next part', '下一个零件'], z: ['Undo', '撤销'], f: ['Speed', '速度'], Enter: ['Run / pause', '开工 / 暂停'] },
  'tide-bell': { Enter: ['Next / confirm', '下一关 / 确认'], z: ['Undo', '撤销'], r: ['Reset', '重来'], h: ['Hint', '提示'], l: ['Levels', '关卡'] },
  'frost-glide': { ArrowUp: ['Slide up', '向上滑'], ArrowDown: ['Slide down', '向下滑'], ArrowLeft: ['Slide left', '向左滑'], ArrowRight: ['Slide right', '向右滑'], Enter: ['Next / confirm', '下一关 / 确认'], z: ['Undo', '撤销'], r: ['Reset', '重来'], h: ['Hint', '提示'], l: ['Levels', '选关'] },
  'ant-raid': { ' ': ['Draw trail (hold while moving) / confirm', '画路线（按住移动）/ 确认'], x: ['Retry / back', '重来 / 返回'], c: ['Clear trail', '清空路线'], h: ['Rules', '规则'], q: ['Undo', '撤销'], e: ['Digger', '掘土蚁'], Enter: ['GO', '出发'], f: ['Speed up (hold)', '加速（按住）'] },
  'pebble-putt': { ArrowLeft: ['Aim left', '向左瞄'], ArrowRight: ['Aim right', '向右瞄'], ArrowUp: ['More power', '加力'], ArrowDown: ['Less power', '减力'], ' ': ['Shoot / fast-forward', '击球 / 快进'], r: ['Retry', '重打'] },
  'plus-pals': { Enter: ['Play / next', '开始 / 下一关'], z: ['Undo', '撤销'], r: ['Again', '重来'], h: ['Hint', '提示'], Escape: ['Back', '返回'] }
};
export type GameAction = { key: string; label: Label };
/** Everything a game can be told to do, whether or not a player has left it bound. */
export function actionsFor(slug: string): GameAction[] {
  return [...new Set(Object.values(gamepadProfiles[slug] ?? ACTION))].map((key) => ({ key, label: GAME_LABELS[slug]?.[key] ?? COMMON_LABELS[key] ?? [key, key] }));
}

export const codeForKey = (key: string) => (key === ' ' ? 'Space' : /^[a-z]$/.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : key);

/**
 * Games where a stray "down" costs something. Their stick has to be pushed well down, and clearly more down than
 * sideways, before it counts; the d-pad (and a versus seat's keyboard, an exact diagonal) always does.
 */
const FIRM_DOWN = new Set(['pelican-bike']);
const firmDown = (pad: PadState) => pad.hy > 0.5 || (pad.y > 0.8 && pad.y > Math.abs(pad.x) * 1.5) || (pad.y > 0.5 && Math.abs(pad.y - Math.abs(pad.x)) < 1e-6);

/** Which of a profile's keys the pad is holding now. A key shared by two controls stays held until both let go. */
export function heldKeys(profile: BridgeProfile, pad: PadState, singleAxis = false, firm = false) {
  const keys = new Set<string>();
  const add = (control: BridgeControl, on: boolean) => { const key = profile[control]; if (on && key) keys.add(key); };
  // A thumb is rarely straight: games that step on each event should only hear the stronger axis.
  const useX = !singleAxis || Math.abs(pad.x) >= Math.abs(pad.y), useY = !singleAxis || !useX;
  add('left', useX && pad.x < -0.5); add('right', useX && pad.x > 0.5); add('up', useY && pad.y < -0.5); add('down', useY && (firm ? firmDown(pad) : pad.y > 0.5));
  (Object.keys(BUTTON_INDEX) as ButtonName[]).forEach((name) => { if (name !== 'start') add(name, pad.buttons[BUTTON_INDEX[name]]); });
  return keys;
}

/** The next control pressed, for rebinding. Start is left out because it always pauses. */
export function pressedControl(pad: PadState): BridgeControl | null {
  if (pad.dirPressed) return pad.dirPressed;
  const name = (Object.keys(BUTTON_INDEX) as ButtonName[]).find((button) => button !== 'start' && pad.justPressed[BUTTON_INDEX[button]]);
  return name && name !== 'start' ? name : null;
}

/** Turns one player's pad into key events on one target, with the game's repeat rules. Versus runs one per seat. */
export function createKeySender(slug: string, target: () => HTMLElement | null, initial?: BridgeProfile) {
  const repeat = gamepadRepeat[slug] ?? {};
  const singleAxis = slug in gamepadRepeat, firm = FIRM_DOWN.has(slug);
  let profile: BridgeProfile = initial ?? gamepadProfiles[slug] ?? ACTION;
  let held = new Set<string>(), clock = 0;
  const due = new Map<string, number>();
  function send(type: 'keydown' | 'keyup', key: string, isRepeat = false) {
    const event = new KeyboardEvent(type, { key, code: codeForKey(key), repeat: isRepeat, bubbles: true, cancelable: true });
    syntheticKeys.add(event);
    target()?.dispatchEvent(event);
  }
  function sync(next: Set<string>) {
    held.forEach((key) => { if (!next.has(key)) { send('keyup', key); due.delete(key); } });
    next.forEach((key) => {
      if (!held.has(key)) { send('keydown', key); if (repeat[key]) due.set(key, clock + repeat[key].delay); return; }
      const at = due.get(key);
      if (at !== undefined && clock >= at) { send('keydown', key, true); due.set(key, at + repeat[key].every); }
    });
    held = next;
  }
  return {
    step(dt: number, pad: PadState) { clock += dt; sync(heldKeys(profile, pad, singleAxis, firm)); },
    release() { sync(new Set()); },
    tap(key: string) { send('keydown', key); send('keyup', key); },
    setProfile(next: BridgeProfile) { profile = next; }
  };
}

export type BridgeOptions = {
  slug: string;
  /** The element that receives keys; asked every frame because games replace their content. */
  target(): HTMLElement | null;
  isPaused(): boolean;
  togglePause(): void;
  bindings?: BridgeProfile;
  /** Saved pad calibrations, by kind. */
  buttonMaps?: Record<string, number[]>;
  /** Called about twice a second and when a pad connects or goes away. */
  onStatus?(status: PadStatus): void;
};

export function createGamepadBridge({ slug, target, isPaused, togglePause, bindings, buttonMaps, onStatus }: BridgeOptions) {
  const sender = createKeySender(slug, target, bindings);
  let capture: ((control: BridgeControl) => void) | null = null;
  const input = createInput({ keyboard: [], onChange: () => onStatus?.(input.status()) });
  Object.entries(buttonMaps ?? {}).forEach(([kind, map]) => input.setButtonMap(kind, map));
  let statusClock = 0;
  const stop = startLoop((dt) => {
    statusClock -= dt;
    if (statusClock <= 0) { statusClock = 0.5; onStatus?.(input.status()); }
    const pad = input.readMerged();
    if (capture) {
      sender.release();
      const control = pressedControl(pad);
      if (control) { const done = capture; capture = null; done(control); }
      return;
    }
    if (pad.justPressed[BUTTON_INDEX.start]) togglePause();
    if (isPaused()) sender.release(); else sender.step(dt, pad);
  });
  void input.reconnect();
  return {
    connect: input.connect,
    status: input.status,
    setBindings: sender.setProfile,
    /** Sends the next control pressed to `done` instead of the game. Pass null to cancel. */
    capture(done: ((control: BridgeControl) => void) | null) { capture = done; },
    destroy() { stop(); sender.release(); input.destroy(); }
  };
}
export type GamepadBridge = ReturnType<typeof createGamepadBridge>;
