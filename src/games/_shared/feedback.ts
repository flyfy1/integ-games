/**
 * "Feedback" on a result screen, next to the buttons that are already there. A game only draws the button, in its own
 * style: the shell (src/main.ts) takes the press at the window, before the game sees it, pauses the game, opens the
 * panel, and puts everything back when the panel closes. Not for Plus Pals: a small child taps whatever is on a result.
 */
export const FEEDBACK_ATTRIBUTE = 'data-stage-feedback';
export const feedbackLabel = (zh: boolean): string => zh ? '反馈' : 'Feedback';
/** For screens built from HTML strings. `attributes` is the game's own class or style, never player text. */
export const feedbackButton = (zh: boolean, attributes: string): string => `<button type="button" ${FEEDBACK_ATTRIBUTE} ${attributes}>${feedbackLabel(zh)}</button>`;
/** For buttons that are a function call. */
export const requestFeedback = (from: HTMLElement): void => { from.dispatchEvent(new CustomEvent('integ:feedback-request', { bubbles: true })); };
