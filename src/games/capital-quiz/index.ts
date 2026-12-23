import { feedbackButton } from '../_shared/feedback';
import { gameLang, setSiteLang, siteLangChosen } from '../../core/site-lang';
import type { GameController, GameModule } from '../../core/game-types';
import { COUNTRIES, REGION_COLORS, flagEmoji, type CountryEntry, type Difficulty, type Region, type ShapeEntry } from './data';
import { dailyKey, dailyRandom, playedToday, readDaily, recordDaily } from '../_shared/daily';
import { resultLine, shareResult, type ResultLine } from '../_shared/resultLine';
import { BLITZ_MS, BLITZ_PENALTY_MS, EXAM_PASS, JOURNEY, STOPS, SURVIVAL_LIVES, TYPE_LIMIT_MS, buildDailyRound, buildJourneyRound, continentOpen, isExam, matchCapital, nextEndless, nextStop, recordStop, stampCount } from './modes';
import progressAdapter from './progress-adapter';
import { ATLAS_KEY, JOURNEY_KEY, REVIEW_KEY, bestKey, readJourney } from './save';
import { SHAPE_VIEWBOX } from './shapes';
import { LANGS, capitalLabel, capitalName, countryLabel, countryName, isLang, regionName, t, type Key, type Lang } from './i18n';
import { BASE_POINTS, MODES, PLAYS, QuestionClock, ROUND_LENGTH, TIME_LIMIT_MS, answerOf, atlasTotal, buildMixRound, buildRound, cleanAtlas, isMode, isPlay, poolFor, pointsFor, timedBase, timedPointsFor, weigher, type Kind, type Mode, type Play, type Question } from './logic';

/** The challenge modes next to the classic rounds. Daily, Journey and Type are ten-question rounds; Blitz and Survival run until time or lives run out. */
type Challenge = 'daily' | 'journey' | 'blitz' | 'survival' | 'type';
const CHALLENGES: readonly Challenge[] = ['daily', 'journey', 'blitz', 'survival', 'type'];
const isChallenge = (c: unknown): c is Challenge => CHALLENGES.includes(c as Challenge);
type Run = { c: Challenge; region?: Region; stop?: number; day?: string };

/** `results[i]` is whether question i was answered correctly; null when unknown (saves from before results were kept). */
type Result = boolean | null;
type State = { mode: Play; round: Question[]; index: number; score: number; streak: number; correct: number; missed: string[]; results: Result[]; timeLost: number; fresh: number };
type Saved = { mode?: Play; round: Array<{ country: string; options: string[]; kind?: Mode }>; index: number; score: number; streak: number; correct: number; missed: string[]; results?: Result[]; timeLost?: number; fresh?: number };

