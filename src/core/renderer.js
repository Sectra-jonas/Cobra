// Renderer: the WebGL context, its canvas and size, the quality tier, dynamic resolution and the
// screen effects the game triggers. The passes themselves live in post/ (see post/chain.js).
import * as THREE from 'three';
import { settings } from './settings.js';
import { TIERS, resolveQuality, autoTier, chosenTier, lowerAutoTier, ratioCap } from './quality.js';
import { PostChain } from './post/chain.js';
import { FrameGovernor } from './post/governor.js';
import { guardContext } from './post/contextloss.js';
import { SHOCKS } from './post/final.js';

const clamp01 = (v) => Math.min(1, Math.max(0, v || 0));
// flash ceiling and pulse depth with "flashes" switched off (photosensitive players)
const CALM_FLASH = 0.12;

// Opaque draw order: near things first in steps of 8 m, so most of what is hidden is rejected before
// it is lit; within a step by material, which saves program changes. three's own order puts the
// material first and shades the city two to three times over.
const LAYER = 8;
const nearFirst = (a, b) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder
  || Math.floor(a.z / LAYER) - Math.floor(b.z / LAYER) || a.material.id - b.material.id || a.z - b.z || a.id - b.id;

// Looks a level may tune in its `grade` on top of the classic fields.
const LOOK = { ao: 0.9, dof: 1, shafts: 0.2, streaks: 0.14, halation: 0.35 };

