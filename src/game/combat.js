// Weapons table, projectiles (bullets, knives, axes, rockets, bombs, grenades)
// and explosions. Everything a shot can show is pooled and built with the level: firing
// never creates a mesh, a material or a texture.
import * as THREE from 'three';
import * as Gear from '../actors/gear.js';
import { segBox } from './physics.js';
import { sound } from '../core/sound.js';
import { input } from '../core/input.js';

// cooldown: fastest tap; hold: repeat time while the button stays down
export const WEAPONS = {
  headbutt: { name: 'HEADBUTT', dmg: 55, cooldown: 0.36, melee: true, tier: 0 },
  knife: { name: 'KNIFE', dmg: 75, cooldown: 0.28, hold: 0.4, speed: 27, drain: 0.03, duration: 28, tier: 1 },
  pistol: { name: '.45 COLT', dmg: 48, cooldown: 0.17, hold: 0.25, speed: 72, drain: 0.016, duration: 32, tier: 2 },
  smg: { name: 'LASER SMG', dmg: 24, cooldown: 0.072, speed: 80, drain: 0.0065, duration: 24, auto: true, spread: 0.028, tier: 3 },
};

export const GRENADE_G = 26; // gravity of thrown explosives (the aiming arc uses it too)

// How a hit shoves its victim, by projectile kind: push along the shot, launch upward (m/s), stun (s)
const FORCE = {
  bullet: { push: 2.4, launch: 0, stun: 0.18 },
  knife: { push: 3, launch: 0, stun: 0.3 },
  axe: { push: 5, launch: 2, stun: 0.4 },
};

const POOL = { knife: 14, axe: 5, rocket: 5, bomb: 8, grenade: 6 };
const MAKE = { knife: Gear.makeThrownKnife, axe: Gear.makeAxe, rocket: Gear.makeRocket, bomb: Gear.makeBomb, grenade: Gear.makeGrenade };
const SCALE = { knife: 1.6, grenade: 1.5 };
const TRACERS = 72, FLASHES = 6, SCORCHES = 6;

const texs = {};
function canvasTex(key, w, h, paint) {
  if (texs[key]) return texs[key];
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  paint(c.getContext('2d'), w, h);
  return (texs[key] = new THREE.CanvasTexture(c));
}

// A streak: white-hot head at +x, colour bleeding out along a tapering tail.
const tracerTexture = () => canvasTex('tracer', 128, 32, (g, w, h) => {
  const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1), v = Math.abs((y + 0.5) / h * 2 - 1);
      const tail = Math.pow(u, 1.7), cap = u > 0.94 ? Math.sqrt(Math.max(0, 1 - ((u - 0.94) / 0.06) ** 2)) : 1;
      const width = 0.16 + 0.2 * u;
      const core = Math.exp(-((v / (width * 0.45)) ** 2)), halo = Math.exp(-((v / width) ** 2)) * 0.35;
      const a = Math.min(1, (core + halo) * tail * cap) * (1 - v ** 6);
      const j = (y * w + x) * 4;
      img.data[j] = 255;
      img.data[j + 1] = 200 + 55 * core * u;
      img.data[j + 2] = 150 + 105 * core * u;
      img.data[j + 3] = a * 255;
    }
  }
  g.putImageData(img, 0, 0);
});

