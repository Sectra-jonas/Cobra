// The one full-screen pass that turns the HDR scene into the picture: it reads the scene (with
// edge filtering or sharpening, chromatic aberration and every screen distortion), applies the
// ambient occlusion, depth of field and bloom textures, tone maps (ACES), encodes to sRGB, grades
// and lays the film layer on top. It runs at the canvas resolution, so grain, letterbox edges and
// sharpness do not depend on the dynamic scene resolution. Every optional effect sits behind a
// branch on a uniform: while it is idle it costs one comparison.
import * as THREE from 'three';
import { shader, draw, LUMA, SAFE } from './fullscreen.js';

export const SHOCKS = 4; // concurrent shockwave rings

const FRAG = /* glsl */`
${LUMA}${SAFE}
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform sampler2D tAO;
uniform sampler2D tDof;
uniform vec2 uTexel;     // of the scene texture
uniform vec2 uRes;       // canvas pixels
uniform float uAspect;
uniform float uTime, uExposure, uBloom, uAO, uDof, uSharpen;
uniform float uVignette, uGrain, uGrainPx, uCA, uSat, uContrast, uHeat, uLensRain;
uniform vec3 uLift, uGamma, uGain;
uniform float uLetterbox, uFade, uScan, uC64, uDamage, uWarp;
uniform vec4 uFlash;
uniform vec4 uShock[${SHOCKS}]; // screen centre (uv), radius (screen heights), strength
uniform float uShockOn;
uniform float uZoom;       // radial blur, share of the distance to the centre
uniform vec2 uSpeed;       // edge streaks: amount, scroll phase
uniform float uRage;
uniform vec4 uEdge;        // rgb: light added at the edges, a: how much the world pales

// ---------------------------------------------------------------- noise
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
// integer hash: the same clean white noise on every GPU, unlike sin/fract tricks
uint pcg(uint v) { uint s = v * 747796405u + 2891336453u; uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; return (w >> 22u) ^ w; }
vec2 grain2(uvec2 p, uint t) { uint h = pcg(p.x + pcg(p.y + pcg(t))); return vec2(float(h & 0xffffu), float(h >> 16u)) / 65535.0; }

// ---------------------------------------------------------------- C64 mode
const vec3 PAL[16] = vec3[16](
  vec3(0.0), vec3(1.0), vec3(0.408,0.216,0.169), vec3(0.439,0.643,0.698),
  vec3(0.435,0.239,0.525), vec3(0.345,0.553,0.263), vec3(0.208,0.157,0.475), vec3(0.722,0.78,0.435),
  vec3(0.435,0.31,0.145), vec3(0.263,0.224,0.0), vec3(0.604,0.404,0.349), vec3(0.267),
  vec3(0.424), vec3(0.604,0.824,0.518), vec3(0.424,0.369,0.71), vec3(0.584)
);
float bayer4(vec2 p) {
  int x = int(mod(p.x, 4.0)), y = int(mod(p.y, 4.0)), e = x ^ y;
  return float(((e & 1) << 3) | ((y & 1) << 2) | (e & 2) | (y >> 1)) / 16.0 - 0.5;
}
vec3 c64(vec3 c, vec2 pix) {
  c = mix(vec3(dot(c, vec3(0.3, 0.59, 0.11))), c, 1.25);
  c += bayer4(pix) * 0.11;
  float best = 1e9; vec3 res = c;
  for (int i = 0; i < 16; i++) {
    vec3 d = c - PAL[i];
    float e = dot(d * vec3(0.3, 0.59, 0.11), d);
    if (e < best) { best = e; res = PAL[i]; }
  }
  return res;
}

// ---------------------------------------------------------------- lens
// Raindrops on the lens: a grid of cells, each with a drop that appears, sits, slides a little
// and evaporates; returns a refraction offset and a drop mask.
vec3 lensDrops(vec2 uv, float t) {
  vec2 g = vec2(uv.x * uAspect, uv.y) * 7.0;
  vec2 off = vec2(0.0); float mask = 0.0;
  for (int L = 0; L < 2; L++) {
    vec2 gg = g * (L == 0 ? 1.0 : 1.9) + float(L) * 3.7;
    vec2 id = floor(gg);
    float h = hash(id + float(L) * 17.0);
    float life = fract(t * (0.05 + h * 0.08) + h);
    vec2 c = id + vec2(0.2 + 0.6 * hash(id + 3.1), 0.25 + 0.5 * hash(id + 7.7));
    c.y -= smoothstep(0.55, 1.0, life) * 0.45;
    vec2 d = gg - c;
    d.y *= 1.0 + smoothstep(0.55, 1.0, life) * 0.8;
    float r = (0.07 + 0.07 * hash(id + 11.0)) * (L == 0 ? 1.0 : 0.7);
    float dl = length(d);
    float drop = smoothstep(r, r * 0.6, dl) * step(h, 0.55) * smoothstep(0.0, 0.08, life) * (1.0 - smoothstep(0.85, 1.0, life));
    off += d / r * drop * 0.012;
    mask = max(mask, drop);
  }
  return vec3(off, mask);
}

// ---------------------------------------------------------------- scene reads
// Filtering happens on range-compressed colour, so an HDR highlight cannot ring or alias.
vec3 T(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b))); }
vec3 iT(vec3 c) { return c / max(1.0 - max(c.r, max(c.g, c.b)), 1.0 / 65.0); }
vec3 S(vec2 p) { return T(safe(textureLod(tScene, p, 0.0).rgb)); }

#ifdef FXAA
// Without MSAA: FXAA (Lottes' console variant) along the local edge, sharpening elsewhere.
float edgeLuma(vec3 c) { return sqrt(luma(c)); }
vec3 sceneAt(vec2 uv) {
  vec2 h = uTexel * 0.5;
  vec3 m = S(uv), nw = S(uv + vec2(-h.x, h.y)), ne = S(uv + h), sw = S(uv - h), se = S(uv + vec2(h.x, -h.y));
  float lm = edgeLuma(m), a = edgeLuma(nw), b = edgeLuma(ne), c = edgeLuma(sw), d = edgeLuma(se);
  float lo = min(lm, min(min(a, b), min(c, d))), hi = max(lm, max(max(a, b), max(c, d)));
  if (hi - lo < max(0.018, hi * 0.07)) {
    return clamp(m + (m - (nw + ne + sw + se) * 0.25) * uSharpen * 3.0, 0.0, 0.9846);
  }
  vec2 dir = vec2((c + d) - (a + b), (a + c) - (b + d));
  float soft = max((a + b + c + d) * 0.03125, 0.0078125);
  dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + soft), -8.0, 8.0) * uTexel;
  vec3 A = 0.5 * (S(uv - dir * 0.16667) + S(uv + dir * 0.16667));
  vec3 B = A * 0.5 + 0.25 * (S(uv - dir * 0.5) + S(uv + dir * 0.5));
  float lb = edgeLuma(B);
  return lb < lo || lb > hi ? A : B;
}
#else
// Contrast-limited sharpening: steepens what the resolution scaling softened, and the clamp to
// the neighbourhood keeps it from drawing halos.
vec3 sceneAt(vec2 uv) {
  vec3 m = S(uv);
  if (uSharpen <= 0.0) return m;
  vec3 n = S(uv + vec2(0.0, uTexel.y)), s = S(uv - vec2(0.0, uTexel.y));
  vec3 e = S(uv + vec2(uTexel.x, 0.0)), w = S(uv - vec2(uTexel.x, 0.0));
  vec3 lo = min(m, min(min(n, s), min(e, w))), hi = max(m, max(max(n, s), max(e, w)));
  vec3 k = m + (m - (n + s + e + w) * 0.25) * uSharpen * 2.2;
  return clamp(k, mix(lo, m, 0.15), mix(hi, m, 0.15));
}
#endif

// ---------------------------------------------------------------- tone
// three.js' ACESFilmicToneMapping (Stephen Hill's fit), so materials look as they always did
vec3 aces(vec3 c) {
  c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * (c * (uExposure / 0.6));
  c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
  return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c, 0.0, 1.0);
}
vec3 toSRGB(vec3 c) { return mix(pow(c, vec3(0.41666)) * 1.055 - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308)))); }

void main() {
  // nothing under the letterbox bars or a finished fade needs shading
  float bar = uLetterbox * 0.12;
  if (vUv.y < bar || vUv.y > 1.0 - bar || uFade >= 1.0) { outColor = vec4(0.0, 0.0, 0.0, 1.0); return; }

  vec2 uv = vUv;
  float lens = 0.0, chroma = 0.0, crest = 0.0;
  vec2 c0 = uv - 0.5;
  float e2 = dot(c0, c0);
  if (uLensRain > 0.0) {
    // drops thin out towards the middle, where the action is
    float away = uLensRain * smoothstep(0.015, 0.16, e2);
    vec3 ld = lensDrops(uv, uTime);
    uv -= ld.xy * away;
    lens = ld.z * away;
  }
  if (uWarp > 0.0) {
    vec2 d = uv - 0.5;
    uv += d * uWarp * 0.06 * sin(length(d) * 30.0 - uTime * 20.0);
  }
  if (uShockOn > 0.0) {
    for (int i = 0; i < ${SHOCKS}; i++) {
      vec4 s = uShock[i];
      if (s.w <= 0.0) continue;
      vec2 d = (uv - s.xy) * vec2(uAspect, 1.0);
      float len = length(d);
      float x = (len - s.z) / (0.018 + s.z * 0.2);
      float ring = exp(-x * x) * s.w;
      uv -= d / max(len, 1e-4) * vec2(1.0 / uAspect, 1.0) * ring * x * 1.6;
      chroma += ring;
      crest += max(0.0, x) * ring;
    }
  }
  // heat haze, strongest at the bottom of the frame
  if (uHeat > 0.0) {
    float k = uHeat * smoothstep(0.85, 0.0, uv.y);
    uv.x += (noise(uv * vec2(18.0, 9.0) + vec2(0.0, -uTime * 2.2)) - 0.5) * 0.006 * k;
    uv.y += (noise(uv * vec2(14.0, 7.0) + vec2(3.0, -uTime * 1.7)) - 0.5) * 0.004 * k;
  }
  vec2 cell = vec2(0.0);
  if (uC64 > 0.5) {
    vec2 lo = uAspect >= 1.0 ? vec2(floor(200.0 * uAspect + 0.5), 200.0) : vec2(200.0, floor(200.0 / uAspect + 0.5));
    cell = floor(uv * lo);
    uv = (cell + 0.5) / lo;
  }

  vec2 dc = uv - 0.5;
  float r2 = dot(dc, dc);
  vec3 t = sceneAt(uv);

  // zoom punch and speed: a blur that grows away from the centre, so the hero stays readable
  float still = 1.0;
  if (uZoom > 0.0 || uSpeed.x > 0.0) {
    float side = smoothstep(0.24, 0.5, abs(dc.x));
    vec2 v = dc * uZoom * smoothstep(0.02, 0.22, r2) + vec2(dc.x * side * uSpeed.x * 0.08, 0.0);
    float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    vec3 sum = vec3(0.0);
    for (int i = 0; i < 8; i++) sum += S(uv - v * (float(i) + j) / 8.0);
    still = 1.0 - smoothstep(0.0, 0.004, length(v));
    t = mix(sum / 8.0, t, still);
  }

  // chromatic aberration, none in the middle of the picture
  float ca = uCA * (0.4 + r2 * 3.2) * smoothstep(0.01, 0.16, r2) + uDamage * 0.004 + chroma * 0.35;
  if (ca * sqrt(r2) > uTexel.y * 0.3) {
    vec3 m = S(uv);
    t.r += (S(uv + dc * ca).r - m.r) * still;
    t.b += (S(uv - dc * ca).b - m.b) * still;
    t = clamp(t, 0.0, 0.9846);
  }
  vec3 col = iT(t);

  if (uDof > 0.0) {
    vec4 d = textureLod(tDof, uv, 0.0);
    col = mix(col, d.rgb, d.a * uDof);
  }
  if (uAO > 0.0) {
    // light sources and brightly lit surfaces are not dimmed by occlusion
    float a = mix(textureLod(tAO, uv, 0.0).r, 1.0, smoothstep(0.35, 1.4, luma(col)));
    col *= mix(1.0, a * a * (1.7 - 0.7 * a), uAO);
  }
  col += textureLod(tBloom, uv, 0.0).rgb * uBloom;

  // ---------------- display-referred from here: the grade the levels are calibrated in
  col = toSRGB(aces(col));
  col = pow(col, 1.0 / uGamma);
  col = col * uGain + uLift * (1.0 - col);
  float l = luma(col);
  col = mix(vec3(l), col, uSat);
  // contrast as an S-curve around mid-grey (slope uContrast there) that keeps the toe: a linear
  // stretch clipped everything under ~4% to black, and with it every unlit ledge
  vec3 c2 = clamp(2.0 * col, 0.0, 2.0);
  col = mix(0.5 * pow(c2, vec3(uContrast)), 1.0 - 0.5 * pow(2.0 - c2, vec3(uContrast)), step(1.0, c2));

  // Cold Blood: the world goes to cold steel, a touch brighter so shapes read; reds become embers
  if (uRage > 0.0) {
    float g = luma(col);
    float red = smoothstep(0.44, 0.2, max(col.g, col.b * 0.8) / max(col.r, 1e-3)) * smoothstep(0.08, 0.3, col.r);
    vec3 cold = g * vec3(0.84, 1.02, 1.2) * (1.12 - 0.12 * g) + vec3(0.004, 0.010, 0.020);
    vec3 ember = vec3(col.r * 1.25, max(col.g, col.r * 0.2) * 0.8, col.b * 0.45);
    col = mix(col, mix(cold, ember, red), uRage * 0.9);
  }
  // damage pulse: desaturate + red edge
  if (uDamage > 0.0) {
    float g = dot(col, vec3(0.3, 0.59, 0.11));
    col = mix(col, g * vec3(1.1, 0.75, 0.75), uDamage * 0.5);
    col += vec3(0.45, 0.0, 0.02) * uDamage * smoothstep(0.15, 0.55, r2 * 2.2);
  }

  col *= mix(1.0, smoothstep(0.95, 0.15, r2 * 1.9), uVignette);
  if (uEdge.a > 0.0) {
    // low health and Cold Blood: the world pales a little, the rim of the picture glows
    col = mix(col, vec3(luma(col)), uEdge.a);
    col += uEdge.rgb * smoothstep(0.1, 0.5, e2) * (1.0 - col);
  }
  if (uSpeed.x > 0.0) {
    // thin streaks rushing past at the left and right edges
    vec2 q = vec2(vUv.x * 3.0 + uSpeed.y, floor(vUv.y * 150.0));
    float h = hash(vec2(q.y, 3.0));
    float s = smoothstep(0.72, 1.0, noise(vec2(q.x * (1.0 + h) + h * 40.0, q.y * 7.31)));
    col += vec3(0.75, 0.85, 1.0) * s * smoothstep(0.3, 0.5, abs(c0.x)) * uSpeed.x * 0.16;
  }
  col += lens * 0.035 + crest * 1.6;

  if (uC64 > 0.5) {
    col = c64(clamp(col, 0.0, 1.0), cell);
  } else {
    // film grain, a fixed size on screen: strongest in the mid-tones, light in the shadows so
    // dark scenes stay clean
    vec2 n = grain2(uvec2(gl_FragCoord.xy / uGrainPx), uint(floor(uTime * 24.0)));
    float shape = (0.45 + 0.55 * smoothstep(0.0, 0.22, l)) * (1.0 - l * 0.6);
    col += (n.x + n.y - 1.0) * uGrain * shape * 0.62;
    // scanlines (cinematic intro flavour)
    col *= 1.0 - uScan * 0.12 * (0.5 + 0.5 * cos(floor(gl_FragCoord.y / uGrainPx) * 3.14159265));
  }

  // flash (muzzle/explosion/lightning) and fades
  col = mix(col, uFlash.rgb, uFlash.a);
  // one 8-bit step of noise breaks up banding in dark gradients
  vec2 dn = grain2(uvec2(gl_FragCoord.xy) + 4096u, 7u);
  col += (dn.x + dn.y - 1.0) / 255.0;
  outColor = vec4(clamp(col, 0.0, 1.0) * (1.0 - uFade), 1.0);
}
`;

