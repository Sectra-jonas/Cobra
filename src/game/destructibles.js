// Things that break: fuel drums that chain, slatted loot crates and tinted light panels.
// They stand just behind the action lane, so they never block a path, a ladder or a door, but
// shots, blasts and thrown bodies find them. Every mesh is built with the level (and warmed
// with it); breaking one only hides it and throws pooled debris.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mat } from '../core/materials.js';
import { sound } from '../core/sound.js';

const BLAST = 3.3;         // drum blast radius, metres
const DRUM_DMG = 135;      // to enemies at the centre
const DRUM_SELF = 30;      // to Cobra at the centre
const FUSE = 0.55, FUSE_NEAR = 0.95; // s; lit by a blow or a body it burns longer, so whoever stands there can get clear

const LANE_Z = -0.62;

let kit = null;
// Shared geometry and materials of the three props, one mesh per material.
function parts() {
  if (kit) return kit;
  const at = (g, x, y, z, rx = 0, ry = 0, rz = 0) => {
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    if (rz) g.rotateZ(rz);
    return g.translate(x, y, z);
  };
  const join = (list) => {
    const g = mergeGeometries(list.map((x) => (x.index ? x.toNonIndexed() : x)), false);
    g.userData.shared = true;
    return g;
  };
  // ---- drum: a squat fuel cask with a banded waist, a valve crown and a glowing seal ring
  const lathe = new THREE.LatheGeometry([[0, 0], [0.27, 0], [0.3, 0.03], [0.3, 0.27], [0.325, 0.3], [0.3, 0.33], [0.3, 0.57], [0.325, 0.6], [0.3, 0.63], [0.3, 0.86], [0.26, 0.9], [0.24, 0.87], [0, 0.87]].map(([x, y]) => new THREE.Vector2(x, y)), 22);
  const drumBody = join([lathe]);
  const band = [];
  // slanted warning bars wrapped around the waist
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * Math.PI * 2;
    band.push(at(new THREE.BoxGeometry(0.075, 0.2, 0.012), 0, 0, 0, 0, 0, 0.5).translate(0, 0.45, 0.303).rotateY(a));
  }
  band.push(at(new THREE.CylinderGeometry(0.05, 0.06, 0.09, 10), 0.1, 0.92, 0.04), at(new THREE.TorusGeometry(0.07, 0.014, 6, 14), 0.1, 0.98, 0.04, Math.PI / 2));
  const drumTrim = join(band);
  const seal = join([at(new THREE.TorusGeometry(0.305, 0.013, 6, 26), 0, 0.745, 0, Math.PI / 2)]);
  // ---- loot crate: open slats over a lit core, rope-bound corners
  const slats = [];
  const s = 0.74;
  for (let i = 0; i < 4; i++) {
    const y = 0.1 + i * 0.18;
    slats.push(at(new THREE.BoxGeometry(s, 0.13, 0.03), 0, y, s / 2), at(new THREE.BoxGeometry(s, 0.13, 0.03), 0, y, -s / 2));
    slats.push(at(new THREE.BoxGeometry(0.03, 0.13, s), s / 2, y, 0), at(new THREE.BoxGeometry(0.03, 0.13, s), -s / 2, y, 0));
  }
  for (let i = 0; i < 4; i++) slats.push(at(new THREE.BoxGeometry(0.155, 0.03, s), -0.29 + i * 0.193, 0.73, 0));
  slats.push(at(new THREE.BoxGeometry(s, 0.03, s), 0, 0.02, 0));
  const crateWood = join(slats);
  const posts = [];
  for (const x of [-1, 1]) for (const z of [-1, 1]) posts.push(at(new THREE.BoxGeometry(0.08, 0.76, 0.08), x * s / 2, 0.38, z * s / 2));
  posts.push(at(new THREE.TorusGeometry(0.1, 0.02, 6, 14), 0, 0.38, s / 2 + 0.03));
  const cratePosts = join(posts);
  const crateCore = join([at(new THREE.BoxGeometry(0.5, 0.5, 0.5), 0, 0.36, 0)]);
  // ---- light panel: a leaning pane of tinted glass in a splayed steel foot
  const pane = join([at(new THREE.BoxGeometry(1.15, 1.5, 0.035), 0, 1.02, 0)]);
  const frame = [];
  for (const x of [-1, 1]) {
    frame.push(at(new THREE.BoxGeometry(0.05, 1.68, 0.07), x * 0.6, 0.96, 0), at(new THREE.BoxGeometry(0.06, 0.05, 0.55), x * 0.6, 0.025, 0));
    frame.push(at(new THREE.BoxGeometry(0.04, 0.36, 0.04), x * 0.6, 0.15, 0.12, 0.75), at(new THREE.BoxGeometry(0.04, 0.36, 0.04), x * 0.6, 0.15, -0.12, -0.75));
  }
  frame.push(at(new THREE.BoxGeometry(1.25, 0.05, 0.07), 0, 0.24, 0), at(new THREE.BoxGeometry(1.25, 0.05, 0.07), 0, 1.8, 0));
  const panelFrame = join(frame);
  const strip = join([at(new THREE.BoxGeometry(1.1, 0.03, 0.05), 0, 0.285, 0), at(new THREE.BoxGeometry(1.1, 0.03, 0.05), 0, 1.755, 0)]);
  const lit = (r, g, b) => new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b) });
  kit = {
    drum: [[drumBody, new THREE.MeshStandardMaterial({ color: '#a3240f', roughness: 0.42, metalness: 0.35 })], [drumTrim, new THREE.MeshStandardMaterial({ color: '#e9d9a4', roughness: 0.5, metalness: 0.15 })], [seal, lit(3.2, 0.9, 0.12)]],
    crate: [[crateWood, new THREE.MeshStandardMaterial({ color: '#a87c4a', roughness: 0.85 })], [cratePosts, new THREE.MeshStandardMaterial({ color: '#5d3f22', roughness: 0.9 })], [crateCore, lit(0.25, 0.95, 0.42)]],
    glass: [[panelFrame, new THREE.MeshStandardMaterial({ color: '#4a5058', roughness: 0.4, metalness: 0.4 })], [strip, lit(0.5, 1.9, 2.4)], [pane, new THREE.MeshStandardMaterial({ color: '#7fd4e6', emissive: '#2aa7c8', emissiveIntensity: 0.35, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide })]],
  };
  return kit;
}

