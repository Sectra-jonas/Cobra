// DOM HUD overlay. The motifs come from the C64 original (cobra heads for lives, a burger for
// energy, the rubber-duck Quackometer, a big score) in a neon-noir frame. Screen zones:
//   top left    vitals: energy, Cold Blood, lives, dodge
//   top centre  objective tracker, replaced by the boss bar during the fight
//   top right   score and style rank (clear of the pause button on touch screens)
//   bottom      weapon, Quackometer and grenades; phones upright keep them in the top strip
// Sizes are in design units (--u) and positions in safe-area insets, both from ui/layout.js.
//
// Cost rules: update() compares before it writes, so a quiet frame touches no DOM; anything that
// moves often animates transform or opacity only; popups and damage numbers come from pools.
import { ICONS } from './ui/icons.js';
import { layout, reducedMotion, addStyle, textWidth } from './ui/layout.js';
import { input } from '../core/input.js';
import { settings } from '../core/settings.js';

const u = (n) => `calc(var(--u) * ${n})`;
const type = (n, min = 11) => `max(${min}px, ${u(n)})`;

const CSS = `
#hud { position: absolute; inset: 0; pointer-events: none; font-family: var(--font-display); color: var(--hud-fg); z-index: 5; transition: opacity .5s; line-height: 1; }
#hud.hidden { opacity: 0; visibility: hidden; transition: opacity .5s, visibility 0s .5s; }
#hud svg { display: block; width: 100%; height: 100%; }
/* a scene inside the level keeps only its titles; the pause menu gets a clear picture */
#hud.cine :is(.grp, .h-arrow, .h-toast, .h-note, .h-loc, .h-fx), #hud.cine::before { opacity: 0; }
#hud.paused { opacity: 0; transition: opacity .15s; }
#hud .grp { position: absolute; will-change: transform; transition: opacity .4s; }
#hud * { box-sizing: border-box; }
/* one soft gradient behind the top strip keeps it legible over neon and daylight alike */
#hud::before { content: ''; position: absolute; left: 0; right: 0; top: 0; height: calc(var(--in-top) + ${u(140)}); background: linear-gradient(180deg, rgba(3,5,12,.82), rgba(3,5,12,.6) 40%, rgba(3,5,12,.22) 75%, transparent); transition: opacity .4s; }
/* under a bright sky it would swallow the light: there it is thinner, and the small print gets dark edges instead */
#hud.day::before { height: calc(var(--in-top) + ${u(104)}); background: linear-gradient(180deg, rgba(3,5,12,.55), rgba(3,5,12,.34) 50%, rgba(3,5,12,.1) 80%, transparent); }
#hud.day :is(.h-hp, .h-hi, .h-rage, .h-chip, .h-minilives) { text-shadow: 0 1px 2px #000, 0 0 5px rgba(3,5,12,.9); }
#hud.day .h-hi, #hud.day .h-ragebox:not(.ready, .on) .h-rage { color: #e3eaf8; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

/* ---- vitals */
.h-vit { left: var(--in-left); top: var(--in-top); display: grid; grid-template-columns: ${u(50)} auto; column-gap: ${u(10)}; align-items: center; transform-origin: 0 0; }
.h-burger { position: relative; width: ${u(50)}; height: ${u(50)}; }
.h-burger > span { position: absolute; inset: 0; }
.h-burger .ghost { opacity: .22; filter: grayscale(1) brightness(1.4); }
.h-bars { display: grid; row-gap: ${u(5)}; justify-items: start; }
.h-line { display: flex; align-items: center; gap: ${u(8)}; }
.meter { position: relative; overflow: hidden; background: rgba(8,10,20,.8); box-shadow: 0 0 0 1px rgba(255,255,255,.22), 0 0 0 2px rgba(0,0,0,.55); transform: skewX(-18deg); border-radius: 1px; flex: none; }
.meter i { position: absolute; inset: 0; transform-origin: 0 50%; transform: scaleX(0); will-change: transform; }
.m-hp { width: ${u(212)}; height: ${u(16)}; }
.m-hp .trail { background: #ff5a4f; transition: transform .45s cubic-bezier(.4,0,.2,1) .4s; }
.m-hp .fill { background: linear-gradient(180deg, #ffe08a 0 18%, #ffb52b 30%, #ff8a1c); transition: transform .12s ease-out; }
.m-hp .cuts { transform: none; background: linear-gradient(90deg, transparent calc(25% - 1px), rgba(6,7,14,.7) 0 25%, transparent 0 calc(50% - 1px), rgba(6,7,14,.7) 0 50%, transparent 0 calc(75% - 1px), rgba(6,7,14,.7) 0 75%, transparent 0); will-change: auto; }
.m-hp .hitfx { transform: none; background: #fff; opacity: 0; }
.h-hp { font-size: ${type(30, 18)}; font-weight: 600; min-width: 1.45em; line-height: .8; font-variant-numeric: tabular-nums; text-shadow: 0 1px 3px #000; }
.h-low { position: absolute; left: 50%; bottom: -3px; display: none; font-size: ${type(16)}; letter-spacing: .08em; font-weight: 600; color: #fff; background: #c4142b; padding: .14em .5em 0; transform: translateX(-50%) skewX(-12deg); }
.h-vit.low .h-low { display: block; }
.h-vit.low .m-hp .fill { background: linear-gradient(180deg, #ff9a8a, #ff3b3b 40%, #c4142b); }
.h-vit.low .h-hp { color: #ff8f86; }
.h-vit.low .h-burger { animation: h-pulse 1s ease-in-out infinite; }
.m-rage { width: ${u(168)}; height: ${u(9)}; }
.m-rage .fill { background: linear-gradient(90deg, #1f7fd6, #48d6ff 70%, #e9fdff); transition: transform .15s linear; }
.m-rage .shine { width: 30%; background: linear-gradient(90deg, transparent, rgba(255,255,255,.95), transparent); transform: translateX(-110%); }
.h-rage { color: #9fc3d8; font-size: ${type(16)}; letter-spacing: .1em; display: flex; align-items: center; gap: .35em; white-space: nowrap; text-shadow: 0 1px 3px #000; }
.h-rage .ico { width: 1.15em; height: 1.15em; color: #5b7f95; margin-top: -.2em; }
.h-rage kbd { font: 600 .95em/1.2 var(--font-display); color: #04121c; background: #aeeeff; border: 0; border-radius: 2px; padding: .14em .5em .02em; min-width: 0; letter-spacing: 0; text-shadow: none; }
.h-rage kbd:empty { display: none; }
.h-ragebox.ready .h-rage, .h-ragebox.on .h-rage { color: #eafcff; }
.h-ragebox.ready .ico, .h-ragebox.on .ico { color: #7fe6ff; }
.h-ragebox.ready .meter { box-shadow: 0 0 0 1px #aeeeff, 0 0 ${u(12)} rgba(72,214,255,.75); }
.h-ragebox.ready .shine { animation: h-shine 1.5s ease-in-out infinite; }
.h-ragebox.ready .h-rage { animation: h-throb 1.5s ease-in-out infinite; }
.h-ragebox:not(.ready) kbd { display: none; }
.h-ragebox.on .fill { background: linear-gradient(90deg, #7fe6ff, #fff); }
.h-lives { display: flex; align-items: center; gap: ${u(3)}; }
.h-lives span { width: ${u(24)}; height: ${u(24)}; transition: opacity .3s, transform .3s; }
.h-lives span.lost { opacity: .25; transform: scale(.8); filter: grayscale(1); }
.h-lives span.off { display: none; }
.h-lives b { font-size: ${type(22, 13)}; font-weight: 600; text-shadow: 0 1px 3px #000; display: none; font-variant-numeric: tabular-nums; }
.h-lives.many b { display: block; } .h-lives.many span:nth-child(n+2) { display: none; }
.h-dash { width: ${u(20)}; height: ${u(20)}; color: #dfe9ff; margin-left: ${u(8)}; transition: opacity .15s; }
.h-dash.wait { opacity: .28; }

/* ---- objective tracker */
.h-obj { left: 50%; top: var(--in-top); transform: translateX(-50%); display: flex; align-items: center; gap: ${u(18)}; transition: opacity .3s; font-size: ${type(19)}; letter-spacing: .06em; white-space: nowrap; }
#hud.bossing .h-obj, #hud.bossing .h-note { opacity: 0; }
.h-chip { display: flex; align-items: center; gap: ${u(6)}; text-shadow: 0 1px 3px #000; }
.h-chip .ico { width: ${u(24)}; height: ${u(24)}; flex: none; position: relative; }
.h-chip b { font-weight: 600; font-variant-numeric: tabular-nums; }
.h-slots { display: flex; gap: ${u(4)}; }
.h-slots span { width: ${u(24)}; height: ${u(24)}; opacity: .34; filter: grayscale(1) brightness(1.5); transition: opacity .3s; }
.h-slots span.got { opacity: 1; filter: none; }
.h-ing .ico { color: #a98aa0; }
.h-ing .badge { position: absolute; inset: 0; display: grid; place-items: center; font-size: ${u(17)}; font-weight: 700; color: #0a0610; padding-top: .1em; letter-spacing: 0; text-shadow: none; }
.h-ing.need .ico { color: #ffb52b; } .h-ing.bad .ico { color: #ff5a5a; } .h-ing.on .ico { color: #ff7ab8; }
.h-kills .ico { color: #dfe5f4; }
.h-kbar { width: ${u(64)}; height: ${u(5)}; }
.h-kbar i { background: linear-gradient(90deg, #39d0ff, #b46bff); transition: transform .3s; }
.h-chip.done { color: #9dffa8; }
.h-chip.done .h-kbar { display: none; }
.h-tick { width: .85em; height: .85em; display: none; } .h-chip.done .h-tick { display: block; }
.h-note { position: absolute; left: 0; right: 0; top: calc(var(--in-top) + ${u(46)}); text-align: center; font-size: ${type(18, 12)}; letter-spacing: .14em; opacity: 0; transform: translateY(-8px); transition: opacity .25s, transform .25s; }
.h-note span { display: inline-block; padding: .3em 1.1em .16em; background: rgba(4,6,14,.82); border-bottom: 2px solid var(--neon-b); transform: skewX(-12deg); }
.h-note.on { opacity: 1; transform: none; }

/* ---- score and style */
.h-score { right: var(--in-right); top: var(--in-top); text-align: right; display: flex; flex-direction: column; align-items: flex-end; }
.ui-touch .h-score { right: calc(var(--in-right) + 64px); }
.h-digits { font-size: ${type(50, 24)}; line-height: .82; font-weight: 600; letter-spacing: .03em; font-variant-numeric: tabular-nums; color: #f3f7ff; background: linear-gradient(180deg, #fff 0 38%, #a9bce6 52%, #f3f7ff 60%, #cdd9f5); -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent; will-change: transform; transform-origin: 100% 50%; }
.h-hi { font-size: ${type(16)}; letter-spacing: .16em; color: #b9c3da; margin-top: .3em; text-shadow: 0 1px 3px #000; font-variant-numeric: tabular-nums; }
.h-combo { font-size: ${type(28, 14)}; font-weight: 600; color: #ff8ac4; text-shadow: 0 1px 3px #000; opacity: 0; transition: opacity .2s; letter-spacing: .04em; }
.h-combo.on { opacity: 1; }
.h-style { margin-top: ${u(8)}; opacity: 0; transition: opacity .3s; --c: #9dffa8; --c2: #1f9a45; }
.h-style.on { opacity: 1; }
.h-style.r2 { --c: #ffe14d; --c2: #ff9a1c; } .h-style.r3 { --c: #ff9ad0; --c2: #ff2f8e; } .h-style.r4 { --c: #ffffff; --c2: #ff2b3b; }
.h-word { filter: drop-shadow(0 1px 2px rgba(0,0,0,.9)); display: flex; align-items: baseline; justify-content: flex-end; gap: ${u(9)}; transform: skewX(-12deg); transform-origin: 100% 100%; will-change: transform; }
.h-word b { font-size: ${type(46, 17)}; line-height: .82; font-weight: 700; letter-spacing: .01em; color: var(--c); background: linear-gradient(180deg, #fff 0 12%, var(--c) 42%, var(--c2) 58%, var(--c) 92%); -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent; }
.h-word em { font-style: normal; font-size: ${type(28, 14)}; line-height: .9; font-weight: 600; color: #fff; text-shadow: 0 1px 3px #000; }
.h-decay { width: 100%; min-width: ${u(130)}; height: ${u(5)}; margin-top: ${u(4)}; margin-left: auto; }
.h-decay i { background: linear-gradient(90deg, var(--c2), var(--c)); transform-origin: 100% 50%; transition: transform .12s linear; }

/* ---- weapon */
.h-wpn { left: 50%; bottom: var(--in-bottom); transform: translateX(-50%); }
.h-wpn .plate { display: flex; align-items: center; gap: ${u(14)}; height: ${u(54)}; padding: 0 ${u(20)} 0 ${u(16)}; position: relative; }
.h-wpn .plate::before { content: ''; position: absolute; inset: 0; z-index: -1; transform: skewX(-12deg); background: linear-gradient(180deg, rgba(12,14,26,.86), rgba(5,6,12,.92)); box-shadow: 0 0 0 1px rgba(255,255,255,.12), 0 6px 20px rgba(0,0,0,.45); border-top: 2px solid var(--neon-a); border-radius: 2px; }
.h-wico { width: ${u(38)}; height: ${u(38)}; color: #fff; flex: none; }
.h-wbody { display: grid; row-gap: ${u(5)}; min-width: ${u(96)}; }
.h-wname { font-size: ${type(18)}; letter-spacing: .1em; white-space: nowrap; line-height: .8; padding-top: .12em; }
.h-rail { position: relative; width: ${u(150)}; height: ${u(10)}; }
.h-rail .meter { width: 100%; height: 100%; }
.h-rail .fill { background: linear-gradient(90deg, #ff9d1c, #ffe14d); transition: transform .15s linear; }
.h-duck { position: absolute; inset: 0; will-change: transform; transition: transform .15s linear; }
.h-duck span { position: absolute; left: 100%; top: 50%; width: ${u(28)}; height: ${u(28)}; margin: ${u(-19)} 0 0 ${u(-16)}; }
.h-wpn.fists .h-rail { display: none; }
.h-wpn.low .h-rail .fill { background: linear-gradient(90deg, #ff2b4a, #ff7a1a); }
.h-wpn.low .h-duck span { animation: h-wobble .5s ease-in-out infinite alternate; }
.h-wpn.low .h-wname { color: #ffb3a8; }
.h-nade { display: flex; align-items: center; gap: ${u(5)}; padding-left: ${u(14)}; border-left: 1px solid rgba(255,255,255,.18); font-size: ${type(28, 15)}; font-weight: 600; height: 60%; font-variant-numeric: tabular-nums; }
.h-nade .ico { width: ${u(24)}; height: ${u(24)}; color: #c7d68a; margin-top: -.1em; }
.h-nade.none { opacity: .45; }

/* ---- boss */
.h-boss { left: 50%; top: var(--in-top); width: min(${u(580)}, calc(100vw - 2 * var(--in-left) - ${u(760)})); transform: translateX(-50%); display: none; }
#hud.bossing .h-boss { display: block; }
.h-brow { display: flex; justify-content: space-between; align-items: center; margin-bottom: ${u(5)}; }
.h-boss .name { font-size: ${type(25, 13)}; letter-spacing: .16em; font-weight: 600; color: #ffb3b3; text-shadow: 0 0 12px rgba(255,40,60,.8), 0 1px 3px #000; white-space: nowrap; }
.h-pips { display: flex; gap: ${u(7)}; }
.h-pips i { width: ${u(11)}; height: ${u(11)}; transform: rotate(45deg); background: #ff3b4a; box-shadow: 0 0 0 1px rgba(0,0,0,.7), 0 0 8px rgba(255,59,74,.8); }
.h-pips i.gone { background: transparent; box-shadow: inset 0 0 0 1.5px rgba(255,255,255,.4); }
.h-boss .meter { height: ${u(14)}; width: 100%; }
.h-boss .trail { background: #ffd2b0; transition: transform .5s cubic-bezier(.4,0,.2,1) .45s; }
.h-boss .fill { background: linear-gradient(90deg, #7a0010, #e01530 60%, #ff6a6a); transition: transform .12s ease-out; }
.h-boss .mark { inset: 0 auto; width: 2px; transform: none; background: rgba(4,4,10,.85); will-change: auto; }

/* ---- messages */
.h-banner { position: absolute; left: 0; right: 0; top: 14%; text-align: center; opacity: 0; transform: scale(1.08); transition: opacity .3s, transform .35s cubic-bezier(.2,.9,.3,1); }
.h-banner::before { content: ''; position: absolute; z-index: -1; left: 50%; top: 50%; width: min(${u(1100)}, 100vw); height: 190%; transform: translate(-50%, -50%); background: radial-gradient(closest-side, rgba(3,4,10,.72), rgba(3,4,10,.42) 55%, transparent); }
.h-banner.on { opacity: 1; transform: none; }
.h-banner .t { font-size: ${type(76, 26)}; line-height: .86; font-weight: 700; letter-spacing: .03em; white-space: nowrap; color: #fff; background: linear-gradient(180deg, #fff 0 34%, #ff9fcf 50%, #ff5aa9 58%, #ffe9f4 82%); -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent; padding-top: .08em; }
.h-banner .s { font-size: ${type(24, 13)}; line-height: 1.12; letter-spacing: .12em; color: #cfeeff; text-shadow: 0 1px 4px #000, 0 0 10px rgba(0,0,0,.8); margin: .35em auto 0; padding-inline: 12px; text-wrap: balance; }
.h-banner .s:empty { display: none; }
.h-toast { position: absolute; left: 50%; bottom: calc(var(--in-bottom) + ${u(74)}); transform: translate(-50%, 10px); max-width: calc(100vw - 32px); text-align: center; font-size: ${type(23, 13)}; line-height: 1.1; letter-spacing: .1em; color: #fff; opacity: 0; transition: opacity .25s, transform .25s; background: rgba(4,6,14,.74); padding: .36em 1em .2em; border-left: 3px solid var(--neon-b); text-wrap: balance; }
.h-toast.on { opacity: 1; transform: translate(-50%, 0); }
.h-toast.tip { line-height: 1.5; padding: .22em .9em .1em; }
.h-toast span { display: inline-block; }
.h-toast kbd { font-size: .92em; margin: 0 .16em; padding: .22em .5em .02em; letter-spacing: .04em; }
.h-loc { position: absolute; left: calc(var(--in-left) + ${u(8)}); bottom: calc(var(--in-bottom) + ${u(86)}); font-family: var(--font-type); font-size: ${type(21, 13)}; line-height: 1.25; letter-spacing: .1em; color: #f6f1e6; text-shadow: 0 1px 2px #000, 0 0 10px #000, 0 0 16px #000; opacity: 0; transition: opacity .6s; white-space: nowrap; }
.h-loc.on { opacity: 1; }
.h-loc small { display: block; font-size: .72em; letter-spacing: .2em; color: #ff9a9a; margin-top: .3em; min-height: 1.2em; }
.h-fx { position: absolute; inset: 0; overflow: hidden; }
.pop { position: absolute; left: 0; top: 0; }
.pop b { position: absolute; white-space: nowrap; font-weight: 600; font-size: ${type(27, 16)}; color: #fff; opacity: 0; text-shadow: 0 0 6px rgba(255,60,160,.9), 0 2px 0 #000, 0 0 3px #000; }
.pop.neg b { color: #ff9a9a; text-shadow: 0 2px 0 #000, 0 0 3px #000; }
.pop.dmg b { font-size: ${type(23, 14)}; color: #ffe9b8; text-shadow: 0 2px 0 #000, 0 0 3px #000; }
.pop.dmg.crit b { font-size: ${type(34, 19)}; color: #ffd21f; }

/* ---- off-screen pointers */
.h-arrow { position: absolute; left: 0; top: 0; width: 0; height: 0; display: none; will-change: transform; transition: opacity .2s; --c: #ff8ac4; --s: max(1px, var(--u)); }
.h-arrow.on { display: block; }
#hud:has(.h-banner.on) .h-arrow { opacity: 0; } /* a title has the picture to itself */
.h-arrow b { position: absolute; left: calc(var(--s) * -18); top: calc(var(--s) * -18); width: calc(var(--s) * 36); height: calc(var(--s) * 36); box-sizing: border-box; display: grid; place-items: center; padding: 6px; color: var(--c); background: rgba(4,6,14,.82); border: 2px solid var(--c); border-radius: 50%; animation: h-pulse 1.1s ease-in-out infinite; }
.h-arrow i { position: absolute; left: 0; top: 0; margin: calc(var(--s) * -8) 0 0 calc(var(--s) * -6); border: calc(var(--s) * 8) solid transparent; border-right: 0; border-left: calc(var(--s) * 12) solid var(--c); will-change: transform; }
.h-arrow.exit { --c: #7dff8a; } .h-arrow.burger { --c: #ffb347; }

@keyframes h-throb { 50% { opacity: .55; } }
@keyframes h-shine { 0% { transform: translateX(-110%); } 60%, 100% { transform: translateX(360%); } }
@keyframes h-pulse { 50% { transform: scale(1.14); } }
@keyframes h-wobble { from { transform: rotate(-14deg); } to { transform: rotate(14deg); } }

/* ---- phone on its side: one 64 px strip on top and a chip between the thumbs */
[data-layout=land] .h-vit { grid-template-columns: ${u(42)} auto; column-gap: ${u(8)}; }
[data-layout=land] .h-burger { width: ${u(42)}; height: ${u(42)}; }
[data-layout=land] .m-hp { width: ${u(128)}; height: ${u(13)}; }
[data-layout=land] .h-hp { font-size: ${type(24, 18)}; }
[data-layout=land] .m-rage { width: ${u(92)}; height: ${u(8)}; }
[data-layout=land] .h-note { top: 66px; }
[data-layout=land] .h-obj { font-size: ${type(18, 13)}; gap: ${u(14)}; }
[data-layout=land] .h-digits { font-size: ${type(32, 24)}; }
[data-layout=land] .h-word b { font-size: ${type(23, 17)}; } [data-layout=land] .h-word em { font-size: ${type(20, 14)}; }
[data-layout=land] .h-style { margin-top: ${u(5)}; } [data-layout=land] .h-decay { margin-top: 2px; height: 3px; min-width: ${u(96)}; }
[data-layout=land] .h-wpn .plate { height: 38px; padding: 0 12px 0 10px; gap: ${u(9)}; }
[data-layout=land] .h-wico { width: ${u(28)}; height: ${u(28)}; }
[data-layout=land] .h-wbody { min-width: 0; row-gap: 5px; } [data-layout=land] .h-rail { width: ${u(70)}; height: 6px; }
[data-layout=land] .h-duck span { width: 20px; height: 20px; margin: -13px 0 0 -11px; }
[data-layout=land] .h-nade { padding-left: ${u(9)}; font-size: ${type(22, 15)}; } [data-layout=land] .h-nade .ico { width: ${u(20)}; height: ${u(20)}; }
[data-layout=land] .h-boss { left: calc(var(--in-left) + ${u(260)}); right: calc(var(--in-right) + 64px + ${u(136)}); width: auto; max-width: 400px; margin-inline: auto; transform: none; } [data-layout=land] .h-boss .meter { height: ${u(11)}; }
[data-layout=land] .h-boss .name { font-size: ${type(19, 13)}; letter-spacing: .1em; }
[data-layout=land] .h-banner { top: 74px; } [data-layout=land] .h-banner .t { font-size: ${type(46, 30)}; } [data-layout=land] .h-banner .s { font-size: ${type(17, 13)}; letter-spacing: .08em; }
[data-layout=land] .h-toast { bottom: calc(var(--in-bottom) + 48px); font-size: ${type(17, 13)}; max-width: min(320px, 38vw); }
[data-layout=land] .h-loc, [data-layout=port] .h-loc { left: 0; right: 0; bottom: auto; text-align: center; font-size: 14px; }
[data-layout=land] .h-loc { top: 78px; }
:is([data-layout=land], [data-layout=port]) .h-loc::before { content: ''; position: absolute; z-index: -1; left: 50%; top: 50%; width: min(400px, 100vw); height: 210%; transform: translate(-50%, -50%); background: radial-gradient(closest-side, rgba(3,4,10,.66), rgba(3,4,10,.4) 55%, transparent); }
:is([data-layout=land], [data-layout=port]) .h-loc small { font-size: max(12px, .8em); letter-spacing: .14em; color: #ffc4c4; text-shadow: 0 1px 2px #000, 0 0 3px #000, 0 0 10px #000, 0 0 16px #000; }
/* ---- phone upright: everything in the top strip, the lower screen belongs to the thumbs */
[data-layout=port] .h-vit { grid-template-columns: ${u(40)} auto; column-gap: ${u(7)}; }
[data-layout=port] .h-burger { width: ${u(40)}; height: ${u(40)}; }
[data-layout=port] .m-hp { width: ${u(98)}; height: ${u(13)}; }
[data-layout=port] .h-hp { font-size: ${type(23, 17)}; }
[data-layout=port] .m-rage { width: ${u(66)}; height: ${u(8)}; }
[data-layout=port] .h-digits { font-size: ${type(30, 22)}; }
[data-layout=port] .h-word b { font-size: ${type(20, 15)}; } [data-layout=port] .h-word em { font-size: ${type(20, 14)}; }
[data-layout=port] .h-style { margin-top: ${u(5)}; } [data-layout=port] .h-decay { margin-top: 2px; height: 3px; min-width: ${u(80)}; }
[data-layout=port] .h-obj { left: var(--in-left); top: calc(var(--in-top) + 62px); transform: none; font-size: ${type(18, 13)}; gap: ${u(13)}; }
[data-layout=port] .h-wpn { left: auto; right: var(--in-right); bottom: auto; top: calc(var(--in-top) + 62px); transform: none; }
[data-layout=port] .h-wpn .plate { height: 32px; padding: 0 10px 0 8px; gap: ${u(8)}; }
[data-layout=port] .h-wico { width: ${u(24)}; height: ${u(24)}; }
[data-layout=port] .h-wbody { min-width: 0; } [data-layout=port] .h-rail { width: ${u(56)}; height: 6px; }
[data-layout=port] .h-wpn:not(.fists) .h-wname, [data-layout=port] .fists .h-wbody { display: none; }
[data-layout=port] .h-duck span { width: 20px; height: 20px; margin: -13px 0 0 -11px; }
[data-layout=port] .h-nade { padding-left: ${u(8)}; font-size: ${type(21, 14)}; } [data-layout=port] .h-nade .ico { width: ${u(19)}; height: ${u(19)}; }
[data-layout=port] .h-note { top: calc(var(--in-top) + 100px); }
[data-layout=port] .h-boss { width: auto; left: var(--in-left); right: var(--in-right); top: calc(var(--in-top) + 100px); transform: none; }
[data-layout=port] .h-boss .name { font-size: ${type(19, 14)}; }
[data-layout=port] .h-banner { top: calc(var(--in-top) + 136px); } [data-layout=port] .h-banner .t { font-size: ${type(50, 30)}; } [data-layout=port] .h-banner .s { font-size: ${type(18, 14)}; letter-spacing: .07em; }
[data-layout=port] .h-toast { bottom: auto; top: calc(var(--in-top) + 164px + ${u(68)}); font-size: ${type(18, 14)}; width: max-content; }
[data-layout=port] .h-loc { top: calc(var(--in-top) + 150px); }
/* tablets: the chip shrinks to fit between the thumbs; upright, the strip has room for icons only */
[data-layout=tablet] .h-wpn .plate { gap: ${u(10)}; padding: 0 ${u(16)} 0 ${u(12)}; } [data-layout=tablet] .h-rail { width: ${u(96)}; } [data-layout=tablet] .h-wbody { min-width: 0; }
.ui-tight .h-boss { top: calc(var(--in-top) + ${u(122)}); width: 70vw; }
.ui-tight .h-banner { top: calc(var(--in-top) + ${u(188)}); }
.ui-tight .h-toast { bottom: auto; top: calc(var(--in-top) + ${u(310)}); }
.ui-tight .h-ing .txt, .ui-tight .h-kbar { display: none; }
.ui-tight .h-obj { left: 54%; } /* the health side is the wider one */
.ui-snug .h-obj { left: 57%; }
@media (max-width: 640px) { [data-layout=land] .h-wpn:not(.fists) .h-wname, [data-layout=land] .fists .h-wbody { display: none; } [data-layout=land] .h-obj { gap: 8px; } }
#hud.bossing::before { height: calc(var(--in-top) + ${u(200)}); }
[data-layout=port] .bossing .h-banner { top: calc(var(--in-top) + 150px); }
/* phones: one cobra and a count instead of a row of heads; labels go, icons stay */
:is([data-layout=land], [data-layout=port]) :is(.h-hi, .h-kbar, .h-slots, .h-ing .txt, .h-rowlives, .h-dash) { display: none; }
:is([data-layout=land], [data-layout=port]) .h-rage .txt { display: none; }
:is([data-layout=desk], [data-layout=tablet]) :is(.h-minilives, .h-bcount) { display: none; }
.h-minilives { display: flex; align-items: center; gap: 2px; font-size: ${type(20, 13)}; font-weight: 600; text-shadow: 0 1px 3px #000; }
.h-minilives > span:last-child { display: inline-block; }
.h-minilives .ico { width: ${u(20)}; height: ${u(20)}; }
.h-bcount { display: flex; align-items: center; gap: ${u(4)}; }

@media (prefers-reduced-motion: reduce) {
  #hud *, #hud *::before { animation: none !important; }
  .h-banner, .h-toast, .h-note { transition: opacity .3s; }
}
`;

