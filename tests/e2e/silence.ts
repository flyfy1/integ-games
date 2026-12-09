import type { BrowserContext } from '@playwright/test';

/**
 * Keep the e2e run quiet: Chromium's speechSynthesis talks through the operating system's voice even when headless,
 * and Plus Pals reads its sums aloud. Call this in a `beforeEach` of any spec that opens a game: what would be said is
 * recorded in `window.__spoken` instead (see scripts/silence-speech.mjs, the same stub for the node scripts).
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
  });
}
