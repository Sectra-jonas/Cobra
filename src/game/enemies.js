// The Night Slasher's gang. The roster is the 1986 game's (bouncers, knifemen, bazooka women,
// pram-pushing ladies, axe men, bikers, bombers). They fight as a crowd that takes turns (see
// squad.js), announce every attack (tells.js: pale = can be interrupted, red = must be dodged),
// know their way around the tiers (nav.js) and react to being hit: they stagger, fly, bounce
// off walls and bowl each other over.
import * as THREE from 'three';
import { createCharacter } from '../actors/characters.js';
import { Poses, emptyPose, layerUpper, copyPose } from '../actors/rig.js';
import { moveBody, dropThrough } from './physics.js';
import { ballistic } from './nav.js';
import { takePlating, givePlating, platingWarmSet } from './plating.js';
import { sound } from '../core/sound.js';

// agile: hops up to the next tier and leaps gaps; the others use ladders, steps and drops.
export const ENEMY_TYPES = {
  thug: { char: 'thug', hp: 105, speed: 3.7, behavior: 'brawler', dmg: 20, score: 300, cooldown: 1.1 },
  knifer: { char: 'knifer', hp: 55, speed: 3.4, behavior: 'thrower', dmg: 18, score: 250, range: [5, 10], cooldown: 1.7, agile: true },
  gunner: { char: 'gunner', hp: 55, speed: 3.1, behavior: 'shooter', dmg: 16, score: 250, range: [6, 13], cooldown: 1.6 },
  bazooka: { char: 'bazooka', hp: 70, speed: 2.3, behavior: 'bazooka', dmg: 40, score: 400, range: [7, 17], cooldown: 3.2 },
  granny: { char: 'granny', hp: 40, speed: 2.4, behavior: 'pram', dmg: 12, score: 350, cooldown: 1.3 },
  axeman: { char: 'axeman', hp: 90, speed: 4.6, behavior: 'axe', dmg: 28, score: 350, cooldown: 1.3, agile: true },
  biker: { char: 'biker', hp: 80, speed: 13, behavior: 'biker', dmg: 35, score: 500 },
  grabber: { char: 'grabber', hp: 70, speed: 5.6, behavior: 'grabber', dmg: 14, score: 450, cooldown: 1.1, agile: true },
  bomber: { char: 'bomber', hp: 60, speed: 2.4, behavior: 'bomber', dmg: 35, score: 300, range: [4, 12], cooldown: 2.6 },
};
// Types that also come armoured (opts.elite): tougher, not staggered until the plating breaks.
export const ELITE_TYPES = ['thug', 'axeman', 'gunner', 'grabber'];

// wind: tell, act: strike window, rec: recovery (all seconds). from/reach: distance at which the
// attack starts / connects. y: height band of the blow above the attacker's feet (duck under
// high ones, jump over low ones). heavy: red tell, not interruptible, leaves him wide open after
// a miss. pose: [Poses name, wind-up end, strike end] on that pose's own timeline.
const ATTACKS = {
  jab: { wind: 0.46, act: 0.12, rec: 0.4, from: 1.2, reach: 1.5, y: [1.2, 1.75], dmg: 1, step: 2.5, pose: ['punch', 0.28, 0.46], sfx: 'punch' },
  haymaker: { wind: 0.72, act: 0.16, rec: 0.8, from: 2.3, reach: 1.6, y: [0.3, 1.85], dmg: 1.35, heavy: true, step: 8.5, pose: ['throwArm', 0.42, 0.58], sfx: 'punch' },
  axe: { wind: 0.72, act: 0.16, rec: 0.85, from: 2.1, reach: 1.85, y: [0, 2.1], dmg: 1, heavy: true, step: 5.5, pose: ['axeSwing', 0.45, 0.65], sfx: 'axeClang' },
  haft: { wind: 0.42, act: 0.12, rec: 0.42, from: 1.35, reach: 1.6, y: [1.2, 1.7], dmg: 0.6, step: 2.5, pose: ['axeSwing', 0.2, 0.58], sfx: 'hit' },
  axeThrow: { wind: 0.62, act: 0.02, rec: 0.5, pose: ['throwArm', 0.42, 0.58], shot: true },
  stab: { wind: 0.4, act: 0.12, rec: 0.45, from: 1.25, reach: 1.45, y: [0.7, 1.7], dmg: 0.8, step: 3, pose: ['punch', 0.28, 0.46], sfx: 'knifeHit' },
  knifeThrow: { wind: 0.62, act: 0.02, rec: 0.42, pose: ['throwArm', 0.42, 0.58], shot: true },
  shoot: { wind: 0.95, act: 0.02, rec: 0.4, shot: true },
  shove: { wind: 0.4, act: 0.12, rec: 0.45, from: 1.15, reach: 1.45, y: [0.7, 1.7], dmg: 0.8, step: 2.5, pose: ['punch', 0.28, 0.46], sfx: 'punch' },
  rocket: { wind: 1.45, act: 0.02, rec: 1.1, heavy: true, shot: true },
  bomb: { wind: 0.75, act: 0.02, rec: 0.6, pose: ['throwArm', 0.42, 0.58], shot: true },
  bag: { wind: 0.5, act: 0.14, rec: 0.6, from: 1.2, reach: 1.5, y: [1.2, 1.7], dmg: 1, step: 2, pose: ['throwArm', 0.42, 0.58], sfx: 'hit' },
  pramPush: { wind: 0.55, act: 0.02, rec: 0.5, shot: true },
  tackle: { wind: 0.6, act: 0.42, rec: 0.95, from: 4.4, reach: 0.95, y: [0, 1.15], dmg: 1.2, heavy: true, step: 10.5, sfx: 'punch' },
};
const AIM_LOCK = { shoot: 0.2, rocket: 0.38 };   // aim freezes this long before the shot

// ---------------------------------------------------------------- pools
const rigPool = new Map();
function takeRig(kind) {
  const pool = rigPool.get(kind);
  if (pool && pool.length) {
    const r = pool.pop();
    r.setOpacity(1);
    r.root.visible = true;
    r.root.rotation.set(0, 0, 0);
    r.hitFlash = 0;
    for (const k in r.pose) r.pose[k] = 0;
    return r;
  }
  return createCharacter(kind);
}
function giveRig(rig) {
  rig.root.removeFromParent();
  if (!rigPool.has(rig.kind)) rigPool.set(rig.kind, []);
  rigPool.get(rig.kind).push(rig);
}
export function freeRigs(type) { return rigPool.get(ENEMY_TYPES[type]?.char)?.length || 0; }

const models = { pram: [], bike: [] }, protos = {};
function proto(game, kind) {
  if (!protos[kind]) protos[kind] = kind === 'pram' ? (game.props?.makePram ? game.props.makePram() : fallbackPram()) : (game.props?.makeMotorcycle ? game.props.makeMotorcycle() : fallbackBike());
  return protos[kind];
}
function takeModel(game, kind) {
  const m = models[kind].pop() || proto(game, kind).clone();
  m.visible = true;
  m.rotation.set(0, 0, 0);
  m.scale.setScalar(1);
  return m;
}
export function giveModel(kind, m) {
  if (!m) return;
  m.removeFromParent();
  if (!models[kind].includes(m)) models[kind].push(m);
}

// Builds everything enemies can bring into the scene before play starts (a character costs
// 15-25 ms to generate, a bike or pram 15 ms): a rig pool per type sized for the biggest
// encounter on top of its share of the ambient crowd (they overlap: encounters lock the
// camera while ambient spawns continue), +1 for a corpse still fading out, plus the bikes,
// prams and armour sets. `extra`: further spawns the level can trigger (boss summons), one
// rig each. Returns the rigs and extra models so the game can make them GPU-resident too.
export function prewarmEnemies(game, extra = []) {
  const def = game.def;
  const need = new Map();
  let elites = 0;
  const total = def.enemyPool.reduce((s, [, w]) => s + w, 0) || 1;
  const crowd = (def.maxAlive ?? 4) + 3;
  for (const enc of game.builder.encounters) {
    const n = new Map();
    let el = 0;
    for (const s of enc.spawns) { n.set(s.type, (n.get(s.type) || 0) + 1); if (s.elite) el++; }
    for (const [t, c] of n) need.set(t, Math.max(need.get(t) || 0, c));
    elites = Math.max(elites, el);
  }
  for (const [t, w] of def.enemyPool) need.set(t, (need.get(t) || 0) + Math.ceil((w / total) * crowd));
  for (const t of extra) need.set(t, (need.get(t) || 0) + 1);
  const rigs = [], out = [];
  for (const [t, n] of need) {
    const cfg = ENEMY_TYPES[t];
    if (!cfg) continue;
    if (!rigPool.has(cfg.char)) rigPool.set(cfg.char, []);
    const pool = rigPool.get(cfg.char);
    while (pool.length < n + 1) pool.push(createCharacter(cfg.char));
    rigs.push(...pool);
    const kind = cfg.behavior === 'pram' ? 'pram' : cfg.behavior === 'biker' ? 'bike' : null;
    if (kind) {
      while (models[kind].length < n) models[kind].push(proto(game, kind).clone());
      out.push(...models[kind]);
    }
  }
  out.push(platingWarmSet(elites + 2));
  return { rigs, extra: out };
}

const _q = emptyPose(), _v = new THREE.Vector3();
const ease = (x) => { const k = Math.max(0, Math.min(1, x)); return k * k * (3 - 2 * k); };
const STAGGER_T = 2.7;

