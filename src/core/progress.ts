/**
 * Account progress: the shared data model, its limits, and the pure merge used by the client and (in another
 * language) by the server. The contract is docs/PROGRESS_SYNC.md; the shared test vectors are
 * tests/fixtures/progress-merge.json. Nothing here touches storage, time or the network.
 */
export type ProgressRecord = {
  /** Unit id inside the game: a level ('1-1', 'hole-7'), a mode ('daily', 'endless'), or '' for the whole game. */
  unit: string;
  kind: 'level' | 'mode' | 'game';
  /** 0 seen/opened, 1 started (a move was made), 2 cleared. */
  status: 0 | 1 | 2;
  /** Stars or medals earned, 0 when the game has none. */
  stars: number;
  /** Best result and which way is better. Absent when the unit has no number. */
  best?: number;
  better?: 'high' | 'low';
  /** Times the unit was finished or a round ended. */
  plays: number;
  /** ms since epoch. firstClearedAt is 0 until cleared. */
  firstClearedAt: number;
  updatedAt: number;
};

export type SaveKey = { t: number; v?: string; gone?: true };
export type Resume = { unit: string; t: number };

export type GameProgress = {
  epoch: number;
  records: ProgressRecord[];
  keys: Record<string, SaveKey>;
  resume?: Resume;
  updatedAt: number;
};

export const LIMITS = {
  unitChars: 48,
  recordsPerGame: 2000,
  starsMax: 99,
  bestAbs: 1e12,
  playsMax: 1e9,
  keyNameChars: 64,
  valueBytes: 64 * 1024,
  keysBytes: 256 * 1024,
  keysPerGame: 200,
  bodyBytes: 512 * 1024,
  gamesPerAccount: 200
} as const;

export const UNIT_PATTERN = /^[A-Za-z0-9._:-]{0,48}$/;
export const GAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
const KINDS = ['game', 'level', 'mode'] as const;

export const isUnit = (value: unknown): value is string => typeof value === 'string' && UNIT_PATTERN.test(value);
export const isGameSlug = (value: unknown): value is string => typeof value === 'string' && GAME_PATTERN.test(value);
export const emptyGame = (): GameProgress => ({ epoch: 0, records: [], keys: {}, updatedAt: 0 });
export const isEmptyGame = (game: GameProgress): boolean => game.epoch === 0 && game.records.length === 0 && Object.keys(game.keys).length === 0 && !game.resume;

/** UTF-8 size of a string, the unit the size limits are counted in (never smaller than its length). */
export function utf8Bytes(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) { bytes += 4; i += 1; }
    else bytes += 3;
  }
  return bytes;
}

// ---------------------------------------------------------------------------------------------------- merge

function minNonZero(a: number, b: number): number { return a === 0 ? b : b === 0 ? a : Math.min(a, b); }

/**
 * Two records of the same unit. Larger status/stars/plays/updatedAt; the better `best`; the earlier first clear;
 * `kind` from the newer side. Ties are broken the same way whichever side comes first (docs/PROGRESS_SYNC.md,
 * "Clarifications"): on the same `updatedAt` the larger `kind` string wins, and when the sides disagree on
 * `better`, the side whose `better` is the larger string ('low'). Strings compare as JavaScript does (UTF-16
 * code units). Associative as long as every copy of a unit agrees on `better`.
 */
export function mergeRecord(a: ProgressRecord, b: ProgressRecord): ProgressRecord {
  const newer = a.updatedAt !== b.updatedAt ? (a.updatedAt > b.updatedAt ? a : b) : (a.kind >= b.kind ? a : b);
  const out: ProgressRecord = {
    unit: a.unit,
    kind: newer.kind,
    status: Math.max(a.status, b.status) as 0 | 1 | 2,
    stars: Math.max(a.stars, b.stars),
    plays: Math.max(a.plays, b.plays),
    firstClearedAt: minNonZero(a.firstClearedAt, b.firstClearedAt),
    updatedAt: Math.max(a.updatedAt, b.updatedAt)
  };
  const aHas = a.best !== undefined, bHas = b.best !== undefined;
  if (aHas && bHas) {
    const aWay = a.better ?? 'high', bWay = b.better ?? 'high';
    if (aWay === bWay) { out.best = aWay === 'low' ? Math.min(a.best!, b.best!) : Math.max(a.best!, b.best!); out.better = aWay; }
    else {
      const winner = a.updatedAt !== b.updatedAt ? (a.updatedAt > b.updatedAt ? a : b) : (aWay >= bWay ? a : b);
      out.best = winner.best; out.better = winner.better ?? 'high';
    }
  } else if (aHas || bHas) {
    const only = aHas ? a : b;
    out.best = only.best; out.better = only.better ?? 'high';
  }
  return out;
}

