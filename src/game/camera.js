// Side-on gameplay camera: aspect-aware framing (desktop, phone landscape, portrait), look-ahead
// from movement and aim, tier-aware vertical framing, directional kicks, trauma shake, zoom
// pulses and cinematic overrides.
import * as THREE from 'three';
import { settings } from '../core/settings.js';
import { isTouchDevice } from '../core/quality.js';

const { clamp, lerp, degToRad } = THREE.MathUtils;

function n1(t, s) { return Math.sin(t * 1.7 + s) * 0.5 + Math.sin(t * 3.1 + s * 2.3) * 0.3 + Math.sin(t * 7.9 + s * 0.7) * 0.2; }
const damp = (k, dt) => 1 - Math.exp(-k * dt);

const KICK_W = 17; // rad/s of the critically damped kick spring

// How to frame the street for a viewport shape. The hero must stay readable and enough street
// must stay visible to react: wide screens use the 30 degree lens from ~21 m, phones in
// landscape come closer (their screens are small, not narrow), and as the view gets narrower
// the lens widens rather than the camera backing off into the fog.
//   fov (vertical degrees), dist (m), ground: height of the ground line, as a fraction from the top
export function framing(aspect, phone = false, touch = false) {
  const a = clamp(aspect || 1.78, 0.35, 4);
  const narrow = clamp((1.1 - a) / 0.62, 0, 1);      // 0 landscape .. 1 phone portrait
  const fov = 30 + 17 * narrow;
  const half = lerp(8.2, 5.55, narrow);               // least street visible to each side
  const near = phone && narrow === 0 ? 18.4 : 21;
  const dist = Math.max(near, half / (Math.tan(degToRad(fov / 2)) * a));
  // Without thumbs on the glass the street needs little room: a low ground line shows more of
  // the tiers above. Portrait: the thumbs own the lower 38%, so the street sits above them.
  const ground = lerp(phone ? 0.675 : touch ? 0.685 : 0.725, touch ? 0.56 : 0.6, narrow);
  return { fov, dist, ground };
}

export class CameraRig {
  constructor(aspect) {
    this.cam = new THREE.PerspectiveCamera(30, aspect, 0.3, 2000);
    this.cam.layers.enable(1);
    // vertical lens shift (fractions of the view; aspect-independent), see `shift`
    this.cam.view = { enabled: true, fullWidth: 1, fullHeight: 1, offsetX: 0, offsetY: 0, width: 1, height: 1 };
    this.focus = new THREE.Vector3(0, 0, 0);
    this.lead = 0;
    this.leadY = 0;
    this.anchor = 0;           // hero x behind a small dead zone
    this.height = 2.4;
    this.lookY = 2.1;
    this.trauma = 0;
    this.time = 0;
    this.zoom = 1;
    this.zoomTarget = 1;
    this.roll = 0;
    this.minX = -1e9;
    this.maxX = 1e9;
    this.minY = 0;
    this.groundY = 0;
    this.dropping = false;     // on his way down past the level he stood on
    this.override = null;
    this.blend = 0;
    this.lookAt = new THREE.Vector3();
    this.top = 1e9;            // highest point of the lane still in the picture
    this.off = { x: 0, y: 0, vx: 0, vy: 0 };
    this.pulseT = 0; this.pulseLen = 1; this.pulseAmt = 0;
    // written by Player every frame: where he aims, and how far hostile tiers reach
    this.hint = { aimX: 0, aimY: 0, manual: false, up: 0, down: 0 };
    this.crowd = 0;
    this._pos = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this._p = new THREE.Vector3();
    this.reframe();
  }