export class Enemy {
  /** opts: { emerge (steps out of a doorway), entering (walks in from beyond the frame), facing, elite } */
  constructor(game, type, x, y, opts = {}) {
    this.game = game;
    this.type = type;
    this.cfg = ENEMY_TYPES[type];
    this.rig = takeRig(this.cfg.char);
    game.scene.add(this.rig.root);
    this.body = { x, y, vx: 0, vy: 0, w: 0.66, h: 1.8, onGround: false, ground: null, dropTimer: 0, climbing: false };
    this.plating = opts.elite && ELITE_TYPES.includes(type) ? takePlating(this.rig) : null;
    this.elite = !!this.plating;
    this.maxHp = this.cfg.hp * game.difficulty.enemyHp * (this.elite ? 1.35 : 1);
    this.hp = this.maxHp;
    this.armor = this.elite ? this.cfg.hp * 0.85 : 0;
    this.score = Math.round(this.cfg.score * (this.elite ? 2.5 : 1) / 50) * 50;
    this.facing = opts.facing || (game.player.body.x > x ? 1 : -1);
    this.state = opts.emerge ? 'emerge' : 'active';
    this.entering = !!opts.entering;
    this.z = opts.emerge ? -1.4 : 0;
    this.t = 0;
    this.stateT = 0;
    this.cool = 0.3 + Math.random() * 0.5;
    this.react = game.squad.tac.react * (0.8 + Math.random() * 0.5);
    this.attack = null;
    this.token = false;
    this.tokenT = 0;
    this.wants = false;
    this.waitT = 0;
    this.crowdT = 0;
    this.slot = 2.6;
    this.side = 0;
    this.phase = Math.random() * 6;
    this.alive = true;
    this.deadT = 0;
    this.stun = 0;
    this.pose = emptyPose();
    this.speedMul = 0.88 + Math.random() * 0.24;
    this.carrying = null;
    this.juggle = 0;
    this.staggered = false;
    this.lastHeavy = false;
    this.link = null;
    this.navT = Math.random() * 0.4;
    this.stuckT = 0;
    this.lostT = 0;
    this.melee = ['brawler', 'axe', 'grabber', 'pram'].includes(this.cfg.behavior);
    if (this.cfg.behavior === 'pram') { this.pram = takeModel(game, 'pram'); game.scene.add(this.pram); }
    if (this.cfg.behavior === 'biker') this.makeBike(opts.facing || -1);
    this.rig.root.position.set(x, y, this.z);
  }

  get isEnemy() { return true; }
  /** Reeling at low health: the next close blow can be a finisher. */
  get canFinish() { return this.alive && this.state === 'stagger'; }

  bounds() {
    const b = this.body;
    if (this.bike) return { x0: b.x - 1.1, x1: b.x + 1.1, y0: b.y, y1: b.y + 1.9 };
    if (this.state === 'down') return { x0: b.x - 0.8, x1: b.x + 0.8, y0: b.y, y1: b.y + 0.7 };
    return { x0: b.x - b.w / 2, x1: b.x + b.w / 2, y0: b.y, y1: b.y + b.h };
  }

  /** In the picture, by at least `margin` from the sides (negative: just outside counts), chest below the upper edge. */
  onScreen(margin = 0.5) {
    const cam = this.game.camRig, b = this.body;
    return Math.abs(b.x - cam.focus.x) < cam.visibleHalfWidth() - margin && b.y + 1.2 < cam.top - Math.min(0, margin);
  }

  setState(s) { this.state = s; this.stateT = 0; }

  // -------------------------------------------------------------- damage
  hit(dmg, info = {}) {
    if (!this.alive) return;
    const g = this.game, b = this.body;
    const kind = info.kind || 'melee', mine = info.owner !== 'enemy' && info.owner !== 'prop' && kind !== 'hazard';
    const dir = info.dir || -this.facing;
    const blast = kind === 'explosion', fin = kind === 'finisher', bullet = kind === 'bullet';
    const x = info.x ?? b.x, y = info.y ?? b.y + 1.3;
    let launch = info.launch ?? (blast ? 8 : 0), push = info.push ?? (bullet ? 2.2 : blast ? 9 : kind === 'melee' ? 5 : 3);
    const stun = info.stun ?? (kind === 'melee' ? 0.45 : bullet ? 0.18 : 0.35);
    // caught flat-footed after a missed heavy swing, or while down for the count
    const a = this.attack;
    if (a && a.cfg.heavy && a.phase === 'rec' && !a.landed) dmg *= 1.35;
    if (this.state === 'down') dmg *= 0.7;

    if (this.armor > 0 && !fin && dmg < 900) {
      this.armor -= dmg * (blast || kind === 'stomp' ? 1.5 : 1);
      this.rig.flash(0.06);
      g.particles.sparks(x, y, 0.2, 9, -dir * 0.5, [5, 4, 3]);
      if (this.armor > 0) {
        this.hp = Math.max(1, this.hp - dmg * 0.25);
        sound.sfx('armorHit', { x: b.x, volume: 0.8 });
        g.damageNumber?.(this, dmg * 0.25, 'armor');
        if (mine) { g.style?.add(info.move || kind, 5); if (kind === 'bullet' || kind === 'knife') g.stats.shotHits++; }
        if (!this.bike) b.vx = dir * Math.min(push, 3) * 0.5;
        return;
      }
      this.breakPlating(dir);
      if (mine) g.style?.add('armorBreak');
      launch = 0;
      push = Math.max(push, 5);
      dmg *= 0.5;
      this.stun = 1.1;
      this.dropAttack();
    }

    this.hp -= dmg;
    this.rig.flash(0.1);
    this.rig.impulse('spineX', kind === 'melee' ? -7 : -3.5);
    this.rig.impulse('headX', -5);
    this.rig.impulse('spineY', (Math.random() - 0.5) * 6);
    if (info.kind !== 'body' && kind !== 'fall') g.particles.blood(x, y, 0.1, dir, kind === 'melee' ? 8 : 12);
    g.damageNumber?.(this, dmg, fin || dmg >= 90 ? 'big' : 'dmg');
    if (mine && kind !== 'body' && kind !== 'fall') {
      g.style?.add(info.move || kind);
      if (kind === 'bullet' || kind === 'knife') g.stats.shotHits++;
      if (this.state === 'launched') g.style?.add('juggle');
    }
    if (this.bike) { if (this.hp <= 0) this.die(info, dir, launch, push); else sound.sfx('enemyHurt', { x: b.x, volume: 0.7 }); return; }

    const armoured = a && a.cfg.heavy && a.phase !== 'rec';   // red wind-ups shrug off ordinary blows
    const breaks = !armoured || blast || kind === 'stomp' || launch >= 7 || stun >= 0.9;
    if (a && breaks) {
      this.flinch = (this.flinch || 0) + dmg;
      if (!bullet || a.phase === 'rec' || this.flinch >= 16) {
        if (mine && a.phase === 'wind') g.style?.add('interrupt', a.cfg.heavy ? 40 : 18);
        this.dropAttack();
      }
    }
    if (this.hp <= 0) { this.die(info, dir, launch, push); return; }
    sound.sfx(this.rig.spec.female ? 'femaleHurt' : 'enemyHurt', { x: b.x, volume: 0.7 });
    if (this.carrying && (launch >= 5 || this.hp < this.maxHp * 0.5)) { g.ingrid.release(); this.carrying = null; }
    if (!breaks) { b.vx = dir * push * 0.2; return; }

    if (b.climbing) { b.climbing = false; launch = Math.max(launch, 5); }
    if (launch >= 5 || this.state === 'launched') this.launch(dir, launch, push);
    else if (this.state !== 'down') {
      b.vx = dir * push;
      if (kind === 'melee' || launch) b.vy = Math.max(b.vy, launch || 2.6);
      this.stun = Math.max(this.stun, stun);
      this.fallFrom = b.y;
      this.knocked = 0.9;
      // on his last legs: reels, open for a finisher
      if (!this.staggered && this.state === 'active' && this.hp <= Math.max(24, this.maxHp * 0.34) && !this.carrying && kind !== 'body') this.stagger();
    }
  }

  stagger() {
    this.staggered = true;
    this.setState('stagger');
    this.dropAttack();
    this.cueT = 0;
    sound.sfx('staggered', { x: this.body.x, volume: 0.7 });
  }

  // Off his feet. Every further hit lifts him less, so juggles end by themselves.
  launch(dir, up, push) {
    const b = this.body;
    if (this.state !== 'launched') { this.juggle = 0; this.bounced = false; this.bowled = null; this.fallFrom = b.y; }
    else this.juggle++;
    this.dropAttack();
    this.setState('launched');
    const lift = 1 / (1 + this.juggle * 0.3);
    b.vy = Math.max(3.5, up ? up * lift : 5.2 * lift);
    b.vx = dir * (push || 3);
    b.onGround = false;
    b.climbing = false;
    this.knockDir = dir;
    this.link = null;
  }

  breakPlating(dir) {
    const g = this.game, b = this.body;
    this.armor = 0;
    if (this.plating) { givePlating(this.plating); this.plating = null; }
    sound.sfx('armorBreak', { x: b.x });
    g.particles.ring(b.x, b.y + 1.2, 0.2, [4, 2.2, 1], 2.6, 0.3);
    g.particles.sparks(b.x, b.y + 1.3, 0.2, 26, dir * 0.4, [6, 3.5, 1.5]);
    for (let i = 0; i < 6; i++) g.particles.chunks?.spawn({ x: b.x + (Math.random() - 0.5) * 0.6, y: b.y + 1 + Math.random() * 0.6, z: 0.2, vx: dir * (1 + Math.random() * 4), vy: 2 + Math.random() * 5, life: 2, scale: 0.9 });
    g.camRig.shake(0.25);
    g.renderer.punch?.(0.15);
    g.hitStop(0.05);
  }

