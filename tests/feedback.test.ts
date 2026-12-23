import { afterEach, describe, expect, it, vi } from 'vitest';
import { feedbackOpen, guardKeys, openFeedback, showsStageFeedback } from '../src/feedback';
import { feedbackButton } from '../src/games/_shared/feedback';

type Opened = { item: string; lang: string; onClose(): void };
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const key = (type: string, code: string, repeat = false) => window.dispatchEvent(new KeyboardEvent(type, { code, key: code, repeat, bubbles: true }));

describe('feedback panel in the arcade', () => {
  afterEach(() => { delete (window as { IntegFeedback?: unknown }).IntegFeedback; });

  it('keeps keys from a game that listens first at the window, and lets an earlier key be released', async () => {
    guardKeys();
    const heard: string[] = [];
    for (const type of ['keydown', 'keyup']) window.addEventListener(type, (event) => heard.push(`${type} ${(event as KeyboardEvent).code}`), true);
    let opened: Opened | undefined;
    (window as { IntegFeedback?: unknown }).IntegFeedback = { open: async (options: Opened) => { opened = options; return true; } };
    key('keydown', 'ArrowLeft');
    const closed = vi.fn();
    openFeedback('Snake', 'en', closed);
    await tick();
    key('keydown', 'KeyW'); key('keyup', 'KeyW'); key('keyup', 'ArrowLeft'); key('keydown', 'Escape');
    expect(feedbackOpen()).toBe(true);
    opened!.onClose(); opened!.onClose();
    key('keydown', 'Escape', true); key('keyup', 'Escape'); // the same press that closed the panel
    key('keydown', 'KeyW');
    expect(heard).toEqual(['keydown ArrowLeft', 'keyup ArrowLeft', 'keydown KeyW']);
    expect(closed.mock.calls).toEqual([[false]]);
    expect(feedbackOpen()).toBe(false);
  });

  it('reports a panel that cannot open, and can be tried again', async () => {
    (window as { IntegFeedback?: unknown }).IntegFeedback = { open: async () => { throw new Error('offline'); } };
    const closed = vi.fn();
    openFeedback('Snake', 'en', closed); await tick();
    openFeedback('Snake', 'en', closed); await tick();
    expect(closed.mock.calls).toEqual([[true], [true]]);
  });

  it('stays off the stage of the games for small children', () => {
    expect(['plus-pals', 'pad-pals', 'merge-2048', undefined].map(showsStageFeedback)).toEqual([false, false, true, false]);
    expect(feedbackButton(true, 'class="x"')).toBe('<button type="button" data-stage-feedback class="x">反馈</button>');
  });
});