export class FinalPass {
  constructor() {
    this.uniforms = {
      tScene: { value: null }, tBloom: { value: null }, tAO: { value: null }, tDof: { value: null },
      uTexel: { value: new THREE.Vector2(1, 1) }, uRes: { value: new THREE.Vector2(1, 1) }, uAspect: { value: 1 },
      uTime: { value: 0 }, uExposure: { value: 1 }, uBloom: { value: 1 }, uAO: { value: 0 }, uDof: { value: 0 }, uSharpen: { value: 0 },
      uVignette: { value: 0.35 }, uGrain: { value: 0.05 }, uGrainPx: { value: 1 }, uCA: { value: 0.0015 },
      uSat: { value: 1.08 }, uContrast: { value: 1.06 }, uHeat: { value: 0 }, uLensRain: { value: 0 },
      uLift: { value: new THREE.Vector3(0, 0, 0) }, uGamma: { value: new THREE.Vector3(1, 1, 1) }, uGain: { value: new THREE.Vector3(1, 1, 1) },
      uLetterbox: { value: 0 }, uFade: { value: 0 }, uScan: { value: 0 }, uC64: { value: 0 }, uDamage: { value: 0 }, uWarp: { value: 0 },
      uFlash: { value: new THREE.Vector4(1, 1, 1, 0) },
      uShock: { value: Array.from({ length: SHOCKS }, () => new THREE.Vector4()) }, uShockOn: { value: 0 },
      uZoom: { value: 0 }, uSpeed: { value: new THREE.Vector2(0, 0) }, uRage: { value: 0 }, uEdge: { value: new THREE.Vector4(0, 0, 0, 0) },
    };
    // both variants share the uniforms; the tier decides which one is ever compiled
    this.plain = shader('post.final', FRAG, this.uniforms);
    this.fxaa = shader('post.finalFxaa', FRAG, this.uniforms, { defines: { FXAA: 1 } });
    this.material = this.plain;
  }

  render(gl, target = null) { draw(gl, this.material, target); }

  dispose() { this.plain.dispose(); this.fxaa.dispose(); }
}