  dropAttack() {
    this.attack = null;
    this.flinch = 0;
    this.wants = false;
    this.game.squad.release(this);
  }

  die(info = {}, dir = info.dir || -this.facing, launch = 0, push = 5) {
    const g = this.game, b = this.body;
    const air = this.state === 'launched' || !b.onGround;
    this.alive = false;
    this.wasAir = air;
    this.dropAttack();
    this.setState('dead');
    this.deadT = 0;
    this.knockDir = dir;
    this.deathDir = dir === this.facing ? 1 : -1; // fall forward if hit from behind
    b.climbing = false;
    if (this.plating) { givePlating(this.plating); this.plating = null; }
    if (this.bike) {
      this.bikeCrash = { t: 0, vx: b.vx * 0.6, spin: 0 };
      b.vx = this.facing * 6;
      b.vy = 7;
    } else {
      const hard = info.kind === 'explosion' || info.kind === 'finisher';
      b.vx = dir * Math.max(3.5, push * (hard ? 1.15 : 1.05));
      b.vy = Math.max(4.5, launch * 0.95, hard ? 7.5 : 0);
      this.bounced = false;
      this.bowled = null;
    }
    sound.sfx(this.rig.spec.female ? 'femaleHurt' : 'enemyDie', { x: b.x });
    if (this.carrying) { g.ingrid.release(); this.carrying = null; }
    g.onEnemyKilled(this, info);
    if (this.pram) this.releasePram(0);
  }

  /** Leaves without a fight (left behind, level over): no score, rig back to the pool. */
  leave() {
    this.alive = false;
    this.remove();
  }

  remove() {
    if (this.removed) return;
    this.removed = true;
    this.game.squad.release(this);
    if (this.plating) { givePlating(this.plating); this.plating = null; }
    giveRig(this.rig);
    if (this.pram) { giveModel('pram', this.pram); this.pram = null; }
    if (this.bike) { giveModel('bike', this.bike); }
  }

  // moveBody, except that whoever is still walking in ignores the borders of a locked arena
  move(dt, opts) {
    const W = this.game.world, b = this.body;
    if (!this.entering && !this.bike) return moveBody(W, b, dt, opts);
    const a = W.minX, z = W.maxX;
    W.minX = -60; W.maxX = this.game.def.length + 60;
    const ev = moveBody(W, b, dt, opts);
    W.minX = a; W.maxX = z;
    if (b.x > a + 0.6 && b.x < z - 0.6 && this.onScreen(1)) this.entering = false;
    return ev;
  }

  // -------------------------------------------------------------- per frame
  update(dt) {
    const g = this.game, b = this.body;
    this.t += dt;
    this.stateT += dt;
    this.cool -= dt;
    this.stun = Math.max(0, this.stun - dt);
    this.knocked = Math.max(0, (this.knocked || 0) - dt);
    this.wants = false;
    switch (this.state) {
      case 'dead': this.updateDead(dt); break;
      case 'emerge':
        this.z = Math.min(0, this.z + dt * 2.2);
        b.vx = this.facing * 1.2;
        if (this.z >= 0) this.setState('active');
        this.move(dt);
        break;
      case 'launched': this.updateLaunched(dt); break;
      case 'down':
        b.vx *= Math.pow(0.01, dt);
        this.move(dt);
        if (this.stateT > (this.elite ? 0.45 : 0.75)) this.setState('getup');
        break;
      case 'getup':
        b.vx *= Math.pow(0.01, dt);
        this.move(dt);
        if (this.stateT > 0.38) {
          this.setState('active');
          this.cool = Math.max(this.cool, 0.35);
          if (!this.staggered && this.hp <= Math.max(24, this.maxHp * 0.34)) this.stagger();
        }
        break;
      case 'stagger':
        b.vx *= Math.pow(0.01, dt);
        this.move(dt);
        this.cueT -= dt;
        // the cue: a slow amber heartbeat on the chest, quicker as the chance runs out
        if (this.cueT <= 0) {
          this.cueT = this.stateT > STAGGER_T * 0.6 ? 0.2 : 0.36;
          g.particles.glow(b.x, b.y + 1.25, 0.45, [0.7, 0.34, 0.05], 1.05, 0.3);
          g.particles.ring(b.x, b.y + 1.25, 0.3, [3.2, 1.7, 0.35], 1.3, 0.3);
        }
        if (this.stateT > STAGGER_T) { this.setState('active'); this.cool = 0.5; }
        break;
      default:
        if (b.climbing) this.updateClimb(dt);
        else if (this.bike) this.updateBike(dt);
        else this.updateActive(dt);
    }
    if (this.removed) return;
    if (this.alive) {
      if (b.y < -12) { this.lostToWorld(); return; }
      const hz = g.world.hazardAt(b.x, b.y, b.w * 0.8, b.h);
      if (hz && !this.bike) this.hit(999, { dir: this.knockDir || 1, kind: 'hazard', owner: this.knocked > 0 || this.state === 'launched' ? 'player' : 'hazard' });
      // the invincibility pill: whoever touches Cobra goes flying
      if (g.player.pill > 0 && g.player.alive && this.state !== 'emerge' && this.touching(0.1)) this.hit(999, { dir: Math.sign(b.x - g.player.body.x) || 1, kind: 'melee', move: 'pill', owner: 'player', launch: 8, push: 9 });
    }
    this.animate(dt);
  }

  lostToWorld() {
    if (this.knocked > 0 || this.state === 'launched') this.game.onEnemyKilled(this, { kind: 'fall', owner: 'player' });
    if (this.carrying) { this.game.ingrid.lose(); this.carrying = null; }
    this.leave();
  }

  touching(inset = 0) {
    const pb = this.game.player.bounds(), eb = this.bounds();
    return pb.x1 > eb.x0 + inset && pb.x0 < eb.x1 - inset && pb.y1 > eb.y0 + 0.1 && pb.y0 < eb.y1 - 0.15;
  }

  updateDead(dt) {
    const b = this.body;
    this.deadT += dt;
    if (this.bike) this.updateBikeCrash(dt);
    else {
      const vx = b.vx;
      const ev = this.move(dt, { gravity: 30 });
      if (b.onGround) b.vx *= Math.pow(0.006, dt); else b.vx *= Math.pow(0.6, dt);
      if (this.deadT < 1.4) this.flight(ev, vx, true);
    }
    if (this.deadT > 2.6) this.rig.setOpacity(Math.max(0, 1 - (this.deadT - 2.6) / 0.7));
    if (this.deadT > 3.3) this.remove();
  }

  updateLaunched(dt) {
    const b = this.body, vx = b.vx;
    const ev = this.move(dt, { gravity: b.vy > 0 ? 25 : 30 });
    if (this.stateT > 6) { this.setState('active'); return; }
    this.flight(ev, vx, false);
    if (this.state !== 'launched') return;
    if (ev.landed) {
      if (!this.bounced && ev.fallSpeed > 6) {
        this.bounced = true;
        b.vy = Math.min(6.2, ev.fallSpeed * 0.42);
        b.vx *= 0.62;
        b.onGround = false;
        sound.sfx('land', { x: b.x, volume: 0.9, pitch: 0.7 });
        this.game.particles.dust(b.x, b.y, 0, 7);
      } else { this.setState('down'); this.game.particles.dust(b.x, b.y, 0, 4); }
    }
  }

  // What a thrown body runs into: walls, other gang members, breakable props, the ground below.
  flight(ev, vx, dead) {
    const g = this.game, b = this.body, W = g.world;
    const wall = ev.hitWall && Math.abs(vx) > 4.5 && b.x > W.minX + 0.5 && b.x < W.maxX - 0.5;
    if (wall) {
      b.vx = -vx * 0.18;
      b.vy = Math.max(b.vy, 2.4);
      sound.sfx('wallSplat', { x: b.x });
      g.particles.dust(b.x + Math.sign(vx) * 0.3, b.y + 1, 0, 8);
      g.particles.ring(b.x + Math.sign(vx) * 0.3, b.y + 1, 0.3, [2.4, 2.2, 2], 1.8, 0.22);
      g.camRig.shake(0.22);
      if (!dead) { g.style?.add('wallsplat'); this.hit(20, { dir: -Math.sign(vx), kind: 'body', owner: 'player', launch: 4, push: 1.5 }); if (!this.alive) return; }
    }
    const v = Math.hypot(b.vx, b.vy);
    if (Math.abs(b.vx) > 4 && v > 5) {
      for (const e of g.enemies) {
        if (e === this || !e.alive || e.bike || e.state === 'launched' || e.state === 'down' || e.state === 'emerge') continue;
        if (Math.abs(e.body.x - b.x) > 0.8 || Math.abs(e.body.y - b.y) > 1.3 || this.bowled?.includes(e)) continue;
        (this.bowled ||= []).push(e);
        g.style?.add('bowling');
        e.hit(18, { dir: Math.sign(b.vx), kind: 'body', owner: 'player', launch: 6, push: Math.abs(b.vx) * 0.7, stun: 0.6 });
        sound.sfx('hit', { x: b.x, volume: 0.8 });
        b.vx *= 0.6;
      }
      g.destructibles?.crash(b.x, b.y, Math.sign(b.vx));
    }
    if (ev.landed && this.fallFrom !== undefined) {
      const drop = this.fallFrom - b.y;
      this.fallFrom = b.y;
      if (drop > 2.6 && !dead) {
        g.style?.add('fall');
        g.camRig.shake(0.15);
        this.hit(Math.min(90, 13 * drop), { dir: this.knockDir || 1, kind: 'fall', owner: 'player', push: 1, launch: 0 });
      }
    }
  }

