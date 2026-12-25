// Combat and weather effects. One visual language for the whole game: a hit is a hard white-hot
// shape for two or three frames (star, slash, ring), then fast coloured streaks, then slow
// smoke or dust that takes the colour of the lamps around it.
//
// CPU-simulated billboards in two instanced draws (lit smoke/fire/blood below, glowing things on
// top) sharing one procedural sprite atlas, plus instanced mesh debris with bouncy physics and a
// ring buffer of bullet-hole decals. Effects are described by presets (numbers or [min, max]
// ranges) and written straight into typed arrays, so firing one allocates nothing.
import * as THREE from 'three';
import * as TX from './textures.js';
import { fieldUniforms, FIELD_GLSL } from './lightpool.js';

const TAU = Math.PI * 2;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (v) => (typeof v === 'number' ? v : v[0] + Math.random() * (v[1] - v[0]));
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

// How many particles every effect spawns, from the quality tier.
let SCALE = 1;
export function setParticleScale(k) { SCALE = Math.max(0.25, k); }
const N = (n) => Math.max(1, Math.round(n * SCALE));

// ------------------------------------------------------------------ atlas

// 4 x 4 cells. Channels: R coverage, G the order in which the sprite dissolves (low goes first;
// the shader eats it away with a moving threshold), B inner shading (dark side .. hot core).
const S = {
  glow: 0, smoke: 1, streak: 2, ring: 3, puff: 4, slash: 5, star: 6, fire: 7,
  splat: 8, drop: 9, crown: 10, flame: 11, dust: 12, shard: 13, ghost: 14, hole: 15,
};

const segDist = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay, t = clamp01(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy));
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
};
// a figure thrown into a sideways dash (toward +x), for the after-image
const DASHER = [
  [0.30, 0.56, 0.31, 0.57, 0.115], // head
  [0.16, 0.36, -0.10, -0.02, 0.135], // torso
  [0.16, 0.34, 0.44, 0.12, 0.05], [0.44, 0.12, 0.60, 0.30, 0.04], // leading arm
  [0.10, 0.34, -0.22, 0.34, 0.05], [-0.22, 0.34, -0.42, 0.16, 0.04], // trailing arm
  [-0.08, -0.06, 0.28, -0.24, 0.085], [0.28, -0.24, 0.30, -0.64, 0.06], [0.30, -0.66, 0.42, -0.68, 0.045], // front leg
  [-0.12, -0.06, -0.36, -0.36, 0.08], [-0.36, -0.36, -0.68, -0.50, 0.055], [-0.68, -0.50, -0.74, -0.40, 0.04], // back leg
];

// directions and lengths of the blood splat's fingers: [x, y, length, width, drop radius]
const FINGERS = [[-46, 0.52], [-30, 0.86], [-17, 0.62], [-6, 1.18], [5, 0.80], [14, 1.02], [27, 0.60], [38, 0.92], [58, 0.44], [150, 0.24], [-140, 0.26]]
  .map(([a, l], i) => [Math.cos(a * Math.PI / 180), Math.sin(a * Math.PI / 180), l, 0.8 + (i * 37 % 10) * 0.05, 0.022 + (i * 53 % 7) * 0.006]);