/** One save key: larger `t`; on a tie a value beats `gone`, and between two values the larger string. */
export function mergeKey(a: SaveKey, b: SaveKey): SaveKey {
  let winner: SaveKey;
  if (a.t !== b.t) winner = a.t > b.t ? a : b;
  else if (a.gone || b.gone) winner = a.gone ? b : a;
  else winner = (a.v ?? '') >= (b.v ?? '') ? a : b;
  return winner.gone ? { t: winner.t, gone: true } : { t: winner.t, v: winner.v ?? '' };
}

/** `resume`: larger `t`; on a tie the larger unit string. */
export function mergeResume(a: Resume | undefined, b: Resume | undefined): Resume | undefined {
  if (!a || !b) { const only = a ?? b; return only ? { unit: only.unit, t: only.t } : undefined; }
  const winner = a.t !== b.t ? (a.t > b.t ? a : b) : (a.unit >= b.unit ? a : b);
  return { unit: winner.unit, t: winner.t };
}

function copyRecord(record: ProgressRecord): ProgressRecord {
  const out: ProgressRecord = { unit: record.unit, kind: record.kind, status: record.status, stars: record.stars, plays: record.plays, firstClearedAt: record.firstClearedAt, updatedAt: record.updatedAt };
  if (record.best !== undefined) { out.best = record.best; out.better = record.better ?? 'high'; }
  return out;
}
const byUnit = (a: ProgressRecord, b: ProgressRecord) => (a.unit < b.unit ? -1 : a.unit > b.unit ? 1 : 0);

/** Records of one side folded by unit (a side should not repeat a unit; if it does, the copies are merged). */
function foldRecords(into: Map<string, ProgressRecord>, records: readonly ProgressRecord[]): void {
  for (const record of records) {
    const have = into.get(record.unit);
    into.set(record.unit, have ? mergeRecord(have, record) : copyRecord(record));
  }
}

/**
 * Two views of one game. A larger epoch replaces the other side entirely; equal epochs merge records by unit,
 * keys by name and `resume`. The result's records are sorted by unit; `updatedAt` is the larger (the server
 * overwrites it).
 */
export function mergeGame(a: GameProgress, b: GameProgress): GameProgress {
  const records = new Map<string, ProgressRecord>();
  const keys: Record<string, SaveKey> = {};
  const updatedAt = Math.max(a.updatedAt || 0, b.updatedAt || 0);
  if (a.epoch !== b.epoch) {
    const winner = a.epoch > b.epoch ? a : b;
    foldRecords(records, winner.records);
    for (const name of Object.keys(winner.keys).sort()) keys[name] = mergeKey(winner.keys[name], winner.keys[name]);
    const out: GameProgress = { epoch: winner.epoch, records: [...records.values()].sort(byUnit), keys, updatedAt };
    if (winner.resume) out.resume = { unit: winner.resume.unit, t: winner.resume.t };
    return out;
  }
  foldRecords(records, a.records); foldRecords(records, b.records);
  for (const name of [...new Set([...Object.keys(a.keys), ...Object.keys(b.keys)])].sort()) {
    const left = a.keys[name], right = b.keys[name];
    keys[name] = left && right ? mergeKey(left, right) : mergeKey(left ?? right, left ?? right);
  }
  const out: GameProgress = { epoch: a.epoch, records: [...records.values()].sort(byUnit), keys, updatedAt };
  const resume = mergeResume(a.resume, b.resume);
  if (resume) out.resume = resume;
  return out;
}