const WEAPON = { headbutt: 'HEADBUTT', knife: 'KNIFE', pistol: '.45 COLT', smg: 'LASER SMG', pill: 'INVINCIBLE' };
// state -> [tracker label, sentence for the expanded note, symbol on the heart, class]
const INGRID = {
  hidden: ['MISSING', 'INGRID — MISSING', '?', ''],
  waiting: ['NEEDS YOU', 'INGRID — NEEDS YOU', '!', 'need'],
  following: ['WITH YOU', 'INGRID — SAFE WITH YOU', '', 'on'],
  carried: ['KIDNAPPED', 'INGRID — KIDNAPPED!', '!!', 'bad'],
  fleeing: ['RUNNING', 'INGRID — RUNNING', '!', 'need'],
  gone: ['TAKEN', 'INGRID — TAKEN AWAY', '?', 'bad'],
  hiding: ['HIDING', 'INGRID — HIDING', '', 'on'],
};
const WEAPONS = ['knife', 'pistol', 'smg', 'pill'];
const HEADS = 5;     // lives drawn as heads; more show as a count
const POPS = 18;     // score popups and damage numbers on screen at once
const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
const pad6 = (v) => String(Math.max(0, v)).padStart(6, '0');

export class HUD {
  constructor(root) {
    addStyle(CSS);
    const el = document.createElement('div');
    el.id = 'hud';
    el.className = 'hidden';
    el.setAttribute('aria-hidden', 'true');
    const ico = (name, cls = '') => `<span class="ico ${cls}">${ICONS[name]}</span>`;
    el.innerHTML = `
      <div class="h-fx" id="h-fx">${'<div class="pop"><b></b></div>'.repeat(POPS)}</div>
      <div class="h-arrow" id="h-arrow"><b>${ICONS.heart}</b><i></i></div>
      <div class="h-arrow burger" id="h-barrow"><b>${ICONS.burger}</b><i></i></div>
      <div class="grp h-vit" id="h-vit">
        <div class="h-burger"><span class="ghost">${ICONS.burger}</span><span id="h-burger">${ICONS.burger}</span><b class="h-low">LOW</b></div>
        <div class="h-bars">
          <div class="h-line"><div class="meter m-hp"><i class="trail" id="h-hptrail"></i><i class="fill" id="h-hpfill"></i><i class="cuts"></i><i class="hitfx" id="h-hitfx"></i></div>
            <span class="h-hp" id="h-hp">100</span></div>
          <div class="h-line">
            <div class="h-line h-ragebox" id="h-ragebox"><div class="meter m-rage"><i class="fill" id="h-ragefill"></i><i class="shine"></i></div>
              <span class="h-rage">${ico('cold')}<span class="txt" id="h-ragetxt">COLD BLOOD</span><kbd id="h-ragekey"></kbd></span></div>
            <span class="h-minilives">${ico('cobra')}<span id="h-lifecount">3</span></span></div>
          <div class="h-line h-rowlives"><div class="h-lives" id="h-lives">${`<span>${ICONS.cobra}</span>`.repeat(HEADS)}<b></b></div><span class="h-dash" id="h-dash">${ICONS.dash}</span></div>
        </div>
      </div>
      <div class="grp h-obj" id="h-obj">
        <div class="h-chip" id="h-chipb"><span class="h-slots">${WEAPONS.map((w) => `<span data-w="${w}">${ICONS.burger}</span>`).join('')}</span><span class="h-bcount">${ico('burger')}<b id="h-bcount">0/4</b></span></div>
        <div class="h-chip h-ing" id="h-chipi"><span class="ico">${ICONS.heart}<span class="badge" id="h-ingbadge">?</span></span><span class="txt">INGRID <span id="h-ingrid">MISSING</span></span></div>
        <div class="h-chip h-kills" id="h-chipk">${ico('skull')}<div class="meter h-kbar"><i id="h-kbar"></i></div><b id="h-kills">0/0</b><span class="h-tick">${ICONS.check}</span></div>
      </div>
      <div class="h-note" id="h-note"><span></span></div>
      <div class="grp h-boss" id="h-boss"><div class="h-brow"><span class="name" id="h-bossname">THE NIGHT SLASHER</span><span class="h-pips" id="h-pips"></span></div>
        <div class="meter"><i class="trail" id="h-bosstrail"></i><i class="fill" id="h-bossfill"></i><span id="h-bossmarks"></span></div></div>
      <div class="grp h-score" id="h-scorebox"><div class="h-digits" id="h-score">000000</div><div class="h-hi" id="h-hi">HI 050000</div>
        <div class="h-style" id="h-style"><div class="h-word" id="h-word"><b id="h-stylename">COILED</b><em id="h-stylemult">×2</em></div><div class="meter h-decay"><i id="h-decay"></i></div></div>
        <div class="h-combo" id="h-combo"></div></div>
      <div class="grp h-wpn fists" id="h-wpn"><div class="plate"><span class="h-wico" id="h-wico">${ICONS.headbutt}</span>
        <div class="h-wbody"><div class="h-wname" id="h-wname">HEADBUTT</div><div class="h-rail"><div class="meter"><i class="fill" id="h-qfill"></i></div><div class="h-duck" id="h-duck"><span>${ICONS.duck}</span></div></div></div>
        <div class="h-nade" id="h-nade">${ico('grenade')}<span id="h-nadecount">3</span></div></div></div>
      <div class="h-banner" id="h-banner"><div class="t" id="h-bt"></div><div class="s" id="h-bs"></div></div>
      <div class="h-toast" id="h-toast"></div>
      <div class="h-loc" id="h-loc"><span></span><small></small></div>`;
    root.appendChild(el);
    // spoken once per message, so a screen reader follows the story without reading the gauges
    this.live = document.createElement('div');
    this.live.className = 'sr-only';
    this.live.setAttribute('role', 'status');
    root.appendChild(this.live);

    this.el = el;
    this.n = {};
    for (const e of el.querySelectorAll('[id]')) this.n[e.id.slice(2)] = e;
    this.slots = [...el.querySelectorAll('.h-slots span')];
    this.heads = [...this.n.lives.querySelectorAll('span')];
    this.c = { hp: -1, rage: -1 };   // last painted values
    this.shown = 0;                  // score on display, counts up to the real one
    this.scoreT = 0;
    this.bannerT = 0;
    this.toastT = 0;
    this.hold = 0;                   // while > 0 the line on screen is being read and others wait
    this.queue = [];                 // those others: [text, time]
    this.noteT = 0;
    this.tipText = null;
    this.line = null;                // where that line stands, see toast()
    this.rageMax = 1;
    this.arrowKinds = {};
    this.arrowPos = {};
    this.edge = { l: 46, t: 100, r: 100, b: 100 };

    // one-shot effects: each keeps one Animation object and replays it
    const shot = (node, frames, duration, easing = 'ease-out') => {
      const a = node.animate(frames, { duration, easing });
      a.cancel();
      return () => { if (!reducedMotion.matches) { a.cancel(); a.play(); } };
    };
    const n = this.n;
    const bump = (node, k = 1.28) => shot(node, [{ transform: `scale(${k})` }, { transform: 'scale(1)' }], 260);
    this.fx = {
      hurt: shot(n.vit, [{ transform: 'translate(0,0)' }, { transform: 'translate(-6px,2px)' }, { transform: 'translate(5px,-2px)' }, { transform: 'translate(-3px,1px)' }, { transform: 'translate(0,0)' }], 240),
      flash: shot(n.hitfx, [{ opacity: 0.95 }, { opacity: 0 }], 260),
      life: bump(n.lives, 1.2), lifeCount: bump(n.lifecount, 1.5), burgers: bump(n.chipb), ingrid: bump(n.chipi), kills: bump(n.kills, 1.35),
      weapon: shot(n.wico, [{ transform: 'translateY(60%) scale(.6)', opacity: 0 }, { transform: 'translateY(-8%) scale(1.18)', opacity: 1, offset: 0.6 }, { transform: 'none' }], 320),
      nade: bump(n.nadecount, 1.5), dash: bump(n.dash, 1.4),
      rage: shot(n.ragebox, [{ transform: 'scale(1.16)' }, { transform: 'scale(1)' }], 420),
      rankUp: shot(n.word, [{ transform: 'skewX(-12deg) scale(2.4)', opacity: 0 }, { transform: 'skewX(-12deg) scale(.94)', opacity: 1, offset: 0.55 }, { transform: 'skewX(-12deg) scale(1.06)', offset: 0.75 }, { transform: 'skewX(-12deg) scale(1)' }], 460, 'cubic-bezier(.2,.8,.3,1)'),
      rankDown: shot(n.word, [{ transform: 'skewX(-12deg) translateY(-30%)', opacity: 0.3 }, { transform: 'skewX(-12deg)', opacity: 1 }], 220),
    };
    const rise = [{ opacity: 0, transform: 'translate(-50%,-20%) scale(.6)' }, { opacity: 1, transform: 'translate(-50%,-60%) scale(1.15)', offset: 0.14 }, { opacity: 1, transform: 'translate(-50%,-100%) scale(1)', offset: 0.6 }, { opacity: 0, transform: 'translate(-50%,-170%) scale(1)' }];
    const hop = [{ opacity: 1, transform: 'translate(-50%,-50%) scale(1.5)' }, { opacity: 1, transform: 'translate(-50%,-90%) scale(1)', offset: 0.25 }, { opacity: 0, transform: 'translate(-50%,-150%) scale(.9)' }];
    const fade = [{ opacity: 1, transform: 'translate(-50%,-80%)' }, { opacity: 1, transform: 'translate(-50%,-80%)', offset: 0.6 }, { opacity: 0, transform: 'translate(-50%,-80%)' }];
    this.pops = [...n.fx.children].map((box) => {
      const text = box.firstChild;
      const mk = (frames, duration) => { const a = text.animate(reducedMotion.matches ? fade : frames, { duration, easing: 'ease-out' }); a.cancel(); return a; };
      return { box, text, score: mk(rise, 950), dmg: mk(hop, 620), t: -1e9, x: 0, y: 0, key: null, sum: 0 };
    });
    this.pop = 0;

    layout.onChange((l) => this.resize(l));
    input.onDevice?.(() => {
      this.keys();
      if (this.toastT > 0 && this.tipText) n.toast.innerHTML = this.caps(this.tipText()); // the keys of the one just picked up
    });
    this.keys();
  }

