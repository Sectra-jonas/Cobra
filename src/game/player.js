// Marion "Cobra" Cobretti – player controller, weapons and animation.
//
// One update runs: read input -> move (in steps of at most 1/60 s, so jumps and dodges are the
// same at any frame rate) -> decide attacks -> pose the rig -> fire from the barrel the player
// actually sees. Anything that changes a feel constant belongs in the tables right below.
import * as THREE from 'three';
import { createCharacter } from '../actors/characters.js';
import { Poses, emptyPose, layerUpper, copyPose } from '../actors/rig.js';
import { Moves } from '../actors/moves.js';
import { makeGrenade } from '../actors/gear.js';
import { moveBody, dropThrough, GRAVITY } from './physics.js';
import { WEAPONS, GRENADE_G } from './combat.js';
import { input } from '../core/input.js';
import { settings } from '../core/settings.js';
import { sound } from '../core/sound.js';

const { clamp, lerp, smoothstep } = THREE.MathUtils;

// ------------------------------------------------------------------ feel
const STEP = 1 / 60;
const RUN = 7.2, WALK = 1.6;               // m/s at full and at the slightest stick deflection
const ACC_START = 72, ACC_TURN = 100, FRICTION = 46, ACC_AIR = 40, DRAG_AIR = 14;
const JUMP_V = 16.1, JUMP_CUT = 0.55;      // peak ~3.5 m: clears a 3.2 m tier from standing
const HANG_V = 2.6, HANG_G = 0.5, FALL_G = 1.35, MAX_FALL = 27;
const COYOTE = 0.11, JUMP_BUFFER = 0.13, FIRE_BUFFER = 0.22, DODGE_BUFFER = 0.16, DOWN_BUFFER = 0.12;
const HARD_LANDING = 23;                   // m/s: a fall of about two tiers
const BURN = 45;                           // damage of a fall into molten metal, where it is not deadly
const STAND = 1.8, DUCK = 1.15;

const DODGE = {
  roll: { dur: 0.42, iframes: 0.34, h: 1.0, cool: 0.62 },
  slide: { dur: 0.55, iframes: 0.22, h: 0.8, cool: 0.72 },
  airDash: { dur: 0.2, iframes: 0.2, h: 1.2, cool: 0.5 },
};
const PERFECT = 0.16;                      // s from the start of a dodge

// Bare-handed chain. hit/cancel: fractions of the move; reach and stand (the distance he likes
// to hit from) in metres from his centre to the near side of the target.
const MELEE = {
  headbutt: { dur: 0.36, hit: 0.42, cancel: 0.64, reach: 1.3, stand: 0.8, dmg: 55, max: 2, push: 5, launch: 3, stun: 0.45, stop: 0.07, shake: 0.22, kick: 0.16, sfx: 'headbutt', y0: 0.55, y1: 2.0 },
  elbow: { dur: 0.34, hit: 0.37, cancel: 0.62, reach: 1.35, stand: 0.8, dmg: 42, max: 2, push: 4, launch: 2.5, stun: 0.55, stop: 0.06, shake: 0.2, kick: 0.14, sfx: 'punch', y0: 0.6, y1: 2.0 },
  kick: { dur: 0.54, hit: 0.45, cancel: 0.72, reach: 1.8, stand: 1.2, dmg: 85, max: 4, push: 8, launch: 8.5, stun: 0.9, stop: 0.11, shake: 0.36, kick: 0.34, sfx: 'kick', y0: 0.4, y1: 2.3 },
  strike: { dur: 0.3, hit: 0.4, cancel: 0.7, reach: 1.25, stand: 0.75, dmg: 45, max: 1, push: 5, launch: 2, stun: 0.5, stop: 0.05, shake: 0.16, kick: 0.12, sfx: 'punch', y0: 0.5, y1: 2.0 },
};
const CHAIN = ['headbutt', 'elbow', 'kick'];
const CHAIN_WINDOW = 0.4;                  // s after a blow in which the next one follows on

const FINISH = { dur: 0.72, hit: 0.5, reach: 2.3, heal: 6 }; // reach: a little more than the elbow knocks him back
const RAGE_TIME = 5, RAGE_WORLD = 0.42, RAGE_SELF = 0.94, RAGE_DMG = 1.5;
const THROW_V = 14.5, FUSE = 1.3, DOTS = 24;

const YAW = Math.PI / 2 - 0.35;            // the rig's side-on stance
const TAU = Math.PI * 2;
const C_WHITE = [3, 3, 3], C_CYAN = [0.8, 2.2, 3], C_LASER = [6, 0.3, 0.2], C_RAGE = [0.6, 1.4, 2.2];
const approach = (v, to, d) => (v < to ? Math.min(to, v + d) : Math.max(to, v - d));
const damp = (k, dt) => 1 - Math.exp(-k * dt);
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _m = new THREE.Matrix4();

