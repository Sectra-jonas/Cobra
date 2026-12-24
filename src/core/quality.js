// Quality tiers. A tier fixes everything that is baked into GPU resources or shader programs
// (shadow map, light count, MSAA, reflection size, which post passes exist), so it is chosen
// at boot or from the settings menu and applied on the next level load; resolution alone
// adapts continuously while playing (Renderer.trackPerformance).
import { settings } from './settings.js';

export const TIERS = {
  low: {
    name: 'low', tier: 0, maxPixelRatio: 1, minPixelRatio: 0.55, msaa: 0, shadowSize: 1024, softShadows: false, lights: 5,
    reflections: 0.25, bloomScale: 0.5, particles: 0.5, rain: 0.4, ao: false, dof: false, shafts: false, streaks: false,
    fogLayers: 0, foreground: false, sharpen: 0.5,
  },
  medium: {
    name: 'medium', tier: 1, maxPixelRatio: 1.5, minPixelRatio: 0.65, msaa: 2, shadowSize: 1536, softShadows: true, lights: 7,
    reflections: 0.35, bloomScale: 0.5, particles: 0.75, rain: 0.65, ao: false, dof: false, shafts: true, streaks: true,
    fogLayers: 2, foreground: true, sharpen: 0.35,
  },
  high: {
    name: 'high', tier: 2, maxPixelRatio: 1.75, minPixelRatio: 0.7, msaa: 4, shadowSize: 2048, softShadows: true, lights: 10,
    reflections: 0.5, bloomScale: 1, particles: 1, rain: 1, ao: true, dof: true, shafts: true, streaks: true,
    fogLayers: 3, foreground: true, sharpen: 0.2,
  },
  ultra: {
    name: 'ultra', tier: 3, maxPixelRatio: 2, minPixelRatio: 0.85, msaa: 4, shadowSize: 4096, softShadows: true, lights: 12,
    reflections: 0.75, bloomScale: 1, particles: 1.25, rain: 1.2, ao: true, dof: true, shafts: true, streaks: true,
    fogLayers: 4, foreground: true, sharpen: 0.15,
  },
};
export const TIER_NAMES = Object.keys(TIERS);

export const isTouchDevice = () => !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);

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
    if (mem <= 3 || cores <= 4) return 'low';
    // iPads (and desktop-class tablets) have the thermal room phones lack
    return shortSide >= 744 && cores >= 8 ? 'high' : 'medium';
  }
  if (/nvidia|geforce|rtx|quadro|radeon (rx|pro)|apple m\d|apple gpu|arc\b/.test(gpu)) return 'high';
  if (/intel|uhd|iris|radeon|vega|mali|adreno|powervr/.test(gpu)) return cores >= 8 ? 'medium' : 'low';
  return cores >= 8 ? 'high' : 'medium';
}

/** The tier in force: ?quality= wins, then the setting, then detection. */
export function resolveQuality(gl) {
  const q = new URLSearchParams(location.search).get('quality');
  const name = TIERS[q] ? q : TIERS[settings.get('quality')] ? settings.get('quality') : detectTier(gl);
  return TIERS[name];
}
