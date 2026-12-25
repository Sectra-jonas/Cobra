// Cobra's action poses: dodge roll, slide, air dash, the melee chain (elbow, spin kick, dive
// kick, stomp), braking, heavy landings, finisher, and the lean that goes with aiming up or
// down. Same pose fields as `Poses` in rig.js, written for the side camera: the silhouette has
// to read at ~130 px, so limbs reach along x and the near limb leads.
//
// Every move is (pose, k, facing) with k = 0..1 through the move; it fills the whole pose and
// returns the extra yaw (radians) the root should turn by on top of its facing (0 for most).
import { legIK, armIK, groundY, LEG } from './rig.js';

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * t * (3 - 2 * t);
const outCubic = (t) => 1 - (1 - t) ** 3;
const inQuad = (t) => t * t;
const seg = (k, a, b) => clamp01((k - a) / (b - a)); // progress through a phase
const TAU = Math.PI * 2;
const HIP = 1.015; // standing hip height (m)

// The limbs nearer to the camera when facing `f`: right side facing right, left facing left.
const near = (f) => (f > 0 ? 'R' : 'L');
const far = (f) => (f > 0 ? 'L' : 'R');
// Arm angles with z counted outward on both sides.
function arm(o, side, x, out, el, hand = 0) {
  o['sh' + side + 'X'] = x;
  o['sh' + side + 'Z'] = side === 'L' ? out : -out;
  o['el' + side + 'X'] = el;
  o['hd' + side + 'X'] = hand;
}
function legFK(o, side, th, kn, ft, out = 0) {
  o['th' + side + 'X'] = th;
  o['kn' + side + 'X'] = kn;
  o['ft' + side + 'X'] = ft;
  o['th' + side + 'Z'] = side === 'L' ? out : -out;
}

// The curled body is no perfect ball: how far to shift it (m, every 5% of the roll) so that
// whatever is lowest - feet, hands, neck, back - just touches the ground.
const ROLL_LIFT = [0, 0, 0.17, 0.24, 0.18, 0.14, 0.11, 0.05, -0.1, -0.27, -0.29, -0.2, -0.11, -0.04, 0.05, 0.15, 0.22, 0.24, 0.12, 0, 0, 0];