  $(id) { return this.el.querySelector('#' + id); }

  show(v) {
    this.el.classList.toggle('hidden', !v);
    if (!v) return;
    // a fresh start: nothing left over from the last scene or level
    this.cine(false);
    this.dim(false);
    this.n.toast.classList.remove('on');
    this.toastT = this.hold = 0;
    this.queue.length = 0;
  }

  /** While a scene plays inside the level only banners show. */
  cine(on) { if (this.scene !== on) { this.scene = on; this.el.classList.toggle('cine', on); } }

  /** For levels in daylight, see #hud.day. */
  day(on) { this.el.classList.toggle('day', on); }

  /** Clears the picture for the pause menu; messages carry on where they were. */
  dim(on) { this.el.classList.toggle('paused', on); }

  resize(l) {
    // where off-screen pointers may sit: clear of the strip on top and of the thumbs below
    const port = l.kind === 'port', phone = port || l.kind === 'land';
    const t = l.top + (port ? 96 : phone ? 60 : 122 * l.u) + 34;
    const m = 42 * Math.max(1, l.u);
    const tight = document.documentElement.classList.contains('ui-tight');
    const e = this.edge = { l: l.left + m, r: l.right + m, t, tb: port ? l.top + 172 : tight ? l.top + 155 * l.u + 32 : t, b: 110 * l.u }; // tb: under a boss's bar
    if (l.touch) {
      const box = l.thumbs;
      e.b = Math.min(Math.max(port ? l.h * 0.38 + 32 : 0, (box ? box.h : 240 + l.bottom) + 28), l.h - t - 8);
      // a phone on its side has no height left above the buttons: stay beside them
      if (box && l.kind === 'land') { const side = box.swap ? 'l' : 'r'; e[side] = Math.max(m, box.w + 28); }
    }
    if (this.said) this.fit(...this.said);
  }

