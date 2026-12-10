import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetSiteLang, setSiteLang, siteLang } from '../src/core/site-lang';
import type { GameServices } from '../src/core/game-types';
import capitalQuiz from '../src/games/capital-quiz';

const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? files(path) : /\.(ts|js)$/.test(name) && !name.endsWith('.d.ts') ? [path] : [];
});
const HAN = /[一-鿿]/;
afterEach(() => { vi.restoreAllMocks(); resetSiteLang(); document.body.replaceChildren(); });

describe('one language for the page and every game', () => {
  it('nothing in src reads the browser language except the site language module', () => {
    const readers = files('src').filter((path) => /navigator\??\.languages?\b/.test(readFileSync(path, 'utf8')));
    expect(readers).toEqual([join('src', 'core', 'site-lang.ts')]);
  });

  it('every game that has Chinese takes its language from the site language module', () => {
    // A game with any Chinese text must reach src/core/site-lang.ts: directly, through its i18n/text module, or
    // through the shared helpers that do. The rest are English-only (listed below, so a new one is a decision).
    const slugs = readdirSync('src/games').filter((name) => !name.startsWith('_') && statSync(join('src/games', name)).isDirectory());
    const usesSiteLang = (path: string) => /core\/site-lang'/.test(readFileSync(path, 'utf8'));
    const englishOnly: string[] = [];
    for (const slug of slugs) {
      const own = files(join('src/games', slug));
      const chinese = own.some((path) => HAN.test(readFileSync(path, 'utf8')));
      if (!chinese) { englishOnly.push(slug); continue; }
      expect(own.some(usesSiteLang), `${slug} has Chinese but never asks for the site language`).toBe(true);
    }
    expect(englishOnly.sort()).toEqual(['breakout', 'bubble', 'drive', 'flap', 'hex-puzzle', 'invaders', 'knife', 'memory', 'mines', 'platformer', 'runner', 'snake', 'solitaire', 'stack', 'sudoku', 'word-grid']);
  });

  it('every game language module defaults to the site language, whatever the browser says', async () => {
    const modules: Record<string, () => Promise<{ defaultLang(): string }>> = {
      'frost-glide': () => import('../src/games/frost-glide/i18n'), 'midnight-kitchen': () => import('../src/games/midnight-kitchen/i18n'),
      'pebble-putt': () => import('../src/games/pebble-putt/i18n'), 'ant-raid': () => import('../src/games/ant-raid/i18n'),
      'ant-raid/puzzle': () => import('../src/games/ant-raid/puzzle/i18n'), 'shove-pond': () => import('../src/games/shove-pond/i18n'),
      'plus-pals': () => import('../src/games/plus-pals/i18n'), 'capital-quiz': () => import('../src/games/capital-quiz/i18n'),
      'tank-clash': () => import('../src/games/tank-clash/i18n'), 'tide-bell': () => import('../src/games/tide-bell/i18n'),
      'pad-pals': () => import('../src/games/pad-pals/i18n'), 'lantern-works': () => import('../src/games/lantern-works/i18n')
    };
    const arena = await import('../src/games/arena/text');
    for (const browser of ['zh-CN', 'en-US']) {
      vi.spyOn(navigator, 'language', 'get').mockReturnValue(browser);
      for (const lang of ['en', 'zh'] as const) {
        setSiteLang(lang);
        for (const [slug, load] of Object.entries(modules)) expect((await load()).defaultLang(), `${slug}, site ${lang}, browser ${browser}`).toBe(lang);
        expect(arena.zh(), `arena, site ${lang}, browser ${browser}`).toBe(lang === 'zh');
        expect(arena.tr('a', '甲')).toBe(lang === 'zh' ? '甲' : 'a');
      }
      resetSiteLang(); // nothing chosen: the browser decides, for the page and the games alike
      for (const [slug, load] of Object.entries(modules)) expect((await load()).defaultLang(), `${slug}, no choice, browser ${browser}`).toBe(siteLang());
      expect(siteLang()).toBe(browser.startsWith('zh') ? 'zh' : 'en');
    }
  });
});

describe('a game with its own saved language (Geo Quiz, as an example of the rule)', () => {
  const services = (values: Map<string, unknown>): GameServices => ({
    storage: { get: <T,>(key: string, fallback: T) => (values.has(key) ? values.get(key) as T : fallback), set: (key, value) => { values.set(key, value); }, remove: (key) => { values.delete(key); } },
    sound: { play() {}, setMuted() {}, stop() {}, muted: true }, random: () => 0.5, reportScore() {}, reportComplete() {}, isReducedMotion: true
  });
  const mount = (values: Map<string, unknown>) => { const host = document.createElement('div'); document.body.append(host); return { host, controller: capitalQuiz.mount(host, services(values)) }; };
  const modeName = (host: HTMLElement) => host.querySelector('.cq-mode strong')?.textContent;

  it('keeps an old in-game choice only until the site language is chosen, then drops it', () => {
    const values = new Map<string, unknown>([['lang', 'zh']]);
    const old = mount(values);
    expect(modeName(old.host)).toBe('猜首都'); // chosen in the game before the site had a language: still honoured
    expect(values.get('lang')).toBe('zh');
    old.controller.destroy();
    setSiteLang('en'); // the header switch
    const now = mount(values);
    expect(modeName(now.host)).toBe('Guess the capital');
    expect(values.has('lang')).toBe(false);
    now.controller.destroy();
  });
  it('its own switch changes the site language, and tells the page it has already switched itself', async () => {
    const { onSiteLangChange } = await import('../src/core/site-lang');
    const heard: string[] = [];
    const off = onSiteLangChange((lang, source) => heard.push(`${lang}:${source}`));
    const values = new Map<string, unknown>();
    const { host, controller } = mount(values);
    host.querySelector<HTMLButtonElement>('[data-lang="zh"]')!.click();
    expect(siteLang()).toBe('zh');
    expect(heard).toEqual(['zh:game']);
    expect(modeName(host)).toBe('猜首都');
    off(); controller.destroy();
  });
});
