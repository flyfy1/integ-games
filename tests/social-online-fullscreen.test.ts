import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');

describe('social, online scores, and mobile launch', () => {
  const main = read('src/main.ts');
  it('offers system sharing, clipboard copying, and a manual-copy fallback', () => {
    const share = read('src/share.ts');
    expect(share).toContain('nav.share(');
    expect(share).toContain('nav.clipboard.writeText');
    expect(main).toContain('attemptShare(data)');
    expect(main).toContain('showManualShare(data.url)');
    expect(main).toContain('Select the link and copy it manually.');
    expect(main).toContain('Game shared.');
  });
  it('puts the shell Share inside the immersive stage and keeps its input away from the game', () => {
    expect(main).toContain('class="immersive-share" data-stage-share data-place=');
    expect(main).toContain(`data-action="share" aria-label="\${tr('Share this game', '分享这个游戏')}"`);
    expect(main).toContain("[data-overlay], .immersive-exit, [data-stage-share], [data-stage-feedback], .stage-pause");
    expect(main).toContain('event.stopImmediatePropagation()');
    expect(main).toContain('if (immersiveStage) pauseActiveGame();');
  });
  it('defers mobile gameplay to native or CSS immersive fullscreen', () => {
    expect(main).toContain("matchMedia('(hover: none), (pointer: coarse)')");
    expect(main).toContain('navigator.maxTouchPoints');
    expect(main).toContain('await stage.requestFullscreen');
    expect(main).toContain('webkitRequestFullscreen');
    expect(main).toContain("classList.add('is-immersive')");
    expect(main).toContain('data-action="start-game"');
  });
  it('connects login, score submission, and the overall leaderboard', () => {
    expect(main).toContain('submitScore(slug, score)');
    expect(main).toContain('data-leaderboard');
    expect(read('src/core/online.ts')).toContain('https://games-api.integ.life');
    expect(read('src/core/online.ts')).toContain('/api/auth/integ/start');
  });
});
