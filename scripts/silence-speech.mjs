/**
 * Keep automated browser runs quiet. Chromium's speechSynthesis talks through the operating system's voice even when
 * headless (and `--mute-audio` does not reach it), so a run that opens a speaking game (Plus Pals reads its sums
 * aloud) would be heard on whoever's machine it runs on. Pass `silenceSpeech` to `context.addInitScript` before any
 * page loads: speech is recorded in `window.__spoken` instead of spoken, so a run can still assert what would be said.
 * Launch with `MUTE_ARGS` as well, for the WebAudio cues.
 */
export const MUTE_ARGS = ['--mute-audio'];
export function silenceSpeech() {
  const spoken = [];
  const stub = {
    speaking: false, pending: false, paused: false, onvoiceschanged: null,
    speak(utterance) { spoken.push(String(utterance?.text ?? '')); },
    cancel() {}, pause() {}, resume() {}, getVoices: () => [],
    addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true
  };
  try { Object.defineProperty(window, '__spoken', { configurable: true, value: spoken }); } catch { /* already there */ }
  try { Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => stub }); } catch { /* not configurable here */ }
}
