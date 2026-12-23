/**
 * The shared Integ feedback panel (integ-life/integ-feedback, docs/widget.md) for the arcade. Nothing is loaded until
 * somebody presses a Feedback button. `main.ts` owns the pausing.
 */
const SCRIPT = `${import.meta.env.VITE_FEEDBACK_ORIGIN || 'https://discuss.integ.life'}/v1/embed.js`;

type FeedbackOptions = { item: string; lang: string; theme: 'dark'; onClose: () => void };
type FeedbackApi = { open(options: FeedbackOptions): Promise<boolean> };
type FeedbackWindow = Window & { IntegFeedback?: FeedbackApi };

/** Games for small children: the button is in the page's top bar only, never on the stage. */
const topBarOnly: ReadonlySet<string> = new Set(['plus-pals', 'pad-pals']);
export const showsStageFeedback = (slug: string | undefined): boolean => !!slug && !topBarOnly.has(slug);

let open = false;
export const feedbackOpen = (): boolean => open;

/**
 * Keys pressed while the panel is up never reach a game. Installed before any game is mounted, because some cabinets
 * listen at the window in the capture phase and claim letter keys, which would also stop them from being typed.
 * Only the page's listeners are skipped: typing, Tab and Esc are the browser's own and keep working.
 */
export function guardKeys(target: Window = window): void {
  const held = new Set<string>();
  const guard = (event: KeyboardEvent) => {
    // The release of a key that was already down when the panel opened still goes to the game.
    if (event.type === 'keyup') { if (held.delete(event.code)) event.stopImmediatePropagation(); return; }
    if (open) held.add(event.code);
    else if (!(event.repeat && held.has(event.code))) { held.delete(event.code); return; } // the Esc that closed the panel, still held
    event.stopImmediatePropagation();
  };
  for (const type of ['keydown', 'keypress', 'keyup'] as const) target.addEventListener(type, guard, true);
}

let loading: Promise<FeedbackApi> | undefined;
function load(): Promise<FeedbackApi> {
  const ready = (window as FeedbackWindow).IntegFeedback;
  if (ready) return Promise.resolve(ready);
  loading ??= new Promise<FeedbackApi>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => { window.clearTimeout(timer); script.remove(); loading = undefined; reject(new Error('feedback unavailable')); };
    const timer = window.setTimeout(fail, 12_000);
    script.src = SCRIPT;
    script.dataset.placement = 'manual';
    script.onerror = fail;
    script.onload = () => { window.clearTimeout(timer); const api = (window as FeedbackWindow).IntegFeedback; if (api) resolve(api); else fail(); };
    document.head.append(script);
  });
  return loading;
}

/** Opens the panel. `closed` runs exactly once: when the panel is gone, or when it could not be opened (then `failed` is true). */
export function openFeedback(item: string, lang: string, closed: (failed: boolean) => void): void {
  if (open) return;
  open = true;
  const done = (failed: boolean) => { if (!open) return; open = false; closed(failed); };
  load().then((api) => api.open({ item, lang, theme: 'dark', onClose: () => done(false) })).catch(() => done(true));
}
