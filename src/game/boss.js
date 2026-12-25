// The Night Slasher: three-phase boss fight in the foundry, ending like the film –
// a moving hook carries him into the furnace.
//
// Every attack has its own tell and its own answer, and every big one leaves him open:
//   slashes   pale sign: hit him first and the blade is knocked aside; the overhead that ends
//             the chain is red
//   lunge     red sign and a line at chest height: duck, jump or roll through
//   knives    a line per knife: stand where there is none
//   leap      a mark on the floor where he lands, then a wave along the ground: jump it
//   whirl     last phase only: spins after Cobra, then reels
import * as THREE from 'three';
import { createCharacter } from '../actors/characters.js';
import { Poses, emptyPose, layerUpper, copyPose } from '../actors/rig.js';
import { moveBody } from './physics.js';
import { ballistic } from './nav.js';
import { sound } from '../core/sound.js';

const MAX_HP = 3600;
// cultists answering his blade clang, in spawn order (the level pre-builds their rigs)
export const SUMMONS = ['axeman', 'knifer', 'axeman', 'gunner', 'thug'];
const WAVES = [[0, 1], [2, 3, 4]];     // who comes at the second and the third phase
export const PHASES = [0.62, 0.3];

const RAPID = 0.5;       // a steady stream of bullets would end the fight in seconds
const OPEN_MULT = 1.4, STAGGER_MULT = 1.5, POISE = 170;
const STAGGER_TIME = 1.4, STEADY = 5;  // s he reels, and s after that in which he keeps his feet
const _q = emptyPose();
const ease = (x) => { const k = Math.max(0, Math.min(1, x)); return k * k * (3 - 2 * k); };

export class Boss {
  constructor(game, x, y, arena) {
    this.game = game;
    this.arena = arena; // { x0, x1, furnaceX, hookY }
    this.rig = createCharacter('slasher');
    game.scene.add(this.rig.root);
    this.body = { x, y, vx: 0, vy: 0, w: 0.7, h: 1.95, onGround: false, ground: null, dropTimer: 0 };
    this.hp = MAX_HP * Math.max(0.95, game.difficulty.enemyHp); // on the easiest setting his blows are softer, he is not
    this.maxHp = this.hp;
    this.alive = true;
    this.state = 'dormant';
    this.t = 0;
    this.stateT = 0;
    this.facing = -1;
    this.pose = emptyPose();
    this.phase = 1;
    this.cool = 1.5;
    this.recent = 0;
    this.steadyT = 0;
    this.runPhase = 0;
    this.aura = 0;
    this.last = null;
    this.shown = new Set();    // big moves Cobra has met so far
    this.waves = [];
    this.name = 'THE NIGHT SLASHER';
  }

  get isEnemy() { return true; }
  /** In the middle of a big move: summoned help holds back (see Squad.limit). */
  get busy() { return this.state !== 'stalk' && this.state !== 'stagger' && this.state !== 'open'; }
  get invulnerable() { return this.state === 'call' || this.state === 'dormant' || this.state === 'intro' || this.state === 'finale'; }

  bounds() {
    const b = this.body;
    return { x0: b.x - b.w / 2, x1: b.x + b.w / 2, y0: b.y, y1: b.y + (this.state === 'lunge' ? 1.5 : b.h) };
  }

  wake() { this.setState('intro'); }

