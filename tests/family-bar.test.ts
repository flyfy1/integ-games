import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@integ-life/ui/static';

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) });
});
afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals(); });

describe('shared family bar host integration', () => {
  it('keeps host controls and listeners through mounting and locale changes', () => {
    const bar = document.createElement('integ-family-bar');
    bar.setAttribute('product', 'games');
    bar.innerHTML = '<div data-il-actions><button>Mute sound</button></div>';
    const mute = bar.querySelector('button')!;
    const onMute = vi.fn();
    mute.addEventListener('click', onMute);
    document.body.append(bar);
    expect(bar.querySelector('[data-il-actions] button')).toBe(mute);
    bar.setAttribute('locale', 'zh-CN');
    mute.click();
    expect(onMute).toHaveBeenCalledOnce();
    expect(bar.querySelector('[data-il-switch]')?.getAttribute('aria-label')).toBe('切换产品');
    const links = [...bar.querySelectorAll('.il-product-list a')];
    // integ-ui 0.8.2 registry: every public product, 17 (Lab, Investment, Family Daily and Things stay out).
    expect(links).toHaveLength(17);
    expect(links.some(link => link.getAttribute('href') === 'https://family.integ.life/')).toBe(false);
    expect(links.some(link => link.getAttribute('href') === 'https://things.integ.life/')).toBe(false);
    expect(links.every(link => link.querySelector('img')?.getAttribute('src')?.startsWith('data:image/svg+xml,'))).toBe(true);
    expect(links.find(link => link.getAttribute('aria-current'))?.getAttribute('href')).toBe('https://games.integ.life/');
    expect(links.every(link => (link.querySelector('small')?.textContent?.length || 0) > 6)).toBe(true);
  });

  it('logo opens the switcher and the wordmark links home (integ-ui 0.6.5)', () => {
    const bar = document.createElement('integ-family-bar');
    bar.setAttribute('product', 'games');
    bar.setAttribute('home-href', '/');
    document.body.append(bar);
    expect(bar.querySelector('.il-family-bar')?.getAttribute('data-ui-version')).toBe('0.8.3');
    const wordmark = bar.querySelector<HTMLAnchorElement>('a.il-wordmark[data-il-home]')!;
    expect(wordmark.getAttribute('href')).toBe('/');
    const onHome = vi.fn((event: Event) => event.preventDefault());
    document.addEventListener('il-home', onHome, true);
    wordmark.click();
    document.removeEventListener('il-home', onHome, true);
    expect(onHome).toHaveBeenCalledOnce();
    expect(bar.querySelector('.il-switch')?.tagName).toBe('BUTTON');
  });

  it('one shell (integ-ui 0.8): language and Sign in signed out, one avatar menu signed in, host actions kept', () => {
    type Bar = HTMLElement & { language: unknown; account: unknown; signIn: unknown };
    const bar = document.createElement('integ-family-bar') as Bar;
    bar.setAttribute('product', 'games');
    bar.innerHTML = '<div data-il-actions><button data-action="mute">♪</button><details data-music-menu><summary>♫</summary></details></div>';
    document.body.append(bar);
    const onLang = vi.fn(), onSignIn = vi.fn(), onSignOut = vi.fn();
    bar.language = { value: 'en', options: [{ value: 'en', label: 'English' }, { value: 'zh', label: '中文' }], onChange: onLang };
    bar.signIn = { label: 'Log in', onClick: onSignIn };
    const language = bar.querySelector<HTMLSelectElement>('.il-bar-actions select[data-il-language]')!;
    language.value = 'zh';
    language.dispatchEvent(new Event('change'));
    expect(onLang).toHaveBeenCalledWith('zh', expect.objectContaining({ value: 'zh' }));
    bar.querySelector<HTMLButtonElement>('.il-signin')!.click();
    expect(onSignIn).toHaveBeenCalledOnce();
    bar.signIn = null;
    bar.account = { name: 'Ann', items: [{ label: 'My progress', href: '/?view=progress' }], onSignOut };
    expect(bar.querySelector('.il-family-bar')?.hasAttribute('data-il-signed-in')).toBe(true);
    expect(bar.querySelector('.il-bar-actions [data-il-language]')).toBeNull();
    expect(bar.querySelector('.il-menu [data-il-language]')).not.toBeNull();
    expect(bar.querySelector('.il-menu')?.textContent).toContain('My progress');
    expect(bar.querySelectorAll('[data-il-actions] > [data-action="mute"], [data-il-actions] > [data-music-menu]')).toHaveLength(2);
    bar.querySelector<HTMLButtonElement>('[data-il-signout]')!.click();
    expect(onSignOut).toHaveBeenCalledOnce();
  });

  it('keeps a chosen theme across route remounts while respecting the game default', () => {
    const bar = document.createElement('integ-family-bar');
    bar.setAttribute('default-theme', 'dark');
    document.body.append(bar);
    expect(document.documentElement.dataset.integTheme).toBe('dark');
    const theme = bar.querySelector('select')!;
    theme.value = 'light';
    theme.dispatchEvent(new Event('change'));
    bar.remove();
    document.body.append(bar);
    expect(document.documentElement.dataset.integTheme).toBe('light');
    expect(bar.querySelector('select')?.value).toBe('light');
  });
});
