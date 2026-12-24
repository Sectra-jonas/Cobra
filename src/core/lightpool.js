// Fixed-size pool of real PointLights assigned each frame to the most relevant
// light *sources* (neon, lamps, fires) near the camera focus, plus short-lived
// dynamic lights (muzzle flashes, explosions). Keeping the count constant avoids
// shader recompiles while letting a level contain hundreds of light sources.
//
// The same sources are also baked into the "light field": a small texture over the x/y play
// plane holding how much coloured lamp light arrives at each spot. Fog, rain, smoke and dust
// read it, so they glow pink beside a pink sign without costing a single extra light.
import * as THREE from 'three';

const FADE = 3.2;      // 1/s: a light hands over to another source by dimming out, then up again
const STICKY = 1.4;    // score bonus of a source that already has a light (no back and forth)
const HOLD = 0.9;      // s a light stays reserved for flashes after one, so a burst of gunfire
                       // does not blink the lamp it was borrowed from

export const fieldUniforms = {
  uField: { value: new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1) },
  uFieldRect: { value: new THREE.Vector4(0, 0, 1, 1) }, // x0, y0, 1 / width, 1 / height
  uFieldAmb: { value: new THREE.Color(1, 1, 1) },       // light that is there without any lamp
};
fieldUniforms.uField.value.needsUpdate = true;

export const FIELD_GLSL = /* glsl */`
  uniform sampler2D uField;
  uniform vec4 uFieldRect;
  uniform vec3 uFieldAmb;
  vec3 lightField(vec2 p) {
    vec3 c = texture2D(uField, (p - uFieldRect.xy) * uFieldRect.zw).rgb;
    return c * c * 3.0; // stored as a square root for precision in the dark
  }`;

export class LightPool {
  constructor(scene, size = 10) {
    this.lights = [];
    for (let i = 0; i < size; i++) {
      const l = new THREE.PointLight('#ffffff', 0, 10, 2);
      Object.assign(l.userData, { src: null, level: 0, flash: null, hold: 0 });
      scene.add(l);
      this.lights.push(l);
    }
    this.sources = [];
    this.flashes = [];
    for (let i = 0; i < 8; i++) this.flashes.push({ x: 0, y: 0, z: 0, color: new THREE.Color(), intensity: 0, distance: 0, life: 1, t: 1e9, light: null });
    this.maxHeld = Math.max(1, Math.min(3, Math.floor(size / 3)));
    this.pick = new Array(size).fill(null);
    this.frame = 0;
    this.scene = scene;
  }

  clear() {
    this.sources.length = 0;
    for (const f of this.flashes) { f.t = 1e9; f.light = null; }
    for (const l of this.lights) { l.intensity = 0; Object.assign(l.userData, { src: null, level: 0, flash: null, hold: 0 }); }
  }

  /** src: { pos:Vector3, color, intensity, distance, flicker?:0..1, on?:bool } */
  addSource(src) {
    src.color = new THREE.Color(src.color);
    src.distance = src.distance ?? 12;
    src.intensity = src.intensity ?? 30;
    src.on = src.on ?? true;
    src.seed = Math.random() * 100;
    src.score = 0;
    src.stamp = -1;
    src.lit = false;
    this.sources.push(src);
    return src;
  }

  flash(x, y, z, color = '#ffb060', intensity = 60, distance = 10, life = 0.07) {
    let f = this.flashes[0], held = 0, best = null, bestScore = Infinity;
    for (const c of this.flashes) if (c.t / c.life > f.t / f.life) f = c; // finished or oldest
    if (f.light) f.light.userData.flash = null;
    // a light already reserved for flashes, then an unused one, then the dimmest
    for (const l of this.lights) if (l.userData.hold > 0) held++;
    for (const l of this.lights) {
      const u = l.userData;
      if (u.flash || (u.hold <= 0 && held >= this.maxHeld)) continue;
      const s = u.hold > 0 ? -2 : u.src ? l.intensity : -1;
      if (s < bestScore) { bestScore = s; best = l; }
    }
    if (!best) { best = f.light || this.lights.find((l) => l.userData.flash); if (best.userData.flash) best.userData.flash.light = null; }
    f.x = x; f.y = y; f.z = z;
    f.color.set(color);
    f.intensity = intensity; f.distance = distance; f.life = life; f.t = 0; f.light = best;
    const u = best.userData;
    if (u.src) { u.src.lit = false; u.src = null; }
    u.level = 0; u.flash = f; u.hold = HOLD;
  }