let atlas = null;
function makeAtlas() {
  if (atlas) return atlas;
  const C = 256, W = C * 4;
  const data = new Uint8Array(W * W * 4);
  // all sprites share one tileable noise field, sampled at different places and scales
  const nz = new Float32Array(128 * 128), nz2 = new Float32Array(128 * 128);
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    nz[y * 128 + x] = TX.fbm(x / 128 * 6, y / 128 * 6, 6, 5, 202);
    nz2[y * 128 + x] = TX.fbm(x / 128 * 6, y / 128 * 6, 6, 4, 431);
  }
  const noise = (T, u, v) => { // bilinear, tiling
    u = (u - Math.floor(u)) * 128; v = (v - Math.floor(v)) * 128;
    const x = u | 0, y = v | 0, fx = u - x, fy = v - y, x1 = (x + 1) & 127, y1 = (y + 1) & 127;
    return (T[y * 128 + x] * (1 - fx) + T[y * 128 + x1] * fx) * (1 - fy) + (T[y1 * 128 + x] * (1 - fx) + T[y1 * 128 + x1] * fx) * fy;
  };
  const out = [0, 0, 0];
  const set = (a, g, b) => { out[0] = a; out[1] = g; out[2] = b; };
  // each: (x, y) in -1..1 with y up, d distance from the centre, an angle
  const cloud = (seed, lump, x, y, d) => {
    const u = x * 0.5 + seed, v = y * 0.5 + seed * 1.7;
    const wx = (noise(nz2, u * 1.4, v * 1.4) - 0.5) * 0.22, wy = (noise(nz2, u * 1.4 + 0.5, v * 1.4) - 0.5) * 0.22;
    const n = noise(nz, u * 0.8 + wx, v * 0.8 + wy), n2 = noise(nz2, u * 2.1, v * 2.1);
    const h = n * 0.7 + n2 * 0.3;
    const a = smooth(0.0, 0.62, (1 - d) * 1.15 + (h - 0.5) * lump - 0.05) * smooth(1, 0.8, d);
    // lit from above: compare the density with a sample toward the light
    const up = noise(nz, u * 0.8 + wx - 0.02, v * 0.8 + wy + 0.05);
    set(a, clamp01(h * 1.5 - 0.25 + (1 - d) * 0.3), clamp01(0.55 + (h - up) * 2.4 + y * 0.22));
  };
  const DRAW = [
    (x, y, d) => { const a = clamp01(1 - d); set(Math.pow(a, 2.2) * 0.75 + smooth(0.28, 0.0, d) * 0.25, 1, a); },
    (x, y, d) => cloud(0.13, 1.0, x, y, d),
    // spark: a needle with a hot head
    (x, y) => { const t = (x + 1) / 2, w = 0.16 * smooth(0, 0.75, t) * smooth(1.0, 0.92, t) + 1e-4; set(clamp01(1 - Math.abs(y) / w) * smooth(0, 0.5, t), 1, t); },
    // thin shock ring, sharp outside and soft inside
    (x, y, d) => { const o = smooth(0.97, 0.93, d), i = smooth(0.45, 0.93, d); set(o * Math.pow(i, 2.5), noise(nz, x * 0.4, y * 0.4) * 1.3, smooth(0.8, 0.93, d)); },
    (x, y, d) => cloud(0.61, 1.5, x, y, d),
    // slash: a crescent, blunt at the leading tip (+x end), dissolving from the tail
    (x, y) => {
      const r = Math.hypot(x, y + 0.45), an = Math.atan2(x, y + 0.45), t = clamp01((an + 1.05) / 2.1);
      const th = 0.30 * Math.pow(Math.sin(Math.PI * Math.pow(t, 1.35)), 0.8) + 1e-4;
      const e = 1.14 - r; // distance inside the outer edge
      const a = smooth(0, 0.025, e) * smooth(th, th * 0.25, e) * (Math.abs(an) < 1.05 ? 1 : 0);
      set(a * (0.72 + 0.28 * noise(nz2, an * 0.35, r * 3.2)), clamp01(t * 0.95 + (noise(nz, an * 0.3, r * 2.6) - 0.5) * 0.25), smooth(0.16, 0.02, e));
    },
    // star flash: four long and four short points
    (x, y, d, an) => {
      const p4 = Math.pow(Math.abs(Math.cos(an * 2)), 16), p8 = Math.pow(Math.abs(Math.cos(an * 2 + Math.PI / 2 * 0.86)), 18);
      const w = 0.20 + 0.76 * p4 + 0.40 * p8;
      set(smooth(w, w * 0.35, d) * smooth(1, 0.9, d), 1 - d, smooth(w * 0.8, 0, d));
    },
    // fire: dense lumps with a hot heart
    (x, y, d) => { cloud(0.37, 1.7, x, y, d); out[2] = clamp01((out[1] - 0.25) * 1.3 * (1.25 - d * 0.7)); },
    // splat: a wet knot at the left throwing tapered fingers and drops toward +x
    (x, y) => {
      let m = Math.hypot((x + 0.42) * 0.8, y) - 0.17 - 0.07 * noise(nz2, Math.atan2(y, x + 0.42) * 0.6, 0.2), n = noise(nz, x * 0.8, y * 0.8);
      for (const f of FINGERS) {
        const t = clamp01(((x + 0.42) * f[0] + y * f[1]) / f[2]);
        m = Math.min(m, Math.hypot(x + 0.42 - f[0] * f[2] * t, y - f[1] * f[2] * t) - (0.085 * (1 - t) + 0.016) * f[3]);
        m = Math.min(m, Math.hypot(x + 0.42 - f[0] * (f[2] + 0.1), y - f[1] * (f[2] + 0.1)) - f[4]);
      }
      set(smooth(0.012, -0.018, m), clamp01(0.95 - (x + 0.6) * 0.55 + (n - 0.5) * 0.8), clamp01(0.35 + y * 0.9 + (n - 0.5) * 1.4));
    },
    // drop: round head, tapering tail
    (x, y) => { const t = (x + 1) / 2, w = 0.30 * Math.sqrt(clamp01(1 - Math.pow((t - 0.72) / 0.26, 2))) , tail = t < 0.72 ? 0.30 * Math.pow(t / 0.72, 2.2) : w; set(smooth(tail, tail * 0.75, Math.abs(y)) * (tail > 0.004 ? 1 : 0), 1, clamp01(0.5 + y * 2)); },
    // splash crown: thin jets curling outward from a flat ring
    (x, y) => {
      let m = smooth(0.09, 0.0, Math.abs(Math.hypot(x / 0.6, (y + 0.78) / 0.14) - 1) * 0.25) * 0.8;
      for (let k = -3; k <= 3; k++) {
        const h = 0.55 + 0.75 * noise(nz, k * 0.31 + 0.13, 0.6), t = clamp01((y + 0.8) / h), jx = k * (0.13 + 0.13 * t * t);
        m = Math.max(m, smooth(0.05, 0.01, Math.abs(x - jx) + (y > -0.8 && y < -0.8 + h ? 0 : 1)) * (0.4 + 0.6 * t), smooth(0.065, 0.03, Math.hypot(x - k * 0.27, y + 0.8 - h - 0.09)));
      }
      set(m, clamp01((y + 1) * 0.8), 0.8);
    },
    // muzzle flame, blowing toward +x from the left edge
    (x, y) => {
      const t = (x + 1) / 2, n = noise(nz, t * 0.9, y * 0.8 + 0.4), w = 0.42 * Math.pow(Math.sin(Math.PI * Math.pow(clamp01(t * 0.97 + 0.02), 0.55)), 1.2) * (0.62 + n * 0.75) + 1e-4;
      const lobes = Math.max(smooth(w, w * 0.35, Math.abs(y)), smooth(0.055, 0.0, Math.abs(Math.abs(y) - t * 0.75)) * smooth(0.62, 0.1, t));
      set(lobes * smooth(1, 0.8, t), 1 - t, clamp01(1.25 - t * 1.1 - Math.abs(y) / w * 0.5));
    },
    // dust: thin wisps, mostly along the ground
    (x, y, d) => { cloud(0.83, 1.9, x, y * 1.25, Math.min(1, Math.hypot(x, y * 1.25))); out[0] *= 0.35 + 0.65 * noise(nz2, x * 0.9 + 0.1, y * 1.9); void d; },
    // shard: a chipped splinter
    (x, y) => { const e = Math.max(Math.abs(y + x * 0.22) * 2.6 + Math.abs(x) * 0.5, Math.abs(x) * 1.12, (x * 0.7 - y) * 1.9); set(smooth(0.92, 0.84, e), 1, y > x * 0.2 ? 0.9 : 0.45); },
    // dash ghost: the body thrown forward, smeared into speed streaks behind it
    (x, y) => {
      let a = 0;
      for (let k = 0; k < 14; k++) {
        let m = 1e9;
        for (const s of DASHER) m = Math.min(m, segDist(x * 1.12 - 0.1 + k * 0.045, y * 1.05, s[0], s[1], s[2], s[3]) - s[4]);
        a = Math.max(a, smooth(0.05, -0.06, m) * (k ? 0.52 - k * 0.037 : 1));
      }
      const st = noise(nz2, x * 0.07 + 0.3, y * 1.9), v = noise(nz, x * 0.09, y * 3.1);
      set(a * (0.25 + 1.1 * smooth(0.3, 0.75, st * 0.6 + v * 0.4)), clamp01(0.45 + x * 0.6 + (v - 0.5) * 0.7), 0.45);
    },
    // bullet hole: chipped rim, dark pit, radial cracks (G: 0 pit .. 1 bright rim)
    (x, y, d, an) => {
      const n = noise(nz2, an * 0.8, 0.2), chip = 0.42 + n * 0.32, crack = smooth(0.93, 0.985, Math.abs(Math.cos(an * 2.5 + n * 3))) * smooth(0.98, 0.45, d) * 0.7;
      const pit = smooth(0.27, 0.19, d);
      set(Math.max(smooth(chip, chip * 0.8, d), crack), Math.max(0, smooth(0.22, 0.34, d) * (0.45 + 0.55 * clamp01(0.5 + y)) - crack * 0.4) * (1 - pit), pit);
    },
  ];
  for (let i = 0; i < 16; i++) {
    const cx = (i % 4) * C, cy = (i >> 2) * C;
    for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {
      // a 3% margin keeps neighbours out of each other's mip levels
      const px = ((x + 0.5) / C * 2 - 1) * 1.06, py = ((y + 0.5) / C * 2 - 1) * 1.06;
      const j = ((cy + y) * W + cx + x) * 4;
      if (Math.abs(px) >= 1 || Math.abs(py) >= 1) { data[j + 3] = 255; continue; }
      DRAW[i](px, py, Math.hypot(px, py), Math.atan2(py, px));
      data[j] = clamp01(out[0]) * 255; data[j + 1] = clamp01(out[1]) * 255; data[j + 2] = clamp01(out[2]) * 255; data[j + 3] = 255;
    }
  }
  atlas = new THREE.DataTexture(data, W, W);
  atlas.minFilter = THREE.LinearMipmapLinearFilter;
  atlas.magFilter = THREE.LinearFilter;
  atlas.generateMipmaps = true;
  atlas.needsUpdate = true;
  return atlas;
}