/** Same progress (records in any order; top-level `updatedAt` ignored). */
export function sameGame(a: GameProgress, b: GameProgress): boolean {
  return canonical(a) === canonical(b);
}
function canonical(game: GameProgress): string {
  const merged = mergeGame({ ...game, updatedAt: 0 }, { epoch: game.epoch, records: [], keys: {}, updatedAt: 0 });
  return JSON.stringify([merged.epoch, merged.records.map((r) => [r.unit, r.kind, r.status, r.stars, r.best ?? null, r.better ?? null, r.plays, r.firstClearedAt, r.updatedAt]),
    Object.keys(merged.keys).map((name) => [name, merged.keys[name].t, merged.keys[name].gone ? null : merged.keys[name].v]), merged.resume ? [merged.resume.unit, merged.resume.t] : null]);
}

// ----------------------------------------------------------------------------------------------- validation

const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isCount = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max;

/** Why a record breaks the contract, or null when it is fine. */
export function recordProblem(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'record';
  const r = value as Record<string, unknown>;
  if (!isUnit(r.unit)) return 'unit';
  if (!KINDS.includes(r.kind as never)) return 'kind';
  if (r.status !== 0 && r.status !== 1 && r.status !== 2) return 'status';
  if (!isCount(r.stars, LIMITS.starsMax)) return 'stars';
  if (!isCount(r.plays, LIMITS.playsMax)) return 'plays';
  if (r.best !== undefined && (typeof r.best !== 'number' || !Number.isFinite(r.best) || Math.abs(r.best) > LIMITS.bestAbs)) return 'best';
  if (r.better !== undefined && r.better !== 'high' && r.better !== 'low') return 'better';
  if (r.best !== undefined && r.better === undefined) return 'better'; // a `better` without `best` means nothing
  if (!isTime(r.firstClearedAt)) return 'firstClearedAt';
  if (!isTime(r.updatedAt)) return 'updatedAt';
  return null;
}

/** `limit` is the server's name for a size or count that was exceeded (its 413), or 'shape' for a malformed body (its 400). */
export type Verdict = { ok: true } | { ok: false; limit: string; detail: string; max?: number };
const refuse = (limit: string, detail: string, max?: number): Verdict => ({ ok: false, limit, detail, ...(max === undefined ? {} : { max }) });

/** Size of all save keys of a game: the sum of the values' UTF-8 bytes. */
export function keysBytes(keys: Record<string, SaveKey>): number {
  let total = 0;
  for (const key of Object.values(keys)) total += key.v === undefined ? 0 : utf8Bytes(key.v);
  return total;
}

/**
 * Strict check of a whole game against the contract's shape and limits: what a server does before accepting a
 * PUT (a refusal names the limit, as the 413 body does) and what the client checks before sending.
 */
export function validateGame(value: unknown): Verdict {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return refuse('shape', 'not an object');
  const g = value as Record<string, unknown>;
  if (!isCount(g.epoch, Number.MAX_SAFE_INTEGER)) return refuse('shape', 'epoch');
  if (!Array.isArray(g.records)) return refuse('shape', 'records');
  if (g.records.length > LIMITS.recordsPerGame) return refuse('records_per_game', `${g.records.length} records`, LIMITS.recordsPerGame);
  const seen = new Set<string>();
  for (const record of g.records) {
    const problem = recordProblem(record);
    if (problem) return refuse('shape', `${problem} of ${JSON.stringify((record as { unit?: unknown } | null)?.unit ?? null)}`);
    seen.add((record as ProgressRecord).unit); // a unit listed twice is merged with itself
  }
  void seen;
  if (!g.keys || typeof g.keys !== 'object' || Array.isArray(g.keys)) return refuse('shape', 'keys');
  const names = Object.keys(g.keys);
  if (names.length > LIMITS.keysPerGame) return refuse('keys_per_game', `${names.length} keys`, LIMITS.keysPerGame);
  let total = 0;
  for (const name of names) {
    if (name.length > LIMITS.keyNameChars) return refuse('key_name_chars', name.slice(0, 80), LIMITS.keyNameChars);
    const key = (g.keys as Record<string, unknown>)[name] as Record<string, unknown> | null;
    if (!key || typeof key !== 'object' || !isTime(key.t)) return refuse('shape', `key ${name}`);
    if (key.gone !== undefined && key.gone !== true) return refuse('shape', `key ${name}`);
    if (key.gone ? key.v !== undefined : typeof key.v !== 'string') return refuse('shape', `key ${name}`);
    if (typeof key.v === 'string') {
      const size = utf8Bytes(key.v);
      if (size > LIMITS.valueBytes) return refuse('key_value_bytes', `${name}: ${size} bytes`, LIMITS.valueBytes);
      total += size;
    }
  }
  if (total > LIMITS.keysBytes) return refuse('keys_total_bytes', `${total} bytes`, LIMITS.keysBytes);
  if (g.resume !== undefined) {
    const resume = g.resume as Record<string, unknown> | null;
    if (!resume || typeof resume !== 'object' || !isUnit(resume.unit) || !isTime(resume.t)) return refuse('shape', 'resume');
  }
  return { ok: true };
}

