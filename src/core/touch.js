// On-screen controls for phones and tablets: a floating analog stick (or a fixed 8-way pad) under
// one thumb and an arc of action buttons under the other. All pointers are hit-tested here, in
// JS, against the circles laid out by layout(): thumbs are imprecise, so a touch goes to the
// nearest button within reach, can slide from one button to the next and never depends on which
// element the browser thinks it is over. Everything that moves while playing animates transform
// and opacity only, one compositor layer per control, so the controls never re-raster.
import { input } from './input.js';
import { settings } from './settings.js';
import { isTouchDevice } from './quality.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const DEG = Math.PI / 180;

// Icons, drawn for this game on a 48 x 48 grid.
const svg = (body) => `<svg viewBox="0 0 48 48" aria-hidden="true">${body}</svg>`;
const ICON = {
  // a sight whose vertical ticks are a pair of fangs
  gun: svg('<path class="l" stroke-width="3.8" d="M14 11a17 17 0 0 0 0 26M34 11a17 17 0 0 1 0 26"/><path d="M19.6 3h8.8L24 17zM19.6 45h8.8L24 31zM24 20.2l3.8 3.8-3.8 3.8-3.8-3.8z"/>'),
  headbutt: svg('<path d="M4 26C4 16.5 10.5 9 19.5 9c7 0 11.8 4.5 12.4 10.5H18.5c.4 4.5 2.5 6.5 6 6.5h9.3l.7 1.5-3.5 1v4.5c0 3-1.8 4.5-4.5 4.5H23V43H9.5v-8C6 32.5 4 29.5 4 26z"/><path d="M36.5 14.5L43 4l-1 11.5zM38 21l9.5-1.8-8.6 6.3zM29.5 9.5L31.5 1l3 9.5z"/>'),
  knife: svg('<path d="M18 26L39 5c4 7 2 13-3 18L24 33z"/><path class="l" stroke-width="3.6" d="M13.5 24.5l11 11"/><path class="l" stroke-width="5.6" d="M15 34l-7 7"/>'),
  jump: svg('<path d="M24 5l17 17-5.4 5.4L24 15.8 12.4 27.4 7 22z"/><path opacity=".62" d="M24 21.5l11 11-4.6 4.6-6.4-6.4-6.4 6.4-4.6-4.6z"/><path class="l" opacity=".62" stroke-width="3.4" d="M13 42.5h22"/>'),
  dodge: svg('<path d="M27.5 7.5L44 24 27.5 40.5l-5.6-5.6L32.8 24 21.9 13.1z"/><path class="l" stroke-width="3.8" d="M9 15.5h8.5M4 24h17M9 32.5h8.5" opacity=".7"/>'),
  grenade: svg('<path d="M14.5 22.5c4-3.3 15-3.3 19 0 4.3 4 4.8 10.2 2 15C33 42 29 45 24 45s-9-3-11.5-7.5c-2.8-4.8-2.3-11 2-15z"/><path d="M18.5 11h11v7h-11z"/><path class="l" stroke-width="3.2" d="M30 12.5c6 .3 9.5 4 10.2 10.5"/><circle class="l" stroke-width="2.8" cx="12.5" cy="10.5" r="5"/><path class="k" d="M12 31.5h24M20 22v20M28 22v20"/>'),
  // a drop of blood with a snake's slit pupil
  rage: svg('<path fill-rule="evenodd" d="M24 2.5C32.5 14 39 21 39 30a15 15 0 0 1-30 0C9 21 15.5 14 24 2.5zM24 17c-3.6 4.6-5 8.4-5 12.3s1.4 7.7 5 12.2c3.6-4.5 5-8.3 5-12.2S27.6 21.6 24 17z"/>'),
  pause: svg('<path d="M15.5 11h7l-2 26h-7zM28.5 11h7l-2 26h-7z"/>'),
};

// The action cluster, in px at scale 1, measured from the bottom right safe corner. FIRE sits
// where a relaxed thumb rests; the others follow the thumb's sweep around it, most used first.
//   drag   the button doubles as an aiming stick
//   slide  a thumb already on another button can roll onto this one (the limited resources,
//          grenades and Cold Blood, need a deliberate press)
const BUTTONS = {
  fire: { x: -61, y: -61, r: 45, slop: 24, drag: true, slide: true, icon: ICON.gun + ICON.headbutt + ICON.knife, label: 'FIRE' },
  jump: { x: -157, y: -76, r: 36, slop: 12, slide: true, icon: ICON.jump, label: 'JUMP' },
  dodge: { x: -114, y: -140, r: 30, slop: 10, slide: true, icon: ICON.dodge, label: 'DODGE', ring: true },
  grenade: { x: -47, y: -152, r: 27, slop: 9, drag: true, icon: ICON.grenade, label: 'THROW' },
  rage: { x: -86, y: -208, r: 29, slop: 10, icon: ICON.rage, label: 'COLD', ring: true },
};
const CLUSTER_W = 194, CLUSTER_H = 238;
const STICK = { x: 86, y: -90, r: 60, knob: 28, travel: 46, pad: 68 };
const AIM_START = 16, AIM_STOP = 9, AIM_LEASH = 50; // px of drag, independent of the control size
const TAKE_IDLE = 16, TAKE_OVER = 40; // px a second touch must drag to get the stick from one at rest, or in use
const LEARN = 3; // a button shows its name until it has been used this often