export class Player {
  constructor(game) {
    this.game = game;
    this.rig = createCharacter('cobra');
    game.scene.add(this.rig.root);
    const nade = makeGrenade();
    nade.position.set(0, -0.09, 0.02);
    this.rig.attach('grenade', nade, 'hdR');
    nade.visible = false;
    this.body = { x: 0, y: 0, vx: 0, vy: 0, w: 0.62, h: STAND, onGround: false, ground: null, dropTimer: 0, climbing: false, ladder: null };
    this.facing = 1;
    this.z = 0;
    this.pose = emptyPose();
    this.tmp = emptyPose();
    this.over = emptyPose();   // upper-body layer
    this.gait = emptyPose();   // walk half of the walk/run blend
    this.aim = { x: 1, y: 0 }; // unit vector of the line of fire (y up)
    this.throwAim = { x: 1, y: 0, t: -9 }; // last direction a throw was pointed in by hand
    this.chest = new THREE.Vector3(0, 1.4, 0); // shoulder pivot relative to the feet
    this.muzzleWP = new THREE.Vector3();
    this.foes = [];
    this.moveOpts = { gravity: GRAVITY, maxFall: MAX_FALL, assist: true };
    this.box = { x0: 0, x1: 0, y0: 0, y1: 0 };
    this.stepDt = 0;
    this.reset(true);

    // laser sight beam + dot
    const beamMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 0.15, 0.1), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 1, 5, 1, true).rotateZ(Math.PI / 2).translate(0.5, 0, 0), beamMat);
    this.beam.visible = false;
    this.beam.frustumCulled = false;
    game.scene.add(this.beam);

    // grenade arc preview: a string of dots and a landing marker
    const dotMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 1.35, 0.9), transparent: true, opacity: 0.9, depthWrite: false });
    this.dots = new THREE.InstancedMesh(new THREE.CircleGeometry(0.055, 10), dotMat, DOTS);
    this.dots.frustumCulled = false;
    this.dots.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dots.renderOrder = 6;
    this.dots.visible = false;
    this.marker = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.52, 28), dotMat);
    this.marker.rotation.x = -Math.PI / 2 + 0.5; // tipped toward the camera, which sees the street edge-on
    this.marker.renderOrder = 6;
    this.marker.visible = false;
    game.scene.add(this.dots, this.marker);
  }

  reset(full = false) {
    this.hp = 100;
    this.maxHp = 100;
    this.weapon = 'headbutt';
    this.weaponTime = 0;
    this.pill = 0;
    this.invuln = 0;
    this.state = 'normal';
    this.action = null;         // attack or throw in progress
    this.move = null;           // roll, slide or air dash in progress
    this.coyote = 0;
    this.jumpBuffer = this.fireBuffer = this.dodgeBuffer = this.downBuffer = this.grenadeBuffer = 0;
    this.grenadeHeld = false;   // THROW was pressed and is still down, but no throw has come of it yet
    this.jumpCut = true;
    this.airDashes = 1;
    this.dodgeCool = 0; this.dodgeLen = 1;
    this.regrab = 0;
    this.skidT = 0; this.landT = 0; this.stompT = 0;
    this.contactGrace = 0;      // s in which merely touching an enemy does no harm
    this.chainAt = 0; this.chainT = 0;
    this.runPhase = 0;
    this.lastPhaseStep = 0;
    this.crouching = false;
    this.cooldown = 0;
    this.sinceShot = 9;
    this.recoil = 0;
    this.aimHold = 0;
    this.aimAng = 0;            // line of fire above the horizon, relative to facing
    this.manual = null;
    this.target = null;
    this.cock = -1;             // s the grenade button has been held, -1 when it is not
    this.throwAim.t = -9;       // the clock below starts again
    this.lift = 0;              // visual offset easing out a ledge snap
    this.guard = this.brace = 0;
    this.deadT = 0;
    this.hurtT = 0;
    this.time = 0;
    this.control = true;
    this.rageT = 0; this.focusT = 0;
    this.worldNow = 1;
    this.body.vx = this.body.vy = 0;
    this.body.climbing = false;
    this.body.h = STAND;
    if (this.beam) this.beam.visible = this.dots.visible = this.marker.visible = false;
    if (this.rig) this.rig.aimAngle = 0;
    this.safeX = this.safeY = undefined; // last firm ground away from any metal
    if (full) { this.grenades = 3; this.owned = new Set(); this.rage = 0; }
  }

  get alive() { return this.state !== 'dead'; }
  /** Passing through attacks right now (a dodge's invulnerable part). */
  get phasing() { return !!this.move && this.move.t < this.move.def.iframes; }
  get invulnerable() { return this.invuln > 0 || this.pill > 0 || this.phasing || this.finishing; }
  get finishing() { return !!this.action && this.action.type === 'finisher'; }
  /** Speed of everything but the player: 1, or slow while Cold Blood (or a perfect dodge) lasts. */
  get worldScale() { return this.worldNow; }
  get dodgeReady() { return this.dodgeCool <= 0 ? 1 : 1 - this.dodgeCool / this.dodgeLen; }
  get nearLadder() { const b = this.body; return b.climbing || !!this.game.world.ladderAt(b.x, b.y + 0.1, 0.6); }

  spawnAt(x, y) {
    this.body.x = x;
    this.body.y = y;
    this.body.vx = this.body.vy = 0;
    this.body.onGround = false;
    this.lift = 0;
    if (this.safeX === undefined) { this.safeX = x; this.safeY = y; } // until he has stood on better ground
    this.rig.root.position.set(x, y, 0);
  }

  bounds() {
    const b = this.body;
    return { x0: b.x - b.w / 2, x1: b.x + b.w / 2, y0: b.y, y1: b.y + b.h };
  }

  /** What projectiles collide with. Mid-dodge it stays full height, so a shot he ducked just in
   *  time is noticed (and can be a perfect dodge) instead of missing unseen. */
  hurtBox() {
    const b = this.body;
    return { x0: b.x - b.w / 2, x1: b.x + b.w / 2, y0: b.y, y1: b.y + (this.phasing ? STAND : b.h) };
  }

  giveWeapon(w) {
    if (w === 'pill') {
      this.pill = 10;
      sound.sfx('powerup');
      this.owned.add('pill');
      return;
    }
    // the better weapon stays in his hand; a lesser one only makes it as good as new
    if (WEAPONS[w].tier > WEAPONS[this.weapon].tier) this.weapon = w;
    this.weaponTime = 1;
    this.owned.add(w);
    sound.sfx('gunCock', { volume: 0.8 });
  }

  // ------------------------------------------------------------- rage

  addRage(x) {
    if (this.rageT > 0 || !this.alive) return;
    const was = this.rage;
    this.rage = clamp(this.rage + x, 0, 1);
    if (was < 1 && this.rage >= 1) { // ready: a pulse he can feel
      sound.sfx('heartbeat', { volume: 0.9 });
      input.rumble(0.3, 0.5, 120);
      this.game.particles.ring(this.body.x, this.body.y + 1, 0.2, C_RAGE, 2.4, 0.4);
    }
  }

  startRage() {
    const g = this.game, b = this.body;
    this.rageT = RAGE_TIME;
    sound.sfx('rageOn');
    input.rumble(0.7, 0.7, 260);
    if (g.particles.shockwave) g.particles.shockwave(b.x, b.y + 1, 0.1, C_RAGE, 4.5);
    else g.particles.ring(b.x, b.y + 1, 0.1, C_RAGE, 5, 0.45);
    g.renderer.doFlash('#bfe6ff', 0.25, 4);
    g.renderer.punch?.(0.35);
    g.camRig.pulse(0.1, 0.5);
    g.hitStop(0.06);
  }

  // Tells the player that one of his hits landed (melee here, shots from Projectiles).
  dealt(target, dmg, kind, killed) {
    if (target.isProp) return;
    if (this.rageT > 0) this.hp = Math.min(this.maxHp, this.hp + Math.min(4, dmg * 0.05));
    else this.addRage(killed ? 0.09 : Math.min(0.03, dmg * 0.0005));
    if (kind === 'melee') input.rumble(0.5, 0.35, 70);
  }

  get dmgScale() { return this.game.difficulty.playerDamage * (this.rageT > 0 ? RAGE_DMG : 1); }

  // ------------------------------------------------------------- damage

  hit(dmg, info = {}) {
    if (this.state === 'dead' || !this.control || this.scripted) return false;
    if (!info.hazard && dmg < 900) {
      if (this.phasing) { this.dodged(info); return false; }
      if (this.invuln > 0 || this.pill > 0 || this.finishing) return false;
      if (this.contactGrace > 0 && !this.isAttack(info)) return false;
    } else if (this.invuln > 0 || this.pill > 0) return false;
    const g = this.game;
    this.hp -= dmg * g.difficulty.damage;
    this.invuln = 1.1;
    this.hurtT = 0.3;
    this.cancelAction();
    this.move = null;
    this.landT = this.skidT = 0;
    this.rig.flash(0.12);
    this.rig.impulse('spineX', -4);
    this.rig.impulse('headX', -6);
    const dir = info.dir || -this.facing;
    this.body.vx = dir * 6;
    if (!this.body.climbing) this.body.vy = Math.max(this.body.vy, 4.5);
    this.body.climbing = false;
    this.regrab = 0.3;
    g.particles.blood(this.body.x, this.body.y + 1.3, 0.1, dir, 10);
    g.camRig.shake(0.45);
    g.camRig.kick(dir * 0.3, 0.05);
    g.renderer.hurt(0.8);
    g.hitStop(0.06);
    input.rumble(0.8, 0.6, 180);
    this.addRage(0.05);
    sound.sfx('playerHurt');
    sound.sfx('hit', { volume: 0.8 });
    if (this.hp <= 0) {
      if (!info.hazard && g.ingrid && g.ingrid.state === 'following') { // she cannot catch him in a fall
        // Ingrid takes the fall: she's snatched away instead of Cobra losing a life
        this.hp = 55;
        g.ingrid.abduct('lethal');
        g.hud.banner('INGRID TAKEN!', 'Find her again before the Night Slasher does', 3);
        this.invuln = 2.2;
      } else {
        this.die();
      }
    }
    return true;
  }

  // Was that a real attack (a swing, a shot, a blast), or did he merely brush against someone?
  // Callers may say so (info.contact); otherwise it is one if something near him is attacking.
  isAttack(info) {
    if (info.contact || info.kind === 'contact') return false;
    if (info.contact === false || info.kind) return true;
    const b = this.body;
    for (const e of this.game.hittables()) {
      if (e.isProp || Math.abs(e.body ? e.body.x - b.x : 99) > 3.2) continue;
      if (e.attack || e.bike || e === this.game.boss) return true;
    }
    return false;
  }

  // An attack passed through him mid-dodge. In the first moment of the dodge that is a
  // perfect dodge: the world holds its breath and he gets his chance.
  dodged(info) {
    const m = this.move, g = this.game, b = this.body;
    if (m.perfect || m.t > PERFECT || !this.isAttack(info)) return;
    m.perfect = true;
    this.focusT = 0.85;
    this.dodgeCool = 0;
    this.addRage(0.18);
    g.style?.add('perfectDodge', 60);
    g.renderer.doFlash('#7fe0ff', 0.2, 5);
    g.renderer.punch?.(0.3);
    g.particles.ring(b.x, b.y + 0.9, 0.2, C_CYAN, 3.4, 0.4);
    g.camRig.pulse(0.09, 0.5);
    sound.sfx('perfectDodge');
    input.rumble(0.2, 0.7, 90);
  }

  die() {
    const g = this.game;
    this.state = 'dead';
    this.deadT = 0;
    this.hp = 0;
    this.body.climbing = false;
    this.body.vx = -this.facing * 4;
    this.body.vy = 6;
    this.body.h = STAND;
    this.crouching = false;
    this.move = null;
    this.cancelAction();
    this.weapon = 'headbutt';
    this.weaponTime = 0;
    this.pill = 0;
    this.rageT = this.focusT = 0;
    this.rage *= 0.5;
    sound.sfx('playerDie');
    sound.duck(0.7, 1.5);
    input.rumble(1, 0.8, 420);
    g.onPlayerDeath();
  }

  // ------------------------------------------------------------- update

  update(dt) {
    const g = this.game, b = this.body;
    this.time += dt;
    if (this.scripted) { this.updateScripted(dt); return; }
    const ctl = this.control && g.state === 'play' && this.state !== 'dead';
    this.updateRage(dt, ctl);
    if (this.rageT > 0) dt *= RAGE_SELF;
    this.stepDt = dt;
    this.foes = g.hittables();

    this.invuln = Math.max(0, this.invuln - dt);
    this.hurtT = Math.max(0, this.hurtT - dt);
    this.recoil = Math.max(0, this.recoil - dt * 7);
    this.aimHold = Math.max(0, this.aimHold - dt);
    if (this.pill > 0) {
      this.pill -= dt;
      if (Math.random() < 0.6) g.particles.sparkle(b.x, b.y + 0.9, 0.1, [3, 2.6, 0.8]);
      if (this.pill <= 0) { sound.sfx('quack'); g.hud.toast('INVINCIBILITY WORE OFF'); }
    }

    if (this.state === 'dead') {
      this.deadT += dt;
      b.vx *= Math.pow(0.086, dt);
      moveBody(g.world, b, dt);
      this.animate(dt);
      this.cameraHint(false);
      return;
    }

    // presses are remembered for a moment, so an early one is not lost
    if (ctl) {
      if (input.pressed('jump')) this.jumpBuffer = JUMP_BUFFER;
      if (input.pressed('dodge')) this.dodgeBuffer = DODGE_BUFFER;
      if (input.pressed('down')) this.downBuffer = DOWN_BUFFER;
      // pressed in a dodge, they come out when it ends; a throw also waits for a blow or a hit to pass
      const m = this.move, a = this.action, rest = m ? m.def.dur - m.t : 0;
      if (input.pressed('fire')) this.fireBuffer = Math.max(FIRE_BUFFER, rest + 0.1);
      if (input.pressed('grenade')) {
        this.grenadeBuffer = Math.max(FIRE_BUFFER, rest + 0.1, this.hurtT + 0.1, a && a.melee ? a.dur - a.t + 0.1 : 0);
        this.grenadeHeld = true;
      }
    } else this.jumpBuffer = this.dodgeBuffer = this.downBuffer = this.fireBuffer = this.grenadeBuffer = 0;

    if (!ctl || !input.down('grenade')) this.grenadeHeld = false;

    this.updateAim(dt, ctl);
    const n = Math.max(1, Math.ceil(dt / STEP - 0.05));
    for (let i = 0; i < n && this.state !== 'dead'; i++) this.step(dt / n, ctl);
    if (this.state !== 'dead' && ctl && !b.climbing) this.updateWeapons(dt);
    else if (!ctl || b.climbing) { this.cancelAction(); this.fireBuffer -= dt; this.grenadeBuffer -= dt; }
    this.animate(dt);
    this.cameraHint(ctl);
  }

  // cinematic control: pose/position supplied by the director
  updateScripted(dt) {
    const b = this.body;
    // place the root first so run-time IK (hands on props) solves against this frame's position
    if (this.scriptPos) { b.x = this.scriptPos.x; b.y = this.scriptPos.y; this.rig.root.position.copy(this.scriptPos); }
    this.move = this.action = null;
    this.rig.aimAngle = 0;
    let pose = this.scriptPose;
    if (this.settling && !b.onGround) { // control ended in mid-air: he drops first
      pose = this.over;
      for (const k in pose) pose[k] = 0;
      Poses.jump(pose, b.vy);
    }
    this.rig.update(dt, pose, this.scriptRate || 10, this.scriptYaw ?? null);
    this.rig.blob.position.y = 0.015;
    this.rig.root.visible = this.scriptVisible !== false;
    if (!this.scriptLaser) this.beam.visible = false;
    this.dots.visible = this.marker.visible = false;
    this.rig.show('grenade', false);
    this.rageT = this.focusT = 0;
    if (this.rageShown) this.game.renderer.rageLook = this.rageShown = Math.max(0, this.rageShown - dt * 2.5);
    this.worldNow = 1;
    this.cameraHint(false);
  }

  /**
   * For the endings, every frame before they set scriptPos: whatever he was doing when control was
   * taken, he comes down to the ground below him. Only the height changes, the script owns x.
   */
  settle(dt) {
    const b = this.body, W = this.game.world, x = b.x;
    b.climbing = this.crouching = false;
    b.vx = 0;
    if (W.fits(b.x, b.y, b.w, STAND)) b.h = STAND;
    const air = !b.onGround, ev = moveBody(W, b, dt);
    b.x = x;
    if (ev.landed && air) this.landed(ev.fallSpeed);
    this.settling = true;
  }

  updateRage(dt, ctl) {
    const g = this.game, b = this.body;
    if (ctl && input.pressed('rage')) {
      if (this.rage >= 1 && this.rageT <= 0) this.startRage();
      else if (this.rageT <= 0) sound.sfx('emptyClick', { volume: 0.5 });
    }
    if (this.rageT > 0) {
      this.rageT -= dt;
      this.rage = Math.max(0, this.rageT / RAGE_TIME);
      const beat = Math.floor(this.rageT / 0.62);
      if (beat !== this.rageBeat) { this.rageBeat = beat; sound.sfx('heartbeat', { volume: 0.6 }); }
      if (Math.abs(b.vx) > 3 || Math.abs(b.vy) > 4) this.trail(dt, 0.07);
      if (this.rageT <= 0) {
        this.rageT = this.rage = 0;
        sound.sfx('rageOff');
        input.rumble(0.3, 0.2, 120);
      }
    }
    this.focusT = Math.max(0, this.focusT - dt);
    const want = this.state === 'dead' ? 1 : this.rageT > 0 ? RAGE_WORLD : this.focusT > 0 ? lerp(0.38, 1, smoothstep(0.35 - this.focusT, 0, 0.35)) : 1;
    this.worldNow = Math.abs(want - this.worldNow) < 0.004 ? want : lerp(this.worldNow, want, damp(want < this.worldNow ? 24 : 9, dt));
    const look = this.rageT > 0 ? clamp(this.rageT * 2, 0, 1) : 0;
    const now = this.rageShown || 0;
    this.rageShown = Math.abs(look - now) < 0.004 ? look : lerp(now, look, damp(9, dt));
    if (this.rageShown !== now || look) g.renderer.rageLook = this.rageShown;
  }

  // Ghost images left behind at speed (drawn by the particle system when it can).
  trail(dt, every) {
    const b = this.body;
    this.trailT = (this.trailT || 0) - dt;
    if (this.trailT > 0) return;
    this.trailT = every;
    this.game.particles.afterimage?.(b.x, b.y, -0.1, this.facing);
  }

  // Tells the camera where he aims and how far hostile tiers reach, so it can make room.
  cameraHint(ctl) {
    const h = this.game.camRig.hint, b = this.body;
    if (!h) return;
    h.up = h.down = 0;
    h.manual = !!(ctl && this.manual && (this.manual.source !== 'mouse' || this.ranged));
    h.aimX = this.aim.x; h.aimY = ctl && (h.manual || this.aimHold > 0) ? this.aim.y : 0;
    if (!ctl) return;
    const half = this.game.camRig.visibleHalfWidth();
    for (const t of this.foes) {
      if (t.isProp || !t.body || !t.alive || Math.abs(t.body.x - b.x) > half) continue;
      const dy = t.body.y - b.y;
      if (dy > 1.6 && dy < 8) h.up = Math.max(h.up, dy);
      else if (dy < -1.6 && dy > -7) h.down = Math.max(h.down, -dy);
    }
  }

  // ------------------------------------------------------------- movement

  /** One movement step of at most 1/60 s. */
  step(dt, ctl) {
    const g = this.game, b = this.body, W = g.world;
    if (!(this.action && this.action.melee && !this.action.hitDone)) this.jumpBuffer -= dt; // a blow holds the jump back, it does not eat it
    this.dodgeBuffer -= dt; this.downBuffer -= dt;
    this.dodgeCool = Math.max(0, this.dodgeCool - dt);
    this.regrab = Math.max(0, this.regrab - dt);
    this.contactGrace = Math.max(0, this.contactGrace - dt);
    this.skidT = Math.max(0, this.skidT - dt);
    this.landT = Math.max(0, this.landT - dt);
    this.stompT = Math.max(0, this.stompT - dt);
    this.lift *= Math.exp(-20 * dt);

    const mx = ctl ? clamp(input.moveX, -1, 1) : 0;
    const mag = Math.abs(mx), ax = mag > 0.08 ? Math.sign(mx) : 0;
    const wantDown = ctl && input.down('down'), wantUp = ctl && input.down('up');

    if (b.climbing) { this.climb(dt, ctl, mx, wantUp, wantDown); return; }
    const tilting = this.cock > 0.16 && !this.manual; // up and down steer a grenade: they do nothing else meanwhile

    // ---- ladders: hold up near one (on foot or in the air), or press down on top of one
    if (ctl && !this.move && !this.finishing && this.hurtT <= 0 && !tilting) {
      const L = wantUp && this.regrab <= 0 ? W.ladderAt(b.x, b.y + 0.1, b.onGround ? 0.6 : 0.5) : null;
      if (L && b.y < L.y1 - 0.15 && b.vy < 10) { this.startClimb(L); return; }
      if (this.downBuffer > 0 && b.onGround && Math.abs(b.vx) < RUN * 0.8) {
        const D = W.ladderAt(b.x, b.y - 0.3, 0.55);
        if (D && D.y1 <= b.y + 0.2 && D.y0 < b.y - 0.5) { this.startClimb(D); b.y -= 0.35; return; }
      }
    }

    // ---- dodge: roll, slide or air dash
    if (this.dodgeBuffer > 0 && this.dodgeCool <= 0 && !this.move && !this.finishing && this.hurtT < 0.15) {
      if (!b.onGround && this.coyote <= 0) { if (this.airDashes > 0) this.startDodge('airDash', ax || this.facing); }
      else if (wantDown && Math.abs(b.vx) > 4.4) this.startDodge('slide', Math.sign(b.vx));
      else this.startDodge('roll', ax || this.facing);
    }
    if (this.downBuffer > 0 && b.onGround && !this.move && !this.action && !tilting && Math.abs(b.vx) > 5.4 && this.dodgeCool <= 0) this.startDodge('slide', Math.sign(b.vx));

    // ---- crouch / drop-through
    const roof = b.h < STAND - 0.01 && !W.fits(b.x, b.y, b.w, STAND); // no headroom to stand up in
    this.crouching = !this.move && b.onGround && ((wantDown && !tilting) || roof);
    let jump = this.jumpBuffer > 0;
    // "up" jumps too, joystick-style, but only on keys: on a stick it means the ladder, or aiming up
    if (ctl && input.device === 'keyboard' && input.pressed('up') && !this.nearLadder && !this.upSpent && !tilting) { this.jumpBuffer = JUMP_BUFFER; jump = true; this.upSpent = true; }
    if (!input.pressed('up')) this.upSpent = false;
    const over = jump && wantDown && !!W.hazardAt(b.x, W.groundAt(b.x, b.y - 0.1) + 0.05, 1.6, 0.5); // he will not let himself drop into metal
    if (jump && wantDown && !over && b.onGround && (!this.move || this.move.type === 'slide') && dropThrough(b)) {
      this.move = null; // pressing down at a run had started a slide
      this.crouching = false;
      this.jumpBuffer = this.coyote = 0;
      this.jumpCut = true;
      jump = false;
      sound.sfx('whoosh', { volume: 0.4 });
    }

    // ---- jumping (cancels a roll or slide, never a finisher or a blow that has not landed yet)
    if (b.onGround) { this.coyote = COYOTE; if (!this.move) this.airDashes = 1; } else this.coyote -= dt;
    const m = this.move, a = this.action;
    const free = !this.finishing && !(a && a.melee && !a.hitDone) && !(m && (m.type === 'airDash' || m.t < 0.1));
    if (jump && this.coyote > 0 && free && !roof) this.jump(ax);
    if (!this.jumpCut && b.vy > 0 && !(ctl && (input.down('jump') || (input.device === 'keyboard' && input.down('up'))))) {
      b.vy *= JUMP_CUT;
      this.jumpCut = true;
    }

    // ---- horizontal
    if (this.move) {
      this.stepDodge(dt);
      if (!this.move && b.onGround && !W.fits(b.x, b.y, b.w, STAND)) this.crouching = true; // came out of it under something low
    } else if (this.action && this.action.drive) this.action.drive(dt); // the attack moves him
    else if (this.hurtT <= 0) this.run(dt, mx, mag, ax, roof);
    if (ax && !this.move && !(this.action && this.action.lockFacing) && !this.aimsManually()) this.facing = ax;

    // ---- fall: a moment of hang at the top while jump is held, a heavier way down
    const o = this.moveOpts, dash = this.move && this.move.type === 'airDash';
    const held = !this.jumpCut && Math.abs(b.vy) < HANG_V;
    o.gravity = dash || (this.action && this.action.float) ? 0 : GRAVITY * (held ? HANG_G : b.vy < 0 ? FALL_G : 1);
    if (dash) b.vy = 0;
    b.h = this.move ? this.move.def.h : this.crouching ? DUCK : STAND;

    const air = !b.onGround, vx = b.vx;
    if (air && b.vy < -3 && ctl && !this.move) this.tryStomp(dt);
    const ev = moveBody(W, b, dt, o);
    if (ev.snap) this.lift -= ev.snap;
    if (ev.hitWall && Math.abs(vx) > 5 && this.move && this.move.type !== 'slide') this.move.stopped = true;
    if (ev.landed && air) this.landed(ev.fallSpeed);

    // hazards (molten metal, pits)
    const hz = W.hazardAt(b.x, b.y, b.w, b.h);
    if (hz && this.burned()) return;
    if (b.onGround && b.h === STAND && !hz && !W.hazardAt(b.x, b.y - 0.5, 2.6, 1)) { this.safeX = b.x; this.safeY = b.y; }
    if (hz || b.y < -12) { this.invuln = this.pill = 0; this.hit(999, { dir: -this.facing, hazard: true }); return; }

    // ---- footsteps
    const v = Math.abs(b.vx);
    if (b.onGround && v > 0.5 && !this.move && this.skidT <= 0) {
      const w = this.gaitW = smoothstep(v, 2.6, 4.2); // 0 walking .. 1 running
      const cycle = lerp(1 / 1.16, 1 / (3.0 * clamp(v / 6.5, 0.45, 1)), w); // strides per metre of each gait
      const back = Math.sign(b.vx) !== this.facing ? -1 : 1;
      this.runPhase += dt * v * cycle * TAU * back;
      const step = Math.floor(this.runPhase / Math.PI);
      if (step !== this.lastPhaseStep) {
        this.lastPhaseStep = step;
        this.footstep(w);
      }
    }
  }

  // Molten metal. A healthy Cobra is burned badly and thrown back to the last firm ground he stood
  // on; true if so. On the hardest setting, or without the health to pay for it, it kills.
  burned() {
    const g = this.game, b = this.body, dmg = this.pill > 0 ? 0 : BURN;
    if (g.difficulty.id === 'cobra' || this.safeX === undefined || this.hp <= dmg * g.difficulty.damage) return false;
    g.particles.embers(b.x, b.y + 0.3, 0.2, 16, 0.5);
    g.particles.glow(b.x, b.y + 0.5, 0.3, [5, 1.8, 0.3], 2.6, 0.3);
    g.particles.smoke(b.x, b.y + 0.6, 0.2, { size: 0.5, size1: 2.2, life: 1.4 });
    sound.sfx('steamHiss', { x: b.x });
    if (dmg) {
      this.invuln = 0;
      this.hit(dmg, { dir: Math.sign(this.safeX - b.x) || -this.facing, hazard: true });
    } else { // invincible: thrown back, not hurt
      this.cancelAction();
      this.move = null;
      this.hurtT = 0.3;
      g.camRig.shake(0.3);
    }
    this.spawnAt(this.safeX, this.safeY + 0.05);
    b.vy = 5;
    this.jumpCut = true;
    this.invuln = 1.6;
    g.particles.embers(b.x, b.y + 0.6, 0.2, 8, 0.3);
    if (g.ingrid?.state === 'following') g.ingrid.regroup(b.x, this.safeY);
    return true;
  }

  // Ground and air running, with an analog target speed.
  run(dt, mx, mag, ax, roof) {
    const b = this.body, g = this.game;
    let top = ax ? lerp(WALK, RUN, Math.pow(clamp((mag - 0.08) / 0.87, 0, 1), 1.3)) : 0;
    if (this.crouching) top = roof ? 2.4 : 0;
    if (this.landT > 0) top *= 0.4;
    if (this.cock > 0.16) top *= 0.75;
    const back = this.aimsManually() && ax && ax !== this.facing;
    if (back) top *= 0.86;
    const target = ax * top;
    let acc;
    if (b.onGround) {
      const over = ax && Math.sign(b.vx) === ax && Math.abs(b.vx) > top;
      acc = !ax || top === 0 ? FRICTION : over ? 24 : b.vx * ax < 0 ? ACC_TURN : ACC_START;
      if (Math.abs(b.vx) > 5.2 && this.skidT <= 0 && (!ax || b.vx * ax < 0) && !this.crouching && !this.action) { // heel in
        this.skidT = 0.24;
        this.skidDir = Math.sign(b.vx);
        g.particles.dashDust?.(b.x + this.skidDir * 0.3, b.y, this.skidDir);
        g.particles.dust(b.x + this.skidDir * 0.35, b.y, 0.05, 4);
        sound.sfx('slide', { x: b.x, volume: 0.28, pitch: 1.4 });
      }
      if (ax && this.skidT > 0 && ax === this.skidDir) this.skidT = 0;
    } else acc = ax ? (Math.sign(b.vx) === ax && Math.abs(b.vx) > top ? 7 : ACC_AIR) : DRAG_AIR;
    b.vx = approach(b.vx, target, acc * dt);
  }

  footstep(w) {
    const g = this.game, b = this.body;
    sound.sfx(g.def.metalFloor && b.y > 0.5 ? 'metalStep' : 'step', { x: b.x, volume: 0.28 + 0.2 * w });
    if (g.def.rain) g.particles.splash(b.x + this.facing * 0.2, b.y, 0.05, w > 0.5 ? 4 : 2);
    else if (g.def.dusty) g.particles.dust(b.x, b.y, 0, 1, [0.7, 0.6, 0.45]);
    else if (w > 0.8 && Math.random() < 0.5) g.particles.dust(b.x - Math.sign(b.vx) * 0.1, b.y, 0, 1);
  }

  jump(ax) {
    const g = this.game, b = this.body;
    const m = this.move;
    b.vy = JUMP_V;
    if (m) { // out of a roll or slide: keep the momentum
      b.vx = m.dir * clamp(Math.abs(b.vx), RUN, 9.2);
      this.move = null;
    }
    if (this.action && !this.action.throwing) this.cancelAction();
    b.onGround = false;
    this.coyote = this.jumpBuffer = this.landT = this.skidT = 0;
    this.jumpCut = false;
    this.crouching = false;
    sound.sfx('jump', { volume: 0.7 });
    g.particles.dust(b.x, b.y, 0, 4);
    if (g.def.rain) g.particles.splash(b.x, b.y, 0, 6);
    if (ax && !this.aimsManually()) this.facing = ax;
  }

  landed(speed) {
    const g = this.game, b = this.body;
    this.airDashes = 1;
    sound.sfx('land', { volume: Math.min(1, speed / 18) });
    g.particles.dust(b.x, b.y, 0, Math.min(10, Math.floor(speed / 3)));
    if (g.def.rain) g.particles.splash(b.x, b.y, 0, 10);
    this.rig.impulse('spineX', speed * 0.12);
    if (speed > 9) g.camRig.kick(0, -Math.min(0.16, speed * 0.006));
    if (speed > HARD_LANDING && !this.move) { // two tiers or more: it goes through him
      this.landT = 0.34;
      this.landLen = 0.34;
      b.vx *= 0.35;
      g.camRig.shake(0.3);
      g.particles.dashDust?.(b.x, b.y, 1);
      g.particles.dashDust?.(b.x, b.y, -1);
      input.rumble(0.7, 0.3, 140);
    } else if (speed > 13) input.rumble(0.2, 0.1, 50);
    if (this.action && this.action.type === 'dive') this.endDive(false);
  }

  startClimb(L) {
    const b = this.body;
    b.climbing = true;
    b.ladder = L;
    b.vx = b.vy = 0;
    b.h = STAND;
    b.onGround = false;
    this.downBuffer = 0;
    this.cancelAction();
    this.move = null;
    this.crouching = false;
    this.landT = this.skidT = 0;
    this.airDashes = 1;
    sound.sfx('ladder', { x: b.x, volume: 0.5 });
  }

  climb(dt, ctl, mx, wantUp, wantDown) {
    const g = this.game, b = this.body, L = b.ladder;
    let c = ctl && Math.abs(input.moveY) > 0.25 ? -input.moveY : 0;
    if (!c) c = (wantUp ? 1 : 0) - (wantDown ? 1 : 0);
    b.vx = 0;
    b.vy = c * (c > 0 ? 4.8 : 6);
    if (c) {
      this.runPhase += dt * 7.6 * Math.abs(c) * Math.sign(c);
      const s = Math.floor(this.runPhase / Math.PI);
      if (s !== this.lastPhaseStep) { this.lastPhaseStep = s; sound.sfx('ladder', { x: b.x, volume: 0.5 }); }
    }
    moveBody(g.world, b, dt);
    if (mx && Math.abs(mx) > 0.3) this.facing = Math.sign(mx);
    if (b.y >= L.y1) { b.y = L.y1; b.climbing = false; b.vy = 0; b.onGround = true; b.ground = { y: L.y1 }; this.regrab = 0.15; } else if (b.y <= L.y0 && (c < 0 || (Math.abs(mx) > 0.5 && !c))) { // stepping off at the foot
      b.y = L.y0; b.climbing = false; b.vy = 0;
      this.regrab = 0.2;
    } else if (this.jumpBuffer > 0) {
      b.climbing = false;
      b.vy = JUMP_V * 0.66;
      b.vx = mx * RUN * 0.8;
      this.jumpBuffer = 0;
      this.jumpCut = true;
      this.regrab = 0.35;
      sound.sfx('jump', { volume: 0.6 });
    } else if (this.dodgeBuffer > 0 && Math.abs(mx) > 0.3) {
      b.climbing = false;
      this.regrab = 0.35;
      this.startDodge('airDash', Math.sign(mx));
    }
  }

  // ------------------------------------------------------------- dodge

  startDodge(type, dir) {
    const g = this.game, b = this.body, def = DODGE[type];
    this.cancelAction();
    this.dodgeBuffer = this.downBuffer = 0;
    this.landT = this.skidT = 0;
    this.dodgeCool = this.dodgeLen = def.cool;
    this.facing = dir;
    this.move = { type, def, t: 0, dir, v: Math.max(9.2, Math.abs(b.vx) * 1.2), perfect: false, stopped: false, hitList: null };
    if (type === 'airDash') {
      this.airDashes--;
      b.vy = 0;
      this.jumpCut = true;
      sound.sfx('dodge', { x: b.x, pitch: 1.25 });
      g.particles.ring(b.x - dir * 0.3, b.y + 1, 0, [0.7, 0.9, 1.1], 1.8, 0.22);
    } else {
      sound.sfx(type === 'slide' ? 'slide' : 'dodge', { x: b.x });
      g.particles.dashDust?.(b.x, b.y, dir);
      g.particles.dust(b.x - dir * 0.2, b.y, 0.05, 6);
      if (type === 'slide') this.move.hitList = [];
    }
    input.rumble(0, 0.25, 40);
  }

  stepDodge(dt) {
    const m = this.move, b = this.body, g = this.game, d = m.def;
    m.t += dt;
    const k = Math.min(1, m.t / d.dur);
    this.contactGrace = 0.12;
    let v;
    if (m.type === 'roll') v = 10.5 * (1 - 0.55 * k * k);        // 3.6 m in all
    else if (m.type === 'airDash') v = 15 * (1 - 0.25 * k);
    else v = m.v * (1 - 0.42 * k * k);
    b.vx = m.stopped ? 0 : m.dir * v;
    if (b.onGround && m.type === 'slide') {
      if (Math.random() < dt * 40) g.particles.dust(b.x + m.dir * 0.2, b.y, 0.1, 1);
      this.slideHit(m);
    } else if (m.type === 'airDash') this.trail(dt, 0.045);
    if (k >= 1 || (m.type === 'slide' && !b.onGround && m.t > 0.2)) {
      this.move = null;
      if (m.type === 'airDash') b.vx = m.dir * RUN;
      else if (Math.abs(b.vx) > RUN) b.vx = m.dir * RUN;
    }
  }

  // Boots first into their shins: everyone in the way goes down.
  slideHit(m) {
    const g = this.game, b = this.body, dir = m.dir;
    const x0 = Math.min(b.x - dir * 0.2, b.x + dir * 0.95), x1 = Math.max(b.x - dir * 0.2, b.x + dir * 0.95);
    for (const t of this.foes) {
      if (!t.alive || t === g.ingrid || m.hitList.includes(t)) continue;
      const tb = t.bounds();
      if (tb.x1 < x0 || tb.x0 > x1 || tb.y1 < b.y || tb.y0 > b.y + 0.8) continue;
      m.hitList.push(t);
      this.strike(t, 28, { move: 'slide', push: 3, launch: 5.5, stun: 1, y: b.y + 0.4 });
      g.hitStop(0.04);
      g.camRig.shake(0.15);
      sound.sfx('kick', { x: b.x });
    }
  }

  // ------------------------------------------------------------- aim

  get armed() { return this.weapon === 'pistol' || this.weapon === 'smg'; }
  get ranged() { return this.weapon !== 'headbutt'; }

  // Is the player steering the aim by hand in a way that also turns the body?
  aimsManually() {
    return !!this.manual && !this.move && (this.ranged || this.cock > 0.16 || this.manual.source !== 'mouse');
  }

  updateAim(dt, ctl) {
    const g = this.game, b = this.body;
    this.manual = null;
    this.target = null;
    if (ctl && !b.climbing) {
      const R = g.renderer, s = g.camRig.toScreen(_v.set(b.x + this.chest.x, b.y + this.chest.y, 0), R.width, R.height);
      this.manual = input.aimVector(s.x, s.y);
    }
    let want = 0, rate = 14;
    const M = this.manual;
    if (M && this.aimsManually()) {
      const locked = this.action && this.action.lockFacing;
      if (!locked && M.x * this.facing < -0.07) { this.facing = -this.facing; this.aimAng = clamp(this.aimAng, -1, 1); }
      let ang = Math.atan2(M.y, M.x * this.facing);
      // sticks and thumbs get a little help onto a target they are nearly pointing at
      const help = M.source === 'mouse' ? 0 : settings.get('aimAssist') === 'full' ? 0.14 : settings.get('aimAssist') === 'light' ? 0.07 : 0;
      if (help) {
        const t = this.pickTarget(ang, help, help);
        if (t) { this.target = t; ang = lerp(ang, this.angleTo(t), 0.8); }
      }
      want = clamp(ang, -Math.PI / 2, Math.PI / 2);
      rate = 30;
    } else if (ctl && this.ranged) {
      // no hand on the aim: assist looks for a target ahead; up (or down) held widens the search,
      // and on sticks tilts the barrel by itself
      const mode = settings.get('aimAssist');
      const cone = mode === 'full' ? 0.7 : mode === 'light' ? 0.21 : 0;
      const up = input.down('up') && !b.climbing, down = input.down('down') && !b.onGround;
      const tilt = input.device === 'keyboard' ? 0 : up ? 0.85 : down ? -0.85 : 0;
      const lo = tilt - cone - (down && cone ? 0.5 : 0), hi = tilt + cone + (up && cone ? 0.5 : 0);
      if (cone) this.target = this.pickTarget(clamp(tilt, lo, hi), tilt - lo, hi - tilt);
      want = this.target ? this.angleTo(this.target) : tilt;
    }
    this.aimWant = want;
    this.aimAng = lerp(this.aimAng, want, damp(rate, dt));
    this.setAimVector();
  }

  setAimVector() {
    this.aim.x = Math.cos(this.aimAng) * this.facing;
    this.aim.y = Math.sin(this.aimAng);
    this.rig.aimAngle = this.aimAng;
  }

  // Angle (relative to facing) that puts the barrel's line through a target's chest.
  angleTo(t) {
    const b = this.body, tb = t.bounds();
    const x0 = b.x + this.chest.x, y0 = b.y + this.chest.y;
    let tx = (tb.x0 + tb.x1) / 2, ty = tb.y0 + (tb.y1 - tb.y0) * 0.68;
    if (this.weapon === 'knife' && t.body) { // lead a moving target
      const time = Math.hypot(tx - x0, ty - y0) / WEAPONS.knife.speed;
      tx += (t.body.vx || 0) * time * 0.8;
    }
    const dx = (tx - x0) * this.facing, dy = ty - y0, d = Math.max(0.4, Math.hypot(dx, dy));
    return Math.atan2(dy, dx) - (this.armed ? Math.asin(clamp((this.barrelOff || 0) / d, -0.5, 0.5)) : 0);
  }

  // Best target around relative angle `mid` (within lo below and hi above it): near, close to
  // the line, dangerous, in sight; the current one is kept unless another is clearly better.
  pickTarget(mid, lo, hi) {
    const g = this.game, b = this.body, W = g.world;
    const x0 = b.x + this.chest.x, y0 = b.y + this.chest.y;
    const range = Math.min(18, g.camRig.visibleHalfWidth() + 3);
    let best = null, bs = Infinity;
    for (const t of this.foes) {
      if (!t.alive || t.isProp || t === g.ingrid || (!t.isEnemy && t !== g.boss)) continue;
      const tb = t.bounds();
      const tx = (tb.x0 + tb.x1) / 2, ty = tb.y0 + (tb.y1 - tb.y0) * 0.68;
      const dx = (tx - x0) * this.facing, dy = ty - y0, d = Math.hypot(dx, dy);
      if (d > range || Math.abs(tx - g.camRig.focus.x) > g.camRig.visibleHalfWidth() + 0.5) continue;
      const ang = Math.atan2(dy, dx), off = ang - mid;
      if (off < -lo || off > hi) continue;
      const score = d * 0.07 + Math.abs(off) * 1.1 - (t.attack ? 0.35 : 0) - (t === this.lastTarget ? 0.25 : 0);
      if (score >= bs || W.blocked(x0, y0, tx, ty)) continue;
      bs = score;
      best = t;
    }
    this.lastTarget = best;
    return best;
  }

  // Is the current line of fire on somebody? (auto-fire)
  linedUp() {
    if (this.target && Math.abs(this.aimAng - this.aimWant) < 0.06) return true;
    if (!this.manual) return false;
    const b = this.body;
    const r = this.game.projectiles.aimCast(b.x + this.chest.x, b.y + this.chest.y, this.aim.x, this.aim.y, Math.min(17, this.game.camRig.visibleHalfWidth() + 2), this.foes);
    return !!r.target && !r.target.isProp && r.target !== this.game.ingrid;
  }

  // ------------------------------------------------------------- weapons

  cancelAction() {
    this.action = null;
    this.cock = -1;
    this.cocked = false;
    if (this.dots) this.dots.visible = this.marker.visible = false;
  }

  updateWeapons(dt) {
    const g = this.game;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.fireBuffer -= dt;
    this.grenadeBuffer -= dt;
    this.sinceShot += dt;
    this.chainT -= dt;
    this.shotDue = null;
    // weapon timer drains continuously (the Quackometer), except in Cold Blood
    if (this.ranged && this.rageT <= 0) {
      this.weaponTime -= dt / WEAPONS[this.weapon].duration;
      if (this.weaponTime <= 0) this.loseWeapon();
    }
    const a = this.action;
    if (a) {
      a.t += dt;
      a.run(a, dt);
      if (this.action === a && a.t >= a.dur) this.action = null;
    }
    if (this.finishing) return;
    this.updateGrenade(dt);
    if (this.cock >= 0) return;

    // ---- attack
    const W = WEAPONS[this.weapon], pressed = this.fireBuffer > 0, held = input.down('fire');
    const cur = this.action;
    const ready = !cur || (cur.melee && cur.hitDone && cur.t >= cur.dur * cur.def.cancel);
    if (!ready || this.hurtT > 0.12 || (this.move && (this.move.type !== 'slide' || !this.armed))) return;
    const auto = settings.get('autoFire');
    if (pressed || (auto && !this.ranged)) {
      const f = pressed && this.findFinish();
      if (f) { this.startFinisher(f); return; }
    }
    if (!this.ranged) {
      // holding the button keeps the chain going on the ground; in the air every kick is its own press
      const air = !this.body.onGround && this.coyote <= 0;
      if (air && this.stompT > 0) return; // still bouncing off the last one: the press waits its turn
      if (pressed || (!air && (held || (auto && this.meleeTarget(1.35))))) this.startMelee();
      return;
    }
    if (this.cooldown > 0) return;
    const fire = pressed || (held && this.sinceShot >= (W.auto ? W.cooldown : W.hold)) || (auto && this.sinceShot >= (W.hold || W.cooldown) && this.linedUp());
    if (!fire) return;
    // a shot the game aims or fires by itself never hits Ingrid; one the player points himself can
    this.spares = !(pressed || held) || (this.target && !this.manual) ? g.ingrid : null;
    // someone is right in his face: hit him with what is in the hand
    if (pressed && !this.move) {
      const t = this.meleeTarget(0.95);
      if (t && (!this.manual || this.manual.x * this.facing > 0.3)) { this.startStrike(t); return; }
    }
    this.fireBuffer = 0;
    this.sinceShot = 0;
    this.cooldown = W.cooldown;
    if (this.target) { this.aimAng = this.angleTo(this.target); this.setAimVector(); }
    else if (this.manual && this.aimsManually()) { this.aimAng = this.aimWant; this.setAimVector(); }
    if (this.weapon === 'knife') {
      this.action = { type: 'throw', throwing: true, t: 0, dur: 0.28, lockFacing: true, released: false, run: (s) => { if (!s.released && s.t >= s.dur * 0.42) { s.released = true; this.releaseKnife(); } } };
      this.cooldown = 0;
      sound.sfx('knifeThrow');
    } else this.shotDue = W; // fired after the pose, from the barrel
  }

  loseWeapon() {
    this.weapon = 'headbutt';
    this.weaponTime = 0;
    sound.sfx('quack');
    this.game.hud.toast('QUACK! Weapon worn out');
    this.game.particles.sparkle(this.body.x, this.body.y + 1.5, 0.2, [3, 3, 0.5]);
  }

  wear(x) { if (this.rageT <= 0) this.weaponTime -= x; }

  // The rig has just been posed: the shot leaves through the barrel on screen, along the aim.
  shoot(W) {
    const g = this.game, b = this.body;
    const big = this.weapon === 'pistol';
    this.aimHold = 0.9;
    this.recoil = big ? 1 : 0.7;
    this.wear(W.drain);
    const m = this.muzzleWP;
    this.rig.items[this.weapon].userData.muzzle.getWorldPosition(m);
    const ang = Math.atan2(this.aim.y, this.aim.x) + (W.spread || 0) * (Math.random() * 2 - 1);
    const dx = Math.cos(ang), dy = Math.sin(ang);
    g.projectiles.spawn({ kind: 'bullet', owner: 'player', x: m.x, y: m.y, z: m.z, vx: dx * W.speed, vy: dy * W.speed, dmg: W.dmg * this.dmgScale, fromX: b.x + this.chest.x, fromY: b.y + this.chest.y, ignore: this.spares });
    g.projectiles.muzzle(m.x, m.y, m.z, dx, dy, big ? 1.05 : 0.72, b);
    if (big) g.particles.smoke(m.x + dx * 0.15, m.y + dy * 0.15, m.z, { vx: dx * 1.2, vy: 0.5 + dy, size: 0.14, size1: 0.8, life: 0.6, color: [0.6, 0.58, 0.56, 0.22] });
    g.particles.shell(m.x - dx * 0.25, m.y - dy * 0.25 + 0.04, m.z, this.facing);
    g.lights.flash(m.x + dx * 0.7, m.y + dy * 0.7, 1.1, '#ffb35a', big ? 70 : 45, 9, 0.06); // ahead of the barrel: his face must not white out
    sound.sfx(big ? 'pistol' : 'mg', { x: b.x });
    g.camRig.shake(big ? 0.1 : 0.04);
    g.camRig.kick(-dx * (big ? 0.07 : 0.03), -dy * (big ? 0.07 : 0.03));
    input.rumble(big ? 0.45 : 0.15, big ? 0.3 : 0.25, big ? 60 : 30);
    this.rig.impulse('chestX', -1.2);
  }

  releaseKnife() {
    const g = this.game, b = this.body, W = WEAPONS.knife;
    this.wear(W.drain);
    if (this.target?.alive) { this.aimAng = this.angleTo(this.target); this.setAimVector(); }
    const x0 = b.x + this.chest.x, y0 = b.y + this.chest.y + 0.1;
    g.projectiles.spawn({ kind: 'knife', owner: 'player', x: x0 + this.aim.x * 0.6, y: y0 + this.aim.y * 0.6, vx: this.aim.x * W.speed, vy: this.aim.y * W.speed, dmg: W.dmg * this.dmgScale, radius: 0.12, fromX: x0, fromY: y0, ignore: this.spares });
    input.rumble(0.1, 0.25, 40);
    if (this.weaponTime <= 0) this.loseWeapon();
  }

  // ---- grenades: a tap lobs the usual arc, holding the button previews and steers it. A button
  // still held after a dodge, a blow or a hit starts (or resumes) the throw then.
  updateGrenade(dt) {
    if (this.cock < 0) {
      const a = this.action;
      if ((this.grenadeBuffer <= 0 && !this.grenadeHeld) || this.move || this.hurtT > 0) return;
      if (a && !(a.melee && a.hitDone && a.t >= a.dur * a.def.cancel)) return;
      this.grenadeBuffer = 0;
      if (this.grenades <= 0) { this.grenadeHeld = false; sound.sfx('emptyClick'); return; }
      this.action = null;
      this.cock = 0;
    }
    if (this.move || this.hurtT > 0) { this.cancelAction(); return; }
    const holding = input.down('grenade');
    this.cock += dt;
    const aimed = this.cock > 0.16;
    if (aimed && holding) {
      if (!this.cocked) { this.cocked = true; sound.sfx('grenadeAim', { volume: 0.6 }); }
      this.lob(true);
      this.showArc();
      return;
    }
    this.cocked = false;
    if (holding) return;
    if (!aimed && this.manual && Math.abs(this.manual.x) > 0.25) this.facing = Math.sign(this.manual.x);
    this.lob(aimed);
    this.cock = -1;
    this.dots.visible = this.marker.visible = false;
    this.grenades--;
    this.action = { type: 'throw', throwing: true, grenade: true, t: 0, dur: 0.4, lockFacing: true, released: false, run: (s) => { if (!s.released && s.t >= s.dur * 0.42) { s.released = true; this.releaseGrenade(); } } };
    sound.sfx('grenadeThrow');
  }

  // Launch point and velocity of a throw into this.arc.
  lob(aimed) {
    const b = this.body, f = this.facing, A = this.arc || (this.arc = { ox: 0, oy: 0, vx: 0, vy: 0 });
    A.ox = f * 0.5; A.oy = 1.7;
    if (!aimed) { A.vx = f * 9 + b.vx * 0.5; A.vy = 7.5; return; }
    let ang;
    const T = this.throwAim;
    if (this.manual) { T.x = this.manual.x; T.y = this.manual.y; T.t = this.time; }
    // a stick often springs back a moment before the trigger is let go
    if (this.time - T.t < 0.15) ang = Math.atan2(T.y, T.x * f);
    else { // no aim device: up and down tilt the throw
      const y = clamp(-input.moveY, -1, 1);
      this.tilt = clamp((this.cock < 0.2 ? 0.62 : this.tilt ?? 0.62) + y * this.stepDt * 1.6, -0.6, 1.45);
      ang = this.tilt;
    }
    A.vx = Math.cos(ang) * f * THROW_V;
    A.vy = Math.sin(ang) * THROW_V;
  }

  releaseGrenade() {
    const b = this.body, A = this.arc;
    this.game.projectiles.spawn({ kind: 'grenade', owner: 'player', x: b.x + A.ox, y: b.y + A.oy, vx: A.vx, vy: A.vy, fuse: FUSE });
    input.rumble(0.15, 0.2, 50);
  }

  // Flies the grenade ahead of time, exactly as Projectiles will.
  showArc() {
    const W = this.game.world, b = this.body, A = this.arc, arr = this.dots.instanceMatrix.array;
    let x = b.x + A.ox, y = b.y + A.oy, vx = A.vx, vy = A.vy, n = 0, t = 0;
    const h = 1 / 60;
    const flow = (this.time * 5) % 1; // the dots march along the arc
    let landed = false, next = flow * 0.05;
    while (t < FUSE && n < DOTS) {
      const px = x, py = y;
      vy -= GRENADE_G * h; x += vx * h; y += vy * h; t += h;
      const gy = W.groundAt(x, Math.max(y, py) + 0.05);
      if (y - 0.15 < gy && vy < 0 && gy > -50) { y = gy; landed = true; break; }
      const c = W.cast(px, py, x, y);
      if (c && c.nx) { x = c.x + c.nx * 0.15; y = c.y; vx *= -0.4; }
      if (t >= next) {
        const s = 1 - 0.55 * (t / FUSE), i = n * 16;
        _m.makeScale(s, s, 1).setPosition(x, y, 0.12);
        for (let j = 0; j < 16; j++) arr[i + j] = _m.elements[j];
        n++;
        next += 0.05;
      }
    }
    this.dots.count = n;
    this.dots.instanceMatrix.needsUpdate = true;
    this.dots.visible = n > 0;
    this.marker.position.set(x, y + (landed ? 0.06 : 0), 0.15);
    this.marker.scale.setScalar(1 + 0.08 * Math.sin(this.time * 9));
    this.marker.visible = true;
  }

  // ------------------------------------------------------------- melee

  // Reach of a blow in front of him.
  meleeBox(d) {
    const b = this.body, f = this.facing, x = this.box, low = this.crouching ? 0.6 : 1;
    x.x0 = Math.min(b.x - f * 0.1, b.x + f * d.reach); x.x1 = Math.max(b.x - f * 0.1, b.x + f * d.reach);
    x.y0 = b.y + d.y0 * low; x.y1 = b.y + d.y1 * low;
    return x;
  }

  // Distance from his centre to the near side of a target ahead (dir), or -1 if it is not there.
  gapTo(t, dir, max) {
    const b = this.body, tb = t.bounds();
    if (tb.y1 < b.y + 0.3 || tb.y0 > b.y + 2) return -1;
    if ((dir > 0 ? tb.x1 - b.x : b.x - tb.x0) < 0.1) return -1;
    const gap = Math.max(0, dir > 0 ? tb.x0 - b.x : b.x - tb.x1);
    return gap <= max ? gap : -1;
  }

  // Nearest foe within `max` ahead.
  meleeTarget(max, dir = this.facing) {
    let best = null, bd = Infinity;
    for (const t of this.foes) {
      if (!t.alive || t.isProp || t === this.game.ingrid) continue;
      const d = this.gapTo(t, dir, max);
      if (d >= 0 && d < bd) { bd = d; best = t; }
    }
    return best;
  }

  findFinish() {
    const b = this.body;
    if (!b.onGround) return null;
    let best = null, bd = FINISH.reach;
    for (const t of this.foes) {
      if (!t.alive || !t.canFinish || t.isProp || !t.body) continue;
      const d = Math.abs(t.body.x - b.x) + (Math.sign(t.body.x - b.x) === this.facing ? 0 : 0.9);
      if (d < bd && Math.abs(t.body.y - b.y) < 0.9 && !this.game.world.blocked(b.x, b.y + 0.6, t.body.x, t.body.y + 0.6)) { bd = d; best = t; }
    }
    return best;
  }

  // Lands one blow: damage, impact effects, bookkeeping.
  strike(t, dmg, o) {
    const g = this.game, b = this.body, dir = o.dir || this.facing;
    const tb = t.bounds();
    const x = clamp(b.x + dir * 0.75, tb.x0, tb.x1), y = clamp(o.y ?? b.y + 1.5, tb.y0 + 0.1, tb.y1);
    t.hit(dmg * this.dmgScale, { x, y, dir, kind: o.kind || 'melee', move: o.move, owner: 'player', push: o.push, launch: o.launch, stun: o.stun });
    this.dealt(t, dmg, 'melee', !t.alive);
    if (g.particles.impact) g.particles.impact(x, y, 0.2, dir, o.move === 'kick' ? 0.5 : o.kind === 'stomp' ? -1 : 0.1, 'melee');
    else g.particles.sparks(x, y, 0.15, 5, dir, C_WHITE);
  }

  startMelee() {
    const b = this.body;
    this.fireBuffer = 0;
    this.landT = this.skidT = 0;
    // face the way the player is pointing, or whoever is close behind if nobody is in front
    const M = this.manual;
    if (M && Math.abs(M.x) > 0.25) this.facing = Math.sign(M.x);
    else if (Math.abs(input.moveX) > 0.3) this.facing = Math.sign(input.moveX);
    else if (settings.get('aimAssist') !== 'off' && !this.meleeTarget(1.7) && this.meleeTarget(1.4, -this.facing)) this.facing = -this.facing;
    if (!b.onGround && this.coyote <= 0) {
      // rising into someone: headbutt him from below; otherwise come down on them boot first
      if (!(b.vy > 1 && this.meleeTarget(1.5))) { this.startDive(); return; }
    }
    const at = this.chainT > 0 ? this.chainAt : 0;
    const name = b.onGround && !this.crouching ? CHAIN[at] : 'headbutt';
    this.swing(name);
    this.chainAt = (at + 1) % CHAIN.length;
    this.chainT = MELEE[name].dur + CHAIN_WINDOW;
  }

  startStrike(t) {
    this.fireBuffer = 0;
    this.swing('strike', t);
    this.cooldown = 0.1;
    if (this.weapon === 'knife') this.action.dmg = 70;
  }

  // Starts one of the MELEE moves, stepping in to the distance it hits best from.
  swing(name, target = null) {
    const g = this.game, b = this.body, d = MELEE[name], dir = this.facing;
    const t = target || this.meleeTarget(d.stand + 0.9);
    const hitT = d.dur * d.hit;
    let go = 0.22 + Math.min(0.3, Math.abs(b.vx) * 0.05);
    if (t) go = clamp(this.gapTo(t, dir, 9) - d.stand, 0, 0.9);
    const a = this.action = {
      type: name, melee: true, def: d, t: 0, dur: d.dur, dmg: d.dmg, hitDone: false, parried: false, lockFacing: true, dir,
      drive: (dt) => {
        if (!b.onGround) { b.vx = approach(b.vx, 0, 6 * dt); return; }
        const k = a.t / a.dur;
        const edge = !isFinite(g.world.groundAt(b.x + dir * 0.45, b.y + 0.1)) || g.world.groundAt(b.x + dir * 0.45, b.y + 0.1) < b.y - 0.6;
        if (k < d.hit && !edge) b.vx = dir * go / hitT;
        else if (k > d.cancel && Math.abs(input.moveX) > 0.3) this.run(dt, input.moveX, Math.abs(input.moveX), Math.sign(input.moveX), false);
        else b.vx = approach(b.vx, 0, 60 * dt);
      },
      run: () => {
        this.contactGrace = 0.15;
        const k = a.t / a.dur;
        if (!a.parried && k > d.hit * 0.45 && k < d.hit * 1.5) this.tryParry(a);
        if (!a.hitDone && k >= d.hit) { a.hitDone = true; this.meleeHit(a); }
        if (k >= 0.95 && this.action === a) this.action = null;
      },
    };
    sound.sfx('whoosh', { volume: name === 'kick' ? 0.65 : 0.5, pitch: { headbutt: 0.8, elbow: 1.1, kick: 0.7, strike: 1.2 }[name] });
  }

  tryParry(a) {
    const g = this.game, n = g.projectiles.parry(this.meleeBox(a.def), a.dir);
    if (!n) return;
    a.parried = true;
    sound.sfx('parry', { x: this.body.x });
    g.style?.add('parry', 50);
    this.addRage(0.08);
    this.invuln = Math.max(this.invuln, 0.15);
    g.hitStop(0.06);
    g.camRig.shake(0.18);
    input.rumble(0.4, 0.7, 80);
  }

  meleeHit(a) {
    const g = this.game, b = this.body, d = a.def, dir = a.dir;
    const box = this.meleeBox(d);
    const y = a.type === 'kick' ? b.y + 1.25 : b.y + 1.55;
    if (a.type === 'kick') g.particles.slash?.(b.x + dir * 0.7, b.y + 1.2, 0.3, dir, { angle: 0.15, size: 1.9, color: [0.8, 0.95, 1.2] });
    // nearest first, so a crowd shares the blow sensibly; a fuel drum is only struck when it is
    // the drum he means, not because it stands beside the man he hits
    let hits = 0, man = false;
    const seen = this.seen || (this.seen = []);
    seen.length = 0;
    for (const t of this.foes) {
      if (!t.alive || t === g.ingrid) continue;
      const tb = t.bounds();
      if (tb.x1 < box.x0 || tb.x0 > box.x1 || tb.y1 < box.y0 || tb.y0 > box.y1) continue;
      seen.push(t);
      if (!t.isProp) man = true;
    }
    seen.sort((p, q) => Math.abs((p.bounds().x0 + p.bounds().x1) / 2 - b.x) - Math.abs((q.bounds().x0 + q.bounds().x1) / 2 - b.x));
    for (const t of seen) {
      if (hits >= d.max) break;
      if (man && t.kind === 'drum') continue;
      this.strike(t, a.dmg, { dir, y, move: a.type === 'strike' ? 'elbow' : a.type, push: d.push, launch: d.launch, stun: d.stun });
      hits++;
    }
    if (!hits) return;
    sound.sfx(d.sfx, { x: b.x });
    g.hitStop(d.stop);
    g.camRig.shake(d.shake);
    g.camRig.kick(dir * d.kick, a.type === 'kick' ? 0.06 : -0.03);
    if (a.type === 'kick') { g.renderer.punch?.(0.2); input.rumble(0.8, 0.5, 120); }
  }

  // ---- jump attacks
  startDive() {
    const b = this.body, dir = this.facing;
    const a = this.action = {
      type: 'dive', dive: true, t: 0, dur: 1.2, lockFacing: true, float: true, dir,
      drive: () => { // a short gather, then boot first at 45 degrees
        if (a.t < 0.07) { b.vx = dir * 3; b.vy = Math.max(b.vy * 0.5, 0); } else { b.vx = dir * 11; b.vy = -12.5; }
      },
      run: () => {
        this.contactGrace = 0.15;
        if (a.t < 0.05) return;
        const g = this.game;
        const x0 = Math.min(b.x - dir * 0.2, b.x + dir * 1.05), x1 = Math.max(b.x - dir * 0.2, b.x + dir * 1.05);
        for (const t of this.foes) {
          if (!t.alive || t === g.ingrid) continue;
          const tb = t.bounds();
          if (tb.x1 < x0 || tb.x0 > x1 || tb.y1 < b.y - 0.35 || tb.y0 > b.y + 1.2) continue;
          this.strike(t, 60, { dir, move: 'dive', push: 8, launch: 3.5, stun: 0.7, y: b.y + 0.3 });
          sound.sfx('kick', { x: b.x });
          g.hitStop(0.08);
          g.camRig.shake(0.28);
          g.camRig.kick(dir * 0.2, -0.16);
          input.rumble(0.7, 0.4, 100);
          this.endDive(true);
          break;
        }
      },
    };
    this.jumpCut = true;
    sound.sfx('whoosh', { volume: 0.6, pitch: 0.75 });
  }

  endDive(bounce) {
    const b = this.body, a = this.action;
    this.action = null;
    if (!bounce) { // met the floor instead: skid out of it
      b.vx = a.dir * 5;
      this.skidT = 0.2;
      this.skidDir = a.dir;
      this.game.particles.dashDust?.(b.x, b.y, a.dir);
      return;
    }
    b.vy = 11;
    b.vx = a.dir * 2.5;
    this.bounced();
  }

  bounced() {
    this.airDashes = 1;
    this.jumpCut = true;
    this.coyote = 0;
    this.stompT = 0.3;
    this.contactGrace = 0.35;
    this.game.particles.ring(this.body.x, this.body.y, 0.1, [1.4, 1.3, 1.1], 1.8, 0.2);
  }

  // Falling onto a head: both boots, and off again.
  tryStomp(dt) {
    const g = this.game, b = this.body;
    if (this.action && this.action.dive) return;
    for (const t of this.foes) {
      if (!t.alive || t === g.ingrid || (t.isProp && !t.body)) continue;
      const tb = t.bounds(), top = tb.y1;
      if (b.x + 0.36 < tb.x0 || b.x - 0.36 > tb.x1) continue;
      if (b.y < top - 0.5 || b.y + b.vy * dt > top) continue;
      b.y = Math.max(b.y, top - 0.1);
      this.strike(t, 45, { kind: 'stomp', move: undefined, push: 1.5, launch: 0, stun: 0.9, y: top });
      b.vy = input.down('jump') ? 14.5 : 12.5;
      this.bounced();
      sound.sfx('stomp', { x: b.x });
      g.hitStop(0.06);
      g.camRig.shake(0.2);
      g.camRig.kick(0, -0.16);
      input.rumble(0.6, 0.4, 90);
      return;
    }
  }

  // ---- finisher: one held, helpless second, then it is over
  startFinisher(t) {
    const g = this.game, b = this.body;
    this.fireBuffer = 0;
    this.facing = Math.sign(t.body.x - b.x) || this.facing;
    const dir = this.facing, x0 = t.body.x, go = Math.max(0, Math.abs(x0 - b.x) - 0.9); // steps in to grab him
    this.landT = this.skidT = 0;
    const a = this.action = {
      type: 'finisher', t: 0, dur: FINISH.dur, lockFacing: true, dir, hitDone: false,
      drive: (dt) => {
        if (a.t < 0.15 && g.world.groundAt(b.x + dir * 0.45, b.y + 0.1) > b.y - 0.6 && !g.world.hazardAt(b.x + dir * 0.45, b.y - 0.3, 0.5, 0.5)) b.vx = dir * go / 0.15;
        else b.vx = approach(b.vx, 0, 80 * dt);
      },
      run: () => {
        const k = a.t / a.dur;
        this.contactGrace = 0.3;
        if (!a.hitDone && t.alive) { // hold him still at arm's length
          t.stun = Math.max(t.stun || 0, 0.4);
          t.attack = null;
          if (t.stateT > 0.2) t.stateT = 0.2; // he does not get to recover meanwhile
          t.facing = -dir;
          t.body.vx = 0;
          t.body.x = lerp(x0, b.x + dir * 0.7, smoothstep(k, 0, 0.24));
        }
        if (!a.hitDone && k >= FINISH.hit) {
          a.hitDone = true;
          const boss = t === g.boss;
          const hx = t.body.x, hy = b.y + 1.55;
          t.hit(boss ? 120 : 999, { x: hx, y: hy, dir, kind: 'finisher', move: 'finisher', owner: 'player', push: 11, launch: 7.5, stun: 1.2 });
          this.dealt(t, 100, 'melee', false);
          this.addRage(0.2);
          this.hp = Math.min(this.maxHp, this.hp + FINISH.heal);
          sound.sfx('finisher', { x: b.x });
          sound.sfx('headbutt', { x: b.x });
          g.slowMo(0.34, 0.28);
          g.hitStop(0.1);
          g.camRig.shake(0.5);
          g.camRig.kick(dir * 0.45, 0.05);
          g.renderer.punch?.(0.45);
          g.renderer.doFlash('#ffffff', 0.1, 9);
          g.particles.bloodSpray?.(hx, hy, dir, 0.3);
          if (g.particles.impact) g.particles.impact(hx, hy, 0.2, dir, 0.2, 'finisher');
          else {
            g.particles.ring(hx, hy, 0.2, [2.4, 2.2, 2], 3, 0.3);
            g.particles.sparks(hx, hy, 0.2, 14, dir, C_WHITE);
          }
          input.rumble(1, 0.8, 260);
        }
        if (k >= 0.97) { this.invuln = Math.max(this.invuln, 0.35); this.action = null; }
      },
    };
    g.camRig.pulse(0.2, FINISH.dur + 0.5);
    sound.sfx('whoosh', { volume: 0.5, pitch: 0.7 });
  }

  // ------------------------------------------------------------- anim

  // Walk, run or backpedal, blended by speed.
  poseGait(p, v) {
    const w = smoothstep(v, 2.6, 4.2), b = this.body;
    if (w > 0.001) Poses.run(p, this.runPhase, clamp(v / 6.5, 0.45, 1));
    if (w < 0.999) {
      const q = this.gait;
      for (const k in q) q[k] = 0;
      Poses.walk(q, this.runPhase, clamp(v / 1.2, 0.35, 1));
      for (const k in p) p[k] = lerp(q[k], p[k], w);
      p.gripL = p.gripR = 0;
    }
    if (Math.sign(b.vx) !== this.facing) { p.spineX *= -0.2; p.hipsX *= -0.5; p.neckX *= 0.3; } // backing up: upright, weight on the heels
  }

  animate(dt) {
    const b = this.body, r = this.rig, p = this.tmp, f = this.facing;
    for (const k in p) p[k] = 0;
    let rate = 14, yaw = null, turn = 0, exact = false;
    r.setFacing(f);
    const armed = this.armed, dead = this.state === 'dead';
    const a = this.action, m = this.move, v = Math.abs(b.vx);
    const nade = this.cock > 0.1 || (a && a.grenade);
    r.show('pistol', this.weapon === 'pistol' && !nade);
    r.show('smg', this.weapon === 'smg' && !nade);
    r.show('knife', this.weapon === 'knife' && !nade && !(a && a.type === 'throw' && a.released));
    r.show('grenade', !!(nade && !(a && a.released)));

    // on every frame, not just while he stands, so that a run or a jump can end in the stance
    const near = !dead && !this.ranged && !!(this.meleeTarget(5) || this.meleeTarget(5, -f));
    const set = near || (this.ranged && (this.weapon === 'smg' || this.target || this.aimHold > 0 || this.aimsManually()));
    this.brace = lerp(this.brace, set ? 1 : 0, damp(set ? 12 : 3, dt));

    // ---- whole-body moves
    if (dead) {
      Poses.dead(p, Math.min(1, this.deadT * 2.2), -1);
      rate = 10;
    } else if (b.climbing) {
      Poses.climb(p, this.runPhase);
      yaw = Math.PI;
      rate = 16;
    } else if (m) {
      Moves[m.type](p, Math.min(1, m.t / m.def.dur), f);
      rate = 40;
      exact = m.type === 'roll';
    } else if (a && a.type === 'finisher') {
      Moves.finisher(p, Math.min(1, a.t / a.dur), f);
      rate = 34;
    } else if (a && a.type === 'kick') {
      turn = Moves.spinKick(p, Math.min(1, a.t / a.dur), f);
      rate = 45;
    } else if (a && (a.type === 'elbow' || (a.type === 'strike' && b.onGround && !this.crouching))) {
      Moves.elbow(p, Math.min(1, a.t / a.dur), f);
      rate = 38;
    } else if (a && a.type === 'dive') {
      Moves.diveKick(p, Math.min(1, a.t / 0.2), f);
      rate = 34;
    } else if (this.stompT > 0 && !b.onGround) {
      Moves.stomp(p, 1 - this.stompT / 0.3, f);
      rate = 30;
    } else if (!b.onGround) {
      Poses.jump(p, b.vy);
      rate = 12;
    } else if (this.landT > 0) {
      const k = 1 - this.landT / this.landLen;
      Moves.land(p, k, f);
      Poses.braced(p, f, this.brace * smoothstep(k, 0.3, 1));
      rate = 34;
    } else if (this.crouching) {
      Poses.crouch(p, this.time);
      if (v > 0.4) { p.thLX -= 0.25 * Math.sin(this.runPhase); p.thRX += 0.25 * Math.sin(this.runPhase); }
      rate = 20;
    } else if (this.skidT > 0 && this.skidDir === f) {
      const k = 1 - this.skidT / 0.24;
      Moves.skid(p, k, f);
      Poses.braced(p, f, this.brace * smoothstep(k, 0.45, 1)); // comes to rest in the stance, not with his feet together
      rate = 30;
    } else if (v > 0.35) {
      this.poseGait(p, v);
      if (this.skidT > 0) { p.spineX += 0.22; p.hipsX += 0.1; } // turned round, still sliding: lean into it
      rate = 20;
    } else {
      Poses.idle(p, this.time, armed ? 1 : 0);
      this.stance(p, dt, near);
    }

    // ---- upper body on top of it
    if (!dead && !b.climbing) {
      const q = this.over;
      const shot = !!this.shotDue;
      if (a && a.type === 'headbutt') {
        copyPose(q, p);
        Poses.headbutt(q, Math.min(1, a.t / a.dur));
        layerUpper(p, q, 1);
        p.spineX = q.spineX * (this.crouching ? 0.6 : 1) + (this.crouching ? 0.4 : 0);
        if (b.onGround && !this.crouching) p.hipsPZ += 0.12 * Math.sin(Math.min(1, a.t / a.dur) * Math.PI); // weight goes with it
        rate = 34;
      } else if (a && a.type === 'strike' && (!b.onGround || this.crouching)) {
        copyPose(q, p);
        Poses.punch(q, Math.min(1, a.t / a.dur), f);
        layerUpper(p, q, 1);
        rate = 34;
      } else if (a && a.type === 'throw') {
        copyPose(q, p);
        Poses.throwArm(q, f, Math.min(1, a.t / a.dur));
        layerUpper(p, q, 1);
        p.chestX -= this.aimAng * 0.35;
        rate = 34;
      } else if (this.cock > 0.1) {
        copyPose(q, p);
        Moves.cockThrow(q, 1, f);
        layerUpper(p, q, 1);
        rate = 24;
      } else if (armed && (!m || m.type === 'slide') && !a && (shot || this.weapon === 'smg' || this.aimHold > 0 || this.target || this.aimsManually() || v > 0.4 || this.crouching)) {
        copyPose(q, p);
        // the frame a shot leaves on is drawn on target; the kick follows
        const kick = shot ? 0 : this.recoil;
        if (this.weapon === 'smg') Poses.aimSMG(q, f, kick);
        else Poses.aimPistol(q, f, kick);
        layerUpper(p, q, 1);
        if (this.crouching) p.spineX = 0.15;
        Moves.aimLean(p, this.aimAng);
        rate = Math.max(rate, 24);
      }
      if (this.hurtT > 0) Poses.hurt(p, 1 - this.hurtT / 0.3);
      if (shot) r.pose.aimR = r.prevTarget.aimR = r.pose.ikL = r.prevTarget.ikL = r.pose.aimPitch = 1;
      if (shot) r.pose.aimPitch = r.prevTarget.aimPitch = 0;
    }

    // ---- turning: a spin is laid on exactly; otherwise unwind what is left of one
    const base = f * YAW;
    if (turn) { yaw = r.yaw = base + turn; } else if (Math.abs(r.yaw - base) > Math.PI) r.yaw = base + Math.atan2(Math.sin(r.yaw - base), Math.cos(r.yaw - base));
    if (exact) { // a full forward turn in a third of a second is beyond the pose follower
      for (const k of ROLL_KEYS) r.pose[k] = r.prevTarget[k] = p[k];
      this.rolled = true;
    } else if (this.rolled) { // take the finished turn off again
      this.rolled = false;
      const n = Math.round(r.pose.hipsX / TAU) * TAU;
      r.pose.hipsX -= n; r.prevTarget.hipsX -= n;
    }

    // the root goes first: aim IK and the muzzle must use this frame's position
    r.root.position.set(b.x, b.y + this.lift, this.z);
    r.update(dt, p, rate, yaw);
    this.readRig(p.aimR > 0.5 && this.recoil < 0.05);

    // contact shadow follows the ground below
    const gy = this.game.world.groundAt(b.x, b.y + 0.05);
    const hgt = isFinite(gy) ? b.y + this.lift - gy : 10;
    r.blob.position.y = -hgt + 0.015;
    r.blob.material.opacity = 0.55 * Math.max(0, 1 - hgt / 5);
    r.blob.visible = hgt < 5;

    // invulnerability flicker (never during a dodge, which must stay readable)
    const flick = this.invuln > 0 && !dead && !m && !a && Math.floor(this.time * 20) % 2 === 0;
    r.root.visible = !flick || this.invuln > 1.05;
    if (r.matchTip) r.matchTip.material.emissiveIntensity = 0.3 + Math.max(0, Math.sin(this.time * 2.3)) * 0.4;

    if (this.shotDue) {
      const W = this.shotDue;
      this.shotDue = null;
      this.shoot(W);
      if (this.weaponTime <= 0) this.loseWeapon();
    }
    this.updateLaser();
  }

  // Standing in a fight: feet apart and weight forward; bare-handed the hands come up as well.
  stance(p, dt, near) {
    if (this.brace > 0.01) Poses.braced(p, this.facing, this.brace);
    const g = this.guard = lerp(this.guard, near ? 1 : 0, damp(near ? 9 : 3, dt));
    if (g < 0.01) return;
    const f = this.facing, br = Math.sin(this.time * 5) * 0.03;
    const N = f > 0 ? 'R' : 'L', F = f > 0 ? 'L' : 'R', s = N === 'L' ? 1 : -1;
    const to = (k, x) => { p[k] = lerp(p[k], x, g); };
    to('chestX', 0.08 + br); to('neckX', -0.08);
    to('sh' + N + 'X', -0.62 + br); to('sh' + N + 'Z', s * 0.12); to('el' + N + 'X', -1.85);
    to('sh' + F + 'X', -0.95 - br); to('sh' + F + 'Z', -s * 0.1); to('el' + F + 'X', -1.6);
    if (g > 0.5) p.gripL = p.gripR = 1;
  }

  // Where the shoulders and the barrel ended up, relative to the body: next frame aims from there.
  readRig(aimed) {
    const r = this.rig, b = this.body;
    r.j.chest.updateWorldMatrix(true, false);
    r.j.chest.localToWorld(_v.set(0, 0.21 * r.scale, 0.04 * r.scale));
    this.chest.set(_v.x - b.x, _v.y - b.y, _v.z);
    if (!aimed || !this.armed) return;
    r.items[this.weapon].userData.muzzle.getWorldPosition(_w);
    // how far the bore runs to the left of the line shoulder -> target (metres, facing right)
    const dx = (_w.x - _v.x) * this.facing, dy = _w.y - _v.y;
    this.barrelOff = dy * Math.cos(this.aimAng) - dx * Math.sin(this.aimAng);
  }

  updateLaser() {
    const g = this.game;
    const on = this.weapon === 'smg' && this.alive && this.control && !this.body.climbing && !this.action && (!this.move || this.move.type === 'slide') && this.cock < 0 && this.rig.pose.aimR > 0.9;
    this.beam.visible = on;
    if (!on) return;
    const o = this.rig.items.smg.userData.laser.getWorldPosition(_v);
    const hit = g.projectiles.aimCast(o.x, o.y, this.aim.x, this.aim.y, 32, this.foes), len = hit.dist;
    this.beam.position.copy(o);
    this.beam.scale.set(len, 1, 1);
    this.beam.rotation.set(0, 0, Math.atan2(this.aim.y, this.aim.x));
    if (len > 31.9) return;
    const x = o.x + this.aim.x * len, y = o.y + this.aim.y * len;
    g.particles.glow(x, y, o.z + 0.05, C_LASER, hit.target ? 0.32 : 0.22, 0.04);
    if (Math.random() < 0.5) g.lights.flash(x, y, 0.4, '#ff2010', 3, 2.5, 0.05);
  }
}

// Pose fields of a roll that follow it exactly instead of being smoothed.
const ROLL_KEYS = ['hipsX', 'hipsY', 'hipsPZ', 'spineX', 'chestX', 'neckX', 'thLX', 'thRX', 'knLX', 'knRX'];