const SPEC = {
  drum: { hp: 30, w: 0.62, h: 0.95, score: 100 },
  crate: { hp: 40, w: 0.8, h: 0.78, score: 50 },
  glass: { hp: 1, w: 1.2, h: 1.85, score: 50 },
};

class Prop {
  constructor(game, kind, x, y, o) {
    this.game = game;
    this.kind = kind;
    this.spec = SPEC[kind];
    this.x = x;
    this.y = y;
    this.opts = o;
    this.isProp = true;
    this.body = { x, y, vx: 0, vy: 0, w: this.spec.w, h: this.spec.h };
    const g = new THREE.Group();
    for (const [geo, m] of parts()[kind]) {
      const mesh = new THREE.Mesh(geo, m);
      mesh.castShadow = !m.transparent && !m.isMeshBasicMaterial;
      mesh.receiveShadow = !m.isMeshBasicMaterial;
      g.add(mesh);
    }
    g.position.set(x, y, o.z ?? LANE_Z);
    g.rotation.y = o.rotY ?? (kind === 'glass' ? (o.seed ?? x) % 2 > 1 ? 0.16 : -0.16 : ((x * 7.3) % 1 - 0.5) * 0.9);
    g.updateMatrixWorld(true);
    g.traverse((n) => { n.matrixAutoUpdate = false; });
    this.group = g;
    this.baseZ = g.position.z;
    this.reset();
  }

  reset() {
    this.alive = true;
    this.hp = this.spec.hp;
    this.fuse = -1;
    this.respawnT = 0;
    this.group.visible = true;
  }

  bounds() {
    const w = this.spec.w / 2;
    return { x0: this.x - w, x1: this.x + w, y0: this.y, y1: this.y + this.spec.h };
  }