  updateClimb(dt) {
    const b = this.body, L = b.ladder;
    b.vy = 3.4 * this.climbDir;
    this.move(dt);
    this.phase += dt * 6 * this.climbDir;
    if (this.climbDir > 0 ? b.y >= L.y1 : b.y <= L.y0 + 0.02) {
      b.y = this.climbDir > 0 ? L.y1 + 0.02 : L.y0 + 0.02;
      b.climbing = false;
      b.vy = 0;
      this.link = null;
    }
  }

  // -------------------------------------------------------------- thinking
  updateActive(dt) {
    const g = this.game, b = this.body, P = g.player.body;
    const dx = P.x - b.x, dy = P.y - b.y, adx = Math.abs(dx);
    // stragglers left far behind quietly leave (keeps the street readable and spawns flowing)
    if (adx > 34 && !this.carrying && !g.lock && !this.onScreen()) { this.leave(); return; }
    const hero = g.player.alive && g.player.control;
    const see = this.onScreen(0.8) && !this.entering;
    if (see && hero && this.react > 0) this.react -= dt;

    if (this.attack) { this.updateAttack(dt); if (!this.alive || this.removed) return; } else if (this.token) {
      this.tokenT += dt;
      if (this.tokenT > 2.6 || !hero || this.stun > 0) { this.dropAttack(); this.cool = Math.max(this.cool, 0.3); }
    }

    let want = 0;
    if (!this.attack && this.stun <= 0) want = this.think(dt, dx, dy, adx, hero, see);
    if (this.removed || this.state !== 'active' || b.climbing) return;
    // still beyond the edge of a locked fight: comes in first, whatever the ring says
    if (this.entering && !this.link && !this.hop && b.onGround) {
      const inn = b.x > g.world.maxX - 1.2 ? -1 : b.x < g.world.minX + 1.2 ? 1 : 0;
      if (inn) want = inn;
    }

    // being shoved along by a jump in progress
    const speed = this.cfg.speed * this.speedMul * (this.carrying ? 0.78 : 1) * g.difficulty.enemySpeed;
    if (this.hop) {
      if (b.onGround && this.hop.t > 0.05) { this.hop = null; this.link = null; } else {
        this.hop.t += dt;
        // steers for the landing spot: a rim brushed on the way up costs time, not the jump
        const h = this.hop;
        if (this.stun <= 0) b.vx = Math.max(-11, Math.min(11, (h.tx - b.x) / Math.max(0.06, h.T - h.t)));
      }
    } else if (this.attack) {
      // steps are driven by the attack itself
      if (!this.attack.moving) b.vx *= Math.pow(0.002, dt);
    } else if (this.stun > 0) b.vx *= Math.pow(b.onGround ? 0.02 : 0.3, dt);
    else {
      if (want && b.onGround && !this.link && !this.safeAhead(want)) want = 0;
      const tv = want * speed, acc = b.onGround ? 24 : 9;
      if (b.vx < tv) b.vx = Math.min(tv, b.vx + acc * dt);
      else if (b.vx > tv) b.vx = Math.max(tv, b.vx - acc * dt);
      this.unstick(dt, want, speed);
    }
    if (!this.attack && this.stun <= 0) {
      // eyes on Cobra when close, on the road when travelling
      if (!this.carrying && !this.flee && hero && adx < 7.5 && Math.abs(dy) < 2.6 && !this.link) this.facing = Math.sign(dx) || this.facing;
      else if (Math.abs(b.vx) > 0.5) this.facing = b.vx > 0 ? 1 : -1;
      else if (adx < 16 && !this.carrying) this.facing = Math.sign(dx) || this.facing;
    }
    const vx = b.vx;
    const ev = this.move(dt);
    if (this.knocked > 0 && (ev.hitWall || ev.landed || Math.abs(vx) > 5)) this.flight(ev, vx, false);
    else if (b.onGround) this.fallFrom = b.y;
    if (ev.hitWall && want) this.wallT = 0.2;
    this.wallT = Math.max(0, (this.wallT || 0) - dt);
  }

  // Ground to stand on one step ahead, and nothing burning there.
  safeAhead(dir) {
    const W = this.game.world, b = this.body, x = b.x + Math.sign(dir) * 0.75;
    const gy = W.groundAt(x, b.y + 0.4);
    return b.y - gy < 1.35 && !W.hazardAt(x, Math.min(b.y - 0.1, gy), 0.4, 1);
  }

  // Not getting anywhere: hop whatever is in the way, then try another route, finally give up
  // the spot (only ever out of sight).
  unstick(dt, want, speed) {
    const b = this.body, g = this.game;
    if (Math.abs(want) > 0.3 && Math.abs(b.vx) < speed * 0.18) this.stuckT += dt;
    else this.stuckT = Math.max(0, this.stuckT - dt * 3);
    if (this.stuckT > 0.45 && b.onGround && this.wallT > 0 && !this.hopped) {
      this.hopped = true;
      this.jump(Math.sign(want) * 1.2, 1.6);
    }
    if (this.stuckT > 1.6) { this.ban = this.link; this.link = null; this.navT = 0; this.stuckT = 0.5; this.hopped = false; this.lostT += 1.1; }
    if (this.stuckT === 0) this.hopped = false;
    if (this.lostT > 5 && !this.onScreen(-1)) { this.lostT = 0; g.relocate?.(this); }
  }

  jump(dx, dy, over) {
    const b = this.body, k = ballistic(dx, dy, over);
    b.vy = k.vy;
    b.onGround = false;
    this.hop = { tx: b.x + dx, T: k.T, t: 0 };
    if (Math.abs(dx) > 0.3) this.facing = Math.sign(dx);
    sound.sfx('jump', { x: b.x, volume: 0.35, pitch: 0.85 });
  }

  /**
   * One step along the route to `goal` (a nav surface): a wanted direction, 0 while something
   * else (a jump, a ladder) is under way, or null if there is no way there.
   */
  travel(dt, goal, gx) {
    const g = this.game, b = this.body;
    if (this.hop || !b.onGround) return 0;
    const here = g.nav.at(b.x, b.y);
    if (!here || !goal || here === goal) { this.link = null; return here && here === goal ? Math.sign(gx - b.x) : null; }
    this.navT -= dt;
    if (!this.link || this.from !== here || this.navT <= 0) {
      this.navT = 0.45 + Math.random() * 0.25;
      const agile = this.cfg.agile && !this.carrying;
      this.link = g.nav.route(here, b.x, goal, gx, agile, this.ban, this.cfg.speed);
      if (!this.link && this.ban) { this.ban = null; this.link = g.nav.route(here, b.x, goal, gx, agile, null, this.cfg.speed); }
      this.from = here;
    }
    const l = this.link;
    if (!l) return null;
    const lx = l.x1 !== undefined ? Math.max(l.x, Math.min(l.x1, b.x)) : l.x;
    const d = lx - b.x;
    if (Math.abs(d) > 0.28) return Math.sign(d) * (Math.abs(d) < 0.8 ? 0.6 : 1);
    switch (l.kind) {
      case 'climb':
        b.climbing = true;
        b.ladder = l.ladder;
        b.vx = 0;
        this.climbDir = l.dy > 0 ? 1 : -1;
        if (l.dy < 0) b.y -= 0.05;
        return 0;
      case 'drop': if (!dropThrough(b)) this.ban = l; this.link = null; return 0;
      case 'hop': this.jump(0, l.dy); return 0;
      case 'leap': this.jump(l.tx - b.x, l.dy, l.over); return 0;
      case 'off': return l.dir;
      default: return Math.sign((l.tx ?? gx) - b.x) || 1;
    }
  }