const CSS = `
#touch { position: absolute; inset: 0; z-index: 7; pointer-events: none; overflow: hidden; contain: strict; -webkit-touch-callout: none; }
#touch .safe { position: absolute; visibility: hidden; padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); }
.tc { position: absolute; width: var(--d); height: var(--d); margin: calc(var(--d) / -2) 0 0 calc(var(--d) / -2); padding: 0; border: 0; background: none; color: #f2f6ff; pointer-events: none; will-change: transform, opacity;
  opacity: 0; visibility: hidden; transition: opacity .22s, visibility 0s linear .22s; }
body[data-mode="game"][data-device="touch"] .tc { opacity: calc(var(--to, .85) * var(--dim, 1)); visibility: visible; transition: opacity .22s; }
#touch.cine .tc { opacity: 0; visibility: hidden; transition: opacity .4s, visibility 0s linear .4s; }
.tc > * { position: absolute; inset: 0; border-radius: 50%; }
.tc .face { background: radial-gradient(circle at 50% 22%, rgba(196,214,255,.24), rgba(30,36,58,.36) 46%, rgba(6,8,16,.5) 100%); border: 1.5px solid rgba(226,236,255,.42); box-shadow: inset 0 1.5px 0 rgba(255,255,255,.28), 0 0 0 1px rgba(2,3,8,.35); box-sizing: border-box; }
.tc .lit { opacity: 0; background: radial-gradient(circle, rgba(255,255,255,.5) 0%, rgba(150,215,255,.36) 62%, rgba(255,255,255,.75) 100%); transition: opacity .2s; }
.tc-btn { --press: 1; }
.tc-btn > .body { transition: transform .16s cubic-bezier(.2,1.6,.4,1); will-change: transform; }
.tc-btn .body > * { position: absolute; inset: 0; border-radius: 50%; }
.tc-btn.on > .body { transform: scale(.9); transition-duration: .05s; }
.tc-btn.on .lit { opacity: 1; transition-duration: .03s; }
.tc svg { position: absolute; left: 24%; top: 24%; width: 52%; height: 52%; fill: currentColor; overflow: visible; transition: opacity .2s; }
.tc svg .l { fill: none; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; }
.tc svg .k { fill: none; stroke: rgba(8,10,20,.62); stroke-width: 2.2; }
.tc .ico { transition: transform .3s; }
.tc .lbl { inset: auto -8px 13% -8px; border-radius: 0; text-align: center; font: 500 max(11px, calc(var(--d) * .165))/1 var(--font-display, sans-serif); letter-spacing: .05em; text-indent: .05em; color: #fff; text-shadow: 0 1px 2px rgba(0,0,0,.8); opacity: 0; transition: opacity .3s; }
#touch.tablet .lbl { bottom: 10%; font-size: max(14px, calc(var(--d) * .165)); } /* read from further away */
.tc-btn.learn .lbl { opacity: .95; }
.tc-btn.learn .ico { transform: translateY(-9%) scale(.86); }
.tc-fire .face { background: radial-gradient(circle at 50% 22%, rgba(255,150,180,.42), rgba(196,20,74,.38) 50%, rgba(70,2,30,.5) 100%); border-color: rgba(255,160,190,.75); }
.tc-fire .lit { background: radial-gradient(circle, rgba(255,238,220,.75) 0%, rgba(255,84,120,.5) 62%, rgba(255,200,210,.9) 100%); }
.tc-fire .ico svg { left: 23%; top: 23%; width: 54%; height: 54%; opacity: 0; }
.tc-fire[data-w="gun"] svg:nth-child(1), .tc-fire[data-w="headbutt"] svg:nth-child(2), .tc-fire[data-w="knife"] svg:nth-child(3) { opacity: 1; }
.tc-grenade { color: #e6efbd; }
.tc-rage { color: #a5ecff; }
.tc-rage .face { background: radial-gradient(circle at 50% 22%, rgba(150,230,255,.32), rgba(12,62,96,.4) 50%, rgba(3,16,34,.54) 100%); }
.tc-pause svg { left: 25%; top: 25%; width: 50%; height: 50%; }
.tc .aimer { inset: -18%; opacity: 0; transition: opacity .12s; will-change: transform, opacity; }
.tc .aimer svg { left: 0; top: 0; width: 100%; height: 100%; color: #ffd9e2; }
.tc .nub { left: 50%; top: 50%; right: auto; bottom: auto; width: 34%; height: 34%; margin: -17% 0 0 -17%; opacity: 0; background: radial-gradient(circle at 40% 32%, #fff, #ffb3c6 60%, #ff6d92 100%); transition: opacity .1s; will-change: transform, opacity; }
.tc-grenade .aimer svg { color: #e6efbd; } .tc-grenade .nub { background: radial-gradient(circle at 40% 32%, #fff, #dbe8a0 60%, #a9bd5a 100%); }
.tc-btn.aim .aimer, .tc-btn.aim .nub { opacity: 1; }
.tc-btn.aim .ico { opacity: .35; }
.tc .badge { left: auto; bottom: auto; right: -12%; top: -12%; width: 20px; height: 20px; font: 600 16px/21px var(--font-display, sans-serif); text-align: center; background: #dfeaa9; color: #12160a; box-shadow: 0 0 0 1.5px rgba(6,8,16,.7); }
.tc-grenade.empty { --dim: .42; } .tc-grenade.empty .badge { background: #8a8f7c; }
/* Radial meters. Each half of the ring sits in its own clipped half and is swept by rotation, so
   a filling ring is two transforms rather than a repaint. */
.tc .ring { inset: -5px; opacity: 1; transition: opacity .25s; }
.tc .ring::before { content: ''; position: absolute; inset: 0; border-radius: 50%; border: 3px solid rgba(6,8,16,.5); }
.tc .ring b { position: absolute; top: 0; width: 50%; height: 100%; overflow: hidden; } .tc .ring b:first-child { left: 50%; } .tc .ring b:last-child { left: 0; }
.tc .ring i { position: absolute; top: 0; width: 200%; height: 100%; box-sizing: border-box; border-radius: 50%; border: 3px solid transparent; border-top-color: var(--ringc); border-right-color: var(--ringc); will-change: transform; }
.tc .ring b:first-child i { right: 0; } .tc .ring b:last-child i { left: 0; }
.tc-dodge { --ringc: #8fe4ff; } .tc-rage { --ringc: #58d8ff; }
.tc-dodge.idle .ring { opacity: 0; }
.tc-dodge:not(.idle) .ico { opacity: .5; }
.tc .halo { inset: -12px; opacity: 0; background: radial-gradient(circle, transparent 54%, rgba(88,216,255,.85) 60%, rgba(88,216,255,.28) 66%, transparent 71%); }
.tc-rage { --dim: .5; } .tc-rage.some { --dim: .72; } .tc-rage.ready, .tc-rage.live { --dim: 1.15; }
.tc-rage.ready .halo { animation: tc-pulse 1.15s ease-out infinite; }
.tc-rage.ready .ico { color: #fff; }
.tc-rage.live .lit { opacity: .75; } .tc-rage.live { --ringc: #fff; }
@keyframes tc-pulse { 0% { opacity: .95; transform: scale(.94); } 80%, 100% { opacity: 0; transform: scale(1.38); } }
/* movement: the whole stick floats to the thumb, the knob rides on it */
.tc-stick { --dim: .5; } .tc-stick.live { --dim: 1; }
.tc-stick .face { background: radial-gradient(circle, rgba(10,13,24,.34) 0 38%, rgba(20,26,44,.28) 60%, rgba(120,190,255,.16) 88%, rgba(6,8,16,.34) 100%); }
.tc-stick .knob { left: 50%; top: 50%; right: auto; bottom: auto; width: var(--k); height: var(--k); margin: calc(var(--k) / -2); will-change: transform; background: radial-gradient(circle at 50% 26%, rgba(255,255,255,.62), rgba(150,176,220,.5) 45%, rgba(40,52,84,.62) 100%); border: 1.5px solid rgba(255,255,255,.6); box-sizing: border-box; box-shadow: 0 0 0 2px rgba(4,6,12,.32); }
.tc-stick .knob::after { content: ''; position: absolute; inset: 24%; border-radius: 50%; border: 1.5px solid rgba(12,18,34,.38); }
body[data-mode] .tc.tc-stick.easing, .tc-stick.easing .knob { transition: transform .2s cubic-bezier(.2,.8,.3,1), opacity .3s; }
.tc .chev, .tc .arm { position: absolute; inset: 0; border-radius: 0; }
.tc .chev { opacity: .5; }
.tc .chev::before { content: ''; position: absolute; left: 50%; top: 7%; width: 9px; height: 9px; margin-left: -5.75px; border: solid #eaf2ff; border-width: 2.5px 0 0 2.5px; border-radius: 1px; transform: rotate(45deg); }
.tc .chev.r { transform: rotate(90deg); } .tc .chev.d { transform: rotate(180deg); } .tc .chev.l { transform: rotate(-90deg); }
.tc-stick.climb .chev.u, .tc-stick.climb .chev.d, .tc-dpad.climb .chev.u, .tc-dpad.climb .chev.d { animation: tc-climb .9s ease-in-out infinite; }
@keyframes tc-climb { 50% { opacity: .15; } }
.tc-dpad { --dim: .72; } .tc-dpad.live { --dim: 1; }
.tc-dpad .face { background: radial-gradient(circle, rgba(10,13,24,.42), rgba(16,20,34,.3) 70%, rgba(6,8,16,.4)); border-color: rgba(226,236,255,.26); }
.tc-dpad .cross { will-change: transform; transition: transform .08s; border-radius: 0; }
.tc-dpad .cross svg { left: 8%; top: 8%; width: 84%; height: 84%; }
.tc-dpad .cross .cs { fill: rgba(150,176,220,.3); stroke: rgba(236,243,255,.6); stroke-width: .7; }
.tc-dpad .arm { opacity: 0; transition: opacity .1s; }
.tc-dpad .arm::before { content: ''; position: absolute; left: 36.5%; top: 8.5%; width: 27%; height: 30%; border-radius: 9px 9px 4px 4px; background: linear-gradient(180deg, rgba(255,255,255,.8), rgba(120,205,255,.35)); }
.tc-dpad .arm.on { opacity: .85; transition-duration: .02s; }
.tc-dpad .arm.r { transform: rotate(90deg); } .tc-dpad .arm.d { transform: rotate(180deg); } .tc-dpad .arm.l { transform: rotate(-90deg); }
.tc-dpad .chev::before { top: 15%; }
@media (prefers-reduced-motion: reduce) { .tc-rage.ready .halo { animation: none; opacity: .8; } .tc .chev { animation: none !important; } }
`;

