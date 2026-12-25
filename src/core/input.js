// Unified input: keyboard + mouse, gamepad (standard mapping) and on-screen touch controls.
// Game code reads actions only: input.down('fire'), input.pressed('jump'), the analog
// input.moveX and input.aimVector(); nothing outside src/core knows which device is in use.
import { settings } from './settings.js';
import { buildTouch } from './touch.js';

// Left Ctrl is deliberately not a fire key: with WASD it makes Ctrl+W, which closes the tab
// and which no page can prevent.
const KEYMAP = {
  left: ['ArrowLeft', 'KeyA'],
  right: ['ArrowRight', 'KeyD'],
  up: ['ArrowUp', 'KeyW'],
  down: ['ArrowDown', 'KeyS'],
  jump: ['Space'],  // "up" also jumps (joystick-style) unless a ladder is in reach – see Player
  fire: ['KeyJ', 'KeyZ', 'KeyF', 'ControlRight', 'Mouse0'],
  grenade: ['KeyK', 'KeyX', 'KeyG', 'Mouse2'],
  dodge: ['ShiftLeft', 'ShiftRight', 'KeyL'],
  rage: ['KeyQ', 'KeyE', 'KeyI', 'Mouse1'],
  pause: ['Escape', 'KeyP'],
  confirm: ['Enter', 'Space', 'KeyJ', 'KeyZ', 'NumpadEnter'],
  back: ['Escape', 'Backspace'],
  c64: ['F2'],
  skip: ['Enter', 'Escape', 'Space'],
};
const ACTIONS = Object.keys(KEYMAP);
const FIRE_KEYS = KEYMAP.fire.filter((k) => !k.startsWith('Mouse'));

// standard-mapping button indices per action
const PADMAP = {
  jump: [0], fire: [2, 7], dodge: [1, 5], grenade: [3, 6], rage: [4], pause: [9], c64: [8],
  left: [14], right: [15], up: [12], down: [13], confirm: [0, 9], back: [1], skip: [0, 9],
};

// prompt labels per device, for tutorials and menus
const GLYPHS = {
  keyboard: { move: '\u2190 \u2192', jump: 'SPACE', fire: 'J / CLICK', grenade: 'K / RIGHT-CLICK', dodge: 'SHIFT', rage: 'Q', up: '\u2191', down: '\u2193', pause: 'ESC', confirm: 'ENTER', back: 'ESC', aim: 'MOUSE' },
  gamepad: { move: 'LEFT STICK', jump: 'A', fire: 'X / RT', grenade: 'Y / LT', dodge: 'B / RB', rage: 'LB', up: 'STICK \u2191', down: 'STICK \u2193', pause: 'MENU', confirm: 'A', back: 'B', aim: 'RIGHT STICK' },
  touch: { move: 'STICK', jump: 'JUMP', fire: 'FIRE', grenade: 'THROW', dodge: 'DODGE', rage: 'COLD', up: 'STICK \u2191', down: 'STICK \u2193', pause: 'PAUSE', confirm: 'TAP', back: 'BACK', aim: 'DRAG FIRE' },
};
const PS_GLYPHS = { ...GLYPHS.gamepad, jump: '\u2715', fire: '\u25a1 / R2', grenade: '\u25b3 / L2', dodge: '\u25cb / R1', rage: 'L1', pause: 'OPTIONS', confirm: '\u2715', back: '\u25cb' };

// Radial dead zone with the remaining travel rescaled to 0..1, so slow walks are reachable.
function deadzone(x, y, dz = 0.18, max = 0.95) {
  const m = Math.hypot(x, y);
  if (m < dz) return [0, 0];
  const k = Math.min(1, (m - dz) / (max - dz)) / m;
  return [x * k, y * k];
}

const MOUSE_AIM_TIME = 3; // seconds a mouse that has not clicked keeps the aim after it last moved
const SKIP_GUARD = 0.8;   // seconds a cutscene ignores taps, so the tap that started it does not skip it

// Thresholds [engage, release] for turning an analog stick into the digital directions. The gap
// between them stops a thumb resting on the edge from firing "up" (= jump) over and over.
const STICK_X = [0.3, 0.22], STICK_Y = [0.6, 0.45];
// things on the page that keep their own taps and clicks, also during play
const OWN_TAPS = 'button, a, input, select, textarea, .interactive, .menu.on';