  // The viewport shape changed (resize, rotation) or first use.
  reframe() {
    const a = this.cam.aspect || 1.78;
    this.framedAspect = this.cam.aspect;
    const touch = isTouchDevice() || document.body.classList.contains('has-touch');
    const h = window.innerHeight || 720, w = window.innerWidth || 1280;
    const phone = touch && Math.min(w, h) < 600;
    const f = framing(a, phone, touch);
    this.dist = f.dist;
    this.baseFov = f.fov;
    // how far from the middle he may get, in half-widths (a phone on its side: clear of the thumbs)
    this.keepIn = phone && a > 1.1 ? 0.38 : touch ? 0.56 : 0.74;
    // lens shift that puts the ground line at the wanted height
    const halfH = Math.tan(degToRad(f.fov / 2)) * f.dist;
    this.shift = 0.5 + 0.5 * this.lookY / halfH - f.ground;
    // cinematic framings are composed for ~16:9: narrower views open the lens to keep the
    // subject and its surroundings inside
    this.cineWiden = Math.max(1, 1.12 / a);
  }

  setBounds(minX, maxX) { this.minX = minX; this.maxX = maxX; }

  shake(amount) { this.trauma = Math.min(1, this.trauma + amount); }

  /** Pushes the view by about (dx, dy) metres; it springs back at once. */
  kick(dx, dy = 0) {
    const k = KICK_W * Math.E * settings.get('shake');
    this.off.vx = clamp(this.off.vx + dx * k, -40, 40);
    this.off.vy = clamp(this.off.vy + dy * k, -40, 40);
  }

  /** A zoom punch: closer by `amount` (0.1 = 10%), easing out over `time` seconds. */
  pulse(amount = 0.08, time = 0.35) {
    if (amount < this.pulseAmt * (1 - this.pulseT / this.pulseLen)) return;
    this.pulseAmt = amount;
    this.pulseLen = time;
    this.pulseT = 0;
  }

  snap(x, y) {
    this.focus.set(x, y, 0);
    this.anchor = x;
    this.groundY = y;
    this.dropping = false;
    this.lead = this.leadY = 0;
    this.off.x = this.off.y = this.off.vx = this.off.vy = 0;
    this.trauma = 0;
    this.update(0, null, true);
  }

