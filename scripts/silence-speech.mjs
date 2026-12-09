/**
 * Keep automated browser runs quiet, and let them see what a speaking game says. Pass `silenceSpeech` to
 * `context.addInitScript` before any page loads, and launch with `MUTE_ARGS`.
 *
 * - `MUTE_ARGS` silences WebAudio: the cues of every game and the recorded voice of Plus Pals. A run must never be
 *   heard on whoever's machine it runs on.
 * - `window.__ppVoice` is Plus Pals' own test seam: `said` gets every clip it asks to play, in order
 *   (`{ key, lang, ready }`), `preloaded` every clip it asks to fetch ahead ("en/sum.2.1").
 * - No game may use the browser's speechSynthesis: Chromium reads it out through the operating system's voice even
 *   when headless, and `--mute-audio` does not reach it. It is replaced by a stub that speaks nothing and counts
 *   every call in `window.__spoken`, so a run can assert that it stayed empty.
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
  try { Object.defineProperty(window, '__ppVoice', { configurable: true, value: { said: [], preloaded: [] } }); } catch { /* already there */ }
}
