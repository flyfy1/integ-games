/**
 * Versus styles. One copy lives inside the versus root and leaves with it. Buttons reuse the shell's `.pp-btn` and
 * `.pp-big`; everything else is `.ppv-…`. Player colours: --p0 (near player, pink) and --p1 (far player, blue).
 * Sizes follow the versus box itself (container units), because the game lives in the arcade's stage.
 */
export const VERSUS_STYLES = `
.ppv{position:absolute;inset:0;z-index:5;display:flex;flex-direction:column;container-type:size;overflow:hidden;border-radius:inherit;
  --ink:#4b3a63;--soft:#8a7aa3;--paper:#fffdf8;--p0:#ff7aa2;--p0d:#e2557f;--p0b:#ffe3ec;--p1:#4dabf7;--p1d:#2b86d1;--p1b:#dff0ff;
  color:var(--ink);background:radial-gradient(120% 70% at 50% 0%,#e3f6ff 0%,#fff7e8 62%,#ffeed6 100%);
  font-family:ui-rounded,"SF Pro Rounded","Nunito","PingFang SC","Noto Sans SC",system-ui,sans-serif;font-weight:700;line-height:1.25;
  user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
.ppv *{box-sizing:border-box}
.ppv [hidden]{display:none!important}
.ppv button{font:inherit;color:inherit;cursor:pointer;touch-action:manipulation;border:0;background:none;padding:0;margin:0}
.ppv button:focus-visible{outline:4px solid #7048e8;outline-offset:2px}
.ppv .c0,.ppv .p0,.ppv .w0,.ppv .b0,.ppv .h0,.ppv .r0{--pc:var(--p0);--pd:var(--p0d);--pb:var(--p0b)}
.ppv .c1,.ppv .p1,.ppv .w1,.ppv .b1,.ppv .h1,.ppv .r1{--pc:var(--p1);--pd:var(--p1d);--pb:var(--p1b)}
.ppv-rot{transform:rotate(180deg)}

/* ---- setup */
.ppv-setup{flex:1;min-height:0;display:flex;flex-direction:column}
.ppv-head{flex:none;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:8px;padding:10px 12px 4px}
.ppv-head h2{margin:0;font-size:1.35rem;font-weight:900;text-align:center}
.ppv-head .pp-btn{justify-self:start}
.ppv.is-immersive .ppv-head{padding-left:64px}
.ppv-body{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;touch-action:pan-y;display:flex;flex-direction:column;align-items:center;justify-content:safe center;gap:12px;padding:8px 12px}
.ppv-modes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;width:min(100%,560px)}
.ppv-mode{min-height:96px;padding:8px 4px 7px;border-radius:22px;background:var(--paper)!important;box-shadow:0 5px 0 #d9cdea,0 8px 16px #4b3a631f;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;transition:transform .08s,box-shadow .08s}
.ppv-mode:active{transform:translateY(3px)}
.ppv-mode.on{box-shadow:0 0 0 4px #51cf66,0 6px 0 4px #37b24d,0 12px 20px #37b24d40}
.ppv-mode-art{height:52px;display:flex;align-items:center;justify-content:center}
.ppv-mode-art svg{height:100%;width:auto;display:block}
.ppv-mode b{font-size:.84rem;font-weight:800;text-align:center;line-height:1.1}
.ppv-players{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:stretch;gap:6px;width:min(100%,560px)}
.ppv-vs{align-self:center;font-weight:900;font-size:.95rem;color:#b9a9d1}
.ppv-pcard{min-width:0;border-radius:24px;padding:8px 6px;background:var(--pb);box-shadow:inset 0 0 0 3px var(--pc);display:flex;flex-direction:column;align-items:center;justify-content:space-between;gap:6px}
.ppv-pick{display:flex;align-items:center;justify-content:center;gap:0;width:100%}
.ppv-arrow{width:36px;height:56px;border-radius:14px;color:var(--pd)!important;display:grid;place-items:center;flex:none}
.ppv-arrow svg{width:24px;height:24px}
.ppv-arrow:active{transform:scale(.88)}
.ppv-face{width:clamp(64px,22cqmin,104px);aspect-ratio:1;flex:none;display:block}
.ppv-face svg{width:100%;height:100%;display:block}
.ppv-face.pop{animation:ppv-pop .32s cubic-bezier(.3,1.6,.5,1)}
.ppv-name{font-size:.95rem;font-weight:900;color:var(--pd);margin-top:-4px}
.ppv-name small{font-size:.72rem;font-weight:700;color:var(--soft);margin-left:4px}
.ppv-tiers{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;width:100%}
.ppv-tier{min-height:62px;padding:3px 0;border-radius:16px;background:#ffffff8c!important;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:0}
.ppv-tier svg{height:38px;width:auto;display:block}
.ppv-tier b{font-size:.7rem;font-weight:800;color:var(--soft);white-space:nowrap}
.ppv-tier.on{background:#fff!important;box-shadow:0 0 0 3px var(--pc),0 4px 0 3px var(--pd)}
.ppv-tier.on b{color:var(--ink)}
.ppv-opts{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px 14px;width:min(100%,560px)}
.ppv-seg{display:flex;align-items:center;gap:4px;padding:4px;border-radius:18px;background:#efe9f6}
.ppv-seg>i{width:30px;height:30px;display:grid;place-items:center;color:#ffc93c;filter:drop-shadow(0 2px 0 #e8ac00)}
.ppv-seg>i svg{width:26px;height:26px}
.ppv-seg button{min-width:48px;min-height:48px;padding:0 6px;border-radius:14px;font-weight:900;font-size:1.25rem;color:var(--soft)!important;display:grid;place-items:center}
.ppv-seg button svg{width:38px;height:38px;display:block;opacity:.55}
.ppv-seg button.on{background:#fff!important;color:var(--ink)!important;box-shadow:0 3px 0 #d9cdea}
.ppv-seg button.on svg{opacity:1}
.ppv-foot{flex:none;display:flex;justify-content:center;padding:4px 12px max(12px,env(safe-area-inset-bottom))}
.ppv-go{min-width:190px!important;flex-direction:row!important;gap:10px!important}
.ppv-go b{font-size:1.25rem!important}
.ppv-go svg{width:40px;height:40px}
.ppv.is-wide .ppv-setup{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-rows:auto minmax(0,1fr)}
.ppv.is-wide .ppv-head{grid-column:1 / -1}
.ppv.is-wide .ppv-body{display:grid;grid-template-columns:minmax(120px,170px) minmax(0,560px);grid-template-rows:auto auto;align-content:safe center;justify-content:center;gap:10px 14px;padding:4px 12px 10px}
.ppv.is-wide .ppv-modes{grid-row:1 / span 2;grid-template-columns:minmax(0,1fr);width:100%;align-self:stretch;align-content:center}
.ppv.is-wide .ppv-mode{min-height:0;height:clamp(66px,24cqh,128px)}
.ppv.is-wide .ppv-foot{grid-column:2;grid-row:2;align-items:center;padding:0 16px 10px 4px}
.ppv.is-wide .ppv-go{min-width:0!important;width:clamp(96px,16cqw,150px);aspect-ratio:1;border-radius:50%!important;flex-direction:column!important;gap:0!important}
.ppv.is-big .ppv-body>*,.ppv.is-big .ppv-foot>*{zoom:1.35}
.ppv.is-big .ppv-result{zoom:1.25}
.ppv.is-short .ppv-head{padding-top:6px}.ppv.is-short .ppv-head .pp-btn{min-height:44px;min-width:44px}
.ppv.is-short .ppv-face{width:60px}.ppv.is-short .ppv-tier{min-height:52px}.ppv.is-short .ppv-tier svg{height:30px}.ppv.is-short .ppv-mode-art{height:38px}
.ppv.is-short .ppv-arrow{height:48px}.ppv.is-short .ppv-pcard{padding:6px}.ppv.is-short .ppv-body{gap:8px 12px}

/* ---- match: two halves and a scoreboard between them */
.ppv-match{flex:1;min-height:0;display:grid;position:relative}
.ppv-match[data-layout=col]{grid-template-rows:minmax(0,1fr) auto minmax(0,1fr);grid-template-areas:"h1" "strip" "h0"}
.ppv-match[data-layout=row]{grid-template-columns:minmax(0,1fr) minmax(0,1fr);grid-template-rows:auto minmax(0,1fr);grid-template-areas:"strip strip" "h0 h1"}
.ppv-match[data-mode=robot][data-layout=col]{grid-template-rows:minmax(0,38fr) auto minmax(0,62fr)}
.ppv-match[data-mode=robot][data-layout=row]{grid-template-columns:minmax(0,58fr) minmax(0,42fr)}
.ppv-half{position:relative;min-width:0;min-height:0;display:flex;background:linear-gradient(var(--tilt,0deg),color-mix(in srgb,var(--pc) 16%,transparent),transparent 70%)}
.ppv-half.h0{grid-area:h0}.ppv-half.h1{grid-area:h1;--tilt:180deg}
.ppv-match[data-layout=row] .ppv-half{--tilt:0deg}
.ppv-match[data-layout=row] .ppv-half.h1{box-shadow:inset 3px 0 0 #ffffffc0}
.ppv-bhost{position:relative;flex:1;min-width:0;min-height:0;touch-action:none}
.ppv-hud{position:absolute;inset:0;pointer-events:none;display:grid;place-items:center;z-index:3}
.ppv-undo{position:absolute;top:8px;left:8px;pointer-events:auto;min-width:50px!important;min-height:50px!important;border-radius:50%!important}
.ppv-undo b{display:none}
.ppv-undo.pulse{animation:ppv-pulse .95s ease-in-out infinite;color:#e8590c!important;box-shadow:0 4px 0 #ffa94d,0 0 0 4px #ffd8a8!important}
.ppv-robot{flex:none;order:2;width:clamp(72px,20cqw,150px);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0;padding:4px 8px 4px 0}
.ppv-robot svg{width:100%;height:auto;max-height:70%;display:block}
.ppv-robot b{font-size:.9rem;font-weight:900;color:var(--p1d)}
.ppv-robot.bump svg{animation:ppv-pop .4s cubic-bezier(.3,1.6,.5,1)}
.ppv-match[data-layout=row] .ppv-robot{position:absolute;right:4px;top:4px;width:clamp(48px,9cqw,84px);padding:0;z-index:2}
.ppv-match[data-layout=row] .ppv-robot b{font-size:.72rem}
@container (max-width:520px){.ppv.is-immersive .ppv-match[data-mode=race][data-layout=col] .h1 .ppv-bhost{margin:0 44px}}

.ppv-strip{grid-area:strip;position:relative;z-index:4;display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:8px;min-height:54px;padding:4px 10px;background:var(--paper);box-shadow:0 3px 0 #e9e1f3,0 -3px 0 #e9e1f3;
  --pip:clamp(8px,calc((100cqw - 250px) / (2 * var(--tg,5))),20px)}
.ppv.is-immersive .ppv-match[data-layout=row] .ppv-strip{padding-left:64px}
.ppv-who{display:flex;align-items:center;gap:6px;min-width:0}
.ppv-who.w1:not(.ppv-rot){flex-direction:row-reverse}
.ppv-ava{position:relative;width:44px;height:44px;flex:none;border-radius:50%;background:var(--pb);box-shadow:inset 0 0 0 3px var(--pc);display:block;overflow:visible}
.ppv-ava svg{position:absolute;left:5%;top:2%;width:90%;height:90%;display:block}
.ppv-n{min-width:1.1ch;font-size:1.8rem;font-weight:900;line-height:1;text-align:center;color:var(--pd);font-variant-numeric:tabular-nums}
.ppv-n.pop{animation:ppv-pop .5s cubic-bezier(.3,1.7,.5,1)}
.ppv-pips{display:flex;align-items:center;gap:calc(var(--pip) / 4);min-width:0}
.ppv-pips i{width:var(--pip);height:var(--pip);flex:none;border-radius:50%;background:#e9e1f3;box-shadow:inset 0 2px 0 #0000000d}
.ppv-pips i.on{background:var(--pc);box-shadow:0 2px 0 var(--pd)}
.ppv-pips i.pop{animation:ppv-pop .5s cubic-bezier(.3,1.7,.5,1)}
.ppv-menu{width:44px;height:44px;border-radius:50%!important;background:#efe9f6!important;color:var(--soft)!important;display:grid;place-items:center;flex:none}
.ppv-menu svg{width:22px;height:22px}
.ppv-menu:active{transform:scale(.9)}

.ppv-count{font-size:min(34cqmin,170px);font-weight:900;line-height:1;color:#fff;-webkit-text-stroke:min(1.6cqmin,8px) var(--pd);paint-order:stroke fill;text-shadow:0 min(1.4cqmin,7px) 0 var(--pd);animation:ppv-count .7s cubic-bezier(.3,1.5,.5,1) both}
.ppv-count.go{width:min(30cqmin,150px);aspect-ratio:1;border-radius:50%;display:grid;place-items:center;background:#51cf66;box-shadow:0 8px 0 #37b24d;-webkit-text-stroke:0;text-shadow:none;animation:ppv-go .65s ease-out both}
.ppv-count.go svg{width:56%;height:56%;margin-left:8%}
.ppv-plus{display:flex;align-items:center;gap:4px;padding:6px 18px 6px 10px;border-radius:999px;background:#fffdf8f2;box-shadow:0 5px 0 var(--pd),0 10px 24px #4b3a6333;animation:ppv-plus 1.7s ease-out both}
.ppv-plus span{width:min(16cqmin,72px);height:min(16cqmin,72px);color:#ffc93c;filter:drop-shadow(0 3px 0 #e8ac00)}
.ppv-plus span svg{width:100%;height:100%;display:block}
.ppv-plus b{font-size:min(11cqmin,52px);font-weight:900;color:var(--pd)}
.ppv-watch{position:absolute;top:10px;right:10px;width:46px;height:46px;border-radius:50%;display:grid;place-items:center;background:#fff8d6;color:#f59f00;box-shadow:0 3px 0 #ffd43b;animation:ppv-bob 1.2s ease-in-out infinite}
.ppv-watch.spin svg{animation:ppv-spin 1.1s ease-in-out}

/* ---- take turns: one board, a bar per player */
.ppv-match[data-mode=turns][data-layout=col]{grid-template-rows:auto minmax(0,1fr) auto;grid-template-areas:"b1" "shared" "b0"}
.ppv-match[data-mode=turns][data-layout=row]{grid-template-columns:auto minmax(0,1fr) auto;grid-template-rows:minmax(0,1fr);grid-template-areas:"b0 shared b1"}
.ppv-bar{position:relative;z-index:4;display:flex;align-items:center;gap:8px;min-height:62px;padding:6px 12px;background:var(--paper);transition:background .25s;--pip:clamp(10px,calc((100cqw - 230px) / var(--tg,5)),22px)}
.ppv-bar.b0{grid-area:b0}.ppv-bar.b1{grid-area:b1}
.ppv-bar .ppv-gap{flex:1}
.ppv-bar.is-turn{background:var(--pb)}
.ppv-bar .ppv-ava{width:48px;height:48px;transition:transform .2s}
.ppv-bar.is-turn .ppv-ava{box-shadow:inset 0 0 0 3px var(--pc),0 0 0 4px var(--pc);animation:ppv-bounce .75s ease-in-out infinite}
.ppv-bar:not(.is-turn) .ppv-ava{filter:saturate(.6);opacity:.75}
.ppv-match[data-layout=row] .ppv-bar{flex-direction:column;min-width:84px;padding:12px 6px;--pip:clamp(10px,calc((100cqh - 240px) / var(--tg,5)),20px)}
.ppv-match[data-layout=row] .ppv-bar .ppv-pips{flex-direction:column}
.ppv.is-immersive .ppv-match[data-layout=col] .ppv-bar.b1:not(.ppv-rot){padding-left:64px}
.ppv.is-immersive .ppv-match[data-layout=col] .ppv-bar.b1.ppv-rot{padding-right:64px}
.ppv.is-immersive .ppv-match[data-layout=row] .ppv-bar.b0{padding-top:60px}
.ppv-cut{position:relative;min-width:50px!important;min-height:50px!important;color:#e64980!important}
.ppv-cut b{display:none}
.ppv-cut em{position:absolute;top:-6px;right:-5px;min-width:22px;height:22px;border-radius:999px;display:grid;place-items:center;background:#e64980;color:#fff;font-style:normal;font-size:.78rem}
.ppv-cut.armed{background:#ffdeeb!important;box-shadow:0 4px 0 #e64980,0 0 0 4px #fcc2d7!important}
.ppv-shared{grid-area:shared;position:relative;display:flex;min-width:0;min-height:0;margin:8px;border-radius:28px;background:#ffffff73;box-shadow:inset 0 0 0 6px var(--pc,#e9e1f3),inset 0 0 44px color-mix(in srgb,var(--pc,#e9e1f3) 40%,transparent),0 0 0 3px #fff,0 0 26px color-mix(in srgb,var(--pc,#e9e1f3) 70%,transparent);transition:box-shadow .3s}
.ppv-shared .ppv-bhost{margin:8px}

/* ---- cards over the match: pause, and the end of a match */
.ppv-over{position:absolute;inset:0;z-index:10;display:grid;place-items:center;padding:10px;background:#4b3a6370;backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px);animation:ppv-fade .18s ease-out}
.ppv-card{position:relative;max-width:100%;max-height:100%;border-radius:30px;padding:18px;background:var(--paper);box-shadow:0 8px 0 #4b3a6326,0 22px 50px #4b3a6359;display:flex;flex-direction:column;align-items:center;gap:12px;text-align:center;animation:ppv-pop .3s cubic-bezier(.3,1.5,.5,1)}
.ppv-row{display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap}
.ppv-end{gap:10px}
.ppv-end[data-layout=col]{grid-template-rows:repeat(var(--cards,2),minmax(0,1fr))}
.ppv-end[data-layout=row]{grid-template-columns:repeat(var(--cards,2),minmax(0,1fr))}
.ppv-result{width:min(100%,380px);padding:14px 14px 12px;gap:8px;box-shadow:0 0 0 4px var(--pc),0 8px 0 4px var(--pd),0 22px 50px #4b3a6359;overflow:hidden}
.ppv-result-top{display:flex;align-items:center;justify-content:center;gap:10px;width:100%}
.ppv-result-art{position:relative;flex:none;width:clamp(76px,24cqmin,120px);aspect-ratio:1;margin-top:14px}
.ppv-result-art>svg{width:100%;height:100%;display:block}
.ppv-result.won .ppv-result-art>svg.pp-monster,.ppv-result.won .ppv-result-art>svg.ppv-robot-svg{animation:ppv-dance 1s ease-in-out infinite}
.ppv-result-art>.ppv-crown,.ppv-mini>.ppv-crown{position:absolute;left:25%;top:-24%;width:50%;height:auto;transform:rotate(-8deg);animation:ppv-crown .7s cubic-bezier(.3,1.6,.5,1) .25s both;z-index:1}
.ppv-result-text{min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:4px;text-align:left}
.ppv-result h2{margin:0;font-size:clamp(1.3rem,6cqmin,1.9rem);font-weight:900;color:var(--pd);line-height:1.1}
.ppv-final{margin:0;font-size:1.5rem;font-weight:900;line-height:1;font-variant-numeric:tabular-nums}
.ppv-final b{color:var(--pd)}.ppv-final i{font-style:normal;color:#c9bcdc;margin:0 4px}
.ppv-bubble{position:relative;margin:0;padding:7px 12px;border-radius:16px;background:var(--pb);font-size:.95rem;font-weight:700;display:flex;align-items:center;gap:8px;text-align:left;text-wrap:balance}
.ppv-bubble .ppv-mini{flex:none;width:40px;height:40px;position:relative}
.ppv-bubble .ppv-mini svg{width:100%;height:100%;display:block}
.ppv-bubble .ppv-mini>.ppv-crown{top:-30%}
.ppv-result .pp-btn{min-width:52px;min-height:52px}
.ppv-result .pp-btn b{display:none}
.ppv-result .pp-big{min-height:60px;min-width:120px;padding:4px 18px;flex-direction:row;gap:8px}
.ppv-confetti{position:absolute;inset:0;overflow:hidden;pointer-events:none;border-radius:inherit}
.ppv-confetti i{position:absolute;top:-14px;left:var(--x);width:8px;height:13px;border-radius:3px;background:var(--c);animation:ppv-fall 2.2s cubic-bezier(.3,.6,.6,1) var(--d) 2 both}
.ppv-pause{min-width:min(100%,280px)}
.ppv-pause .ppv-seg button svg{width:44px;height:44px}

@keyframes ppv-fade{from{opacity:0}to{opacity:1}}
@keyframes ppv-pop{0%{transform:scale(.6)}60%{transform:scale(1.18)}100%{transform:scale(1)}}
@keyframes ppv-count{0%{transform:scale(.3);opacity:0}45%{transform:scale(1.12);opacity:1}100%{transform:scale(1);opacity:1}}
@keyframes ppv-go{0%{transform:scale(.4);opacity:0}40%{transform:scale(1.1);opacity:1}75%{transform:scale(1);opacity:1}100%{transform:scale(1.5);opacity:0}}
@keyframes ppv-plus{0%{transform:scale(.3) translateY(20px);opacity:0}14%{transform:scale(1.15);opacity:1}24%{transform:scale(1)}80%{transform:scale(1);opacity:1}100%{transform:scale(.9) translateY(-24px);opacity:0}}
@keyframes ppv-bounce{0%,100%{transform:translateY(0)}45%{transform:translateY(-7px) scale(1.06,.96)}}
@keyframes ppv-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-4px)}}
@keyframes ppv-spin{from{transform:rotate(0)}to{transform:rotate(360deg)}}
@keyframes ppv-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.14)}}
@keyframes ppv-dance{0%,100%{transform:rotate(-5deg) translateY(0)}50%{transform:rotate(5deg) translateY(-6px) scale(1.04,.97)}}
@keyframes ppv-crown{from{transform:translateY(-40px) rotate(-40deg);opacity:0}to{transform:translateY(0) rotate(-8deg);opacity:1}}
@keyframes ppv-fall{0%{transform:translateY(0) rotate(0);opacity:1}100%{transform:translateY(420px) rotate(540deg);opacity:0}}
.ppv.is-rm *,.ppv.is-rm *:before,.ppv.is-rm *:after{animation:none!important;transition:none!important}
.ppv.is-rm .ppv-confetti{display:none}
@media (prefers-reduced-motion:reduce){.ppv *,.ppv *:before,.ppv *:after{animation:none!important;transition:none!important}.ppv .ppv-confetti{display:none}}
`;