  think(dt, dx, dy, adx, hero, see) {
    const g = this.game, b = this.body, P = g.player.body;
    if (this.hop) return 0;
    const side = -Math.sign(dx) || 1;     // which side of Cobra we are on
    if (this.taunting > 0) { this.taunting -= dt; if (adx > 1.9 && !this.token) return 0; this.taunting = 0; }

    // ---- errands of the kidnapper
    if (this.cfg.behavior === 'grabber') {
      const ing = g.ingrid;
      if (this.carrying) {
        // runs from Cobra with Ingrid over the shoulder, down to the street if need be
        const dir = side;
        if (adx > 30) { ing.lose(); this.carrying = null; this.leave(); return 0; }
        if (!this.safeAhead(dir) || this.wallT > 0) {
          const goal = g.nav.at(b.x + dir * 9, b.y) || g.nav.at(b.x + dir * 6, b.y);
          const w = goal ? this.travel(dt, goal, b.x + dir * 9) : null;
          return w ?? -dir;
        }
        return dir;
      }
      // while a fight is closed he leaves an Ingrid outside it alone: he would walk out and hold the gate shut
      if (ing.grabbable() && Math.abs(ing.body.x - b.x) < 18 && ing.body.x > g.world.minX && ing.body.x < g.world.maxX) {
        const ix = ing.body.x - b.x, iy = ing.body.y - b.y;
        if (Math.abs(ix) < 0.8 && Math.abs(iy) < 1 && b.onGround && see) {
          ing.grab(this);
          this.carrying = ing;
          this.link = null;
          sound.sfx('ingridScream');
          g.hud.banner('INGRID KIDNAPPED!', 'Stop him before he gets away', 2.5);
          return 0;
        }
        if (Math.abs(iy) < 1) { this.link = null; return Math.sign(ix); }
        const w = this.travel(dt, g.nav.at(ing.body.x, ing.body.y), ing.body.x);
        if (w !== null) return w;
      }
    }

    const level = Math.abs(dy) < 1.25;
    const ranged = !this.melee;
    // ---- somewhere else entirely: find a way
    if (!level && hero) {
      // shooters use a perch for a while, then come down to him: nobody has to be hunted for
      this.perchT = (this.perchT || 0) + dt;
      const mayStay = ranged && this.cfg.behavior !== 'thrower' && adx < this.cfg.range[1] && see && this.perchT < (g.lock ? 11 : 20) && (this.blindT || 0) < 2.5;
      if (!mayStay) {
        const goal = g.nav.at(P.x, P.y);
        const w = b.onGround ? this.travel(dt, goal, P.x) : 0;
        if (w !== null) {
          this.lostT = Math.max(0, this.lostT - dt);
          return w * (ranged ? 0.85 : 1);
        }
        // no way there: wait below (or above) at arm's length and jeer
        this.lostT += dt;
        this.canJeer = true;
        const e = P.x + side * 2.2 - b.x;
        return Math.abs(e) > 0.6 ? Math.sign(e) * 0.7 : 0;
      }
    } else {
      this.perchT = 0;
      this.lostT = Math.max(0, this.lostT - dt);
    }
    this.canJeer = false;
    // on his level but with something in between (a car, a crate, a pool): over it, not into it
    if (level && hero && b.onGround && !this.pram && adx > (ranged ? (see ? this.cfg.range[1] : 3) : this.token ? 1.3 : this.slot + 0.4)) {
      const goal = g.nav.at(P.x, P.y), here = g.nav.at(b.x, b.y);
      if (goal && here && goal !== here) {
        const w = this.travel(dt, goal, P.x);
        if (w !== null) { if (this.cool <= 0 && this.react <= 0 && see && adx < 9) { this.wants = !this.token && !ranged; this.waitT += dt; } return w; }
      }
    }

    this.link = null;
    if (ranged) return this.thinkRanged(dt, dx, dy, adx, side, hero, see, level);

    // ---- close fighters
    if (!hero) return adx < 2.6 ? side * 0.4 : 0;
    if (this.pram) {
      // walks up behind the pram and lets go of it at a good distance
      if (adx < 10.5 && adx > 2.5 && level && b.onGround && see && this.react <= 0) {
        if (this.token) this.startAttack('pramPush'); else this.wants = true;
      }
      return adx > 5 ? -side * 0.9 : adx < 3.5 ? side * 0.6 : 0;
    }
    const ready = this.cool <= 0 && this.react <= 0 && see;
    this.crowdT = adx < 1.5 ? this.crowdT + dt : Math.max(0, this.crowdT - dt * 2);
    this.crowded = this.crowdT > 0.4;
    if (this.token) {
      const next = this.nextAttack ||= this.pickAttack(adx);
      const A = ATTACKS[next];
      if (A.from === undefined || (adx <= A.from && level && b.onGround)) {
        if (A.from !== undefined || adx > 3) { this.facing = Math.sign(dx) || this.facing; this.startAttack(next); return 0; }
        this.nextAttack = null;
      }
      return -side;
    }
    this.nextAttack = null;
    if (ready && adx < 9) { this.wants = true; this.waitT += dt; }
    // hold a place in the ring: near enough to threaten, far enough to be fair
    if (this.crossing && Math.sign(b.x - P.x) === this.side && adx > 1.8) this.crossing = false;
    const s = this.side || side;
    const hold = this.slot + Math.sin(this.t * 0.8 + this.phase * 3) * 0.3 + (this.cool > 0.6 ? 0.5 : 0);
    const e = P.x + s * hold - b.x, ae = Math.abs(e);
    if (this.resting ? ae < 0.55 : ae < 0.15) { this.resting = true; return 0; }
    this.resting = false;
    return Math.sign(e) * (adx > 6 ? 1 : this.crossing ? 0.95 : ae > 1.4 ? 0.75 : 0.42);
  }

  thinkRanged(dt, dx, dy, adx, side, hero, see, level) {
    const g = this.game, b = this.body, P = g.player.body, kind = this.cfg.behavior;
    if (!hero) return 0;
    const [rmin, rmax] = this.cfg.range;
    // hurt once: breaks contact for a moment
    if (!this.fled && this.hp < this.maxHp * 0.55) { this.fled = true; this.flee = 1.5; }
    if (this.flee > 0) {
      this.flee -= dt;
      if (this.safeAhead(side) && adx < rmax && this.wallT <= 0) return side;
      this.flee = 0;
    }
    this.flee = 0;
    const ready = this.cool <= 0 && this.react <= 0 && see;
    const shot = { thrower: 'knifeThrow', shooter: 'shoot', bomber: 'bomb', bazooka: 'rocket' }[kind];
    const steep = Math.abs(Math.atan2(dy, adx));
    const canAim = kind === 'thrower' ? level : kind === 'shooter' ? steep < 0.62 : kind === 'bazooka' ? steep < 1 : true;
    const los = canAim && adx > 2 && adx <= rmax + 1 && (kind === 'bomber' || !g.world.blocked(b.x, b.y + 1.42, P.x, P.y + 1.1));
    this.blindT = los || level || !see ? 0 : (this.blindT || 0) + dt;    // a perch without a view is no perch
    if (adx < 2 && level && (kind === 'thrower' || kind === 'bomber')) {
      // too close to throw: one stab or shove, then away
      if (this.token) { if (adx < ATTACKS.stab.from) { this.facing = Math.sign(dx) || this.facing; this.startAttack('stab'); return 0; } return -side * 0.8; }
      if (ready) { this.wants = true; this.waitT += dt; }
    } else if (los && ready && b.onGround) {
      if (this.token) { this.facing = Math.sign(dx) || this.facing; this.startAttack(shot); return 0; }
      this.wants = true;
      this.waitT += dt;
    }
    // keeps its distance; backs off when crowded, closes in when out of reach or blind
    if (adx > rmax || !see || (!los && !level && adx > rmin)) return -side * 0.9;
    if (!los && level && adx > 2.5) return -side * 0.6;
    if (adx < rmin) return this.safeAhead(side) && this.wallT <= 0 ? side * (adx < 3 ? 1 : 0.65) : 0;
    const drift = Math.sin(this.t * 0.5 + this.phase * 2);
    return Math.abs(drift) > 0.75 ? Math.sign(drift) * 0.35 : 0;
  }

  pickAttack(adx) {
    const g = this.game, heavyOk = g.levelIndex > 0 || g.player.body.x > 40 || g.def.name === undefined;
    const heavy = heavyOk && !this.lastHeavy && Math.random() < g.squad.tac.heavy * (this.elite ? 1.4 : 1);
    let k;
    switch (this.cfg.behavior) {
      case 'axe': k = adx > 4 && Math.random() < 0.4 && !g.world.blocked(this.body.x, this.body.y + 1.5, g.player.body.x, g.player.body.y + 1.2) ? 'axeThrow' : Math.random() < 0.45 && !heavy ? 'haft' : 'axe'; break;
      case 'grabber': k = heavy || (adx > 2.8 && heavyOk && Math.random() < 0.5) ? 'tackle' : 'shove'; break;
      case 'pram': k = 'bag'; break;
      default: k = heavy ? 'haymaker' : 'jab';
    }
    this.lastHeavy = !!ATTACKS[k].heavy;
    return k;
  }

  canTaunt() {
    return this.alive && this.state === 'active' && !this.token && !this.attack && !this.bike && !this.carrying && !this.pram && !this.hop && this.body.onGround && !this.body.climbing && this.onScreen(1) && Math.abs(this.body.vx) < 1.4 && !(this.taunting > 0) && Math.abs(this.body.x - this.game.player.body.x) > 2;
  }
  taunt() {
    this.taunting = 1;
    this.tauntKind = (Math.random() * 2) | 0;
    if (!this.rig.spec.female) sound.sfx('taunt', { x: this.body.x, volume: 0.45 });
  }

  // -------------------------------------------------------------- attacks
  startAttack(kind) {
    const g = this.game, A = ATTACKS[kind], b = this.body, P = g.player.body;
    const slow = g.squad.tac.wind;
    this.attack = { kind, cfg: A, t: 0, phase: 'wind', wind: A.wind * slow, k: 0, fired: false, landed: false, moving: false, shots: 0, angle: Math.atan2(P.y + 1.1 - b.y - 1.42, P.x - b.x) };
    this.nextAttack = null;
    this.flinch = 0;
    this.link = null;
    if (kind === 'knifeThrow') this.lowThrow = !this.lowThrow && Math.random() < 0.6;
    if (kind === 'shoot') this.attack.total = this.elite ? 3 : g.squad.tac.shots;
    // where the bomb will come down is fixed early enough to walk out of it
    if (kind === 'bomb') { this.attack.tx = P.x + P.vx * 0.25 * g.squad.tac.lead; this.attack.ty = Math.max(-1, g.world.groundAt(P.x, P.y + 0.3)); }
    sound.sfx(A.heavy ? 'tellRed' : 'tellPale', { x: b.x, volume: A.heavy ? 0.6 : 0.5 });
    if (kind === 'rocket') sound.sfx('gunCock', { x: b.x, volume: 0.6, pitch: 0.7 });
    // glint on whatever is about to hurt
    g.particles.glow(b.x + this.facing * 0.4, b.y + 1.7, 0.4, A.heavy ? [7, 0.8, 0.5] : [2.6, 3.6, 5], A.heavy ? 1.1 : 0.7, 0.16);
  }