const STYLE_ID = 'capital-quiz-style';
const CSS = `
.cq{--ok:#70F0C2;--bad:#FF6B7A;--ink:#F7F9FF;--muted:#A8B1C5;--line:#273149;width:min(100%,460px);max-width:100%;display:grid;gap:10px;color:var(--ink);touch-action:manipulation;min-width:0}
.cq *{box-sizing:border-box}
.cq-langbar{display:flex;justify-content:flex-end}
.cq-lang{display:inline-flex;border:1px solid #52617f;border-radius:12px;overflow:hidden}
.cq-lang button{min-width:48px;min-height:44px;padding:0 12px;border:0;background:#182039;color:var(--muted);font-weight:800;font-size:.9rem;touch-action:manipulation}
.cq-lang button+button{border-left:1px solid #52617f}
.cq-lang button[aria-pressed=true]{background:var(--ok);color:#071712}
.cq-lang button:focus-visible{outline:3px solid var(--ok);outline-offset:-3px}
.cq-body{display:grid;gap:10px;min-width:0}
.cq-hud{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:10px}
/* Clear the immersive exit button pinned to the top-left corner. */
.game-stage.is-immersive .cq-hud{padding-left:50px}
.cq-hud-q,.cq-hud-score{display:grid;line-height:1.05}
.cq-hud small{font-size:.66rem;text-transform:uppercase;letter-spacing:.12em;color:var(--muted)}
.cq-streak small{white-space:nowrap}
.cq-hud strong{font-size:1.3rem;font-variant-numeric:tabular-nums}
.cq-hud-score{justify-items:center}
.cq-hud-score strong{position:relative;font-size:1.55rem;color:var(--ink)}
.cq-hud-score.is-bump strong{color:var(--ok)}
.cq-streak{--tier:#52617f;display:grid;justify-items:center;min-width:4.6em;padding:4px 9px;border-radius:12px;border:1px solid color-mix(in srgb,var(--tier) 70%,transparent);background:color-mix(in srgb,var(--tier) 16%,#12192A);line-height:1.05;transition:background .25s,border-color .25s}
.cq-streak b{font-size:1.05rem;font-variant-numeric:tabular-nums;color:var(--ink)}
.cq-streak small{color:var(--tier)!important;font-weight:800;letter-spacing:.06em!important}
.cq-streak.t1{--tier:#FFDA74}.cq-streak.t2{--tier:#FFB06B}.cq-streak.t3{--tier:#FF8A5C}
.cq-streak.t4{--tier:#FF6BD5;box-shadow:0 0 14px color-mix(in srgb,#FF6BD5 45%,transparent)}
.cq-streak.is-reset{--tier:#8C97B0}
.cq-segs{display:grid;grid-template-columns:repeat(${ROUND_LENGTH},1fr);gap:4px}
.cq-segs i{height:7px;border-radius:99px;background:var(--line);transition:background .25s}
.cq-segs i.is-ok{background:var(--ok)}.cq-segs i.is-bad{background:var(--bad)}.cq-segs i.is-done{background:#52617f}
.cq-segs i.is-now{background:#F7F9FF80}
.cq-timer{--tc:#70F0C2;display:grid;grid-template-columns:auto 1fr 1fr;align-items:center;gap:12px;padding:6px 14px 6px 12px;border-radius:18px;border:1px solid color-mix(in srgb,var(--tc) 50%,var(--line));background:linear-gradient(100deg,color-mix(in srgb,var(--tc) 14%,#182039),#12192A 75%);transition:border-color .3s,background .3s}
.cq-timer.is-warn{--tc:#FFDA74}.cq-timer.is-low{--tc:#FF6B7A}.cq-timer.is-done{--tc:#8C97B0}
.cq-glass{width:40px;height:56px;display:block;filter:drop-shadow(0 3px 6px rgba(0,0,0,.4))}
.cq-glass .g-frame{fill:#ffffff10;stroke:#A8B1C5;stroke-width:2;stroke-linejoin:round}
.cq-glass .g-cap{stroke:#A8B1C5;stroke-width:3.5;stroke-linecap:round}
.cq-glass .g-sand{fill:var(--tc);transition:fill .3s}
.cq-glass .g-stream{stroke:var(--tc);stroke-width:1.6;stroke-linecap:round;transition:stroke .3s}
.cq-clock,.cq-worth{display:grid;line-height:1.05;min-width:0}
.cq-clock small,.cq-worth small{font-size:.64rem;text-transform:uppercase;letter-spacing:.12em;color:var(--muted);white-space:nowrap}
.cq-clock b{font-size:1.7rem;font-variant-numeric:tabular-nums;color:var(--tc);transition:color .3s;white-space:nowrap}
.cq-worth{justify-items:end;text-align:right}
.cq-worth b{font-size:1.55rem;font-variant-numeric:tabular-nums;color:var(--ink);white-space:nowrap}
.cq-timer.is-done .cq-worth b{color:var(--tc)}
.cq-card{--region:#59C9FF;position:relative;display:grid;justify-items:center;align-content:center;gap:6px;min-height:clamp(150px,30vh,200px);padding:26px 14px 14px;border-radius:20px;border:1px solid color-mix(in srgb,var(--region) 55%,var(--line));background:radial-gradient(circle at 50% 0,color-mix(in srgb,var(--region) 30%,#182039),#12192A 72%);text-align:center;overflow:hidden}
.cq-diff{position:absolute;top:9px;left:10px;padding:2px 8px;border-radius:99px;background:#090D18aa;color:#FFDA74;font-size:.68rem;font-weight:800;letter-spacing:.04em;white-space:nowrap}
.cq-diff span{color:var(--muted);font-weight:700}
.cq-flag{font-size:clamp(3.2rem,15vw,4.4rem);line-height:1.05}
.cq-flag.is-hero{font-size:clamp(4.6rem,24vw,6.4rem);filter:drop-shadow(0 6px 14px rgba(0,0,0,.45))}
.cq-card h2{margin:0;font-size:clamp(1.3rem,6vw,1.75rem);letter-spacing:-.02em;overflow-wrap:anywhere}
.cq-card p{margin:0;color:var(--muted);font-size:.9rem;overflow-wrap:anywhere}
.cq-card p.is-reveal{color:var(--ink);font-weight:800;font-size:1.02rem}
.cq-card p.is-reveal.is-ok{color:var(--ok)}
.cq-tag{position:absolute;top:9px;right:10px;padding:2px 8px;border-radius:99px;background:#090D18aa;color:#FFB06B;font-size:.68rem;font-weight:800;letter-spacing:.02em;white-space:nowrap}
.cq-tag.is-new{background:var(--ok);color:#071712}
.cq-chip{display:inline-block;padding:3px 10px;border-radius:99px;font-size:.7rem;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#071712;background:var(--region)}
.cq-globe{display:grid;place-items:center;width:clamp(120px,38vw,160px);aspect-ratio:1;border-radius:50%;background:radial-gradient(circle at 35% 30%,#22345a,#111a2e 70%);box-shadow:inset 0 0 0 1px #2c3a5c,0 8px 22px rgba(0,0,0,.35)}
.cq-shape{width:84%;height:84%;filter:drop-shadow(0 3px 6px rgba(0,0,0,.45))}
.cq-options{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.cq-option{position:relative;min-width:0;min-height:64px;padding:8px 10px;border:1px solid #52617f;border-radius:14px;background:#182039;color:var(--ink);font-weight:800;font-size:clamp(.92rem,4vw,1.05rem);line-height:1.15;overflow-wrap:anywhere;touch-action:manipulation;transition:background .15s,border-color .15s,transform .1s}
.cq-option:active:not(:disabled){background:#273149;transform:scale(.98)}
.cq-option:focus-visible,.cq-action:focus-visible,.cq-mode:focus-visible{outline:3px solid var(--ok);outline-offset:2px}
.cq-option.is-right{background:var(--ok);border-color:var(--ok);color:#071712}
.cq-option.is-wrong{background:var(--bad);border-color:var(--bad);color:#2a0a10}
.cq-option.is-right::after,.cq-option.is-wrong::after{position:absolute;top:5px;right:8px;font-size:.85rem;font-weight:900}
.cq-option.is-right::after{content:"✓"}.cq-option.is-wrong::after{content:"✕"}
.cq-option:disabled:not(.is-right):not(.is-wrong){opacity:.45}
.cq-option:disabled{cursor:default}
.cq-float{position:absolute;left:50%;top:0;transform:translate(-50%,-30%);padding:2px 9px;border-radius:99px;background:#071712;color:var(--ok);font-size:1rem;font-weight:900;pointer-events:none;white-space:nowrap;opacity:0;z-index:2}
.cq-feedback{display:grid;gap:2px;min-height:2.9em;margin:0;text-align:center;font-size:.95rem;color:var(--muted)}
.cq-feedback strong{font-weight:800}.cq-feedback small{font-size:.8rem;color:var(--muted)}
.cq-feedback.is-right strong{color:var(--ok)}.cq-feedback.is-wrong strong{color:#FF9BAA}
.cq-action{min-height:48px;padding:10px 22px;border:0;border-radius:12px;background:var(--ok);color:#071712;font-weight:900;touch-action:manipulation}
.cq-secondary{background:transparent;border:1px solid #52617f;color:var(--ink)}
.cq-next-slot{min-height:48px;display:grid;place-items:center}
.cq-menu{display:grid;gap:10px}
.cq-menu-head{display:grid;justify-items:center;gap:2px;text-align:center}
.cq-menu-head>span{font-size:2.4rem;line-height:1}
.cq-menu h2{margin:0;font-size:1.6rem;letter-spacing:-.02em}
.cq-menu-head p,.cq-rules{margin:0;color:var(--muted);font-size:.86rem;text-align:center}
.cq-rules{font-size:.78rem}
.cq-mode{--accent:#59C9FF;display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:14px;min-height:78px;padding:10px 14px;border:1px solid color-mix(in srgb,var(--accent) 40%,#52617f);border-radius:18px;background:linear-gradient(100deg,color-mix(in srgb,var(--accent) 18%,#182039),#182039 70%);color:var(--ink);text-align:left;touch-action:manipulation;min-width:0}
.cq-mode:active{transform:scale(.985)}
.cq-mode-icon{display:grid;place-items:center;width:52px;height:52px;border-radius:14px;background:color-mix(in srgb,var(--accent) 28%,#0f1628);font-size:1.8rem;line-height:1}
.cq-mode-text{display:grid;gap:2px;min-width:0}
.cq-mode strong{font-size:1.06rem}
.cq-mode-text>span{color:var(--muted);font-size:.82rem;overflow-wrap:anywhere}
.cq-atlas{display:grid;grid-template-columns:minmax(40px,1fr) auto;align-items:center;gap:8px;margin-top:3px}
.cq-atlas i{display:block;height:6px;border-radius:99px;background:#0f1628;overflow:hidden;box-shadow:inset 0 0 0 1px #ffffff14}
.cq-atlas i b{display:block;height:100%;border-radius:99px;background:var(--accent)}
.cq-atlas small{color:var(--muted);font-size:.74rem;font-variant-numeric:tabular-nums;white-space:nowrap}
.cq-how{color:var(--muted);font-size:.8rem;text-align:center}
.cq-how summary{display:inline-flex;align-items:center;min-height:40px;padding:0 12px;border-radius:10px;cursor:pointer;color:var(--ink);font-weight:700;font-size:.86rem}
.cq-how summary{list-style:none}.cq-how summary::-webkit-details-marker{display:none}.cq-how summary::after{content:"▾";margin-left:6px;color:var(--muted)}.cq-how[open] summary::after{content:"▴"}
.cq-how summary:focus-visible{outline:3px solid var(--ok);outline-offset:2px}
.cq-how p{margin:4px 0 0;line-height:1.4}
.cq-best{display:grid;justify-items:end;line-height:1.05}
.cq-best small{font-size:.62rem;text-transform:uppercase;letter-spacing:.12em;color:var(--muted)}
.cq-best b{font-size:1.05rem;font-variant-numeric:tabular-nums;color:var(--accent)}
.cq-best.is-new b{font-size:.8rem;color:var(--muted)}
.cq-result{display:grid;justify-items:center;gap:10px;padding:18px 14px;border-radius:20px;border:1px solid var(--line);background:radial-gradient(circle at 50% 0,#1d2a48,#12192A 70%);text-align:center;min-width:0}
.cq-result h2{margin:0;font-size:1.35rem;letter-spacing:-.02em}
.cq-result-mode{margin:-6px 0 0;color:var(--muted);font-size:.8rem;text-transform:uppercase;letter-spacing:.1em}
.cq-total{display:flex;align-items:baseline;gap:6px}
.cq-total strong{font-size:clamp(2.6rem,13vw,3.3rem);font-weight:900;color:var(--ok);line-height:1;font-variant-numeric:tabular-nums}
.cq-total small{color:var(--muted);font-size:.85rem}
.cq-vs{margin:0;padding:5px 12px;border-radius:99px;background:#273149;color:var(--ink);font-size:.85rem;font-weight:700}
.cq-vs.is-best{background:color-mix(in srgb,#FFDA74 22%,#182039);color:#FFDA74}
.cq-break{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;width:100%;margin:0}
.cq-break div:last-child:nth-child(odd){grid-column:1/-1}
.cq-break div{display:grid;align-content:space-between;gap:2px;min-width:0;padding:7px 4px;border-radius:12px;background:#182039;border:1px solid var(--line)}
.cq-break dt{font-size:.64rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);overflow-wrap:anywhere}
.cq-break dd{margin:0;font-size:1.15rem;font-weight:900;font-variant-numeric:tabular-nums}
.cq-recap{width:100%;display:grid;gap:4px;text-align:left}
.cq-recap p{margin:0;color:var(--muted);font-size:.78rem;text-transform:uppercase;letter-spacing:.1em}
.cq-missed{margin:0;padding:0;list-style:none;display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:4px;font-size:.88rem;color:var(--ink)}
.cq-missed.is-wide{grid-template-columns:repeat(auto-fill,minmax(230px,1fr))}
.cq-recap small{color:var(--muted);font-size:.78rem}
.cq-missed li{padding:3px 8px;border-left:3px solid var(--bad);background:#182039;border-radius:4px;overflow-wrap:anywhere}
.cq-perfect{margin:0;color:var(--ok);font-weight:700}
.cq-result-actions{display:flex;flex-wrap:wrap;gap:10px;justify-content:center}
.cq.is-motion .cq-glass .g-stream{stroke-dasharray:2 3;animation:cq-stream .5s linear infinite}
.cq.is-motion .cq-timer.is-low:not(.is-done){animation:cq-alarm .8s ease-in-out infinite}
.cq.is-motion .cq-card.pop{animation:cq-in .3s ease-out}
.cq.is-motion .cq-option.is-wrong{animation:cq-shake .3s ease}
.cq.is-motion .cq-option.is-right.is-picked{animation:cq-pop .3s ease}
.cq.is-motion .cq-option.is-right:not(.is-picked){animation:cq-glow .9s ease 2}
.cq.is-motion .cq-float{animation:cq-float 1s ease-out forwards}
.cq.is-motion .cq-tag.is-new.is-fresh{animation:cq-up .5s cubic-bezier(.3,1.6,.5,1)}
.cq.is-motion .cq-hud-score.is-bump strong{animation:cq-pop .35s ease}
.cq.is-motion .cq-streak.is-up{animation:cq-up .45s cubic-bezier(.3,1.6,.5,1)}
.cq.is-motion .cq-segs i.is-now{animation:cq-blink 1.4s ease-in-out infinite}
.cq.is-motion .cq-vs.is-best{animation:cq-pop .5s ease .6s both}
.cq:not(.is-motion) .cq-float{display:none}
.cq-section{margin:6px 0 -2px;color:var(--muted);font-size:.7rem;font-weight:800;text-transform:uppercase;letter-spacing:.14em}
.cq-featured{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px}
.cq-feature{--accent:#FFDA74;display:grid;grid-template-columns:auto minmax(0,1fr);align-items:start;gap:10px;min-height:110px;padding:12px;border:1px solid color-mix(in srgb,var(--accent) 55%,#52617f);border-radius:18px;background:linear-gradient(140deg,color-mix(in srgb,var(--accent) 22%,#182039),#121a2e);color:var(--ink);text-align:left;touch-action:manipulation;min-width:0}
.cq-feature.is-journey{--accent:#B18CFF}
.cq-feature .cq-mode-icon{width:44px;height:44px;font-size:1.5rem}
.cq-feature strong{font-size:1.02rem}
.cq-feature-meta{display:flex;flex-wrap:wrap;gap:4px 8px;margin-top:4px;font-size:.74rem}
.cq-feature-meta b{color:var(--accent)}
.cq-feature.is-daily:not(.is-done){box-shadow:0 0 0 2px color-mix(in srgb,#FFDA74 35%,transparent)}
.cq-fire{color:#FFB06B!important}
.cq-stamps{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin-top:5px}
.cq-stamps i{width:12px;height:12px;border-radius:50%;border:1.5px solid var(--region);opacity:.55}
.cq-stamps i.is-on{background:var(--region);opacity:1;box-shadow:0 0 6px var(--region)}
.cq-stamps small{margin-left:4px;color:var(--muted);font-size:.72rem;white-space:nowrap}
.cq-challenges{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.cq-chal{--accent:#FF8A5C;display:grid;justify-items:center;align-content:start;gap:3px;min-height:118px;padding:10px 6px;border:1px solid color-mix(in srgb,var(--accent) 45%,#52617f);border-radius:16px;background:linear-gradient(180deg,color-mix(in srgb,var(--accent) 18%,#182039),#121a2e);color:var(--ink);text-align:center;touch-action:manipulation;min-width:0}
.cq-chal>span{font-size:1.5rem;line-height:1.1}
.cq-chal strong{font-size:.9rem;line-height:1.15}
.cq-chal small{color:var(--muted);font-size:.68rem;line-height:1.25;overflow-wrap:anywhere}
.cq-chal b{margin-top:auto;color:var(--accent);font-size:.74rem;font-variant-numeric:tabular-nums}
.cq-feature:focus-visible,.cq-chal:focus-visible{outline:3px solid var(--ok);outline-offset:2px}
/* Arrow / controller navigation moves focus by script, which browsers do not always ring: show it explicitly. */
.cq.is-pad button:focus,.cq.is-pad input:focus{outline:3px solid var(--ok);outline-offset:2px}
.cq-feature:active,.cq-chal:active{transform:scale(.985)}
.cq-passport{display:grid;gap:10px}
.cq-route{margin:0;padding:0;list-style:none;display:grid;gap:8px;counter-reset:leg}
.cq-leg{--region:#59C9FF;display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:12px;min-height:72px;padding:8px 12px;border-radius:16px;border:1px solid color-mix(in srgb,var(--region) 45%,#273149);background:linear-gradient(100deg,color-mix(in srgb,var(--region) 16%,#182039),#12192A)}
.cq-leg.is-locked{opacity:.55;filter:saturate(.4)}
.cq-stamp{display:grid;place-items:center;width:50px;height:50px;border-radius:50%;border:2px dashed color-mix(in srgb,var(--region) 70%,transparent);font-size:1.6rem}
.cq-leg.is-stamped .cq-stamp{border-style:solid;background:color-mix(in srgb,var(--region) 28%,#0f1628);transform:rotate(-8deg);box-shadow:0 0 12px color-mix(in srgb,var(--region) 45%,transparent)}
.cq-leg-text{display:grid;gap:3px;min-width:0}
.cq-leg-text small{color:var(--muted);font-size:.74rem}
.cq-stops{display:flex;gap:5px}
.cq-stops i{width:22px;height:7px;border-radius:99px;background:#273149}
.cq-stops i.is-exam{width:30px}
.cq-stops i.is-on{background:var(--region)}
.cq-stops i.is-now{background:#F7F9FF80}
.cq-leg .cq-action{min-height:44px;padding:8px 12px;font-size:.84rem;white-space:nowrap}
.cq-leg-lock{max-width:8.5em;color:var(--muted);font-size:.72rem;text-align:right}
.cq-bigstamp{display:grid;place-items:center;width:112px;height:112px;border-radius:50%;border:4px double var(--region);color:var(--region);transform:rotate(-10deg);background:color-mix(in srgb,var(--region) 14%,transparent)}
.cq-bigstamp span{font-size:2.6rem;line-height:1}
.cq-bigstamp small{margin-top:-14px;font-size:.7rem;font-weight:900;letter-spacing:.12em;text-transform:uppercase}
.cq.is-motion .cq-bigstamp.is-fresh{animation:cq-stamp .55s cubic-bezier(.2,1.6,.4,1) .2s both}
@keyframes cq-stamp{0%{opacity:0;transform:scale(2.2) rotate(-25deg)}100%{opacity:1;transform:scale(1) rotate(-10deg)}}
.cq-share{display:grid;justify-items:center;gap:6px;width:100%}
.cq-share p{margin:0;font-size:.86rem}
.cq-share small{color:var(--muted)}
.cq-share-line{max-width:100%;padding:6px 10px;border-radius:10px;background:#0f1628;border:1px solid var(--line);font-size:.8rem!important;color:var(--ink);overflow-wrap:anywhere;user-select:all}
.cq-note{margin:0;color:var(--muted);font-size:.76rem}
.cq-type{display:grid;gap:8px}
.cq-type-input{width:100%;min-height:56px;padding:10px 14px;border:2px solid #52617f;border-radius:14px;background:#0f1628;color:var(--ink);font:inherit;font-size:1.2rem;font-weight:800;text-align:center}
.cq-type-input:focus{outline:none;border-color:var(--ok)}
.cq-type-input.is-right{border-color:var(--ok);color:var(--ok)}.cq-type-input.is-wrong{border-color:var(--bad);color:#FF9BAA}
.cq-type-actions{position:relative;display:grid;grid-template-columns:2fr 1fr;gap:8px}
.cq-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@media(max-width:380px){.cq-featured{grid-template-columns:1fr}.cq-feature{min-height:0}}
@keyframes cq-stream{to{stroke-dashoffset:-5}}
@keyframes cq-alarm{50%{box-shadow:0 0 0 3px color-mix(in srgb,#FF6B7A 40%,transparent)}}
@keyframes cq-pop{50%{transform:scale(1.06)}}
@keyframes cq-in{from{opacity:0;transform:translateY(8px)}}
@keyframes cq-shake{25%{transform:translateX(-5px)}75%{transform:translateX(5px)}}
@keyframes cq-glow{50%{box-shadow:0 0 0 4px color-mix(in srgb,#70F0C2 45%,transparent)}}
@keyframes cq-float{0%{opacity:0;transform:translate(-50%,-10%) scale(.8)}20%{opacity:1;transform:translate(-50%,-60%) scale(1.1)}70%{opacity:1}100%{opacity:0;transform:translate(-50%,-115%) scale(1)}}
@keyframes cq-up{0%{transform:scale(1)}40%{transform:scale(1.22) rotate(-3deg)}100%{transform:scale(1)}}
@keyframes cq-blink{50%{background:#F7F9FF30}}
@media(max-height:700px){.cq-glass{width:32px;height:44px}.cq-timer{padding-top:4px;padding-bottom:4px}.cq-clock b,.cq-worth b{font-size:1.35rem}.cq{gap:6px}.cq-body{gap:8px}.cq-card{min-height:136px;padding:24px 10px 10px}.cq-globe{width:112px}.cq-flag.is-hero{font-size:4.2rem}.cq-option{min-height:56px}.cq-mode{min-height:62px;padding-top:7px;padding-bottom:7px}.cq-mode-icon{width:42px;height:42px}.cq-menu{gap:8px}.cq-menu-head>span{font-size:1.9rem}.cq-result{gap:8px;padding:14px 12px}.cq-total strong{font-size:2.5rem}}
`;

