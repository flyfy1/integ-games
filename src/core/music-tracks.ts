/**
 * The arcade's background music: one loop per mood, in public/music (made by scripts/site-music.mjs, which says how).
 * Which game gets which mood is in game-music.ts; the player is music.ts.
 *
 * To swap a track: replace its file in public/music and update its line here (`version` up by one so browsers and
 * the offline cache fetch the new file; `seconds` is the file's length; the player loops [loopStart, loopEnd)).
 * A file made by the script is one loop period with a second of the same music before and after it, so the loop
 * window sits inside the file and loops without a gap whatever the browser's mp3 decoder trims.
 * `node scripts/site-music.mjs ship` prints these numbers for its picks; tests/music.test.ts checks them against the files.
 */
export type MusicTrackId = 'calm' | 'kids' | 'bright' | 'quick' | 'drive' | 'cosy';
export type MusicTrack = { id: MusicTrackId; file: string; version: number; seconds: number; loopStart: number; loopEnd: number; mood: { en: string; zh: string } };

export const MUSIC_DIR = 'music';
export const MUSIC_TRACKS: Readonly<Record<MusicTrackId, MusicTrack>> = {
  calm: { id: 'calm', file: 'calm.mp3', version: 1, seconds: 82, loopStart: 0.5, loopEnd: 80.5, mood: { en: 'Calm', zh: '安静' } },
  kids: { id: 'kids', file: 'kids.mp3', version: 1, seconds: 74, loopStart: 0.5, loopEnd: 72.5, mood: { en: 'Gentle', zh: '轻柔' } },
  bright: { id: 'bright', file: 'bright.mp3', version: 1, seconds: 79.143, loopStart: 0.5, loopEnd: 77.643333, mood: { en: 'Bouncy', zh: '轻快' } },
  quick: { id: 'quick', file: 'quick.mp3', version: 1, seconds: 74.727, loopStart: 0.5, loopEnd: 73.226667, mood: { en: 'Quick', zh: '灵动' } },
  drive: { id: 'drive', file: 'drive.mp3', version: 1, seconds: 74, loopStart: 0.5, loopEnd: 72.5, mood: { en: 'Driving', zh: '带劲' } },
  cosy: { id: 'cosy', file: 'cosy.mp3', version: 1, seconds: 72, loopStart: 0.5, loopEnd: 70.5, mood: { en: 'Cosy', zh: '惬意' } }
};
export const isMusicTrackId = (value: unknown): value is MusicTrackId => typeof value === 'string' && Object.prototype.hasOwnProperty.call(MUSIC_TRACKS, value);