const RING = '<span class="ring"><b><i></i></b><b><i></i></b></span>';
const AIMER = `<span class="aimer"><svg viewBox="-60 -60 120 120" aria-hidden="true"><path d="M44.2 -22.5A49.6 49.6 0 0 1 44.2 22.5L40.6 20.7A45.6 45.6 0 0 0 40.6 -20.7z"/><path d="M48.6 -10L60 0 48.6 10z"/></svg></span><span class="nub"></span>`;
const CHEVRONS = '<span class="chev u"></span><span class="chev r"></span><span class="chev d"></span><span class="chev l"></span>';

class TouchControls {
  constructor() {
    this.root = null;
    this.pointers = new Map(); // pointerId -> { id, kind: 'stick' | 'btn' | 'free', b, x, y, ox, oy, slid, walks: landed where the stick is }
    this.buttons = [];
    this.aimVec = { x: 1, y: 0 };
    this.shown = {};           // last values drawn by setContext
    this.move = { ox: 0, oy: 0, kx: 0, ky: 0 };
    this.nearLadder = false;
    this.safe = { t: 0, r: 0, b: 0, l: 0 };
    this.w = this.h = 0;
    this.drawn = false;
    this.box = null;           // see layout()
    this.onLayout = null;      // called with it whenever it changes
    this.draw = this.draw.bind(this);
  }