const ATLAS_GLSL = /* glsl */`
  vec3 sprite(float idx, vec2 q) { // q in -1..1, y up; the 3% cell margin is undone here
    vec2 cell = vec2(mod(idx, 4.0), floor(idx * 0.25));
    return texture2D(uAtlas, (cell + 0.5 + clamp(q, -1.0, 1.0) * 0.4717) * 0.25).rgb;
  }`;

const VERT = /* glsl */`
  attribute vec4 aPos;   // xyz, size
  attribute vec4 aCol;
  attribute vec4 aSpr;   // sprite, rotation, x scale (< 0 mirrors), y scale
  attribute vec4 aMod;   // additive, lit by the lamps, dissolve threshold, soft floor
  varying vec4 vCol;
  varying vec4 vMod;
  varying vec2 vQ;
  varying float vSpr;
  varying float vY;
  ${FIELD_GLSL}
  #ifdef FOG_EXP2
    uniform float fogDensity;
    uniform vec3 fogColor;
  #endif
  void main() {
    vQ = position.xy * 2.0;
    vSpr = aSpr.x;
    vMod = aMod;
    vec2 c = position.xy * vec2(aSpr.z, aSpr.w) * aPos.w;
    float s = sin(aSpr.y), k = cos(aSpr.y);
    vec4 mv = modelViewMatrix * vec4(aPos.xyz, 1.0);
    mv.xy += vec2(k * c.x - s * c.y, s * c.x + k * c.y);
    vY = aPos.y + s * c.x + k * c.y;
    gl_Position = projectionMatrix * mv;
    vCol = aCol;
    if (aMod.y > 0.0) vCol.rgb *= mix(vec3(1.0), uFieldAmb + lightField(aPos.xy), aMod.y);
    float near = smoothstep(0.4, 2.0, -mv.z);
    vCol.a *= near;
    #ifdef FOG_EXP2
      float f = 1.0 - exp(-fogDensity * fogDensity * mv.z * mv.z);
      vCol.rgb = mix(vCol.rgb, fogColor * (1.0 - aMod.x), f);
    #endif
  }`;
const FRAG = /* glsl */`
  uniform sampler2D uAtlas;
  varying vec4 vCol;
  varying vec4 vMod;
  varying vec2 vQ;
  varying float vSpr;
  varying float vY;
  ${ATLAS_GLSL}
  void main() {
    vec3 t = sprite(vSpr, vQ);
    float a = t.r * vCol.a;
    if (vMod.z > 0.0) a *= smoothstep(vMod.z - 0.16, vMod.z + 0.10, t.g);
    // big soft puffs sink into the ground instead of being cut by it
    a *= smoothstep(vMod.w - 0.02, vMod.w + 0.45, vY);
    if (a < 0.003) discard;
    gl_FragColor = vec4(vCol.rgb * (0.45 + 1.1 * t.b) * a, a * (1.0 - vMod.x));
  }`;

// ------------------------------------------------------------------- pool

// Per particle: position, velocity, age and life, size and colour at birth and death, forces...
const F = 34;
const [X, Y, Z, VX, VY, VZ, AGE, LIFE, SZ0, SZ1, R0, G0, B0, A0, R1, G1, B1, A1, GRAV, DRAG, SPIN, ROT, SPR, STRETCH, FLOOR, BOUNCE, ADD, LIT, ER0, ER1, SX, SY, DELAY, SOFT] = Array.from({ length: F }, (_, i) => i);
const G = 16; // floats per instance on the GPU

/** Fills in a preset. Values are numbers or [min, max]; c0/c1 rgba at birth/death (linear, HDR). */
const preset = (o) => ({
  sprite: 0, size: 0.3, size1: null, life: 1, c0: [1, 1, 1, 1], c1: null, grav: 0, drag: 0, spin: 0, rot: null,
  stretch: 0, bounce: 0.35, add: 1, lit: 0, e0: 0, e1: 0, sx: 1, sy: 1, delay: 0, soft: 0, ...o,
});

class Pool {
  constructor(cap, order) {
    this.cap = cap;
    this.count = 0;
    this.d = new Float32Array(cap * F);
    this.g = new Float32Array(cap * G);
    const quad = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = quad.index;
    geo.setAttribute('position', quad.attributes.position);
    this.buf = new THREE.InstancedInterleavedBuffer(this.g, G).setUsage(THREE.DynamicDrawUsage);
    ['aPos', 'aCol', 'aSpr', 'aMod'].forEach((n, i) => geo.setAttribute(n, new THREE.InterleavedBufferAttribute(this.buf, 4, i * 4)));
    geo.instanceCount = 1; // an empty pool draws one zero-size quad, so the program and buffer stay warm
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...fieldUniforms, uAtlas: { value: makeAtlas() } },
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide, // mirrored sprites wind backwards
      // premultiplied: "additive" is a per-particle amount, so fire can burn out into smoke
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    this.geo = geo;
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
  }

  /** Spawns one particle of preset P. tint: rgb multiplier array; rot, floor, flip optional. */
  emit(P, x, y, z, vx = 0, vy = 0, vz = 0, size = 1, tint = null, rot = null, floor = -1e9, flip = 1) {
    // full: replace a random one rather than refuse (the newest effect matters most)
    const i = this.count < this.cap ? this.count++ : (Math.random() * this.cap) | 0;
    const d = this.d, o = i * F, c0 = P.c0, c1 = P.c1 || c0;
    d[o + X] = x; d[o + Y] = y; d[o + Z] = z; d[o + VX] = vx; d[o + VY] = vy; d[o + VZ] = vz;
    d[o + AGE] = 0; d[o + LIFE] = pick(P.life);
    const s0 = pick(P.size) * size;
    d[o + SZ0] = s0; d[o + SZ1] = P.size1 === null ? s0 : pick(P.size1) * size;
    for (let k = 0; k < 3; k++) { const t = tint ? tint[k] : 1; d[o + R0 + k] = c0[k] * t; d[o + R1 + k] = c1[k] * t; }
    d[o + A0] = c0[3]; d[o + A1] = P.c1 ? c1[3] : 0;
    d[o + GRAV] = P.grav; d[o + DRAG] = P.drag; d[o + SPIN] = pick(P.spin);
    d[o + ROT] = rot !== null ? rot : P.rot !== null ? pick(P.rot) : Math.random() * TAU;
    d[o + SPR] = P.sprite; d[o + STRETCH] = P.stretch; d[o + FLOOR] = floor; d[o + BOUNCE] = P.bounce;
    d[o + ADD] = P.add; d[o + LIT] = P.lit; d[o + ER0] = P.e0; d[o + ER1] = P.e1;
    d[o + SX] = pick(P.sx) * flip; d[o + SY] = P.sy; d[o + DELAY] = P.delay; d[o + SOFT] = P.soft;
  }

  update(dt) {
    const d = this.d, g = this.g, n = this.count;
    let w = 0;
    for (let i = 0; i < n; i++) {
      let o = i * F;
      d[o + AGE] += dt;
      if (d[o + AGE] >= d[o + LIFE]) continue;
      if (w !== i) { d.copyWithin(w * F, o, o + F); o = w * F; } // compact in place
      const t = d[o + AGE] / d[o + LIFE], k = Math.max(0, 1 - d[o + DRAG] * dt);
      let vx = d[o + VX] * k, vy = d[o + VY] * k - d[o + GRAV] * dt;
      d[o + VZ] *= k;
      d[o + X] += vx * dt; d[o + Y] += vy * dt; d[o + Z] += d[o + VZ] * dt;
      if (d[o + Y] < d[o + FLOOR]) { d[o + Y] = d[o + FLOOR]; vy *= -d[o + BOUNCE]; vx *= 0.7; }
      d[o + VX] = vx; d[o + VY] = vy;
      d[o + ROT] += d[o + SPIN] * dt;
      // size eases out: things burst open, then settle
      const q = w * G, e = 1 - (1 - t) * (1 - t);
      g[q] = d[o + X]; g[q + 1] = d[o + Y]; g[q + 2] = d[o + Z];
      g[q + 3] = d[o + SZ0] + (d[o + SZ1] - d[o + SZ0]) * e;
      const dl = d[o + DELAY]; // fade-in, as a fraction of the life
      const c = t, fade = dl > 0 && t < dl ? t / dl : 1;
      g[q + 4] = d[o + R0] + (d[o + R1] - d[o + R0]) * c;
      g[q + 5] = d[o + G0] + (d[o + G1] - d[o + G0]) * c;
      g[q + 6] = d[o + B0] + (d[o + B1] - d[o + B0]) * c;
      g[q + 7] = (d[o + A0] + (d[o + A1] - d[o + A0]) * c) * fade;
      g[q + 8] = d[o + SPR];
      const st = d[o + STRETCH];
      if (st > 0) { // streaks lie along their velocity and lengthen with speed
        g[q + 9] = Math.atan2(vy, vx);
        g[q + 10] = d[o + SX] * (1 + st * Math.min(1, Math.hypot(vx, vy) * 0.1));
      } else {
        g[q + 9] = d[o + ROT];
        g[q + 10] = d[o + SX];
      }
      g[q + 11] = d[o + SY];
      g[q + 12] = d[o + ADD]; g[q + 13] = d[o + LIT];
      g[q + 14] = d[o + ER0] + (d[o + ER1] - d[o + ER0]) * t;
      g[q + 15] = d[o + SOFT] > 0 ? Math.max(0, d[o + FLOOR]) : -1e6;
      w++;
    }
    this.count = w;
    this.upload();
  }

  upload() {
    const w = this.count;
    if (w === 0) { if (this.geo.instanceCount === 1 && this.g[3] === 0) return; this.g[3] = 0; }
    this.geo.instanceCount = Math.max(1, w);
    this.buf.clearUpdateRanges();
    this.buf.addUpdateRange(0, Math.max(1, w) * G);
    this.buf.needsUpdate = true;
  }

  clear() { this.count = 0; this.upload(); }
}