export const Moves = {
  // Shoulder roll: dive in, one full turn as a tight ball, rise out of it running.
  roll(o, k, f) {
    const ball = ease(seg(k, 0.02, 0.2)) * (1 - ease(seg(k, 0.74, 0.98)));
    const turn = TAU * ease(seg(k, 0.03, 0.86));
    const r = 0.4; // ball radius above the ground
    const cy = 0.2, cz = 0.15; // ball centre from the hips, in the hips' frame
    const hy = r - (cy * Math.cos(turn) - cz * Math.sin(turn)), hz = -(cy * Math.sin(turn) + cz * Math.cos(turn));
    const i = Math.floor(clamp01(k) * 20);
    o.hipsY = lerp(-0.14, hy - HIP, ball) + lerp(ROLL_LIFT[i], ROLL_LIFT[i + 1], clamp01(k) * 20 - i);
    o.hipsPZ = hz * ball;
    o.hipsX = turn;
    o.spineX = lerp(0.35, 0.95, ball); o.chestX = lerp(0.1, 0.5, ball);
    o.neckX = lerp(-0.1, 0.55, ball); o.headX = lerp(-0.1, 0.4, ball);
    // off the roll one leg is already swinging through for the next stride
    const N = near(f), F = far(f);
    legFK(o, N, lerp(-0.95, -2.15, ball), lerp(1.1, 2.35, ball), 0.3 * ball, 0.08);
    legFK(o, F, lerp(0.35, -1.85, ball), lerp(0.8, 2.2, ball), 0.45, 0.08);
    arm(o, N, lerp(-1.0, -1.15, ball), 0.14, lerp(-1.3, -1.75, ball));
    arm(o, F, lerp(0.3, -1.05, ball), 0.18, lerp(-1.2, -1.7, ball));
    o.gripL = o.gripR = 1;
    return 0;
  },

  // Low slide on one hip: far leg shot out ahead, near leg folded, free hand trailing.
  slide(o, k, f) {
    const up = ease(seg(k, 0.82, 1)), inn = ease(seg(k, 0, 0.14)), w = inn * (1 - up);
    const jit = Math.sin(k * 60) * 0.006 * w;
    o.hipsY = lerp(-0.25, -0.735, w) + jit;
    o.hipsX = -0.62 * w; o.hipsZ = 0;
    o.hipsPZ = -0.12 * w;
    o.spineX = lerp(0.3, 0.3, w); o.chestX = 0.18 * w; o.neckX = 0.12 * w; o.headX = 0.06 * w;
    o.spineY = 0.25 * f * w;
    const yG = groundY(o), N = near(f), F = far(f);
    legIK(o, F, lerp(0.6, 1.92, w), yG + 0.1, lerp(0, -0.75, w), 0.06);
    legIK(o, N, lerp(-0.4, 0.78, w), yG + lerp(0.1, 0.2, w), lerp(0.3, 0.55, w), lerp(0.05, 0.3, w));
    arm(o, N, lerp(-0.4, 0.95, w), 0.3, lerp(-1.0, -0.45, w), -0.5 * w);
    arm(o, F, lerp(-0.4, -1.2, w), 0.35, -0.75);
    return 0;
  },

  // Air dash: laid out along the line of flight, near fist first.
  airDash(o, k, f) {
    const w = ease(seg(k, 0, 0.18)) * (1 - ease(seg(k, 0.78, 1)));
    o.hipsY = -0.02;
    o.hipsX = 0.92 * w; o.spineX = 0.1; o.chestX = -0.16 * w;
    o.neckX = -0.42 * w; o.headX = -0.32 * w;
    o.spineY = 0.3 * f * w;
    const N = near(f), F = far(f);
    legFK(o, N, lerp(-0.8, 0.28, w), lerp(1.3, 0.35, w), 0.7, 0.04);
    legFK(o, F, lerp(-0.3, -0.35, w), lerp(1.2, 1.25, w), 0.7, 0.06);
    arm(o, N, lerp(-0.8, -2.35, w), 0.08, lerp(-1.0, -0.12, w));
    arm(o, F, lerp(-0.6, 0.75, w), 0.22, lerp(-1.0, -0.4, w));
    o.gripL = o.gripR = 1;
    return 0;
  },

  // Second blow of the chain: a stepping elbow. Hit at k = 0.36.
  elbow(o, k, f) {
    const load = ease(seg(k, 0, 0.2)), hit = outCubic(seg(k, 0.2, 0.38)), rec = ease(seg(k, 0.58, 1));
    const d = hit * (1 - rec);
    const N = near(f), F = far(f);
    o.hipsY = -0.06 - 0.12 * load * (1 - rec) - 0.03 * d;
    o.hipsPZ = -0.05 * load + 0.2 * d;
    o.hipsX = 0.12 * d;
    o.spineX = 0.05 + 0.16 * d; o.chestX = 0.04 + 0.08 * d;
    o.spineY = (lerp(0, -0.42, load) + 1.02 * hit) * (1 - rec) * f;
    o.chestY = 0.22 * d * f;
    o.neckX = -0.12 * d; o.headX = -0.08 * d; o.headY = -o.spineY * 0.75;
    const yG = groundY(o);
    legIK(o, F, lerp(0.2, 1.0, hit * (1 - rec)), yG + 0.35 * Math.sin(hit * Math.PI) * 0.4, 0, 0.1);
    legIK(o, N, lerp(-0.2, -0.95, d), yG + 0.22 * d, 0.55 * d, 0.1);
    // the striking arm: upper arm level, forearm folded back so the point of the elbow leads
    arm(o, N, lerp(lerp(-0.7, 0.35, load), -1.62, hit) * (1 - rec) - 0.5 * rec, lerp(0.15, 0.55 - 0.75 * hit, load) * (1 - rec) + 0.12 * rec, lerp(-1.5, -2.45, load) * (1 - rec) - 1.0 * rec);
    arm(o, F, lerp(-0.9, 0.2, d), 0.18, lerp(-1.9, -1.7, d));
    o.gripL = o.gripR = 1;
    return 0;
  },

  // Third blow: spinning side kick. He turns his back on the target, comes round facing the
  // camera and drives the far leg out at chest height. Hit at k = 0.44.
  spinKick(o, k, f) {
    const wind = ease(seg(k, 0, 0.36)), ext = outCubic(seg(k, 0.33, 0.45)), ret = ease(seg(k, 0.6, 0.8)), rec = ease(seg(k, 0.72, 1));
    const leg = ext * (1 - ret); // how far the kicking leg is out
    const w = ease(seg(k, 0.02, 0.2)) * (1 - rec);
    const K = far(f), S = near(f), s = K === 'L' ? 1 : -1;
    const lean = 0.62 * leg;
    o.hipsY = -0.05 - 0.07 * w + 0.05 * leg;
    o.hipsZ = s * lean;
    o.hipsPX = -s * 0.08 * leg;
    o.spineZ = s * 0.12 * leg; o.chestZ = -s * 0.1 * leg;
    o.spineX = 0.1 * w; o.chestX = 0.05;
    o.headY = s * 0.75 * leg - f * 0.6 * wind * (1 - ext); // eyes stay on the target
    // standing leg takes up the hip roll and stays under him
    legIK(o, S, 0.02, groundY(o) + 0.02, 0.05, 0.06);
    o['th' + S + 'Z'] -= s * lean;
    // kicking leg: knee up while he spins, then straight out to the side
    legFK(o, K, lerp(lerp(-0.1, -1.35, w), -0.12, leg), lerp(lerp(0.15, 2.0, w), 0.04, leg), lerp(0.1, -0.35, leg), lerp(0.05, 1.68 - lean, leg));
    arm(o, S, lerp(-0.7, -0.5, leg), lerp(0.25, 0.9, leg), lerp(-1.9, -1.5, leg));
    arm(o, K, lerp(-0.8, 0.35, leg), lerp(0.25, 0.4, leg), lerp(-1.8, -1.0, leg));
    o.gripL = o.gripR = 1;
    // facing +-x the root stands ~70 degrees off the camera: three quarters of a turn later the
    // chest faces the lens and the far hip points at the target; the rest of the turn recovers
    return f * (lerp(0, TAU - (Math.PI / 2 - 0.35), ease(seg(k, 0, 0.42))) + (Math.PI / 2 - 0.35) * ease(seg(k, 0.62, 1)));
  },

  // Falling side of a jump attack: near leg speared down and forward. k: 0..1 drop-in.
  diveKick(o, k, f) {
    const w = ease(seg(k, 0, 0.3)), N = near(f), F = far(f);
    o.hipsY = 0;
    o.hipsX = -0.5 * w; o.spineX = 0.2 * w; o.chestX = 0.12 * w;
    o.neckX = 0.1 * w; o.headX = 0.1 * w; o.spineY = -0.2 * f * w;
    legFK(o, N, lerp(-1.2, -0.62, w), lerp(1.6, 0.02, w), lerp(0.2, -0.1, w), 0.04);
    legFK(o, F, lerp(-1.0, -1.25, w), lerp(1.4, 2.25, w), 0.5, 0.1);
    arm(o, N, lerp(-0.6, 0.7, w), 0.35, -0.9);
    arm(o, F, lerp(-0.6, -0.65, w), 0.2, lerp(-1.3, -2.1, w));
    o.gripL = o.gripR = 1;
    return 0;
  },

  // Both boots driven down onto a head, then sprung off it.
  stomp(o, k) {
    const up = ease(seg(k, 0.25, 1));
    o.hipsY = lerp(-0.12, 0, up);
    o.spineX = lerp(0.35, 0.1, up); o.chestX = 0.1 * (1 - up); o.neckX = lerp(0.2, -0.1, up); o.headX = 0.15 * (1 - up);
    legFK(o, 'L', lerp(-0.75, -1.35, up), lerp(0.95, 1.8, up), 0.1, 0.08);
    legFK(o, 'R', lerp(-0.6, -0.9, up), lerp(0.85, 1.6, up), 0.15, 0.08);
    arm(o, 'L', lerp(-0.4, -0.7, up), lerp(1.25, 0.5, up), -0.5);
    arm(o, 'R', lerp(-0.4, -0.9, up), lerp(1.25, 0.5, up), -0.5);
    return 0;
  },

  // Braking from a run: weight thrown back over the rear leg, front heel dug in.
  skid(o, k, f) {
    const w = 1 - ease(seg(k, 0.45, 1)), N = near(f), F = far(f);
    o.hipsY = -0.03 - 0.17 * w; o.hipsPZ = -0.06 * w;
    o.hipsX = -0.2 * w; o.spineX = -0.06 * w + 0.02; o.chestX = 0.1 * w; o.neckX = 0.06 * w;
    o.spineY = -0.25 * f * w;
    const yG = groundY(o);
    legIK(o, F, lerp(0.12, 1.12, w), yG + 0.06 * w, -0.42 * w, 0.06);
    legIK(o, N, lerp(-0.05, -0.12, w), yG + 0.12 * w, 0.35 * w, 0.12);
    arm(o, N, lerp(0.05, 0.75, w), lerp(0.12, 0.4, w), lerp(-0.25, -0.75, w));
    arm(o, F, lerp(0.05, -1.05, w), lerp(0.12, 0.35, w), lerp(-0.25, -0.7, w));
    return 0;
  },

  // Heavy landing: one knee and one fist on the ground, then up.
  land(o, k, f) {
    const w = 1 - ease(seg(k, 0.3, 1)), N = near(f), F = far(f);
    o.hipsY = -0.475 * w - 0.01; o.hipsPZ = -0.05 * w;
    o.hipsX = 0.22 * w; o.spineX = 0.62 * w; o.chestX = 0.22 * w; o.neckX = -0.42 * w; o.headX = -0.2 * w;
    const yG = groundY(o);
    legIK(o, F, lerp(0.1, 0.62, w), yG + 0.02, 0, 0.12);
    legIK(o, N, lerp(-0.05, -0.72, w), yG + 0.24 * w, 0.95 * w, 0.16);
    arm(o, N, lerp(0.05, -0.98, w), 0.1, lerp(-0.25, -0.04, w));
    arm(o, F, lerp(0.05, 0.95, w), lerp(0.13, 0.55, w), -0.4);
    o.gripL = o.gripR = 1;
    return 0;
  },

  // Finisher: seizes the victim, hauls him in on a raised knee, then puts his whole weight
  // behind one last headbutt. Hit at k = 0.5.
  finisher(o, k, f) {
    const grab = outCubic(seg(k, 0, 0.14)), haul = ease(seg(k, 0.16, 0.4)), hit = inQuad(seg(k, 0.42, 0.5)), rec = ease(seg(k, 0.7, 1));
    const N = near(f), F = far(f);
    const back = haul * (1 - hit), d = hit * (1 - rec);
    o.hipsY = -0.05 + 0.04 * back - 0.2 * d;
    o.hipsPZ = -0.1 * back + 0.28 * d;
    o.hipsX = -0.12 * back + 0.3 * d;
    o.spineX = 0.1 - 0.42 * back + 0.42 * d; o.chestX = -0.26 * back + 0.24 * d;
    o.neckX = -0.4 * back + 0.3 * d; o.headX = -0.32 * back + 0.26 * d;
    const yG = groundY(o);
    // knee into the ribs as he pulls, planted wide for the blow
    legIK(o, N, lerp(-0.3, -0.85, d), yG + 0.2 * d, 0.45 * d, 0.1);
    if (back > 0.02) legFK(o, F, lerp(-0.2, -1.55, back), lerp(0.3, 1.75, back), 0.2, 0.06);
    else legIK(o, F, lerp(0.25, 1.05, d), yG, 0, 0.1);
    // hands clamp on the collar until the head lands, then fly apart
    const hold = grab * (1 - hit), pull = lerp(-1.42, -0.72, haul);
    arm(o, N, lerp(lerp(-0.6, pull, hold), 0.75, d), lerp(0.05, 0.6, d), lerp(lerp(-1.2, lerp(-0.25, -0.8, haul), hold), -0.7, d));
    arm(o, F, lerp(lerp(-0.6, pull, hold), 0.7, d), lerp(0.05, 0.65, d), lerp(lerp(-1.2, lerp(-0.25, -0.75, haul), hold), -0.7, d));
    o.gripL = o.gripR = 1;
    return 0;
  },

  // Overlay for aiming away from the horizon (after Poses.aimPistol / aimSMG): the back arches
  // to look up along the barrel and folds over it to shoot down. `ang` radians, up positive.
  aimLean(o, ang) {
    const s = Math.sin(Math.max(-1.6, Math.min(1.6, ang))), u = Math.max(0, s), d = Math.max(0, -s);
    o.spineX = (o.spineX || 0) - 0.16 * u + 0.2 * d;
    o.chestX = (o.chestX || 0) - 0.14 * u + 0.12 * d;
    o.neckX = (o.neckX || 0) - 0.3 * u + 0.24 * d;
    o.headX = (o.headX || 0) - 0.3 * u + 0.28 * d;
    return o;
  },

  // Overlay: arm cocked with a live grenade, free hand sighting along the arc.
  cockThrow(o, k, f) {
    arm(o, 'R', 0.32, 1.32, -1.75, 0.4);
    arm(o, 'L', -1.5, 0.02, -0.22);
    o.spineY = -0.36 * f; o.chestX = -0.14;
    o.headY = 0.24 * f; o.neckX = -0.05;
    o.gripL = o.gripR = 1;
    return 0;
  },
};

export { armIK, LEG };
