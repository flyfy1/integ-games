/**
 * Plus Pals shell styles: soft, bright and round. Chunky buttons with a coloured "floor" under them, one tint per
 * world, and nothing that scrolls while a puzzle is on screen. The board brings its own styles (board-styles.ts).
 * Sizes follow the root's classes (`compact` narrow, `short` low, `wide` landscape) set by index.ts, because the
 * game lives in the arcade's stage and not in the viewport.
 */
export const STYLES = `
.pp{--ink:#4b3a63;--soft:#8a7aa3;--paper:#fffdf8;--pink:#ff7aa2;--pink-d:#e2557f;--gold:#ffc93c;--green:#51cf66;--green-d:#37b24d;--tint:#ff7aa2;--tint-d:#e2557f;--tint-bg:#ffe3ec;
  position:relative;isolation:isolate;width:100%;height:var(--pp-h,600px);overflow:hidden;border-radius:22px;color:var(--ink);
  background:radial-gradient(120% 70% at 50% 0%,#e3f6ff 0%,#fff7e8 62%,#ffeed6 100%);
  font-family:ui-rounded,"SF Pro Rounded","Nunito","PingFang SC","Noto Sans SC",system-ui,sans-serif;font-weight:700;line-height:1.25;
  user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;outline:none;touch-action:manipulation;overscroll-behavior:none}
.pp.is-immersive{border-radius:0}
.pp *{box-sizing:border-box}
.pp [hidden]{display:none!important}
.pp.wd{--tint:#f59f00;--tint-d:#d98200;--tint-bg:#fff0cc}.pp.we{--tint:#4dabf7;--tint-d:#2b86d6;--tint-bg:#e0f0ff}
.pp .wd{--tint:#f59f00;--tint-d:#d98200;--tint-bg:#fff0cc}.pp .we{--tint:#4dabf7;--tint-d:#2b86d6;--tint-bg:#e0f0ff}
.pp.w1{--tint:#69c94b;--tint-d:#4aa72f;--tint-bg:#e6f8d9}.pp.w2{--tint:#ff9f43;--tint-d:#e67e1c;--tint-bg:#ffedd6}.pp.w3{--tint:#4dbdf0;--tint-d:#2796cc;--tint-bg:#dcf3fd}.pp.w4{--tint:#a78bfa;--tint-d:#825fe6;--tint-bg:#ece5ff}.pp.w5{--tint:#6f82f5;--tint-d:#4c5fd6;--tint-bg:#e1e6ff}
.pp .w1{--tint:#69c94b;--tint-d:#4aa72f;--tint-bg:#e6f8d9}.pp .w2{--tint:#ff9f43;--tint-d:#e67e1c;--tint-bg:#ffedd6}.pp .w3{--tint:#4dbdf0;--tint-d:#2796cc;--tint-bg:#dcf3fd}.pp .w4{--tint:#a78bfa;--tint-d:#825fe6;--tint-bg:#ece5ff}.pp .w5{--tint:#6f82f5;--tint-d:#4c5fd6;--tint-bg:#e1e6ff}
.pp button{font:inherit;color:inherit;cursor:pointer;touch-action:manipulation;border:0;background:none;padding:0;margin:0}
.pp button:focus-visible{outline:4px solid #7048e8;outline-offset:3px}
.pp-ico{display:block;flex:none}
.pp-view{position:absolute;inset:0;display:flex;flex-direction:column;min-height:0}
.pp-over{position:absolute;inset:0;z-index:20;display:grid;place-items:center;padding:12px;background:#4b3a6370;backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);overflow:auto;animation:pp-fade .18s ease-out}

/* ---- buttons */
.pp-btn{min-width:56px;min-height:56px;padding:5px 8px 4px;border-radius:18px;background:var(--paper)!important;box-shadow:0 4px 0 #d9cdea,0 6px 14px #4b3a6320;display:inline-flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;color:var(--ink);transition:transform .08s,box-shadow .08s}
.pp-btn b{font-size:.68rem;font-weight:800;color:var(--soft);white-space:nowrap}
.pp-btn:active:not(:disabled){transform:translateY(3px);box-shadow:0 1px 0 #d9cdea}
.pp-btn:disabled{opacity:.42}
.pp-big{min-width:112px;min-height:76px;padding:8px 22px 6px;border-radius:26px;background:var(--green)!important;color:#fff!important;box-shadow:0 6px 0 var(--green-d),0 10px 22px #37b24d55;display:inline-flex;flex-direction:column;align-items:center;justify-content:center;gap:0;transition:transform .08s,box-shadow .08s}
.pp-big b{font-size:.85rem;font-weight:800;color:#fff}
.pp-big:active{transform:translateY(4px);box-shadow:0 2px 0 var(--green-d)}
.pp-chip{display:inline-flex;align-items:center;gap:5px;min-height:36px;padding:4px 12px;border-radius:999px;background:var(--paper);box-shadow:0 3px 0 #e6dcf2;font-size:.95rem;color:var(--ink)}
.pp-chip:empty{visibility:hidden}
.pp-chip .pp-ico{color:var(--gold)}
.pp-row{display:flex;align-items:center;justify-content:center;gap:12px;flex-wrap:wrap}
.pp-sub{margin:0;color:var(--soft);font-size:1rem;display:flex;align-items:center;justify-content:center;gap:6px;text-align:center}
.pp-sub .pp-ico{color:#ff922b}

/* ---- home */
.pp-home>:not(.pp-scene){position:relative;z-index:1}
.pp-home>.pp-gear,.pp-home>.pp-hold-tip{position:absolute;z-index:3}
.pp-home{position:relative;flex:1;min-height:0;display:grid;grid-template-rows:auto minmax(0,1fr) auto auto;justify-items:center;align-items:center;gap:10px;padding:14px 14px 16px}
.pp-gear{position:absolute;top:16px;right:16px;z-index:3;width:48px;height:48px;border-radius:50%!important;display:grid;place-items:center;background:#ffffffb0!important;color:var(--soft)!important;box-shadow:0 2px 0 #e6dcf2;touch-action:none!important;-webkit-touch-callout:none;transition:transform .15s}
.pp-gear.holding{transform:scale(1.08);color:#7048e8!important;background:#fff!important}
.pp-gear.nope{animation:pp-nope .32s ease-in-out}
.pp-hold-ring{position:absolute;inset:-13px;width:auto;height:auto;pointer-events:none;transform:rotate(-90deg);opacity:0;transition:opacity .15s}
.pp-gear.holding .pp-hold-ring{opacity:1}
.pp-hold-ring circle{fill:none;stroke-width:5;stroke-linecap:round}
.pp-hold-ring .track{stroke:#ffffffd0}
.pp-hold-ring .fill{stroke:#7048e8;stroke-dasharray:100;stroke-dashoffset:100}
.pp-hold-tip{position:absolute;top:84px;right:10px;z-index:3;max-width:calc(100% - 20px);padding:6px 12px;border-radius:14px;background:#4b3a63;color:#fff;font-size:.82rem;font-weight:800;box-shadow:0 3px 0 #4b3a6340;pointer-events:none;animation:pp-fade .15s ease-out}
.pp-hold-tip::after{content:"";position:absolute;right:24px;top:-6px;border:6px solid transparent;border-top:0;border-bottom-color:#4b3a63}
.pp-logo{display:flex;flex-direction:column;align-items:center;gap:2px;margin-top:6px}
.pp-logo-pals{display:flex;align-items:center;gap:2px}
.pp-logo-pals svg{width:54px;height:54px;filter:drop-shadow(0 3px 0 #4b3a6318)}
.pp-logo-pals svg:nth-of-type(1){animation:pp-bob 2.6s ease-in-out infinite}.pp-logo-pals svg:nth-of-type(2){animation:pp-bob 2.6s ease-in-out .3s infinite}.pp-logo-pals svg:nth-of-type(3){animation:pp-bob 2.6s ease-in-out .6s infinite}
.pp-logo-pals i{font-style:normal;font-size:1.5rem;font-weight:900;color:var(--pink)}
.pp-logo h1{margin:0;font-size:clamp(1.9rem,7.5vw,2.7rem);font-weight:900;letter-spacing:.01em;color:var(--ink);text-shadow:0 3px 0 #fff}
.pp-play{position:relative;display:flex;flex-direction:column;align-items:center;gap:8px;align-self:center}
.pp-play-disc{width:clamp(128px,34vw,172px);aspect-ratio:1;border-radius:50%;display:grid;place-items:center;background:radial-gradient(circle at 35% 28%,#ff9dbb,var(--pink) 62%);color:#fff;box-shadow:0 9px 0 var(--pink-d),0 18px 34px #e2557f55,inset 0 -8px 0 #0000000d;animation:pp-breathe 1.8s ease-in-out infinite;transition:transform .08s,box-shadow .08s}
.pp-play-disc .pp-ico{width:52%;height:52%;margin-left:6%}
.pp-play:active .pp-play-disc{transform:translateY(6px);box-shadow:0 3px 0 var(--pink-d);animation:none}
.pp-play b{padding:3px 14px;border-radius:999px;background:#fff;font-size:1rem;color:var(--pink-d);box-shadow:0 3px 0 #ffd0de}
.pp-play-monster{position:absolute;right:-64px;top:-14px;width:84px;height:84px;transform:rotate(10deg);pointer-events:none;animation:pp-peek 3.4s ease-in-out infinite}
.pp-play-monster svg{width:100%;height:100%}
.pp-menu{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;width:min(100%,460px)}
.pp-tile{position:relative;min-height:84px;padding:10px 4px 7px;border-radius:22px;background:var(--paper)!important;box-shadow:0 5px 0 var(--tile-d,#d9cdea),0 8px 16px #4b3a631f;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;color:var(--tile,#7048e8)!important;transition:transform .08s,box-shadow .08s}
.pp-tile:active{transform:translateY(4px);box-shadow:0 1px 0 var(--tile-d,#d9cdea)}
.pp-tile b{font-size:.82rem;font-weight:800;color:var(--ink)}
.pp-tile em{position:absolute;top:-7px;right:-4px;min-width:26px;height:24px;padding:0 7px;border-radius:999px;display:inline-flex;align-items:center;gap:2px;justify-content:center;background:var(--tile,#7048e8);color:#fff;font-style:normal;font-size:.78rem;box-shadow:0 2px 0 #0000001a}
.pp-tile.t-map{--tile:#40b34f;--tile-d:#bfe8b5}.pp-tile.t-stickers{--tile:#f06595;--tile-d:#ffc9da}.pp-tile.t-daily{--tile:#f59f00;--tile-d:#ffe19a}.pp-tile.t-endless{--tile:#339af0;--tile-d:#bfe0fb}
.pp-versus-entry{position:relative;display:flex;align-items:center;gap:8px;min-height:46px;padding:6px 16px;border-radius:999px;border:0!important;background:#7048e8!important;color:#fff!important;box-shadow:0 5px 0 #5233b8}
.pp-versus-entry b{font-size:1rem;color:#fff}
.pp-versus-entry em{font-style:normal;font-size:.7rem;padding:2px 8px;border-radius:999px;background:#e9e1f3;color:#8a7aa3}
.pp.wide .pp-home{grid-template-rows:auto auto auto;align-content:center;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:22px 24px;padding:18px 28px}
.pp.wide .pp-logo{grid-column:1;grid-row:1}.pp.wide .pp-play{grid-column:1;grid-row:2 / span 2}
.pp.wide .pp-menu{grid-column:2;grid-row:1 / span 2;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;align-self:center;width:min(100%,380px)}
.pp.wide .pp-tile{min-height:112px}.pp.wide .pp-tile>.pp-ico{width:46px;height:46px}.pp.wide .pp-tile b{font-size:1rem}
.pp.wide .pp-versus-entry{grid-column:2;grid-row:3}
.pp.wide .pp-play-disc{width:clamp(140px,24vh,200px)}
.pp.short .pp-logo-pals svg{width:40px;height:40px}.pp.short .pp-logo h1{font-size:1.6rem}.pp.short .pp-play-disc{width:112px}.pp.short .pp-tile{min-height:70px}

/* ---- pages (map, stickers, parent corner) */
.pp-page{flex:1;min-height:0;display:flex;flex-direction:column}
.pp-head{flex:none;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:8px;padding:10px 12px 8px}
.pp-head .pp-back{justify-self:start}
.pp-head h2{margin:0;font-size:1.35rem;font-weight:900;text-align:center}
.pp-head .pp-chip{justify-self:end}
.pp.is-immersive .pp-head{padding-left:64px}
.pp-scroll{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;touch-action:pan-y;padding:4px 12px 18px;display:flex;flex-direction:column;gap:12px}
.pp-world{border-radius:24px;padding:10px 12px 14px;background:var(--tint-bg);box-shadow:inset 0 0 0 2.5px #ffffffa0}
.pp-world h3{margin:0 0 10px;display:flex;align-items:center;gap:8px;font-size:1.05rem;font-weight:900}
.pp-world h3 strong{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pp-postcard{position:relative;flex:none;width:58px;height:40px;border-radius:10px;overflow:hidden;box-shadow:0 0 0 2.5px #fff,0 3px 0 var(--tint)}
.pp-postcard .pp-sc-band.far{min-height:0}.pp-postcard .pp-sc-band.near{min-height:0}.pp-postcard .pp-sc-pin{animation:none}
.pp-world-n{width:32px;height:32px;border-radius:50%;display:grid;place-items:center;background:var(--tint);color:#fff;box-shadow:0 3px 0 var(--tint-d)}
.pp-world-stars{display:inline-flex;align-items:center;gap:3px;font-size:.85rem;color:var(--tint-d)}
.pp-world-stars .pp-ico{color:var(--gold)}
.pp-world.locked{filter:saturate(.35);opacity:.72}
.pp-world.complete .pp-world-n{background:var(--gold);box-shadow:0 3px 0 #e0a800}
.pp-levels{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px 8px}
.pp.wide .pp-levels{grid-template-columns:repeat(8,minmax(0,1fr))}
.pp-level{position:relative;display:flex;flex-direction:column;align-items:center;gap:1px;padding:6px 2px 6px;border-radius:20px;background:var(--paper)!important;box-shadow:0 4px 0 var(--tint),0 6px 12px #4b3a631a;min-height:92px;transition:transform .08s,box-shadow .08s}
.pp-level:active:not(:disabled){transform:translateY(3px);box-shadow:0 1px 0 var(--tint)}
.pp-level-art{width:min(56px,82%);aspect-ratio:1}
.pp-level-art svg{width:100%;height:100%}
.pp-level b{position:absolute;top:-6px;left:-4px;min-width:24px;height:24px;padding:0 6px;border-radius:999px;display:grid;place-items:center;background:var(--tint);color:#fff;font-size:.8rem;box-shadow:0 2px 0 var(--tint-d)}
.pp-level.locked{box-shadow:0 4px 0 #d9d2e3}
.pp-level.locked .pp-level-art svg{filter:brightness(0);opacity:.14}
.pp-level.locked b{background:#c9c0d6;box-shadow:0 2px 0 #b3a8c4}
.pp-level.current{animation:pp-hop 1.4s ease-in-out infinite;box-shadow:0 4px 0 var(--tint),0 0 0 4px #fff,0 0 0 7px var(--tint)}
.pp-tile.news::after{left:-8px}.pp-level.news::after{right:-5px}
.pp-tile.news::after,.pp-level.news::after{content:"";position:absolute;top:-9px;width:26px;height:26px;background:#ffc93c;clip-path:polygon(50% 0,60% 38%,100% 50%,60% 62%,50% 100%,40% 62%,0 50%,40% 38%);animation:pp-twinkle 1.5s ease-in-out infinite}
.pp-level.news{outline:3px solid #ffe58a;outline-offset:2px}
.pp-mini-stars{display:inline-flex;gap:1px}
.pp-mini-stars i{color:#e3dcee;line-height:0}.pp-mini-stars i.on{color:var(--gold)}
.pp-soon{grid-column:1 / -1;margin:0;padding:14px;border-radius:16px;border:2.5px dashed #ffffffd0;text-align:center;color:var(--soft);font-size:.9rem}
.pp-stickers{display:grid;grid-template-columns:repeat(auto-fill,minmax(68px,1fr));gap:12px}
.pp.wide .pp-stickers{grid-template-columns:repeat(auto-fill,minmax(104px,1fr))}
.pp-sticker{aspect-ratio:1;border-radius:24px;padding:8px;background:var(--paper)!important;box-shadow:0 4px 0 var(--tint),0 6px 12px #4b3a631a;transform:rotate(var(--r,-2deg));transition:transform .1s}
.pp-sticker:nth-child(3n){--r:2deg}.pp-sticker:nth-child(4n+1){--r:-3deg}.pp-sticker:nth-child(5n+2){--r:1deg}
.pp-sticker svg{width:100%;height:100%}
.pp-sticker:active{transform:scale(.94)}
.pp-sticker.ghost{background:#ffffff80!important;box-shadow:inset 0 0 0 2.5px #e3dcee;border-radius:24px}
.pp-sticker.ghost svg{filter:brightness(0);opacity:.13}

/* ---- parent corner */
.pp-parent .pp-scroll{max-width:620px;width:100%;margin:0 auto;font-weight:600}
.pp-group{border-radius:20px;padding:12px 14px;background:#ffffffc8;box-shadow:0 3px 0 #e9e1f3}
.pp-group h3{margin:0 0 8px;font-size:.8rem;letter-spacing:.06em;text-transform:uppercase;color:var(--soft)}
.pp-seg{display:flex;gap:6px;padding:4px;border-radius:16px;background:#efe9f6}
.pp-seg button{flex:1;min-height:46px;padding:4px 10px!important;border-radius:12px!important;display:flex;align-items:center;justify-content:center;gap:6px;color:var(--soft)!important;font-weight:800}
.pp-seg button.on{background:#fff!important;color:var(--ink)!important;box-shadow:0 2px 0 #d9cdea}
.pp-seg button.on .pp-ico{color:var(--green-d)}
.pp-help{margin:10px 2px 0;font-size:.92rem;color:var(--ink)}.pp-help.dim{color:var(--soft);font-size:.82rem;margin-top:6px}
.pp-toggles{display:flex;flex-direction:column;gap:10px}
.pp-line{display:flex;align-items:center;justify-content:space-between;gap:10px}
.pp-line-label{display:flex;align-items:center;gap:8px;min-width:0}.pp-line-label b{font-weight:800}
.pp-line .pp-seg{flex:none;min-width:150px}
.pp-facts{margin:0;display:grid;grid-template-columns:1fr auto;gap:6px 14px;font-size:.95rem}
.pp-facts dt{color:var(--soft)}.pp-facts dd{margin:0;font-weight:800;text-align:right}
.pp-danger{align-self:center;display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:6px 16px!important;border-radius:999px!important;color:#e03131!important;background:#fff0f0!important}
.pp-danger b{font-size:.9rem}
.pp-danger-btn{color:#e03131!important}.pp-danger-btn b{color:#e03131}

/* ---- level screen */
.pp-playscreen{position:relative;flex:1;min-height:0;display:flex;flex-direction:column}
.pp-playscreen>:not(.pp-scene){position:relative;z-index:1}
/* The mat the pals sit on: a little frosted by day, nearly solid under a starry sky so no star is counted as a dot. */
.pp.w3{--ppb-mat:rgba(255,255,255,.42)}.pp.w4{--ppb-mat:rgba(244,238,255,.86);--ppb-mat-edge:#fff}.pp.w5{--ppb-mat:rgba(226,226,250,.9);--ppb-mat-edge:#f4f2ff}
.pp-top{flex:none;display:flex;align-items:center;flex-wrap:wrap;gap:8px 10px;min-height:48px;padding:8px 12px 2px}
.pp.is-immersive .pp-top{padding-left:64px}
.pp-tag{flex:none;display:inline-flex;align-items:center;gap:6px;min-height:34px;padding:3px 12px;border-radius:999px;background:var(--tint);color:#fff;box-shadow:0 3px 0 var(--tint-d)}
.pp-tag i{font-style:normal;font-size:1rem;font-weight:900}
.pp-tag .pp-mini-stars i{color:#ffffff66}.pp-tag .pp-mini-stars i.on{color:#fff3a6}
.pp-teach{flex:1;min-width:0;text-wrap:balance;margin:0;padding:7px 14px;border-radius:16px;background:#fffdf8;box-shadow:0 3px 0 #4b3a6326;font-size:1rem;text-align:center}
.pp-boardhost{position:relative;flex:1;min-height:0;min-width:0;display:grid;place-items:center;padding:4px 8px;touch-action:none;overflow:hidden}
.pp-bar{flex:none;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 12px max(10px,env(safe-area-inset-bottom))}
.pp-tools{display:flex;gap:8px}
.pp-hint{color:#f59f00}
.pp-hint.wait{opacity:.5}
.pp-hint.nudge{animation:pp-wave 1.1s ease-in-out infinite;box-shadow:0 4px 0 #ffd43b,0 0 0 4px #ffe58a}
.pp-btn.pulse{animation:pp-pulse .95s ease-in-out infinite;color:#e8590c;box-shadow:0 4px 0 #ffa94d,0 0 0 4px #ffd8a8}
.pp-cut{position:relative;color:#e64980}
.pp-cut.nudge{animation:pp-wave 1.1s ease-in-out infinite;box-shadow:0 4px 0 #f783ac,0 0 0 4px #ffdeeb}
.pp-cut.hop{animation:pp-hoponce .8s ease-in-out}
.pp-hand{position:absolute;left:calc(50% - 25px);bottom:58%;width:40px;height:47px;z-index:5;pointer-events:none;transform:rotate(180deg);filter:drop-shadow(0 -3px 3px #4b3a6359);animation:pp-tapit 1.1s ease-in-out infinite}
.pp-hand svg{width:100%;height:100%}
.pp-cut em{position:absolute;top:-6px;right:-5px;min-width:22px;height:22px;border-radius:999px;display:grid;place-items:center;background:#e64980;color:#fff;font-style:normal;font-size:.78rem}
.pp-cut.armed{background:#ffdeeb!important;box-shadow:0 4px 0 #e64980,0 0 0 4px #fcc2d7}
.pp-btn.nope,.pp-sticker.nope{animation:pp-nope .32s ease-in-out}
.pp.compact .pp-btn{min-width:52px;min-height:52px}
.pp.compact .pp-teach{flex-basis:100%;font-size:1rem;padding:7px 10px}
.pp.short .pp-bar .pp-btn{min-height:48px}.pp.short .pp-bar .pp-btn b{display:none}

/* ---- cards (win, sticker, gate, confirm) */
.pp-card{position:relative;width:min(430px,100%);max-height:100%;overflow:hidden auto;border-radius:32px;padding:20px 18px 18px;background:var(--paper);box-shadow:0 10px 0 #4b3a6326,0 26px 60px #4b3a6359;display:flex;flex-direction:column;align-items:center;gap:12px;text-align:center;animation:pp-pop .32s cubic-bezier(.3,1.5,.5,1)}
.pp-card h2{margin:0;font-size:1.7rem;font-weight:900;color:var(--tint-d)}
.pp-win-art{position:relative;align-self:stretch;display:flex;justify-content:center;align-items:flex-end;gap:4px;margin:-8px -6px 0;padding:14px 8px 6px;border-radius:24px;overflow:hidden;min-height:132px}
.pp-win-art>span{position:relative;z-index:1}
.pp-win-art .pp-sc-band.far{min-height:0;height:42%}.pp-win-art .pp-sc-band.near{min-height:0;height:24%}
.pp-win-art>span{width:108px;height:108px;animation:pp-dance 1s ease-in-out infinite}
.pp-win-art>span:nth-of-type(2){animation-delay:.15s}.pp-win-art>span:nth-of-type(3){animation-delay:.3s}
.pp-win-art>span:not(:only-of-type){width:84px;height:84px}
.pp-win-art svg{width:100%;height:100%}
.pp-stars{display:flex;justify-content:center;align-items:flex-end;gap:6px}
.pp-stars i{line-height:0;color:#e6dff0;transform:scale(.82)}
.pp-stars i:nth-child(2){transform:scale(.82) translateY(-10px)}
.pp-stars i.on{color:var(--gold);filter:drop-shadow(0 3px 0 #e8ac00);transform:scale(1);animation:pp-star .42s cubic-bezier(.3,1.7,.5,1)}
.pp-stars i.on:nth-child(2){transform:scale(1.12) translateY(-10px);animation-name:pp-star2}
.pp-newsticker{position:relative;display:flex;align-items:center;gap:10px;min-height:54px;padding:4px 16px;border-radius:999px;background:var(--tint-bg);opacity:0;transition:opacity .2s}
.pp-newsticker.on{opacity:1}
.pp-fly{position:absolute;left:50%;top:50%;margin:-23px 0 0 -60px;width:46px;height:46px;opacity:0;pointer-events:none}.pp-fly svg{width:100%;height:100%}
.pp-newsticker.on .pp-fly{animation:pp-fly .7s cubic-bezier(.5,-.3,.6,1) both}
.pp-into{position:relative;color:var(--tint-d)}
.pp-newsticker.on .pp-into{animation:pp-bump .3s ease-out .62s both}
.pp-into em{position:absolute;top:-8px;right:-14px;padding:1px 6px;border-radius:999px;background:var(--pink);color:#fff;font-style:normal;font-size:.72rem}
.pp-newsticker b{font-size:.9rem;color:var(--tint-d)}
.pp-friends{display:flex;justify-content:center;flex-wrap:wrap;gap:2px;max-width:100%}
.pp-friends span{width:44px;height:44px;animation:pp-dance .9s ease-in-out calc(var(--i) * .08s) infinite}.pp-friends svg{width:100%;height:100%}
.pp-win.big{width:min(500px,100%);background:linear-gradient(180deg,#fff9db,var(--paper) 46%)}
.pp-win.big h2{font-size:2.1rem}
.pp-confetti{position:absolute;inset:0;overflow:hidden;pointer-events:none;border-radius:inherit}
.pp-confetti i{position:absolute;top:-14px;left:var(--x);width:9px;height:14px;border-radius:3px;background:var(--c);animation:pp-fall 1.9s cubic-bezier(.3,.6,.6,1) var(--d) both}
.pp-win.big .pp-confetti i{animation-iteration-count:3}
.pp-share.said b{white-space:normal;max-width:180px;overflow-wrap:anywhere}
.pp-zoom-art{width:min(210px,56vw);aspect-ratio:1;animation:pp-dance 1.2s ease-in-out infinite}.pp-zoom-art svg{width:100%;height:100%}
.pp-zoom-n{margin:-6px 0 0;font-size:3.4rem;font-weight:900;line-height:1;color:var(--tint-d)}
.pp-confirm-art{color:#e03131}
.pp-confirm h2{font-size:1.3rem;color:var(--ink)}
.pp.short .pp-card{padding:12px 14px;gap:6px;border-radius:24px}
.pp.short .pp-win-art{min-height:0;padding-top:6px}.pp.short .pp-win-art>span{width:64px;height:64px}.pp.short .pp-card h2{font-size:1.3rem}.pp.short .pp-stars .pp-ico{width:40px;height:40px}
.pp.short .pp-stars i:nth-child(2),.pp.short .pp-stars i.on:nth-child(2){transform:none;animation-name:pp-star}
.pp.short.wide .pp-tile>.pp-ico{width:34px;height:34px}.pp.short.wide .pp-home{gap:12px 24px}

/* ---- versus placeholder */
.pp-versus-host{display:grid;place-items:center;padding:16px}
.pp-versus{display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center}
.pp-versus-art{width:110px;height:110px;border-radius:50%;display:grid;place-items:center;background:#fff;color:#b197fc;box-shadow:0 6px 0 #e6dcf2}
.pp-versus-art .pp-ico{width:64px;height:64px}
.pp-versus h2{margin:0;font-size:1.6rem;font-weight:900}.pp-versus p{margin:0 0 6px;color:var(--soft);max-width:300px}

@keyframes pp-hoponce{0%,100%{transform:none}25%{transform:translateY(-14px) rotate(-10deg)}50%{transform:translateY(0) rotate(6deg)}72%{transform:translateY(-6px) rotate(-4deg)}}
@keyframes pp-tapit{0%,100%{transform:translateY(-9px) rotate(180deg)}50%{transform:rotate(180deg) scale(.94)}}
@keyframes pp-twinkle{0%,100%{transform:scale(.75) rotate(0)}50%{transform:scale(1.2) rotate(20deg)}}
@keyframes pp-fade{from{opacity:0}to{opacity:1}}
@keyframes pp-pop{from{transform:scale(.7);opacity:0}to{transform:scale(1);opacity:1}}
@keyframes pp-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-5px) scale(1.04,.97)}}
@keyframes pp-breathe{0%,100%{transform:scale(1)}50%{transform:scale(1.05)}}
@keyframes pp-peek{0%,100%{transform:rotate(10deg) translateY(0)}50%{transform:rotate(4deg) translateY(-7px)}}
@keyframes pp-hop{0%,100%{transform:translateY(0)}50%{transform:translateY(-5px)}}
@keyframes pp-dance{0%,100%{transform:rotate(-5deg) translateY(0)}50%{transform:rotate(5deg) translateY(-6px) scale(1.04,.97)}}
@keyframes pp-star{from{transform:scale(0) rotate(-40deg)}to{transform:scale(1) rotate(0)}}
@keyframes pp-star2{from{transform:scale(0) rotate(-40deg) translateY(-10px)}to{transform:scale(1.12) rotate(0) translateY(-10px)}}
@keyframes pp-fly{0%{transform:translate(-70px,-90px) scale(1.9) rotate(-20deg);opacity:0}25%{opacity:1}80%{opacity:1}100%{transform:translate(8px,0) scale(.2) rotate(20deg);opacity:0}}
@keyframes pp-bump{0%{transform:scale(1)}50%{transform:scale(1.35)}100%{transform:scale(1)}}
@keyframes pp-fall{0%{transform:translateY(0) rotate(0);opacity:1}100%{transform:translateY(560px) rotate(540deg);opacity:0}}
@keyframes pp-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.14)}}
@keyframes pp-wave{0%,100%{transform:rotate(0)}25%{transform:rotate(-9deg)}75%{transform:rotate(9deg)}}
@keyframes pp-nope{0%,100%{transform:translateX(0)}25%{transform:translateX(-6px)}75%{transform:translateX(6px)}}
.pp.rm *,.pp.rm *:before,.pp.rm *:after{animation:none!important;transition:none!important}
.pp.rm .pp-confetti{display:none}
.pp.rm .pp-newsticker .pp-fly{display:none}
@media (prefers-reduced-motion:reduce){.pp *,.pp *:before,.pp *:after{animation:none!important;transition:none!important}.pp .pp-confetti{display:none}.pp .pp-newsticker .pp-fly{display:none}}
`;