// Muzzle burst pointing along +x: a hot ball at the crown and a few uneven flame tongues.
const flashTexture = () => canvasTex('muzzle', 128, 128, (g, w, h) => {
  g.translate(w * 0.16, h / 2);
  g.globalCompositeOperation = 'lighter';
  const tongue = (ang, len, wid, a) => {
    g.save();
    g.rotate(ang);
    const gr = g.createLinearGradient(0, 0, len, 0);
    gr.addColorStop(0, `rgba(255,255,240,${a})`);
    gr.addColorStop(0.35, `rgba(255,214,140,${a * 0.8})`);
    gr.addColorStop(1, 'rgba(255,120,30,0)');
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(0, -wid * 0.35);
    g.quadraticCurveTo(len * 0.35, -wid, len, 0);
    g.quadraticCurveTo(len * 0.35, wid, 0, wid * 0.35);
    g.fill();
    g.restore();
  };
  tongue(0, w * 0.8, 17, 1);
  tongue(0.42, w * 0.44, 9, 0.8);
  tongue(-0.5, w * 0.4, 9, 0.8);
  tongue(1.25, w * 0.26, 7, 0.6);
  tongue(-1.2, w * 0.28, 7, 0.6);
  const gr = g.createRadialGradient(4, 0, 0, 4, 0, 26);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.4, 'rgba(255,226,170,0.7)');
  gr.addColorStop(1, 'rgba(255,140,50,0)');
  g.fillStyle = gr;
  g.fillRect(-24, -30, 60, 60);
});

