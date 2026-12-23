import { afterEach, describe, expect, it } from 'vitest';
import { analyticsPath } from '../src/analytics';
import { gameLang, resetSiteLang, setSiteLang, siteLang, siteLangChosen } from '../src/core/site-lang';

describe('Chinese addresses', () => {
  afterEach(() => { history.replaceState({}, '', '/'); resetSiteLang(); });

  it('are Chinese whatever the browser or an earlier choice says, and only there', () => {
    setSiteLang('en');
    history.replaceState({}, '', '/zh/play/plus-pals/');
    expect(siteLang()).toBe('zh');
    expect(siteLangChosen()).toBe(true);
    expect(gameLang('en')).toBe('zh');
    history.replaceState({}, '', '/zhu/');
    expect(siteLang()).toBe('en');
  });

  it('move to the plain address when English is chosen', () => {
    history.replaceState({}, '', '/zh/play/shove-pond/?room=ABCD');
    setSiteLang('en');
    expect(location.pathname + location.search).toBe('/play/shove-pond/?room=ABCD');
    expect(siteLang()).toBe('en');
    history.replaceState({}, '', '/zh/');
    setSiteLang('en');
    expect(location.pathname).toBe('/');
  });

  it('are known pages in analytics', () => {
    expect(analyticsPath('/zh/')).toBe('/zh/');
    expect(analyticsPath('/zh/play/plus-pals')).toBe('/zh/play/plus-pals/');
    expect(analyticsPath('/zh/play/unknown')).toBe('/not-found');
  });
});