  updateAttack(dt) {
    const g = this.game, a = this.attack, A = a.cfg, b = this.body, P = g.player.body;
    if (!b.onGround && a.phase === 'wind' && b.vy < -4) { this.dropAttack(); return; }
    a.t += dt;
    const dx = P.x - b.x, dir = this.facing;
    if (a.phase === 'wind') {
      const k = a.k = Math.min(1, a.t / a.wind);
      a.moving = false;
      // heavy swings commit to a side near the end, so stepping through them works
      if (k < (A.heavy ? 0.7 : 0.9) && Math.abs(dx) > 0.2) this.facing = Math.sign(dx);
      if (A.step && A.heavy && a.kind !== 'tackle' && k > 0.35 && k < 0.8 && Math.abs(dx) > A.reach) { b.vx = dir * 1.8; a.moving = this.safeAhead(dir); }
      const head = b.y + 2.25;
      g.tells.sign(b.x, head, k, !!A.heavy);
      const lock = AIM_LOCK[a.kind];
      if (lock) {
        const sx = b.x + dir * 0.75, sy = b.y + (a.kind === 'rocket' ? 1.55 : 1.42);
        if (a.t < a.wind - lock) {
          // follows him with a lag; anticipates his run a little on higher difficulties
          const lead = g.squad.tac.lead * 0.18;
          const want = Math.atan2(P.y + (a.kind === 'rocket' ? 1 : 1.12) + (P.vy || 0) * lead * 0.3 - sy, (P.x + P.vx * lead - sx) * dir);
          a.pitch = a.pitch === undefined ? want : a.pitch + (want - a.pitch) * Math.min(1, dt * 7);
          const lim = a.kind === 'rocket' ? 1.1 : 0.7;
          a.pitch = Math.max(-lim, Math.min(lim, a.pitch));
        } else if (!a.locked) {
          a.locked = true;
          a.pitch += (Math.random() * 2 - 1) * g.squad.tac.aimErr * (a.kind === 'rocket' ? 0.5 : 1);
          sound.sfx('aimLock', { x: b.x, volume: 0.6 });
        }
        const len = Math.min(16, Math.hypot(dx, P.y - b.y) + 2.5);
        g.tells.line(sx, sy, dir > 0 ? a.pitch : Math.PI - a.pitch, len, k, a.kind === 'rocket');
      } else if (a.kind === 'bomb') g.tells.mark(a.tx, a.ty, 2.4, k);
      if (k >= 1) {
        // never from outside the frame
        if (A.shot && !this.onScreen(0.2)) { this.dropAttack(); this.cool = 0.8; return; }
        a.phase = 'act';
        a.t = 0;
        if (A.step) { b.vx = dir * A.step; a.moving = true; if (a.kind === 'tackle') { b.vy = 2.2; b.onGround = false; } }
        if (A.shot) this.shoot(a.kind);
        else sound.sfx('whoosh', { x: b.x, volume: A.heavy ? 0.7 : 0.45, pitch: A.heavy ? 0.75 : 1 });
      }
      return;
    }
    if (a.phase === 'act') {
      a.k = Math.min(1, a.t / A.act);
      if (A.step) {
        a.moving = true;
        if (a.kind !== 'tackle') b.vx *= Math.pow(0.0005, dt);
        if (b.onGround && !this.safeAhead(dir)) { b.vx = 0; }
        if (a.kind === 'tackle') { g.particles.dashDust?.(b.x, b.y, dir); if (Math.random() < 0.4) g.particles.dust(b.x - dir * 0.4, b.y, 0, 1); }
      }
      if (A.reach && !a.fired) this.strike(a, dir, dx);
      if (a.kind === 'shoot' && a.shots < a.total && a.t > a.shots * 0.15) this.shoot('shoot');
      if (a.t >= A.act && !(a.kind === 'shoot' && a.shots < a.total)) { a.phase = 'rec'; a.t = 0; a.moving = false; }
      return;
    }
    // recovery: a missed heavy leaves him open for longer
    const rec = A.rec * (A.heavy && !a.landed ? 1.25 : 1);
    a.k = Math.min(1, a.t / rec);
    a.moving = false;
    if (a.t >= rec) {
      this.dropAttack();
      this.cool = this.cfg.cooldown * (0.7 + Math.random() * 0.6) * g.difficulty.enemyCooldown;
    }
  }

  strike(a, dir, dx) {
    const g = this.game, A = a.cfg, b = this.body;
    const pb = g.player.bounds();
    const ahead = dx * dir;
    if (!g.player.alive || ahead < -0.35 || ahead > A.reach || pb.y1 < b.y + A.y[0] || pb.y0 > b.y + A.y[1]) return;
    a.fired = true;                   // one chance per swing, whatever comes of it
    if (g.player.pill > 0) return;    // the touch test in update() deals with him
    const dmg = this.cfg.dmg * A.dmg * (this.elite ? 1.15 : 1);
    if (g.player.hit(dmg, { dir, kind: 'melee', move: a.kind, heavy: !!A.heavy, from: this, x: g.player.body.x, y: b.y + 1.3 })) {
      a.landed = true;
      sound.sfx(A.sfx, { x: b.x });
    }
  }

  shoot(kind) {
    const g = this.game, b = this.body, dir = this.facing, a = this.attack;
    const pitch = a.pitch || 0, c = Math.cos(pitch) * dir, s = Math.sin(pitch);
    a.fired = true;
    switch (kind) {
      case 'knifeThrow': {
        g.projectiles.spawn({ kind: 'knife', owner: 'enemy', x: b.x + dir * 0.5, y: b.y + (this.lowThrow ? 0.45 : 1.45), vx: dir * 13.5, vy: 0, dmg: this.cfg.dmg, radius: 0.08 });
        sound.sfx('knifeThrow', { x: b.x });
        break;
      }
      case 'axeThrow': {
        g.projectiles.spawn({ kind: 'axe', owner: 'enemy', x: b.x + dir * 0.4, y: b.y + 1.7, vx: dir * 9, vy: 6.5, dmg: this.cfg.dmg });
        sound.sfx('whoosh', { x: b.x });
        break;
      }
      case 'shoot': {
        const n = a.shots++, spread = this.elite ? (n - 1) * 0.1 : n * 0.04;
        const cc = Math.cos(pitch + spread) * dir, ss = Math.sin(pitch + spread);
        const x = b.x + c * 0.78, y = b.y + 1.42 + s * 0.6;
        g.projectiles.spawn({ kind: 'bullet', owner: 'enemy', x, y, vx: cc * 23, vy: ss * 23, dmg: this.cfg.dmg });
        g.particles.muzzle(x, y, 0.1, dir);
        g.lights.flash(b.x + dir * 0.9, y, 0.8, '#ffb35a', 50, 8, 0.06);
        sound.sfx('pistol', { x: b.x, volume: 0.7, pitch: 1.1 });
        break;
      }
      case 'rocket': {
        const sx = b.x + dir * 0.8, sy = b.y + 1.55;
        g.projectiles.spawn({ kind: 'rocket', owner: 'enemy', x: sx, y: sy, vx: c * 11.5, vy: s * 11.5, dmg: this.cfg.dmg });
        g.particles.muzzle(sx, sy, 0.1, dir, true);
        g.particles.smoke(b.x - dir * 0.8, sy, 0, { vx: -dir * 2, size: 0.6, size1: 2.2, life: 1.2 });
        sound.sfx('rocketLaunch', { x: b.x });
        b.vx = -dir * 2.5;
        break;
      }
      case 'bomb': {
        const T = 1.05, x0 = b.x + dir * 0.4, y0 = b.y + 1.6;
        g.projectiles.spawn({ kind: 'bomb', owner: 'enemy', x: x0, y: y0, vx: (a.tx - x0) / T, vy: (a.ty - y0 + 0.5 * 26 * T * T) / T, fuse: 1.7, dmg: this.cfg.dmg });
        g.tells.drop(a.tx, a.ty, 2.4, 1.7);
        sound.sfx('grenadeThrow', { x: b.x });
        break;
      }
      case 'pramPush': this.releasePram(7.8); break;
      default: break;
    }
  }

  // -------------------------------------------------------------- prams
  releasePram(speed) {
    const g = this.game, m = this.pram;
    this.pram = null;
    if (!m) return;
    if (speed < 0.5) { giveModel('pram', m); return; }
    g.spawnPram(m, this.body.x + this.facing * 0.9, this.body.y, this.facing * speed);
    sound.sfx('pram', { x: this.body.x });
  }

  // -------------------------------------------------------------- bikes
  makeBike(dir) {
    this.bike = takeModel(this.game, 'bike');
    this.wheels = ['wheelF', 'wheelR'].map((n) => this.bike.getObjectByName(n)).filter(Boolean);
    this.seat = this.bike.getObjectByName('seat');
    this.game.scene.add(this.bike);
    this.facing = dir;
    this.passes = this.game.lock ? 2 : 1;
    this.body.vx = dir * this.cfg.speed;
    sound.sfx('motorcycle', { x: this.body.x });
  }