  hit(dmg, info = {}) {
    const g = this.game, b = this.body;
    if (!this.alive || g.state === 'gameover' || this.state === 'dormant' || this.state === 'intro' || this.state === 'finale') return;
    const kind = info.kind || 'melee', mine = info.owner !== 'enemy' && info.owner !== 'prop';
    const x = info.x ?? b.x, y = info.y ?? b.y + 1.4;
    if (this.state === 'call') {
      // untouchable while he calls: the blow rings off
      g.particles.sparks(x, y, 0.2, 6, -(info.dir || 1) * 0.5, [3, 1.2, 4]);
      if (!(this.pingT > this.t)) { this.pingT = this.t + 0.12; sound.sfx('armorHit', { x: b.x, volume: 0.5, pitch: 1.3 }); }
      return;
    }
    const mult = this.state === 'stagger' ? STAGGER_MULT : this.state === 'open' ? OPEN_MULT : 1;
    const real = dmg * mult * 0.85 * (kind === 'bullet' ? RAPID : 1);
    // no blow, however big, skips a phase
    const floor = this.phase < 3 ? PHASES[this.phase - 1] * this.maxHp - 1 : -1;
    this.hp = Math.max(floor, this.hp - real);
    this.recent += real;
    this.rig.flash(0.08);
    this.rig.impulse('spineX', kind === 'melee' ? -4 : -1.5);
    this.rig.impulse('headX', -3);
    g.particles.blood(x, y, 0.1, info.dir || 1, 8);
    g.damageNumber?.(this, real, mult > 1 ? 'big' : 'dmg');
    if (mine) { g.style?.add(info.move || kind); if (kind === 'bullet' || kind === 'knife') g.stats.shotHits++; }
    sound.sfx('enemyHurt', { x: b.x, pitch: 0.7 });
    if (this.hp <= 0) { this.defeat(); return; }
    const f = this.hp / this.maxHp;
    if (this.phase === 1 && f < PHASES[0]) { this.enterPhase(2); return; }
    if (this.phase === 2 && f < PHASES[1]) { this.enterPhase(3); return; }
    // a clean blow into a pale wind-up knocks the blade aside
    if (this.state === 'slash' && this.step?.pale && this.part === 'wind' && kind !== 'bullet') {
      if (mine) g.style?.add('interrupt', 24);
      sound.sfx('parry', { x: b.x, volume: 0.8 });
      g.particles.sparks(b.x + this.facing * 0.7, b.y + 1.5, 0.3, 14, this.facing * 0.3, [5, 4.4, 3]);
      b.vx = (info.dir || 1) * 4.5;
      this.open(0.75);
    } else if (this.recent > POISE && this.t > this.steadyT && !['stagger', 'leap', 'open', 'slash', 'lunge', 'whirl'].includes(this.state)) {
      this.recent = 0;
      this.setState('stagger');
      b.vx = (info.dir || 1) * 4;
      sound.sfx('bossRoar', { x: b.x });
      sound.sfx('staggered', { x: b.x, volume: 0.8 });
      g.camRig.shake(0.3);
    }
  }

  enterPhase(p) {
    const g = this.game, b = this.body, P = g.player.body;
    this.phase = p;
    this.recent = 0;
    this.waves.length = 0;
    this.setState('call');
    sound.sfx('bossLaugh', { x: b.x });
    g.hud.banner(p === 2 ? 'HE CALLS HIS ARMY' : 'BLOOD RAGE', p === 2 ? 'The New World answers the Night Slasher' : 'He\'s faster now — keep moving', 2.2);
    // the shout drives Cobra back a few steps; it does not hurt
    if (Math.abs(P.x - b.x) < 5 && g.player.alive) P.vx = (Math.sign(P.x - b.x) || 1) * 9;
    g.particles.ring(b.x, b.y + 1.2, 0.3, [2.6, 0.5, 3.4], 7, 0.5);
    g.renderer.shockAt?.(b.x, b.y + 1.2, 0.7);
    g.camRig.shake(0.4);
  }

  setState(s) {
    this.state = s;
    this.stateT = 0;
    this.fired = false;
    this.part = null;
    this.step = null;
    this.stepN = 0;
  }

  /** In the picture, by at least `margin` from its sides. */
  seen(margin = 0) {
    const cam = this.game.camRig;
    return Math.abs(this.body.x - cam.focus.x) < cam.visibleHalfWidth() - margin;
  }

  /** The window after a big attack: he hangs there and takes extra damage. */
  open(time) {
    this.setState('open');
    this.openT = time * (this.phase === 3 ? 0.85 : 1);
    if (time > 0.6) this.game.particles.ring(this.body.x, this.body.y + 1.3, 0.3, [2.6, 1.4, 0.3], 1.6, 0.35);
  }

  defeat() {
    const g = this.game;
    this.hp = 0;
    this.alive = false;
    this.waves.length = 0;
    this.setState('finale');
    g.bossDefeated(this);
  }