export class Renderer {
  constructor(container) {
    const r = new THREE.WebGLRenderer({ antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.shadowMap.enabled = true;
    r.setOpaqueSort(nearFirst);
    container.appendChild(r.domElement);
    r.domElement.tabIndex = 0;
    this.gl = r;
    this.container = container;

    this.composer = new PostChain(r);
    this.renderPass = this.composer.renderPass;
    this.bloom = this.composer.bloom;
    this.final = this.composer.final;
    this.u = this.final.uniforms;

    this.flash = { color: new THREE.Color(1, 1, 1), amount: 0, decay: 6 };
    this.damage = 0;
    this.warp = 0;
    this.zoomPunch = 0;
    this.shocks = Array.from({ length: SHOCKS }, () => ({ x: 0, y: 0, t: 1, dur: 1, amount: 0 }));
    this.beat = 0;
    this.wantDepthFx = 1;
    // smoothed screen states: [current, wanted]
    this.state = { speed: [0, 0], rage: [0, 0], low: [0, 0] };
    this.flashes = settings.get('flashes');
    this.time = 0;
    this.width = this.height = 1;
    this.governor = new FrameGovernor();
    this.autoQuality = true;
    this.frameStamp = 0;
    this.v = new THREE.Vector3();
    this.contextLost = false;
    this.onContextLost = null;      // e.g. pause the game
    this.onContextRestored = null;  // rebuild GPU-only data; return true to play on

    this.measure();
    this.setGrade({ exposure: 1 });
    this.applyQuality();
    settings.on('quality', (v) => this.applyQuality(v === 'auto' ? autoTier(r.getContext()) : v));
    settings.on('flashes', (v) => { this.flashes = v; });

    // The container's box is what counts, whatever changed it (window, iOS toolbars, rotation):
    // an observer reports it after layout, so nothing here forces one. visualViewport and
    // orientationchange cover WebKit versions that rotate without a fresh observation.
    this.onResize = () => { this.measure(); this.queueResize(); };
    if (window.ResizeObserver) new ResizeObserver(this.onResize).observe(container);
    window.addEventListener('resize', this.onResize);
    window.addEventListener('orientationchange', () => { this.onResize(); setTimeout(this.onResize, 350); });
    window.visualViewport?.addEventListener('resize', this.onResize);

    guardContext(r.domElement, {
      onLost: () => { this.contextLost = true; clearTimeout(this.resizeTimer); this.onContextLost?.(); },
      onRestored: async () => {
        this.contextLost = false;
        this.governor.reset(3000);
        this.composer.prime();
        return this.onContextRestored ? this.onContextRestored() : false;
      },
    });
  }

  // ---------------------------------------------------------------- quality and size

  /**
   * Applies a quality tier (name, or none for the setting / the detected one) and returns it.
   * Resolution, MSAA and the post passes change at once. What is part of the lit programs or of a
   * level's resources (shadow filter and size, light count ...) is read when a level is built, so it
   * follows on the next load: changing it here would compile shaders in the middle of the fight.
   */
  applyQuality(name) {
    const tier = TIERS[name] || resolveQuality(this.gl.getContext());
    this.quality = tier;
    this.composer.configure(tier);
    const dpr = window.devicePixelRatio || 1;
    this.maxPixelRatio = ratioCap(tier, this.width, this.height, dpr);
    this.governor.configure({
      min: tier.minPixelRatio,
      max: this.maxPixelRatio,
      // start a little under the cap: a clean first impression beats a sharp but stuttering one
      start: Math.max(this.maxPixelRatio * 0.8, Math.min(this.maxPixelRatio, tier.tier >= 3 ? 2 : tier.tier === 2 ? 1.5 : 1.25)),
      optional: 3,
    });
    this.pixelRatio = this.governor.ratio;
    this.composer.shed = 0;
    this.resize();
    this.composer.prime();
    return tier;
  }

  /**
   * Called before a level is built: takes the automatic choice one tier down if the last level ran
   * at the lowest resolution without its optional passes and was still slow. Never during play,
   * where the new lights and shadows would have to be compiled.
   */
  reviewQuality() {
    if (!this.governor.stuck || chosenTier() || !lowerAutoTier(this.gl.getContext())) return;
    this.applyQuality();
  }

  /** Caches the CSS size and keeps the camera in step. The canvas stretches by CSS until resize(). */
  measure() {
    const w = Math.max(1, this.container.clientWidth), h = Math.max(1, this.container.clientHeight);
    if (w === this.width && h === this.height) return false;
    // cached: reading clientWidth/Height every frame forces a synchronous style + layout pass
    // right after the HUD's DOM writes
    this.width = w;
    this.height = h;
    this.fitCamera();
    return true;
  }

  fitCamera() {
    const cam = this.camera, a = this.width / this.height;
    if (cam && cam.isPerspectiveCamera && !(Math.abs(cam.aspect - a) <= 1e-4)) { // NaN counts as wrong too
      cam.aspect = a;
      cam.updateProjectionMatrix();
    }
  }

  // A window drag or a sliding toolbar fires dozens of events; the targets follow when it rests.
  queueResize() {
    clearTimeout(this.resizeTimer);
    this.resizeTimer = setTimeout(() => this.resize(), 120);
  }

  /** Brings the canvas and the render targets to the current CSS size and pixel ratio. */
  resize() {
    if (this.contextLost) return;
    this.measure();
    const w = this.width, h = this.height;
    // The canvas keeps a fixed resolution while the scene's adapts: the final pass upscales and
    // sharpens, and draws grain and letterbox at full sharpness. It is cheap enough to give small
    // tiers more canvas than scene.
    const dpr = window.devicePixelRatio || 1, cap = ratioCap(this.quality, w, h, dpr);
    if (cap !== this.maxPixelRatio) { // browser zoom, or a window dragged to another monitor
      this.maxPixelRatio = cap;
      this.governor.limit(this.quality.minPixelRatio, cap);
      this.pixelRatio = this.governor.ratio;
    }
    this.canvasRatio = Math.min(dpr, Math.max(cap, 1.5));
    const cw = Math.max(1, Math.floor(w * this.canvasRatio)), ch = Math.max(1, Math.floor(h * this.canvasRatio));
    const canvas = this.gl.domElement;
    if (canvas.width !== cw || canvas.height !== ch) {
      this.gl.setPixelRatio(this.canvasRatio);
      this.gl.setSize(w, h, false);
      canvas.style.width = canvas.style.height = '100%';
    }
    // even sizes, so the half-resolution passes line up with the scene
    const sw = Math.max(2, Math.round(w * this.pixelRatio / 2) * 2), sh = Math.max(2, Math.round(h * this.pixelRatio / 2) * 2);
    this.composer.setSize(sw, sh, cw, ch);
    this.fitCamera();
  }

  // Dynamic resolution, from the real time between frames (the game's dt is clamped).
  trackPerformance() {
    const now = performance.now(), ms = now - this.frameStamp;
    this.frameStamp = now;
    if (!this.autoQuality || document.hidden) { this.governor.reset(); return; }
    const G = this.governor;
    if (!G.feed(ms)) return;
    this.composer.shed = G.shed;
    if (Math.abs(G.ratio - this.pixelRatio) > 0.005) {
      this.pixelRatio = G.ratio;
      this.resize();
    }
  }

  // ---------------------------------------------------------------- look

  /**
   * The level's look. A whole grade (one with an exposure) starts from the default optional looks;
   * in a partial one, fields left out keep their value (lensRain: off).
   */
  setGrade(g = {}) {
    if (g.exposure !== undefined) g = { ...LOOK, ...g };
    const u = this.u, C = this.composer;
    if (g.lift) u.uLift.value.set(...g.lift);
    if (g.gamma) u.uGamma.value.set(...g.gamma);
    if (g.gain) u.uGain.value.set(...g.gain);
    if (g.sat !== undefined) u.uSat.value = g.sat;
    if (g.contrast !== undefined) u.uContrast.value = g.contrast;
    if (g.vignette !== undefined) u.uVignette.value = g.vignette;
    if (g.grain !== undefined) u.uGrain.value = g.grain;
    if (g.ca !== undefined) u.uCA.value = g.ca;
    if (g.heat !== undefined) u.uHeat.value = g.heat;
    u.uLensRain.value = g.lensRain ?? 0;
    if (g.exposure !== undefined) this.gl.toneMappingExposure = g.exposure;
    if (g.bloom) {
      if (g.bloom.strength !== undefined) this.bloom.strength = g.bloom.strength;
      if (g.bloom.radius !== undefined) this.bloom.radius = g.bloom.radius;
      if (g.bloom.threshold !== undefined) this.bloom.threshold = g.bloom.threshold;
    }
    if (g.ao !== undefined) C.ao.amount = g.ao;
    if (g.dof !== undefined) C.dof.amount = g.dof;
    if (g.shafts !== undefined) C.shafts.amount = g.shafts;
    if (g.streaks !== undefined) C.streaks = g.streaks;
    if (g.halation !== undefined) this.bloom.halation = g.halation;
  }

  // A new scene: take the sun (or moon) for the light shafts from its sky.
  adoptScene(scene) {
    this.lastScene = scene;
    const S = this.composer.shafts;
    S.dir.set(0, 0, 0);
    for (const o of scene.children) {
      const u = o.material?.uniforms;
      if (!u?.uSunDir || !u.uSunColor) continue;
      S.dir.copy(u.uSunDir.value).normalize();
      S.color.copy(u.uSunColor.value);
      if (S.dir.y < 0) S.dir.set(0, 0, 0); // below the horizon: indoors
      break;
    }
  }

  // ---------------------------------------------------------------- effects

  /** Full-screen flash. */
  doFlash(color = '#ffffff', amount = 0.6, decay = 8) {
    this.flash.color.set(color);
    this.flash.amount = Math.max(this.flash.amount, amount);
    this.flash.decay = decay;
  }

  /** Damage pulse. */
  hurt(amount = 1) { this.damage = Math.min(1, this.damage + amount); }
  /** Ripple over the whole picture (title slam). */
  shock(amount = 1) { this.warp = Math.max(this.warp, amount); }

  /** A refraction ring expanding from a point of the playfield (explosions, heavy landings). */
  shockAt(x, y, amount = 1) {
    if (!(amount > 0)) return;
    let slot = this.shocks[0];
    for (const s of this.shocks) if (s.t / s.dur > slot.t / slot.dur) slot = s; // the oldest one gives way
    amount = Math.min(2, amount);
    Object.assign(slot, { x, y, amount, t: 0, dur: 0.34 + amount * 0.16 });
  }

  /** Radial zoom blur kick (heavy hits). Scales with the screen-shake setting. */
  punch(amount = 0.5) {
    const k = settings.get('shake');
    this.zoomPunch = Math.min(1, Math.max(this.zoomPunch, amount * (typeof k === 'number' ? k : 1)));
  }

  /** 0..1: motion streaks at the left and right edges (dash, bike, dive). */
  set speed(v) { this.state.speed[1] = clamp01(v); }
  get speed() { return this.state.speed[1]; }
  /** 0..1: the Cold Blood look. */
  set rageLook(v) { this.state.rage[1] = clamp01(v); }
  get rageLook() { return this.state.rage[1]; }
  /** 0..1: how close to death; heartbeat at the edges, slightly paler world. */
  set lowHealth(v) { this.state.low[1] = clamp01(v); }
  get lowHealth() { return this.state.low[1]; }
  /** World z that depth of field keeps sharp. */
  set focusZ(v) { this.composer.dof.focusZ = v; }
  get focusZ() { return this.composer.dof.focusZ; }
  /** 0 while a picture without depth (the title logo) covers the scene: no depth effects then. */
  set depthFx(v) {
    this.wantDepthFx = clamp01(v);
    if (v < this.composer.depthFx) this.composer.depthFx = this.wantDepthFx; // off at once, back gently
  }
  get depthFx() { return this.wantDepthFx; }

  set letterbox(v) { this.u.uLetterbox.value = v; }
  get letterbox() { return this.u.uLetterbox.value; }
  set fade(v) { this.u.uFade.value = v; }
  get fade() { return this.u.uFade.value; }
  set c64(v) { this.u.uC64.value = v ? 1 : 0; }
  get c64() { return this.u.uC64.value > 0.5; }
  set scan(v) { this.u.uScan.value = v; }
  get scan() { return this.u.uScan.value; }

  updateEffects(dt, camera) {
    const u = this.u, S = this.state, calm = !this.flashes;
    this.flash.amount = Math.max(0, this.flash.amount - dt * this.flash.decay);
    this.damage = Math.max(0, this.damage - dt * 1.6);
    this.warp = Math.max(0, this.warp - dt * 2.5);
    this.zoomPunch = Math.max(0, this.zoomPunch - dt * (0.6 + this.zoomPunch * 5));
    for (const k in S) {
      const s = S[k];
      s[0] += (s[1] - s[0]) * (1 - Math.exp(-7 * dt));
      if (Math.abs(s[1] - s[0]) < 0.004) s[0] = s[1];
    }
    const C = this.composer;
    if (C.depthFx < this.wantDepthFx) C.depthFx = Math.min(this.wantDepthFx, C.depthFx + dt * 1.5);
    // letterboxed scenes put actors at any depth, close to the camera: everything stays sharp there
    const cine = u.uLetterbox.value > 0.01 ? 0 : 1;
    C.playfield += Math.max(-dt * 4, Math.min(dt * 1.5, cine - C.playfield));
    const speed = S.speed[0], rage = S.rage[0], low = S.low[0];
    const f = this.flash;
    u.uFlash.value.set(f.color.r, f.color.g, f.color.b, Math.min(calm ? CALM_FLASH : 1, f.amount));
    u.uDamage.value = calm ? Math.min(0.45, this.damage) : this.damage;
    u.uWarp.value = this.warp;
    u.uZoom.value = this.zoomPunch * this.zoomPunch * 0.12;
    u.uSpeed.value.set(speed, (this.time * 9) % 1024);
    u.uRage.value = rage;

    // edge light: a double heartbeat that quickens as health runs out, a slow burn during rage
    const e = u.uEdge.value;
    if (low > 0 || rage > 0) {
      this.beat = (this.beat + dt * (1.05 + low * 0.75)) % 1;
      const b = this.beat, thump = (c, w) => Math.exp(-((b - c) * (b - c)) / (w * w));
      const pulse = calm ? 0.4 : 0.22 + 0.78 * Math.min(1, thump(0.12, 0.07) + 0.7 * thump(0.34, 0.08));
      const burn = calm ? 0.5 : 0.42 + 0.22 * Math.sin(this.time * 5.2);
      const L = low * pulse * 0.46, R = rage * burn * 0.5 * (1 - low * 0.5);
      e.set(L * 0.85 + R * 0.75, L * 0.02 + R * 0.1, L * 0.05 + R * 0.04, Math.max(1e-4, low * 0.28));
    } else e.set(0, 0, 0, 0);

    // shockwave rings: world point -> screen, radius in metres -> screen heights
    let on = 0;
    const slots = u.uShock.value, up = 0.5 * camera.projectionMatrix.elements[5];
    for (let i = 0; i < SHOCKS; i++) {
      const s = this.shocks[i], o = slots[i];
      o.w = 0;
      if (s.t >= s.dur) continue;
      s.t += dt;
      const k = Math.min(1, s.t / s.dur);
      this.v.set(s.x, s.y, 0).applyMatrix4(camera.matrixWorldInverse);
      const dist = -this.v.z;
      if (k >= 1 || dist < 0.5) continue;
      this.v.applyMatrix4(camera.projectionMatrix);
      const r = (0.4 + (2.4 + 2.6 * s.amount) * (1 - (1 - k) * (1 - k) * (1 - k))) * up / dist;
      o.set(this.v.x * 0.5 + 0.5, this.v.y * 0.5 + 0.5, r, 0.026 * Math.sqrt(s.amount) * (1 - k) * Math.min(1, 22 / dist));
      on = 1;
    }
    u.uShockOn.value = on;
  }

  render(scene, camera, dt) {
    if (this.contextLost) return;
    this.camera = camera;
    this.fitCamera();
    if (scene !== this.lastScene) this.adoptScene(scene);
    this.time += dt;
    this.renderPass.scene = scene;
    this.renderPass.camera = camera;
    this.updateEffects(dt, camera);
    const u = this.u;
    u.uTime.value = this.time % 3600;
    u.uExposure.value = this.gl.toneMappingExposure;
    // more sharpening the further the scene is scaled up to the canvas
    const up = this.canvasRatio / this.pixelRatio;
    u.uSharpen.value = this.quality.sharpen * Math.min(1.6, 0.55 + 0.45 * up);
    this.composer.render();
    this.trackPerformance();
  }
}
