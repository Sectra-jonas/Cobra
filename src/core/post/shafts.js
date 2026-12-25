// Screen-space light shafts from the sun or moon: the highlights around it are smeared away from
// its position in two passes of eight reads (64 effective steps), so whatever stands in front of
// the bright sky throws a dark wedge. Skipped entirely while the source is behind the camera or
// well outside the frame, which is all of the time on most levels.
import * as THREE from 'three';
import { shader, draw, target, LUMA } from './fullscreen.js';

const SHAFT = /* glsl */`
${LUMA}
uniform sampler2D tSrc;
uniform vec2 uSun;
uniform float uAspect;
uniform float uLen;
uniform float uGather;  // 1 on the first pass: pick the light up around the source
uniform vec3 uColor;
vec3 pick(vec2 p) {
  vec3 c = textureLod(tSrc, p, 0.0).rgb;
  if (uGather < 0.5) return c;
  // sky glow near the source only: lamps and signs elsewhere have their own bloom
  float near = 1.0 - smoothstep(0.1, 0.75, length((p - uSun) * vec2(uAspect, 1.0)));
  return c * (near * near / (1.0 + luma(c) * 0.35));
}
void main() {
  vec2 stp = (uSun - vUv) * uLen / 8.0;
  vec3 sum = vec3(0.0);
  float w = 1.0, ws = 0.0;
  for (int i = 0; i < 8; i++) {
    vec2 p = vUv + stp * (float(i) + 0.5);
    sum += pick(p) * w; // beyond the frame the border colour stands in for the light
    ws += w;
    w *= 0.93;
  }
  outColor = vec4(sum / ws * uColor, 1.0);
}
`;

export class Shafts {
  constructor(type) {
    this.type = type;
    this.enabled = false;
    this.amount = 0.2;                       // look, set by the grade
    this.dir = new THREE.Vector3(0, 0, 0);   // towards the light, world space; zero = none
    this.color = new THREE.Color(1, 1, 1);
    this.strength = 0;
    this.mat = shader('post.shafts', SHAFT, {
      tSrc: { value: null }, uSun: { value: new THREE.Vector2() }, uAspect: { value: 1 }, uLen: { value: 1 },
      uGather: { value: 0 }, uColor: { value: new THREE.Vector3(1, 1, 1) },
    });
    this.rt = [target(1, 1, type, { name: 'post.shafts0' }), target(1, 1, type, { name: 'post.shafts1' })];
    this.v = new THREE.Vector3();
    this.fwd = new THREE.Vector3();
  }

  get active() { return this.enabled && this.strength > 0.004; }

  setSize(w, h, scale) {
    const sh = Math.max(48, Math.min(200, Math.round(h * 0.2 * scale + h * 0.05)));
    for (const rt of this.rt) rt.setSize(Math.max(16, Math.round(sh * w / h)), sh);
  }

  /** Where the source is on screen this frame, and how much it can still reach into the picture. */
  update(camera, gate = 1) {
    this.strength = 0;
    if (!this.enabled || this.amount <= 0 || gate <= 0 || this.dir.lengthSq() < 0.5) return;
    camera.getWorldDirection(this.fwd);
    if (this.fwd.dot(this.dir) < 0.2) return;
    this.v.copy(this.dir).multiplyScalar(500).add(camera.position).project(camera);
    const x = this.v.x * 0.5 + 0.5, y = this.v.y * 0.5 + 0.5;
    const out = Math.max(-x, x - 1, -y, y - 1, 0);
    this.strength = this.amount * gate * (1 - THREE.MathUtils.smoothstep(out, 0.02, 0.3));
    this.mat.uniforms.uSun.value.set(x, y);
    this.mat.uniforms.uAspect.value = camera.aspect;
  }

  render(gl, highlights) {
    const u = this.mat.uniforms;
    u.tSrc.value = highlights.texture; u.uGather.value = 1; u.uLen.value = 0.85 / 8;
    u.uColor.value.set(1, 1, 1);
    draw(gl, this.mat, this.rt[0]);
    u.tSrc.value = this.rt[0].texture; u.uGather.value = 0; u.uLen.value = 0.85;
    u.uColor.value.set(this.color.r, this.color.g, this.color.b);
    draw(gl, this.mat, this.rt[1]);
    return this.rt[1];
  }

  dispose() { for (const rt of this.rt) rt.dispose(); this.mat.dispose(); }
}