  // ------------------------------------------------------------------ AI
  pick(adx, dy) {
    const far = Math.abs(dy) > 2.2, seen = this.seen(0.5); // no knives from outside the picture
    const opts = [];
    if (far) opts.push(['leap', 3], ['throw', seen ? 2 : 0]);
    else {
      if (adx < 3.4) opts.push(['slash', 5]);
      if (adx > 1.3 && adx < 9.5) opts.push(['lunge', 3]);
      if (adx > 2.8 && seen) opts.push(['throw', 2.4]);
      opts.push(['leap', adx > 5 ? 3 : 1.2]);
      if (this.phase === 3) opts.push(['whirl', this.shown.has('whirl') || adx > 7 ? 2.6 : 40]); // opens the last phase
    }
    for (const o of opts) if (!this.shown.has(o[0])) o[1] *= 2.5;    // what he has not shown yet comes sooner
    // never the same big move twice running, unless it is the leap that takes him to Cobra's floor
    for (const o of opts) if (o[0] === this.last && opts.length > 1 && !(far && o[0] === 'leap')) o[1] *= 0.15;
    let r = Math.random() * opts.reduce((s, o) => s + o[1], 0);
    for (const o of opts) { r -= o[1]; if (r <= 0) return o[0]; }
    return opts[0][0];
  }

  // Hurts Cobra if he stands within `reach` ahead and in the height band [y0, y1] above the floor
  // he fights on. True when it connected (or he rolled through it: one chance per blow).
  strike(dmg, reach, y0, y1, back = 0.4) {
    const g = this.game, b = this.body, pb = g.player.bounds();
    const d = (g.player.body.x - b.x) * this.facing;
    if (!g.player.alive || d < -back || d > reach || pb.y1 < b.y + y0 || pb.y0 > b.y + y1) return false;
    if (g.player.pill > 0) return true;
    g.player.hit(dmg, { dir: Math.sign(g.player.body.x - b.x) || this.facing, kind: 'melee', heavy: true, from: this, move: this.state });
    return true;
  }

