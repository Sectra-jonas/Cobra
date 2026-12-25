// Bloom as a downsample / upsample pyramid, with the anamorphic streaks and the halation built
// into the way up so the final pass needs a single texture read for all of it.
//
// Compared with UnrealBloomPass (10 separable blurs of up to 21 taps): a soft-knee threshold,
// a firefly-weighted first step so a one-pixel glint does not flicker, no block edges, and about
// a sixth of the texture reads. `strength`, `radius` and `threshold` mean the same as there.
// The pyramid's size follows the canvas, not the dynamic scene resolution, so a resolution step
// neither reallocates it nor changes the look; weights go by each level's size on screen.
import * as THREE from 'three';
import { shader, draw, target, LUMA, SAFE } from './fullscreen.js';

// 13-tap filter (Jimenez 2014): five overlapping 2x2 boxes, stable under sub-pixel motion.
const TAPS = /* glsl */`
uniform sampler2D tSrc;
uniform vec2 uTexel;
vec3 tap(float x, float y) { return FETCH(textureLod(tSrc, vUv + vec2(x, y) * uTexel, 0.0).rgb); }
#define BOXES \
  vec3 a = tap(-2.0, 2.0), b = tap(0.0, 2.0), c = tap(2.0, 2.0); \
  vec3 d = tap(-2.0, 0.0), e = tap(0.0, 0.0), f = tap(2.0, 0.0); \
  vec3 g = tap(-2.0, -2.0), h = tap(0.0, -2.0), i = tap(2.0, -2.0); \
  vec3 j = tap(-1.0, 1.0), k = tap(1.0, 1.0), l = tap(-1.0, -1.0), m = tap(1.0, -1.0); \
  vec3 b0 = (j + k + l + m) * 0.25, b1 = (a + b + d + e) * 0.25, b2 = (b + c + e + f) * 0.25; \
  vec3 b3 = (d + e + g + h) * 0.25, b4 = (e + f + h + i) * 0.25;
`;

const FIRST = /* glsl */`
${LUMA}${SAFE}
uniform float uThreshold;
uniform float uFirefly;
// soft knee around the threshold; well above it the colour passes in full, as before
vec3 bright(vec3 c) {
  c = safe(c);
  return c * smoothstep(uThreshold * 0.72, uThreshold * 1.28, luma(c));
}
#define FETCH bright
${TAPS}
// averages weighted against lone very bright samples (partial Karis): sparks and wet glints
// still glow, but one hot pixel cannot switch a whole halo on and off
float kw(vec3 c) { return 1.0 / (1.0 + uFirefly * luma(c)); }
void main() {
  BOXES
  float w0 = 0.5 * kw(b0), w1 = 0.125 * kw(b1), w2 = 0.125 * kw(b2), w3 = 0.125 * kw(b3), w4 = 0.125 * kw(b4);
  outColor = vec4((b0 * w0 + b1 * w1 + b2 * w2 + b3 * w3 + b4 * w4) / (w0 + w1 + w2 + w3 + w4), 1.0);
}
`;

const DOWN = /* glsl */`
#define FETCH
${TAPS}
void main() {
  BOXES
  outColor = vec4(b0 * 0.5 + (b1 + b2 + b3 + b4) * 0.125, 1.0);
}
`;

// 3x3 tent from four bilinear reads, added onto the next finer level
const UP = /* glsl */`
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform vec3 uTint;
void main() {
  vec2 o = uTexel * 0.5;
  vec3 c = textureLod(tSrc, vUv + vec2(-o.x, o.y), 0.0).rgb + textureLod(tSrc, vUv + o, 0.0).rgb
         + textureLod(tSrc, vUv - o, 0.0).rgb + textureLod(tSrc, vUv + vec2(o.x, -o.y), 0.0).rgb;
  outColor = vec4(c * 0.25 * uTint, 1.0);
}
`;

// Anamorphic flare: only the very brightest light, smeared sideways in two passes (short steps,
// then long ones) with an exponential falloff.
const STREAK = /* glsl */`
${LUMA}
uniform sampler2D tSrc;
uniform float uStep;
uniform float uFall;
uniform float uCut;
uniform float uCool;
void main() {
  vec3 sum = vec3(0.0);
  float ws = 0.0;
  for (int i = -4; i <= 4; i++) {
    float x = float(i);
    float w = exp(-abs(x) * uFall);
    vec3 c = textureLod(tSrc, vUv + vec2(x * uStep, 0.0), 0.0).rgb;
    float l = luma(c);
    c *= max(0.0, l - uCut) / max(l, 1e-3);
    sum += c * w;
    ws += w;
  }
  sum /= ws;
  // coated glass flares pale blue, whatever the lamp's colour
  outColor = vec4(mix(sum, luma(sum) * vec3(0.72, 0.95, 1.35), uCool), 1.0);
}
`;

