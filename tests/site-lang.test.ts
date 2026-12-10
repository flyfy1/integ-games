import { afterEach, describe, expect, it, vi } from 'vitest';
import { SITE_LANG_KEY, browserLang, gameLang, onSiteLangChange, resetSiteLang, setSiteLang, siteLang, siteLangChosen, syncDocumentLang, tr } from '../src/core/site-lang';
import { ProgressStore } from '../src/core/progress-sync';
import { storageFor } from '../src/core/services';

const browser = (language: string) => vi.spyOn(navigator, 'language', 'get').mockReturnValue(language);
afterEach(() => { vi.restoreAllMocks(); resetSiteLang(); });

describe('site language: the default', () => {
  it('is Chinese for a Chinese browser and English for every other one, until somebody chooses', () => {
    for (const [language, lang] of [['zh-CN', 'zh'], ['zh', 'zh'], ['zh-TW', 'zh'], ['ZH-hans', 'zh'], ['en-US', 'en'], ['fr', 'en'], ['ja-JP', 'en'], ['', 'en'], ['zhx', 'en']] as const) {
      browser(language);
      expect(browserLang(), language).toBe(lang);
      expect(siteLang(), language).toBe(lang);
      expect(siteLangChosen()).toBe(false);
    }
  });
  it('ignores a stored value that is not a language', () => {
    for (const junk of ['"fr"', 'zh', '{', '', 'null', '1']) {
      localStorage.setItem(SITE_LANG_KEY, junk);
      expect(siteLang(), junk).toBe('en');
      expect(siteLangChosen(), junk).toBe(false);
    }
  });
});

describe('site language: choosing', () => {
  it('is kept on the device under the shell scope, as the shell stores its other values, and wins over the browser', () => {
    browser('zh-CN');
    setSiteLang('en');
    expect(localStorage.getItem('integ-games:v1:shell:lang')).toBe('"en"');
    expect(storageFor('shell').get('lang', 'none')).toBe('en');
    expect(siteLang()).toBe('en');
    expect(siteLangChosen()).toBe(true);
    storageFor('shell').set('lang', 'zh'); // (and it reads what the shell's own storage writes)
    expect(siteLang()).toBe('zh');
  });
  it('sets <html lang> to match', () => {
    setSiteLang('zh');
    expect(document.documentElement.lang).toBe('zh-CN');
    setSiteLang('en');
    expect(document.documentElement.lang).toBe('en');
    browser('zh-CN'); resetSiteLang();
    document.documentElement.lang = 'en';
    syncDocumentLang();
    expect(document.documentElement.lang).toBe('zh-CN');
  });
  it('tells subscribers about a change, with who made it, and not about a choice that changes nothing', () => {
    const heard: string[] = [];
    const off = onSiteLangChange((lang, source) => heard.push(`${lang}:${source}`));
    setSiteLang('en'); // already English by default: stored as the choice, nothing to repaint
    expect(siteLangChosen()).toBe(true);
    setSiteLang('zh');
    setSiteLang('zh');
    setSiteLang('en', 'game');
    expect(heard).toEqual(['zh:site', 'en:game']);
    off();
    setSiteLang('zh');
    expect(heard).toHaveLength(2);
  });
  it('follows a choice made in another tab', () => {
    const heard: string[] = [];
    const off = onSiteLangChange((lang, source) => heard.push(`${lang}:${source}`));
    localStorage.setItem(SITE_LANG_KEY, '"zh"');
    window.dispatchEvent(new StorageEvent('storage', { key: SITE_LANG_KEY, oldValue: null, newValue: '"zh"' }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'something-else', newValue: '1' }));
    expect(heard).toEqual(['zh:site']);
    expect(document.documentElement.lang).toBe('zh-CN');
    off();
  });
  it('gives tr() the string of the current language', () => {
    expect(tr('Play', '去玩')).toBe('Play');
    setSiteLang('zh');
    expect(tr('Play', '去玩')).toBe('去玩');
  });
  it('still works when storage is not available', () => {
    const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!;
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('denied'); } });
    try {
      expect(siteLang()).toBe('en');
      expect(() => setSiteLang('zh')).not.toThrow();
      expect(document.documentElement.lang).toBe('zh-CN');
    } finally { Object.defineProperty(globalThis, 'localStorage', real); }
  });
});

describe('site language: a game\'s own saved choice', () => {
  it('is honoured until the site language is chosen, and never after', () => {
    expect(gameLang('zh')).toBe('zh'); // an old in-game choice, nothing chosen for the site yet
    expect(gameLang(undefined)).toBe('en');
    expect(gameLang(null)).toBe('en');
    expect(gameLang('fr')).toBe('en');
    browser('zh-CN');
    expect(gameLang('en')).toBe('en');
    expect(gameLang(undefined)).toBe('zh');
    setSiteLang('zh');
    expect(gameLang('en')).toBe('zh'); // the header switch always wins
    setSiteLang('en');
    expect(gameLang('zh')).toBe('en');
  });
});

describe('site language: a device preference, not account progress', () => {
  it('is never stamped, listed or sent by progress sync', () => {
    setSiteLang('zh');
    storageFor('game:hop-probe').set('save', { stars: 1 });
    const store = new ProgressStore();
    store.stampExisting();
    expect(store.slugs()).toContain('hop-probe');
    expect(store.slugs().some((slug) => /shell|lang/.test(slug))).toBe(false);
    const sent = JSON.stringify(store.slugs().map((slug) => store.localGame(slug)));
    expect(sent).toContain('stars'); // (the probe is in there, so the check below means something)
    expect(sent).not.toMatch(/"lang"|shell:lang|\\"zh\\"/);
    expect(Object.keys(localStorage).filter((key) => key.startsWith('integ-games:ps1:') && /shell|:lang$/.test(key))).toEqual([]);
    expect(localStorage.getItem(SITE_LANG_KEY)).toBe('"zh"'); // and a full pass leaves it alone
    storageFor('game:hop-probe').remove('save');
  });
});