  update(dt) {
    const g = this.game, b = this.body, P = g.player.body;
    this.t += dt;
    this.stateT += dt;
    this.cool -= dt;
    this.recent = Math.max(0, this.recent - dt * 60);
    const dx = P.x - b.x, adx = Math.abs(dx), dy = P.y - b.y;
    const quick = this.phase === 3 ? 0.78 : this.phase === 2 ? 0.9 : 1;    // tells shorten, never vanish
    const tell = quick * (0.75 + 0.25 * g.squad.tac.wind);
    const head = b.y + 2.4;
    let want = 0;
    this.yaw = null;

    switch (this.state) {
      case 'dormant':
        break;
      case 'intro':
        // stands on the catwalk, laughs, then drops to the floor
        this.facing = Math.sign(dx) || -1;
        if (this.stateT > 2.6 && !this.fired) {
          this.fired = true;
          b.vy = 9; b.vx = Math.sign(dx) * 3;
          b.dropTimer = 0.6; b.dropFrom = b.ground;
          sound.sfx('whoosh', { x: b.x });
        }
        if (this.fired && b.onGround && b.y < 0.5) { this.setState('stalk'); this.cool = 1; g.camRig.shake(0.5); g.particles.dust(b.x, 0, 0, 14, [0.4, 0.3, 0.25]); sound.sfx('land', { x: b.x }); }
        break;
      case 'stalk': {
        this.facing = Math.sign(dx) || this.facing;
        const ideal = this.phase === 1 ? 3.4 : 2.7;
        if (adx > ideal + 0.6) want = Math.sign(dx);
        else if (adx < 1.6) want = -Math.sign(dx) * 0.6;
        if (this.cool <= 0 && g.player.alive && g.player.control && b.onGround) {
          const s = this.pick(adx, dy);
          this.last = s;
          this.shown.add(s);
          this.setState(s);
        }
        break;
      }
      case 'slash': {
        // two quick cuts that can be beaten to it, then a red overhead
        const steps = this.phase === 1 ? [{ pale: true, w: 0.5 }, { w: 0.62 }] : this.phase === 2 ? [{ pale: true, w: 0.44 }, { pale: true, w: 0.34 }, { w: 0.6 }] : [{ pale: true, w: 0.42 }, { pale: true, w: 0.32 }, { pale: true, w: 0.32 }, { w: 0.58 }];
        if (!this.step) { this.step = steps[0]; this.part = 'wind'; this.partT = 0; }
        this.partT += dt;
        const s = this.step, w = s.w * tell;
        if (this.part === 'wind') {
          if (this.partT < w * 0.75) this.facing = Math.sign(dx) || this.facing;
          if (!this.fired) {
            this.fired = true;
            sound.sfx(s.pale ? 'tellPale' : 'tellRed', { x: b.x, volume: 0.6 });
            g.particles.glow(b.x + this.facing * 0.6, b.y + 1.8, 0.3, s.pale ? [2.6, 3.6, 5] : [7, 0.7, 0.4], s.pale ? 0.7 : 1.1, 0.16);
          }
          g.tells.sign(b.x, head, this.partT / w, !s.pale);
          b.vx *= Math.pow(0.002, dt);
          if (adx > 1.9 && this.partT > w * 0.4) b.vx = this.facing * (s.pale ? 2.4 : 3.2);
          if (this.partT >= w) {
            this.part = 'act'; this.partT = 0; this.struck = false;
            b.vx = this.facing * (s.pale ? 4.5 : 7.5);
            sound.sfx('bossSlash', { x: b.x, volume: 0.8, pitch: s.pale ? 1.1 : 0.8 });
            g.particles.slash?.(b.x + this.facing * 0.9, b.y + 1.3, 0.3, this.facing, { angle: s.pale ? (this.stepN % 2 ? 0.5 : -0.4) : -1.4, size: s.pale ? 1.5 : 2.1, color: s.pale ? [3, 3.4, 4] : [5, 0.8, 0.5] });
          }
        } else if (this.part === 'act') {
          b.vx *= Math.pow(0.003, dt);
          if (!this.struck) this.struck = this.strike(s.pale ? 15 : 26, s.pale ? 1.95 : 2.2, s.pale ? 1.18 : 0, 2.2);
          if (this.partT > 0.15) {
            this.stepN++;
            const n = steps[this.stepN];
            if (n) { this.step = n; this.part = 'wind'; this.partT = 0; this.fired = false; } else this.open(1.15);
          }
        }
        break;
      }
      case 'lunge': {
        // coils up, then a chest-high dash: duck under it, jump it or roll through
        const w = 0.72 * tell;
        if (this.stateT < w) {
          if (this.stateT < w * 0.7) this.facing = Math.sign(dx) || this.facing;
          b.vx *= Math.pow(0.001, dt);
          if (!this.fired) { this.fired = true; this.struck = false; sound.sfx('tellRed', { x: b.x, volume: 0.7 }); sound.sfx('bossRoar', { x: b.x, volume: 0.5 }); }
          g.tells.sign(b.x, head - 0.4, this.stateT / w, true);
          g.tells.line(b.x + this.facing * 0.5, b.y + 1.4, this.facing > 0 ? 0 : Math.PI, 9.5, this.stateT / w, true);
        } else if (this.stateT < w + 0.5) {
          if (this.part !== 'act') { this.part = 'act'; sound.sfx('whoosh', { x: b.x, pitch: 0.7 }); }
          b.vx = this.facing * 18 * (this.phase === 3 ? 1.15 : 1);
          g.particles.dashDust?.(b.x, b.y, this.facing);
          if (Math.random() < 0.8) g.particles.dust(b.x, b.y, 0, 1, [0.5, 0.35, 0.25]);
          if (!this.struck) this.struck = this.strike(26, 0.8, 1.22, 1.6, 0.6);
        } else {
          b.vx *= Math.pow(0.0006, dt);
          if (this.stateT > w + 0.62) {
            // in the last phase he may turn round and come back once
            if (this.phase === 3 && !this.again && Math.random() < 0.5) { this.again = true; this.setState('lunge'); } else { this.again = false; this.open(1.05); }
          }
        }
        break;
      }
      case 'throw': {
        // one line per knife: low, chest and overhead, sometimes angled; the gap is safe
        const w = 0.7 * tell, volleys = this.phase === 1 ? 1 : 2;
        const cyc = w + 0.38, v = Math.floor(this.stateT / cyc), t = this.stateT - v * cyc;
        if (v >= volleys) { this.open(0.55); break; }
        b.vx *= Math.pow(0.002, dt);
        if (this.stepN !== v + 1) {
          this.stepN = v + 1;
          this.fired = false;
          this.facing = Math.sign(dx) || this.facing;
          // which two (or three) of the lanes are taken; never all of low, chest and jump height
          const aim = Math.abs(dy) > 1.6 ? Math.atan2(P.y + 1 - b.y - 1.3, adx) : 0;
          this.lanes = aim ? [{ y: 1.3, a: aim - 0.14 }, { y: 1.3, a: aim }, { y: 1.3, a: aim + 0.14 }]
            : [[{ y: 0.42, a: 0 }, { y: 1.45, a: 0 }], [{ y: 1.45, a: 0 }, { y: 2.3, a: 0 }], [{ y: 0.42, a: 0 }, { y: 2.3, a: 0.04 }]][Math.floor(Math.random() * 3)];
          sound.sfx('tellPale', { x: b.x, volume: 0.6, pitch: 0.8 });
        }
        if (t < w) {
          for (const l of this.lanes) g.tells.line(b.x + this.facing * 0.5, b.y + l.y, this.facing > 0 ? l.a : Math.PI - l.a, 13, t / w, false);
          g.tells.sign(b.x, head, t / w, false);
        } else if (!this.fired) {
          if (!this.seen()) { this.recover(0.3); break; } // Cobra has run on: no use throwing from here
          this.fired = true;
          this.lanes.forEach((l, i) => g.after(i * 0.09, () => {
            if (!this.alive || this.state !== 'throw') return;
            const sp = 16 + this.phase;
            g.projectiles.spawn({ kind: 'knife', owner: 'enemy', x: b.x + this.facing * 0.5, y: b.y + l.y, vx: this.facing * sp * Math.cos(l.a), vy: sp * Math.sin(l.a), dmg: 15, radius: 0.08 });
            sound.sfx('knifeThrow', { x: b.x });
          }));
        }
        break;
      }
      case 'leap': {
        // jumps onto a marked spot; the slam sends a wave both ways along the floor
        const w = 0.55 * tell;
        if (this.stateT < w) {
          b.vx *= Math.pow(0.001, dt);
          if (!this.fired) { this.fired = true; sound.sfx('tellRed', { x: b.x, volume: 0.6, pitch: 0.85 }); }
          this.tx = THREE.MathUtils.clamp(P.x + P.vx * 0.2, this.arena.x0 + 1, this.arena.x1 - 1);
          const gy = g.world.groundAt(this.tx, P.y + 0.3);
          this.ty = isFinite(gy) ? gy : 0;
          this.facing = Math.sign(dx) || this.facing;
          g.tells.sign(b.x, head, this.stateT / w, true);
          g.tells.mark(this.tx, this.ty, 1.7, this.stateT / w * 0.5);
        } else if (this.part !== 'act') {
          this.part = 'act';
          const j = ballistic(this.tx - b.x, this.ty - b.y, 2.4);
          b.vx = this.leapV = j.vx;
          b.vy = j.vy;
          if (this.ty < b.y - 1) { b.dropFrom = b.ground; b.dropTimer = j.T; } // down through the catwalk he stands on
          b.onGround = false;
          this.partT = 0;
          this.airT = j.T;
          sound.sfx('whoosh', { x: b.x, pitch: 0.7 });
        } else {
          this.partT += dt;
          g.tells.mark(this.tx, this.ty, 1.7, 0.5 + 0.5 * this.partT / this.airT);
          if (!b.onGround) b.vx = this.leapV;
          if (this.partT > 0.15 && b.onGround) this.slam();
          else if (this.partT > 3) this.open(0.4);
        }
        break;
      }
      case 'whirl': {
        // blade out and spinning after Cobra; get off the floor, roll past, or outrun it
        const w = 0.8 * tell, dur = 2.1;
        if (this.stateT < w) {
          b.vx *= Math.pow(0.001, dt);
          if (!this.fired) { this.fired = true; sound.sfx('tellRed', { x: b.x, volume: 0.8, pitch: 1.2 }); }
          this.facing = Math.sign(dx) || this.facing;
          g.tells.sign(b.x, head, this.stateT / w, true);
          this.hitT = 0;
        } else if (this.stateT < w + dur) {
          const u = this.stateT - w;
          this.yaw = u * 19;
          g.tells.mark(b.x, b.y, 1.75, 1);       // how far the blade reaches
          const v = Math.sign(dx) * 5.6;
          b.vx += (v - b.vx) * Math.min(1, dt * 2.6);       // heavy: overshoots when rolled past
          this.hitT -= dt;
          if (this.hitT <= 0 && this.strike(19, 1.75, 0.5, 1.5, 1.75)) { this.hitT = 1; g.particles.sparks(P.x, P.y + 1.2, 0.2, 8); }
          if (Math.random() < 0.5) g.particles.sparks(b.x + Math.sin(this.yaw) * 1.3, b.y + 1.3, Math.cos(this.yaw) * 0.6, 1, 0, [6, 2, 0.8]);
          if (Math.random() < 0.3) g.particles.dust(b.x, b.y, 0, 1, [0.5, 0.35, 0.25]);
          if (Math.floor(u / 0.33) !== this.stepN) { this.stepN = Math.floor(u / 0.33); sound.sfx('whoosh', { x: b.x, volume: 0.6, pitch: 0.8 }); }
        } else { b.vx *= 0.4; this.open(1.7); }
        break;
      }
      case 'call': {
        // clangs his blade overhead, untouchable in a violet ring; cultists answer
        b.vx *= Math.pow(0.001, dt);
        const beat = Math.floor(this.stateT / 0.45);
        if (beat !== this.stepN - 1 && this.stateT < 1.8) {
          this.stepN = beat + 1;
          sound.sfx('axeClang', { x: b.x });
          g.particles.sparks(b.x, b.y + 2.3, 0.2, 8);
          g.particles.ring(b.x, b.y + 1.1, 0.3, [2.2, 0.5, 3.2], 2.6, 0.45);
        }
        g.particles.glow(b.x, b.y + 1.1, 0.2, [0.9, 0.2, 1.4], 2.6, 0.05);
        if (this.stateT > 1.0 && !this.fired) {
          this.fired = true;
          const phase = this.phase;
          WAVES[phase - 2].forEach((id, i) => g.after(i * 0.7, () => {
            if (!this.alive || !g.bossActive) return;
            // through the arena's ends, never on top of Cobra
            const side = i % 2 ? -1 : 1, X = side > 0 ? this.arena.x1 - 2.5 : this.arena.x0 + 0.5;
            const at = Math.abs(X - P.x) < 6 ? (side > 0 ? this.arena.x0 + 0.5 : this.arena.x1 - 2.5) : X;
            g.spawnEnemy(SUMMONS[id], at, 0.05, { facing: Math.sign(P.x - at) || 1, emerge: true });
          }));
        }
        if (this.stateT > 2.2) { this.aura = this.phase === 3 ? 1 : 0; this.recover(0.5); }
        break;
      }
      case 'open':
        b.vx *= Math.pow(0.004, dt);
        if (Math.random() < dt * 5) g.particles.glow(b.x, b.y + 1.3, 0.4, [4, 2.2, 0.5], 1.2, 0.2);
        if (this.stateT > this.openT) this.recover(0.75);
        break;
      case 'stagger':
        b.vx *= Math.pow(0.004, dt);
        if (Math.floor(this.stateT / 0.35) !== this.stepN) { this.stepN = Math.floor(this.stateT / 0.35); g.particles.ring(b.x, b.y + 1.4, 0.3, [3.4, 1.8, 0.4], 1.5, 0.3); g.particles.glow(b.x, b.y + 1.4, 0.4, [0.8, 0.4, 0.06], 1.3, 0.28); }
        if (this.stateT > STAGGER_TIME) { this.steadyT = this.t + STEADY; this.recent = 0; this.recover(0.4); }
        break;
      case 'finale':
        return; // driven by the level's finale script
      default: break;
    }

    if (this.state === 'stalk') {
      const tv = want * 4.6 * (this.phase === 3 ? 1.3 : this.phase === 2 ? 1.12 : 1) * g.difficulty.enemySpeed;
      b.vx += (tv - b.vx) * Math.min(1, dt * 8);
    }
    moveBody(g.world, b, dt);
    b.x = THREE.MathUtils.clamp(b.x, this.arena.x0, this.arena.x1);
    if (b.y < -3) { b.y = 0.5; b.vy = 0; b.x = (this.arena.x0 + this.arena.x1) / 2; }
    this.updateWaves(dt);

    // running into an invincible Cobra hurts him, not the other way round
    if (g.player.pill > 0 && this.state !== 'call') {
      const pb = g.player.bounds();
      this.pillT = (this.pillT || 0) - dt;
      if (this.pillT <= 0 && pb.x1 > b.x - 0.3 && pb.x0 < b.x + 0.3 && pb.y0 < b.y + 1.8 && pb.y1 > b.y) { this.pillT = 0.3; this.hit(40, { dir: Math.sign(b.x - P.x) || 1, kind: 'melee', move: 'pill', owner: 'player' }); }
    }
    if (this.aura > 0 && Math.random() < 0.4) g.particles.embers(b.x, b.y + 0.8, 0.2, 1, 0.4);
    this.animate(dt);
  }

