/**
 * The one language of the site: the page and every game follow it. A device preference, kept in the shell's own
 * storage (`integ-games:v1:shell:lang`, never part of account progress: only `game:` keys and `shell:best:` scores
 * are sent, see progress-sync.ts). Nothing stored: Chinese for a Chinese browser, English otherwise.
 *
 * Dependency-free on purpose: games import it directly (as they import `core/game-types`), without the shell.
 */
export type SiteLang = 'en' | 'zh';
/** Who changed it: the page's own switch ('site'), or the open game's language switch, which has already switched itself ('game'). */
export type SiteLangSource = 'site' | 'game';
type Listener = (lang: SiteLang, source: SiteLangSource) => void;

export const SITE_LANG_KEY = 'integ-games:v1:shell:lang';
const listeners = new Set<Listener>();

export const isSiteLang = (value: unknown): value is SiteLang => value === 'en' || value === 'zh';

/** Read once and remembered (games ask on every frame); `null` = nothing chosen. */
let cache: SiteLang | null | undefined;
function stored(): SiteLang | undefined {
  if (cache === undefined) {
    try {
      const raw = globalThis.localStorage?.getItem(SITE_LANG_KEY);
      cache = raw === '"zh"' ? 'zh' : raw === '"en"' ? 'en' : null;
    } catch { cache = null; }
  }
  return cache ?? undefined;
}
/** Back to "nothing chosen" (the browser's language): for tests, and for nothing else. */
export function resetSiteLang(): void {
  try { globalThis.localStorage?.removeItem(SITE_LANG_KEY); } catch { /* storage is optional */ }
  cache = undefined;
  applyDocumentLang(siteLang());
}

/** What the browser asks for, used until somebody chooses. */
export function browserLang(): SiteLang {
  return typeof navigator !== 'undefined' && /^zh\b/i.test(navigator.language || '') ? 'zh' : 'en';
}

export function siteLang(): SiteLang { return stored() ?? browserLang(); }
/** True once the language has been chosen on this device (the header switch, or a game's own switch). */
export function siteLangChosen(): boolean { return stored() !== undefined; }

function applyDocumentLang(lang: SiteLang): void {
  if (typeof document !== 'undefined') document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
}
/** Put the current language on `<html lang>`; the shell calls it on every render. */
export function syncDocumentLang(): void { applyDocumentLang(siteLang()); }

/** Choose the language. Always stored (so it counts as chosen); listeners hear about it only when it changed. */
export function setSiteLang(lang: SiteLang, source: SiteLangSource = 'site'): void {
  const before = siteLang();
  try { globalThis.localStorage?.setItem(SITE_LANG_KEY, JSON.stringify(lang)); } catch { /* storage is optional */ }
  cache = lang;
  applyDocumentLang(lang);
  if (before !== lang) for (const listener of [...listeners]) listener(lang, source);
}

/** Hear about changes; returns the unsubscribe. */
export function onSiteLangChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** One string in the site language. */
export function tr(en: string, zh: string): string { return siteLang() === 'zh' ? zh : en; }

/**
 * The language a game starts in. Before this setting existed a game's own switch was the only way to change
 * language, and each game saved that choice: it is still honoured, but only until the site language is chosen on
 * this device. From then on the site language wins and the game's saved value is ignored (games drop it on mount).
 */
export function gameLang(saved?: unknown): SiteLang {
  return !siteLangChosen() && isSiteLang(saved) ? saved : siteLang();
}

// Another tab chose a language: this tab follows.
if (typeof window !== 'undefined') {
  let last = siteLang();
  window.addEventListener('storage', (event) => {
    if (event.key !== SITE_LANG_KEY && event.key !== null) return;
    cache = undefined;
    const now = siteLang();
    if (now === last) return;
    last = now; applyDocumentLang(now);
    for (const listener of [...listeners]) listener(now, 'site');
  });
  onSiteLangChange((lang) => { last = lang; });
}
