import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildChapters, CHAPTERS, LEVELS, levelCode, levelId } from '../src/games/frost-glide/levels';
import { clearedCount, nextLevel, resumeLevel, starsOf, totalStars, unlockedIds } from '../src/games/frost-glide/progress';
import { board, FIXTURE } from './fixtures/frost-glide-set';
import { mount, restore, storage } from './fixtures/frost-glide-mount';

// The shell on a synthetic set (see the fixture), so the shipped content can change freely.
vi.mock('../src/games/frost-glide/level-data', async () => ({ CHAPTER_DATA: (await import('./fixtures/frost-glide-set')).FIXTURE }));
afterEach(restore);

const id = (n: number) => LEVELS[n - 1].id;
/** A save with these levels (1-based) cleared at par. */
const cleared = (...ns: number[]) => { const s = storage(); s.set('save', { v: 1, best: Object.fromEntries(ns.map(n => [id(n), 2])) }); return s; };
const toWin = (m: ReturnType<typeof mount>) => { m.solveIt(); m.key('Enter'); expect(m.fg.screen).toBe('win'); };

describe('frost glide chapters: the data shape', () => {
  it('numbers levels in play order across chapters and keeps the row-hash id', () => {
    expect(CHAPTERS.map(c => c.levels.length)).toEqual([2, 3, 2]);
    expect(LEVELS.map(levelCode)).toEqual(['1-1', '1-2', '2-1', '2-2', '2-3', '3-1', '3-2']);
    expect(LEVELS.map(l => l.index)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(LEVELS.map(l => l.id)).toEqual(LEVELS.map(l => levelId(l.rows)));
    expect(levelId(board(1))).toBe(id(1));
  });

  it('takes any number of chapters and levels, and drops an empty chapter', () => {
    const one = buildChapters([{ name: { en: 'Solo', zh: '独' }, levels: [{ rows: board(1), par: 2 }] }]);
    expect(one).toHaveLength(1); expect(one[0].levels[0]).toMatchObject({ index: 0, chapter: 0, pos: 0 });
    const gap = buildChapters([FIXTURE[0], { name: { en: 'Empty', zh: '空' }, levels: [] }, FIXTURE[2]]);
    expect(gap.map(c => c.index)).toEqual([0, 1]);
    expect(gap[1].levels.map(levelCode)).toEqual(['2-1', '2-2']);
    expect(buildChapters([])).toEqual([]);
    const big = buildChapters(Array.from({ length: 5 }, (_, c) => ({ name: { en: `C${c}`, zh: `章${c}` }, levels: Array.from({ length: 10 }, (_, i) => ({ rows: board(c * 10 + i), par: 2 })) })));
    expect(big.flatMap(c => c.levels).map(l => l.index)).toEqual(Array.from({ length: 50 }, (_, i) => i));
    expect(levelCode(big[4].levels[9])).toBe('5-10');
  });
});

describe('frost glide chapters: the unlock rule', () => {
  const lv = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `l${i + 1}`, par: 2, index: i }));
  const open = (best: Record<string, number>, n = 8) => [...unlockedIds(best, lv(n))].map(s => Number(s.slice(1)));

  it('opens a level when it is cleared or fewer than three uncleared levels come before it', () => {
    expect(open({})).toEqual([1, 2, 3]);
    expect(open({ l1: 2 })).toEqual([1, 2, 3, 4]);
    expect(open({ l3: 2 })).toEqual([1, 2, 3, 4]); // skipped two, cleared the third
    expect(open({ l3: 2, l4: 2 })).toEqual([1, 2, 3, 4, 5]);
    expect(open({ l1: 2, l2: 2, l3: 2, l4: 2 })).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(open({ l7: 2 })).toEqual([1, 2, 3, 7]); // a cleared level stays open wherever it is
    expect(open({}, 2)).toEqual([1, 2]);
    expect(open({}, 0)).toEqual([]);
    const all = Object.fromEntries(lv(8).map(l => [l.id, 2]));
    expect(open(all)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('resumes at the first level still to clear, which is always open; at the first level when all are done', () => {
    const levels = lv(6);
    for (const best of [{}, { l1: 2 }, { l2: 2, l5: 2 }, { l1: 2, l2: 2, l3: 2 }] as Record<string, number>[]) {
      const at = resumeLevel(best, levels);
      expect(best[at.id]).toBeUndefined();
      expect(unlockedIds(best, levels).has(at.id)).toBe(true);
    }
    expect(resumeLevel({ l1: 2, l2: 2 }, levels).id).toBe('l3');
    expect(resumeLevel({ l2: 2, l5: 2 }, levels).id).toBe('l1');
    expect(resumeLevel(Object.fromEntries(levels.map(l => [l.id, 2])), levels).id).toBe('l1');
  });

  it('knows the next level and counts stars and clears', () => {
    const levels = lv(3);
    expect(nextLevel(levels[0], levels)).toBe(levels[1]);
    expect(nextLevel(levels[2], levels)).toBeUndefined();
    expect(nextLevel({ id: 'adhoc', par: 1, index: -1 }, levels)).toBeUndefined(); // an ad-hoc board leads nowhere
    expect(starsOf({ l1: 2, l2: 3, l3: 9 }, levels)).toBe(3 + 2 + 1);
    expect(totalStars({ l1: 2 }, levels)).toBe(3);
    expect(clearedCount({ l1: 2, l3: 4, other: 1 }, levels)).toBe(2);
  });
});

describe('frost glide chapters: the shell', () => {
  it('shows a name where there is one and "Level 1-2" where there is none, in both languages', () => {
    const m = mount();
    expect(m.fg.code).toBe('1-1');
    expect(m.q('.fg-title strong')!.textContent).toBe('Named One');
    expect(m.q('.fg-title small')!.textContent).toBe('1-1 · Alpha');
    toWin(m);
    expect(m.q('.fg-panel.win .fg-kicker')!.textContent).toBe('1-1 · Named One');
    m.key('Enter');
    expect(m.fg.code).toBe('1-2');
    expect(m.q('.fg-title strong')!.textContent).toBe('Level 1-2');
    expect(m.q('.fg-title small')!.textContent).toBe('Alpha');
    m.key('l'); m.q('[data-act=lang]')!.click(); m.key('l');
    expect(m.q('.fg-title strong')!.textContent).toBe('第 1-2 关');
    expect(m.q('.fg-title small')!.textContent).toBe('甲章');
    toWin(m);
    expect(m.q('.fg-panel.win .fg-kicker')!.textContent).toBe('第 1-2 关');
  });

  it('shows the tip box only on a level that has a tip', () => {
    const m = mount();
    const tip = m.q('.fg-tip')!;
    expect(tip.hidden).toBe(false);
    expect(tip.querySelector('b')!.textContent).toBe('tip');
    expect(tip.querySelector('svg')).not.toBeNull();
    m.fg.start(2);
    expect(tip.hidden).toBe(true);
    expect(tip.childNodes).toHaveLength(0);
    m.fg.start(3); // a tip without an icon still gets a picture
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).toBe('A tip with no icon.');
    expect(tip.querySelector('svg')).not.toBeNull();
    m.fg.start(4); // a name but no tip
    expect(tip.hidden).toBe(true);
    m.key('l'); m.q('[data-act=lang]')!.click(); // switching language must not bring an empty box back
    expect(tip.hidden).toBe(true);
  });

  it('groups the level list by chapter with stars per level, per chapter and in total', () => {
    const m = mount(cleared(1, 2, 3));
    expect(m.fg.level).toBe(4);
    m.key('l');
    const chapters = m.all('.fg-chapter');
    expect(chapters.map(c => c.querySelector('h3 b')!.textContent)).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(chapters.map(c => c.querySelector('h3 small')!.textContent)).toEqual(['Chapter 1', 'Chapter 2', 'Chapter 3']);
    expect(chapters.map(c => c.querySelector('h3 i')!.textContent)).toEqual(['★ 6/6', '★ 3/9', '★ 0/6']);
    expect(chapters.map(c => c.querySelectorAll('.fg-level').length)).toEqual([2, 3, 2]);
    expect(chapters[0].querySelector('.fg-blurb')!.textContent).toBe('Where it starts.');
    expect(chapters[1].querySelector('.fg-blurb')).toBeNull();
    expect(m.all('.fg-level b').map(b => b.textContent)).toEqual(['1-1', '1-2', '2-1', '2-2', '2-3', '3-1', '3-2']);
    expect(m.all('.fg-level small').map(s => s.textContent)).toEqual(['★★★', '★★★', '★★★', '', '', '', '']);
    expect(m.q('.fg-menusub')!.textContent).toContain('9 / 21');
    expect(m.q('.fg-menusub')!.textContent).toContain('3 / 7');
    // It opens on the level being played, and that button has the focus.
    expect(m.q('.fg-level.current')!.dataset.id).toBe(id(4));
    expect(document.activeElement).toBe(m.q('.fg-level.current'));
    expect(m.q('.fg-level.current')!.getAttribute('aria-label')).toBe('2-2 · Named Four');
    expect(m.all('.fg-level')[0].getAttribute('aria-label')).toBe('1-1 · Named One · 3 / 3 ★');
  });

  it('locks a level behind three uncleared ones, and says why when a locked level is pressed', () => {
    const m = mount();
    expect(m.fg.open).toEqual([1, 2, 3]);
    m.key('l');
    const buttons = m.all<HTMLButtonElement>('.fg-level');
    expect(buttons.map(b => b.classList.contains('locked'))).toEqual([false, false, false, true, true, true, true]);
    expect(buttons.map(b => b.getAttribute('aria-disabled'))).toEqual([null, null, null, 'true', 'true', 'true', 'true']);
    expect(buttons[3].querySelector('svg')).not.toBeNull();
    expect(buttons[3].getAttribute('aria-label')).toBe('2-2 · Named Four · Locked');
    const note = m.q('.fg-note')!, idle = note.textContent;
    buttons[3].click();
    expect(m.fg.screen).toBe('menu'); expect(m.fg.level).toBe(1); // nothing started
    expect(note.textContent).toBe('2-2 is locked: clear one more of the earlier levels first. You can leave two behind.');
    expect(note.textContent).not.toBe(idle);
    buttons[6].click();
    expect(note.textContent).toBe('3-2 is locked: clear 4 more of the earlier levels first. You can leave two behind.');
    m.q('[data-act=lang]')!.click();
    m.all('.fg-level')[4].click();
    expect(m.q('.fg-note')!.textContent).toBe('2-3 还没解锁：再通过前面的 2 关就行，最多可以留两关不过。');
    // The gamepad's synthetic Enter on a locked level says the same and starts nothing.
    m.all('.fg-level')[5].focus(); m.key('Enter');
    expect(m.fg.screen).toBe('menu');
    expect(m.q('.fg-note')!.textContent).toContain('3-1');
    // An open level that was skipped to starts from the list.
    m.all('.fg-level')[2].click();
    expect(m.fg.screen).toBe('play'); expect(m.fg.code).toBe('2-1');
    toWin(m);
    expect(m.fg.open).toEqual([1, 2, 3, 4]);
  });

  it('walks the level list with the arrow keys (as the gamepad does) and goes back with Z', () => {
    const m = mount();
    m.key('l');
    expect(document.activeElement).toBe(m.q('.fg-level.current'));
    m.key('ArrowRight'); // jsdom has no layout, so only check that focus stays on a button of the card
    expect(m.q('.fg-card')!.contains(document.activeElement)).toBe(true);
    m.key('z');
    expect(m.fg.screen).toBe('play');
    expect(document.activeElement).toBe(m.root);
  });

  it('goes on across a chapter boundary, and says when a chapter ends', () => {
    const m = mount(cleared(1));
    expect(m.fg.code).toBe('1-2');
    toWin(m);
    expect(m.q('.fg-chapterdone')!.textContent).toBe('Chapter 1 · Alpha complete · ★ 6/6');
    // Finishing a chapter is a milestone: its own heading, a crest (gold: every level at par), confetti, and what comes next.
    expect(m.q('.fg-panel.win h2')!.textContent).toBe('Chapter 1 complete!');
    expect(m.q('.fg-panel.win')!.classList.contains('milestone')).toBe(true);
    expect(m.q('.fg-badge.gold b')!.textContent).toBe('1');
    expect(m.all('.fg-confetti i')).toHaveLength(0); // this mount asks for reduced motion: no confetti
    const lively = mount(cleared(1), false); toWin(lively);
    expect(lively.all('.fg-confetti i').length).toBeGreaterThan(10);
    expect(m.q('.fg-nextchapter')!.textContent).toMatch(/^Next: chapter 2 · /);
    expect(m.q('.fg-panel.win .primary')!.dataset.act).toBe('next');
    m.key('Enter');
    expect(m.fg.code).toBe('2-1');
    toWin(m);
    expect(m.q('.fg-chapterdone')).toBeNull(); // not the end of a chapter
    // The end of a chapter with a level left behind says that instead.
    const skipped = mount();
    skipped.fg.start(2);
    toWin(skipped);
    expect(skipped.q('.fg-chapterdone')!.textContent).toBe('End of chapter 1 · Alpha · 1 level here still to clear');
    skipped.key('Enter');
    expect(skipped.fg.code).toBe('2-1');
  });

  it('keeps the all-clear message with total stars for the final level, and only when everything is cleared', () => {
    const m = mount(cleared(1, 2, 3, 4, 5, 6));
    expect(m.fg.code).toBe('3-2');
    toWin(m);
    expect(m.q('.fg-panel.win h2')!.textContent).toBe('Every lake crossed!');
    expect(m.q('.fg-total')!.textContent).toBe('21 of 21 stars');
    expect(m.q('.fg-chapterdone')!.textContent).toContain('Chapter 3 · Gamma complete');
    expect(m.q('.fg-panel.win [data-act=next]')).toBeNull();
    m.key('Enter');
    expect(m.fg.screen).toBe('menu');
    expect(m.svc.reportComplete).toHaveBeenLastCalledWith(1);
    // Everything cleared: the game opens on level 1 again.
    expect(mount(m.store).fg.level).toBe(1);

    // The final level with two levels skipped on the way: no all-clear yet.
    const part = mount(cleared(1, 2, 3, 6));
    part.fg.start(7);
    toWin(part);
    expect(part.q('.fg-panel.win h2')!.textContent).toBe('Chapter 3 complete!');
    expect(part.q('.fg-total')!.textContent).toBe('That was the last lake. 2 levels are still to clear.');
    expect(part.q('.fg-panel.win .primary')!.dataset.act).toBe('levels');
    // Clearing the last skipped level finishes the set, wherever that level sits.
    part.key('Enter'); part.all('.fg-level')[3].click(); toWin(part);
    expect(part.q('.fg-panel.win h2')!.textContent).toBe('Perfect!');
    part.key('Enter'); expect(part.fg.code).toBe('2-3');
    toWin(part);
    expect(part.q('.fg-panel.win h2')!.textContent).toBe('Every lake crossed!');
    expect(part.q('.fg-total')!.textContent).toBe('21 of 21 stars');
  });

  it('never sends "Next" to a locked level, even with a patchy old save', () => {
    const m = mount(cleared(1));
    m.fg.start(5); // not reachable by play: 2, 3 and 4 are uncleared before 6
    toWin(m);
    m.key('Enter');
    expect(m.fg.code).toBe('1-2'); // the first level still to clear
    expect(m.fg.open).toContain(m.fg.level);
  });

  it('resumes at the first level still to clear', () => {
    expect(mount(cleared(1, 3)).fg.code).toBe('1-2');
    expect(mount(cleared(2, 3)).fg.code).toBe('1-1');
    expect(mount(cleared(1, 2, 3, 4, 5, 6, 7)).fg.code).toBe('1-1');
    const store = cleared(1, 2); (store.values.get('save') as { last?: string }).last = id(1);
    expect(mount(store).fg.code).toBe('2-1');
  });
});