  keys() { this.n.ragekey.textContent = input.device === 'touch' || layout.touch ? '' : input.glyph('rage'); }

  // The first paint of the HUD makes the browser compile its raster shaders (gradient text,
  // blurred shadows, filters) on the GPU thread: ~150 ms that used to land on the first frames
  // of play. Paint everything once, 1% opaque over the boot screen, while loading.
  prime(ms = 600) {
    const { el, n } = this;
    const on = [n.banner, n.toast, n.note, n.arrow, n.barrow, n.style, n.combo, n.loc];
    this.fit('COBRA', 'NIGHT');
    n.toast.innerHTML = this.caps('CHECKPOINT [SPACE]');
    n.note.firstChild.textContent = 'GANG';
    el.classList.remove('hidden');
    el.classList.add('bossing');
    n.vit.classList.add('low');
    n.ragebox.classList.add('ready');
    for (const e of on) { e.style.transition = 'none'; e.classList.add('on'); }
    this.popup(200, 200, '+100');
    this.damage(240, 240, 10, { crit: true });
    Object.assign(el.style, { transition: 'none', opacity: '0.01', zIndex: '60' });
    setTimeout(() => {
      for (const e of on) e.classList.remove('on');
      n.vit.classList.toggle('low', this.c.low === true);
      n.ragebox.classList.toggle('ready', this.c.ready === true);
      el.classList.remove('bossing');
      el.classList.add('hidden');
      Object.assign(el.style, { opacity: '', zIndex: '' });
      requestAnimationFrame(() => { el.style.transition = ''; for (const e of on) e.style.transition = ''; });
    }, ms);
  }

