// Ingrid Knutsen: appears mid-level, follows Cobra along his exact path once
// touched, can be kidnapped by grabbers, runs off if shot, and shields Cobra from
// one lethal hit (she's snatched away instead – faithful to the original rules).
import * as THREE from 'three';
import { createCharacter } from '../actors/characters.js';
import { Poses, emptyPose } from '../actors/rig.js';
import { moveBody } from './physics.js';
import { sound } from '../core/sound.js';

export class Ingrid {
  constructor(game) {
    this.game = game;
    this.rig = createCharacter('ingrid');
    this.rig.root.visible = false;
    game.scene.add(this.rig.root);
    this.body = { x: 0, y: 0, vx: 0, vy: 0, w: 0.55, h: 1.75, onGround: false, ground: null, dropTimer: 0 };
    this.state = 'hidden';
    this.trail = [];
    this.pose = emptyPose();
    this.t = 0;
    this.facing = -1;
    this.alive = true;
    this.carrier = null;
    this.appearances = 0;
    this.respawnT = 0;
    this.spots = [];
    this.marker = this.makeMarker();
  }

  makeMarker() {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = '#ff5fa2';
    g.beginPath();
    g.moveTo(32, 56); g.bezierCurveTo(4, 34, 8, 8, 32, 22); g.bezierCurveTo(56, 8, 60, 34, 32, 56);
    g.fill();
    const t = new THREE.CanvasTexture(c);
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, color: new THREE.Color(2.5, 2.5, 2.5), depthWrite: false, transparent: true }));
    s.scale.set(0.45, 0.45, 1);
    s.visible = false;
    this.game.scene.add(s);
    return s;
  }

  get following() { return this.state === 'following'; }

  setSpots(spots) { this.spots = spots.slice().sort((a, b) => a.x - b.x); }

  // Ingrid shows up at a spot ahead of Cobra, cowering and waiting for rescue.
  appear(spot) {
    if (this.game.state !== 'play') return; // not into the scene at the end of a section
    this.state = 'waiting';
    this.rig.root.visible = true;
    this.body.x = spot.x;
    this.body.y = spot.y;
    this.body.vx = this.body.vy = 0;
    this.toss = null;
    this.alive = true;
    this.appearances++;
    this.rig.setOpacity(1);
    this.game.hud.toast('INGRID SPOTTED — reach her!');
    sound.sfx('ingridScream', { x: spot.x, volume: 0.6 });
  }

  nextSpot() {
    const px = this.game.player.body.x;
    const ahead = this.spots.filter((s) => s.x > px + 14);
    return ahead[0] || this.spots[this.spots.length - 1];
  }

  grabbable() { return this.state === 'waiting' || this.state === 'following'; }

  grab(carrier) {
    this.state = 'carried';
    this.carrier = carrier;
    this.trail.length = 0;
  }

  release() {
    if (this.state !== 'carried') return;
    this.state = 'waiting';
    this.carrier = this.toss = null;
    this.body.vy = 3;
    this.body.onGround = false;
    this.game.hud.toast('INGRID IS FREE — get to her!');
  }

  // Let go over molten metal or a gap she jumps clear, to the nearest firm ground.
  jumpClear() {
    const W = this.game.world, b = this.body, from = Math.max(b.y, 0) + 0.6;
    for (let d = 0.4; d < 24; d += 0.4) {
      for (const x of [b.x - d, b.x + d]) {
        const y = W.groundAt(x, from);
        if (y < -0.5 || !isFinite(y) || W.hazardAt(x, y - 1, 1.8, 2) || !W.fits(x, y + 0.02, b.w, b.h)) continue;
        this.toss = { x0: b.x, y0: b.y, x, y, t: 0, T: Math.min(1, 0.4 + d * 0.06) };
        this.facing = Math.sign(x - b.x);
        return;
      }
    }
  }

  lose() {
    this.state = 'gone';
    this.carrier = null;
    this.rig.root.visible = false;
    this.respawnT = 6;
    this.game.hud.banner('INGRID IS GONE', 'They took her deeper into the territory', 2.6);
  }

  // Cobra took a lethal hit with Ingrid at his side: a gang member snatches her.
  abduct() {
    const g = this.game;
    sound.sfx('ingridTaken');
    const side = this.body.x < g.player.body.x ? -1 : 1;
    const e = g.spawnEnemy('grabber', this.body.x + side * 1.2, this.body.y, { facing: -side });
    if (e) {
      this.grab(e);
      e.carrying = this;
    } else this.lose();
  }

  // Player bullet/knife hit her: she panics and runs away.
  hit(dmg, info) {
    if (this.state !== 'following' && this.state !== 'waiting') return;
    // only what Cobra throws or shoots scares her off, not every blast in the street
    if (info?.owner && info.owner !== 'player') return;
    this.state = 'fleeing';
    this.fleeDir = info.dir || 1;
    this.fleeT = 0;
    this.rig.flash(0.15);
    sound.sfx('ingridScream', { x: this.body.x });
    this.game.addScore(-500, this.body.x, this.body.y + 2);
    this.game.hud.banner("DON'T SHOOT INGRID!", 'She ran off — find her again', 2.4);
  }

  bounds() {
    const b = this.body;
    return { x0: b.x - b.w / 2, x1: b.x + b.w / 2, y0: b.y, y1: b.y + b.h };
  }

  update(dt) {
    const g = this.game;
    const P = g.player;
    const b = this.body;
    this.t += dt;
    const p = this.pose;
    for (const k in p) p[k] = 0;
    let rate = 14;
    let yaw = null;
    this.marker.visible = false;

    switch (this.state) {
      case 'hidden':
      case 'gone':
        this.rig.root.visible = false;
        if (this.state === 'gone') {
          this.respawnT -= dt;
          if (this.respawnT <= 0 && this.spots.length) this.appear(this.nextSpot());
        }
        return;
      case 'waiting': {
        this.rig.root.visible = true;
        const s = this.toss;
        if (s) {
          s.t = Math.min(s.T, s.t + dt);
          const u = s.t / s.T;
          b.x = s.x0 + (s.x - s.x0) * u;
          b.y = s.y0 + (s.y - s.y0) * u + 6 * u * (1 - u);
          b.vx = b.vy = 0;
          Poses.jump(p, 5 - 10 * u);
          if (u === 1) this.toss = null;
          break;
        }
        const floor = g.world.groundAt(b.x, b.y + 0.05);
        if (!isFinite(floor) || g.world.hazardAt(b.x, floor + 0.05, 0.8, 0.5)) { this.jumpClear(); if (this.toss) break; }
        // a fight that closes the street does not drag her into it: she waits outside
        const W = g.world, x0 = W.minX, x1 = W.maxX;
        W.minX = -60; W.maxX = g.def.length + 60;
        moveBody(W, b, dt);
        W.minX = x0; W.maxX = x1;
        b.vx *= 0.8;
        this.facing = P.body.x > b.x ? 1 : -1;
        const near = Math.abs(P.body.x - b.x) < 7 && Math.abs(P.body.y - b.y) < 3;
        if (near && Math.sin(this.t * 1.3) > 0.3) { Poses.idle(p, this.t); Poses.wave(p, this.t); }
        else Poses.cower(p, this.t);
        this.marker.visible = true;
        this.marker.position.set(b.x, b.y + 2.25 + Math.sin(this.t * 3) * 0.08, 0.2);
        if (P.alive && Math.abs(P.body.x - b.x) < 0.9 && Math.abs(P.body.y - b.y) < 1.2) this.startFollowing();
        break;
      }
      case 'hiding': {
        // tucked away behind cover while Cobra faces the Night Slasher
        this.rig.root.visible = true;
        moveBody(g.world, b, dt);
        this.facing = P.body.x > b.x ? 1 : -1;
        Poses.cower(p, this.t);
        break;
      }
      case 'following': {
        this.rig.root.visible = true;
        this.followTrail(dt, p);
        rate = 16;
        if (this.climbing) yaw = Math.PI;
        break;
      }
      case 'carried': {
        const c = this.carrier;
        if (!c || !c.alive) { this.release(); break; }
        const cb = c.body;
        b.x = cb.x - c.facing * 0.05;
        b.y = cb.y + 1.25;
        this.facing = -c.facing;
        Poses.carried(p, this.t);
        p.fallX = -1.35;
        rate = 20;
        if (Math.random() < 0.01) sound.sfx('ingridScream', { x: b.x, volume: 0.5 });
        break;
      }
      case 'fleeing': {
        this.fleeT += dt;
        b.vx = this.fleeDir * 6.5;
        moveBody(g.world, b, dt);
        this.facing = this.fleeDir;
        this.phase = (this.phase || 0) + dt * 14;
        Poses.run(p, this.phase, 1);
        if (this.fleeT > 2.2) {
          this.rig.setOpacity(Math.max(0, 1 - (this.fleeT - 2.2) * 2));
        }
        if (this.fleeT > 2.7) { this.state = 'gone'; this.respawnT = 8; this.rig.setOpacity(1); this.rig.root.visible = false; }
        break;
      }
      default: break;
    }
    this.rig.setFacing(this.facing);
    this.rig.update(dt, p, rate, yaw);
    this.rig.root.position.set(b.x, b.y, 0.05);
    const gy = g.world.groundAt(b.x, b.y + 0.05);
    const hgt = isFinite(gy) ? b.y - gy : 10;
    this.rig.blob.position.y = -hgt + 0.015;
    this.rig.blob.visible = hgt < 5 && this.state !== 'carried';
  }

  /** Steps back in beside Cobra (respawn, or left behind for good), out of thin air never. */
  rejoin(x, y) {
    const b = this.body, W = this.game.world;
    let at = x;
    for (const o of [-1.4, 1.4, -0.8, 0.8]) {
      const gy = W.groundAt(x + o, y + 0.4);
      if (Math.abs(gy - y) < 0.5 && !W.hazardAt(x + o, gy + 0.05, 0.8, 1) && !W.blocked(x, y + 0.8, x + o, y + 0.8)) { at = x + o; y = gy; break; }
    }
    b.x = at; b.y = y; b.vx = b.vy = 0;
    this.state = 'following';
    this.climbing = false;
    this.farT = 0;
    this.trail.length = 0;
    this.trail.push({ x: at, y, c: false, gr: true });
  }

  /** Cobra was thrown back to (x, y): she turns round for him instead of walking his path. */
  regroup(x, y) {
    this.trail.length = 0;
    this.trail.push({ x, y, c: false, gr: true });
  }

  startFollowing() {
    this.state = 'following';
    this.trail.length = 0;
    const P = this.game.player.body;
    this.trail.push({ x: this.body.x, y: this.body.y, c: false, gr: true });
    this.trail.push({ x: P.x, y: P.y, c: false, gr: true });
    sound.sfx('ingridThanks');
    this.game.hud.banner('INGRID IS WITH YOU', 'Keep her safe — she shields you once', 2.4);
    this.game.onIngridRescued();
  }

  // Breadcrumb follow: walks Cobra's own path crumb by crumb, ~1.5 m of it behind him, so she
  // takes the same ladders, jumps and drops and never cuts through a floor.
  followTrail(dt, p) {
    const g = this.game, P = g.player.body, b = this.body, T = this.trail, W = g.world;
    const last = T[T.length - 1];
    if (!last || Math.hypot(P.x - last.x, P.y - last.y) > 0.12) {
      T.push({ x: P.x, y: P.y, c: P.climbing, gr: P.onGround });
      if (T.length > 500) T.shift();
    }
    // he came back past her: skip the loop
    for (let i = T.length - 1; i > 3; i--) {
      if (T[i].gr && Math.abs(T[i].x - b.x) < 0.4 && Math.abs(T[i].y - b.y) < 0.25) { T.splice(0, i); break; }
    }
    let rem = 0, px = b.x, py = b.y;
    for (const c of T) { rem += Math.hypot(c.x - px, c.y - py); px = c.x; py = c.y; }

    // far behind (a dash across the street, a long fall): she catches up out of sight
    const seen = Math.abs(b.x - g.camRig.focus.x) < g.camRig.visibleHalfWidth() + 0.5 && Math.abs(b.y - g.camRig.focus.y) < 9;
    this.farT = rem > 9 && !seen ? (this.farT || 0) + dt : 0;
    if ((this.farT > 2.5 || Math.abs(P.x - b.x) > 30) && P.onGround) {
      const side = Math.sign(b.x - P.x) || -1, x = g.camRig.focus.x + side * (g.camRig.visibleHalfWidth() + 1);
      const gy = W.groundAt(x, P.y + 0.4);
      // from the edge of the frame on his level if there is a way, else right beside him
      if (Math.abs(gy - P.y) < 0.5 && !W.blocked(x, P.y + 0.7, P.x, P.y + 0.7) && !W.hazardAt(x, gy + 0.05, 1, 1)) {
        let gap = false;
        for (let u = 0.1; u < 1; u += 0.1) if (Math.abs(W.groundAt(x + (P.x - x) * u, P.y + 0.4) - P.y) > 0.5) gap = true;
        if (!gap) { b.x = x; b.y = gy; T.length = 0; T.push({ x: P.x, y: P.y, c: false, gr: true }); this.farT = 0; } else this.rejoin(P.x, P.y);
      } else this.rejoin(P.x, P.y);
      return;
    }

    const gy0 = W.groundAt(b.x, b.y + 0.05), airborne = !(b.y - gy0 < 0.12);
    let step = (rem > 6 ? 13 : 7.8) * dt;
    const ox = b.x, oy = b.y;
    let at = this.crumb || { c: false, gr: true };
    // never waits in mid-air: finishes the jump or the climb first
    while (step > 0 && T.length && (rem > 1.5 || ((airborne || at.c) && T.some((c) => c.gr)))) {
      const c = T[0], dx = c.x - b.x, dy = c.y - b.y, d = Math.hypot(dx, dy);
      if (d <= step) { b.x = c.x; b.y = c.y; step -= d; rem -= d; at = c; T.shift(); } else { b.x += dx / d * step; b.y += dy / d * step; rem -= step; at = c; step = 0; }
      if (rem <= 1.5 && at.gr) break;
    }
    this.crumb = at;
    const moved = Math.abs(b.x - ox) + Math.abs(b.y - oy);
    if (moved < 1e-4 && airborne && !at.c && isFinite(gy0)) b.y = Math.max(gy0, b.y - 9 * dt);
    b.vx = (b.x - ox) / Math.max(dt, 1e-4);
    const vy = (b.y - oy) / Math.max(dt, 1e-4);
    this.climbing = at.c;
    if (Math.abs(b.vx) > 0.3) this.facing = Math.sign(b.vx);
    else if (moved < 1e-4) this.facing = P.x > b.x ? 1 : -1;
    if (at.c) { this.phase = (this.phase || 0) + vy * dt * 2.2; Poses.climb(p, this.phase); }
    else if (airborne) Poses.jump(p, Math.max(-10, Math.min(10, vy)));
    else if (Math.abs(b.vx) > 0.4) { this.phase = (this.phase || 0) + dt * Math.abs(b.vx) * 2.2; Poses.run(p, this.phase, Math.min(1, Math.abs(b.vx) / 6)); }
    else Poses.idle(p, this.t);
  }
}
