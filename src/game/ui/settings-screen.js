// The settings screen: every key of core/settings.js as a real control, in groups. A row is one
// stop for keyboard and gamepad (left and right change it); fingers and the mouse work the
// control itself. Changes are stored and applied at once, except where the text says otherwise.
import { settings, DEFAULTS } from '../../core/settings.js';
import { sound } from '../../core/sound.js';
import { input } from '../../core/input.js';

const pct = (v) => `${Math.round(v * 100)}%`;
const DIFF_TEXT = {
  cop: 'Softer hits and a slower gang. Learn the streets.',
  zombie: 'The full squad experience: fair, fast and unforgiving.',
  cobra: 'More of them, quicker and tougher. Every mistake costs you.',
};
export const DIFFICULTIES = [['cop', 'COP'], ['zombie', 'ZOMBIE SQUAD'], ['cobra', 'COBRA']].map(([id, name]) => ({ id, name, text: DIFF_TEXT[id] }));

// `get`/`set` rows are switches that live outside the settings store
const groups = (ctx) => [
  ['game', 'GAME', [
    { key: 'difficulty', label: 'DIFFICULTY', text: () => DIFF_TEXT[settings.get('difficulty')] || '', options: [['cop', 'COP'], ['zombie', 'ZOMBIE'], ['cobra', 'COBRA']] },
    { key: 'aimAssist', label: 'AIM ASSIST', text: 'How strongly shots bend toward the gang.', options: [['full', 'FULL'], ['light', 'LIGHT'], ['off', 'OFF']] },
    { key: 'autoFire', label: 'AUTO FIRE', text: 'Shoots by itself while a target is lined up.' },
    { key: 'damageNumbers', label: 'DAMAGE NUMBERS', text: 'Shows what each hit is worth.' },
  ]],
  ['video', 'GRAPHICS', [
    { key: 'quality', label: 'QUALITY', text: 'Resolution changes now. Lights, shadows and effects change when the next level loads.', options: [['auto', 'AUTO'], ['low', 'LOW'], ['medium', 'MED'], ['high', 'HIGH'], ['ultra', 'ULTRA']] },
    ctx.canFullscreen && { id: 'fullscreen', label: 'FULL SCREEN', text: 'Fills the whole display.', get: ctx.isFullscreen, set: ctx.setFullscreen },
    ctx.homeScreen && { note: 'Full screen on an iPhone: open the Share menu, choose Add to Home Screen and start the game from there.' },
    { id: 'c64', label: 'C64 MODE', text: () => `320 x 200 pixels in 16 colours, as in 1986.${input.device === 'touch' ? '' : ' F2 switches it any time.'}`, get: ctx.isC64, set: ctx.setC64 },
    { key: 'fps', label: 'FRAME RATE', text: 'Shows frames per second in a corner.' },
  ]],
  ['audio', 'AUDIO', [
    { key: 'music', label: 'MUSIC', range: [0, 1, 0.05], show: pct },
    { key: 'sfx', label: 'SOUND EFFECTS', range: [0, 1, 0.05], show: pct },
  ]],
  ['controls', 'CONTROLS', [
    { key: 'haptics', label: 'VIBRATION', text: 'On gamepads, and on phones that support it.' },
    { head: 'ON-SCREEN CONTROLS (TOUCH)' },
    { key: 'touchMove', label: 'MOVEMENT', text: 'A stick that follows your thumb, or a fixed pad.', options: [['stick', 'STICK'], ['dpad', 'D-PAD']] },
    { key: 'touchScale', label: 'BUTTON SIZE', range: [0.8, 1.3, 0.05], show: pct },
    { key: 'touchOpacity', label: 'BUTTON OPACITY', range: [0.3, 1, 0.05], show: pct },
    { key: 'touchSwap', label: 'LEFT-HANDED', text: 'Movement on the right, actions on the left.' },
  ]],
  ['access', 'ACCESSIBILITY', [
    { key: 'shake', label: 'CAMERA SHAKE', text: 'Lower it if movement makes you queasy.', range: [0, 1, 0.1], show: pct },
    { key: 'flashes', label: 'SCREEN FLASHES', text: 'Off softens lightning, explosions and hit flashes.' },
    { note: 'Menus and the HUD also follow the reduced-motion setting of your device. Aim assist and auto fire are under GAME.' },
  ]],
].map(([id, label, rows]) => ({ id, label, rows: rows.filter(Boolean) }));

export class SettingsScreen {
  /** ctx: { canFullscreen, homeScreen, isFullscreen(), setFullscreen(on), isC64(), setC64(on) } */
  constructor(ctx) {
    this.ctx = ctx;
    this.tab = 'game';
  }

  get groups() { return groups(this.ctx); }

  rowId(r) { return r.key || r.id; }
  row(id) { for (const g of this.groups) for (const r of g.rows) if (this.rowId(r) === id) return r; return null; }
  value(r) { return r.key ? settings.get(r.key) : r.get(); }

  html() {
    const gs = this.groups;
    if (!gs.some((g) => g.id === this.tab)) this.tab = gs[0].id;
    return `<div class="tabs" role="tablist" aria-label="Settings groups">${gs.map((g) => `<button type="button" class="nav" role="tab" id="tab-${g.id}" data-act="tab" data-v="${g.id}" aria-selected="${g.id === this.tab}" aria-controls="m-tabbody">${g.label}</button>`).join('')}</div>
      <div class="m-body" id="m-tabbody" role="tabpanel" aria-labelledby="tab-${this.tab}">${this.rowsHtml()}</div>`;
  }

  rowsHtml() { return this.groups.find((g) => g.id === this.tab).rows.map((r) => this.rowHtml(r)).join(''); }