  // s: see Game.hudState(). Every field added by a newer system has a safe default, and its
  // gauge stays hidden until the field exists.
  update(dt, s) {
    const c = this.c, n = this.n;
    // ---- score: counts up, at most 30 text writes a second
    if (this.shown !== s.score) {
      const d = s.score - this.shown;
      this.scoreT += dt;
      if (d < 0 || dt === 0 || Math.abs(d) < 3) { this.shown = s.score; n.score.textContent = pad6(this.shown); }
      else if (this.scoreT > 0.033) {
        this.shown += Math.max(1, Math.round(d * Math.min(1, this.scoreT * 9)));
        this.scoreT = 0;
        n.score.textContent = pad6(this.shown);
      }
    }
    if (c.hi !== s.hi) { c.hi = s.hi; n.hi.textContent = 'HI ' + pad6(s.hi); }
    // ---- vitals
    const max = s.maxHp || 100, hp = Math.max(0, Math.ceil(s.hp));
    if (c.hp !== hp || c.max !== max) {
      const f = clamp01(hp / max), hurt = c.hp > hp;
      n.hp.textContent = hp;
      n.hpfill.style.transform = n.hptrail.style.transform = `scaleX(${f})`;
      // the burger gets eaten from the right as energy drops
      n.burger.style.clipPath = `inset(0 ${Math.round(100 - f * 100)}% 0 0)`;
      if (hurt) { this.fx.hurt(); if (settings.get('flashes')) this.fx.flash(); }
      const low = f > 0 && f <= 0.25;
      if (c.low !== low) { c.low = low; n.vit.classList.toggle('low', low); }
      c.hp = hp;
      c.max = max;
    }
    this.rage(s);
    if (c.lives !== s.lives) {
      const v = s.lives, few = v <= HEADS, slots = Math.max(3, Math.min(HEADS, v));
      this.heads.forEach((h, i) => { h.className = i >= slots ? 'off' : i < v ? '' : 'lost'; });
      n.lives.classList.toggle('many', !few);
      n.lives.lastChild.textContent = `×${v}`;
      n.lifecount.textContent = v;
      if (c.lives !== undefined) { this.fx.life(); this.fx.lifeCount(); }
      c.lives = v;
    }
    const dash = s.dodge === undefined ? 1 : s.dodge >= 1 ? 1 : 0;
    if (c.dash !== dash) { n.dash.classList.toggle('wait', !dash); if (dash && c.dash === 0) this.fx.dash(); c.dash = dash; }
    if (c.hasDash !== (s.dodge !== undefined)) { c.hasDash = s.dodge !== undefined; n.dash.style.visibility = c.hasDash ? '' : 'hidden'; }
    this.weapon(s);
    this.objectives(s);
    this.styleRank(s);

    if (this.bannerT > 0) { this.bannerT -= dt; if (this.bannerT <= 0) n.banner.classList.remove('on'); }
    if (!this.scene) { // out of sight in a scene: nothing runs out there
      if (this.hold > 0 && (this.hold -= dt) <= 0 && this.queue.length) this.toast(...this.queue.shift());
      if (this.toastT > 0) { this.toastT -= dt; if (this.toastT <= 0) n.toast.classList.remove('on'); }
    }
    if (this.noteT > 0) { this.noteT -= dt; if (this.noteT <= 0) n.note.classList.remove('on'); }
  }

