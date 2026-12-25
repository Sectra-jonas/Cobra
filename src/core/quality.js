// Quality tiers. A tier fixes everything that is baked into GPU resources or shader programs
// (shadow map, light count, MSAA, reflection size, which post passes exist), so it is chosen
// at boot or from the settings menu and applied on the next level load; resolution alone
// adapts continuously while playing (Renderer.trackPerformance). `megapixels`: a small screen may
// exceed maxPixelRatio up to this many, so a phone is not rendered as if it were a monitor.
// `relief`: size of the big normal and roughness maps against their colour maps.
import { settings } from './settings.js';

export const TIERS = {
  low: {
    name: 'low', tier: 0, maxPixelRatio: 1, megapixels: 0.5, minPixelRatio: 0.55, msaa: 0, shadowSize: 1024, softShadows: false, lights: 5,
    reflections: 0.25, bloomScale: 0.5, particles: 0.5, rain: 0.4, ao: false, dof: false, shafts: false, streaks: false,
    fogLayers: 0, foreground: false, sharpen: 0.5, relief: 0.5,
  },
  medium: {
    name: 'medium', tier: 1, maxPixelRatio: 1.5, megapixels: 1.3, minPixelRatio: 0.65, msaa: 2, shadowSize: 1536, softShadows: true, lights: 7,
    reflections: 0.35, bloomScale: 0.5, particles: 0.75, rain: 0.65, ao: false, dof: false, shafts: true, streaks: true,
    fogLayers: 2, foreground: true, sharpen: 0.35, relief: 0.5,
  },
  high: {
    name: 'high', tier: 2, maxPixelRatio: 1.75, megapixels: 2.8, minPixelRatio: 0.7, msaa: 4, shadowSize: 2048, softShadows: true, lights: 10,
    reflections: 0.5, bloomScale: 1, particles: 1, rain: 1, ao: true, dof: true, shafts: true, streaks: true,
    fogLayers: 3, foreground: true, sharpen: 0.2, relief: 1,
  },
  ultra: {
    name: 'ultra', tier: 3, maxPixelRatio: 2, megapixels: 5, minPixelRatio: 0.85, msaa: 4, shadowSize: 4096, softShadows: true, lights: 12,
    reflections: 0.75, bloomScale: 1, particles: 1.25, rain: 1.2, ao: true, dof: true, shafts: true, streaks: true,
    fogLayers: 4, foreground: true, sharpen: 0.15, relief: 1,
  },
};
export const TIER_NAMES = Object.keys(TIERS);

/** The highest scene resolution of a tier, in device pixels per CSS pixel, for a w x h CSS pixel view. */
export const ratioCap = (tier, w, h, dpr) => Math.min(dpr, 2.5, Math.max(tier.maxPixelRatio, Math.sqrt(tier.megapixels * 1e6 / Math.max(1, w * h))));

export const isTouchDevice = () => !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);

// Mobile GPUs that carry `high` on a tablet's screen. The name says it, the core count does not:
// budget tablets have eight cores too.
const STRONG_MOBILE = /adreno \(tm\) (6[56]\d|7[3-9]\d|8[2-9]\d)|mali-g(7[6-9]\b|7\d\d|61\d)|immortalis|xclipse/;

/** Picks a tier from the GPU name and device class. `gl`: a WebGL2 context. */
export function detectTier(gl) {
  let gpu = '';
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '').toLowerCase();
  } catch (e) { /* masked */ }
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 8; // Safari and Firefox do not report it
  const shortSide = Math.min(screen.width, screen.height);
  if (/swiftshader|llvmpipe|software|basic render/.test(gpu)) return 'low';
  if (isTouchDevice()) {
    // iPads (and desktop-class tablets) have the thermal room phones lack
    const tablet = shortSide >= 744;
    // Safari hides the model and reports 2-4 cores even on fast iPhones: anything that runs this
    // page (import maps: iOS 16.4) has a GPU for medium, and the resolution adapts from there
    if (/apple/.test(gpu)) return tablet && cores >= 8 ? 'high' : 'medium';
    if (mem <= 3 || cores <= 4) return 'low';
    return tablet && cores >= 8 && STRONG_MOBILE.test(gpu) ? 'high' : 'medium';
  }
  if (/nvidia|geforce|rtx|quadro|radeon (rx|pro)|apple m\d|apple gpu|arc\b/.test(gpu)) return 'high';
  if (/intel|uhd|iris|radeon|vega|mali|adreno|powervr/.test(gpu)) return cores >= 8 ? 'medium' : 'low';
  return cores >= 8 ? 'high' : 'medium';
}

// Steps the detected tier has been lowered because the device could not hold it. Kept for the
// session, so that a reload does not start with the stutter again.
const LOWERED = 'cobra.tierDrop';
let lowered = 0;
try { lowered = Math.min(3, parseInt(sessionStorage.getItem(LOWERED), 10) || 0); } catch (e) { /* storage blocked */ }

/** The tier for the `auto` setting. */
export const autoTier = (gl) => TIER_NAMES[Math.max(0, TIERS[detectTier(gl)].tier - lowered)];

/** What the player or the address asks for: a tier name, or null for `auto`. */
export function chosenTier() {
  const q = new URLSearchParams(location.search).get('quality');
  return TIERS[q] ? q : TIERS[settings.get('quality')] ? settings.get('quality') : null;
}

/** Lowers the automatic choice by one tier from now on. False when it is at the lowest already. */
export function lowerAutoTier(gl) {
  if (autoTier(gl) === TIER_NAMES[0]) return false;
  lowered++;
  try { sessionStorage.setItem(LOWERED, lowered); } catch (e) { /* storage blocked */ }
  return true;
}

/** The tier in force: ?quality= wins, then the setting, then detection. */
export const resolveQuality = (gl) => TIERS[chosenTier() || autoTier(gl)];