const LANG_KEY = 'lang';
const fmt = (n: number) => n.toLocaleString('en-US');
const STARS: Record<Difficulty, string> = { 1: '★☆☆', 2: '★★☆', 3: '★★★' };
/** Streak tier 0..4: tier n means this answer earned +25×n bonus (tier 4 is the +100 cap). */
const tierOf = (streak: number) => Math.max(0, Math.min(4, streak - 1));

const game: GameModule = {
  meta: {
    slug: 'capital-quiz', title: 'Geo Quiz', category: 'puzzle', accent: '#59C9FF',
    description: 'Name capitals, flags and country outlines from every continent.',
    instructions: 'Pick a mode: capitals, flags, outlines or the mixed World tour, or a challenge: the Daily Ten (same ten for everyone, a streak that waits), the continent Journey with passport stamps, Blitz 60, Survival with three lives, and type-in capitals. Tap the right answer out of four; answer in a row for a streak bonus. Every country you get right joins your atlas, and missed ones come back sooner.',
    mechanic: 'Pick capitals, flags or outlines'
  },
  mount(host, services): GameController {
    if (!document.getElementById(STYLE_ID)) { const style = document.createElement('style'); style.id = STYLE_ID; style.textContent = CSS; document.head.append(style); }
    const motion = !services.isReducedMotion && typeof requestAnimationFrame === 'function';
    const storedLang = services.storage.get<unknown>(LANG_KEY, null);
    let lang: Lang = gameLang(storedLang);
    if (siteLangChosen() && storedLang !== null) services.storage.remove(LANG_KEY); // the site language has been chosen: an old in-game choice no longer counts
    const tr = (key: Key, params?: Record<string, string | number>) => t(lang, key, params);
    let mode: Play | null = null;
    let round: Question[] = [], index = 0, score = 0, streak = 0, correct = 0, missed: string[] = [], results: Result[] = [], timeLost = 0;
    /** Countries added to the atlas during the round on screen. */
    let newInAtlas = 0;
    /** Long-term progress: what has been answered right at least once, and what was missed and not yet put right (asked again sooner). */
    const atlas = cleanAtlas(services.storage.get<unknown>(ATLAS_KEY, null)), review = cleanAtlas(services.storage.get<unknown>(REVIEW_KEY, null));
    const saveAtlas = () => { services.storage.set(ATLAS_KEY, atlas); services.storage.set(REVIEW_KEY, review); };
    /** Atlas progress of a play: one kind, or all three together for the mixed round. */
    const atlasOf = (p: Play) => { const kinds = p === 'mix' ? MODES : [p]; return { n: kinds.reduce((sum, k) => sum + atlas[k].length, 0), total: kinds.reduce((sum, k) => sum + atlasTotal(k), 0) }; };
    let answered = false, paused = false, destroyed = false, timer: number | undefined, raf: number | undefined, tick: number | undefined;
    /** The countdown of the question on screen; a fresh full clock is made every time a question is shown, so a restored save restarts it. */
    let clock: QuestionClock | null = null;
    /** What the player just did on the question on screen, kept so a language switch can repaint the feedback. */
    let last: { picked: number; right: boolean; gained: number; lostStreak: number; left: number; fresh: boolean } | null = null;
    let view: 'menu' | 'question' | 'result' | 'journey' = 'menu';
    let resultInfo = { prior: 0, newBest: false };
    /** The challenge being played, or null for a classic round. Challenge rounds are not resumed after a reload. */
    let run: Run | null = null;
    /** Survival lives left; the Blitz clock is one QuestionClock shared by every question of the run. */
    let lives = 0, blitz: QuestionClock | null = null, over = false;
    const asked = new Set<string>();
    let journey = readJourney(services.storage);
    /** What the end of a challenge round produced (journey stamp, daily streak), for the result screen. */
    let outcome: { passed?: boolean; stamped?: boolean; streak?: number; share?: ResultLine } = {};
    /** Typed answer of the question on screen (type-in mode), kept for the feedback line. */
    let typedText = '', typedMatch: 'exact' | 'close' | null = null;
    const endless = () => run?.c === 'blitz' || run?.c === 'survival';
    /** The run is over: ten questions answered, or time / lives gone in an endless mode. */
    const done = () => (endless() ? over : index >= ROUND_LENGTH);
    const limitFor = (d: Difficulty) => (run?.c === 'type' ? TYPE_LIMIT_MS[d] : TIME_LIMIT_MS[d]);
    const lastDaily = (day: string) => { const raw = services.storage.get<{ day?: string; correct?: number } | null>('daily-ten-last', null); return raw?.day === day && typeof raw.correct === 'number' ? raw.correct : 0; };
    const bestKeyRun = (c: Challenge) => bestKey(c);

    const saved = restore(services.storage.get<Saved | null>('save', null));
    if (saved) ({ mode, round, index, score, streak, correct, missed, results, timeLost, fresh: newInAtlas } = saved);

    host.innerHTML = '<div class="cq" data-cq><div class="cq-langbar"><div class="cq-lang" role="group" data-langbar></div></div><div class="cq-body" data-body></div></div>';
    const root = host.firstElementChild as HTMLElement;
    root.classList.toggle('is-motion', motion);
    const el = <T extends HTMLElement>(sel: string) => root.querySelector(sel) as T;
    const body = el<HTMLElement>('[data-body]');
    const paintLangBar = () => {
      const bar = el<HTMLElement>('[data-langbar]');
      bar.setAttribute('aria-label', tr('lang.label'));
      bar.innerHTML = LANGS.map((l) => `<button type="button" data-lang="${l}" lang="${l}" aria-pressed="${l === lang}">${t(l, `lang.${l}`)}</button>`).join('');
    };

    const persist = () => services.storage.set<Saved | null>('save', !mode || run || index >= ROUND_LENGTH ? null : { mode, round: round.map((q) => ({ country: q.entry.country, options: q.options, ...(q.kind ? { kind: q.kind as Mode } : {}) })), index, score, streak, correct, missed, results, timeLost, fresh: newInAtlas });
    const clearTimer = () => { if (timer !== undefined) { clearTimeout(timer); timer = undefined; } };
    const stopTick = () => { if (tick !== undefined) { clearInterval(tick); tick = undefined; } };
    const stopRoll = () => { if (raf !== undefined) { cancelAnimationFrame(raf); raf = undefined; } };

    /** Count a number up from `from` to `to` inside `target`; instant when motion is off. */
    function roll(target: HTMLElement, from: number, to: number, ms: number) {
      stopRoll();
      if (!motion || from === to) { target.textContent = fmt(to); return; }
      const t0 = performance.now();
      const step = (now: number) => {
        const p = Math.min(1, (now - t0) / ms), eased = 1 - (1 - p) ** 3;
        target.textContent = fmt(Math.round(from + (to - from) * eased));
        raf = p < 1 ? requestAnimationFrame(step) : undefined;
      };
      raf = requestAnimationFrame(step);
    }

    const segs = () => Array.from({ length: ROUND_LENGTH }, (_, i) => {
      const r = results[i];
      return `<i class="${i < results.length ? (r === true ? 'is-ok' : r === false ? 'is-bad' : 'is-done') : i === index && !answered ? 'is-now' : ''}"></i>`;
    }).join('');
    const streakChip = (s: number, reset = false) => {
      const tier = tierOf(s);
      const label = reset ? tr('streak.fresh') : tier === 4 ? tr('streak.max') : tier > 0 ? tr('streak.bonus', { n: 25 * tier }) : tr('streak.none');
      return `<span class="cq-streak${reset ? ' is-reset' : tier ? ` t${tier}` : ''}" data-streak aria-label="${tr('streak.aria', { n: s })}"><b>${s >= 2 ? `🔥 ${s}` : s}</b><small>${label}</small></span>`;
    };
    const hearts = () => Array.from({ length: SURVIVAL_LIVES }, (_, i) => (i < lives ? '❤️' : '🤍')).join('');
    const qLabel = () => (run?.c === 'survival' ? tr('hud.lives') : run?.c === 'blitz' ? tr('hud.right') : tr('hud.question'));
    const qText = () => (run?.c === 'survival' ? hearts() : run?.c === 'blitz' ? String(correct) : `${answered ? index : Math.min(index + 1, ROUND_LENGTH)}/${ROUND_LENGTH}`);
    const hud = () => `<div data-hud><div class="cq-hud"><span class="cq-hud-q"><small>${qLabel()}</small><strong data-q>${qText()}</strong></span><span class="cq-hud-score" data-score-box><small>${tr('hud.score')}</small><strong data-score aria-label="${tr('hud.score')}">${fmt(score)}</strong></span>${streakChip(streak, view === 'question' && !!last && !last.right && last.lostStreak >= 2)}</div><div class="cq-segs" role="progressbar" aria-label="${tr('hud.progress')}" aria-valuemin="0" aria-valuemax="${ROUND_LENGTH}" aria-valuenow="${index}" data-segs${endless() ? ' hidden' : ''}>${segs()}</div></div>`;

    const MODE_ACCENT: Record<Play, string> = { capital: '#59C9FF', flag: '#FFB06B', shape: '#70F0C2', mix: '#FF8FDD' };
    const MODE_ICON: Record<Play, string> = { capital: '🏛️', flag: '🚩', shape: '🗺️', mix: '🧭' };
    const CH_ACCENT: Record<Challenge, string> = { daily: '#FFDA74', journey: '#B18CFF', blitz: '#FF8A5C', survival: '#FF6B7A', type: '#59C9FF' };
    const CH_ICON: Record<Challenge, string> = { daily: '📅', journey: '🛂', blitz: '⚡', survival: '❤️', type: '⌨️' };
    /** The kind of one question: its own in a mixed round, otherwise the round's mode. */
    const kindOf = (q: Question): Kind => q.kind ?? (mode as Mode);
    const optionLabel = (o: string, m: Kind) => (m === 'capital' ? capitalLabel(o, lang) : countryLabel(o, lang));
    /** The question on screen: after an answer `index` has already advanced. */
    const current = () => round[answered ? index - 1 : index];

    /** The clock runs only while an unanswered question is on screen and the game is neither paused nor destroyed. */
    function syncClock() {
      const now = performance.now();
      if (clock && view === 'question' && !answered && !paused && !destroyed) {
        clock.resume(now);
        if (tick === undefined) tick = window.setInterval(onTick, motion ? 100 : 250);
      } else { clock?.pause(now); stopTick(); }
    }
    function onTick() {
      if (!clock) return;
      clock.tick(performance.now());
      paintTimer();
      if (clock.expired) { if (run?.c === 'blitz') { over = true; answered = true; syncClock(); finish(); } else resolve(-1); }
    }
    const GLASS = '<svg class="cq-glass" viewBox="0 0 40 56" aria-hidden="true"><defs><clipPath id="cq-gt"><path d="M6 6H34L22 28H18Z"/></clipPath><clipPath id="cq-gb"><path d="M18 28H22L34 50H6Z"/></clipPath></defs><path d="M6 6H34L22 28L34 50H6L18 28Z" fill="#ffffff12"/><rect class="g-sand" data-sand-top x="0" width="40" clip-path="url(#cq-gt)"/><rect class="g-sand" data-sand-bot x="0" width="40" clip-path="url(#cq-gb)"/><line class="g-stream" data-stream x1="20" x2="20" y1="28"/><path class="g-frame" fill="none" d="M6 6H34L22 28L34 50H6L18 28Z"/><path class="g-cap" d="M4 4H36M4 52H36"/></svg>';
    const timerHtml = () => `<div class="cq-timer" role="timer" data-timer>${GLASS}<span class="cq-clock"><small data-clock-label></small><b data-clock></b></span><span class="cq-worth"><small data-worth-label></small><b data-worth></b></span></div>`;
    const setText = (sel: string, text: string) => { const n = el<HTMLElement>(sel); if (n.textContent !== text) n.textContent = text; };
    /** Draws the hourglass and the two numbers from the clock; the sand level and digits are live state, not decoration, so they stay with reduced motion. */
    function paintTimer() {
      const box = root.querySelector<HTMLElement>('[data-timer]');
      if (!box || !clock || !mode) return;
      const q = current(), d = q.entry.difficulty, rem = clock.remainingMs, frac = rem / clock.limitMs;
      const timedOut = answered && (run?.c === 'blitz' ? over : !!last && last.picked === -1);
      const worth = answered ? (last?.right ? last.gained : 0) : run?.c === 'blitz' ? pointsFor(d, streak + 1) : timedPointsFor(d, streak + 1, rem, limitFor(d));
      const cls = `cq-timer${answered ? ' is-done' : frac <= 0.25 ? ' is-low' : frac <= 0.5 ? ' is-warn' : ''}`;
      if (box.className !== cls) box.className = cls;
      const top = 22 * frac, bottom = 22 - top;
      const setRect = (sel: string, y: number, h: number) => { const r = root.querySelector<SVGElement>(sel) as SVGElement; r.setAttribute('y', y.toFixed(2)); r.setAttribute('height', h.toFixed(2)); };
      setRect('[data-sand-top]', 28 - top, top); setRect('[data-sand-bot]', 50 - bottom, bottom);
      const stream = root.querySelector<SVGElement>('[data-stream]') as SVGElement;
      stream.setAttribute('y2', (50 - bottom).toFixed(2)); stream.style.display = !answered && rem > 0 ? '' : 'none';
      const secs = answered ? (rem / 1000).toFixed(1) : String(Math.ceil(rem / 1000));
      setText('[data-clock-label]', tr(run?.c === 'blitz' ? 'timer.blitz' : 'timer.label'));
      setText('[data-clock]', timedOut ? tr('timer.expired') : tr('timer.secs', { n: secs }));
      setText('[data-worth-label]', tr(answered ? 'timer.earned' : 'timer.worth'));
      setText('[data-worth]', answered ? (worth ? `+${worth}` : '0') : `+${worth}`);
      const aria = tr('timer.aria', { n: Math.ceil(rem / 1000), pts: worth });
      if (box.getAttribute('aria-label') !== aria) box.setAttribute('aria-label', aria);
    }

    function showMenu() {
      clearTimer(); stopRoll(); answered = false; mode = null; run = null; last = null; view = 'menu'; persist(); syncClock();
      const day = readDaily(services.storage, 'ten'), today = dailyKey(), doneToday = playedToday(services.storage, 'ten', today);
      const dailyStatus = doneToday ? tr('daily.done', { score: fmt(day.scores[today] ?? 0), correct: lastDaily(today) }) : tr('daily.new');
      const stamps = stampCount(journey);
      const featured = `<div class="cq-featured">
        <button type="button" class="cq-feature is-daily${doneToday ? ' is-done' : ''}" data-challenge="daily"><span class="cq-mode-icon" aria-hidden="true">📅</span><span class="cq-mode-text"><strong>${tr('daily.name')}</strong><span>${tr('daily.blurb')}</span><span class="cq-feature-meta"><b>${dailyStatus}</b>${day.streak ? `<b class="cq-fire">${tr('daily.streak', { n: day.streak })}</b>` : ''}</span></span></button>
        <button type="button" class="cq-feature is-journey" data-challenge="journey"><span class="cq-mode-icon" aria-hidden="true">🛂</span><span class="cq-mode-text"><strong>${tr('journey.name')}</strong><span>${tr('journey.blurb')}</span><span class="cq-stamps" aria-label="${tr('journey.stamps', { n: stamps, total: JOURNEY.length })}">${JOURNEY.map((r) => `<i class="${(journey.cleared[r] ?? 0) >= STOPS ? 'is-on' : ''}" style="--region:${REGION_COLORS[r]}" title="${regionName(r, lang)}"></i>`).join('')}<small>${tr('journey.stamps', { n: stamps, total: JOURNEY.length })}</small></span></span></button>
      </div>`;
      const challenges = `<p class="cq-section">${tr('menu.challenges')}</p><div class="cq-challenges">${(['blitz', 'survival', 'type'] as const).map((c) => {
        const best = services.storage.get<number>(bestKeyRun(c), 0);
        return `<button type="button" class="cq-chal" data-challenge="${c}" style="--accent:${CH_ACCENT[c]}"><span aria-hidden="true">${CH_ICON[c]}</span><strong>${tr(`ch.${c}.name`)}</strong><small>${tr(`ch.${c}.blurb`)}</small><b>${best ? `${tr('menu.best')} ${fmt(best)}` : tr('menu.notYet')}</b></button>`;
      }).join('')}</div>`;
      body.innerHTML = `<div class="cq-menu"><div class="cq-menu-head"><span aria-hidden="true">🌍</span><h2>${tr('menu.title')}</h2><p>${tr('menu.sub')}</p></div>${featured}<p class="cq-section">${tr('menu.classic')}</p>${PLAYS.map((m) => {
        const best = services.storage.get<number>(bestKey(m), 0), { n, total } = atlasOf(m);
        return `<button type="button" class="cq-mode" data-mode="${m}" style="--accent:${MODE_ACCENT[m]}"><span class="cq-mode-icon" aria-hidden="true">${MODE_ICON[m]}</span><span class="cq-mode-text"><strong>${tr(`mode.${m}.name`)}</strong><span>${tr(`mode.${m}.blurb`)}</span><span class="cq-atlas" role="img" aria-label="${tr('atlas.aria', { n, total })}"><i><b style="width:${(100 * n / total).toFixed(1)}%"></b></i><small>${tr('atlas.count', { n, total })}</small></span></span><span class="cq-best${best ? '' : ' is-new'}"><small>${tr('menu.best')}</small><b>${best ? fmt(best) : tr('menu.notYet')}</b></span></button>`;
      }).join('')}${challenges}<details class="cq-how"><summary>${tr('menu.how')}</summary><p class="cq-rules">${tr('menu.rules', { a: BASE_POINTS[1], b: BASE_POINTS[2], c: BASE_POINTS[3] })}</p><p class="cq-rules">${tr('menu.timer', { a: TIME_LIMIT_MS[1] / 1000, b: TIME_LIMIT_MS[2] / 1000, c: TIME_LIMIT_MS[3] / 1000 })}</p></details></div>`;
    }

    function start(m: Play) {
      const weigh = weigher(atlas, review);
      clearTimer(); stopRoll(); run = null; mode = m; round = m === 'mix' ? buildMixRound(services.random, weigh) : buildRound(services.random, poolFor(m), m, COUNTRIES, weigh);
      index = 0; score = 0; streak = 0; correct = 0; missed = []; results = []; timeLost = 0; newInAtlas = 0; paused = false; last = null;
      services.reportScore(0); persist(); showQuestion();
      scrollIn();
    }
    function scrollIn() {
      // On a short desktop window the answers can sit below the fold; bring the whole question into view once per round.
      if (typeof root.scrollIntoView === 'function' && !host.classList.contains('is-immersive')) root.scrollIntoView({ block: 'nearest', behavior: motion ? 'smooth' : 'auto' });
    }

    function startChallenge(c: Challenge, region?: Region) {
      clearTimer(); stopRoll();
      if (c === 'journey' && (!region || !continentOpen(journey, region))) { showJourney(); return; }
      run = { c }; mode = 'mix'; over = false; asked.clear(); outcome = {};
      if (c === 'daily') { run.day = dailyKey(); round = buildDailyRound(dailyRandom('capital-quiz', run.day)); }
      else if (c === 'journey' && region) { run.region = region; run.stop = nextStop(journey, region); round = buildJourneyRound(services.random, region, run.stop); }
      else if (c === 'type') round = buildRound(services.random, COUNTRIES, 'capital', COUNTRIES, weigher(atlas, review)).map((q) => ({ ...q, kind: 'capital' as const }));
      else round = [nextEndless(services.random, 0, asked)];
      lives = c === 'survival' ? SURVIVAL_LIVES : 0;
      blitz = c === 'blitz' ? new QuestionClock(BLITZ_MS) : null;
      index = 0; score = 0; streak = 0; correct = 0; missed = []; results = []; timeLost = 0; newInAtlas = 0; paused = false; last = null;
      if (!endless()) services.reportScore(0);
      persist(); showQuestion(); scrollIn();
    }

    const STAMP_ICON: Record<Region, string> = { Europe: '🏰', 'North America': '🗽', 'South America': '🦙', Asia: '🏯', Africa: '🦁', Oceania: '🐨' };
    const stopName = (s: number) => tr(`journey.stop${Math.max(0, Math.min(STOPS - 1, s))}` as Key);
    /** The passport: six continents in order, each with two stops and an exam; a passed exam stamps it and opens the next. */
    function showJourney() {
      clearTimer(); stopRoll(); answered = false; mode = null; run = null; last = null; view = 'journey'; persist(); syncClock();
      body.innerHTML = `<div class="cq-passport"><div class="cq-menu-head"><span aria-hidden="true">🛂</span><h2>${tr('journey.title')}</h2><p>${tr('journey.sub', { pass: EXAM_PASS })}</p></div>
        <ol class="cq-route">${JOURNEY.map((r, i) => {
          const open = continentOpen(journey, r), cleared = journey.cleared[r] ?? 0, stamped = cleared >= STOPS, best = journey.bestExam[r];
          const dots = Array.from({ length: STOPS }, (_, s) => `<i class="${s < cleared ? 'is-on' : s === cleared && open ? 'is-now' : ''}${isExam(s) ? ' is-exam' : ''}" title="${stopName(s)}"></i>`).join('');
          const action = !open ? `<small class="cq-leg-lock">${tr('journey.locked', { name: regionName(JOURNEY[i - 1], lang) })}</small>` : `<button type="button" class="cq-action${stamped ? ' cq-secondary' : ''}" data-region="${r}">${stamped ? tr('journey.replay') : stopName(nextStop(journey, r))}</button>`;
          return `<li class="cq-leg${open ? '' : ' is-locked'}${stamped ? ' is-stamped' : ''}" style="--region:${REGION_COLORS[r]}"><span class="cq-stamp" aria-hidden="true">${stamped ? STAMP_ICON[r] : open ? '🧳' : '🔒'}</span><span class="cq-leg-text"><strong>${regionName(r, lang)}</strong><span class="cq-stops" aria-hidden="true">${dots}</span><small>${stamped ? `${tr('journey.stamped')} · ` : ''}${best !== undefined ? tr('journey.examBest', { n: best }) : ''}</small></span>${action}</li>`;
        }).join('')}</ol>
        <div class="cq-result-actions"><button type="button" class="cq-action cq-secondary" data-menu>${tr('journey.back')}</button></div></div>`;
    }

    function card(q: Question, m: Kind, pop: boolean) {
      const e = q.entry, pts = BASE_POINTS[e.difficulty], cls = `cq-card${pop ? ' pop' : ''}`;
      const retry = !answered && m !== 'border' && review[m].includes(e.iso) ? `<span class="cq-tag" data-tag>${tr('atlas.retry')}</span>` : '';
      const diff = `<span class="cq-diff" aria-label="${tr('diff.aria', { name: tr(`diff.${e.difficulty}`), pts })}">${STARS[e.difficulty]} <span>${tr('diff.pts', { pts })}</span></span>${retry}`;
      if (m === 'flag') return `<div class="${cls}" style="--region:${MODE_ACCENT.flag}">${diff}<span class="cq-flag is-hero" role="img" aria-label="${tr('card.flagAria')}">${flagEmoji(e.iso)}</span><p data-prompt>${tr('prompt.flag')}</p></div>`;
      if (m === 'shape') return `<div class="${cls}" style="--region:${MODE_ACCENT.shape}">${diff}<span class="cq-globe"><svg class="cq-shape" viewBox="0 0 ${SHAPE_VIEWBOX} ${SHAPE_VIEWBOX}" role="img" aria-label="${tr('card.shapeAria')}"><defs><linearGradient id="cq-land" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9BFFD9"/><stop offset="1" stop-color="#3FBF9A"/></linearGradient></defs><path d="${(e as ShapeEntry).path}" fill="url(#cq-land)" stroke="#071712" stroke-width="1" stroke-linejoin="round"/></svg></span><p data-prompt>${tr('prompt.shape')}</p></div>`;
      return `<div class="${cls}" style="--region:${REGION_COLORS[e.region]}">${diff}<span class="cq-flag" aria-hidden="true">${flagEmoji(e.iso)}</span><h2>${countryName(e, lang)}</h2><p data-prompt>${tr(m === 'border' ? 'prompt.border' : run?.c === 'type' ? 'prompt.type' : 'prompt.capital')}</p><span class="cq-chip">${regionName(e.region, lang)}</span></div>`;
    }

    /** Draws the current question; when it was already answered (language switch) the feedback is repainted without animation. */
    function showQuestion(pop = true) {
      clearTimer(); stopRoll(); view = 'question';
      if (pop) { answered = false; last = null; }
      const q = current(), m = kindOf(q);
      if (pop) { clock = run?.c === 'blitz' ? blitz : new QuestionClock(limitFor(q.entry.difficulty)); typedText = ''; typedMatch = null; }
      const typing = run?.c === 'type';
      const answers = typing
        ? `<form class="cq-type" data-type-form autocomplete="off"><label class="cq-sr" for="cq-type-in">${tr('type.label')}</label><input id="cq-type-in" class="cq-type-input" data-type-input type="text" autocomplete="off" autocorrect="off" autocapitalize="words" spellcheck="false" enterkeyhint="go" maxlength="60" placeholder="${tr('type.placeholder')}"><span class="cq-type-actions"><button type="submit" class="cq-action" data-type-check>${tr('type.check')}</button><button type="button" class="cq-action cq-secondary" data-pass>${tr('type.pass')}</button></span></form>`
        : `<div class="cq-options" role="group" aria-label="${tr(`mode.${m}.choices`)}">${q.options.map((o, i) => `<button type="button" class="cq-option" data-i="${i}">${optionLabel(o, m)}</button>`).join('')}</div>`;
      body.innerHTML = `${hud()}
        ${timerHtml()}
        ${card(q, m, pop)}
        ${answers}
        <p class="cq-feedback" data-fb aria-live="polite"></p><div class="cq-next-slot" data-next></div>`;
      const input = root.querySelector<HTMLInputElement>('[data-type-input]');
      if (input) { input.value = typedText; if (!answered && !paused) input.focus({ preventScroll: true }); }
      if (!pop && answered && last) paintAnswer(q, false);
      paintTimer(); syncClock();
    }

    /** Marks the options and writes prompt, feedback and the next button for the answer in `last`. */
    function paintAnswer(q: Question, fresh: boolean) {
      if (!last) return;
      const { picked, right, gained, lostStreak } = last, e = q.entry, m = kindOf(q);
      const buttons = [...root.querySelectorAll<HTMLButtonElement>('.cq-option, [data-type-form] button')];
      buttons.forEach((b) => { b.disabled = true; });
      const optionButtons = buttons.filter((b) => b.classList.contains('cq-option'));
      optionButtons[q.answerIndex]?.classList.add('is-right');
      if (picked >= 0) optionButtons[picked]?.classList.add('is-picked');
      const input = root.querySelector<HTMLInputElement>('[data-type-input]');
      if (input) { input.disabled = true; input.classList.add(right ? 'is-right' : 'is-wrong'); }
      const fb = el<HTMLElement>('[data-fb]'), prompt = el<HTMLElement>('[data-prompt]');
      const neighbour = m === 'border' ? countryLabel(q.options[q.answerIndex], lang) : '';
      prompt.className = `is-reveal${right ? ' is-ok' : ''}`;
      prompt.textContent = m === 'capital' ? tr('reveal.capital', { name: capitalName(e, lang) }) : m === 'border' ? tr('reveal.border', { a: neighbour, b: countryName(e, lang) }) : m === 'flag' ? countryName(e, lang) : `${flagEmoji(e.iso)} ${countryName(e, lang)}`;
      root.querySelector('[data-tag]')?.remove();
      if (last.fresh && m !== 'border') { const { n, total } = atlasOf(m); root.querySelector('.cq-card')?.insertAdjacentHTML('beforeend', `<span class="cq-tag is-new${fresh ? ' is-fresh' : ''}" data-tag>${tr('atlas.new', { n, total })}</span>`); }
      if (right) {
        const base = BASE_POINTS[e.difficulty], timed = run?.c === 'blitz' ? base : timedBase(e.difficulty, last.left, limitFor(e.difficulty)), bonus = gained - timed, left = (last.left / 1000).toFixed(1);
        const close = typedMatch === 'close' ? `<small>${tr('type.close', { name: capitalName(e, lang) })}</small>` : '';
        fb.className = 'cq-feedback is-right';
        fb.innerHTML = `<strong>${tr('fb.correct', { n: gained })}</strong>${close}${run?.c === 'blitz' ? '' : `<small>${bonus ? tr('fb.bonus', { base, timed, left, bonus, streak }) : tr('fb.plain', { diff: tr(`diff.${e.difficulty}`), base, timed, left })}</small>`}`;
        const anchor = optionButtons[picked] ?? root.querySelector<HTMLElement>('.cq-type-actions');
        if (fresh && anchor) { const float = document.createElement('span'); float.className = 'cq-float'; float.setAttribute('aria-hidden', 'true'); float.textContent = `+${gained}`; anchor.append(float); }
      } else {
        const timedOut = picked === -1, name = m === 'capital' ? capitalName(e, lang) : m === 'border' ? neighbour : countryName(e, lang);
        if (picked >= 0) optionButtons[picked]?.classList.add('is-wrong');
        fb.className = 'cq-feedback is-wrong';
        fb.innerHTML = `<strong>${tr(timedOut ? (m === 'capital' ? 'fb.timeoutCapital' : 'fb.timeoutCountry') : m === 'capital' ? 'fb.wrongCapital' : 'fb.wrongCountry', { name })}</strong><small>${run?.c === 'survival' ? tr('fb.lifeLost', { n: lives }) : run?.c === 'blitz' ? tr('fb.penalty') : lostStreak >= 2 ? tr('fb.lostRun', { n: lostStreak }) : typedText ? tr('type.yours', { text: escapeHtml(typedText) }) : tr(timedOut ? 'fb.timeoutHint' : 'fb.hint')}</small>`;
      }
      el<HTMLElement>('[data-next]').innerHTML = `<button type="button" class="cq-action" data-next-btn>${done() ? tr('btn.results') : tr('btn.next')}</button>`;
      // The typed answer's input is now disabled; keep the keyboard flow going (Enter = Next) by moving focus to Next.
      if (input && fresh) el<HTMLElement>('[data-next-btn]').focus({ preventScroll: true });
    }

    function answer(i: number) {
      if (answered || paused || destroyed || !mode || run?.c === 'type') return;
      if (i < 0 || i >= round[index].options.length) return;
      resolve(i);
    }
    /** Type-in: check the typed text, forgiving accents, spacing, common spellings and small typos. Empty text is a pass. */
    function answerTyped(text: string) {
      if (answered || paused || destroyed || run?.c !== 'type') return;
      const q = round[index];
      typedText = text.trim(); typedMatch = typedText ? matchCapital(typedText, q.entry) : null;
      resolve(typedMatch ? q.answerIndex : -2);
    }

    /** Settles the current question: option `i`, -1 when the clock ran out, -2 for a pass or wrong typed answer (misses that score nothing). */
    function resolve(i: number) {
      if (answered || paused || destroyed || !mode || !clock) return;
      const q = round[index];
      answered = true; syncClock(); // stops the clock with the time that was really left
      const left = i < 0 ? 0 : clock.remainingMs;
      const right = i >= 0 && i === q.answerIndex;
      const before = score, lostStreak = streak, e = q.entry, kind = kindOf(q);
      let gained = 0, fresh = false;
      if (right) {
        streak++; correct++;
        if (kind !== 'border') {
          if (!atlas[kind].includes(e.iso)) { atlas[kind].push(e.iso); fresh = true; newInAtlas++; }
          review[kind] = review[kind].filter((x) => x !== e.iso);
        }
        const limit = limitFor(e.difficulty);
        gained = run?.c === 'blitz' ? pointsFor(e.difficulty, streak) : timedPointsFor(e.difficulty, streak, left, limit);
        if (run?.c !== 'blitz') timeLost += BASE_POINTS[e.difficulty] - timedBase(e.difficulty, left, limit);
        score += gained;
        // A new streak tier gets the brighter "upgrade" cue; plain correct answers keep "success".
        services.sound.play(tierOf(streak) > tierOf(streak - 1) ? 'upgrade' : 'success');
      } else {
        streak = 0; missed.push(e.iso);
        if (kind !== 'border' && !review[kind].includes(e.iso)) review[kind].push(e.iso);
        if (run?.c === 'survival') { lives = Math.max(0, lives - 1); if (!lives) over = true; }
        if (run?.c === 'blitz' && blitz) { blitz.penalize(BLITZ_PENALTY_MS); if (blitz.expired) over = true; }
        services.sound.play('fail');
      }
      saveAtlas();
      last = { picked: i, right, gained, lostStreak, left, fresh };
      results.push(right);
      if (!endless()) services.reportScore(score);
      index++; persist();
      paintAnswer(q, true);
      paintTimer();
      updateHud(before, right, lostStreak);
      if (right || run?.c === 'blitz') scheduleNext(run?.c === 'blitz' ? (right ? 650 : 1100) : 1150);
    }

    /** Update the HUD in place so the score roll and streak animations can play. */
    function updateHud(before: number, right: boolean, lostStreak: number) {
      el<HTMLElement>('[data-q]').textContent = qText();
      const bar = el<HTMLElement>('[data-segs]'); bar.innerHTML = segs(); bar.setAttribute('aria-valuenow', String(index));
      const chip = el<HTMLElement>('[data-streak]');
      chip.outerHTML = streakChip(streak, !right && lostStreak >= 2);
      if (right) {
        const box = el<HTMLElement>('[data-score-box]');
        box.classList.remove('is-bump'); void box.offsetWidth; box.classList.add('is-bump');
        roll(el<HTMLElement>('[data-score]'), before, score, 650);
        if (tierOf(streak) > tierOf(streak - 1)) el<HTMLElement>('[data-streak]').classList.add('is-up');
      }
    }

    // Long enough for the score roll and +points float to land before the next card.
    let nextDelay = 1150;
    function scheduleNext(ms = nextDelay) { clearTimer(); nextDelay = ms; if (!paused) timer = window.setTimeout(next, ms); }
    function next() {
      clearTimer(); if (!answered || destroyed) return;
      if (done()) { finish(); return; }
      if (endless() && index >= round.length) round.push(nextEndless(services.random, index, asked));
      showQuestion();
    }

    /** A missed question is stored as its ISO code; anything else is a pre-i18n saved line shown as written. */
    const missedLine = (x: string) => {
      const e: CountryEntry | undefined = COUNTRIES.find((c) => c.iso === x);
      if (!e) return x;
      const q = round.find((r) => r.entry.iso === x), m = q ? kindOf(q) : mode === 'mix' || !mode ? 'capital' : mode;
      if (m === 'border' && q) return `${flagEmoji(e.iso)} ${countryName(e, lang)} ↔ ${countryLabel(q.options[q.answerIndex], lang)}`;
      return m === 'capital' ? `${flagEmoji(e.iso)} ${countryName(e, lang)} — ${capitalName(e, lang)}` : `${flagEmoji(e.iso)} ${countryName(e, lang)}`;
    };

    function finish() {
      stopRoll(); clearTimer();
      if (view !== 'question') return;
      if (run) { finishRun(run); return; }
      const m = mode as Play, prior = services.storage.get<number>(bestKey(m), 0), best = Math.max(prior, score);
      if (best !== prior) services.storage.set(bestKey(m), best);
      services.reportScore(score); services.reportComplete(1);
      resultInfo = { prior, newBest: score > prior };
      services.sound.play(resultInfo.newBest ? 'clear' : 'success');
      answered = true;
      showResult(true);
    }

    /** End of a challenge: record the journey stop, the daily streak or the mode's own best. Endless modes stay off the site-wide best (their scores are not on the ten-question scale). */
    function finishRun(r: Run) {
      let prior = 0, newBest = false;
      outcome = {};
      if (r.c === 'journey' && r.region) {
        const rec = recordStop(journey, r.region, r.stop ?? 0, correct);
        journey = rec.journey; services.storage.set(JOURNEY_KEY, journey);
        outcome = { passed: rec.passed, stamped: rec.stamped };
      } else {
        if (r.c === 'daily') {
          const day = r.day ?? dailyKey(), before = readDaily(services.storage, 'ten').scores[day];
          const rec = recordDaily(services.storage, score, 'ten', day);
          if (before === undefined || score >= before) services.storage.set('daily-ten-last', { day, correct });
          const grid = results.map((x) => (x ? '🟩' : '🟥')).join('');
          outcome = { streak: rec.streak, share: resultLine('capital-quiz', { score: `${correct}/10 ${grid} ${fmt(score)}`, day, streak: rec.streak, zh: lang === 'zh', good: correct >= 7 }) };
        }
        prior = services.storage.get<number>(bestKeyRun(r.c), 0); newBest = score > prior;
        if (newBest) services.storage.set(bestKeyRun(r.c), score);
      }
      if (!endless()) services.reportScore(score);
      services.reportComplete(1);
      resultInfo = { prior, newBest };
      services.sound.play(outcome.stamped || newBest ? 'clear' : outcome.passed === false ? 'fail' : 'success');
      answered = true;
      showResult(true);
    }

    function runHeadline(r: Run): string {
      if (r.c === 'blitz') return tr('result.timeUp');
      if (r.c === 'survival') return tr('result.outOfLives');
      if (r.c === 'journey' && r.region) {
        if (outcome.stamped) return stampCount(journey) === JOURNEY.length ? tr('result.allStamps') : tr('result.passed', { name: regionName(r.region, lang) });
        if (isExam(r.stop ?? 0)) return outcome.passed ? tr('result.examAgain') : tr('result.failed', { pass: EXAM_PASS });
        return tr('result.stopDone', { stop: stopName(r.stop ?? 0) });
      }
      return correct >= 9 ? tr('mode.mix.again') : correct >= 6 ? tr('result.mid') : tr('result.low');
    }
    /** Where "Continue" goes after a journey stop: the next stop here, or the next continent once this one is stamped. */
    function journeyNext(r: Run): Region | null {
      if (!r.region) return null;
      if ((journey.cleared[r.region] ?? 0) < STOPS) return r.region;
      const after = JOURNEY[JOURNEY.indexOf(r.region) + 1];
      return outcome.stamped && after && continentOpen(journey, after) ? after : null;
    }

    function showResult(fresh: boolean) {
      view = 'result';
      if (!mode) return;
      const m = mode as Play, { prior, newBest } = resultInfo;
      const known = results.every((r) => r !== null);
      syncClock();
      const base = results.reduce<number>((sum, r, i) => sum + (r ? BASE_POINTS[round[i].entry.difficulty] : 0), 0);
      let rowRun = 0, bestRun = 0;
      for (const r of results) { rowRun = r ? rowRun + 1 : 0; bestRun = Math.max(bestRun, rowRun); }
      const max = round.reduce((sum, q, i) => sum + pointsFor(q.entry.difficulty, i + 1), 0);
      const shortName = run ? (run.c === 'blitz' || run.c === 'survival' || run.c === 'type' ? tr(`ch.${run.c}.short`) : tr(`ch.${run.c}.name`)) : tr(`mode.${m}.short`);
      const vs = prior === 0 ? (score > 0 ? tr('vs.first', { mode: shortName, score: fmt(score) }) : tr('vs.none')) : newBest ? tr('vs.new', { gain: fmt(score - prior), prior: fmt(prior) }) : score === prior ? tr('vs.match', { prior: fmt(prior) }) : tr('vs.behind', { prior: fmt(prior), gap: fmt(prior - score) });
      const animate = fresh && motion;
      body.innerHTML = `${hud()}<div class="cq-result">
        <h2>${run ? runHeadline(run) : correct >= 9 ? tr(`mode.${m}.again`) : correct >= 6 ? tr('result.mid') : tr('result.low')}</h2>
        <p class="cq-result-mode">${run ? `${CH_ICON[run.c]} ${tr(`ch.${run.c}.name`)}${run.region ? ` · ${regionName(run.region, lang)} · ${stopName(run.stop ?? 0)}` : ''}` : `${MODE_ICON[m]} ${tr(`mode.${m}.name`)}`}</p>
        ${run?.c === 'journey' && run.region && (outcome.stamped || (isExam(run.stop ?? 0) && outcome.passed)) ? `<div class="cq-bigstamp${animate ? ' is-fresh' : ''}" style="--region:${REGION_COLORS[run.region]}" aria-hidden="true"><span>${STAMP_ICON[run.region]}</span><small>${regionName(run.region, lang)}</small></div>` : ''}
        <div class="cq-total"><strong data-total aria-label="${tr('result.totalAria', { n: score })}">${fmt(animate ? 0 : score)}</strong>${endless() ? '' : `<small>/ ${fmt(max)}</small>`}</div>
        ${run?.c === 'journey' ? '' : `<p class="cq-vs${newBest && score > 0 ? ' is-best' : ''}">${vs}</p>`}
        ${run?.c === 'daily' ? `<div class="cq-share"><p class="cq-fire">${tr('daily.streak', { n: outcome.streak ?? 1 })} · <small>${tr('daily.pause')}</small></p><p class="cq-share-line" data-share-line>${escapeHtml(outcome.share?.copy ?? '')}</p><button type="button" class="cq-action cq-secondary" data-share>📤 ${tr('share.btn')}</button></div>` : ''}
        ${endless() ? `<p class="cq-note">${tr('result.noBoard')}</p>` : ''}
        <dl class="cq-break">
          <div><dt>${tr('result.correct')}</dt><dd>${correct}/${endless() ? results.length : ROUND_LENGTH}</dd></div>
          <div><dt>${tr('result.bestStreak')}</dt><dd>${known ? `${bestRun >= 2 ? '🔥 ' : ''}${bestRun}` : '—'}</dd></div>
          <div><dt>${tr('result.base')}</dt><dd>${known ? fmt(base) : '—'}</dd></div>
          <div><dt>${tr('result.timeLoss')}</dt><dd>${known ? `−${fmt(timeLost)}` : '—'}</dd></div>
          <div><dt>${tr('result.bonus')}</dt><dd>${known ? `+${fmt(score - base + timeLost)}` : '—'}</dd></div>
          <div><dt>${tr('result.atlas')}</dt><dd>${newInAtlas ? '🌍 ' : ''}+${newInAtlas}</dd></div>
        </dl>
        ${missed.length ? `<div class="cq-recap"><p>${tr('result.recap')}</p><ul class="cq-missed${m === 'capital' || m === 'mix' ? ' is-wide' : ''}">${missed.map((x) => `<li>${missedLine(x)}</li>`).join('')}</ul><small>${tr('result.recapNote')}</small></div>` : `<p class="cq-perfect">${tr('result.perfect')}</p>`}
        <div class="cq-result-actions">${resultActions()}${feedbackButton(lang === 'zh', 'class="cq-action cq-secondary"')}</div></div>`;
      if (animate) roll(el<HTMLElement>('[data-total]'), 0, score, 900);
    }

    function resultActions(): string {
      const menu = `<button type="button" class="cq-action cq-secondary" data-menu>${tr('btn.menu')}</button>`;
      if (run?.c === 'journey') {
        const go = journeyNext(run);
        return `${go ? `<button type="button" class="cq-action" data-region="${go}">${tr('btn.continue')}</button>` : isExam(run.stop ?? 0) && !outcome.passed ? `<button type="button" class="cq-action" data-again>${tr('btn.again')}</button>` : ''}<button type="button" class="cq-action cq-secondary" data-passport>🛂 ${tr('btn.passport')}</button>`;
      }
      if (run?.c === 'daily') return menu;
      return `<button type="button" class="cq-action" data-again>${tr('btn.again')}</button>${menu}`;
    }

    async function share(button: HTMLElement) {
      if (!outcome.share) return;
      const result = await shareResult(outcome.share, services.track);
      if (result === 'shared') button.textContent = `✅ ${tr('share.shared')}`;
      else if (result === 'copied') button.textContent = `✅ ${tr('share.copied')}`;
      else if (result === 'failed') {
        const line = root.querySelector<HTMLElement>('[data-share-line]');
        if (line) { const range = document.createRange(); range.selectNodeContents(line); const sel = getSelection(); sel?.removeAllRanges(); sel?.addRange(range); }
        button.textContent = tr('share.manual');
      }
    }

    /** Switch language and repaint the current screen; round, score and streak are untouched. */
    function setLang(l: Lang) {
      if (l === lang) return;
      lang = l; services.storage.remove(LANG_KEY); setSiteLang(l, 'game'); paintLangBar();
      if (view === 'menu') showMenu();
      else if (view === 'journey') showJourney();
      else if (view === 'question') { const input = root.querySelector<HTMLInputElement>('[data-type-input]'); if (input && !answered) typedText = input.value; showQuestion(false); }
      else showResult(false);
    }

    /** Replays the current mode, or returns to the menu when none is chosen. */
    function restart() { paused = false; if (run) startChallenge(run.c, run.region); else if (mode) start(mode); else showMenu(); }

    root.addEventListener('pointerdown', () => root.classList.remove('is-pad'));
    root.addEventListener('click', (ev) => {
      const t = (ev.target as HTMLElement).closest<HTMLElement>('button'); if (!t) return;
      if (t.dataset.lang !== undefined && isLang(t.dataset.lang)) { setLang(t.dataset.lang); return; }
      if (paused) return;
      if (t.dataset.mode !== undefined && isPlay(t.dataset.mode)) { services.sound.play('tap'); start(t.dataset.mode); }
      else if (t.dataset.challenge !== undefined && isChallenge(t.dataset.challenge)) { services.sound.play('tap'); startChallenge(t.dataset.challenge); }
      else if (t.dataset.region !== undefined && (JOURNEY as readonly string[]).includes(t.dataset.region)) { services.sound.play('tap'); startChallenge('journey', t.dataset.region as Region); }
      else if (t.hasAttribute('data-passport')) showJourney();
      else if (t.hasAttribute('data-share')) void share(t);
      else if (t.hasAttribute('data-pass')) answerTyped('');
      else if (t.hasAttribute('data-menu')) showMenu();
      else if (t.dataset.i !== undefined) { services.sound.play('tap'); answer(Number(t.dataset.i)); }
      else if (t.hasAttribute('data-next-btn')) next();
      else if (t.hasAttribute('data-again')) restart();
    });
    root.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const input = root.querySelector<HTMLInputElement>('[data-type-input]');
      if (input && input.value.trim() && !paused) answerTyped(input.value);
    });
    // An Enter that confirms a pinyin / IME candidate must not submit the answer.
    root.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && (ev.isComposing || ev.keyCode === 229) && (ev.target as HTMLElement).tagName === 'INPUT') ev.preventDefault(); }, true);
    /** Everything the arrows can land on in the current view: buttons and the type-in box, in reading order. */
    const navigable = () => [...root.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)')].filter((item) => !item.closest('[hidden], details:not([open]) > :not(summary)'));
    /** Arrow keys (a controller's d-pad through the arcade bridge) walk focus to the nearest item in that direction. */
    function moveFocus(key: string) {
      const items = navigable();
      if (!items.length) return;
      root.classList.add('is-pad');
      const from = document.activeElement instanceof HTMLElement && items.includes(document.activeElement) ? document.activeElement : null;
      if (!from) { (items.find((item) => item.matches('.cq-feature, .cq-option, [data-type-input], [data-next-btn], [data-again], [data-region]')) ?? items[0]).focus({ preventScroll: true }); return; }
      const a = from.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2;
      const dx = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0, dy = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0;
      let best: HTMLElement | null = null, bestScore = Infinity;
      for (const item of items) {
        if (item === from) continue;
        const b = item.getBoundingClientRect(), bx = b.left + b.width / 2, by = b.top + b.height / 2, along = (bx - ax) * dx + (by - ay) * dy;
        if (along <= 4) continue;
        const across = Math.abs((bx - ax) * dy) + Math.abs((by - ay) * dx), score = along + across * 2;
        if (score < bestScore) { bestScore = score; best = item; }
      }
      // Nothing further that way: up/down wrap around the list so a long menu never dead-ends.
      if (!best && dy) best = dy > 0 ? items[0] : items[items.length - 1];
      if (!best) return;
      best.focus({ preventScroll: true });
      best.scrollIntoView?.({ block: 'nearest', behavior: motion ? 'smooth' : 'auto' });
    }
    const onKey = (ev: KeyboardEvent) => {
      if (paused || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if ((ev.target as HTMLElement | null)?.tagName === 'INPUT') return;
      if (ev.key.startsWith('Arrow')) { ev.preventDefault(); moveFocus(ev.key); return; }
      // M (a controller's Select) leaves any mode for the menu, so a controller is never stuck, type-in included.
      if (ev.key === 'm' || ev.key === 'M') { if (view !== 'menu') { ev.preventDefault(); services.sound.play('tap'); showMenu(); if (root.classList.contains('is-pad')) moveFocus('ArrowDown'); } return; }
      // A controller's confirm arrives on the stage, not on the focused button, so press that button for it.
      // A real Enter on a focused button already clicks it natively (its target is the button), so it is left alone.
      const focused = document.activeElement instanceof HTMLElement && root.contains(document.activeElement) ? document.activeElement : null;
      if (ev.key === 'Enter' && focused && ev.target !== focused && !(answered && view === 'question')) {
        ev.preventDefault();
        if (focused.tagName === 'BUTTON') (focused as HTMLButtonElement).click();
        else if (focused.matches('[data-type-input]')) root.querySelector<HTMLFormElement>('[data-type-form]')?.requestSubmit();
        return;
      }
      if (!mode) { if (view === 'menu' && /^[1-4]$/.test(ev.key)) start(PLAYS[Number(ev.key) - 1]); }
      else if (/^[1-4]$/.test(ev.key)) { answer(Number(ev.key) - 1); }
      else if ((ev.key === 'Enter' || ev.key === ' ') && answered && (ev.target as HTMLElement).tagName !== 'BUTTON') { ev.preventDefault(); if (root.querySelector('[data-again]')) restart(); else next(); }
    };
    host.addEventListener('keydown', onKey);

    paintLangBar();
    if (mode) showQuestion(); else showMenu();
    return {
      pause() { paused = true; clearTimer(); syncClock(); },
      resume() { paused = false; syncClock(); if (answered && view === 'question' && ((!done() && root.querySelector('.cq-feedback.is-right')) || run?.c === 'blitz')) scheduleNext(); },
      restart,
      destroy() { destroyed = true; syncClock(); clearTimer(); stopRoll(); host.removeEventListener('keydown', onKey); host.replaceChildren(); }
    };
  },
  progress: progressAdapter
};