/**
 * Tolerant read of anything that claims to be a game (a server reply, a local copy that may be damaged): keeps
 * every part that is valid, drops the rest, never throws. Unknown fields are not carried over.
 */
export function sanitizeGame(value: unknown): GameProgress {
  const out = emptyGame();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  const g = value as Record<string, unknown>;
  if (isCount(g.epoch, Number.MAX_SAFE_INTEGER)) out.epoch = g.epoch;
  if (isTime(g.updatedAt)) out.updatedAt = g.updatedAt;
  out.records = sanitizeRecords(g.records);
  if (g.keys && typeof g.keys === 'object' && !Array.isArray(g.keys)) {
    for (const [name, raw] of Object.entries(g.keys as Record<string, unknown>)) {
      if (name.length > LIMITS.keyNameChars || !raw || typeof raw !== 'object') continue;
      const key = raw as Record<string, unknown>;
      if (!isTime(key.t)) continue;
      if (key.gone === true) out.keys[name] = { t: key.t, gone: true };
      else if (typeof key.v === 'string') out.keys[name] = { t: key.t, v: key.v };
    }
  }
  const resume = g.resume as Record<string, unknown> | null | undefined;
  if (resume && typeof resume === 'object' && isUnit(resume.unit) && isTime(resume.t)) out.resume = { unit: resume.unit, t: resume.t };
  return out;
}

/** Valid records only, one per unit, sorted by unit. Numbers a little off (fractions, too many stars) are clamped. */
export function sanitizeRecords(value: unknown): ProgressRecord[] {
  if (!Array.isArray(value)) return [];
  const map = new Map<string, ProgressRecord>();
  for (const raw of value) {
    const record = sanitizeRecord(raw);
    if (!record) continue;
    const have = map.get(record.unit);
    map.set(record.unit, have ? mergeRecord(have, record) : record);
  }
  return [...map.values()].sort(byUnit);
}

export function sanitizeRecord(value: unknown): ProgressRecord | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const r = value as Record<string, unknown>;
  if (!isUnit(r.unit) || !KINDS.includes(r.kind as never)) return undefined;
  const whole = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.floor(v))) : 0);
  const out: ProgressRecord = {
    unit: r.unit, kind: r.kind as ProgressRecord['kind'],
    status: whole(r.status, 2) as 0 | 1 | 2, stars: whole(r.stars, LIMITS.starsMax), plays: whole(r.plays, LIMITS.playsMax),
    firstClearedAt: whole(r.firstClearedAt, Number.MAX_SAFE_INTEGER), updatedAt: whole(r.updatedAt, Number.MAX_SAFE_INTEGER)
  };
  if (typeof r.best === 'number' && Number.isFinite(r.best) && Math.abs(r.best) <= LIMITS.bestAbs) { out.best = r.best; out.better = r.better === 'low' ? 'low' : 'high'; }
  return out;
}

/**
 * The part of a view that fits the limits, and what had to stay behind. Over-size values are left out (the rest
 * of the game still syncs), the newest keys are kept when there are too many, the largest values go first when
 * the total is too big, and cleared, recent records are kept when there are too many.
 */
