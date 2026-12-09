import type { BrowserContext } from '@playwright/test';

/**
 * Keep the e2e run quiet, and let it see what a speaking game says. Call this in a `beforeEach` of any spec that
 * opens a game (see scripts/silence-speech.mjs, the same thing for the node scripts).
 *
 * - Plus Pals speaks with recorded clips through WebAudio, which the `--mute-audio` launch flag of the Playwright
 *   config silences. `window.__ppVoice` is the game's own test seam: `said` gets every clip it asks to play, in
 *   order (`{ key, lang, ready }`), and `preloaded` every clip it asks to fetch ahead ("en/sum.2.1").
 * - No game may use the browser's speechSynthesis: Chromium reads it out through the operating system's voice even
 *   when headless, and `--mute-audio` does not reach it. It is replaced by a stub that speaks nothing and counts
 *   every call in `window.__spoken`, so a spec can assert that it stayed empty.
 */
export async function silence(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const spoken: string[] = [];
    const stub = {
      speaking: false, pending: false, paused: false, onvoiceschanged: null,
      speak(utterance: { text?: string }) { spoken.push(String(utterance?.text ?? '')); },
      cancel() {}, pause() {}, resume() {}, getVoices: () => [],
      addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true
    };
    try { Object.defineProperty(window, '__spoken', { configurable: true, value: spoken }); } catch { /* already there */ }
    try { Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => stub }); } catch { /* not configurable here */ }
    try { Object.defineProperty(window, '__ppVoice', { configurable: true, value: { said: [], preloaded: [] } }); } catch { /* already there */ }
  });
}