class Input {
  constructor() {
    this.keys = new Set();
    this.latched = new Set(); // taps shorter than a frame still register
    this.prev = new Map();
    this.cur = new Map();
    this.touch = new Map();
    this.touchLatched = new Set();
    this.repressed = new Set();       // touch actions lifted and pressed again between two frames
    this.touchMove = { x: 0, y: 0 };  // analog stick, y down (screen space); set by the touch layer
    this.touchAim = null;             // { x, y } unit vector, y up, while an aiming button is dragged
    this.aimFrames = 0;               // frames the aim outlives the drag, see setTouchAim
    this.moveX = 0;                   // -1..1, analog on sticks
    this.moveY = 0;                   // -1..1, y down
    this.pad = null;
    this.padAim = { x: 0, y: 0 };
    this.mouse = { x: 0, y: 0, t: -1e9, armed: false }; // armed: he fights with it, so the aim stays on the cursor
    this.sight = false;               // the mouse pointer is drawn as a sight, see index.html
    this.stickDirs = { left: false, right: false, up: false, down: false };
    this.mode = 'menu';               // 'game' | 'menu' | 'cine': see setMode
    this.modeT = performance.now() / 1000;
    this.modeSubs = new Set();
    this.releaseSubs = new Set();
    this.mouseIsTouch = false;        // ?touch on a desktop: the mouse stands in for a finger
    this.anyKeyPressed = false;
    this.device = 'keyboard';
    document.body.dataset.device = this.device;
    this.deviceSubs = new Set();
    this.listeners = [];
    window.addEventListener('keydown', (e) => {
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'F2'].includes(e.code)) e.preventDefault();
      // Tab must not walk out of the page: that pauses the game and takes the keyboard away
      if (this.mode !== 'menu' && e.code === 'Tab') e.preventDefault();
      // browser shortcuts (save, bookmark, find) must not open over the game
      if (this.mode === 'game' && (e.ctrlKey || e.metaKey) && ['KeyS', 'KeyD', 'KeyF', 'KeyJ', 'KeyK', 'KeyG', 'KeyE'].includes(e.code)) e.preventDefault();
      if (!e.repeat) this.anyKeyPressed = true;
      this.keys.add(e.code);
      if (!e.repeat) this.latched.add(e.code);
      if (FIRE_KEYS.includes(e.code)) this.mouse.armed = false; // back to fighting on the keys alone
      this.setDevice('keyboard');
      for (const l of this.listeners) l(e);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.releaseAll());
    window.addEventListener('pointerdown', (e) => {
      this.anyKeyPressed = true;
      const own = this.ownsTap(e.target);
      if (this.mode === 'cine' && !own && performance.now() / 1000 - this.modeT > SKIP_GUARD) this.touchLatched.add('skip');
      if (this.isTouchEvent(e)) { this.setDevice('touch'); return; }
      this.trackMouse(e);
      // only the bare playfield shoots: menus and buttons keep their clicks
      if (this.mode !== 'game' || own) return;
      e.preventDefault();
      this.keys.add('Mouse' + e.button);
      this.latched.add('Mouse' + e.button);
      this.mouse.armed = true;
      this.setDevice('keyboard');
    });
    // releases are read from the live button mask: while one button is held, others going up
    // or down only arrive as pointermove, and preventDefault above suppresses mouseup
    const mouseState = (e) => {
      if (e.pointerType !== 'mouse') return;
      for (const [bit, key] of [[1, 'Mouse0'], [4, 'Mouse1'], [2, 'Mouse2']]) {
        if (!(e.buttons & bit)) this.keys.delete(key);
        else if (this.mode === 'game' && this.keys.size && !this.keys.has(key) && [...this.keys].some((k) => k.startsWith('Mouse'))) { this.keys.add(key); this.latched.add(key); }
      }
      if (e.type === 'pointermove' && !this.mouseIsTouch) this.trackMouse(e);
    };
    for (const t of ['pointermove', 'pointerup', 'pointercancel']) window.addEventListener(t, mouseState);
    window.addEventListener('contextmenu', (e) => { if (this.mode !== 'menu') e.preventDefault(); }); // the grenade button, also in scenes
  }

  /** A finger or pen (or the mouse standing in for one), as opposed to a real mouse. */
  isTouchEvent(e) { return e.pointerType !== 'mouse' || this.mouseIsTouch; }

  /** True when `el` belongs to a menu, button or link that handles its own taps. */
  ownsTap(el) { return !!(el && el.closest && el.closest(OWN_TAPS)); }

  trackMouse(e) {
    if (Math.abs(e.clientX - this.mouse.x) + Math.abs(e.clientY - this.mouse.y) < 2 && e.type === 'pointermove') return;
    this.mouse.x = e.clientX;
    this.mouse.y = e.clientY;
    this.mouse.t = performance.now() / 1000;
  }

  /** What the player is looking at: 'game' (controls live), 'menu' or 'cine' (tap or key skips). */
  setMode(mode) {
    this.mode = mode;
    this.modeT = performance.now() / 1000;
    document.body.dataset.mode = mode;
    this.releaseAll();
    // the press that switched modes is spent: Esc closing the pause menu must not re-open it
    this.prev = new Map(this.cur);
    for (const fn of this.modeSubs) fn(mode);
  }

  onMode(fn) { this.modeSubs.add(fn); return () => this.modeSubs.delete(fn); }

  releaseAll() {
    this.keys.clear();
    this.latched.clear();
    this.touch.clear();
    this.touchLatched.clear();
    this.repressed.clear();
    this.touchMove.x = this.touchMove.y = 0;
    this.touchAim = null;
    for (const fn of this.releaseSubs) fn();
  }

  /** Runs fn whenever every held input is dropped (mode change, focus loss). */
  onRelease(fn) { this.releaseSubs.add(fn); return () => this.releaseSubs.delete(fn); }

  setDevice(d) {
    if (this.device === d) return;
    this.device = d;
    if (d !== 'keyboard') this.mouse.armed = false;
    document.body.dataset.device = d;
    for (const fn of this.deviceSubs) fn(d);
  }

  get lastDevice() { return this.device; }
  onDevice(fn) { this.deviceSubs.add(fn); return () => this.deviceSubs.delete(fn); }
  onKey(fn) { this.listeners.push(fn); }
  glyph(action) {
    const ps = this.device === 'gamepad' && /dualshock|dualsense|playstation|054c/i.test(this.pad?.id || '');
    const cross = this.device === 'touch' && settings.get('touchMove') === 'dpad' && /^(move|up|down)$/.test(action); // arrows, not a stick
    return (ps ? PS_GLYPHS : GLYPHS[cross ? 'keyboard' : this.device])[action] || action.toUpperCase();
  }

  /** For the touch layer: presses or releases an action. Presses only count during play. */
  setTouch(action, on) {
    if (on && this.mode !== 'game') return;
    // a tap repeated within one (slow) frame must still read as a new press
    if (on && !this.touch.get(action) && this.cur.get(action)) this.repressed.add(action);
    this.touch.set(action, on);
    if (on) { this.touchLatched.add(action); this.anyKeyPressed = true; this.setDevice('touch'); }
  }

  /**
   * For the touch layer: the dragged aim, or null once the thumb lifts. The aim then lasts for
   * the one frame that reads the button's release, so that a grenade thrown by letting go flies
   * where it was pointed.
   */
  setTouchAim(v) {
    if (v) { this.touchAim = v; this.aimFrames = 0; } else if (this.touchAim) this.aimFrames = 2;
  }

  readPad() {
    const s = {};
    this.pad = null;
    this.padAim.x = this.padAim.y = 0;
    let pads = [];
    try { pads = navigator.getGamepads ? navigator.getGamepads() : []; } catch (e) { /* blocked in sandboxed frames */ }
    let mx = 0, my = 0;
    for (const p of pads) {
      if (!p || !p.connected) continue;
      const [lx, ly] = deadzone(p.axes[0] || 0, p.axes[1] || 0);
      const [rx, ry] = deadzone(p.axes[2] || 0, p.axes[3] || 0, 0.3);
      const any = p.buttons.some((b) => b.pressed) || Math.hypot(lx, ly) > 0.3 || Math.hypot(rx, ry) > 0.3;
      if (any) this.padUsed = p.index;
      if (!this.pad || p.index === this.padUsed) this.pad = p; // with two connected, the one last used
      if (any) this.setDevice('gamepad'); // after the pad is known: prompts repaint with its signs
      for (const a in PADMAP) if (PADMAP[a].some((i) => p.buttons[i] && p.buttons[i].pressed)) s[a] = true;
      if (Math.abs(lx) > Math.abs(mx)) mx = lx;
      if (Math.abs(ly) > Math.abs(my)) my = ly;
      if (rx || ry) { this.padAim.x = rx; this.padAim.y = -ry; }
    }
    return { s, mx, my };
  }

  update() {
    if (this.aimFrames > 0 && --this.aimFrames === 0) this.touchAim = null;
    const { s, mx, my } = this.readPad();
    const tm = this.touchMove;
    this.prev = this.cur;
    this.cur = new Map();
    for (const a of ACTIONS) {
      this.cur.set(a, KEYMAP[a].some((k) => this.keys.has(k) || this.latched.has(k)) || !!s[a] || !!this.touch.get(a) || this.touchLatched.has(a));
    }
    // sticks drive the digital directions too; "up" and "down" need a deliberate push so that
    // running never jumps or ducks by accident
    const sx = Math.abs(mx) > Math.abs(tm.x) ? mx : tm.x, sy = Math.abs(my) > Math.abs(tm.y) ? my : tm.y;
    const sd = this.stickDirs, steep = Math.abs(sy) > Math.abs(sx) * (sd.up || sd.down ? 0.7 : 0.9);
    sd.left = sx < -STICK_X[+sd.left];
    sd.right = sx > STICK_X[+sd.right];
    sd.up = sy < -STICK_Y[+sd.up] && steep;
    sd.down = sy > STICK_Y[+sd.down] && steep;
    for (const d in sd) if (sd[d]) this.cur.set(d, true);
    for (const a of this.repressed) this.prev.set(a, false);
    const dx = (this.down('right') ? 1 : 0) - (this.down('left') ? 1 : 0);
    const dy = (this.down('down') ? 1 : 0) - (this.down('up') ? 1 : 0);
    this.moveX = Math.abs(sx) > 0.05 ? sx : dx;
    this.moveY = Math.abs(sy) > 0.05 ? sy : dy;
    this.latched.clear();
    this.touchLatched.clear();
    this.repressed.clear();
    const sight = this.mode === 'game' && this.mouseAims;
    if (sight !== this.sight) { this.sight = sight; document.body.classList.toggle('sight', sight); }
  }

  /** True while shots follow the mouse pointer. */
  get mouseAims() {
    return this.device === 'keyboard' && (this.mouse.armed || this.keys.has('Mouse0') || performance.now() / 1000 - this.mouse.t < MOUSE_AIM_TIME);
  }

  down(a) { return !!this.cur.get(a); }
  pressed(a) { return !!this.cur.get(a) && !this.prev.get(a); }
  released(a) { return !this.cur.get(a) && !!this.prev.get(a); }
  axisX() { return (this.down('right') ? 1 : 0) - (this.down('left') ? 1 : 0); }
  consumeAny() { const v = this.anyKeyPressed; this.anyKeyPressed = false; return v; }

  /**
   * Manual aim as a unit vector { x, y, source } with y up, or null when the player is not
   * aiming (the game then falls back to facing plus aim assist). `sx, sy`: the shooter's chest
   * in CSS pixels, which the mouse aims relative to.
   */
  aimVector(sx, sy) {
    if (this.touchAim) return { x: this.touchAim.x, y: this.touchAim.y, source: 'touch' };
    const m = Math.hypot(this.padAim.x, this.padAim.y);
    if (m > 0.35) return { x: this.padAim.x / m, y: this.padAim.y / m, source: 'stick' };
    if (!this.mouseAims) return null;
    const dx = this.mouse.x - sx, dy = sy - this.mouse.y, d = Math.hypot(dx, dy);
    return d > 24 ? { x: dx / d, y: dy / d, source: 'mouse' } : null;
  }

  /** Vibration on whichever device is in use: motor strengths 0..1 and a length in ms. */
  rumble(strong = 0.5, weak = 0.5, ms = 80) {
    if (!settings.get('haptics')) return;
    try {
      if (this.device === 'gamepad') this.pad?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak })?.catch?.(() => {});
      else if (this.device === 'touch') navigator.vibrate?.(Math.round(ms * (0.25 + 0.5 * Math.max(strong, weak))));
    } catch (e) { /* unsupported */ }
  }

  // On-screen controls for touch devices: see touch.js.
  buildTouch(root) { return buildTouch(root); }
}

export const input = new Input();