  // Charges straight through. Announced by its headlight at the edge of the frame before it
  // gets there; a wall or a hop over it are the ways out.
  updateBike(dt) {
    const g = this.game, b = this.body, P = g.player.body, dir = this.facing;
    b.vx = dir * this.cfg.speed * g.difficulty.enemySpeed;
    const ev = this.move(dt);
    const ahead = (P.x - b.x) * dir;
    const half = g.camRig.visibleHalfWidth(), edge = g.camRig.focus.x - dir * half, out = (edge - b.x) * dir;
    if (out > 0 && out < 18 && ahead > 0) {
      const k = 1 - out / 18;
      g.tells.sign(edge + dir * 0.8, b.y + 1.5, k, true);
      if (Math.random() < 0.6) g.particles.glow(edge + dir * 0.3, b.y + 1, 0.4, [5, 4.4, 3], 1 + k * 2, 0.06);
      if (!this.warned) { this.warned = true; sound.sfx('tellRed', { x: edge, volume: 0.6 }); }
    }
    if (ev.hitWall) { if (this.onScreen(0)) this.hit(999, { dir: -dir, kind: 'hazard', owner: 'hazard' }); else this.leave(); return; }
    if (g.player.alive && g.player.pill <= 0) {
      const pb = g.player.bounds(), eb = this.bounds();
      if (!this.struck && pb.x1 > eb.x0 + 0.25 && pb.x0 < eb.x1 - 0.25 && pb.y0 < eb.y1 - 0.65 && pb.y1 > eb.y0 + 0.2) {
        this.struck = true;
        g.player.hit(this.cfg.dmg, { dir, kind: 'melee', move: 'ram', heavy: true, from: this });
      }
    }
    if (Math.random() < 0.3) g.particles.smoke(b.x - dir * 1.1, b.y + 0.4, 0, { vy: 0.3, size: 0.2, size1: 1, life: 0.9, color: [0.5, 0.5, 0.52, 0.25] });
    if (ahead < -Math.max(22, half + 12) || Math.abs(b.x - P.x) > 48) {
      if (--this.passes > 0 && ahead < 0) { this.facing = -dir; this.struck = this.warned = false; sound.sfx('motorcycle', { x: b.x }); } else { this.leave(); return; }
    }
    this.bike.position.set(b.x, b.y, 0);
    this.bike.rotation.set(0, this.facing > 0 ? 0 : Math.PI, 0);
    for (const w of this.wheels) w.rotation.z -= Math.abs(b.vx) / 0.35 * dt;
  }

  updateBikeCrash(dt) {
    const g = this.game, c = this.bikeCrash, b = this.body, m = this.bike;
    c.t += dt;
    this.move(dt);
    b.vx *= Math.pow(b.onGround ? 0.01 : 0.6, dt);
    c.vx *= Math.pow(0.3, dt);
    c.spin += dt * 4;
    m.position.x += c.vx * dt;
    m.rotation.z = -Math.min(1.4, c.spin);
    if (Math.random() < 0.5 && !c.boom) g.particles.sparks(m.position.x, m.position.y + 0.1, 0.1, 2);
    if (c.t > 0.7 && !c.boom) {
      c.boom = true;
      g.blast(m.position.x, b.y + 0.6, { radius: 2.8, foes: 90, move: 'crash' });
      m.visible = false;
    }
  }

  // -------------------------------------------------------------- anim
  animate(dt) {
    const r = this.rig, b = this.body, p = this.pose;
    for (const k in p) p[k] = 0;
    let rate = 14, yaw = null;
    const tt = this.t + this.phase;
    const dead = this.state === 'dead';
    if (b.climbing) {
      Poses.climb(p, this.phase);
      r.setFacing(this.facing);
      r.update(dt, p, 16, Math.PI);
      r.root.position.set(b.x, b.y, this.z);
      this.placeBlob();
      return;
    }
    if (this.bike && !dead) {
      Poses.idle(p, tt);
      p.hipsY = -0.25; p.thLX = -1.5; p.thRX = -1.5; p.knLX = 1.6; p.knRX = 1.6; p.ftLX = -0.2; p.ftRX = -0.2;
      p.thLZ = 0.25; p.thRZ = -0.25;
      p.spineX = 0.45; p.shLX = -1.2; p.shRX = -1.2; p.elLX = -0.3; p.elRX = -0.3; p.shLZ = 0.25; p.shRZ = -0.25;
      rate = 20;
    } else if (dead || this.state === 'launched' || this.state === 'down' || this.state === 'getup') {
      const back = this.knockDir === this.facing ? 1 : -1;
      let k;
      if (dead) k = this.wasAir ? 1 : Math.min(1, this.deadT * 2.4);
      else if (this.state === 'launched') k = this.bounced ? 1 : 0.3 + 0.62 * Math.min(1, this.stateT * 2.6);
      else if (this.state === 'down') k = 1;
      else k = 1 - ease(this.stateT / 0.38);
      Poses.dead(p, k, back);
      if (!b.onGround && this.state === 'launched') {
        // limbs trail behind the flight
        const w = Math.sin(this.t * 15) * 0.25;
        p.shLX -= 0.7 + w; p.shRX -= 0.8 - w; p.thLX -= 0.3 + w * 0.6; p.knLX += 0.5;
      }
      if (this.state === 'getup') p.hipsY -= 0.3 * Math.sin(Math.min(1, this.stateT / 0.38) * Math.PI);
      rate = this.state === 'getup' ? 18 : 13;
    } else if (this.state === 'stagger') {
      // swaying on soft knees, guard gone
      Poses.idle(p, tt);
      const s = Math.sin(this.stateT * 5.2);
      p.hipsY -= 0.1; p.thLX -= 0.35; p.knLX += 0.6; p.thRX -= 0.15; p.knRX += 0.45;
      p.spineX = 0.34 + 0.06 * s; p.spineZ = 0.16 * s; p.chestX = 0.12; p.neckX = 0.32; p.headX = 0.3; p.headY = 0.2 * s; p.headZ = 0.1 * s;
      p.shLX = -0.12; p.shRX = -0.05; p.shLZ = 0.3 + 0.08 * s; p.shRZ = -0.3 + 0.08 * s; p.elLX = -0.35; p.elRX = -0.3;
      rate = 9;
    } else if (!b.onGround) {
      Poses.jump(p, b.vy);
    } else if (Math.abs(b.vx) > 0.3) {
      const v = Math.abs(b.vx), sign = b.vx * this.facing < 0 ? -1 : 1;   // backs away without turning round
      if (v < 2.3) { this.phase += dt * v * sign * (Math.PI * 2 / 1.15); Poses.walk(p, this.phase, Math.min(1, v / 1.1)); } else {
        this.phase += dt * v * sign * (Math.PI * 2 / 2.9);
        Poses.run(p, this.phase, Math.min(1, v / 5));
      }
      rate = 16;
    } else {
      Poses.idle(p, tt, this.type === 'gunner' ? 1 : 0);
    }
    if (!dead && !this.bike && this.state !== 'launched' && this.state !== 'down' && this.state !== 'getup' && this.state !== 'stagger') {
      if (this.poseUpper(p, tt)) rate = 24;
      if (this.stun > 0) Poses.hurt(p, 1 - Math.min(1, this.stun / 0.45));
    }
    r.setFacing(this.facing);
    // whoever runs round Cobra passes behind him
    const zt = this.state === 'emerge' ? this.z : this.crossing && this.state === 'active' ? -0.5 : 0;
    if (this.state !== 'emerge') this.z += (zt - this.z) * Math.min(1, dt * 7);
    r.update(dt, p, rate, yaw);
    r.root.position.set(b.x, b.y, this.z);
    if (this.bike && !dead) {
      if (this.seat) {
        this.bike.updateMatrixWorld();
        this.seat.getWorldPosition(_v);
        r.root.position.set(_v.x, _v.y - r.hipH * 0.72, 0);
      } else r.root.position.y += 0.62;
    }
    this.placeBlob();
    if (this.pram) {
      this.pram.position.set(b.x + this.facing * 0.95, b.y, 0);
      this.pram.rotation.y = this.facing > 0 ? 0 : Math.PI;
    }
  }

  placeBlob() {
    const r = this.rig, b = this.body;
    const gy = this.game.world.groundAt(b.x, b.y + 0.05);
    const hgt = isFinite(gy) ? b.y - gy : 10;
    r.blob.position.y = -hgt + 0.015;
    r.blob.visible = hgt < 5 && !this.bike;
  }