  // Cold Blood gauge: fills with fighting, offers itself when full, then runs down.
  rage(s) {
    const c = this.c, n = this.n, has = s.rage !== undefined;
    if (c.hasRage !== has) { c.hasRage = has; n.ragebox.style.display = has ? '' : 'none'; }
    if (!has) return;
    const on = !!s.rageActive;
    if (on && !c.rageOn) this.rageMax = Math.max(0.1, s.rageT || 1);
    const v = Math.round(clamp01(on && s.rageT !== undefined ? s.rageT / this.rageMax : s.rage) * 200) / 200;
    if (c.rage !== v) { c.rage = v; n.ragefill.style.transform = `scaleX(${v})`; }
    const ready = !on && s.rage >= 1;
    if (c.rageOn !== on || c.ready !== ready) {
      if ((on && !c.rageOn) || (ready && !c.ready)) this.fx.rage();
      c.rageOn = on;
      c.ready = ready;
      n.ragebox.classList.toggle('on', on);
      n.ragebox.classList.toggle('ready', ready);
    }
  }

  weapon(s) {
    const c = this.c, n = this.n;
    const w = s.pill > 0 ? 'pill' : s.weapon;
    if (c.weapon !== w) {
      n.wico.innerHTML = ICONS[w] || ICONS.headbutt;
      n.wname.textContent = WEAPON[w] || w.toUpperCase();
      n.wpn.classList.toggle('fists', w === 'headbutt');
      if (c.weapon !== undefined) this.fx.weapon();
      c.weapon = w;
    }
    const q = Math.round(clamp01(s.pill > 0 ? s.pill / 10 : s.quack) * 200) / 200;
    if (c.quack !== q) {
      c.quack = q;
      n.qfill.style.transform = `scaleX(${q})`;
      n.duck.style.transform = `translateX(${((q - 1) * 100).toFixed(1)}%)`;
      const low = q > 0 && q < 0.25;
      if (c.qlow !== low) { c.qlow = low; n.wpn.classList.toggle('low', low); }
    }
    if (c.nade !== s.grenades) {
      n.nadecount.textContent = s.grenades;
      n.nade.classList.toggle('none', !s.grenades);
      if (c.nade !== undefined) this.fx.nade();
      c.nade = s.grenades;
    }
  }