  slam() {
    const g = this.game, b = this.body, P = g.player.body;
    g.camRig.shake(0.6);
    g.renderer.punch?.(0.25);
    g.particles.dust(b.x, b.y, 0, 18, [0.45, 0.32, 0.25]);
    g.particles.ring(b.x, b.y + 0.2, 0.2, [4, 2, 0.8], 5, 0.35);
    sound.sfx('metalHit', { x: b.x, pitch: 0.6 });
    sound.sfx('explosion', { x: b.x, volume: 0.5, pitch: 1.4 });
    // right underneath him, then the waves
    if (Math.abs(P.x - b.x) < 1.5 && Math.abs(P.y - b.y) < 1.2 && g.player.pill <= 0) g.player.hit(24, { dir: Math.sign(P.x - b.x) || 1, kind: 'melee', heavy: true, from: this, move: 'slam' });
    const reach = this.phase === 1 ? 6.5 : 9;
    for (const dir of [-1, 1]) this.waves.push({ x: b.x + dir * 0.8, y: b.y, dir, left: reach, hit: false, acc: 0 });
    this.open(1.15);
  }

  // Low waves of fire running along the floor from a slam. A small hop clears them.
  updateWaves(dt) {
    if (!this.waves.length) return;
    const g = this.game, P = g.player;
    for (const w of this.waves) {
      const v = 10.5 * dt;
      w.x += w.dir * v;
      w.left -= v;
      const gy = g.world.groundAt(w.x, w.y + 0.3);
      if (Math.abs(gy - w.y) > 0.4 || w.x < this.arena.x0 - 1 || w.x > this.arena.x1 + 1) { w.left = 0; continue; }
      w.acc += v;
      while (w.acc > 0.3) {
        w.acc -= 0.3;
        g.particles.glow(w.x, w.y + 0.24, 0.25, [2.4, 0.85, 0.16], 0.55, 0.15);
        g.particles.embers(w.x, w.y + 0.15, 0.2, 1, 0.3);
        g.particles.sparks(w.x, w.y + 0.1, 0.2, 2, w.dir * 0.3);
      }
      if (!w.hit && P.alive && Math.abs(P.body.x - w.x) < 0.5 && P.body.y < w.y + 0.5 && P.body.y > w.y - 0.5) {
        w.hit = true;
        if (P.pill <= 0) P.hit(17, { dir: w.dir, kind: 'explosion', from: this, move: 'wave' });
      }
    }
    this.waves = this.waves.filter((w) => w.left > 0);
  }