  // ------------------------------------------------------------- build

  build(ui) {
    if (this.root) return this;
    const css = document.createElement('style');
    css.textContent = CSS;
    document.head.appendChild(css);
    const root = this.root = document.createElement('div');
    root.id = 'touch';
    const button = (a, d) => `<div class="tc tc-btn tc-${a}${d.label ? ' learn' : ''}" data-a="${a}" aria-hidden="true">${d.halo || ''}<span class="body"><span class="face"></span><span class="lit"></span><span class="ico">${d.icon}</span><span class="lbl">${d.label || ''}</span></span>${d.ring ? RING : ''}${d.drag ? AIMER : ''}${a === 'grenade' ? '<span class="badge"></span>' : ''}</div>`;
    root.innerHTML = `<div class="safe"></div>
      <div class="tc tc-stick" aria-hidden="true"><span class="face"></span>${CHEVRONS}<span class="knob"></span></div>
      <div class="tc tc-dpad" aria-hidden="true"><span class="face"></span><span class="cross">${svg('<path class="cs" d="M19 1.5h10q2.5 0 2.5 2.5v12.5H44q2.5 0 2.5 2.5v10q0 2.5-2.5 2.5H31.5V44q0 2.5-2.5 2.5H19q-2.5 0-2.5-2.5V31.5H4q-2.5 0-2.5-2.5V19q0-2.5 2.5-2.5h12.5V4q0-2.5 2.5-2.5z"/>')}<span class="arm u"></span><span class="arm r"></span><span class="arm d"></span><span class="arm l"></span>${CHEVRONS}</span></div>
      ${Object.entries(BUTTONS).map(([a, d]) => button(a, a === 'rage' ? { ...d, halo: '<span class="halo"></span>' } : d)).join('')}
      <button type="button" class="tc tc-btn tc-pause" data-a="pause" aria-label="Pause"><span class="body"><span class="face"></span><span class="lit"></span><span class="ico">${ICON.pause}</span></span></button>`;
    ui.appendChild(root);
    this.probe = root.querySelector('.safe');
    this.stick = root.querySelector('.tc-stick');
    this.knob = root.querySelector('.knob');
    this.dpad = root.querySelector('.tc-dpad');
    this.cross = root.querySelector('.cross');
    this.arms = Object.fromEntries(['u', 'r', 'd', 'l'].map((k) => [k, this.dpad.querySelector('.arm.' + k)]));
    for (const el of root.querySelectorAll('.tc-btn')) {
      const a = el.dataset.a, d = BUTTONS[a] || {};
      const b = { action: a, el, def: d, x: 0, y: 0, r: 0, slop: 0, ids: new Set(), uses: 0, aim: null, popping: null, body: el.querySelector('.body'), aimer: el.querySelector('.aimer'), nub: el.querySelector('.nub'), ring: el.querySelectorAll('.ring i') };
      this.buttons.push(b);
      this[a] = b;
    }
    this.fire.el.dataset.w = 'headbutt';
    this.badge = this.grenade.el.querySelector('.badge');
    this.dodge.el.classList.add('idle');
    // assistive tech and switch control click the button without any touch on it
    this.pause.el.addEventListener('click', (e) => { if (e.detail === 0) this.tap('pause'); });
    this.setContext({});
    this.layout();
    this.listen();
    return this;
  }

  listen() {
    // on window, so a finger that went down on the canvas, the HUD or a menu that has since
    // closed is still followed to its end
    window.addEventListener('pointerdown', (e) => this.onDown(e));
    window.addEventListener('pointermove', (e) => this.onMove(e));
    window.addEventListener('pointerup', (e) => this.onUp(e, false));
    window.addEventListener('pointercancel', (e) => this.onUp(e, true));
    // no text loupe, callout, double-tap zoom, rubber-banding or emulated mouse during play
    const block = (e) => { if (input.mode === 'game' && e.cancelable && !input.ownsTap(e.target)) e.preventDefault(); };
    for (const t of ['touchstart', 'touchmove', 'touchend']) window.addEventListener(t, block, { passive: false });
    document.addEventListener('selectstart', (e) => { if (input.mode === 'game') e.preventDefault(); });
    input.onRelease(() => this.reset());
    const relayout = () => {
      if (this.pending) return;
      this.pending = requestAnimationFrame(() => { this.pending = 0; this.layout(); });
    };
    window.addEventListener('resize', relayout);
    // iOS settles the size and the safe areas a moment after the rotation event
    window.addEventListener('orientationchange', () => { this.drop(); relayout(); setTimeout(relayout, 350); });
    for (const k of ['touchMove', 'touchScale', 'touchOpacity', 'touchSwap']) settings.on(k, () => { this.drop(); this.layout(); });
  }

