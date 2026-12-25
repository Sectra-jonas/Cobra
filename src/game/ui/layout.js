// Screen layout: one place that classifies the screen, scales the interface and measures the
// safe areas, so the HUD, the menus and the intro captions agree. Everything is computed on
// resize; nothing here touches the DOM during a frame.
//   kind   'desk'   mouse and keyboard screens (and touch laptops driven that way)
//          'tablet' iPad-sized touch screens, either way up
//          'land'   short screens: phones on their side, small windows
//          'port'   narrow screens: phones upright
//   u      size of one design unit in CSS px (1 at 1280 x 720)
import { isTouchDevice } from '../../core/quality.js';

class Layout {
  constructor() {
    this.subs = new Set();
    this.thumbs = null; // { w, h, swap }: the corner the on-screen buttons take, from core/touch.js
    this.probe = document.createElement('div');
    this.probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    document.body.appendChild(this.probe);
    this.refresh();
    window.addEventListener('resize', () => this.refresh());
    // iOS reports the old size while the screen is still rotating
    window.addEventListener('orientationchange', () => setTimeout(() => this.refresh(), 250));
  }

  refresh() {
    const w = window.innerWidth, h = window.innerHeight;
    const touch = document.body.classList.contains('has-touch') || isTouchDevice() || new URLSearchParams(location.search).has('touch');
    const cs = getComputedStyle(this.probe);
    const px = (v) => parseFloat(v) || 0;
    const safe = { t: px(cs.paddingTop), r: px(cs.paddingRight), b: px(cs.paddingBottom), l: px(cs.paddingLeft) };
    const key = [w, h, touch, safe.t, safe.r, safe.b, safe.l].join();
    if (key === this.key) return;
    this.key = key;
    const kind = w >= 760 && h >= 500 ? (touch ? 'tablet' : 'desk') : w > h ? 'land' : 'port';
    const clamp = (a, b, v) => Math.max(a, Math.min(b, v));
    const u = kind === 'land' ? clamp(0.8, 1, h / 440) : kind === 'port' ? clamp(0.8, 1.15, w / 430)
      : clamp(0.86, 2.4, Math.pow(Math.min(w / 1280, h / 720), 0.75));
    // side margin: the safe area, and on ultrawide screens the edge of a centred 2:1 frame, so
    // that nothing important sits in the corner of the eye
    const wide = Math.max(0, (w - h * 2) / 2);
    const pad = kind === 'land' || kind === 'port' ? 12 : 20 * u;
    Object.assign(this, { w, h, touch, safe, kind, u, left: Math.max(pad, safe.l, wide), right: Math.max(pad, safe.r, wide), top: Math.max(kind === 'desk' || kind === 'tablet' ? 14 * u : 8, safe.t), bottom: Math.max(kind === 'land' ? 8 : 14 * u, safe.b) });
    const root = document.documentElement;
    root.dataset.layout = kind;
    root.classList.toggle('ui-touch', touch);
    root.classList.toggle('ui-tight', (kind === 'desk' || kind === 'tablet') && w / u < 1080);
    root.classList.toggle('ui-snug', kind === 'desk' && w / u >= 1080 && w / u < 1200);
    const st = root.style;
    st.setProperty('--u', `${u.toFixed(4)}px`);
    for (const k of ['left', 'right', 'top', 'bottom']) st.setProperty(`--in-${k}`, `${Math.round(this[k])}px`);
    this.placeTitle();
    root.dataset.title = this.title.side;
    st.setProperty('--logo-x', `${Math.round(this.title.x)}px`);
    st.setProperty('--logo-w', `${Math.round(this.title.w)}px`);
    st.setProperty('--logo-b', `${Math.round(this.title.y + this.title.w * 0.19)}px`);
    for (const fn of this.subs) fn(this);
  }

  /** The on-screen buttons have moved (or appeared: a laptop's first touch makes it a touch screen). */
  setThumbs(box) {
    this.thumbs = box;
    this.key = '';
    this.refresh();
  }

  onChange(fn) { this.subs.add(fn); fn(this); return () => this.subs.delete(fn); }

  // Where the title logo goes, in CSS px: centre and width (it is about 0.3 as tall as it is
  // wide). The menu and the tagline sit under or beside the same numbers via CSS variables.
  placeTitle() {
    const { w, h, u, kind, left, right, top } = this;
    if (kind === 'land') { // logo on the left, menu on the right
      const lw = Math.min(w * 0.42, h * 0.95);
      this.title = { side: 'split', x: left + (w * 0.5 - left) / 2, y: h * 0.4, w: lw };
    } else if (h > w) { // upright: logo on top, menu centred below
      const lw = Math.min((w - left - right) * 0.94, 600);
      this.title = { side: 'center', x: w / 2, y: top + h * 0.075 + lw * 0.13, w: lw };
    } else { // logo and menu share the left margin
      const lw = 420 * u;
      this.title = { side: 'left', x: left + 36 * u + lw / 2, y: top + 96 * u, w: lw };
    }
  }
}

export const layout = new Layout();
export const reducedMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

export function addStyle(css) {
  const el = document.createElement('style');
  el.textContent = css;
  document.head.appendChild(el);
}

const cv = document.createElement('canvas').getContext('2d');
/** Text width in px without touching layout. `spacing`: letter-spacing in em. */
export function textWidth(text, size, weight = 600, spacing = 0, family = "Teko, 'Arial Narrow', 'Roboto Condensed', sans-serif") {
  cv.font = `${weight} ${size}px ${family}`;
  return cv.measureText(text).width + text.length * spacing * size;
}