  hit(dmg, info = {}) {
    if (!this.alive) return;
    const g = this.game;
    this.byPlayer = info.owner !== 'enemy';
    if (this.kind === 'drum') {
      // a blast sets the neighbour off after a beat, so chains ripple instead of flashing at once
      if (info.kind === 'explosion') { this.light(0.14 + Math.random() * 0.1); return; }
      this.hp -= dmg;
      g.particles.sparks(info.x ?? this.x, info.y ?? this.y + 0.5, 0, 6, -(info.dir || 1) * 0.4);
      sound.sfx('metalHit', { x: this.x, volume: 0.45, pitch: 0.8 });
      const shot = info.kind === 'bullet' || info.kind === 'knife';
      if (this.fuse >= 0) { if (shot) this.fuse = Math.min(this.fuse, 0.06); } else if (this.hp <= 0) this.light(shot ? FUSE : FUSE_NEAR);
      return;
    }
    this.hp -= dmg;
    if (this.hp <= 0) this.shatter(info.dir || 1);
    else {
      g.particles.chunks?.spawn({ x: this.x, y: this.y + 0.5, z: 0, vx: (info.dir || 1) * 2, vy: 3, life: 1.5, scale: 0.6 });
      sound.sfx('crateBreak', { x: this.x, volume: 0.35, pitch: 1.4 });
    }
  }

  light(t) {
    if (this.fuse >= 0) { this.fuse = Math.min(this.fuse, t); return; }
    this.fuse = t;
    if (t > 0.3) sound.sfx('drumFuse', { x: this.x, volume: 0.8 });
  }

  shatter(dir) {
    const g = this.game;
    this.kill();
    const cy = this.y + this.spec.h * 0.5;
    if (this.kind === 'crate') {
      g.destructibles.planks(this.x, cy, dir);
      g.particles.dust(this.x, this.y, 0, 5, [0.6, 0.48, 0.34]);
      sound.sfx('crateBreak', { x: this.x });
    } else {
      for (let i = 0; i < 3; i++) g.particles.glassBurst(this.x + (i - 1) * 0.35, cy + (i - 1) * 0.3, 0, 12);
      g.particles.glow(this.x, cy, 0.2, [1.2, 3, 3.6], 1.6, 0.12);
      sound.sfx('glassBreak', { x: this.x, volume: 0.8 });
      // flying shards: whoever used the pane as cover pays for it
      for (const e of g.enemies) {
        if (e.alive && Math.abs(e.body.x - this.x) < 1.5 && Math.abs(e.body.y - this.y) < 1.6) e.hit(16, { dir: Math.sign(e.body.x - this.x) || dir, kind: 'glass', owner: 'player', stun: 0.5, push: 2.5 });
      }
    }
    if (this.byPlayer) {
      g.style?.add('smash');
      g.addScore(this.spec.score, this.x, this.y + 1.3);
    }
    g.camRig.shake(0.08);
    g.dropPickup(this.opts.drop ?? this.roll(), this.x, cy);
  }

  roll() {
    const r = Math.random(), low = this.game.player.hp < 45;
    if (this.kind === 'glass') return r < (low ? 0.35 : 0.18) ? 'energy' : null;
    return r < (low ? 0.75 : 0.5) ? 'energy' : r < 0.82 ? 'grenades' : null;
  }

  explode() {
    const g = this.game;
    this.kill();
    const x = this.x, y = this.y + 0.55;
    const hit = g.blast(x, y, { radius: BLAST, foes: DRUM_DMG, hero: DRUM_SELF, byPlayer: this.byPlayer, move: 'drum' });
    if (hit && this.byPlayer) g.style?.add('drum', 24 + hit * 12);
    if (this.byPlayer) g.addScore(this.spec.score, x, y + 1.2);
  }

  kill() {
    this.alive = false;
    this.fuse = -1;
    this.group.visible = false;
    this.respawnT = this.opts.respawn || 0;
  }