  // ------------------------------------------------------------- layout

  layout() {
    const w = this.root.clientWidth, h = this.root.clientHeight;
    if (!w || !h) return;
    // a rotation moves every control from under the thumbs: let go of all of them
    if (this.w && (this.w > this.h) !== (w > h)) this.drop();
    this.w = w; this.h = h;
    const cs = getComputedStyle(this.probe), px = (v) => parseFloat(v) || 0;
    const safe = this.safe = { t: px(cs.paddingTop), r: px(cs.paddingRight), b: px(cs.paddingBottom), l: px(cs.paddingLeft) };
    const short = Math.min(w, h), portrait = h > w, tablet = short >= 600;
    const swap = settings.get('touchSwap'), dpad = settings.get('touchMove') === 'dpad';

    // Size by the thumb, not by the screen: phones differ little, a tablet gets ~15-25 % more
    // (its px are physically larger too), then whatever the player asked for, as far as it fits.
    const room = portrait ? h * 0.38 - safe.b : h - safe.t - safe.b - 68; // below the pause button
    let s = (tablet ? clamp(0.9 + short / 3000, 1.1, 1.25) : clamp(short / 370, 0.86, 1.08)) * settings.get('touchScale');
    s = Math.min(s, (room - 4) / CLUSTER_H, (w - safe.l - safe.r) / (CLUSTER_W + STICK.x + STICK.r + 6));
    this.scale = s;
    // Phones are held at the bottom corners. A tablet is held by its sides, so its controls move
    // up to where those thumbs are; in portrait everything stays in the lower 38 %.
    const lift = portrait ? clamp(room - CLUSTER_H * s - 4, 0, tablet ? h * 0.14 : h * 0.045) : tablet ? h * 0.14 : 0;
    const edge = tablet ? 8 : portrait ? -6 : 0;
    const left = safe.l + edge, right = w - safe.r - edge, bottom = h - safe.b - lift;

    for (const b of this.buttons) {
      const d = b.def;
      if (b === this.pause) {
        // always at the top right, where the HUD keeps a corner free for it
        b.r = 24; b.slop = 10; b.x = w - safe.r - 32; b.y = safe.t + 32;
      } else {
        b.r = d.r * s; b.slop = d.slop * s;
        b.x = swap ? left - d.x * s : right + d.x * s;
        b.y = bottom + d.y * s;
      }
      this.place(b.el, b.x, b.y, b.r * 2);
    }
    const S = this.S = { x: swap ? right - STICK.x * s : left + STICK.x * s, y: bottom + STICK.y * s, r: STICK.r * s, pad: STICK.pad * s, travel: STICK.travel * s };
    this.place(this.stick, S.x, S.y, S.r * 2);
    this.stick.style.setProperty('--k', `${Math.round(STICK.knob * 2 * s)}px`);
    this.place(this.dpad, S.x, S.y, S.pad * 2);
    this.stick.hidden = dpad;
    this.dpad.hidden = !dpad;
    this.isDpad = dpad;
    // where a thumb landing on nothing in particular means "move"
    const far = portrait ? w - (CLUSTER_W + 4) * s - safe.r - edge : w * 0.46;
    this.zone = { x0: swap ? w - far : 0, x1: swap ? w : far, y0: portrait ? h * 0.5 : safe.t + 64 };
    this.root.style.setProperty('--to', settings.get('touchOpacity'));
    this.root.classList.toggle('tablet', tablet);
    this.restStick(false);
    // the corner the buttons take, measured from the edges of the screen; `w` is the reach of
    // the topmost one, which is what anything beside the cluster has to clear
    this.box = { w: (BUTTONS.rage.r - BUTTONS.rage.x) * s + edge + (swap ? safe.l : safe.r), h: CLUSTER_H * s + lift + safe.b, swap };
    this.onLayout?.(this.box);
  }

  place(el, x, y, d) {
    el.style.left = `${x.toFixed(1)}px`;
    el.style.top = `${y.toFixed(1)}px`;
    el.style.setProperty('--d', `${Math.round(d)}px`);
  }

  // ------------------------------------------------------------- pointers

  onDown(e) {
    if (!input.isTouchEvent(e) || input.mode !== 'game' || input.ownsTap(e.target)) return;
    if (input.mouseIsTouch && e.pointerType === 'mouse') e.preventDefault();
    try { e.target.setPointerCapture(e.pointerId); } catch (err) { /* already gone */ }
    const p = { id: e.pointerId, kind: 'free', b: null, x: e.clientX, y: e.clientY, ox: e.clientX, oy: e.clientY, slid: false, aiming: false, walks: false };
    this.pointers.set(p.id, p);
    const b = this.hit(p.x, p.y);
    if (b) this.press(b, p);
    else if (this.inZone(p.x, p.y)) {
      p.walks = true;
      // the heel of the hand or a stray tap does not stop a run; a finger set on the pad itself steers
      if (!this.pushing || this.onPad(p)) this.grab(p);
    }
  }

