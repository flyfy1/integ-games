/** Frost Glide styles: aurora over a dark lake, glassy HUD chips, big touch targets, and a compact phone layout. */
export const STYLES = `
.fg{--ink:#e8f1ff;--dim:#8fa3c8;--cyan:#8fe9ff;--mint:#7df9d0;--gold:#ffd66b;--amber:#ffb347;--violet:#b58cff;--pink:#ff7eb6;
position:relative;isolation:isolate;width:100%;height:var(--fg-h,560px);overflow:hidden;border-radius:16px;color:var(--ink);
background:radial-gradient(110% 60% at 15% -10%,rgba(64,224,208,.22),transparent 62%),radial-gradient(90% 60% at 92% -5%,rgba(140,110,255,.24),transparent 60%),radial-gradient(90% 70% at 50% 115%,rgba(60,120,255,.18),transparent 60%),#060a18;
font-family:ui-rounded,"SF Pro Rounded",-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;user-select:none;-webkit-user-select:none;outline:none;touch-action:none;-webkit-tap-highlight-color:transparent}
.fg *{box-sizing:border-box}
.fg-canvas{position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none}
.fg button{font:inherit;color:inherit;cursor:pointer;touch-action:manipulation}
.fg-head{position:absolute;z-index:2;left:10px;right:10px;top:10px;display:flex;flex-direction:column;gap:6px;pointer-events:none}
.fg-top{display:flex;justify-content:space-between;align-items:flex-start;gap:10px}
.fg-title small{display:block;font-size:.72rem;letter-spacing:.08em;color:var(--dim)}
.fg-title strong{font-size:1.15rem;letter-spacing:.04em;background:linear-gradient(90deg,var(--cyan),var(--mint) 55%,var(--violet));-webkit-background-clip:text;background-clip:text;color:transparent}
.fg-count{display:flex;gap:6px;align-items:center;justify-content:flex-end;font-size:.85rem;font-variant-numeric:tabular-nums;white-space:nowrap}
.fg-count>span{padding:4px 10px;border-radius:999px;background:rgba(20,30,60,.7);border:1px solid rgba(160,200,255,.16)}
.fg-count b{color:var(--gold);font-size:1rem}
.fg-par{color:var(--dim)}
.fg-tip{display:flex;align-items:center;gap:8px;margin:0 auto;width:fit-content;max-width:100%;padding:5px 12px 5px 6px;border-radius:14px;background:rgba(20,30,60,.6);border:1px solid rgba(160,200,255,.12);color:var(--dim);font-size:.88rem;line-height:1.3}
.fg-tip svg{flex:none;border-radius:10px;background:rgba(120,160,255,.12)}
.fg-tip b{color:var(--ink);font-weight:600}
.fg-tip b.gem{color:var(--mint)}.fg-tip b.sw{color:var(--pink)}.fg-tip b.amber{color:var(--amber)}.fg-tip b.violet{color:var(--violet)}
.fg-banner{position:absolute;z-index:3;left:10px;right:10px;margin:0 auto;width:fit-content;bottom:84px;display:flex;align-items:center;gap:10px;padding:8px 10px 8px 14px;border-radius:12px;background:rgba(10,16,36,.94);border:1px solid rgba(160,200,255,.28);font-size:.9rem;box-shadow:0 8px 24px #0008;max-width:calc(100% - 20px)}
.fg-banner[hidden],.fg-card[hidden],.fg-tip[hidden]{display:none}
.fg-chip{border:1px solid rgba(160,200,255,.3);border-radius:10px;padding:7px 12px;background:rgba(120,160,255,.18);font-weight:700;white-space:nowrap}
.fg-bar{position:absolute;z-index:2;left:0;right:0;bottom:10px;display:flex;justify-content:center;gap:8px;padding:0 10px;pointer-events:none}
.fg-btn{pointer-events:auto;min-width:66px;min-height:52px;border:1px solid rgba(160,200,255,.2);border-radius:12px;background:rgba(40,56,104,.72);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;padding:4px 10px;transition:transform .08s,background .15s,border-color .15s}
.fg-btn span{font-size:1.2rem;line-height:1}
.fg-btn b{font-size:.72rem;font-weight:600;color:#c3d3f0}
.fg-btn:disabled{opacity:.4}
.fg-btn:hover:not(:disabled){background:rgba(70,96,170,.8);border-color:rgba(160,200,255,.4)}
.fg-btn:active:not(:disabled){transform:scale(.95)}
.fg-card{position:absolute;z-index:5;inset:0;display:grid;place-items:center;background:rgba(4,7,18,.66);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);padding:12px;animation:fg-fade .25s}
.fg-panel{width:min(420px,100%);max-height:100%;overflow:auto;border-radius:22px;background:linear-gradient(180deg,rgba(30,44,86,.97),rgba(14,20,44,.97));border:1px solid rgba(160,200,255,.22);padding:22px 20px 18px;text-align:center;box-shadow:0 30px 80px rgba(0,0,0,.6);touch-action:pan-y;animation:fg-pop .35s cubic-bezier(.2,1.4,.4,1)}
.fg-panel h2{margin:0 0 4px;font-size:1.5rem;letter-spacing:.06em}
.fg-kicker{margin:0 0 4px;color:var(--dim);font-size:.78rem;letter-spacing:.08em}
.fg-sub{margin:4px 0;color:var(--dim);font-size:.88rem;line-height:1.5}
.fg-result{margin:6px 0 2px;font-size:.95rem;color:#c3d3f0}
.fg-result b{color:var(--gold);font-size:1.1rem}
.fg-stars{font-size:2.6rem;letter-spacing:8px;margin:6px 0 2px;height:54px;line-height:54px}
.fg-stars span{display:inline-block;color:rgba(255,255,255,.13);transform:scale(.6)}
.fg-stars span.lit{color:var(--gold);text-shadow:0 0 18px rgba(255,214,107,.7);transform:none;animation:fg-star .5s cubic-bezier(.2,1.6,.4,1) both}
.fg-stars span.lit:nth-child(2){animation-delay:.18s}.fg-stars span.lit:nth-child(3){animation-delay:.36s}
.fg-row{display:flex;gap:8px;justify-content:center;margin-top:14px;flex-wrap:wrap}
.fg-btn2{min-height:46px;padding:9px 16px;border-radius:12px;border:1px solid rgba(160,200,255,.22);background:rgba(120,160,255,.12);font-weight:600}
.fg-btn2:hover{background:rgba(120,160,255,.22)}
.fg-btn2.primary{background:linear-gradient(135deg,#3fd6c0,#5b8cff);border-color:transparent;color:#04121f!important;font-weight:800;padding:9px 22px}
.fg-btn:focus-visible,.fg-btn2:focus-visible,.fg-level:focus-visible,.fg-chip:focus-visible,.fg-link:focus-visible{outline:3px solid var(--gold);outline-offset:2px}
.fg-menuhead{display:flex;align-items:center;justify-content:space-between;gap:10px;text-align:left}
.fg-menuhead h2{margin:0;font-size:1.3rem;background:linear-gradient(90deg,var(--cyan),var(--mint) 55%,var(--violet));-webkit-background-clip:text;background-clip:text;color:transparent}
.fg-menuhead .fg-kicker{margin:0}
.fg-tools{display:flex;gap:6px;flex:none}
.fg-panel.menu,.fg-panel.stats{width:min(680px,100%);display:flex;flex-direction:column;overflow:hidden;padding-bottom:12px}
.fg-menusub{flex:none;margin:6px 0 8px;text-align:left;font-size:.8rem;line-height:1.35}
.fg-scroll{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;touch-action:pan-y;-webkit-overflow-scrolling:touch;margin:0 -6px;padding:4px 6px;outline:none;scrollbar-width:thin;scrollbar-color:rgba(160,200,255,.3) transparent;border-top:1px solid rgba(160,200,255,.12);border-bottom:1px solid rgba(160,200,255,.12)}
.fg-chapter{margin:0 0 12px}
.fg-chapter:last-child{margin-bottom:2px}
.fg-chapter h3{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin:6px 0 6px;font-size:.95rem;font-weight:700;text-align:left}
.fg-chapter h3 small{color:var(--dim);font-size:.72rem;font-weight:600;letter-spacing:.06em;margin-right:4px}
.fg-chapter h3 i{flex:none;font-style:normal;font-size:.78rem;font-weight:600;color:var(--gold);font-variant-numeric:tabular-nums}
.fg-blurb{margin:-2px 0 7px;color:var(--dim);font-size:.78rem;line-height:1.35;text-align:left}
.fg-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(52px,1fr));gap:6px}
.fg-level{min-height:50px;padding:8px 0 5px;border-radius:12px;border:1px solid rgba(160,200,255,.2);background:rgba(120,160,255,.1);display:flex;flex-direction:column;align-items:center;gap:2px}
.fg-level b{font-size:.98rem;font-variant-numeric:tabular-nums}
.fg-level small{font-size:.62rem;letter-spacing:1px;color:var(--gold);height:12px;line-height:12px}
.fg-level.done{background:rgba(125,249,208,.1);border-color:rgba(125,249,208,.28)}
.fg-level.current{border-color:var(--mint);box-shadow:0 0 0 2px rgba(125,249,208,.25)}
.fg-level.locked{opacity:.42;cursor:not-allowed;background:rgba(20,30,60,.5);border-style:dashed}
.fg-level.locked small{color:var(--dim)}
.fg-foot{flex:none;display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:8px;min-height:32px;text-align:left}
.fg-note.warn{color:var(--gold);animation:fg-fade .3s}
.fg-link{flex:none;border:0;background:none;padding:8px 4px;color:var(--dim)!important;font-size:.76rem;text-decoration:underline;text-underline-offset:3px;border-radius:8px}
.fg-link:hover{color:var(--ink)!important}
.fg-table{width:100%;border-collapse:collapse;font-size:.8rem;font-variant-numeric:tabular-nums}
.fg-table th,.fg-table td{padding:6px 3px;text-align:right;white-space:nowrap;border-bottom:1px solid rgba(160,200,255,.08)}
.fg-table th:first-child{text-align:left}
.fg-table thead th{position:sticky;top:-4px;z-index:1;background:#17224a;color:var(--dim);font-size:.7rem;font-weight:600}
.fg-table tbody th{font-weight:700}
.fg-table td small{color:var(--dim);font-size:.9em}
.fg-table tr.idle td,.fg-table tr.idle th{color:rgba(143,163,200,.55)}
.fg-table tr.open td{color:var(--dim);font-style:italic}
.fg-table tr.done td:nth-child(3){color:var(--gold)}
.fg-keys{margin:0;color:var(--dim);font-size:.76rem}
.fg.is-immersive .fg-head{left:62px}
.fg.is-immersive .fg-panel.menu .fg-menuhead,.fg.is-immersive .fg-panel.stats .fg-menuhead{padding-left:40px}
.fg.compact .fg-title strong{font-size:1rem}
.fg.compact .fg-count{font-size:.78rem}
.fg.compact .fg-count>span{padding:3px 8px}
.fg.compact .fg-tip{font-size:.8rem;padding:4px 10px 4px 5px}
.fg.compact .fg-tip svg{width:32px;height:32px}
.fg.compact .fg-btn{min-width:62px}
.fg.compact .fg-panel{padding:18px 14px 14px}
.fg.compact .fg-panel.menu,.fg.compact .fg-panel.stats{padding:14px 12px 8px}
.fg.compact .fg-menuhead h2{font-size:1.15rem}
.fg.compact .fg-table{font-size:.74rem}
.fg.compact .fg-table th,.fg.compact .fg-table td{padding:6px 2px}
.fg-panel.milestone{position:relative;overflow:hidden;border-color:rgba(255,214,107,.45);box-shadow:0 30px 80px rgba(0,0,0,.6),0 0 60px rgba(255,214,107,.18)}
.fg-panel.milestone>*{position:relative}
.fg-badge{position:relative;width:86px;height:86px;margin:4px auto 10px;display:grid;place-items:center;border-radius:50%;background:radial-gradient(circle at 35% 30%,#e8fbff,#8fe9ff 45%,#3f7fd6);box-shadow:0 0 0 4px rgba(143,233,255,.22),0 0 34px rgba(143,233,255,.6);animation:fg-badge .7s cubic-bezier(.2,1.5,.4,1) both}
.fg-badge::before{content:'';position:absolute;inset:-22px;border-radius:50%;background:repeating-conic-gradient(rgba(255,255,255,.16) 0 10deg,transparent 10deg 30deg);-webkit-mask:radial-gradient(circle,transparent 50%,#000 52%,transparent 72%);mask:radial-gradient(circle,transparent 50%,#000 52%,transparent 72%);animation:fg-spin 9s linear infinite}
.fg-badge b{position:relative;font-size:2.3rem;font-weight:800;color:#0b2540;text-shadow:0 1px 0 rgba(255,255,255,.5)}
.fg-badge.gold{background:radial-gradient(circle at 35% 30%,#fff7d6,#ffd66b 45%,#e09a1f);box-shadow:0 0 0 4px rgba(255,214,107,.25),0 0 40px rgba(255,214,107,.7)}
.fg-badge.gold b{color:#4a2c00}
.fg-gold{color:var(--gold)!important;font-weight:600}
.fg-confetti{position:absolute!important;inset:0;pointer-events:none;overflow:hidden}
.fg-confetti i{position:absolute;top:-14px;width:7px;height:12px;border-radius:2px;opacity:.9;animation:fg-fall 3s linear infinite}
.fg-crest{font-style:normal;margin-left:6px;color:var(--cyan,#8fe9ff);text-shadow:0 0 8px rgba(143,233,255,.7)}
.fg-crest.gold{color:var(--gold);text-shadow:0 0 8px rgba(255,214,107,.8)}
@keyframes fg-badge{from{transform:scale(0) rotate(-30deg);opacity:0}}
@keyframes fg-spin{to{transform:rotate(360deg)}}
@keyframes fg-fall{from{transform:translateY(0) rotate(0)}to{transform:translateY(560px) rotate(540deg)}}
@keyframes fg-fade{from{opacity:0}}
@keyframes fg-pop{from{opacity:0;transform:scale(.85) translateY(12px)}}
@keyframes fg-star{from{transform:scale(0) rotate(-40deg)}to{transform:scale(1)}}
@media (prefers-reduced-motion:reduce){.fg *,.fg-card{transition:none!important;animation:none!important}}
`;
