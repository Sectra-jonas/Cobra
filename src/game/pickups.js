// Collectibles: the four weapon burgers per section (faithful to the original:
// knife, pistol, laser-sighted SMG and the invincibility pill are hidden in
// beef burgers), grenade crates, the rare extra-life cobra head, and the small energy cells
// that breakables and high style ranks pay out. Models come from pools filled at level load.
import * as THREE from 'three';
import { makeBurger } from '../actors/gear.js';
import { sound } from '../core/sound.js';

const LABEL = { knife: 'KNIFE', pistol: '.45 COLT', smg: 'LASER SMG', pill: 'INVINCIBILITY PILL' };
const ENERGY = 14;         // health per energy cell
const DROP_LIFE = 13;      // seconds a dropped pickup stays around
// reach of the pull toward Cobra once a pickup may be collected
const MAGNET = { energy: 3.2, grenades: 2.4, life: 2.2, burger: 1.5 };
let burgerProto = null;

let beamGeo = null;
function beamMesh(color) {
  if (!beamGeo) {
    beamGeo = new THREE.CylinderGeometry(0.35, 0.6, 6, 16, 1, true);
    beamGeo.translate(0, 3, 0);
    beamGeo.userData.shared = true;
  }
  const mat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uTime: { value: 0 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform vec3 uColor; uniform float uTime; varying vec2 vUv;
      void main(){ float a = pow(max(0.0, 1.0 - vUv.y), 2.2) * (0.5 + 0.5 * sin(vUv.x * 40.0 + uTime * 3.0)) * 0.35;
      gl_FragColor = vec4(uColor * 1.6, a); }`,
  });
  return new THREE.Mesh(beamGeo, mat);
}

const share = (g) => { g.userData.shared = true; return g; };
const crateGeo = share(new THREE.BoxGeometry(0.6, 0.38, 0.4)), bandGeo = share(new THREE.BoxGeometry(0.62, 0.06, 0.42));
const crateMat = new THREE.MeshStandardMaterial({ color: '#3d4a2a', roughness: 0.6, metalness: 0.2 });
const bandMat = new THREE.MeshStandardMaterial({ color: '#c79a16' });
// energy cell: a glowing green core held by two dark hexagonal caps
const coreGeo = share(new THREE.CylinderGeometry(0.085, 0.085, 0.24, 10)), capGeo = share(new THREE.CylinderGeometry(0.12, 0.12, 0.07, 6));
const coreMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 3.2, 1.1) });
const capMat = new THREE.MeshStandardMaterial({ color: '#2b3038', roughness: 0.35, metalness: 0.5 });
let knotGeo = null, knotMat = null;

function buildModel(kind) {
  let model, beam = null;
  if (kind === 'burger') {
    burgerProto ||= makeBurger(1);
    model = burgerProto.clone();
    beam = beamMesh('#ffb347');
  } else if (kind === 'grenades') {
    const crate = new THREE.Mesh(crateGeo, crateMat);
    crate.position.y = 0.19;
    const band = new THREE.Mesh(bandGeo, bandMat);
    band.position.y = 0.3;
    model = new THREE.Group();
    model.add(crate, band);
  } else if (kind === 'energy') {
    model = new THREE.Group();
    const core = new THREE.Mesh(coreGeo, coreMat);
    core.position.y = 0.22;
    model.add(core);
    for (const y of [0.09, 0.35]) { const c = new THREE.Mesh(capGeo, capMat); c.position.y = y; model.add(c); }
    model.rotation.z = 0.3;
  } else {
    knotGeo ||= share(new THREE.TorusKnotGeometry(0.18, 0.06, 64, 8, 2, 3));
    knotMat ||= new THREE.MeshStandardMaterial({ color: '#1b6b2a', emissive: '#2dff5a', emissiveIntensity: 1.5, roughness: 0.3, metalness: 0.4 });
    const s = new THREE.Mesh(knotGeo, knotMat);
    s.position.y = 0.45;
    model = new THREE.Group();
    model.add(s);
    beam = beamMesh('#45ff7a');
  }
  const group = new THREE.Group();
  group.add(model);
  if (beam) group.add(beam);
  group.traverse((o) => { if (o.isMesh && o !== beam) o.castShadow = true; });
  return { kind, group, model, beam };
}

const pools = { burger: [], grenades: [], energy: [], life: [] };

/** Fills the pools for what can still appear during play; returns the models for Game.warmGpu. */
export function pickupWarmSet({ burger = 2, grenades = 5, energy = 8, life = 1 } = {}) {
  const need = { burger, grenades, energy, life };
  const g = new THREE.Group();
  for (const k in need) {
    while (pools[k].length < need[k]) pools[k].push(buildModel(k));
    for (const m of pools[k]) g.add(m.group);
  }
  return g;
}

export class Pickup {
  /**
   * opts: { weapon, drop: true (falls out of something and expires), vx, vy }. During play use
   * Game.addPickup / dropPickup, which never build a model: `Pickup.free(kind)` tells.
   */
  constructor(game, kind, x, y, opts = {}) {
    this.game = game;
    this.kind = kind;         // 'burger' | 'grenades' | 'energy' | 'life'
    this.weapon = opts.weapon;
    this.x = x;
    this.y = y;
    this.vx = opts.vx || 0;
    this.vy = opts.vy || 0;
    this.drop = !!opts.drop;
    this.loose = this.drop;   // still falling or being pulled
    this.age = 0;
    this.t = Math.random() * 6;
    this.taken = false;
    this.view = pools[kind].pop() || buildModel(kind);
    const { group, model, beam } = this.view;
    this.group = group;
    this.model = model;
    this.beam = beam;
    group.visible = true;
    group.scale.setScalar(1);
    if (kind === 'burger') this.light = game.lights.addSource({ pos: new THREE.Vector3(x, y + 0.8, 0.8), color: '#ffb347', intensity: 14, distance: 5, pulse: 3 });
    group.position.set(x, y, 0);
    game.scene.add(group);
  }

  static free(kind) { return pools[kind]?.length || 0; }

  update(dt) {
    if (this.taken) return;
    const g = this.game;
    this.t += dt;
    this.age += dt;
    this.model.position.y = (this.kind === 'energy' ? 0.2 : 0.3) + Math.sin(this.t * 2.6) * (this.kind === 'energy' ? 0.07 : 0.12);
    this.model.rotation.y = this.t * (this.kind === 'energy' ? 3 : 1.6);
    if (this.beam) this.beam.material.uniforms.uTime.value = this.t;
    if (this.kind === 'burger' && Math.random() < 0.25) g.particles.sparkle(this.x, this.y + 0.5, 0, [3, 2, 0.6]);
    if (this.kind === 'energy' && Math.random() < 0.1) g.particles.sparkle(this.x, this.y + 0.3, 0, [0.8, 3, 1.2]);
    const P = g.player;
    const b = P.body;
    const can = P.alive && !P.scripted && this.age > (this.drop ? 0.35 : 0);
    // drifts to Cobra once he is close and on the same level
    const dx = b.x - this.x, dy = b.y + 0.6 - this.y, d = Math.hypot(dx, dy);
    const reach = MAGNET[this.kind];
    if (can && d < reach && Math.abs(dy) < 1.7) {
      const pull = (this.kind === 'burger' ? 3 : 7) + (1 - d / reach) * 12;
      this.x += dx / Math.max(d, 0.01) * Math.min(d, pull * dt);
      this.y += dy / Math.max(d, 0.01) * Math.min(d, pull * dt);
      this.vy = 0;
      this.loose = true;
    } else if (this.loose) {
      this.vy -= 24 * dt;
      this.x += this.vx * dt;
      const py = this.y;
      this.y += this.vy * dt;
      const gy = g.world.groundAt(this.x, py + 0.05);
      if (this.y <= gy && this.vy < 0) {
        this.y = gy;
        this.vx *= 0.5;
        this.vy = this.vy < -4 ? -this.vy * 0.35 : 0;
        if (this.vy === 0) { this.vx = 0; this.loose = false; }
      }
      if (this.y < -8) { this.dispose(); this.taken = true; return; }
    }
    this.group.position.set(this.x, this.y, 0);
    if (this.light) this.light.pos.set(this.x, this.y + 0.8, 0.8);
    if (this.drop) {
      const left = DROP_LIFE - this.age;
      this.group.visible = left > 3 || Math.floor(left * 7) % 2 === 0;
      if (left <= 0) { this.dispose(); this.taken = true; return; }
    }
    if (can && Math.abs(b.x - this.x) < 0.8 && b.y + b.h > this.y && b.y < this.y + 1.1) this.collect();
  }

  collect() {
    const g = this.game;
    const P = g.player;
    this.taken = true;
    this.dispose();
    const c = this.kind === 'energy' ? [0.8, 4, 1.4] : [4, 3, 1];
    g.particles.ring(this.x, this.y + 0.7, 0.2, c, this.kind === 'energy' ? 1.6 : 2.5, 0.35);
    for (let i = 0; i < (this.kind === 'energy' ? 8 : 16); i++) g.particles.sparkle(this.x, this.y + 0.6, 0.2, c);
    if (this.kind === 'burger') {
      sound.sfx('burger');
      P.hp = Math.min(P.maxHp, P.hp + 30);
      P.giveWeapon(this.weapon);
      g.addScore(500, this.x, this.y + 1.5);
      g.onBurger(this.weapon);
      g.hud.banner(`BURGER: ${LABEL[this.weapon]}`, this.weapon === 'pill' ? 'Ten seconds of invincibility – run them down!' : P.weapon !== this.weapon ? `The ${LABEL[P.weapon]} stays — good as new` : 'Watch the Quackometer — weapons wear out', 2);
    } else if (this.kind === 'grenades') {
      sound.sfx('reload');
      P.grenades = Math.min(9, P.grenades + 2);
      g.hud.toast('+2 GRENADES');
    } else if (this.kind === 'energy') {
      sound.sfx('energyUp');
      const gain = Math.min(ENERGY, P.maxHp - P.hp);
      P.hp += gain;
      // nothing to heal: it still counts for something
      if (gain < 4) g.addScore(200, this.x, this.y + 1.3);
      else g.popText(`+${Math.round(gain)}`, this.x, this.y + 1.3, 'heal');
    } else if (this.kind === 'life') {
      sound.sfx('extraLife');
      g.lives++;
      g.hud.toast('EXTRA LIFE');
    }
  }

  dispose() {
    this.group.removeFromParent();
    if (this.view) { pools[this.kind].push(this.view); this.view = null; }
    if (this.light) this.light.on = false;
  }
}
