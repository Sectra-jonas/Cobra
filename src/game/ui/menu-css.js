// Styles for the menus, cards and the loading screen. Same units and layout classes as the HUD
// (see layout.js). Targets are at least 44 px tall; long screens scroll inside .m-body.
const u = (n) => `calc(var(--u) * ${n})`;
const type = (n, min = 11) => `max(${min}px, ${u(n)})`;
const land = '[data-layout=land]', port = '[data-layout=port]';

export const MENU_CSS = `
/* phones widen the page to fit whatever sticks out of it */
#ui { overflow: hidden; }
/* the thumb controls belong to play only */
body:not([data-mode=game]) .touch { visibility: hidden; }
.menu, .loading { font-family: var(--font-display); color: var(--fg); line-height: 1; }
.menu *, .loading * { box-sizing: border-box; }
.menu svg, .loading svg { display: block; width: 100%; height: 100%; }
.menu button { font: inherit; color: inherit; background: none; border: 0; margin: 0; padding: 0; cursor: pointer; text-align: left; -webkit-tap-highlight-color: transparent; }
.menu { position: absolute; inset: 0; z-index: 12; opacity: 0; visibility: hidden; pointer-events: none; transition: opacity .25s, visibility 0s .25s; }
.menu.on { opacity: 1; visibility: visible; pointer-events: auto; transition: opacity .25s; }
.menu.dim { background: linear-gradient(180deg, rgba(2,3,8,.84), rgba(4,5,12,.7) 50%, rgba(2,3,8,.88)); }
.menu.on > * { animation: m-in .28s cubic-bezier(.2,.8,.3,1) both; }
@keyframes m-in { from { opacity: 0; transform: translateY(12px); } }

/* ---- the selection: a skewed plate slides in under the focused item */
.nav { outline: none; position: relative; isolation: isolate; }
.nav:focus-visible { outline: none; }
.m-list { display: flex; flex-direction: column; align-items: flex-start; }
.m-list .it { display: flex; align-items: baseline; gap: ${u(16)}; min-height: max(44px, ${u(50)}); padding: ${u(12)} ${u(26)} 0 ${u(18)}; font-size: ${type(33, 22)}; font-weight: 500; letter-spacing: .05em; color: #d5dcef; white-space: nowrap; text-shadow: 0 1px 4px rgba(0,0,0,.9); transition: transform .14s, color .14s; }
.m-list .it::before { content: ''; position: absolute; inset: 2px 0; z-index: -1; background: linear-gradient(90deg, #d8156f, rgba(216,21,111,.5) 70%, rgba(216,21,111,.12)); border-left: 4px solid #fff; transform: skewX(-12deg) scaleX(0); transform-origin: 0 50%; transition: transform .16s cubic-bezier(.2,.9,.3,1); }
.m-list .it small { font-size: .58em; letter-spacing: .12em; color: #8fe4ff; font-weight: 400; overflow: hidden; text-overflow: ellipsis; }
.m-list .it:focus { color: #fff; transform: translateX(${u(10)}); }
.m-list .it:focus::before { transform: skewX(-12deg) scaleX(1); }
.m-list .it:active::before { background: #ff2f8e; }
.m-list .it.big { font-size: ${type(42, 26)}; font-weight: 600; color: #fff; }

/* ---- title */
.m-main { position: absolute; inset: 0; }
.m-main::before { content: ''; position: absolute; pointer-events: none; }
[data-title=left] .m-main::before { left: 0; top: calc(var(--logo-b) - ${u(50)}); bottom: 0; width: 62vw; background: linear-gradient(90deg, rgba(3,4,10,.88), rgba(3,4,10,.62) 45%, transparent); -webkit-mask-image: linear-gradient(180deg, transparent, #000 ${u(60)}); mask-image: linear-gradient(180deg, transparent, #000 ${u(60)}); }
[data-title=split] .m-main::before { right: 0; top: 0; bottom: 0; width: 60vw; background: linear-gradient(270deg, rgba(3,4,10,.9), rgba(3,4,10,.7) 60%, transparent); }
[data-title=center] .m-main::before { inset: calc(var(--logo-b) - ${u(56)}) 0 0; background: linear-gradient(180deg, transparent, rgba(3,4,10,.74) ${u(64)}, rgba(3,4,10,.82) 60%, rgba(3,4,10,.5)); }
.m-main .m-list { position: absolute; }
[data-title=left] .m-main .m-list { left: calc(var(--in-left) + ${u(18)}); top: calc(var(--logo-b) + ${u(50)}); }
[data-title=split] .m-main .m-list { left: 55vw; right: var(--in-right); top: 0; bottom: 0; justify-content: center; }
[data-title=split] .m-main .it { min-height: 44px; padding-top: 10px; font-size: ${type(25, 21)}; } [data-title=split] .m-main .it.big { font-size: ${type(30, 25)}; }
@media (max-height: 340px) { [data-title=split] .m-main .m-list { justify-content: flex-start; overflow-y: auto; touch-action: pan-y; padding-block: 6px; } }
[data-title=center] .m-main .m-list { left: 0; right: 0; top: calc(var(--logo-b) + ${u(74)}); align-items: center; }
[data-title=center] .m-main .it { min-height: ${u(56)}; padding-inline: ${u(30)}; flex-direction: column; align-items: center; justify-content: center; gap: 0; padding-top: .28em; } [data-title=center] .m-main .it small { font-size: 14px; padding-bottom: 7px; }
[data-layout=tablet][data-title=center] .m-main .it { font-size: 34px; min-height: 64px; } [data-layout=tablet][data-title=center] .m-main .it.big { font-size: 42px; min-height: 76px; }
[data-title=center] .m-main .it:focus { transform: scale(1.05); }
.m-credit { position: absolute; bottom: calc(var(--in-bottom) + 2px); font-size: ${type(15, 12)}; letter-spacing: .1em; color: #a3adc4; text-shadow: 0 1px 3px #000; }
[data-title=left] .m-credit { left: calc(var(--in-left) + ${u(36)}); } [data-title=split] .m-credit { left: calc(var(--in-left) + 6px); width: 46vw; line-height: 1.25; } [data-title=center] .m-credit { left: 16px; right: 16px; text-align: center; }
[data-title=center] .m-credit:has(~ .hint:not(:empty)) { bottom: calc(var(--in-bottom) + 14px + ${u(24)}); } /* above the keys */
.m-hint { position: absolute; right: calc(var(--in-right) + ${u(6)}); bottom: calc(var(--in-bottom) + 2px); }
.hint { display: flex; align-items: center; gap: .45em; font-size: ${type(17, 12)}; letter-spacing: .1em; color: #c3ccdf; white-space: nowrap; }
.hint kbd { margin-left: .7em; } .hint kbd:first-child { margin-left: 0; }
.ui-touch .hint:empty, .hint:empty { display: none; }
kbd { display: inline-block; font: 500 1em/1 var(--font-display); letter-spacing: .04em; color: #fff; background: #1d2234; border: 1px solid #59627f; border-bottom-width: 3px; border-radius: 4px; padding: .28em .5em .1em; min-width: 1.7em; text-align: center; white-space: nowrap; }
kbd.pad { border-radius: 99px; border-bottom-width: 1px; }
kbd.a { color: #8dffa0; } kbd.b { color: #ff8f8f; } kbd.x { color: #8fc7ff; } kbd.y { color: #ffe07a; }
kbd.t { border-radius: 99px; background: rgba(255,255,255,.1); border: 1.5px solid rgba(226,236,255,.55); padding-inline: .8em; }

/* ---- sheets: settings, controls, level select, cards */
.sheet { position: absolute; left: 50%; top: 50%; translate: -50% -50%; width: min(${u(900)}, 100vw - 2 * var(--in-left)); max-height: calc(100vh - var(--in-top) - var(--in-bottom) - ${u(20)}); max-height: calc(100dvh - var(--in-top) - var(--in-bottom) - ${u(20)}); display: flex; flex-direction: column; background: linear-gradient(180deg, rgba(14,17,31,.97), rgba(6,7,14,.98)); box-shadow: 0 0 0 1px rgba(130,190,255,.2), 0 30px 90px rgba(0,0,0,.7); }
.sheet::before { content: ''; position: absolute; left: 0; right: 0; top: 0; height: 3px; background: linear-gradient(90deg, var(--neon-a), var(--neon-b)); z-index: 1; }
.sheet.slim:not(.full) { width: min(${u(620)}, 100vw - 2 * var(--in-left)); }
.sheet.mid { width: min(${u(720)}, 100vw - 2 * var(--in-left)); }
.m-head { display: flex; align-items: center; gap: ${u(16)}; padding: ${u(18)} ${u(28)} ${u(10)}; flex: none; }
.m-head h2 { margin: 0; font-size: ${type(46, 30)}; line-height: .9; font-weight: 600; letter-spacing: .03em; color: #fff; padding-top: .1em; }
.m-head .sub { font-size: ${type(20, 14)}; letter-spacing: .12em; color: #8fe4ff; padding-top: .5em; margin-left: auto; text-align: right; }
.menu .back { display: flex !important; align-items: center; gap: 8px; min-width: 48px; min-height: 48px; padding: 0 12px 0 10px !important; margin-left: -10px !important; font-size: ${type(20, 15)} !important; letter-spacing: .1em; color: #d5dcef !important; }
.menu .back svg { width: 20px; height: 20px; } .menu .back span { padding-top: .15em; }
.menu .back::before { content: ''; position: absolute; inset: 4px 0; z-index: -1; background: rgba(255,255,255,.08); transform: skewX(-12deg); }
.menu .back:focus::before { background: #d8156f; } .menu .back:focus { color: #fff !important; }
.m-body { flex: 1 1 auto; min-height: 0; overflow: hidden auto; overscroll-behavior: contain; touch-action: pan-y; padding: ${u(6)} ${u(28)} ${u(22)}; scrollbar-width: thin; scrollbar-color: #59627f transparent; -webkit-overflow-scrolling: touch; }
.m-foot { flex: none; display: flex; align-items: center; justify-content: flex-end; gap: ${u(18)}; padding: ${u(12)} ${u(28)} ${u(16)}; border-top: 1px solid rgba(255,255,255,.08); }
.m-foot:has(> .hint:only-child:empty) { display: none; }
.m-foot .hint { margin-right: auto; }
/* settings: as tall as the tallest page, so the tabs stay under the pointer */
:is([data-layout=desk], [data-layout=tablet]) .sheet.set { height: max(542px, 68px + ${u(500)}); }
/* phones: long screens take the whole display, short cards stay centred over the scene */
:is(${land}, ${port}) .sheet.full { width: 100vw; height: 100vh; height: 100dvh; max-height: none; left: 0; top: 0; translate: none; box-shadow: none; padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); }
:is(${land}, ${port}) .sheet:not(.full) { width: min(820px, 100vw - var(--in-left) - var(--in-right)); max-height: calc(100vh - var(--in-top) - var(--in-bottom)); max-height: calc(100dvh - var(--in-top) - var(--in-bottom)); }
${land} .sheet.slim:not(.full) { width: 520px; }
:is(${land}, ${port}) .m-head { padding: 6px 16px 4px; gap: 0 12px; min-height: 56px; } ${land} .m-head h2 { font-size: 28px; }
${port} .m-head { flex-wrap: wrap; } ${port} .m-head h2 { font-size: 32px; } ${port} .m-head .sub { flex-basis: 100%; margin: 0; text-align: left; padding: 0 0 6px; }
:is(${land}, ${port}) .menu .back { margin-left: -6px !important; }
:is(${land}, ${port}) .m-body { padding: 4px 16px 14px; }
:is(${land}, ${port}) .m-foot { padding: 8px 20px 10px; }
${port} .m-foot .btn { flex: 1 1 auto; min-width: 0; padding-inline: 14px !important; }
${land} .m-foot .hint, ${land} .m-foot:has(> .hint:only-child) { display: none; }

.btn { display: inline-flex !important; align-items: center; justify-content: center; gap: .5em; min-height: max(48px, ${u(54)}); min-width: ${u(180)}; padding: .14em ${u(30)} 0 !important; font-size: ${type(28, 21)} !important; font-weight: 600 !important; letter-spacing: .06em; color: #fff !important; white-space: nowrap; }
.btn.small { min-width: 0; min-height: 44px; font-size: ${type(19, 14)} !important; padding-inline: ${u(18)} !important; margin-left: auto !important; color: #d5dcef !important; }
.btn::before { content: ''; position: absolute; inset: 0; z-index: -1; transform: skewX(-12deg); background: linear-gradient(180deg, #e01d78, #a80d53); box-shadow: 0 0 0 1px rgba(255,255,255,.22); transition: transform .12s; }
.btn.alt::before { background: rgba(255,255,255,.07); }
.btn svg { width: .8em; height: .8em; margin-top: -.12em; }
body:not([data-device=touch]) .btn:not(:focus)::before { background: rgba(255,255,255,.09); box-shadow: 0 0 0 1px rgba(255,255,255,.24); }
.btn:focus::before { background: linear-gradient(180deg, #ff3f97, #d8156f); box-shadow: 0 0 0 2px #fff, 0 0 22px rgba(255,47,142,.6); }
.btn:active::before { transform: skewX(-12deg) scale(.96); }
.btn.wide { flex: 1; }
body[data-device=touch] .btn.alt:focus::before { background: rgba(255,255,255,.07); box-shadow: 0 0 0 1px rgba(255,255,255,.22); }

/* ---- settings */
.tabs { display: flex; gap: 4px; flex: none; padding: 0 ${u(28)}; border-bottom: 1px solid rgba(255,255,255,.12); }
.tabs button { flex: 1 1 auto; min-height: 48px; text-align: center; font-size: ${type(22, 15)}; letter-spacing: .06em; color: #aeb8cf; padding: .3em .5em 0 !important; border-bottom: 3px solid transparent !important; }
.tabs button[aria-selected=true] { color: #fff; border-bottom-color: var(--neon-a) !important; background: linear-gradient(0deg, rgba(255,47,142,.2), transparent); }
.tabs button:focus { color: #fff; background: #d8156f; }
:is(${land}, ${port}) .tabs { padding: 0 8px; } ${port} .tabs button { font-size: 14px; letter-spacing: 0; padding-inline: 2px !important; }
.row { display: grid; grid-template-columns: 1fr auto; align-items: center; column-gap: ${u(24)}; min-height: max(56px, ${u(60)}); padding: 6px ${u(16)}; border-bottom: 1px solid rgba(255,255,255,.07); border-left: 3px solid transparent; }
.row:focus, .row:focus-within { background: linear-gradient(90deg, rgba(255,47,142,.24), rgba(255,47,142,.05)); border-left-color: var(--neon-a); }
.row .l b { display: block; font-weight: 500; font-size: ${type(25, 19)}; letter-spacing: .03em; color: #fff; line-height: 1; padding-top: .16em; }
.row .l span { display: block; font-size: ${type(19, 14)}; line-height: 1.08; letter-spacing: .02em; color: #b3bdd3; margin-top: 2px; max-width: 56ch; }
.row .c { justify-self: end; display: flex; align-items: center; }
.sechead { font-size: ${type(18, 13)}; letter-spacing: .16em; color: #8fe4ff; padding: ${u(20)} ${u(16)} ${u(6)}; }
.seg { display: flex; background: rgba(255,255,255,.06); box-shadow: 0 0 0 1px rgba(255,255,255,.16); border-radius: 3px; }
.seg button { min-height: 44px; min-width: 52px; padding: .16em .75em 0 !important; text-align: center; font-size: ${type(20, 16)}; letter-spacing: .04em; color: #c3ccdf; }
.seg button + button { border-left: 1px solid rgba(255,255,255,.1) !important; }
.seg button[aria-checked=true] { background: #fff; color: #10131f; font-weight: 600; }
.sw { width: 88px; height: 44px; display: flex; align-items: center; justify-content: flex-end; gap: 10px; font-size: ${type(20, 16)}; letter-spacing: .06em; color: #c3ccdf; }
.sw em { font-style: normal; padding-top: .16em; }
.sw i { width: 48px; height: 26px; border-radius: 99px; background: rgba(255,255,255,.12); box-shadow: inset 0 0 0 1.5px #8a93ad; position: relative; flex: none; transition: background .15s; }
.sw i::after { content: ''; position: absolute; left: 4px; top: 4px; width: 18px; height: 18px; border-radius: 50%; background: #c3ccdf; transition: transform .15s, background .15s; }
[aria-checked=true] .sw i { background: #1b9e4b; box-shadow: inset 0 0 0 1.5px #8dffa0; } [aria-checked=true] .sw i::after { transform: translateX(22px); background: #fff; } [aria-checked=true] .sw em { color: #fff; }
.sld { width: ${u(280)}; min-width: 170px; height: 44px; position: relative; touch-action: pan-y; cursor: pointer; margin-right: 3.2em; font-size: ${type(22, 17)}; }
.sld .bar { position: absolute; left: 0; right: 0; top: 50%; height: 8px; margin-top: -4px; background: rgba(255,255,255,.16); overflow: hidden; border-radius: 2px; }
.sld .bar i { position: absolute; inset: 0; background: linear-gradient(90deg, var(--neon-a), var(--neon-b)); transform-origin: 0 50%; }
.sld .knob { position: absolute; left: 0; right: 0; top: 50%; pointer-events: none; }
.sld .knob::after { content: ''; position: absolute; left: -9px; top: -13px; width: 18px; height: 26px; background: #fff; border-radius: 3px; transform: skewX(-12deg); box-shadow: 0 2px 6px rgba(0,0,0,.6); }
.sld output { position: absolute; left: calc(100% + .7em); top: 50%; margin-top: -.42em; font-variant-numeric: tabular-nums; color: #fff; white-space: nowrap; }
${port} .row { grid-template-columns: 1fr; row-gap: 6px; padding-block: 10px; } ${port} .row .c { justify-self: stretch; } ${port} .seg { flex: 1; } ${port} .seg button { flex: 1 1 0; min-width: 0; padding-inline: .2em !important; }
${port} .row.sw-row { grid-template-columns: 1fr auto; } ${port} .sld { flex: 1; margin-left: 10px; }

/* ---- difficulty and level cards */
.picks { display: grid; grid-template-columns: repeat(3, 1fr); gap: ${u(18)}; padding-top: ${u(8)}; }
.pick { display: flex !important; flex-direction: column; min-height: ${u(150)}; background: rgba(255,255,255,.05) !important; box-shadow: 0 0 0 1px rgba(255,255,255,.16); overflow: hidden; transition: transform .14s, box-shadow .14s; }
.pick:focus { box-shadow: 0 0 0 3px var(--neon-a), 0 10px 30px rgba(255,47,142,.35); transform: translateY(-3px); }
.pick .tx { padding: ${u(14)} ${u(16)} ${u(12)}; display: flex; flex-direction: column; gap: 6px; flex: 1; }
.pick b { font-size: ${type(30, 22)}; font-weight: 600; letter-spacing: .02em; color: #fff; padding-top: .1em; line-height: .95; }
.pick p { margin: 0; font-size: ${type(20, 15)}; line-height: 1.08; color: #c3ccdf; text-wrap: balance; }
.pick .heads { display: flex; gap: 5px; height: ${u(26)}; } .pick .heads span { width: ${u(26)}; opacity: .22; color: #ff6b7a; } .pick .heads .on { opacity: 1; }
.pick .cur { margin-top: auto; font-size: ${type(17, 13)}; letter-spacing: .12em; color: #8fe4ff; }
.pick .art { position: relative; height: ${u(150)}; flex: none; overflow: hidden; }
.pick .art::after { content: ''; position: absolute; inset: auto 0 0; height: 45%; background: linear-gradient(180deg, transparent, rgba(8,10,20,.9)); }
.pick .num { position: absolute; z-index: 1; left: ${u(14)}; bottom: 4px; font-size: ${type(19, 14)}; letter-spacing: .14em; color: #fff; }
.pick .grade { position: absolute; z-index: 1; right: 10px; top: 8px; }
.pick .res { display: flex; justify-content: space-between; gap: 8px; margin-top: auto; font-size: ${type(19, 14)}; color: #aeb8cf; letter-spacing: .04em; } .pick .res strong { font-weight: 500; color: #fff; font-variant-numeric: tabular-nums; }
.pick.locked .art { filter: grayscale(1) brightness(.45); } .pick.locked b { color: #aeb8cf; }
.pick .lk { position: absolute; z-index: 1; left: 50%; top: 50%; width: 34px; height: 34px; margin: -17px; color: #fff; }
${port} .picks { grid-template-columns: 1fr; gap: 10px; } ${port} .pick { min-height: 0; } ${port} .pick:has(.art) { flex-direction: row; } ${port} .pick .art { width: 36%; height: auto; min-height: 108px; }
${land} .picks { gap: 12px; } ${land} .pick .art { height: min(130px, 30vh); } ${land} .pick { min-height: 120px; } ${land} .pick .tx { padding: 8px 12px; gap: 4px; }
.grade { display: grid; place-items: center; width: ${u(48)}; height: ${u(48)}; min-width: 34px; min-height: 34px; font-size: ${type(38, 26)}; font-weight: 700; color: #10131f; background: #ffe14d; padding-top: .16em; transform: rotate(-8deg) skewX(-8deg); box-shadow: 0 2px 10px rgba(0,0,0,.6); }

/* ---- controls */
.ctl { display: grid; grid-template-columns: 1fr 1fr; column-gap: ${u(36)}; }
.ctl .k { display: grid; grid-template-columns: ${u(168)} 1fr; gap: 12px; align-items: center; min-height: ${u(54)}; padding: 6px 0; border-bottom: 1px solid rgba(255,255,255,.08); }
.ctl .k > span { display: flex; flex-wrap: wrap; gap: 4px; font-size: ${type(19, 15)}; }
.ctl .k b { font-weight: 600; font-size: ${type(22, 17)}; letter-spacing: .04em; color: #fff; display: block; padding-top: .14em; } .ctl .k i { font-style: normal; font-size: ${type(18, 14)}; line-height: 1.1; color: #b8c2d8; display: block; margin-top: 1px; }
.tipbox { margin-top: ${u(16)}; padding: ${u(12)} ${u(16)} ${u(8)}; border-left: 3px solid var(--neon-b); background: rgba(47,210,255,.08); font-size: ${type(20, 15)}; line-height: 1.15; color: #dbe6f7; }

.tips { display: grid; grid-template-columns: 1fr 1fr; gap: 0 ${u(24)}; } .sheet p.tipbox { max-width: none; margin: ${u(16)} 0 0; }
${port} .tips { grid-template-columns: 1fr; }
.tipbox b { color: #8fe4ff; font-weight: 600; letter-spacing: .04em; }
${port} .ctl { grid-template-columns: 1fr; } ${land} .ctl .k { grid-template-columns: 124px 1fr; min-height: 44px; padding: 3px 0; } ${port} .ctl .k { grid-template-columns: 128px 1fr; }

/* ---- pause */
.m-pause { position: absolute; inset: 0; display: grid; grid-template-columns: auto minmax(0, ${u(430)}); justify-content: center; align-content: center; gap: ${u(80)}; padding: var(--in-top) var(--in-right) var(--in-bottom) var(--in-left); }
.m-pause h2 { margin: 0 0 ${u(12)} ${u(18)}; font-size: ${type(76, 40)}; line-height: .85; font-weight: 700; letter-spacing: .06em; color: #fff; }
.stat { align-self: center; background: rgba(10,12,24,.8); box-shadow: 0 0 0 1px rgba(255,255,255,.12); padding: ${u(18)} ${u(22)} ${u(12)}; }
.stat h3 { margin: 0 0 8px; font-size: ${type(20, 14)}; font-weight: 500; letter-spacing: .12em; color: #8fe4ff; }
.stat .ln { display: flex; align-items: center; gap: 10px; min-height: ${u(42)}; font-size: ${type(23, 16)}; border-top: 1px solid rgba(255,255,255,.08); }
.stat .ln svg { width: ${u(26)}; height: ${u(26)}; min-width: 18px; } .stat .ln .v { margin-left: auto; color: #fff; font-weight: 500; font-variant-numeric: tabular-nums; text-align: right; padding-top: .12em; } .stat .ln .n { color: #c3ccdf; padding-top: .12em; } .stat .ln.ok .v { color: #9dffa8; }
.stat .ico { display: block; flex: none; }
${land} .m-pause { gap: 30px; grid-template-columns: auto minmax(0, 300px); } ${land} .m-pause h2 { font-size: 34px; margin-bottom: 2px; } ${land} .stat { padding: 10px 14px 6px; } ${land} .stat .ln { min-height: 32px; } ${land} .m-pause .it { min-height: 44px; padding-top: 9px; }
${port} .m-pause { grid-template-columns: minmax(0, 1fr); gap: 26px; padding-inline: 24px; } ${port} .m-pause h2 { text-align: center; margin-left: 0; } ${port} .m-pause .m-list { align-items: stretch; } ${port} .m-pause .it { justify-content: center; min-height: 50px; }
.ui-tight .m-pause { gap: ${u(40)}; }
.m-pause .m-hint { right: calc(var(--in-right) + ${u(10)}); }

/* ---- result cards */
.tally { width: 100%; font-variant-numeric: tabular-nums; }
.tally .tr { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; min-height: ${u(38)}; padding-top: ${u(9)}; font-size: ${type(25, 17)}; letter-spacing: .04em; border-bottom: 1px solid rgba(255,255,255,.08); opacity: 0; transform: translateX(-14px); transition: opacity .2s, transform .2s; }
.tally .tr.in { opacity: 1; transform: none; }
.tally .tr span { color: #c3ccdf; } .tally .tr b { font-weight: 500; color: #fff; } .tally .tr em { font-style: normal; color: #8fe4ff; margin-left: .7em; }
.tally .tr.total { font-size: ${type(34, 24)}; border-bottom: 0; } .tally .tr.total b { font-weight: 600; } .tally .tr.total span { color: #fff; }
.result { display: grid; grid-template-columns: 1fr auto; gap: ${u(34)}; align-items: center; }
.sheet:not(.full) .m-body { scrollbar-width: none; }
.rank { min-width: ${u(190)}; text-align: center; opacity: 0; } .rank.in { opacity: 1; }
.rank b { display: block; font-size: ${type(170, 92)}; line-height: .82; font-weight: 700; color: #ffe14d; padding-top: .1em; transform: skewX(-8deg); text-shadow: 0 ${u(4)} 0 #7a4a00, 0 0 ${u(30)} rgba(255,180,40,.55); }
.rank span { font-size: ${type(19, 13)}; letter-spacing: .16em; color: #c3ccdf; } .rank .new { display: block; white-space: nowrap; color: #9dffa8; margin-top: 6px; }
:is(${land}, ${port}) .rank { min-width: 110px; } ${land} .rank b { font-size: 80px; line-height: .9; } ${land} .rank .new { margin-top: 0; } ${land} .tally .tr { min-height: 27px; padding-top: 5px; } ${port} .result { grid-template-columns: 1fr; } ${port} .rank { justify-self: center; }
@media (max-height: 345px) { ${land} .result { align-items: end; } } /* the list scrolls: grade and total stay together */
.sheet p { font-size: ${type(22, 17)}; line-height: 1.22; letter-spacing: .01em; color: #cfd7e8; margin: 0 0 .7em; max-width: 68ch; }
.sheet p.lead { font-family: var(--font-type); font-size: ${type(21, 16)}; color: #f3e9da; line-height: 1.4; text-wrap: balance; }
.win h2 { font-size: ${type(84, 48)}; } .win .m-head { align-items: flex-end; } .over { font-size: ${type(24, 18)}; color: #c3ccdf; } .over strong { color: #fff; font-weight: 600; }

/* ---- hi-scores and name entry */
.names { font-family: var(--font-mono); font-size: ${type(20, 15)}; letter-spacing: .06em; }
.names .r { display: flex; gap: 16px; min-height: ${u(34)}; align-items: center; color: #b9d9ee; border-bottom: 1px solid rgba(255,255,255,.06); padding-inline: 8px; } .names .r span:nth-child(2) { flex: 1; } .names .r:nth-child(-n+3) { color: #fff; }
.names .r.me { background: #ffe14d; color: #10131f; } .names .r.me span:nth-child(2)::after { content: ' ◀ YOU'; }
${land} .names { columns: 2; column-gap: 28px; } ${land} .names .r { min-height: 34px; break-inside: avoid; }
.slots { display: flex; justify-content: center; gap: ${u(8)}; margin: ${u(4)} 0 ${u(14)}; }
.slots span { width: ${u(52)}; height: ${u(62)}; min-width: 28px; min-height: 38px; display: grid; place-items: center; font-family: var(--font-mono); font-size: ${type(38, 26)}; color: #fff; background: rgba(255,255,255,.06); border-bottom: 3px solid #59627f; }
.slots span.at { border-bottom-color: var(--neon-a); background: rgba(255,47,142,.18); }
.keys { display: grid; grid-template-columns: repeat(10, 1fr); gap: 6px; }
.keys button { min-height: 46px; text-align: center; font-size: ${type(25, 21)}; background: rgba(255,255,255,.08) !important; box-shadow: 0 0 0 1px rgba(255,255,255,.12); padding-top: .16em !important; }
.keys button:focus { background: #d8156f !important; box-shadow: 0 0 0 2px #fff; } .keys button:active { background: #ff2f8e !important; }
.keys .w2 { grid-column: span 2; } .keys button svg { width: 24px; height: 24px; margin: -.12em auto 0; }
${port} .keys { grid-template-columns: repeat(8, 1fr); gap: 4px; } ${land} .keys { grid-template-columns: repeat(14, 1fr); gap: 4px; } ${land} .keys button { min-height: 44px; }
${land} .slots { margin: 0 0 8px; } ${land} .slots span { height: 40px; width: 36px; }

/* ---- loading */
.loading { position: absolute; inset: 0; z-index: 40; background: #05060c; opacity: 0; visibility: hidden; transition: opacity .4s, visibility 0s .4s; overflow: hidden; }
.loading.on { opacity: 1; visibility: visible; transition: opacity .18s; }
.loading .art { position: absolute; inset: 0; } .loading .art::after { content: ''; position: absolute; inset: 0; background: linear-gradient(0deg, #05060c 8%, rgba(5,6,12,.86) 40%, rgba(5,6,12,.1) 82%); }
.loading .art > svg { will-change: transform; animation: l-drift 14s ease-out both; }
@keyframes l-drift { from { transform: scale(1.1) translateX(1.6%); } to { transform: scale(1.02); } }
.loading .in { position: absolute; left: calc(var(--in-left) + ${u(36)}); right: calc(var(--in-right) + ${u(36)}); bottom: calc(var(--in-bottom) + ${u(34)}); }
.loading .no { font-size: ${type(28, 18)}; letter-spacing: .16em; color: #ff8ac4; }
.loading h2 { margin: .02em 0 .1em; font-size: ${type(104, 50)}; line-height: .86; font-weight: 700; letter-spacing: .01em; color: #fff; text-wrap: balance; }
.loading .tip { font-size: ${type(25, 17)}; line-height: 1.16; color: #dbe3f3; max-width: 62ch; min-height: 2.4em; } .loading .tip b { color: #8fe4ff; font-weight: 600; letter-spacing: .06em; margin-right: .5em; }
.loading .prog { height: 4px; background: rgba(255,255,255,.16); margin-top: ${u(18)}; overflow: hidden; } .loading .prog i { display: block; height: 100%; background: linear-gradient(90deg, var(--neon-a), var(--neon-b)); transform-origin: 0 50%; transform: scaleX(0); will-change: transform; }
:is(${land}, ${port}) .loading .in { left: calc(var(--in-left) + 10px); right: calc(var(--in-right) + 10px); bottom: calc(var(--in-bottom) + 18px); }
.fps { position: absolute; z-index: 30; left: var(--in-left); bottom: var(--in-bottom); font: 12px/1.3 var(--font-mono); letter-spacing: .04em; color: #d6ffdc; background: rgba(4,6,12,.72); padding: 2px 6px; pointer-events: none; }
:is(${land}, ${port}) .menu.on ~ .fps { visibility: hidden; }
.ui-touch .fps { left: 50%; bottom: auto; top: calc(var(--in-top) + 58px); translate: -50% 0; }

@media (prefers-reduced-motion: reduce) {
  .menu.on > *, .loading .art > svg { animation: none; }
  .menu *, .menu *::before { transition-duration: .01s !important; }
}
`;