  recover(cool) {
    this.setState('stalk');
    this.cool = cool * (this.phase === 3 ? 0.6 : this.phase === 2 ? 0.8 : 1) * this.game.difficulty.enemyCooldown;
  }

  animate(dt) {
    const b = this.body;
    const p = this.pose;
    for (const k in p) p[k] = 0;
    let rate = 14;
    this.rig.setFacing(this.facing);
    const t = this.t;
    if (!b.onGround) Poses.jump(p, b.vy);
    else if (Math.abs(b.vx) > 0.4 && this.state !== 'whirl') {
      const sign = b.vx * this.facing < 0 ? -1 : 1;
      this.runPhase += dt * Math.abs(b.vx) * sign * (2 * Math.PI / 3.2);
      Poses.run(p, this.runPhase, Math.min(1, Math.abs(b.vx) / 6));
    } else {
      Poses.idle(p, t);
      p.spineX = 0.12; p.neckX = 0.1; p.headX = 0.12; // predatory hunch
      p.shRX = -0.6; p.elRX = -1.2;
    }
    const q = copyPose(_q, p);
    switch (this.state) {
      case 'slash': {
        const s = this.step;
        if (!s) break;
        const wind = this.part === 'wind', u = wind ? ease(this.partT / (s.w * 0.55)) : Math.min(1, this.partT / 0.15);
        if (s.pale) {
          Poses.punch(q, wind ? 0.28 * u : 0.28 + 0.18 * u, this.facing);
          q.shRZ = (this.stepN % 2 ? 0.9 : -0.9) * (wind ? u : 1 - u);
        } else { Poses.throwArm(q, this.facing, wind ? 0.42 * u : 0.42 + 0.16 * u); q.shRX -= wind ? 1.6 * u : 0; }
        layerUpper(p, q, 1);
        p.spineX = s.pale ? 0.3 : wind ? -0.2 * u : 0.55 * u;
        if (!s.pale && wind) { p.hipsY -= 0.1 * u; p.knLX += 0.4 * u; p.thLX -= 0.3 * u; }
        rate = 26;
        break;
      }
      case 'lunge':
        if (this.part !== 'act') { Poses.crouch(p, t); p.shRX = 0.5; p.elRX = -1.6; }
        else { p.spineX = 0.7; p.shRX = -1.6; p.elRX = -0.1; p.shLX = 0.8; p.thLX = -1.0; p.knLX = 0.6; p.thRX = 0.6; p.knRX = 0.4; }
        rate = 24;
        break;
      case 'throw':
        Poses.throwArm(q, this.facing, this.fired ? 0.58 : 0.4);
        layerUpper(p, q, 1);
        rate = 22;
        break;
      case 'leap':
        if (this.part !== 'act') { Poses.crouch(p, t); p.shRX = -2.4; p.shLX = -2.2; } else { p.shRX = -2.7; p.shLX = -2.5; p.elRX = -0.7; p.elLX = -0.8; p.spineX = b.vy > 0 ? -0.15 : 0.35; }
        rate = 22;
        break;
      case 'whirl': {
        const spin = this.yaw !== null;
        p.hipsY -= 0.12; p.thLX -= 0.4; p.knLX += 0.6; p.thRX += 0.1; p.knRX += 0.4;
        p.spineX = spin ? 0.12 : 0.3; p.shRX = spin ? -1.5 : -0.3; p.shRZ = spin ? -0.9 : 0.8; p.elRX = -0.1; p.shLX = spin ? -1.2 : -0.6; p.shLZ = spin ? 1.1 : 0.2; p.elLX = -0.4;
        if (!spin) p.spineY = -0.7 * this.facing * ease(this.stateT * 2);
        p.gripR = 1;
        rate = 20;
        break;
      }
      case 'call':
        Poses.victory(q, t);
        q.shLX = -2.8; q.shLZ = 0.2; q.elLX = -0.4;
        layerUpper(p, q, 1);
        p.headX = -0.3;
        break;
      case 'open': {
        // doubled over the blade, catching his breath
        const u = Math.min(1, this.stateT * 6, Math.max(0, this.openT - this.stateT) * 5), s = Math.sin(t * 7);
        p.spineX = 0.55 * u; p.chestX = 0.12 * u + 0.03 * s; p.headX = 0.3 * u; p.hipsY -= 0.16 * u; p.thLX -= 0.45 * u; p.knLX += 0.75 * u; p.knRX += 0.4 * u;
        p.shRX = -0.35 * u; p.elRX = -0.25; p.shLX = -0.8 * u; p.elLX = -0.5;
        break;
      }
      case 'stagger':
        Poses.hurt(p, Math.min(1, this.stateT / STAGGER_TIME));
        p.spineX = 0.5; p.hipsY = -0.15; p.knLX = 0.5; p.knRX = 0.5; p.spineZ = 0.12 * Math.sin(this.stateT * 6);
        break;
      case 'intro':
        Poses.victory(q, t);
        layerUpper(p, q, Math.min(1, this.stateT));
        break;
      default: break;
    }
    this.rig.update(dt, p, rate, this.yaw);
    this.rig.root.position.set(b.x, b.y, 0);
    const gy = this.game.world.groundAt(b.x, b.y + 0.05);
    const hgt = isFinite(gy) ? b.y - gy : 10;
    this.rig.blob.position.y = -hgt + 0.015;
  }
}