  // Upper-body layer for attacks, taunts and what the hands carry. True if it should snap.
  poseUpper(p, tt) {
    const a = this.attack, q = copyPose(_q, p), f = this.facing;
    if (a) {
      const wind = a.phase === 'wind', A = a.cfg;
      // wind-ups reach their full extent early and hold it, shaking with effort: readable
      const hold = wind ? ease(Math.min(1, a.k / 0.6)) : 1;
      const shake = wind && a.k > 0.55 ? Math.sin(this.t * 55) * 0.018 * (A.heavy ? 1.8 : 1) : 0;
      if (a.kind === 'shoot') {
        Poses.aimPistol(q, f, a.phase === 'act' ? 1 : a.phase === 'rec' ? Math.max(0, 1 - a.k * 2) : 0);
        q.aimPitch = (q.aimPitch || 0) + (a.pitch || 0) * hold;
        layerUpper(p, q, 1);
      } else if (a.kind === 'rocket') {
        Poses.shoulderTube(q, f);
        q.spineX = (q.spineX || 0) - (a.pitch || 0) * 0.6;
        layerUpper(p, q, 1);
        p.spineX = q.spineX;
        if (a.phase === 'rec') p.chestX -= 0.25 * (1 - a.k);
        p.hipsY -= 0.08; p.thLX -= 0.2; p.knLX += 0.3; p.knRX += 0.2;
      } else if (a.kind === 'tackle') {
        // coils low, then dives shoulder first
        if (wind) { p.hipsY -= 0.3 * hold; p.thLX -= 0.75 * hold; p.knLX += 1.1 * hold; p.thRX += 0.1; p.knRX += 0.75 * hold; p.spineX = 0.6 * hold; p.neckX = -0.5 * hold; p.shLX = 0.7 * hold; p.shRX = 0.7 * hold; p.elLX = p.elRX = -1.3; } else {
          const u = a.phase === 'act' ? 1 : 1 - ease(a.k);
          p.spineX = 0.95 * u; p.neckX = -0.6 * u; p.shLX = -1.5 * u; p.shRX = -1.5 * u; p.elLX = p.elRX = -0.5; p.hipsY -= 0.16 * u; p.thRX += 0.5 * u;
          if (a.phase === 'rec') { p.hipsY -= 0.25 * u; p.knLX += 0.8 * u; p.thLX -= 0.6 * u; }
        }
        p.gripL = p.gripR = 1;
      } else if (a.kind === 'pramPush') {
        Poses.push(q);
        layerUpper(p, q, 1);
        p.spineX = wind ? 0.32 - 0.5 * hold : 0.45;
      } else {
        const [name, k0, k1] = A.pose;
        const k = wind ? k0 * hold : a.phase === 'act' ? k0 + (k1 - k0) * a.k : k1 + (1 - k1) * ease(a.k);
        if (name === 'throwArm') Poses.throwArm(q, f, k); else Poses[name](q, k, f);
        layerUpper(p, q, 1);
        p.spineX = (q.spineX || 0) + (A.heavy && wind ? -0.12 * hold : 0);
        p.shRX += shake; p.spineY += shake;
        if (A.heavy) {
          // weight goes down and back, then through
          const u = wind ? hold : a.phase === 'act' ? 1 - a.k : 0;
          p.hipsY -= 0.14 * u; p.thLX -= 0.32 * u; p.knLX += 0.5 * u; p.thRX += 0.18 * u; p.knRX += 0.3 * u;
          if (a.phase === 'rec') { const o = 1 - ease(a.k); p.spineX += 0.35 * o; p.headX += 0.25 * o; p.hipsY -= 0.1 * o; p.knLX += 0.35 * o; p.thLX -= 0.25 * o; }
        }
      }
      return true;
    }
    if (this.carrying) { Poses.carry(q); layerUpper(p, q, 1); return false; }
    if (this.type === 'bazooka') { Poses.shoulderTube(q, f); layerUpper(p, q, 0.85); } else if (this.pram) {
      Poses.push(q);
      layerUpper(p, q, 1);
      p.spineX = 0.3;
    } else if (this.taunting > 0) {
      // beckons with a raised arm, or rolls the shoulders with fists up
      const u = Math.min(1, this.taunting * 5, (1 - this.taunting) * 6), s = Math.sin(tt * 13);
      if (this.tauntKind) { q.shRX = -1.5; q.shRZ = -0.25; q.elRX = -0.9 + 0.5 * s; q.gripR = s > 0 ? 1 : 0; q.chestX = -0.1; q.headX = -0.12; } else { q.shLX = q.shRX = -0.9; q.elLX = q.elRX = -1.9 + 0.15 * s; q.shLZ = 0.35; q.shRZ = -0.35; q.gripL = q.gripR = 1; q.chestY = 0.16 * s; q.headZ = 0.08 * s; }
      layerUpper(p, q, u);
    } else if (this.type === 'axeman') { q.shRX = -0.5; q.elRX = -1.4; layerUpper(p, q, 0.8); } else if (this.melee && this.body.onGround && Math.abs(this.body.x - this.game.player.body.x) < 5 && Math.abs(this.body.vx) < 2.3) {
      // fists up near Cobra: reads as a fighter circling, not a passer-by
      q.shLX = -0.8; q.shRX = -0.62; q.elLX = -1.75; q.elRX = -1.85; q.shLZ = 0.14; q.shRZ = -0.14; q.gripL = q.gripR = 1; q.spineY = 0.16 * f; q.chestX = 0.06 + 0.02 * Math.sin(tt * 5);
      layerUpper(p, q, 0.85);
    }
    return false;
  }
}

// Rolling pram hazard (jump over it!). Shootable.
export class Pram {
  constructor(game, mesh, x, y, vx) {
    this.game = game;
    this.mesh = mesh;
    game.scene.add(mesh);
    this.body = { x, y, vx, vy: 0, w: 0.9, h: 1.05, onGround: true, ground: null, dropTimer: 0 };
    this.alive = true;
    this.isProp = true;
    this.t = 0;
    this.hp = 25;
    this.wheels = mesh.getObjectByName('wheels')?.children || [];
  }
  bounds() { const b = this.body; return { x0: b.x - 0.5, x1: b.x + 0.5, y0: b.y, y1: b.y + 1.05 }; }
  hit(dmg, info = {}) {
    if (!this.alive) return;
    this.hp -= dmg;
    this.byPlayer = info.owner !== 'enemy' && info.owner !== 'prop';
    this.game.particles.sparks(this.body.x, this.body.y + 0.6, 0.1, 6);
    if (this.hp <= 0) this.crash(info.dir || 1);
  }
  crash(dir) {
    if (!this.alive) return;
    this.alive = false;
    this.crashT = 0;
    this.spin = dir * 6;
    this.body.vy = 5;
    this.body.vx = dir * 3;
    sound.sfx('pramCrash', { x: this.body.x });
    this.game.particles.dust(this.body.x, this.body.y, 0, 8);
    this.game.addScore(150, this.body.x, this.body.y + 1.2);
    if (this.byPlayer) this.game.style?.add('crash');
  }
  /** Out of the scene, model back to the pool. */
  remove() {
    if (this.dead) return;
    this.dead = true;
    this.alive = false;
    giveModel('pram', this.mesh);
  }
  update(dt) {
    const g = this.game;
    const b = this.body;
    this.t += dt;
    if (!this.alive) {
      this.crashT += dt;
      b.vy -= 30 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      this.mesh.rotation.z += this.spin * dt;
      const gy = g.world.groundAt(b.x, b.y + 0.5);
      if (b.y < gy) { b.y = gy; b.vy *= -0.3; this.spin *= 0.5; b.vx *= 0.5; }
      this.mesh.position.set(b.x, b.y, 0);
      if (this.crashT > 3) this.remove();
      return;
    }
    const dir = Math.sign(b.vx) || 1;
    const ev = moveBody(g.world, b, dt);
    if (ev.hitWall) this.crash(-dir);
    this.mesh.position.set(b.x, b.y, 0);
    this.mesh.rotation.y = dir > 0 ? 0 : Math.PI;
    this.mesh.rotation.z = Math.sin(this.t * 22) * 0.025;
    for (const w of this.wheels) w.rotation.z -= b.vx * dt * 3;
    if (Math.random() < 5 * dt) sound.sfx('pram', { x: b.x, volume: 0.25 });
    // hit Cobra
    const pb = g.player.bounds(), eb = this.bounds();
    if (g.player.alive && !this.struck && pb.x1 > eb.x0 + 0.1 && pb.x0 < eb.x1 - 0.1 && pb.y0 < eb.y1 - 0.25 && pb.y1 > eb.y0) {
      if (g.player.pill > 0) { this.byPlayer = true; this.crash(dir); } else {
        this.struck = true;
        if (g.player.hit(22, { dir, kind: 'melee', move: 'ram', from: this })) this.crash(-dir);
      }
    }
    if (Math.abs(b.x - g.player.body.x) > 40 || this.t > 12 || b.y < -10) this.remove();
  }
}

function fallbackPram() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.45, 0.5), new THREE.MeshStandardMaterial({ color: '#2a3550', roughness: 0.5 }));
  body.position.y = 0.6;
  g.add(body);
  const wheels = new THREE.Group();
  wheels.name = 'wheels';
  for (const [x, z] of [[-0.3, 0.25], [0.3, 0.25], [-0.3, -0.25], [0.3, -0.25]]) {
    const w = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.025, 6, 16), new THREE.MeshStandardMaterial({ color: '#111' }));
    w.position.set(x, 0.18, z);
    wheels.add(w);
  }
  g.add(wheels);
  return g;
}

function fallbackBike() {
  const g = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({ color: '#222', metalness: 0.7, roughness: 0.3 });
  const frame = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.35, 0.3), m);
  frame.position.y = 0.6;
  g.add(frame);
  for (const [n, x] of [['wheelF', 0.85], ['wheelR', -0.85]]) {
    const w = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.08, 8, 20), new THREE.MeshStandardMaterial({ color: '#111' }));
    w.name = n;
    w.position.set(x, 0.38, 0);
    g.add(w);
  }
  const seat = new THREE.Object3D();
  seat.name = 'seat';
  seat.position.set(-0.15, 0.9, 0);
  g.add(seat);
  return g;
}