// ----------------------------------------------------------------- debris

// Instanced debris with simple physics against a floor-height callback. Items are recycled.
class Debris {
  constructor(scene, geometry, material, cap = 200) {
    this.mesh = new THREE.InstancedMesh(geometry, material, cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    scene.add(this.mesh);
    this.items = Array.from({ length: cap }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0, sr: 0, life: 0, t: 0, scale: 1, bounce: 0, onBounce: null, bounced: 0, rest: false }));
    this.n = 0;
    this.cap = cap;
    this.dummy = new THREE.Object3D();
  }

  spawn(x, y, z, vx, vy, vz, life, scale, spin = 15, bounce = 0.35, onBounce = null) {
    let i = this.n;
    if (i < this.cap) this.n++;
    else i = (Math.random() * this.cap) | 0;
    const it = this.items[i];
    it.x = x; it.y = y; it.z = z; it.vx = vx; it.vy = vy; it.vz = vz;
    it.rx = Math.random() * 6; it.ry = Math.random() * 6; it.rz = Math.random() * 6;
    it.sr = spin; it.life = life; it.t = 0; it.scale = scale; it.bounce = bounce; it.onBounce = onBounce; it.bounced = 0; it.rest = false;
  }

  update(dt, floorAt) {
    if (!this.n && !this.mesh.count) return;
    const d = this.dummy, A = this.items;
    for (let i = 0; i < this.n; i++) {
      const it = A[i];
      it.t += dt;
      if (it.t > it.life) { this.n--; A[i] = A[this.n]; A[this.n] = it; i--; continue; }
      if (!it.rest) {
        it.vy -= 30 * dt;
        it.x += it.vx * dt; it.y += it.vy * dt; it.z += it.vz * dt;
        const fy = floorAt ? floorAt(it.x, it.y + 0.3) : 0;
        if (it.y < fy && it.vy < 0) {
          it.y = fy;
          it.vy *= -it.bounce; it.vx *= 0.6; it.vz *= 0.6; it.sr *= 0.5;
          if (it.onBounce && it.bounced < 2 && Math.abs(it.vy) > 1) it.onBounce(it);
          if (++it.bounced > 5) it.rest = true;
        }
        it.rx += it.sr * dt; it.rz += it.sr * 0.7 * dt;
      }
      const fade = it.t > it.life - 0.5 ? Math.max(0.01, (it.life - it.t) / 0.5) : 1;
      d.position.set(it.x, it.y, it.z);
      d.rotation.set(it.rx, it.ry, it.rz);
      d.scale.setScalar(it.scale * fade);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    }
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear() { this.n = 0; this.mesh.count = 0; }
}

// ----------------------------------------------------------------- decals