export class Bloom {
  constructor(type) {
    this.type = type;
    this.strength = 0.75;
    this.radius = 0.55;
    this.threshold = 0.82;
    this.gain = 1;          // overall level against UnrealBloomPass at the same settings
    this.streaks = 0;       // 0..1
    this.halation = 0.35;   // warm bleed of the tight halo, like light scattering in film stock
    this.levels = [];
    this.first = shader('post.bloomFirst', FIRST, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 0.8 }, uFirefly: { value: 0.08 } });
    this.down = shader('post.bloomDown', DOWN, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.up = shader('post.bloomUp', UP, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uTint: { value: new THREE.Vector3(1, 1, 1) } }, { blend: true });
    this.streak = shader('post.streak', STREAK, { tSrc: { value: null }, uStep: { value: 0 }, uFall: { value: 0.3 }, uCut: { value: 0 }, uCool: { value: 0 } });
    this.streakRT = [target(1, 1, type, { name: 'post.streak0' }), target(1, 1, type, { name: 'post.streak1' })];
    this.weights = [];
    this.mix = 1; // what the final pass multiplies the texture with
  }

  get texture() { return this.levels[0].texture; }
  /** Unblurred highlights at a quarter of the canvas; valid between the way down and up. */
  get highlights() { return this.levels[Math.min(1, this.levels.length - 1)]; }

  /** Canvas size in pixels; `scale` = the tier's bloomScale (1: half resolution, 0.5: a quarter). */
  setSize(w, h, scale) {
    const bh = Math.max(64, Math.min(540, Math.round(h * 0.5 * scale)));
    let lw = Math.max(16, Math.round(bh * w / h)), lh = bh, n = 0;
    while (n < 8 && Math.min(lw, lh) >= 6) {
      if (!this.levels[n]) this.levels[n] = target(lw, lh, this.type, { name: 'post.bloom' + n });
      this.levels[n].setSize(lw, lh);
      n++;
      lw = Math.round(lw / 2);
      lh = Math.round(lh / 2);
    }
    while (this.levels.length > n) this.levels.pop().dispose();
    const L = this.highlights;
    for (const rt of this.streakRT) rt.setSize(Math.max(1, Math.round(L.width / 2)), L.height);
  }

  // Unreal's lerpBloomFactor by position in the pyramid: small radius favours the tight levels,
  // large radius the wide ones. Normalised so strength means the same for any number of levels.
  updateWeights() {
    const n = this.levels.length, w = this.weights;
    w.length = n;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const t = Math.min(1, Math.max(0, Math.log2(400 / Math.min(this.levels[i].height, this.levels[i].width)) / 6));
      const base = 1 - 0.8 * t;
      w[i] = Math.max(0.02, base + (1.2 - base - base) * this.radius);
      sum += w[i];
    }
    const k = 3 * Math.max(this.strength * this.gain, 1e-3) / sum;
    for (let i = 0; i < n; i++) w[i] *= k;
    this.mix = w[0];
  }

  /** `shafts`: optional light-shaft pass, fed with the highlights and added on the way up. */
  render(gl, scene, shafts = null) {
    this.updateWeights();
    const L = this.levels, W = this.weights, n = L.length;
    // Taps sit two texels of the smaller source or of the target apart, whichever is larger, so
    // the first step sees every scene pixel at any resolution ratio.
    const f = this.first.uniforms;
    f.tSrc.value = scene.texture;
    f.uTexel.value.set(Math.max(1 / scene.width, 0.5 / L[0].width), Math.max(1 / scene.height, 0.5 / L[0].height));
    f.uThreshold.value = this.threshold;
    draw(gl, this.first, L[0]);
    const d = this.down.uniforms;
    for (let i = 1; i < n; i++) {
      d.tSrc.value = L[i - 1].texture;
      d.uTexel.value.set(1 / L[i - 1].width, 1 / L[i - 1].height);
      draw(gl, this.down, L[i]);
    }
    const u = this.up.uniforms;
    const inject = Math.min(1, n - 1); // streaks and shafts join at a quarter resolution
    const streaking = this.streaks > 0.001;
    if (streaking) {
      const s = this.streak.uniforms, [A, B] = this.streakRT;
      s.tSrc.value = this.highlights.texture; s.uStep.value = 1.9 / A.width; s.uFall.value = 0.16; s.uCut.value = 1.6; s.uCool.value = 0;
      draw(gl, this.streak, A);
      s.tSrc.value = A.texture; s.uStep.value = 9 / A.width; s.uFall.value = 0.7; s.uCut.value = 0; s.uCool.value = 0.6;
      draw(gl, this.streak, B);
    }
    const lit = shafts && shafts.active ? shafts.render(gl, this.highlights) : null;
    for (let i = n - 1; i > 0; i--) {
      if (i === inject) {
        if (streaking) this.add(gl, this.streakRT[1], L[i], this.streaks / W[i], 1, 1, 1);
        if (lit) this.add(gl, lit, L[i], shafts.strength / W[i], 1, 1, 1);
      }
      // halation: the halo a little wider than the highlight itself runs warm
      const r = W[i] / W[i - 1], warm = this.halation * Math.max(0, 1 - Math.abs(L[i].height - 60) / 60);
      this.add(gl, L[i], L[i - 1], r, 1 + warm, 1 - warm * 0.12, 1 - warm * 0.3);
    }
    u.tSrc.value = null;
  }

  add(gl, src, dst, k, r, g, b) {
    const u = this.up.uniforms;
    u.tSrc.value = src.texture;
    u.uTexel.value.set(1 / src.width, 1 / src.height);
    u.uTint.value.set(r, g, b).multiplyScalar(k);
    draw(gl, this.up, dst);
  }

  dispose() {
    for (const rt of [...this.levels, ...this.streakRT]) rt.dispose();
    for (const m of [this.first, this.down, this.up, this.streak]) m.dispose();
  }
}