  objectives(s) {
    const c = this.c, n = this.n;
    const got = s.burgers.size;
    if (c.burgers !== got || c.level !== s.level) {
      for (const b of this.slots) b.classList.toggle('got', s.burgers.has(b.dataset.w));
      n.bcount.textContent = `${got}/4`;
      n.chipb.classList.toggle('done', got >= 4);
      if (got && c.burgers !== undefined) this.changed('burgers', `BURGERS ${got}/4`);
      c.burgers = got;
    }
    if (c.ingrid !== s.ingrid) {
      const [label, note, sym, cls] = INGRID[s.ingrid] || [s.ingrid, `INGRID — ${s.ingrid}`, '', ''];
      n.ingrid.textContent = label;
      n.ingbadge.textContent = sym;
      n.chipi.className = `h-chip h-ing ${cls}`;
      if (c.ingrid !== undefined && c.level === s.level && s.ingrid !== 'hidden') this.changed('ingrid', note);
      c.ingrid = s.ingrid;
    }
    if (c.kills !== s.kills || c.quota !== s.quota) {
      const k = Math.min(s.kills, s.quota);
      n.kills.textContent = `${k}/${s.quota}`;
      n.kbar.style.transform = `scaleX(${clamp01(s.kills / s.quota)})`;
      n.chipk.classList.toggle('done', s.kills >= s.quota);
      if (s.kills > c.kills && k === s.kills) { this.fx.kills(); if (k % 5 === 0 && k < s.quota) this.note(`GANG ${k}/${s.quota}`); }
      c.kills = s.kills;
      c.quota = s.quota;
    }
    c.level = s.level;
  }

  changed(chip, text) { this.fx[chip](); this.note(text); }

  // The tracker "expands" into a line of text on phones, where it only has room for icons.
  // A banner or a toast about the same event wins.
  note(text, time = 2.2) {
    if (this.bannerT > 0 || this.toastT > 0 || (layout.kind !== 'land' && layout.kind !== 'port')) return;
    this.n.note.firstChild.textContent = text;
    this.n.note.classList.add('on');
    this.n.loc.classList.remove('on'); // same place
    this.noteT = time;
  }

  // Style: { rank, name, frac, mult }. Rank is a number (0 = nothing to show) or a letter.
  styleRank(s) {
    const c = this.c, n = this.n, st = s.style;
    if (!st) { // before the style meter exists: the kill combo alone
      const v = s.combo || 1;
      if (c.combo !== v) { c.combo = v; n.combo.textContent = `×${v} COMBO`; n.combo.classList.toggle('on', v > 1); }
      return;
    }
    if (c.rank !== st.rank) {
      const up = c.rank === undefined || st.rank > c.rank;
      const lvl = typeof st.rank === 'number' ? st.rank : st.rank ? 2 : 0;
      if (lvl > 0) {
        n.stylename.textContent = st.name || st.rank;
        n.style.className = `h-style on r${Math.min(4, lvl)}`;
        if (up) this.fx.rankUp(); else this.fx.rankDown();
      } else n.style.classList.remove('on');
      if (!c.styled) { c.styled = true; n.combo.style.display = 'none'; }
      c.rank = st.rank;
    }
    const m = st.mult ?? s.combo ?? 1;
    if (c.mult !== m) { c.mult = m; n.stylemult.textContent = `×${m}`; }
    const f = Math.round(clamp01(st.frac) * 60) / 60;
    if (c.frac !== f) { c.frac = f; n.decay.style.transform = `scaleX(${f})`; }
  }

  // ---------------------------------------------------------------- messages
  banner(title, sub = '', time = 2.5) {
    this.said = [title, sub];
    this.n.loc.classList.remove('on');
    this.fit(title, sub);
    this.n.banner.classList.add('on');
    this.bannerT = time;
    this.n.note.classList.remove('on');
    this.noteT = 0;
    this.live.textContent = sub ? `${title}. ${sub}` : title;
  }

  // One line for the title whatever the screen: the size gives first, then on phones the
  // "LEVEL 1 —" lead-in. The subtitle may take two lines on a narrow screen and drops trailing
  // clauses past that.
  fit(title, sub) {
    const l = layout, port = l.kind === 'port', phone = port || l.kind === 'land';
    const line = (l.w - l.left - l.right) * (phone ? 0.96 : 0.57);
    // the title has the style word (and the pause button) beside it, except where it stands below them
    const room = phone || document.documentElement.classList.contains('ui-tight') ? line : Math.min(line, l.w - 2 * (l.right + (l.touch ? 64 : 0) + 250 * l.u));
    const base = port ? Math.max(30, 50 * l.u) : phone ? Math.max(30, 46 * l.u) : Math.max(26, 76 * l.u);
    let need = textWidth(title, base, 700, 0.03);
    if (phone && need > room * 1.25 && / — /.test(title)) { title = title.split(' — ').pop(); need = textWidth(title, base, 700, 0.03); }
    const size = Math.max(18, Math.min(base, (base * room) / Math.max(1, need)));
    this.n.bt.textContent = title;
    this.n.bt.style.fontSize = size < base ? `${size.toFixed(1)}px` : '';
    const ss = port ? Math.max(14, 18 * l.u) : phone ? Math.max(13, 17 * l.u) : Math.max(13, 24 * l.u);
    const lines = port ? 1.8 : phone ? 1 : 1;
    const wide = (t) => textWidth(t, ss, 400, port ? 0.07 : phone ? 0.08 : 0.12) > line * lines;
    while (sub && wide(sub)) {
      const cut = Math.max(sub.lastIndexOf(' · '), sub.lastIndexOf(' — '), sub.lastIndexOf(' – '));
      if (cut < 8) break;
      sub = sub.slice(0, cut);
    }
    this.n.bs.textContent = sub;
  }

  // Typed location caption ("LOS ANGELES · 11:47 PM") for level starts.
  location(line1, line2 = '') {
    clearTimeout(this.locWait);
    // phones show it in the banner's place, so it waits its turn
    if (this.bannerT > 0 && (layout.kind === 'land' || layout.kind === 'port')) {
      this.locWait = setTimeout(() => this.location(line1, line2), this.bannerT * 1000 + 250);
      return;
    }
    const box = this.n.loc, a = box.firstChild, b = box.lastChild;
    box.classList.add('on');
    a.textContent = b.textContent = '';
    let i = 0;
    clearInterval(this.locTimer);
    clearTimeout(this.locOff);
    this.locTimer = setInterval(() => {
      a.textContent = line1.slice(0, ++i);
      if (i < line1.length) return;
      clearInterval(this.locTimer);
      b.textContent = line2;
      this.locOff = setTimeout(() => box.classList.remove('on'), 3200);
    }, 45);
  }

