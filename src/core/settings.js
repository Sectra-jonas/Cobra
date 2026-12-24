// Player settings: one persisted store that every system reads (quality, audio, controls,
// accessibility). `settings.on(key, fn)` runs fn on every change; storage may be blocked
// (private mode, sandboxed frames), in which case settings last for the session.
const KEY = 'cobra.settings';

export const DEFAULTS = {
  quality: 'auto',        // auto | low | medium | high | ultra
  music: 0.8,
  sfx: 1,
  difficulty: 'zombie',
  shake: 1,               // screen shake and camera kick, 0..1
  flashes: true,          // full-screen flashes (off = reduced flashing)
  haptics: true,          // vibration on phones and gamepads
  aimAssist: 'full',      // full | light | off
  autoFire: false,        // fire by itself while a target is lined up
  touchMove: 'stick',     // stick | dpad
  touchScale: 1,          // on-screen control size, 0.8..1.3
  touchOpacity: 0.85,     // 0.3..1
  touchSwap: false,       // mirror the controls for left-handed play
  damageNumbers: true,
  fps: false,
};

function load() {
  const v = { ...DEFAULTS };
  try {
    // the first release kept volume and difficulty under their own keys
    const vol = JSON.parse(localStorage.getItem('cobra.vol') || '{}');
    if (typeof vol.music === 'number') v.music = vol.music;
    if (typeof vol.sfx === 'number') v.sfx = vol.sfx;
    v.difficulty = localStorage.getItem('cobra.diff') || v.difficulty;
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    for (const k of Object.keys(DEFAULTS)) if (typeof saved[k] === typeof DEFAULTS[k]) v[k] = saved[k];
  } catch (e) { /* storage blocked or corrupt */ }
  return v;
}

class Settings {
  constructor() {
    this.values = load();
    this.subs = new Map();
  }

  get(key) { return this.values[key]; }

  set(key, value) {
    if (!(key in DEFAULTS) || this.values[key] === value) return;
    this.values[key] = value;
    try { localStorage.setItem(KEY, JSON.stringify(this.values)); } catch (e) { /* storage blocked */ }
    for (const fn of this.subs.get(key) || []) fn(value);
  }

  /** Subscribes to a key. Returns the unsubscribe function. */
  on(key, fn) {
    if (!this.subs.has(key)) this.subs.set(key, new Set());
    this.subs.get(key).add(fn);
    return () => this.subs.get(key).delete(fn);
  }
}

export const settings = new Settings();