  onMove(e) {
    let p = this.pointers.get(e.pointerId);
    if (!p) {
      // A thumb left resting on the stick through a pause or a cutscene takes hold again as soon
      // as it moves. Buttons need a new press.
      if (!e.buttons || !input.isTouchEvent(e) || input.mode !== 'game' || this.mover || !this.inZone(e.clientX, e.clientY) || this.hit(e.clientX, e.clientY)) return;
      p = { id: e.pointerId, kind: 'free', b: null, x: e.clientX, y: e.clientY, ox: e.clientX, oy: e.clientY, slid: false, aiming: false, walks: true };
      this.pointers.set(p.id, p);
      this.grab(p);
    }
    p.x = e.clientX;
    p.y = e.clientY;
    if (p.kind === 'stick') this.steer(p);
    else if (p.walks) { if (Math.hypot(p.x - p.ox, p.y - p.oy) > (this.pushing ? TAKE_OVER : TAKE_IDLE)) this.grab(p); }
    else if (p.b && p.b.def.drag) this.aim(p);
    else if (p.b !== this.pause) this.slide(p);
  }

  onUp(e, cancelled) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    this.pointers.delete(p.id);
    if (p.kind === 'stick') {
      this.letGo();
      const q = [...this.pointers.values()].filter((o) => o.walks && this.onPad(o)).pop();
      if (q) this.grab(q); // two fingers on the pad: the one still down goes on
    } else if (p.b) {
      const b = p.b;
      this.release(p);
      // pausing waits for the finger to lift, still on the button, like any other menu button
      if (b === this.pause && !cancelled && Math.hypot(e.clientX - b.x, e.clientY - b.y) < b.r + b.slop + 8) this.tap('pause');
    }
  }

  tap(action) {
    input.setTouch(action, true);
    input.setTouch(action, false);
  }

  inZone(x, y) {
    const z = this.zone;
    if (y < z.y0 || x < z.x0 || x > z.x1) return false;
    return !this.isDpad || Math.hypot(x - this.S.x, y - this.S.y) < this.S.pad * 1.7;
  }

  /** On the 8-way pad: a finger that presses it, not one that only lies near it. */
  onPad(p) { return this.isDpad && Math.hypot(p.x - this.S.x, p.y - this.S.y) < this.S.pad; }

  /** The button under a finger: the nearest rim wins, within each button's tolerance. */
  hit(x, y, sliding = false) {
    let best = null, bd = Infinity;
    for (const b of this.buttons) {
      if (sliding && !b.def.slide) continue;
      const d = Math.hypot(x - b.x, y - b.y) - b.r;
      if (d < bd && d <= (sliding ? 2 : b.slop)) { bd = d; best = b; }
    }
    return best;
  }

  /** Lets go of everything, as if every finger had lifted. */
  drop() {
    for (const p of [...this.pointers.values()]) {
      if (p.kind === 'stick') this.letGo(); else if (p.b) this.release(p);
    }
    this.pointers.clear();
  }

  /** The input core has dropped all held actions (pause, focus loss): match it. */
  reset() {
    if (!this.root) return;
    this.pointers.clear();
    for (const b of this.buttons) { b.ids.clear(); b.aim = null; b.el.classList.remove('on', 'aim'); }
    if (this.mover) { this.mover = null; this.restStick(true); }
  }

  // ------------------------------------------------------------- buttons

  press(b, p) {
    p.kind = 'btn';
    p.b = b;
    p.aiming = false;
    b.ids.add(p.id);
    if (b.ids.size > 1) return;
    if (b !== this.pause) input.setTouch(b.action, true);
    b.popping?.cancel();
    b.el.classList.add('on');
    if (b.def.label && ++b.uses === LEARN) b.el.classList.remove('learn');
    input.rumble(0, 0.3, 24);
  }

  release(p) {
    const b = p.b;
    p.kind = 'free';
    p.b = null;
    b.ids.delete(p.id);
    if (p.aiming) this.endAim(p, b);
    if (b.ids.size) return;
    if (b !== this.pause) input.setTouch(b.action, false);
    b.el.classList.remove('on');
  }

  /** Rolling a thumb across the cluster: the button it reaches takes over from the one it left. */
  slide(p) {
    const b = this.hit(p.x, p.y, true);
    if (b === p.b && b) return;
    if (b) {
      if (p.b) this.release(p);
      p.slid = true;
      p.ox = b.x; p.oy = b.y;
      this.press(b, p);
    } else if (p.b && Math.hypot(p.x - p.b.x, p.y - p.b.y) > p.b.r + 26) this.release(p);
  }

  /** FIRE and GRENADE are aiming sticks once dragged; short of that the game aims for the player. */
  aim(p) {
    const b = p.b;
    let dx = p.x - p.ox, dy = p.y - p.oy, d = Math.hypot(dx, dy);
    // a thumb that rolled onto the button has to leave it before it counts as a drag
    const start = p.slid ? b.r + 6 : AIM_START;
    if (d < (p.aiming ? AIM_STOP : start)) {
      if (p.aiming) this.endAim(p, b);
      return;
    }
    if (d > AIM_LEASH) { // the centre follows, so swinging the aim around never needs a long way back
      const k = (d - AIM_LEASH) / d;
      p.ox += dx * k; p.oy += dy * k;
      dx -= dx * k; dy -= dy * k; d = AIM_LEASH;
      p.slid = false;
    }
    if (!p.aiming) { p.aiming = true; b.el.classList.add('aim'); }
    this.aimVec.x = dx / d;
    this.aimVec.y = -dy / d;
    input.setTouchAim(this.aimVec);
    b.aim = { a: Math.atan2(dy, dx), x: dx / AIM_LEASH * b.r * 0.6, y: dy / AIM_LEASH * b.r * 0.6 };
    this.redraw();
  }

  endAim(p, b) {
    p.aiming = false;
    b.el.classList.remove('aim');
    b.aim = null;
    for (const o of this.pointers.values()) if (o !== p && o.aiming) return;
    input.setTouchAim(null);
  }

  // ------------------------------------------------------------- movement

  /** True while a thumb holds the stick away from its centre. */
  get pushing() { return !!this.mover && !!(input.touchMove.x || input.touchMove.y); }

  grab(p) {
    const old = this.mover;
    if (old) { old.kind = 'free'; old.ox = old.x; old.oy = old.y; } // the newest thumb steers; this one can take the stick back
    this.mover = p;
    p.kind = 'stick';
    if (this.isDpad) { p.ox = this.S.x; p.oy = this.S.y; this.sector = -1; }
    const el = this.isDpad ? this.dpad : this.stick;
    el.classList.remove('easing');
    el.classList.add('live');
    this.steer(p);
  }

  steer(p) {
    const S = this.S, T = S.travel;
    let dx = p.x - p.ox, dy = p.y - p.oy, d = Math.hypot(dx, dy);
    if (this.isDpad) { this.steerPad(dx, dy, d); return; }
    const leash = T * 1.12;
    if (d > leash) { // overshoot: the stick follows, so turning back responds at once
      const k = (d - leash) / d;
      p.ox += dx * k; p.oy += dy * k;
      dx -= dx * k; dy -= dy * k; d = leash;
    }
    const m = this.move;
    const c = d > T ? T / d : 1;
    m.ox = p.ox - S.x; m.oy = p.oy - S.y; m.kx = dx * c; m.ky = dy * c;
    this.redraw();
    // a thumb that lands near the edge of the screen has less room that way: shorten the throw
    const nx = dx / Math.min(T, Math.max(20, (dx < 0 ? p.ox : this.w - p.ox) - 6));
    const ny = dy / Math.min(T, Math.max(20, dy < 0 ? T : this.h - p.oy - 6));
    this.output(nx, ny);
  }

  /** Stick deflection (-1..1 each way) to movement: quick to respond and forgiving of angles. */
  output(nx, ny) {
    const t = input.touchMove;
    const m = Math.min(1, Math.hypot(nx, ny));
    if (m < (t.x || t.y ? 0.1 : 0.15)) { t.x = t.y = 0; return; }
    // leaving the dead zone starts at a walk, not at zero, and full speed comes before the rim
    const v = Math.min(1, 0.35 + Math.max(0, m - 0.15) * 1.15);
    const a = Math.atan2(Math.abs(ny), Math.abs(nx)) / DEG; // 0 = level, 90 = straight up or down
    // A thumb pivots, so "right" drifts up and down as it travels: level means level until the
    // angle is clearly meant. "Up" also jumps, so away from ladders it takes a steeper push.
    const steep = this.nearLadder ? 38 : ny < 0 ? 52 : 44;
    t.x = a > 70 ? 0 : Math.sign(nx) * (a < steep ? v : Math.min(1, v * Math.cos(a * DEG) * 1.45));
    t.y = a < steep ? 0 : Math.sign(ny) * v * (a > 70 ? 1 : Math.sin(a * DEG));
  }

  steerPad(dx, dy, d) {
    const t = input.touchMove, was = this.sector;
    let s = -1;
    if (d > this.S.pad * 0.2) {
      // eight directions; the one in force keeps 7 degrees more, so its edges do not chatter
      const a = Math.atan2(dy, dx) / TAU * 8;
      s = was;
      let off = was < 0 ? 9 : Math.abs(((a - was + 12) % 8) - 4);
      if (off > 0.5 + 0.155) s = (Math.round(a) + 8) % 8;
    }
    if (s === was) return;
    this.sector = s;
    t.x = s < 0 ? 0 : [1, 1, 0, -1, -1, -1, 0, 1][s];
    t.y = s < 0 ? 0 : [0, 1, 1, 1, 0, -1, -1, -1][s];
    this.arms.r.classList.toggle('on', t.x > 0);
    this.arms.l.classList.toggle('on', t.x < 0);
    this.arms.d.classList.toggle('on', t.y > 0);
    this.arms.u.classList.toggle('on', t.y < 0);
    this.cross.style.transform = `translate(${t.x * 3}px, ${t.y * 3}px)`;
  }

  letGo() {
    this.mover = null;
    input.touchMove.x = input.touchMove.y = 0;
    this.restStick(true);
  }

  restStick(ease) {
    const m = this.move;
    if (this.mover) return;
    m.ox = m.oy = m.kx = m.ky = 0;
    this.stick.classList.toggle('easing', ease);
    this.stick.classList.remove('live');
    this.dpad.classList.remove('live');
    this.sector = -1;
    for (const k in this.arms) this.arms[k].classList.remove('on');
    this.cross.style.transform = '';
    this.redraw();
  }

  // ------------------------------------------------------------- drawing

  /** Pointer events can outnumber frames: they only mark the picture stale. */
  redraw() {
    if (this.drawn) return;
    this.drawn = true;
    requestAnimationFrame(this.draw);
  }

  draw() {
    this.drawn = false;
    const m = this.move;
    this.stick.style.transform = `translate3d(${m.ox.toFixed(1)}px, ${m.oy.toFixed(1)}px, 0)`;
    this.knob.style.transform = `translate3d(${m.kx.toFixed(1)}px, ${m.ky.toFixed(1)}px, 0)`;
    for (const b of this.buttons) {
      if (!b.aim) continue;
      b.aimer.style.transform = `rotate(${b.aim.a.toFixed(3)}rad)`;
      b.nub.style.transform = `translate3d(${b.aim.x.toFixed(1)}px, ${b.aim.y.toFixed(1)}px, 0)`;
    }
  }

  /** Sweeps a radial meter to `n` of 60 steps, clockwise from the top. */
  sweep(b, n) {
    const f = n / 60;
    b.ring[0].style.transform = `rotate(${-135 + Math.min(f, 0.5) * 360}deg)`;
    b.ring[1].style.transform = `rotate(${45 + Math.max(0, f - 0.5) * 360}deg)`;
    // an arc turned fully behind its clip still leaks a hairline along the seam
    b.ring[0].style.opacity = n > 0 ? 1 : 0;
    b.ring[1].style.opacity = n > 30 ? 1 : 0;
  }

  /**
   * Game state shown on the controls; call it every frame, only changes touch the page.
   * { rage: 0..1, rageActive, grenades, dodge: 0..1 (1 = ready), weapon, nearLadder }
   * plus cinematic: true while a scene plays inside the level, which clears the picture; thumbs
   * already down stay in effect for when control comes back.
   */
  setContext(c) {
    if (!this.root) return;
    const s = this.shown;
    const rage = Math.round(clamp(c.rage ?? 0, 0, 1) * 60), live = !!c.rageActive;
    if (rage !== s.rage || live !== s.live) {
      const ready = rage === 60 && !live, el = this.rage.el;
      this.sweep(this.rage, rage);
      if (ready !== s.ready) {
        el.classList.toggle('ready', ready);
        if (ready && s.ready === false && input.mode === 'game') { this.pop(this.rage); if (input.device === 'touch') input.rumble(0.2, 0.6, 60); }
        s.ready = ready;
      }
      el.classList.toggle('some', rage > 9);
      el.classList.toggle('live', live);
      s.rage = rage; s.live = live;
    }
    const dodge = Math.round(clamp(c.dodge ?? 1, 0, 1) * 60);
    if (dodge !== s.dodge) {
      this.sweep(this.dodge, dodge);
      if ((dodge === 60) !== (s.dodge === 60)) {
        this.dodge.el.classList.toggle('idle', dodge === 60);
        if (dodge === 60 && s.dodge !== undefined) this.pop(this.dodge);
      }
      s.dodge = dodge;
    }
    const n = c.grenades ?? 0;
    if (n !== s.grenades) {
      this.badge.textContent = n > 9 ? '9+' : n;
      this.grenade.el.classList.toggle('empty', n <= 0);
      if (n > s.grenades) this.pop(this.grenade);
      s.grenades = n;
    }
    const w = c.weapon === 'pistol' || c.weapon === 'smg' ? 'gun' : c.weapon === 'knife' ? 'knife' : 'headbutt';
    if (w !== s.weapon) {
      this.fire.el.dataset.w = w;
      if (s.weapon) this.pop(this.fire);
      s.weapon = w;
    }
    const cine = !!c.cinematic;
    if (cine !== s.cine) { this.root.classList.toggle('cine', cine); s.cine = cine; }
    const ladder = !!c.nearLadder;
    if (ladder !== s.ladder) {
      this.nearLadder = s.ladder = ladder;
      this.stick.classList.toggle('climb', ladder);
      this.dpad.classList.toggle('climb', ladder);
    }
  }

  /** A small bounce: this button has just become usable, or gained something. */
  pop(b) {
    if (b.ids.size || input.mode !== 'game' || input.device !== 'touch') return;
    b.popping?.cancel();
    b.popping = b.body.animate?.([{ transform: 'scale(1)' }, { transform: 'scale(1.16)', offset: 0.35 }, { transform: 'scale(1)' }], { duration: 320, easing: 'ease-out' });
  }
}

export const touch = new TouchControls();

/**
 * Builds the controls into `ui` on devices that have a touch screen (or with ?touch, where the
 * mouse stands in for a finger). A desktop without one only gets them if a touch ever arrives.
 */
export function buildTouch(ui) {
  const forced = new URLSearchParams(location.search).has('touch');
  const coarse = isTouchDevice();
  const mark = () => document.body.classList.add('has-touch'); // the HUD clears the thumb zones
  if (forced) input.mouseIsTouch = !coarse;
  if (coarse || forced) {
    mark();
    input.setDevice('touch');
    touch.build(ui);
    return touch;
  }
  // hybrids start with keyboard and mouse; the first finger brings the controls in
  if (navigator.maxTouchPoints > 0) touch.build(ui);
  const first = (e) => {
    if (e.pointerType === 'mouse') return;
    window.removeEventListener('pointerdown', first);
    mark();
    touch.build(ui);
    touch.layout(); // built at boot on a hybrid: the rest of the screen has to make room now
  };
  window.addEventListener('pointerdown', first);
  return touch;
}