  rowHtml(r) {
    if (r.head) return `<div class="sechead">${r.head}</div>`;
    if (r.note) return `<p class="tipbox">${r.note}</p>`;
    const id = this.rowId(r), v = this.value(r);
    const text = typeof r.text === 'function' ? r.text() : r.text;
    const l = `<div class="l"><b id="l-${id}">${r.label}</b>${text ? `<span id="d-${id}">${text}</span>` : ''}</div>`;
    const about = `aria-labelledby="l-${id}"${text ? ` aria-describedby="d-${id}"` : ''}`;
    if (r.options) {
      return `<div class="row nav" tabindex="0" data-row="${id}" role="radiogroup" ${about}>${l}<div class="c"><div class="seg">${r.options.map(([o, name]) => `<button type="button" tabindex="-1" role="radio" aria-checked="${o === v}" data-act="pick" data-v="${o}">${name}</button>`).join('')}</div></div></div>`;
    }
    if (r.range) {
      const [a, b] = r.range, f = (v - a) / (b - a);
      return `<div class="row nav" tabindex="0" data-row="${id}" role="slider" ${about} aria-valuemin="${a}" aria-valuemax="${b}" aria-valuenow="${v}" aria-valuetext="${r.show(v)}">${l}<div class="c"><div class="sld"><div class="bar"><i style="transform:scaleX(${f})"></i></div><div class="knob" style="transform:translateX(${f * 100}%)"></div><output>${r.show(v)}</output></div></div></div>`;
    }
    return `<div class="row sw-row nav" tabindex="0" data-row="${id}" data-act="toggle" role="switch" aria-checked="${!!v}" ${about}>${l}<div class="c"><div class="sw"><em>${v ? 'ON' : 'OFF'}</em><i></i></div></div></div>`;
  }

  /** Left / right on the focused row. Returns false when the row has nothing to change. */
  adjust(el, dir) {
    const r = this.row(el?.dataset.row);
    if (!r) return false;
    const v = this.value(r);
    if (r.options) {
      const i = r.options.findIndex(([o]) => o === v), j = Math.max(0, Math.min(r.options.length - 1, i + dir));
      if (i !== j) this.apply(el, r, r.options[j][0]);
    } else if (r.range) this.apply(el, r, v + dir * r.range[2]);
    else if (!!v !== dir > 0) this.apply(el, r, dir > 0);
    return true;
  }

  /** Confirm on the focused row: switches flip, choices step round, sliders ignore it. */
  confirm(el) {
    const r = this.row(el.dataset.row);
    if (!r) return;
    const v = this.value(r);
    if (r.options) this.apply(el, r, r.options[(r.options.findIndex(([o]) => o === v) + 1) % r.options.length][0]);
    else if (!r.range) this.apply(el, r, !v);
  }

  pick(button) { const el = button.closest('.row'); this.apply(el, this.row(el.dataset.row), button.dataset.v); }

  apply(el, r, v) {
    if (r.range) {
      const [a, b, step] = r.range;
      v = Math.max(a, Math.min(b, Math.round(Math.round(v / step) * step * 1000) / 1000));
      if (v === this.value(r)) return;
    }
    if (r.key) settings.set(r.key, v); else r.set(v);
    this.paint(el, r);
    if (r.key === 'haptics' && v) input.rumble?.(0.6, 0.6, 120);
    sound.sfx('uiMove');
  }

  // Updates a row in place so the focus and the scroll position survive.
  paint(el, r) {
    const v = this.value(r);
    if (r.options) for (const b of el.querySelectorAll('[role=radio]')) b.setAttribute('aria-checked', String(b.dataset.v === v));
    else if (r.range) {
      const [a, b] = r.range, f = (v - a) / (b - a);
      el.setAttribute('aria-valuenow', v);
      el.setAttribute('aria-valuetext', r.show(v));
      el.querySelector('.bar i').style.transform = `scaleX(${f})`;
      el.querySelector('.knob').style.transform = `translateX(${f * 100}%)`;
      el.querySelector('output').textContent = r.show(v);
    } else {
      el.setAttribute('aria-checked', String(!!v));
      el.querySelector('em').textContent = v ? 'ON' : 'OFF';
    }
    if (typeof r.text === 'function') el.querySelector('.l span').textContent = r.text();
  }

  /** Repaints rows whose value changed elsewhere (F2, Esc out of full screen). */
  refresh(root) {
    for (const el of root.querySelectorAll('[data-row]')) { const r = this.row(el.dataset.row); if (r) this.paint(el, r); }
  }

  /** Drags on a slider track; the page may still scroll vertically (touch-action: pan-y). */
  drag(e) {
    const track = e.target.closest('.sld');
    if (!track) return;
    const el = track.closest('.row'), r = this.row(el.dataset.row), box = track.getBoundingClientRect();
    const [a, b] = r.range;
    const at = (x) => this.apply(el, r, a + ((x - box.left) / box.width) * (b - a));
    // a finger may be starting a scroll: the slider only takes hold once it moves sideways
    let live = e.pointerType === 'mouse';
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      const dx = Math.abs(ev.clientX - e.clientX);
      live = live || (dx > 8 && dx > Math.abs(ev.clientY - e.clientY));
      if (live) at(ev.clientX);
    };
    const end = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      if (!live && ev.type === 'pointerup') at(ev.clientX); // a tap on the track
      for (const [t, f] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) window.removeEventListener(t, f);
    };
    for (const [t, f] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) window.addEventListener(t, f);
    if (live) at(e.clientX);
  }

  reset() {
    for (const k of Object.keys(DEFAULTS)) settings.set(k, DEFAULTS[k]);
    if (this.ctx.isC64()) this.ctx.setC64(false);
  }
}