  update(dt, focus, time) {
    const L = this.lights, pick = this.pick;
    let slots = L.length;
    for (const l of L) if (l.userData.hold > 0) slots--;
    // the best-scoring sources, by insertion into a short sorted list
    let n = 0;
    for (const s of this.sources) {
      if (!s.on) continue;
      const dx = Math.abs(s.pos.x - focus.x), dy = Math.abs(s.pos.y - focus.y) * 0.6;
      if (dx > 26) continue;
      s.score = s.intensity / (1 + (dx * dx + dy * dy) * 0.04) * (s.priority || 1) * (s.lit ? STICKY : 1);
      if (n === slots && (n === 0 || s.score <= pick[n - 1].score)) continue;
      let i = n < slots ? n++ : n - 1;
      for (; i > 0 && pick[i - 1].score < s.score; i--) pick[i] = pick[i - 1];
      pick[i] = s;
    }
    const stamp = ++this.frame;
    for (let i = 0; i < n; i++) pick[i].stamp = stamp;
    let next = 0;
    for (const l of L) {
      const u = l.userData;
      if (u.hold > 0) {
        const f = u.flash;
        if (f) f.t += dt;
        if (f && f.t < f.life) {
          l.position.set(f.x, f.y, f.z);
          l.color.copy(f.color);
          l.distance = f.distance;
          l.intensity = f.intensity * (1 - f.t / f.life);
        } else {
          if (f) { f.light = null; u.flash = null; }
          u.hold -= dt;
          l.intensity = 0;
        }
        continue;
      }
      if (!u.src || (u.src.stamp !== stamp && u.level <= 0)) {
        // free: take the next picked source nobody lights yet
        if (u.src) { u.src.lit = false; u.src = null; }
        while (next < n && pick[next].lit) next++;
        if (next >= n) { l.intensity = 0; continue; }
        u.src = pick[next];
        u.src.lit = true;
        u.level = 0;
      }
      const s = u.src;
      u.level = Math.max(0, Math.min(1, u.level + (s.stamp === stamp ? dt : -dt) * FADE));
      l.position.copy(s.pos);
      l.color.copy(s.color);
      l.distance = s.distance;
      let k = 1;
      if (s.flicker) {
        const w = Math.sin(time * 23 + s.seed) * Math.sin(time * 7.3 + s.seed * 2) + Math.sin(time * 61 + s.seed);
        k *= w > 1.2 * (1 - s.flicker) ? 1 : 0.15;
      }
      if (s.pulse) k *= 0.75 + 0.25 * Math.sin(time * s.pulse + s.seed);
      l.intensity = s.intensity * k * u.level;
    }
    for (let i = 0; i < n; i++) pick[i] = null;
  }

  /** Bakes the light field over x0..x1 (level load only) and hands it to every shader using it. */
  bakeField(x0, x1, y0 = -1, y1 = 17) {
    const W = 512, H = 32, px = (x1 - x0) / W, py = (y1 - y0) / H;
    const acc = new Float32Array(W * H * 3), out = new Uint8Array(W * H * 4);
    for (const s of this.sources) {
      if (s.distance < 6) continue; // pickups come and go
      const r = Math.min(s.distance, 14), z = s.pos.z - 0.4;
      const i0 = Math.max(0, Math.floor((s.pos.x - r - x0) / px)), i1 = Math.min(W - 1, Math.ceil((s.pos.x + r - x0) / px));
      const j0 = Math.max(0, Math.floor((s.pos.y - r - y0) / py)), j1 = Math.min(H - 1, Math.ceil((s.pos.y + r - y0) / py));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const dx = x0 + (i + 0.5) * px - s.pos.x, dy = y0 + (j + 0.5) * py - s.pos.y;
        const d2 = dx * dx + dy * dy + z * z, w = Math.max(0, 1 - d2 / (r * r));
        const e = s.intensity * 0.1 * w * w / (d2 + 1.5), a = (j * W + i) * 3;
        acc[a] += s.color.r * e; acc[a + 1] += s.color.g * e; acc[a + 2] += s.color.b * e;
      }
    }
    for (let i = 0; i < W * H; i++) {
      for (let k = 0; k < 3; k++) out[i * 4 + k] = 255 * Math.min(1, Math.sqrt(acc[i * 3 + k] / 3));
      out[i * 4 + 3] = 255;
    }
    const t = new THREE.DataTexture(out, W, H);
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    fieldUniforms.uField.value.dispose();
    fieldUniforms.uField.value = t;
    fieldUniforms.uFieldRect.value.set(x0, y0, 1 / (x1 - x0), 1 / (y1 - y0));
  }
}