export function fitToLimits(game: GameProgress): { game: GameProgress; droppedKeys: string[]; droppedRecords: number } {
  const droppedKeys: string[] = [];
  let names = Object.keys(game.keys).filter((name) => {
    const key = game.keys[name];
    const fine = name.length <= LIMITS.keyNameChars && (key.v === undefined || utf8Bytes(key.v) <= LIMITS.valueBytes);
    if (!fine) droppedKeys.push(name);
    return fine;
  });
  if (names.length > LIMITS.keysPerGame) {
    names.sort((a, b) => game.keys[b].t - game.keys[a].t || (a < b ? -1 : 1));
    droppedKeys.push(...names.slice(LIMITS.keysPerGame));
    names = names.slice(0, LIMITS.keysPerGame);
  }
  const size = (name: string) => (game.keys[name].v === undefined ? 0 : utf8Bytes(game.keys[name].v!));
  let total = names.reduce((sum, name) => sum + size(name), 0);
  if (total > LIMITS.keysBytes) {
    const bySize = [...names].sort((a, b) => size(b) - size(a) || (a < b ? -1 : 1));
    for (const name of bySize) {
      if (total <= LIMITS.keysBytes) break;
      total -= size(name); droppedKeys.push(name); names = names.filter((item) => item !== name);
    }
  }
  const keys: Record<string, SaveKey> = {};
  for (const name of names.sort()) keys[name] = game.keys[name];
  let records = game.records;
  if (records.length > LIMITS.recordsPerGame) {
    records = [...records].sort((a, b) => b.status - a.status || b.updatedAt - a.updatedAt || byUnit(a, b)).slice(0, LIMITS.recordsPerGame).sort(byUnit);
  }
  const out: GameProgress = { epoch: game.epoch, records, keys, updatedAt: game.updatedAt };
  if (game.resume) out.resume = game.resume;
  return { game: out, droppedKeys: droppedKeys.sort(), droppedRecords: game.records.length - records.length };
}

// ------------------------------------------------------------------------------------------------- summary

export type ProgressSummary = {
  /**
   * How many levels the player has touched and how many of those are cleared. The rule is the server's (its
   * `summary` in `GET /api/progress`, docs/PROGRESS_SYNC.md "What counts as a level"): the game's `kind: 'level'`
   * records are counted when it has any, otherwise its whole-game record; `mode` records (modes, and the flags
   * and second bests of a level) are never counted.
   */
  cleared: number; units: number;
  /** What was counted: the game's levels, or (a game without levels) the whole-game record. */
  counted: 'level' | 'game';
  /** Stars of the counted records. */
  stars: number;
  /** Where "continue" points: the resume unit, else the counted unit touched last (the larger unit on a tie). */
  lastUnit: string;
  /** The whole-game best (a score, higher is better), 0 when there is none. */
  best: number;
  /** When the player last did anything in the game (ms), 0 when unknown. */
  lastAt: number;
};

export function summarize(game: Pick<GameProgress, 'records' | 'resume'>): ProgressSummary {
  const counted: 'level' | 'game' = game.records.some((record) => record.kind === 'level') ? 'level' : 'game';
  const out: ProgressSummary = { cleared: 0, units: 0, counted, stars: 0, lastUnit: '', best: 0, lastAt: 0 };
  let last: ProgressRecord | undefined;
  for (const record of game.records) {
    out.lastAt = Math.max(out.lastAt, record.updatedAt);
    if (record.kind === 'game' && record.better !== 'low' && record.best !== undefined) out.best = Math.max(out.best, record.best);
    if (record.kind !== counted) continue;
    out.units += 1;
    out.stars += record.stars;
    if (record.status === 2) out.cleared += 1;
    if (!last || record.updatedAt > last.updatedAt || (record.updatedAt === last.updatedAt && record.unit > last.unit)) last = record;
  }
  if (game.resume) out.lastAt = Math.max(out.lastAt, game.resume.t);
  out.lastUnit = game.resume?.unit ?? last?.unit ?? '';
  return out;
}

/** A level or mode record as an adapter reports it: times are left at 0 for the sync engine to fill in. */
export function unitRecord(unit: string, fields: { kind?: 'level' | 'mode'; status?: 0 | 1 | 2; stars?: number; best?: number; better?: 'high' | 'low'; plays?: number } = {}): ProgressRecord {
  const out: ProgressRecord = { unit, kind: fields.kind ?? 'level', status: fields.status ?? 2, stars: fields.stars ?? 0, plays: fields.plays ?? 0, firstClearedAt: 0, updatedAt: 0 };
  if (fields.best !== undefined) { out.best = fields.best; out.better = fields.better ?? 'high'; }
  return out;
}
