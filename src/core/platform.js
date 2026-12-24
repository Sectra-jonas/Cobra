// Everything that makes the page behave like an installed game: it pauses itself when the player
// looks away, keeps the screen awake while playing, goes full screen (sideways on Android phones)
// and stops the browser's own gestures. Nothing here is required: every API may be missing or
// refused (iPhone Safari has no full screen, hosted copies run in sandboxed frames).
import { input } from './input.js';

const ua = navigator.userAgent || '';
export const isIOS = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1); // iPads call themselves Macs
export const isAndroid = /Android/i.test(ua);

const mq = (q) => !!(window.matchMedia && window.matchMedia(q).matches);

/** Running from the home screen (or as an installed desktop app) rather than in a browser tab. */
export const isStandalone = () => navigator.standalone === true || mq('(display-mode: standalone)') || (mq('(display-mode: fullscreen)') && !isFullscreen());

// ------------------------------------------------------------- full screen

const root = document.documentElement;
export const isFullscreen = () => !!(document.fullscreenElement || document.webkitFullscreenElement);

/** Whether a full-screen switch makes sense here: not on iPhones and not once installed. */
export const canFullscreen = () => !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) && (root.requestFullscreen || root.webkitRequestFullscreen)) && !isStandalone();

/** Call from a click or key press. Resolves to whether the page is full screen afterwards. */
export async function toggleFullscreen(on = !isFullscreen()) {
  try {
    if (!on) {
      if (isFullscreen()) await (document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen());
      return false;
    }
    if (!isFullscreen()) await (root.requestFullscreen ? root.requestFullscreen({ navigationUI: 'hide' }) : root.webkitRequestFullscreen());
    // Phones play best sideways. Only possible in full screen and on Android; it lapses on leaving.
    if (isAndroid && Math.min(screen.width, screen.height) < 600) await screen.orientation?.lock?.('landscape').catch(() => {});
    // Esc keeps meaning "pause" (holding it still leaves full screen), where the browser allows
    navigator.keyboard?.lock?.(['Escape'])?.catch?.(() => {});
    return true;
  } catch (e) {
    return isFullscreen();
  }
}

const fsSubs = new Set();
/** Runs fn(isFullscreen) whenever that changes, also when the player leaves with Esc or a swipe. */
export function onFullscreenChange(fn) { fsSubs.add(fn); return () => fsSubs.delete(fn); }

// ------------------------------------------------------------- screen wake lock

let wake = null, waking = false;
const wantAwake = () => (input.mode === 'game' || input.mode === 'cine') && document.visibilityState === 'visible';

async function syncWakeLock() {
  if (!navigator.wakeLock || waking) return;
  if (!wantAwake()) {
    const w = wake;
    wake = null;
    if (w) w.release().catch(() => {});
    return;
  }
  if (wake) return;
  waking = true;
  try {
    const w = await navigator.wakeLock.request('screen');
    wake = w;
    // the system drops the lock whenever the page is hidden or the battery runs low
    w.addEventListener('release', () => { if (wake === w) wake = null; });
  } catch (e) { /* refused: tried again at the next mode change, return to the page or touch */ }
  waking = false;
  if (wake && !wantAwake()) syncWakeLock();
}

// ------------------------------------------------------------- page

// A hosted copy brings its own viewport tag: add what the game needs and it leaves out.
function completeViewport() {
  let m = document.querySelector('meta[name="viewport"]');
  if (!m) {
    m = document.createElement('meta');
    m.name = 'viewport';
    document.head.appendChild(m);
  }
  const have = m.content || '';
  const add = ['width=device-width', 'initial-scale=1', 'maximum-scale=1', 'user-scalable=no', 'viewport-fit=cover', 'interactive-widget=resizes-visual']
    .filter((p) => !have.includes(p.split('=')[0]));
  if (add.length) m.content = [have, ...add].filter(Boolean).join(', ');
}

// iOS only takes a bitmap for the home-screen icon, so one is drawn from the SVG.
function homeScreenIcon() {
  const link = document.querySelector('link[rel="icon"][type="image/svg+xml"]');
  if (!isIOS || !link || isStandalone()) return;
  const img = new Image();
  img.onload = () => {
    try {
      const c = document.createElement('canvas');
      c.width = c.height = 180;
      c.getContext('2d').drawImage(img, 0, 0, 180, 180);
      const l = document.createElement('link');
      l.rel = 'apple-touch-icon';
      l.href = c.toDataURL('image/png');
      document.head.appendChild(l);
    } catch (e) { /* the page still works, with a plainer icon */ }
  };
  img.src = link.href;
}

/**
 * Wires the page to the game. All hooks are optional:
 *   pause()      stop play; called when attention or the controller in use goes away during play
 *   suspend(on)  the page went to the background (true) or came back (false): silence the audio
 *   gesture()    inside a tap or click, where browsers allow audio to start. For touch that is the
 *                lifting of the finger, not the pointerdown
 */
export function initPlatform(hooks = {}) {
  completeViewport();
  homeScreenIcon();
  document.body.classList.toggle('standalone', isStandalone());

  const pause = () => { if (input.mode === 'game') hooks.pause?.(); };
  const away = () => { pause(); hooks.suspend?.(true); syncWakeLock(); };
  const back = () => { hooks.suspend?.(false); syncWakeLock(); };
  document.addEventListener('visibilitychange', () => (document.visibilityState === 'hidden' ? away() : back()));
  window.addEventListener('pagehide', away);
  window.addEventListener('pageshow', (e) => { if (e.persisted) back(); });
  window.addEventListener('blur', pause);
  window.addEventListener('gamepaddisconnected', () => {
    if (input.device !== 'gamepad') return;
    let left = [];
    try { left = [...navigator.getGamepads()].filter((p) => p && p.connected); } catch (e) { /* blocked */ }
    if (left.length) return;
    input.setDevice(document.body.classList.contains('has-touch') ? 'touch' : 'keyboard');
    pause();
  });

  const gesture = () => { hooks.gesture?.(); if (!wake) syncWakeLock(); };
  for (const t of ['touchend', 'click']) window.addEventListener(t, gesture, { passive: true });
  input.onMode(syncWakeLock);
  syncWakeLock();

  const fs = () => {
    const on = isFullscreen();
    if (!on) pause(); // leaving full screen with Esc: the player meant the pause key
    for (const fn of fsSubs) fn(on);
  };
  for (const t of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(t, fs);

  // pinch zoom: Safari ignores user-scalable=no and reports it with events of its own
  for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, (e) => e.preventDefault(), { passive: false });

  // iOS can report the old size with the last resize event of a rotation: ask again once settled
  let seen = '';
  const size = () => `${window.innerWidth}x${window.innerHeight}`;
  const settle = () => { if (size() !== seen) window.dispatchEvent(new Event('resize')); };
  window.addEventListener('resize', () => { seen = size(); });
  window.addEventListener('orientationchange', () => { seen = ''; setTimeout(settle, 400); });
}