  update(dt) {
    if (!this.alive) {
      if (this.respawnT > 0) {
        this.respawnT -= dt;
        const P = this.game.player.body;
        // comes back only while nobody stands on the spot
        if (this.respawnT <= 0) {
          if (Math.abs(P.x - this.x) < 2.5) this.respawnT = 0.5;
          else { this.reset(); this.game.particles.ring(this.x, this.y + 0.5, 0, [3, 1.4, 0.4], 2, 0.35); }
        }
      }
      return;
    }
    if (this.fuse >= 0) {
      this.fuse -= dt;
      const g = this.game, m = this.group;
      m.position.x = this.x + (Math.random() - 0.5) * 0.06;
      m.position.z = this.baseZ + (Math.random() - 0.5) * 0.05;
      m.updateMatrix();
      g.particles.sparks(this.x + 0.1, this.y + 0.98, this.baseZ, 1, 0, [6, 3, 0.8]);
      g.particles.glow(this.x, this.y + 0.75, 0.1, [6, 1.6, 0.3], 0.7 + 0.5 * Math.abs(Math.sin(this.fuse * 40)), 0.05);
      if (this.fuse <= 0) { m.position.set(this.x, this.y, this.baseZ); m.updateMatrix(); this.explode(); }
    }
  }
}

const PLANKS = 40;

export class Destructibles {
  constructor(game) {
    this.game = game;
    this.list = [];
    // splintered slats: one instanced mesh, always drawn at full count with idle slats at size 0,
    // so its program and buffers are resident from the warm-up frame on
    const geo = new THREE.BoxGeometry(0.5, 0.1, 0.025);
    this.slats = new THREE.InstancedMesh(geo, mat('crateWood'), PLANKS);
    this.slats.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.slats.frustumCulled = false;
    this.slats.castShadow = true;
    this.dummy = new THREE.Object3D();
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    for (let i = 0; i < PLANKS; i++) this.slats.setMatrixAt(i, this.dummy.matrix);
    this.bits = Array.from({ length: PLANKS }, () => ({ t: 9, life: 0 }));
    this.next = 0;
    this.live = 0;
    game.scene.add(this.slats);
  }

  add(kind, x, y, o = {}) {
    if (!SPEC[kind]) return null;
    const p = new Prop(this.game, kind, x, y, o);
    this.list.push(p);
    this.game.scene.add(p.group);
    return p;
  }

  planks(x, y, dir) {
    for (let i = 0; i < 9; i++) {
      const b = this.bits[this.next];
      this.next = (this.next + 1) % PLANKS;
      Object.assign(b, { x: x + (Math.random() - 0.5) * 0.5, y: y + (Math.random() - 0.5) * 0.5, z: LANE_Z + 0.3 + Math.random() * 0.5, vx: dir * (1 + Math.random() * 4) + (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 5, vz: Math.random() * 2, rx: Math.random() * 6, rz: Math.random() * 6, sr: (Math.random() - 0.5) * 24, t: 0, life: 1.6 + Math.random(), s: 0.5 + Math.random() * 0.7 });
    }
    this.live = PLANKS;
  }

  update(dt) {
    for (const p of this.list) if (p.fuse >= 0 || p.respawnT > 0) p.update(dt);
    if (!this.live) return;
    const d = this.dummy, W = this.game.world;
    let live = 0;
    for (let i = 0; i < PLANKS; i++) {
      const b = this.bits[i];
      if (b.t > b.life) { d.scale.setScalar(0); d.updateMatrix(); this.slats.setMatrixAt(i, d.matrix); continue; }
      live++;
      b.t += dt;
      b.vy -= 26 * dt;
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      const gy = W.groundAt(b.x, b.y + 0.3);
      if (b.y < gy + 0.03) { b.y = gy + 0.03; b.vy *= -0.3; b.vx *= 0.55; b.vz *= 0.5; b.sr *= 0.4; }
      b.rx += b.sr * dt; b.rz += b.sr * 0.6 * dt;
      d.position.set(b.x, b.y, b.z);
      d.rotation.set(b.rx, 0, b.rz);
      d.scale.setScalar(b.s * Math.min(1, (b.life - b.t) * 3 + 0.001));
      d.updateMatrix();
      this.slats.setMatrixAt(i, d.matrix);
    }
    this.live = live;
    this.slats.instanceMatrix.needsUpdate = true;
  }

  /** Lights or breaks the first prop a thrown body crashes into. */
  crash(x, y, dir) {
    for (const p of this.list) {
      if (!p.alive || Math.abs(p.x - x) > p.spec.w / 2 + 0.35 || y > p.y + p.spec.h || y + 1.6 < p.y) continue;
      if (p.kind === 'drum' && p.fuse >= 0) continue;
      p.hit(60, { dir, kind: 'body', owner: 'player', x, y: y + 0.6 });
      return true;
    }
    return false;
  }
}