// Bullet holes: a ring buffer of quads on the front faces of whatever was hit. They age in the
// shader, so an idle frame costs nothing on the CPU.
class Holes {
  constructor(scene, cap = 48) {
    this.cap = cap;
    this.next = 0;
    const geo = new THREE.InstancedBufferGeometry(), quad = new THREE.PlaneGeometry(1, 1);
    geo.index = quad.index;
    geo.setAttribute('position', quad.attributes.position);
    this.a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4).fill(-1e3), 4).setUsage(THREE.DynamicDrawUsage); // xyz, birth
    this.b = new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2).setUsage(THREE.DynamicDrawUsage); // size, rotation
    geo.setAttribute('aAt', this.a);
    geo.setAttribute('aRot', this.b);
    geo.instanceCount = cap;
    this.time = { value: 0 };
    this.mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      uniforms: { ...fieldUniforms, uAtlas: { value: makeAtlas() }, uNow: this.time },
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
      vertexShader: /* glsl */`
        attribute vec4 aAt;
        attribute vec2 aRot;
        uniform float uNow;
        varying vec2 vQ;
        varying float vA;
        varying vec3 vLit;
        ${FIELD_GLSL}
        void main() {
          vQ = position.xy * 2.0;
          float s = sin(aRot.y), c = cos(aRot.y);
          vec2 p = position.xy * aRot.x;
          vA = 1.0 - smoothstep(9.0, 12.0, uNow - aAt.w);
          vLit = uFieldAmb * 0.5 + lightField(aAt.xy);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(aAt.xyz + vec3(c * p.x - s * p.y, s * p.x + c * p.y, 0.0), 1.0);
        }`,
      fragmentShader: /* glsl */`
        uniform sampler2D uAtlas;
        varying vec2 vQ;
        varying float vA;
        varying vec3 vLit;
        ${ATLAS_GLSL}
        void main() {
          vec3 t = sprite(${S.hole}.0, vQ);
          gl_FragColor = vec4(mix(vec3(0.004), vLit * 0.42, t.g), t.r * vA * mix(0.85, 1.0, t.b));
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    scene.add(this.mesh);
  }

  add(x, y, z) {
    const i = this.next++ % this.cap;
    this.a.setXYZW(i, x, y, z, this.time.value);
    this.b.setXY(i, rand(0.13, 0.2), Math.random() * TAU);
    this.a.needsUpdate = this.b.needsUpdate = true;
  }

  clear() { this.a.array.fill(-1e3); this.a.needsUpdate = true; }
}

// ---------------------------------------------------------------- presets

const HOT = [7, 4.4, 1.9], WHITE = [6, 5.6, 5];
const FX = {
  // impacts: bright enough to pop, never so bright or so large that the blow itself is hidden
  star: preset({ sprite: S.star, size: 0.95, size1: 1.35, life: 0.1, c0: [1.7, 1.2, 0.62, 1], c1: [1.2, 0.45, 0.1, 0], rot: [-0.35, 0.35] }),
  starSmall: preset({ sprite: S.star, size: [0.35, 0.5], size1: 0.7, life: 0.07, c0: [...WHITE, 1], c1: [4, 1.8, 0.5, 0] }),
  flash: preset({ sprite: S.glow, size: 1, size1: 0.7, life: 0.1, c0: [1.1, 0.75, 0.42, 0.8], c1: [0.6, 0.25, 0.08, 0] }),
  ring: preset({ sprite: S.ring, size: 0.3, size1: 1, life: 0.26, c0: [1.5, 1.2, 0.9, 0.8], c1: [0.5, 0.28, 0.14, 0], e0: 0, e1: 0.9 }),
  groundRing: preset({ sprite: S.ring, size: 0.3, size1: 1, life: 0.42, c0: [1.6, 1.4, 1.2, 0.8], c1: [0.5, 0.4, 0.3, 0], sy: 0.17, e1: 0.8, rot: 0 }),
  speedLine: preset({ sprite: S.streak, size: [0.08, 0.13], size1: 0.02, life: [0.1, 0.2], c0: [2.0, 1.6, 1.1, 1], c1: [1.6, 0.6, 0.15, 0], drag: 5, stretch: 8 }),
  slashCore: preset({ sprite: S.slash, size: 1, size1: 1.12, life: 0.17, c0: [1.05, 1.05, 1.05, 1], c1: [0.7, 0.7, 0.7, 0.7], e0: 0.01, e1: 1.15 }),
  slashGlow: preset({ sprite: S.slash, size: 1.05, size1: 1.3, life: 0.27, c0: [0.38, 0.38, 0.38, 0.8], c1: [0.15, 0.15, 0.15, 0], e0: 0.01, e1: 1.1 }),
  // sparks and embers
  spark: preset({ sprite: S.streak, size: [0.07, 0.13], size1: 0.02, life: [0.25, 0.75], c0: [5, 5, 5, 1], c1: [2.6, 0.9, 0.35, 0], grav: 20, drag: 1.1, stretch: 5, bounce: 0.45 }),
  ember: preset({ sprite: S.glow, size: [0.05, 0.1], size1: 0.01, life: [1.4, 3.4], c0: [6, 1.9, 0.35, 1], c1: [2, 0.2, 0, 0], drag: 0.6, grav: -0.3 }),
  glint: preset({ sprite: S.star, size: [0.12, 0.26], size1: 0.02, life: [0.4, 0.9], c0: [1, 1, 1, 1], rot: [-0.2, 0.2] }),
  glow: preset({ sprite: S.glow, size: 1, size1: 0.3, life: 0.15, c0: [1, 1, 1, 1] }),
  // gun
  flame: preset({ sprite: S.flame, size: [0.85, 1.1], size1: 0.75, life: 0.05, c0: [8, 5, 2.2, 1], c1: [4, 1.2, 0.2, 0.5], rot: [-0.06, 0.06], sy: 0.72 }),
  gunSmoke: preset({ sprite: S.smoke, size: 0.22, size1: [0.8, 1.2], life: [0.5, 0.9], c0: [0.6, 0.58, 0.56, 0.32], c1: [0.4, 0.4, 0.42, 0], add: 0, lit: 0.8, e1: 0.8, drag: 2.4, spin: [-1.2, 1.2] }),
  // blood: graphic ink rather than gore
  splat: preset({ sprite: S.splat, size: [0.5, 0.65], size1: [0.8, 1.05], life: [0.24, 0.34], c0: [0.22, 0.004, 0.008, 0.85], c1: [0.1, 0.0, 0.003, 0.6], add: 0, lit: 0.35, e0: 0.01, e1: 1.1 }),
  drop: preset({ sprite: S.drop, size: [0.06, 0.13], size1: 0.04, life: [0.35, 0.8], c0: [0.42, 0.006, 0.012, 1], c1: [0.2, 0, 0.005, 0.4], add: 0, lit: 0.35, grav: 17, drag: 0.7, stretch: 1.6, bounce: 0 }),
  bloodMist: preset({ sprite: S.smoke, size: 0.25, size1: 0.8, life: 0.32, c0: [0.35, 0.012, 0.02, 0.4], c1: [0.2, 0, 0, 0], add: 0, lit: 0.4, e1: 0.8, drag: 3 }),
  // ground
  dust: preset({ sprite: S.dust, size: [0.28, 0.5], size1: [0.9, 1.4], life: [0.5, 1.0], c0: [1, 1, 1, 0.5], c1: [1, 1, 1, 0], add: 0, lit: 0.9, e1: 0.75, drag: 2.6, spin: [-0.8, 0.8], soft: 1, rot: [-0.3, 0.3] }),
  chip: preset({ sprite: S.shard, size: [0.05, 0.11], life: [0.4, 0.8], c0: [0.6, 0.56, 0.5, 1], add: 0, lit: 0.9, grav: 22, drag: 0.4, spin: [-18, 18], bounce: 0.35 }),
  crown: preset({ sprite: S.crown, size: [0.16, 0.24], size1: 0.3, life: [0.14, 0.22], c0: [0.55, 0.62, 0.75, 0.5], c1: [0.4, 0.45, 0.6, 0], lit: 0.75, rot: 0, e1: 0.7, sy: 0.8 }),
  ripple: preset({ sprite: S.ring, size: 0.05, size1: [0.4, 0.62], life: [0.3, 0.45], c0: [0.34, 0.39, 0.5, 0.45], c1: [0.2, 0.24, 0.35, 0], lit: 0.75, rot: 0, sy: 0.2 }),
  droplet: preset({ sprite: S.drop, size: [0.035, 0.06], size1: 0.02, life: [0.2, 0.42], c0: [0.8, 0.92, 1.15, 0.8], c1: [0.4, 0.5, 0.6, 0], lit: 0.7, grav: 15, stretch: 1.4, bounce: 0 }),
  // explosion
  boomStar: preset({ sprite: S.star, size: 4.4, size1: 5.6, life: 0.075, c0: [2.2, 1.6, 0.95, 1], c1: [1.3, 0.45, 0.08, 0] }),
  boomGlow: preset({ sprite: S.glow, size: 5.4, size1: 4, life: 0.24, c0: [0.5, 0.21, 0.06, 0.8], c1: [0.25, 0.05, 0.01, 0] }),
  // nearly opaque: overlapping cards have to settle on the colour of fire, not add up to white
  fire: preset({ sprite: S.fire, size: [0.8, 1.3], size1: [1.7, 2.6], life: [0.3, 0.6], c0: [2.1, 0.72, 0.13, 1], c1: [0.6, 0.055, 0.01, 0.85], add: 0.12, e0: 0.02, e1: 1.05, drag: 4.5, grav: -2, spin: [-2, 2] }),
  boomSmoke: preset({ sprite: S.puff, size: [0.9, 1.5], size1: [2.6, 4.2], life: [0.9, 1.9], c0: [0.15, 0.075, 0.045, 0.92], c1: [0.05, 0.05, 0.06, 0.4], add: 0, lit: 0.4, e0: 0.01, e1: 0.98, drag: 1.7, grav: -0.9, spin: [-0.5, 0.5], delay: 0.08, soft: 1 }),
  // drifting
  smoke: preset({ sprite: S.smoke, size: 1, size1: null, life: 1, c0: [1, 1, 1, 1], c1: [1, 1, 1, 0], add: 0, lit: 0.85, e0: 0, e1: 0.72, drag: 0.5, spin: [-0.4, 0.4], delay: 0.12 }),
  ghost: preset({ sprite: S.ghost, size: 2.05, size1: 2.1, life: 0.26, c0: [0.09, 0.24, 0.5, 0.8], c1: [0.02, 0.06, 0.22, 0], rot: 0, e0: 0.01, e1: 0.85, sx: 1.15 }),
};
const RGB = [1, 1, 1]; // scratch tint
const tintOf = (c, k = 1) => { RGB[0] = c[0] * k; RGB[1] = c[1] * k; RGB[2] = c[2] * k; return RGB; };
const DUST = [0.6, 0.58, 0.55], FAINT = [0.2, 0.17, 0.13];
const CHIP_TINT = { wood: [1.1, 0.75, 0.45], wall: [1, 1, 1], concrete: [1, 1, 1], brick: [1.2, 0.6, 0.45] };

export class Particles {
  constructor(scene) {
    this.scene = scene;
    this.add = new Pool(Math.round(1800 * Math.max(0.6, SCALE)), 5);
    this.alpha = new Pool(Math.round(1000 * Math.max(0.6, SCALE)), 4);
    scene.add(this.add.mesh, this.alpha.mesh);
    this.holes = new Holes(scene);
    const brass = new THREE.MeshStandardMaterial({ color: '#d9a640', metalness: 1, roughness: 0.25 });
    this.shells = new Debris(scene, new THREE.CylinderGeometry(0.012, 0.012, 0.045, 6), brass, 120);
    const glass = new THREE.MeshPhysicalMaterial({ color: '#9fc4d8', metalness: 0, roughness: 0.05, transparent: true, opacity: 0.6, side: THREE.DoubleSide });
    this.glass = new Debris(scene, new THREE.PlaneGeometry(0.12, 0.08), glass, 150);
    const chunk = new THREE.MeshStandardMaterial({ color: '#5a514a', roughness: 0.9 });
    this.chunks = new Debris(scene, new THREE.DodecahedronGeometry(0.07, 0), chunk, 150);
    this.floorAt = null;
    this.onShellBounce = null;
    this.wallAt = null;  // (x, y, dir) => z of the front face hit there, or null (set by the atmosphere)
    this.wet = false;    // rain levels answer footwork with water instead of dust
  }

  update(dt) {
    this.add.update(dt);
    this.alpha.update(dt);
    this.shells.update(dt, this.floorAt);
    this.glass.update(dt, this.floorAt);
    this.chunks.update(dt, this.floorAt);
    this.holes.time.value += dt;
  }

  clear() {
    this.add.clear(); this.alpha.clear(); this.holes.clear();
    this.shells.clear(); this.glass.clear(); this.chunks.clear();
  }

  floor(x, y) { return this.floorAt ? this.floorAt(x, y + 0.3) : 0; }

  // ------------------------------------------------------- shots and hits
  muzzle(x, y, z, dir, big = false) {
    const s = big ? 1.5 : 1, A = this.add;
    A.emit(FX.flame, x + dir * 0.42 * s, y, z, 0, 0, 0, s, null, null, -1e9, dir);
    A.emit(FX.starSmall, x + dir * 0.06, y, z + 0.02, 0, 0, 0, s * 1.15);
    A.emit(FX.flash, x + dir * 0.3, y, z, 0, 0, 0, 1.9 * s);
    for (let i = N(big ? 6 : 4); i > 0; i--) A.emit(FX.speedLine, x + dir * 0.2, y, z, dir * rand(12, 26), rand(-3.5, 3.5), 0, s * 0.8);
    this.alpha.emit(FX.gunSmoke, x + dir * 0.3, y, z, dir * rand(1.5, 3), rand(0.3, 0.8), 0, s);
  }

  shell(x, y, z, dir) {
    this.shells.spawn(x, y, z + 0.05, -dir * rand(1.5, 3), rand(3, 5), rand(-0.5, 1), 3, 1.25, 25, 0.35, this.onShellBounce);
  }

  sparks(x, y, z, n = 12, dirX = 0, color = null) {
    const fl = this.floor(x, y), c = color ? tintOf(color, 0.24) : tintOf(HOT, 0.2);
    for (let i = N(n); i > 0; i--) {
      const a = rand(0, TAU), sp = rand(3, 13);
      this.add.emit(FX.spark, x, y, z, Math.cos(a) * sp + dirX * 6, Math.sin(a) * sp + 2.5, rand(-1.5, 1.5), 1, c, null, fl);
    }
    this.add.emit(FX.starSmall, x, y, z + 0.05, 0, 0, 0, 0.9, c);
    this.add.emit(FX.flash, x, y, z, 0, 0, 0, 0.9, c);
  }

  blood(x, y, z, dirX = 1, n = 14) {
    const d = Math.sign(dirX) || 1;
    this.spray(x, y, z, d, 0.18, n);
  }

  bloodSpray(x, y, dx, dy) { this.spray(x, y, 0.1, dx, dy, 18); }

  // a fan of ink along (dx, dy): one hard splat, drops flung ahead of it, a breath of mist
  spray(x, y, z, dx, dy, n) {
    const l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l, a = Math.atan2(uy, ux), fl = this.floor(x, y), A = this.alpha;
    const big = Math.min(1.35, 0.7 + n * 0.035);
    A.emit(FX.splat, x + ux * 0.22 * big, y + uy * 0.22 * big, z + 0.02, ux * 1.6, uy * 1.6, 0, big, null, a + rand(-0.2, 0.2));
    A.emit(FX.bloodMist, x, y, z, ux * 2.5, uy * 2.5 + 0.4, 0, big);
    for (let i = N(n); i > 0; i--) {
      const b = a + rand(-0.55, 0.55), sp = rand(2, 9);
      A.emit(FX.drop, x, y, z, Math.cos(b) * sp, Math.sin(b) * sp + rand(0.5, 2.5), rand(-0.6, 0.6), 1, null, null, fl);
    }
  }

  /**
   * The graphic flash of a hit at (x, y) travelling along (dx, dy). kind: 'melee' | 'finisher' |
   * 'bullet' | 'metal' | 'wall' | 'concrete' | 'brick' | 'wood' | 'flesh' | 'glass' | 'water'
   */
  impact(x, y, z = 0.2, dx = 1, dy = 0, kind = 'melee') {
    const l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l, a = Math.atan2(uy, ux), A = this.add;
    if (kind === 'melee' || kind === 'finisher') {
      const fin = kind === 'finisher', k = fin ? 1.7 : 1;
      const zs = fin ? z - 0.8 : z + 0.1; // the big one bursts behind the two heads, which stand out against it
      A.emit(FX.star, x, y, zs, 0, 0, 0, Math.min(k, 1.3));
      A.emit(FX.flash, x, y, fin ? zs : z, 0, 0, 0, 1.4 * k);
      A.emit(FX.ring, x, y, z, 0, 0, 0, 1.35 * k, FAINT);
      for (let i = N(8 * k); i > 0; i--) {
        const b = a + rand(-1.1, 1.1) * (i % 4 === 0 ? 2.6 : 1), sp = rand(7, 17);
        A.emit(FX.speedLine, x + Math.cos(b) * 0.15, y + Math.sin(b) * 0.15, z, Math.cos(b) * sp, Math.sin(b) * sp, 0, k);
      }
      this.alpha.emit(FX.dust, x, y, z, ux * 2, uy * 2 + 0.3, 0, 0.8 * k, DUST);
      return;
    }
    if (kind === 'flesh') { A.emit(FX.starSmall, x, y, z + 0.05, 0, 0, 0, 0.8); this.spray(x, y, z, ux, uy, 10); return; }
    if (kind === 'glass') { A.emit(FX.starSmall, x, y, z, 0, 0, 0, 1); this.glassBurst(x, y, z, 12); return; }
    if (kind === 'water') { this.splash(x, y, z, 10); return; }
    // hard surfaces answer back toward the shooter
    const chips = CHIP_TINT[kind], fl = this.floor(x, y);
    A.emit(FX.starSmall, x, y, z + 0.05, 0, 0, 0, chips ? 0.8 : 1.2);
    A.emit(FX.flash, x, y, z, 0, 0, 0, chips ? 0.7 : 1.1);
    for (let i = N(chips ? 4 : 9); i > 0; i--) {
      const b = a + Math.PI + rand(-1.1, 1.1), sp = rand(4, 13);
      A.emit(FX.spark, x, y, z, Math.cos(b) * sp, Math.sin(b) * sp + 2, rand(-1, 1.5), 1, tintOf(HOT, 0.2), null, fl);
    }
    if (chips || kind === 'bullet') {
      for (let i = N(4); i > 0; i--) this.alpha.emit(FX.chip, x, y, z, -ux * rand(1, 5) + rand(-1, 1), rand(1, 5), rand(0, 1.5), 1, chips, null, fl);
      this.alpha.emit(FX.dust, x - ux * 0.1, y, z, -ux * 1.4, 0.4, 0, 0.75, chips || DUST);
    }
  }

  /**
   * A crisp arc swung through the air. dir: side it travels to; angle: tilt in radians (0 cuts
   * straight ahead, PI / 2 sweeps overhead, negative goes low); size in metres; color: css
   * colour or [r, g, b].
   */
  slash(x, y, z = 0.25, dir = 1, { angle = 0, size = 2.2, color = '#cfe6ff' } = {}) {
    const c = Array.isArray(color) ? color : slashColor(color);
    const rot = dir > 0 ? angle - Math.PI / 2 : Math.PI / 2 - angle;
    this.add.emit(FX.slashGlow, x, y, z, dir * 1.5, 0, 0, size, tintOf(c), rot, -1e9, dir);
    this.add.emit(FX.slashCore, x, y, z + 0.03, dir * 1.5, 0, 0, size * 0.97, tintOf([0.5 + c[0] * 0.5, 0.5 + c[1] * 0.5, 0.5 + c[2] * 0.5]), rot, -1e9, dir);
  }

  /** Expanding pressure ring with a dust skirt when it happens near the ground. */
  shockwave(x, y, z = 0.2, color = [1, 0.85, 0.6], size = 5) {
    const c = Array.isArray(color) ? tintOf(color, 1 / Math.max(1, Math.max(color[0], color[1], color[2]) * 0.6)) : slashColor(color);
    this.add.emit(FX.ring, x, y, z, 0, 0, 0, size, c);
    this.groundBlast(x, y, z, size, c);
  }

  groundBlast(x, y, z, size, tint = null) {
    const fl = this.floor(x, y);
    if (y - fl > size * 0.45) return;
    this.add.emit(FX.groundRing, x, fl + 0.06, z, 0, 0, 0, size * 1.25, tint);
    for (let i = N(size * 1.8); i > 0; i--) {
      const d = i % 2 ? 1 : -1;
      this.alpha.emit(FX.dust, x + d * rand(0.1, 0.5), fl + rand(0.1, 0.3), z + rand(-0.3, 0.3), d * rand(2, 4) * Math.sqrt(size), rand(0.1, 0.8), 0, 1.2, DUST, null, fl);
    }
    if (this.wet) for (let i = N(8); i > 0; i--) this.add.emit(FX.droplet, x + rand(-0.5, 0.5), fl + 0.05, z, rand(-6, 6), rand(2, 6), rand(-1, 1), 1.4, null, null, fl);
  }

  /** The figure left behind by a dodge. color: css or rgb, default the hero's cool blue. */
  afterimage(x, y, z = 0, dir = 1, color = null) {
    this.add.emit(FX.ghost, x, y + 0.95, z - 0.12, dir * 0.6, 0, 0, 1, color ? (Array.isArray(color) ? tintOf(color) : slashColor(color)) : null, null, -1e9, dir);
  }

  /** Leaves a hole in the front of whatever solid prop was hit at (x, y). */
  bulletHole(x, y, dir = 1) {
    const z = this.wallAt ? this.wallAt(x, y, dir) : null;
    if (z === null || z === undefined) return;
    this.holes.add(x + dir * rand(0.06, 0.3), y + rand(-0.08, 0.08), z + 0.012);
  }

  // -------------------------------------------------------------- ground
  dust(x, y, z, n = 6, color = DUST) {
    const fl = this.floor(x, y), c = tintOf(color);
    for (let i = N(n); i > 0; i--) this.alpha.emit(FX.dust, x + rand(-0.3, 0.3), y + 0.12, z + rand(-0.2, 0.2), rand(-1.8, 1.8), rand(0.2, 1), 0, 1, c, null, Math.max(fl, -1e8));
  }

  /** Kicked back by a dash: low dust (or water) streaming out behind the feet. */
  dashDust(x, y, dir = 1) {
    const fl = this.floor(x, y);
    for (let i = N(6); i > 0; i--) this.alpha.emit(FX.dust, x - dir * rand(0, 0.7), y + rand(0.05, 0.2), rand(-0.2, 0.3), -dir * rand(1, 5), rand(0.2, 0.9), 0, 0.95, DUST, null, fl);
    for (let i = N(4); i > 0; i--) this.add.emit(FX.speedLine, x - dir * rand(0, 0.5), y + rand(0.1, 1.5), 0.1, -dir * rand(5, 12), 0, 0, 0.7, tintOf([0.35, 0.42, 0.55]));
    if (this.wet) this.splash(x, y, 0.1, 12);
  }

  splash(x, y, z, n = 8) {
    const small = n <= 3, A = this.add;
    if (small || SCALE > 0.6) A.emit(FX.ripple, x, y + 0.03, z, 0, 0, 0, small ? 0.8 : 1.6);
    A.emit(FX.crown, x, y + (small ? 0.06 : 0.12), z, 0, 0, 0, small ? rand(0.6, 0.9) : 1.8);
    if (small) return;
    for (let i = N(n); i > 0; i--) A.emit(FX.droplet, x + rand(-0.12, 0.12), y + 0.04, z, rand(-2.2, 2.2), rand(1.5, 4.2), rand(-0.8, 0.8), 1, null, null, y);
  }

  explosion(x, y, z, scale = 1) {
    const fl = this.floor(x, y), A = this.add, B = this.alpha;
    A.emit(FX.boomStar, x, y, z + 0.5, 0, 0, 0, scale);
    A.emit(FX.boomGlow, x, y, z + 0.3, 0, 0, 0, scale);
    A.emit(FX.ring, x, y, z + 0.2, 0, 0, 0, 7.5 * scale, FAINT);
    for (let i = N(16 * scale); i > 0; i--) {
      const a = rand(0, TAU), sp = rand(2, 11) * Math.sqrt(scale);
      A.emit(FX.fire, x + Math.cos(a) * 0.2, y + Math.sin(a) * 0.2, z + rand(-0.4, 0.4), Math.cos(a) * sp, Math.sin(a) * sp * 0.85 + 1.5, 0, scale);
    }
    for (let i = N(12 * scale); i > 0; i--) {
      const a = rand(0, TAU), sp = rand(1, 6) * Math.sqrt(scale);
      B.emit(FX.boomSmoke, x + rand(-0.5, 0.5) * scale, y + rand(-0.1, 0.8) * scale, z + rand(-0.5, 0.2), Math.cos(a) * sp, Math.abs(Math.sin(a)) * sp + 1, 0, scale, null, null, fl);
    }
    for (let i = N(26 * scale); i > 0; i--) {
      const a = rand(0, TAU), sp = rand(7, 21);
      A.emit(FX.spark, x, y, z, Math.cos(a) * sp, Math.sin(a) * sp + 5, rand(-3, 3), 1.25, tintOf(HOT, 0.24), null, fl);
    }
    this.embers(x, y + 0.4, z, Math.round(14 * scale), 0.9 * scale);
    this.groundBlast(x, y, z, 5 * scale);
    for (let i = N(12 * scale); i > 0; i--) this.chunks.spawn(x, y + 0.3, z, rand(-8, 8), rand(4, 12), rand(-2, 2.5), rand(2, 4), rand(0.6, 1.7));
  }

  // ------------------------------------------------------------ drifting
  smoke(x, y, z, o = {}) {
    const P = SMOKE, c = o.color, d = o.color1;
    P.size = o.size ?? rand(0.5, 0.9); P.size1 = o.size1 ?? rand(2, 3.5); P.life = o.life ?? rand(2.5, 4);
    P.c0 = c || SMOKE_C0; P.c1 = d || SMOKE_C1;
    this.alpha.emit(P, x + rand(-0.1, 0.1), y, z, (o.vx || 0) + rand(-0.2, 0.2), o.vy ?? rand(0.6, 1.3), rand(-0.1, 0.1));
  }

  steam(x, y, z) { this.alpha.emit(STEAM, x + rand(-0.1, 0.1), y, z, rand(-0.15, 0.35), rand(1.2, 2.2), rand(-0.1, 0.1)); }

  embers(x, y, z, n = 1, spread = 1) {
    for (let i = n > 2 ? N(n) : n; i > 0; i--) this.add.emit(FX.ember, x + rand(-spread, spread), y + rand(0, 0.5), z + rand(-0.5, 0.5), rand(-0.7, 0.7), rand(1, 3.4), rand(-0.3, 0.3));
  }

  glow(x, y, z, color = [3, 3, 3], size = 1, life = 0.15) {
    FX.glow.life = life;
    this.add.emit(FX.glow, x, y, z, 0, 0, 0, size, color);
  }

  ring(x, y, z, color = [2, 2, 2], size = 3, life = 0.4) {
    RING.life = life;
    this.add.emit(RING, x, y, z, 0, 0, 0, size, color);
  }

  sparkle(x, y, z, color = [3, 2.4, 1]) {
    this.add.emit(FX.glint, x + rand(-0.4, 0.4), y + rand(-0.2, 0.5), z + 0.2, 0, rand(0.3, 0.8), 0, 1, color);
  }

  /** A little gold firework for score events. */
  scoreBurst(x, y) {
    this.add.emit(RING_GOLD, x, y, 0.3, 0, 0, 0, 1.6);
    for (let i = N(9); i > 0; i--) {
      const a = rand(0, TAU), sp = rand(1.5, 4.5);
      this.add.emit(FX.glint, x, y, 0.3, Math.cos(a) * sp, Math.sin(a) * sp + 1.4, 0, 1, GOLD);
    }
  }

  glassBurst(x, y, z, n = 14) {
    for (let i = N(n); i > 0; i--) this.glass.spawn(x, y, z, rand(-4, 4), rand(1, 6), rand(-1, 3), rand(1.5, 3), rand(0.4, 1.2), 15, 0.25);
    for (let i = N(n * 0.4); i > 0; i--) this.add.emit(FX.glint, x + rand(-0.3, 0.3), y + rand(-0.3, 0.3), z, rand(-3, 3), rand(0, 4), 0, 0.8, GLASS);
  }
}

// presets rewritten per call (their size, life or colours are arguments)
const SMOKE = { ...FX.smoke };
const SMOKE_C0 = [0.55, 0.57, 0.62, 0.24], SMOKE_C1 = [0.6, 0.62, 0.68, 0];
const STEAM = { ...FX.smoke, size: 0.35, size1: [2.0, 3.0], life: [1.8, 2.8], c0: [0.85, 0.88, 0.95, 0.24], c1: [0.8, 0.82, 0.9, 0.05] };
const RING = { ...FX.ring, size: 0.08, c0: [1, 1, 1, 1], c1: [1, 1, 1, 0], e1: 0 };
const GOLD = [4, 2.7, 0.8], GLASS = [1.2, 1.6, 2.2];
const RING_GOLD = { ...FX.ring, c0: [3, 2, 0.6, 1], c1: [1.5, 0.7, 0.1, 0] };

const colorCache = new Map(), col = new THREE.Color();
function slashColor(css) {
  let c = colorCache.get(css);
  if (!c) { col.set(css); colorCache.set(css, c = [col.r, col.g, col.b]); }
  return c;
}