  // target: { x, y, facing, vx, vy, onGround, climbing }
  update(dt, target, instant = false) {
    this.time += dt;
    if (this.cam.aspect !== this.framedAspect) this.reframe();
    const halfW = this.visibleHalfWidth();
    if (target) {
      const h = this.hint;
      // look-ahead: further where he is heading, less for a mere turn-around in a brawl, and
      // toward the crosshair when he is aiming by hand
      const reach = Math.min(3.2, halfW * 0.31);
      let want = target.facing * reach + clamp(target.vx * 0.25, -1.5, 1.5) * (reach / 3.2);
      if (h.manual) want = h.aimX * reach * 1.15 + clamp(target.vx * 0.22, -1.4, 1.4) * (reach / 3.2);
      const heading = Math.abs(target.vx) > 2 && Math.sign(target.vx) === Math.sign(want);
      this.lead += (want - this.lead) * damp(heading ? 2.6 : 1.5, dt);
      const wantY = (h.manual ? h.aimY * 1.9 : h.aimY * 0.9) + Math.min(1.7, h.up * 0.34) - Math.min(1.9, h.down * 0.42);
      this.leadY += (wantY - this.leadY) * damp(2.4, dt);
      // small steps (jabs, recoil, footwork) move him inside the frame, not the frame
      this.anchor = clamp(this.anchor, target.x - 0.35, target.x + 0.35);
      // vertical: follow grounded height; when airborne only follow if leaving the framing band.
      // The faster he falls, the further ahead of him the view goes: he must see where he lands.
      const fall = clamp((-(target.vy || 0) - 9) / 9, 0, 1);
      if (target.onGround || target.climbing) { this.groundY = target.y; this.dropping = false; } else {
        if (target.y < this.groundY - 1.5) this.dropping = true;
        if (this.dropping) this.groundY = Math.min(this.groundY, target.y + 1.5 - 2.5 * fall);
        if (target.y > this.groundY + 4.5) this.groundY = target.y - 4.5;
      }
      const lo = this.minX + halfW, hi = this.maxX - halfW;
      let fx = lo > hi ? (this.minX + this.maxX) / 2 : clamp(this.anchor + this.lead, lo, hi);
      // the bounds may never push him to the edge of the picture (or under the thumb buttons)
      fx = clamp(fx, target.x - halfW * this.keepIn, target.x + halfW * this.keepIn);
      const fy = Math.max(this.minY, this.groundY + this.leadY);
      const ey = fy - this.focus.y;
      this.focus.x += (fx - this.focus.x) * (instant ? 1 : damp(5, dt));
      this.focus.y += ey * (instant ? 1 : damp(3.2 + Math.max(0, Math.abs(ey) - 1.5) * (1.6 + fall), dt)); // long falls: keep up
      this.crowd += (Math.min(1, (h.up + h.down) / 4) - this.crowd) * damp(1.6, dt);
    }
    this.zoom += (this.zoomTarget * (1 - 0.07 * this.crowd) - this.zoom) * damp(3, dt);
    this.trauma = Math.max(0, this.trauma - dt * 1.4);
    const s = this.trauma * this.trauma * settings.get('shake');
    const sx = n1(this.time * 9, 1) * 0.55 * s, sy = n1(this.time * 9, 5) * 0.45 * s, sr = n1(this.time * 7, 9) * 0.035 * s;
    // critically damped kick spring (stable for any dt: integrated in small steps)
    const o = this.off;
    for (let left = Math.min(dt, 0.1); left > 1e-6; left -= 1 / 120) {
      const q = Math.min(left, 1 / 120);
      o.vx += (-o.x * KICK_W * KICK_W - 2 * KICK_W * o.vx) * q; o.x += o.vx * q;
      o.vy += (-o.y * KICK_W * KICK_W - 2 * KICK_W * o.vy) * q; o.y += o.vy * q;
    }
    this.pulseT = Math.min(this.pulseLen, this.pulseT + dt);
    const pk = this.pulseT / this.pulseLen;
    const punch = 1 + this.pulseAmt * Math.sin(Math.min(1, pk * 4 + 0.25) * Math.PI / 2) * (1 - pk) * (1 - pk);

    const d = this.dist / (this.zoom * punch);
    const camPos = this._pos.set(this.focus.x + sx + o.x, this.focus.y + this.height + sy + o.y, d);
    const look = this._look.set(this.focus.x + sx * 0.6 + o.x, this.focus.y + this.lookY + sy * 0.6 + o.y, 0);
    if (this.override) {
      this.blend = Math.min(1, this.blend + dt / (this.override.blendTime || 0.8));
    } else {
      this.blend = Math.max(0, this.blend - dt / 0.8);
    }
    const b = this.blend * this.blend * (3 - 2 * this.blend);
    let fov = this.baseFov, shift = this.shift;
    if (b > 0 && (this.override || this.lastOverride)) {
      const v = this.override || this.lastOverride;
      camPos.lerp(v.pos, b);
      look.lerp(v.look, b);
      fov = lerp(fov, this.cineFov(v.fov || 30), b);
      shift *= 1 - b;
      if (this.override) this.lastOverride = this.override;
    }
    if (this.cam.fov !== fov || this.cam.view.offsetY !== shift) {
      this.cam.fov = fov;
      this.cam.view.offsetY = shift;
      this.cam.updateProjectionMatrix();
    }
    this.cam.position.copy(camPos);
    this.cam.up.set(Math.sin(sr + this.roll), Math.cos(sr + this.roll), 0);
    this.cam.lookAt(look);
    this.lookAt.copy(look);
    // where the upper edge of the view meets the lane
    this.cam.updateMatrixWorld();
    const ray = this._p.set(0, 1, 0.5).unproject(this.cam).sub(camPos);
    this.top = camPos.y - camPos.z * ray.y / ray.z;
  }

  // A cinematic lens (composed for 16:9) opened up for narrow views.
  cineFov(fov) {
    if (this.cineWiden === 1) return fov;
    return THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(degToRad(fov / 2)) * this.cineWiden));
  }

  // Half the street width in view at the gameplay plane.
  visibleHalfWidth() {
    return Math.tan(degToRad(this.baseFov / 2)) * this.dist / this.zoom * this.cam.aspect;
  }

  // Projects a world point to CSS pixels.
  toScreen(v, w, h) {
    const p = this._p.copy(v).project(this.cam);
    return { x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h, behind: p.z > 1 };
  }
}