const scorchTexture = () => canvasTex('scorch', 128, 128, (g) => {
  for (let i = 0; i < 40; i++) {
    const a = Math.random() * Math.PI * 2, r = Math.random() * 34;
    const gr = g.createRadialGradient(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, 0, 64 + Math.cos(a) * r, 64 + Math.sin(a) * r, 18 + Math.random() * 26);
    gr.addColorStop(0, 'rgba(0,0,0,0.35)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
  }
});

// Camera-facing additive streaks, all in one draw call.
class Quads {
  constructor(scene, tex, cap) {
    const geo = new THREE.PlaneGeometry(1, 1);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const m = new THREE.InstancedMesh(geo, mat, cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    m.renderOrder = 5;
    this.mesh = m;
    this.cap = cap;
    // one invisible instance, so that warming the level really draws (and compiles) it
    m.instanceMatrix.array.fill(0);
    m.count = 1;
    this.n = 0;
    scene.add(m);
  }

  begin() { this.n = 0; }

  // Quad of `len` x `wid` centred at (x, y, z), turned by (cos, sin); flip mirrors it across its axis
  put(x, y, z, c, s, len, wid, r, g, b, flip = 1) {
    if (this.n >= this.cap) return;
    const a = this.mesh.instanceMatrix.array, i = this.n * 16, col = this.mesh.instanceColor.array, j = this.n * 3;
    a[i] = c * len; a[i + 1] = s * len; a[i + 2] = 0; a[i + 3] = 0;
    a[i + 4] = -s * wid * flip; a[i + 5] = c * wid * flip; a[i + 6] = 0; a[i + 7] = 0;
    a[i + 8] = 0; a[i + 9] = 0; a[i + 10] = 1; a[i + 11] = 0;
    a[i + 12] = x; a[i + 13] = y; a[i + 14] = z; a[i + 15] = 1;
    col[j] = r; col[j + 1] = g; col[j + 2] = b;
    this.n++;
  }

  end() {
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor.needsUpdate = true;
  }
}

// The projectile pools live in the scene from the moment a level is built, so Game.warmGpu
// makes them resident with everything else; nothing extra has to be lent to it.
export function projectileWarmSet() { return new THREE.Group(); }

export class Projectiles {
  constructor(game) {
    this.game = game;
    this.list = [];
    this.spare = [];
    this.group = new THREE.Group();
    game.scene.add(this.group);
    this.tracers = new Quads(this.group, tracerTexture(), TRACERS);
    this.flashes = new Quads(this.group, flashTexture(), FLASHES);
    this.bursts = Array.from({ length: FLASHES }, () => ({ t: 1, life: 0.05, body: null, x: 0, y: 0, z: 0, c: 1, s: 0, size: 1, flip: 1 }));
    this.pools = {};
    for (const kind in POOL) {
      const proto = MAKE[kind]();
      this.pools[kind] = Array.from({ length: POOL[kind] }, (_, i) => {
        const m = i ? proto.clone() : proto;
        if (SCALE[kind]) m.scale.setScalar(SCALE[kind]);
        m.traverse((c) => { if (c.isMesh) c.castShadow = true; });
        m.visible = false;
        this.group.add(m);
        return m;
      });
    }
    // burn marks: one material each, because each fades on its own
    this.scorches = Array.from({ length: SCORCHES }, () => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.2), new THREE.MeshBasicMaterial({ map: scorchTexture(), transparent: true, depthWrite: false, color: '#000000', opacity: 0.9, polygonOffset: true, polygonOffsetFactor: -2 }));
      m.rotation.x = -Math.PI / 2;
      m.renderOrder = 3;
      m.visible = false;
      this.group.add(m);
      return { mesh: m, t: 1e9 };
    });
    this.scorchAt = 0;
    this.ray = { dist: 0, target: null, wall: null };
  }

  clear() {
    for (const p of this.list) this.recycle(p);
    this.list.length = 0;
    for (const b of this.bursts) b.t = 1;
    this.tracers.begin(); this.tracers.end();
    this.flashes.begin(); this.flashes.end();
  }

  recycle(p) {
    if (p.mesh) p.mesh.visible = false;
    p.mesh = p.ignore = null;
    this.spare.push(p);
  }

  takeMesh(kind) {
    const pool = this.pools[kind];
    let m = pool.find((o) => !o.visible);
    if (!m) { // all in use: reclaim the oldest, a spent one stuck in a wall if there is one
      const old = this.list.find((p) => p.kind === kind && p.stuck) || this.list.find((p) => p.kind === kind && !p.dead);
      if (!old) return null;
      m = old.mesh;
      old.mesh = null;
      old.dead = true;
    }
    m.visible = true;
    return m;
  }

  // Burn mark on the surface below an explosion; fades after a while.
  scorch(x, y, radius) {
    const gy = this.game.world.groundAt(x, y + 0.5);
    if (!isFinite(gy) || y - gy > 2) return;
    const s = this.scorches[this.scorchAt = (this.scorchAt + 1) % SCORCHES];
    s.t = 0;
    s.mesh.visible = true;
    s.mesh.material.opacity = 0.9;
    s.mesh.scale.set(radius, radius, 1);
    s.mesh.rotation.z = Math.random() * 6;
    s.mesh.position.set(x, gy + 0.02, 0.3);
  }

  /**
   * Launches a projectile: { kind, owner, x, y, vx, vy, dmg, radius, fuse, ignore }. Shots from
   * a held gun also pass `fromX/fromY` (the shooter's chest): the first step is swept from
   * there, so a barrel poking through a wall or a victim still hits it.
   */
  spawn(o) {
    const k = o.kind;
    if (k !== 'bullet' && !POOL[k]) return null;
    const p = this.spare.pop() || {};
    p.kind = k; p.owner = o.owner;
    p.x = o.x; p.y = o.y; p.z = o.z || 0; p.vx = o.vx || 0; p.vy = o.vy || 0;
    p.sx = p.x; p.sy = p.y; // where the streak starts
    p.px = o.fromX ?? p.x; p.py = o.fromY ?? p.y;
    p.dmg = o.dmg || 0; p.ignore = o.ignore || null;
    p.t = 0; p.stuck = false; p.dead = false; p.whizzed = false; p.gravity = 0; p.spin = 0; p.life = 3; p.fuse = 0; p.mesh = null;
    p.radius = o.radius ?? 0.1;
    const dir = Math.sign(p.vx || 1);
    if (k === 'bullet') {
      p.life = 1.2;
    } else {
      p.mesh = this.takeMesh(k);
      if (!p.mesh) { this.spare.push(p); return null; }
      p.mesh.rotation.set(0, 0, 0);
      p.mesh.position.set(p.x, p.y, p.z);
      if (k === 'knife') p.life = 2.2;
      else if (k === 'axe') { p.spin = -16 * dir; p.gravity = 16; p.radius = o.radius ?? 0.3; }
      else if (k === 'rocket') { p.life = 4; p.radius = o.radius ?? 0.2; } else {
        p.gravity = GRENADE_G; p.fuse = o.fuse ?? 1.6; p.life = 6; p.radius = o.radius ?? 0.15; p.spin = -10 * dir;
      }
    }
    this.list.push(p);
    return p;
  }

  /** Muzzle burst at a barrel's crown, along the unit vector (dx, dy). It moves with `body` if given. */
  muzzle(x, y, z, dx, dy, size = 1, body = null) {
    let b = this.bursts[0];
    for (const o of this.bursts) if (o.t > b.t) b = o;
    b.t = 0; b.life = 0.045 + Math.random() * 0.02;
    b.body = body;
    b.x = body ? x - body.x : x; b.y = body ? y - body.y : y; b.z = z; b.c = dx; b.s = dy;
    b.size = size * (0.85 + Math.random() * 0.35);
    b.flip = Math.random() < 0.5 ? -1 : 1;
  }

  /**
   * What a shot from (x, y) along the unit vector (dx, dy) would hit within `len`:
   * { dist, target, wall } (shared result object). `targets`: usually game.hittables().
   */
  aimCast(x, y, dx, dy, len, targets) {
    const r = this.ray;
    r.dist = len; r.target = null; r.wall = null;
    const x1 = x + dx * len, y1 = y + dy * len;
    const h = this.game.world.cast(x, y, x1, y1);
    if (h) { r.dist = h.t * len; r.wall = h.item; }
    for (const t of targets) {
      if (!t.alive) continue;
      const k = segBox(x, y, x1, y1, t.bounds());
      if (k >= 0 && k * len < r.dist) { r.dist = k * len; r.target = t; r.wall = null; }
    }
    return r;
  }

  update(dt) {
    const g = this.game;
    const P = g.particles, hero = g.player;
    const foes = g.hittables(), heroes = g.playerHittables();
    // Cold Blood slows the world but not Cobra: what he fired keeps his time, not the world's
    const own = Math.max(dt, Math.min(hero.stepDt || 0, 0.05));
    for (let i = 0; i < this.list.length; i++) {
      const p = this.list[i];
      if (p.dead) continue;
      this.step(p, p.owner === 'player' ? own : dt, foes, heroes, P);
    }
    // streaks follow the bullets, never reaching back past the barrel they left
    const T = this.tracers;
    T.begin();
    for (const p of this.list) {
      if (p.dead || p.kind === 'rocket' || p.stuck) continue;
      if (p.kind !== 'bullet' && p.kind !== 'knife') continue;
      const v = Math.hypot(p.vx, p.vy) || 1, c = p.vx / v, s = p.vy / v;
      const mine = p.owner === 'player';
      const max = p.kind === 'knife' ? 0.9 : mine ? 2.6 : 1.25;
      const len = Math.min(max, Math.hypot(p.x - p.sx, p.y - p.sy));
      if (len < 0.06) continue;
      const x = p.x - c * len * 0.5, y = p.y - s * len * 0.5;
      if (p.kind === 'knife') T.put(x, y, p.z - 0.02, c, s, len, 0.13, mine ? 0.5 : 0.8, mine ? 0.7 : 0.3, mine ? 0.9 : 0.25);
      else if (mine) T.put(x, y, p.z, c, s, len, 0.17, 6, 4.1, 1.7);
      else T.put(x, y, p.z, c, s, len, 0.24, 7, 1.3, 0.8);
    }
    T.end();
    const F = this.flashes;
    F.begin();
    for (const b of this.bursts) {
      if (b.t >= b.life) continue;
      const k = 1 - b.t / b.life, len = b.size * (0.75 + 0.35 * (1 - k));
      const x = b.x + (b.body ? b.body.x : 0), y = b.y + (b.body ? b.body.y : 0);
      F.put(x + b.c * len * 0.34, y + b.s * len * 0.34, b.z, b.c, b.s, len, len * 0.8, 7 * k + 1, 5 * k + 0.6, 3 * k + 0.2, b.flip);
      b.t += dt;
    }
    F.end();
    for (const s of this.scorches) {
      if (!s.mesh.visible) continue;
      s.t += dt;
      if (s.t > 10) s.mesh.material.opacity = 0.9 * (1 - (s.t - 10) / 4);
      if (s.t > 14) s.mesh.visible = false;
    }
    let w = 0;
    for (const p of this.list) { if (p.dead) this.recycle(p); else this.list[w++] = p; }
    this.list.length = w;
  }

  step(p, dt, foes, heroes, P) {
    const g = this.game, W = g.world, hero = g.player;
    p.t += dt;
    if (p.stuck) { // a knife quivering in the wall it hit
      p.mesh.rotation.z = p.rest + Math.sin(p.t * 70) * 0.16 * Math.exp(-p.t * 9);
      if (p.t > 2.6) p.dead = true;
      return;
    }
    const px = p.px, py = p.py;
    p.vy -= p.gravity * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.px = p.x; p.py = p.y;
    const thrown = p.kind === 'bomb' || p.kind === 'grenade';
    const mine = p.owner === 'player';
    if (p.kind === 'rocket') {
      const v = Math.hypot(p.vx, p.vy) || 1, bx = p.x - p.vx / v * 0.35, by = p.y - p.vy / v * 0.35;
      if (Math.random() < 0.9) P.smoke(bx, by, p.z, { vy: 0.4, size: 0.25, size1: 1.4, life: 1.6, color: [0.6, 0.6, 0.62, 0.35] });
      P.glow(bx, by, p.z, [5, 2, 0.4], 0.6, 0.05);
      g.lights.flash(p.x, p.y, 0.4, '#ff8a30', 18, 6, 0.04);
    } else if (p.kind === 'bomb' && Math.random() < 0.5) P.sparkle(p.x, p.y + 0.15, p.z, [4, 2, 0.5]);

    // world collision
    let hit = null;
    if (thrown) {
      const gy = W.groundAt(p.x, Math.max(p.y, py) + 0.05);
      if (p.y - p.radius < gy && p.vy < 0 && gy > -50) {
        p.y = p.py = gy + p.radius;
        p.vy = -p.vy * 0.45;
        p.vx *= 0.7;
        p.spin *= 0.7;
        if (Math.abs(p.vy) > 1.5) sound.sfx('metalHit', { x: p.x, volume: 0.35, pitch: 1.6 });
      } else {
        const h = W.cast(px, py, p.x, p.y);
        if (h && h.nx) { p.x = p.px = h.x + h.nx * p.radius; p.vx *= -0.4; }
      }
      p.fuse -= dt;
      if (p.fuse <= 0) { this.explode(p.x, p.y, p.owner, p.kind === 'grenade' ? 3.2 : 2.6, p.kind === 'grenade' ? 140 : 40); p.dead = true; return; }
    } else {
      // solids block everything; thrown/falling things also stop on the surface below them
      hit = W.cast(px, py, p.x, p.y);
      if (!hit && p.kind !== 'bullet' && p.vy < 0) {
        const gy = W.groundAt(p.x, py + 0.01);
        if (p.y < gy) { hit = W.castHit; hit.t = 1; hit.x = p.x; hit.y = gy; hit.nx = 0; hit.ny = 1; hit.item = null; }
      }
    }
    const wallT = hit ? hit.t : 2, hx0 = hit ? hit.x : 0, hy0 = hit ? hit.y : 0, nx = hit ? hit.nx : 0, ny = hit ? hit.ny : 0;

    // actor collision
    let best = null, bt = 2;
    for (const a of mine ? foes : heroes) {
      if (!a.alive || a === p.ignore) continue;
      const t = segBox(px, py, p.x, p.y, a.hurtBox ? a.hurtBox(p) : a.bounds(), p.radius);
      if (t >= 0 && t < bt) { bt = t; best = a; }
    }
    // Cobra can shoot (or knife) a rocket out of the air
    if (mine && (p.kind === 'bullet' || p.kind === 'knife')) {
      for (const r of this.list) {
        if (r.kind !== 'rocket' || r.dead || r.owner === 'player') continue;
        const t = segBox(px, py, p.x, p.y, { x0: r.x - 0.3, x1: r.x + 0.3, y0: r.y - 0.22, y1: r.y + 0.22 }, 0.1);
        if (t >= 0 && t < bt && t <= wallT) {
          r.dead = p.dead = true;
          this.explode(r.x, r.y, 'player', 2.4, 70);
          g.addScore(150, r.x, r.y + 0.5);
          g.style?.add('shotDown', 50);
          return;
        }
      }
    }
    if (best && bt <= wallT) {
      const hx = px + (p.x - px) * bt, hy = py + (p.y - py) * bt;
      if (best === hero && hero.phasing) { // rolled through it (a perfect dodge, if just in time)
        hero.hit(p.dmg, { kind: p.kind, dir: Math.sign(p.vx) || 1, x: hx, y: hy, owner: p.owner });
        p.ignore = hero;
      } else {
        p.dead = true;
        if (p.kind === 'rocket') { this.explode(hx, hy, p.owner, 2.6, 45); return; }
        if (thrown) { this.explode(hx, hy, p.owner, 3, p.kind === 'grenade' ? 140 : 40); return; }
        const f = FORCE[p.kind] || FORCE.bullet;
        const was = best.alive;
        best.hit(p.dmg, { x: hx, y: hy, dir: Math.sign(p.vx) || best.facing || 1, kind: p.kind, owner: p.owner, push: f.push, launch: f.launch, stun: f.stun });
        if (mine) hero.dealt?.(best, p.dmg, p.kind, was && !best.alive);
        return;
      }
    }
    if (hit) {
      if (p.kind === 'rocket') { this.explode(hx0 + nx * 0.1, hy0 + ny * 0.1, p.owner, 2.6, 45); p.dead = true; return; }
      const sp = Math.hypot(p.vx, p.vy) || 1;
      if (P.impact) P.impact(hx0, hy0, p.z, nx || ny ? -nx : p.vx / sp, nx || ny ? -ny : p.vy / sp, p.kind === 'bullet' ? 'bullet' : 'metal'); // sparks answer along the surface normal
      else P.sparks(hx0, hy0, p.z, p.kind === 'bullet' ? 7 : 10, nx * 0.6);
      if (p.kind === 'bullet') P.bulletHole?.(hx0, hy0, Math.sign(p.vx) || 1);
      g.lights.flash(hx0 + nx * 0.2, hy0 + ny * 0.2, 0.5, '#ffb070', 8, 4, 0.05);
      sound.sfx(p.kind === 'knife' || p.kind === 'axe' ? 'knifeHit' : 'metalHit', { x: p.x, volume: 0.4, pitch: 1.4 });
      if (p.kind === 'knife') { // stays in the wall for a moment
        p.stuck = true;
        p.t = 0;
        p.x = hx0 - p.vx / sp * 0.12; p.y = hy0 - p.vy / sp * 0.12;
        this.orient(p, 0);
        p.rest = p.mesh.rotation.z;
        return;
      }
      p.dead = true;
      return;
    }
    // something hostile tore past his head
    if (!mine && !p.whizzed && hero.alive) {
      const b = hero.body, dx = p.x - b.x;
      if (dx * p.vx > 0 && Math.abs(dx) < 1.6 && Math.abs(p.y - (b.y + b.h * 0.6)) < 1.3) {
        p.whizzed = true;
        sound.sfx('whoosh', { x: p.x, volume: 0.35, pitch: 1.7 });
        input.rumble(0, 0.2, 40);
      }
    }
    if (p.mesh) this.orient(p, dt);
    if (p.t > p.life || Math.abs(p.x - hero.body.x) > 40 || p.y > hero.body.y + 40) p.dead = true;
  }

  orient(p, dt) {
    const m = p.mesh;
    m.position.set(p.x, p.y, p.z);
    if (p.kind === 'knife') m.rotation.set(0, p.vx < 0 ? Math.PI : 0, Math.atan2(p.vy, Math.abs(p.vx)));
    else if (p.kind === 'rocket') m.rotation.set(0, 0, Math.atan2(p.vy, p.vx));
    else m.rotation.z += p.spin * dt;
  }

  /**
   * Melee knocks a thrown knife, axe or bomb back at whoever sent it. `box`: the reach of the
   * blow. Returns how many were returned.
   */
  parry(box, dir) {
    const g = this.game;
    let n = 0;
    for (const p of this.list) {
      if (p.dead || p.stuck || p.owner === 'player' || (p.kind !== 'knife' && p.kind !== 'axe' && p.kind !== 'bomb')) continue;
      if (p.x < box.x0 - 0.3 || p.x > box.x1 + 0.3 || p.y < box.y0 - 0.2 || p.y > box.y1 + 0.3) continue;
      p.owner = 'player';
      p.ignore = null;
      p.t = 0;
      p.sx = p.x; p.sy = p.y;
      p.dmg = Math.max(p.dmg, 30) * 2.2;
      p.vx = dir * Math.max(15, Math.abs(p.vx) * 1.35);
      p.vy = p.kind === 'knife' ? 0 : 5;
      p.spin = -Math.abs(p.spin) * dir;
      if (p.kind === 'bomb') p.fuse = Math.max(p.fuse, 0.9);
      g.particles.sparks(p.x, p.y, 0.1, 8, dir, [3, 4, 5]);
      g.particles.ring(p.x, p.y, 0.1, [1.5, 2.5, 3.5], 1.6, 0.2);
      n++;
    }
    return n;
  }

  explode(x, y, owner, radius = 2.6, dmg = 60) {
    const g = this.game, b0 = g.player.body, R = g.renderer;
    this.scorch(x, y, radius);
    g.particles.explosion(x, y, 0.2, radius / 2.6);
    g.lights.flash(x, y + 0.5, 1.5, '#ff9a40', 120 * radius / 2.6, 16, 0.45);
    // felt by distance: a blast across the street is not one underfoot
    const far = Math.hypot(x - b0.x, y - b0.y);
    const near = THREE.MathUtils.clamp(1.25 - far / 16, 0.15, 1);
    g.camRig.shake(0.6 * near);
    g.camRig.kick?.(-Math.sign(x - b0.x || 1) * 0.35 * near, 0.18 * near);
    R.doFlash('#ffcf9a', 0.08 * near, 8);
    if (R.shockAt) R.shockAt(x, y, 0.8 * near); else R.shock(0.6 * near);
    input.rumble(0.9 * near, 0.6 * near, 260);
    sound.sfx('explosion', { x });
    if (far < 14) g.hitStop(0.05);
    const hero = g.player;
    const hits = owner === 'player' ? g.hittables() : [...g.playerHittables(), ...g.hittables().filter((h) => h.isProp)];
    for (const a of hits) {
      if (!a.alive) continue;
      const b = a.bounds();
      const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
      const d = Math.hypot(cx - x, cy - y);
      if (d >= radius + 0.5) continue;
      const k = 1 - Math.min(1, d / (radius + 0.5)) * 0.5, was = a.alive;
      a.hit(dmg * k, { x, y, dir: Math.sign(cx - x) || 1, kind: 'explosion', owner, push: 10 * k, launch: 8.5 * k, stun: 0.7 });
      if (owner === 'player') hero.dealt?.(a, dmg * k, 'explosion', was && !a.alive);
    }
  }
}