/** Rebuild a saved round, rejecting anything inconsistent with the current question bank. */
function restore(s: Saved | null): State | null {
  const mode: Play = s && isPlay(s.mode) ? s.mode : 'capital'; // saves from before the modes existed are capital rounds
  if (!s || !Array.isArray(s.round) || s.round.length !== ROUND_LENGTH || !Number.isInteger(s.index) || s.index < 0 || s.index >= ROUND_LENGTH) return null;
  const round: Question[] = [];
  for (const r of s.round) {
    // A mixed round stores the kind of each question; any other round asks its own mode throughout.
    const kind = mode === 'mix' ? r.kind : mode;
    if (!isMode(kind)) return null;
    const entry = poolFor(kind).find((c) => c.country === r.country);
    if (!entry || !Array.isArray(r.options) || r.options.length !== 4 || new Set(r.options).size !== 4 || !r.options.includes(answerOf(entry, kind))) return null;
    round.push({ entry, options: r.options, answerIndex: r.options.indexOf(answerOf(entry, kind)), ...(mode === 'mix' ? { kind } : {}) });
  }
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
  const correct = num(s.correct);
  // Per-question results only drive the progress strip and result breakdown; older saves lack them, so mark those answers unknown.
  const results: Result[] = Array.isArray(s.results) && s.results.length === s.index && s.results.every((r) => typeof r === 'boolean') && s.results.filter(Boolean).length === correct
    ? s.results : Array.from({ length: s.index }, () => null);
  return { mode, round, index: s.index, score: num(s.score), streak: num(s.streak), correct, missed: Array.isArray(s.missed) ? s.missed.filter((m) => typeof m === 'string') : [], results, timeLost: num(s.timeLost), fresh: num(s.fresh) };
}

export { game };
export default game;

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}