  /**
   * One line of news. A tip (`tip`: true, or the function that words it) may name controls in
   * brackets, 'HOLD [SPACE]', which are drawn as keycaps. Every line gets time to be read, a tip
   * more of it, and what arrives meanwhile waits its turn. A line that a tip cuts short comes back
   * afterwards.
   */
  toast(text, time = 2, tip = false) {
    const box = this.n.toast;
    if (!tip && this.hold > 0) {
      if (this.queue.length < 3 && !this.queue.some((q) => q[0] === text)) this.queue.push([text, time]);
      return;
    }
    if (tip && this.toastT > 0.6 && !box.classList.contains('tip')) this.queue.unshift([box.textContent, Math.max(1.2, this.toastT)]);
    this.hold = Math.min(tip ? 2.4 : 1, time);
    this.tipText = typeof tip === 'function' ? tip : null;
    if (tip) { box.innerHTML = this.caps(text); text = text.replace(/[[\]]/g, ''); } else box.textContent = text;
    box.classList.toggle('tip', !!tip);
    box.classList.add('on');
    this.toastT = time;
    this.n.note.classList.remove('on');
    this.noteT = 0;
    this.live.textContent = text;
    // measured once per line: off-screen pointers go round it, and the place line makes room for it
    const w = box.offsetWidth / 2, x = layout.w / 2, t = box.offsetTop, b = t + box.offsetHeight, loc = this.n.loc;
    this.line = { l: x - w - 20, r: x + w + 20, t: t - 26, b: b + 26 };
    if (loc.classList.contains('on') && loc.offsetTop < b && loc.offsetTop + loc.offsetHeight > t && loc.offsetLeft + Math.max(loc.offsetWidth, 290 * layout.u) > x - w) loc.classList.remove('on');
  }

  // '[J / CLICK]' -> two keycaps with a slash between them; '[← →]' -> one cap per arrow. A long
  // tip breaks at its dash.
  caps(text) {
    const cls = { gamepad: 'pad', touch: 't' }[input.device] || '';
    const cap = (s) => `<kbd class="${cls}">${s}</kbd>`;
    return text.split(' — ').map((s, i, a) => `<span>${s}${a[i + 1] ? ' —' : ''}</span>`).join(' ').replace(/\[(.+?)\]/g, (m, names) => names.split(' / ').map((s) => (/^[←→↑↓ ]+$/.test(s) ? s.split(' ').map(cap).join('') : cap(s))).join(' / '));
  }

  /** Floating score text at a screen position. */
  popup(x, y, text, neg = false) { this.float(x, y, text, neg ? 'pop neg' : 'pop', 'score', null); }

  /**
   * Damage number at a screen position (settings.damageNumbers). Hits on the same `key` within
   * a quarter of a second add up in one number, so automatic fire stays readable.
   */
  damage(x, y, amount, { crit = false, key = null } = {}) {
    if (!settings.get('damageNumbers')) return;
    const now = performance.now();
    let sum = amount;
    if (key !== null) {
      const p = this.pops.find((q) => q.key === key && now - q.t < 260);
      if (p) {
        p.sum += amount;
        p.text.textContent = Math.round(p.sum);
        if (crit) p.box.className = 'pop dmg crit';
        p.t = now;
        p.dmg.currentTime = 0;
        return;
      }
    }
    this.float(x + (Math.random() - 0.5) * 26, y, Math.max(1, Math.round(sum)), crit ? 'pop dmg crit' : 'pop dmg', 'dmg', key).sum = sum;
  }

  float(x, y, text, cls, anim, key) {
    const p = this.pops[this.pop];
    this.pop = (this.pop + 1) % POPS;
    const l = layout, now = performance.now();
    x = Math.max(l.left + 30, Math.min(l.w - l.right - 30, x));
    y = Math.max(this.edge.t, y);
    // two popups born on the same spot stack instead of overprinting
    for (const q of this.pops) if (q !== p && now - q.t < 180 && Math.abs(q.x - x) < 46 && Math.abs(q.y - y) < 22) y = q.y - 24;
    Object.assign(p, { t: now, x, y, key });
    p.box.className = cls;
    p.text.textContent = text;
    p.box.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    p.score.cancel();
    p.dmg.cancel();
    p[anim].play();
    return p;
  }

  /**
   * Boss bar; `boss(null)` hides it. `phases`: health fractions where a new phase starts, shown
   * as marks on the bar and pips that go out one by one.
   */
  boss(name, frac, { phases = [0.62, 0.3] } = {}) {
    const c = this.c, n = this.n;
    if (name === null) { if (c.boss !== null) { c.boss = null; this.el.classList.remove('bossing'); } return; }
    if (c.boss !== name) {
      c.boss = name;
      c.bossf = -1;
      n.bossname.textContent = name;
      n.pips.innerHTML = '<i></i>'.repeat(phases.length + 1);
      n.bossmarks.innerHTML = phases.map((p) => `<i class="mark" style="left:${p * 100}%"></i>`).join('');
      this.el.classList.add('bossing');
    }
    const f = Math.round(clamp01(frac) * 400) / 400;
    if (c.bossf === f) return;
    c.bossf = f;
    n.bossfill.style.transform = n.bosstrail.style.transform = `scaleX(${f})`;
    const left = phases.reduce((k, p) => k + (f > p ? 1 : 0), 0) + (f > 0 ? 1 : 0);
    if (c.pips !== left) { c.pips = left; [...n.pips.children].forEach((p, i) => p.classList.toggle('gone', i >= left)); }
  }

  /** A pointer's height, moved out of the way of the line of text while one is up. */
  clearOfLine(x, y) {
    const b = this.toastT > 0 ? this.line : null;
    if (!b || x < b.l || x > b.r || y <= b.t || y >= b.b) return y;
    return Math.round(y - b.t < b.b - y ? b.t : b.b);
  }

  // Off-screen pointer toward a world target (already projected to screen space), pinned inside
  // the free part of the screen with a chevron aimed at the target. Two pointers: 'h-arrow'
  // (Ingrid/exit) and 'h-barrow' (missing burger).
  arrow(kind, sx, sy, w, h, id = 'h-arrow') {
    const a = this.n[id.slice(2)];
    if (!kind) { if (this.arrowKinds[id]) { a.classList.remove('on'); this.arrowKinds[id] = null; } return; }
    if (this.arrowKinds[id] !== kind) {
      this.arrowKinds[id] = kind;
      a.className = `h-arrow on ${kind}`;
      a.firstChild.innerHTML = ICONS[kind] || ICONS.heart;
    }
    const e = this.edge, top = this.c.boss ? e.tb : e.t, pos = (this.arrowPos[id] ||= { x: 0, y: 0, r: null });
    let x = Math.round(Math.min(w - e.r, Math.max(e.l, sx)));
    let y = Math.round(Math.min(h - e.b, Math.max(top, sy)));
    const other = id === 'h-barrow' && this.arrowKinds['h-arrow'] && this.arrowPos['h-arrow'];
    y = this.clearOfLine(x, y);
    if (other && Math.abs(other.x - x) < 46 && Math.abs(other.y - y) < 46) { // both the same way: under it, over it or beside it
      const under = other.y + 50, over = other.y - 50;
      if (under <= h - e.b && this.clearOfLine(x, under) === under) y = under;
      else if (over >= top && this.clearOfLine(x, over) === over) y = over;
      else x = other.x + (other.x > w / 2 ? -50 : 50);
    }
    const r = Math.round(Math.atan2(sy - y, sx - x) * 50) / 50;
    if (pos.x !== x || pos.y !== y) { pos.x = x; pos.y = y; a.style.transform = `translate(${x}px, ${y}px)`; }
    if (pos.r !== r) { pos.r = r; a.lastChild.style.transform = `rotate(${r}rad) translateX(calc(var(--s) * 27))`; }
  }
}

export { ICONS };
