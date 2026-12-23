/**
 * Plus Pals board styles. One copy lives inside each board root, so it leaves with the board. Sizes come from the
 * board as custom properties (--c cell, --p pal, --m monster), which is how one sheet serves a phone and an iPad.
 * The board is transparent: the shell paints the world behind it.
 */
export const BOARD_STYLES = `
.ppb{position:relative;width:100%;height:100%;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;color:#43324f;font-family:ui-rounded,"SF Pro Rounded","Arial Rounded MT Bold","Nunito","PingFang SC",system-ui,sans-serif}
.ppb.is-flipped{transform:rotate(180deg)}
.ppb *{box-sizing:border-box}
.ppb button{appearance:none;-webkit-appearance:none;border:0;background:none;padding:0;margin:0;font:inherit;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:none}
.ppb button:focus{outline:none}
.ppb button:focus-visible{outline:3px solid #fff;outline-offset:2px;border-radius:30%}
.ppb svg{display:block;width:100%;height:100%;overflow:visible;pointer-events:none}

.ppb-mat{position:absolute;left:0;top:0;border-radius:calc(var(--c)*.34);background:var(--ppb-mat,rgba(255,255,255,.34));box-shadow:inset 0 0 0 3px var(--ppb-mat-edge,rgba(255,255,255,.55)),0 5px 0 rgba(60,40,90,.07)}
.ppb-stone{position:absolute;left:0;top:0;width:var(--st);height:var(--st);border-radius:30%;background:#fff9ea;box-shadow:0 calc(var(--c)*.065) 0 #d9c49a,0 calc(var(--c)*.11) calc(var(--c)*.09) rgba(60,40,90,.2);transition:background .15s,box-shadow .15s}
.ppb-stone::after{content:"";position:absolute;inset:13%;border-radius:32%;background:#f4e8cb}
.ppb-stone.is-reach{background:#fff;box-shadow:0 0 0 calc(var(--c)*.035) #ffd95e,0 calc(var(--c)*.065) 0 #d9c49a,0 calc(var(--c)*.11) calc(var(--c)*.09) rgba(60,40,90,.2)}
.ppb-stone.is-reach::after{background:#fff1b8}
.ppb-stone.fx-pulse{animation:ppb-pulse .7s ease-in-out}
.ppb-link{position:absolute;left:0;top:0;border-radius:99px;background:#efe0bb;box-shadow:0 calc(var(--c)*.05) 0 #d9c49a}

.ppb-pal{position:absolute;left:0;top:0;width:var(--p);height:var(--p);z-index:2;transition:transform .32s cubic-bezier(.3,1.45,.5,1);will-change:transform}
.ppb-pal.no-tr{transition:none}
.ppb-pal.is-drag{transition:none;z-index:20;cursor:grabbing}
.ppb-pal.is-ghost{pointer-events:none;z-index:15;transition:transform .2s ease-out}
.ppb-pal.is-hop{transition:transform .3s cubic-bezier(.5,-.35,.75,.6)}
.ppb-pal-sh{position:absolute;left:15%;right:15%;bottom:-1%;height:14%;border-radius:50%;background:rgba(60,40,90,.2);transition:transform .15s,opacity .15s}
.ppb-pal.is-drag .ppb-pal-sh,.ppb-pal.is-picked .ppb-pal-sh{transform:translateY(70%) scale(.8);opacity:.5}
.ppb-pal.is-ghost .ppb-pal-sh{opacity:0}
.ppb-pal-in,.ppb-pal-fx,.ppb-pal-body{position:absolute;inset:0;display:block;transform-origin:50% 88%}
.ppb-pal-in{transition:transform .12s ease-out}
.ppb-pal.is-press .ppb-pal-in{transform:scale(1.07,.93)}
.ppb-pal.is-drag .ppb-pal-in{transform:translateY(-9%) rotate(calc(var(--lean,0)*1deg)) scale(calc(1.13 + var(--sq,0)),calc(1.13 - var(--sq,0)))}
.ppb-pal.is-picked .ppb-pal-in{animation:ppb-bounce .7s ease-in-out infinite}
.ppb-pal.is-picked .ppb-pal-body{filter:drop-shadow(0 0 3px #fff) drop-shadow(0 0 7px #fff)}
.ppb-pal-body{animation:ppb-breathe 3.4s ease-in-out infinite;animation-delay:var(--d,0s)}
.ppb-pal.is-target .ppb-pal-body,.ppb-mon.is-target .ppb-mon-body,.ppb-pal.is-hint .ppb-pal-body,.ppb-mon.is-hint .ppb-mon-body{animation:none;filter:drop-shadow(0 0 4px #fff) drop-shadow(0 0 11px #ffd23f)}
.ppb-pal.is-target .ppb-pal-fx,.ppb-mon.is-target .ppb-mon-in{animation:ppb-glow .6s ease-in-out infinite}
.ppb-pal.is-hint .ppb-pal-fx,.ppb-mon.is-hint .ppb-mon-in{animation:ppb-wiggle .5s ease-in-out infinite}
.ppb.is-cut .ppb-pal:not([data-value="1"]):not(.is-ghost) .ppb-pal-fx{animation:ppb-cutw .9s ease-in-out infinite;animation-delay:var(--d,0s)}
.ppb .pp-eyes{transform-box:fill-box;transform-origin:center;animation:ppb-blink 4.6s infinite;animation-delay:var(--d,0s)}
.ppb .pp-pupil{transform:translate(calc(var(--lx,0)*1px),calc(var(--ly,0)*1px));transition:transform .14s ease-out}
.ppb.is-small-mon .ppb-mon .pp-sign{scale:1.28;transform-origin:50% 12%}
.ppb .pp-glance{animation:ppb-glance 2.6s ease-in-out infinite}
.ppb.is-stuck .ppb-mon[data-mood="worried"] .ppb-mon-in{animation:ppb-fret 2.6s ease-in-out infinite}
.ppb .pp-sign,.ppb .pp-munch,.ppb .pp-zz{transform-box:fill-box;transform-origin:center}

.ppb-pal.fx-pop .ppb-pal-fx{animation:ppb-pop .4s cubic-bezier(.3,1.3,.5,1)}
.ppb-pal.fx-in .ppb-pal-fx{animation:ppb-in .32s cubic-bezier(.3,1.3,.5,1)}
.ppb-pal.fx-out .ppb-pal-fx{animation:ppb-out .2s ease-in forwards}
.ppb-pal.fx-squish .ppb-pal-fx{animation:ppb-squish .34s ease-out}
.ppb-pal.fx-tick .ppb-pal-fx{animation:ppb-tick .12s ease-out}
.ppb-pal.fx-puff .ppb-pal-fx{animation:ppb-puff .55s ease-out}
.ppb-pal.fx-nope .ppb-pal-fx{animation:ppb-nope .55s ease-out}
.ppb-pal.fx-pulse .ppb-pal-fx{animation:ppb-pulse .7s ease-in-out}
.ppb-pal.fx-sad .ppb-pal-fx{animation:ppb-shake .5s ease-in-out}
.ppb-pal.fx-flash .ppb-pal-fx,.ppb-mon.fx-flash .ppb-mon-in{animation:ppb-flash .35s ease-out}

.ppb-mon{position:absolute;left:0;top:0;width:var(--m);height:var(--m);z-index:1;--ly:2.4}
.ppb-mon-in,.ppb-mon-body{position:absolute;inset:0;display:block;transform-origin:50% 90%}
.ppb-mon-body{animation:ppb-bob 3.8s ease-in-out infinite;animation-delay:var(--d,0s)}
.ppb .pp-munch{animation:ppb-munch .26s ease-in-out infinite}
.ppb .pp-zz{animation:ppb-zz 2.4s ease-in-out infinite}
.ppb-mon.fx-no .ppb-mon-in{animation:ppb-shake .6s ease-in-out}
.ppb-mon.fx-no .pp-sign{animation:ppb-sign .5s ease-in-out 2}
.ppb-mon.fx-chomp .ppb-mon-in{animation:ppb-chomp .75s ease-out}
.ppb-mon.fx-chomp .pp-sign{animation:ppb-flip .45s ease-in-out}
.ppb-mon.fx-boop .ppb-mon-in{animation:ppb-squish .34s ease-out}
.ppb-mon.fx-cheer .ppb-mon-in{animation:ppb-cheer .55s ease-in-out 3}

.ppb .pp-dot{transform-box:fill-box;transform-origin:center}
.ppb .is-count .pp-dot{opacity:.25}
.ppb .is-count .pp-dot.is-lit{opacity:1}
.ppb .pp-dot.is-new{animation:ppb-lit .36s ease-out}
.ppb .is-shimmer .pp-dot.is-new{animation:ppb-lit .5s ease-out}
.ppb-pal.fx-nod .ppb-pal-fx{animation:ppb-nod .42s ease-in-out}
.ppb-mon.fx-nod .ppb-mon-in{animation:ppb-nod .42s ease-in-out}
.ppb-mon.fx-turn .pp-sign{animation:ppb-turn .3s ease-out}

.ppb-cloud{position:absolute;left:0;top:0;z-index:3}
.ppb-cloud::before{content:"";position:absolute;inset:-4px -2px}
.ppb-cloud-in,.ppb-cloud-body{position:absolute;inset:0;display:block;transform-origin:50% 60%}
.ppb-cloud-body{animation:ppb-call 3.4s ease-in-out infinite;filter:drop-shadow(0 4px 0 rgba(60,90,140,.16))}
.ppb-cloud.is-empty .ppb-cloud-body{animation:ppb-bob 5s ease-in-out infinite;filter:none}
.ppb-cloud.is-press .ppb-cloud-in{transform:scale(1.08,.88);transition:transform .1s}
.ppb-cloud.is-enter .ppb-cloud-in{animation:ppb-drift-in .95s cubic-bezier(.2,.8,.3,1)}
.ppb-cloud.is-hint .ppb-cloud-body{filter:drop-shadow(0 0 4px #fff) drop-shadow(0 0 11px #ffd23f)}
.ppb-cloud.is-hint .ppb-cloud-in{animation:ppb-wiggle .5s ease-in-out infinite}
.ppb-cloud.fx-squeeze .ppb-cloud-in{animation:ppb-squish .36s ease-out}
.ppb-cloud.fx-sad .ppb-cloud-in{animation:ppb-shake .5s ease-in-out}
.ppb .pp-drop{transform-box:fill-box;transform-origin:50% 0;animation:ppb-dangle 1.7s ease-in-out infinite}
.ppb .pp-drop+.pp-drop{animation-delay:-.8s}
.ppb .pp-yawn{transform-box:fill-box;transform-origin:center}
.ppb-cloud.is-enter .pp-yawn{animation:ppb-yawn 1.1s ease-in-out .35s}
.ppb-drop{position:absolute;left:0;top:0;z-index:30;pointer-events:none;transition:transform .32s cubic-bezier(.5,0,.9,.6)}
.ppb-pal.is-wait{visibility:hidden}
.ppb .ppb-cut-ok.is-hint{animation:ppb-pulse 1.4s ease-in-out infinite}

.ppb-dot{position:absolute;left:0;top:0;border-radius:50%;z-index:30;pointer-events:none;box-shadow:0 0 0 1.5px #fff;transition:transform .18s cubic-bezier(.4,0,.6,1)}
.ppb-spark{position:absolute;left:0;top:0;z-index:31;pointer-events:none;width:var(--z);height:var(--z);margin:calc(var(--z)/-2) 0 0 calc(var(--z)/-2);background:var(--k);border-radius:50%;animation:ppb-spark var(--t,.7s) ease-out forwards}
.ppb-spark.star{border-radius:0;clip-path:polygon(50% 0,62% 36%,100% 38%,70% 60%,80% 100%,50% 76%,20% 100%,30% 60%,0 38%,38% 36%)}
.ppb-ring{position:absolute;left:0;top:0;z-index:29;pointer-events:none;width:var(--z);height:var(--z);margin:calc(var(--z)/-2) 0 0 calc(var(--z)/-2);border-radius:50%;border:5px solid #ffe07a;animation:ppb-ring .6s ease-out forwards}
.ppb-hand{position:absolute;left:0;top:0;z-index:40;pointer-events:none;width:var(--hs);height:calc(var(--hs)*1.17);opacity:0;transition:transform .8s cubic-bezier(.45,0,.3,1),opacity .2s;filter:drop-shadow(0 3px 3px rgba(60,40,90,.35))}
.ppb-hand.no-tr{transition:opacity .2s}

.ppb-cut{position:absolute;inset:0;z-index:50;display:grid;place-items:center;background:radial-gradient(closest-side,rgba(255,255,255,.72) 50%,rgba(255,255,255,0) 100%);animation:ppb-fade .15s ease-out}
.ppb-cut-card{width:min(96%,460px);background:#fffaf0;border-radius:28px;padding:14px 10px 14px;box-shadow:0 7px 0 rgba(60,40,90,.2),0 14px 30px rgba(60,40,90,.25);display:flex;flex-direction:column;align-items:center;gap:12px;animation:ppb-in .25s cubic-bezier(.3,1.4,.5,1)}
.ppb-cut-card.is-short{display:grid;grid-template-columns:auto auto auto;justify-content:center;align-items:center;gap:8px 16px;padding:10px}
.ppb-cut-card.is-short .ppb-cut-btns{display:contents}
.ppb-cut-card.is-short .ppb-cut-no{grid-area:1/1}
.ppb-cut-card.is-short .ppb-cut-pair{grid-area:1/2}
.ppb-cut-card.is-short .ppb-cut-ok{grid-area:1/3}
.ppb-cut-card.is-short .ppb-cut-dots{grid-area:2/1/3/4;justify-self:center}
.ppb-cut-pair{display:flex;align-items:center;justify-content:center;gap:4px}
.ppb-cut-pal{display:block;width:var(--cp);height:var(--cp)}
.ppb-cut-pal.fx-pop{animation:ppb-pop .3s cubic-bezier(.3,1.3,.5,1)}
.ppb-cut-sc{display:block;width:calc(var(--cp)*.5);height:calc(var(--cp)*.5)}
.ppb-cut-dots{display:flex;flex-direction:column;gap:4px;padding:8px 10px;border-radius:20px;background:#f3e7cc;touch-action:none}
.ppb-cut-row{display:flex;justify-content:flex-start}
.ppb .ppb-cut-dot{width:var(--ds);height:calc(var(--ds)*1.45);display:grid;place-items:center;position:relative;transition:margin .12s}
.ppb-cut-dot i{display:block;width:78%;aspect-ratio:1;border-radius:50%;background:var(--k);box-shadow:inset 0 -3px 0 rgba(0,0,0,.14),0 0 0 2px #fff;transition:background .12s}
.ppb .ppb-cut-dot.is-edge{margin-right:calc(var(--ds)*.8)}
.ppb-cut-dot.is-edge::after{content:"";position:absolute;right:calc(var(--ds)*-.4 - 2px);top:-3px;bottom:-3px;border-left:4px dashed #43324f;opacity:.75}
.ppb-cut-btns{display:flex;gap:22px}
.ppb .ppb-cut-btn{width:64px;height:64px;border-radius:50%;display:grid;place-items:center;box-shadow:0 5px 0 rgba(60,40,90,.22);touch-action:manipulation}
.ppb .ppb-cut-btn:active{transform:translateY(3px);box-shadow:0 2px 0 rgba(60,40,90,.22)}
.ppb .ppb-cut-ok{background:#74d66f}
.ppb .ppb-cut-no{background:#ffb9b9}
.ppb-cut-btn svg{width:54%;height:54%}

@keyframes ppb-breathe{0%,100%{transform:none}50%{transform:scale(1.035,.965)}}
@keyframes ppb-blink{0%,94%,100%{transform:none}97%{transform:scaleY(.1)}}
@keyframes ppb-bounce{0%,100%{transform:translateY(-5%) scale(1.05,.97)}50%{transform:translateY(-15%) scale(.98,1.05)}}
@keyframes ppb-glow{0%,100%{transform:none}50%{transform:scale(1.09)}}
@keyframes ppb-wiggle{0%,100%{transform:rotate(-7deg)}50%{transform:rotate(7deg)}}
@keyframes ppb-cutw{0%,100%{transform:rotate(-3deg)}50%{transform:rotate(3deg)}}
@keyframes ppb-pop{0%{transform:scale(.8)}45%{transform:scale(1.26,1.2)}72%{transform:scale(.95,1.04)}100%{transform:none}}
@keyframes ppb-in{0%{transform:scale(0)}60%{transform:scale(1.14)}100%{transform:none}}
@keyframes ppb-out{to{transform:scale(0);opacity:0}}
@keyframes ppb-squish{0%{transform:none}35%{transform:scale(1.2,.8)}70%{transform:scale(.94,1.07)}100%{transform:none}}
@keyframes ppb-tick{0%{transform:scale(1.09,.93)}100%{transform:none}}
@keyframes ppb-puff{0%{transform:none}28%{transform:translate(calc(var(--bx,0)*.2px),calc(var(--by,0)*.2px)) scale(1.32)}58%{transform:translate(calc(var(--bx,0)*1px),calc(var(--by,0)*1px)) scale(1.06,.95)}100%{transform:none}}
@keyframes ppb-nope{0%{transform:none}32%{transform:translate(calc(var(--bx,0)*1px),calc(var(--by,0)*1px)) scale(1.2,.84)}55%{transform:translate(calc(var(--bx,0)*-.3px),calc(var(--by,0)*-.3px)) scale(.9,1.1)}78%{transform:translate(calc(var(--bx,0)*.12px),calc(var(--by,0)*.12px))}100%{transform:none}}
@keyframes ppb-pulse{0%,50%,100%{transform:none}25%,75%{transform:scale(1.13)}}
@keyframes ppb-flash{0%{filter:brightness(1.45)}100%{filter:none}}
@keyframes ppb-shake{0%,100%{transform:none}15%{transform:translateX(-7%) rotate(-6deg)}35%{transform:translateX(7%) rotate(6deg)}55%{transform:translateX(-5%) rotate(-4deg)}75%{transform:translateX(4%) rotate(3deg)}}
@keyframes ppb-sign{0%,100%{transform:none}50%{transform:scale(1.3)}}
@keyframes ppb-flip{0%{transform:scaleX(1)}45%{transform:scaleX(0)}100%{transform:scaleX(1)}}
@keyframes ppb-chomp{0%{transform:scale(1.14,.88)}25%{transform:scale(.94,1.08)}50%{transform:scale(1.07,.94)}75%{transform:scale(.98,1.03)}100%{transform:none}}
@keyframes ppb-munch{0%,100%{transform:none}50%{transform:scaleY(.5)}}
@keyframes ppb-bob{0%,100%{transform:none}50%{transform:translateY(-2%) scale(.99,1.015)}}
@keyframes ppb-cheer{0%,100%{transform:none}40%{transform:translateY(-11%) scale(.96,1.06)}}
@keyframes ppb-zz{0%,100%{opacity:.35;transform:translateY(2px)}50%{opacity:.9;transform:translateY(-2px)}}
@keyframes ppb-spark{0%{transform:translate(var(--x),var(--y)) scale(.3);opacity:1}70%{opacity:1}100%{transform:translate(calc(var(--x) + var(--dx)),calc(var(--y) + var(--dy))) scale(1) rotate(140deg);opacity:0}}
@keyframes ppb-ring{0%{transform:translate(var(--x),var(--y)) scale(.4);opacity:1}100%{transform:translate(var(--x),var(--y)) scale(1.9);opacity:0}}
@keyframes ppb-lit{0%{transform:scale(1)}40%{transform:scale(1.3)}100%{transform:scale(1)}}
@keyframes ppb-nod{0%,100%{transform:none}35%{transform:translateY(5%) scale(1.05,.93)}65%{transform:translateY(-3%) scale(.98,1.03)}}
@keyframes ppb-turn{0%{transform:scaleX(0)}100%{transform:scaleX(1)}}
@keyframes ppb-call{0%,56%,100%{transform:none}28%{transform:translateY(-5%)}64%{transform:translateY(-9%) rotate(-5deg)}72%{transform:translateY(0) rotate(5deg)}80%{transform:translateY(-6%) rotate(-3deg)}88%{transform:rotate(2deg)}}
@keyframes ppb-dangle{0%,100%{transform:scale(1)}50%{transform:translateY(9%) scale(1.04,1.14)}}
@keyframes ppb-drift-in{from{transform:translateX(-220%)}to{transform:none}}
@keyframes ppb-yawn{0%,100%{transform:none}35%,65%{transform:scale(1.7,2.6)}}
@keyframes ppb-fade{from{opacity:0}}
@keyframes ppb-glance{0%,18%,100%{transform:none}30%,52%{transform:translateX(var(--gx,3px))}64%,84%{transform:translateX(calc(var(--gx,3px)*-1))}}
@keyframes ppb-fret{0%,26%,100%{transform:none}34%{transform:rotate(-3deg)}42%{transform:rotate(3deg)}50%{transform:none}}

.ppb.is-rm .ppb-pal,.ppb.is-rm .ppb-pal-in,.ppb.is-rm .ppb-hand,.ppb.is-rm .ppb-pal-sh{transition-duration:.01s}
.ppb.is-rm .ppb-pal-body,.ppb.is-rm .ppb-mon-body,.ppb.is-rm .pp-eyes,.ppb.is-rm .pp-munch,.ppb.is-rm .pp-zz,.ppb.is-rm .ppb-cut,.ppb.is-rm .ppb-cut-card,.ppb.is-rm .ppb-pal.is-picked .ppb-pal-in,.ppb.is-rm .ppb-pal .ppb-pal-fx,.ppb.is-rm .ppb-mon .ppb-mon-in,.ppb.is-rm .pp-sign,.ppb.is-rm .ppb-stone,.ppb.is-rm .pp-glance,.ppb.is-rm .pp-dot,.ppb.is-rm .ppb-cloud-in,.ppb.is-rm .ppb-cloud-body,.ppb.is-rm .pp-drop,.ppb.is-rm .pp-yawn,.ppb.is-rm .ppb-cut-ok{animation:none!important}
.ppb.is-rm .pp-glance{transform:translateX(var(--gx,3px))}
.ppb.is-rm.is-stuck .ppb-mon[data-mood="worried"] .ppb-mon-in{animation:none}
.ppb.is-rm .ppb-pal.is-picked .ppb-pal-in{transform:translateY(-8%) scale(1.06)}
.ppb.is-rm .ppb-pal[class*="fx-"] .ppb-pal-fx,.ppb.is-rm .ppb-mon[class*="fx-"] .ppb-mon-in,.ppb.is-rm .ppb-cloud[class*="fx-"] .ppb-cloud-body{animation:ppb-flash .35s ease-out}
.ppb.is-rm .ppb-pal.fx-out .ppb-pal-fx{opacity:0}
`;
