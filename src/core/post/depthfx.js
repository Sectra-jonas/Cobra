// The two passes that read the main render target's depth: ambient occlusion and depth of field.
// Both run at half the scene resolution and are optional (tier fields `ao` and `dof`).
import * as THREE from 'three';
import { shader, draw, target, DEPTH, LUMA, SAFE } from './fullscreen.js';

// Ground-truth ambient occlusion (Jimenez et al. 2016): the horizon is searched in two slices per
// pixel, rotated in a 4x4 pattern that the blur below averages out exactly.
const GTAO = /* glsl */`
${DEPTH}
uniform sampler2D tDepth;
uniform vec2 uTexel;    // of the depth texture
uniform float uRadius;  // metres
uniform float uMaxPx;   // cap on the search in screen heights (close-ups)
#define SLICES 2
#define STEPS 4
const float PI = 3.14159265;
vec3 at(vec2 uv) { return viewPos(uv, viewDist(textureLod(tDepth, uv, 0.0).r)); }
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec2 uv = (vec2(px * 2) + 0.5) * uTexel;
  float d0 = viewDist(textureLod(tDepth, uv, 0.0).r);
  // sky and skyline: nothing to occlude
  if (d0 > 70.0) { outColor = vec4(1.0, d0, 0.0, 1.0); return; }
  vec3 P = viewPos(uv, d0);
  // normal from the flatter of the two neighbours on each axis, so edges keep a clean normal
  vec3 r = at(uv + vec2(uTexel.x, 0.0)) - P, l = P - at(uv - vec2(uTexel.x, 0.0));
  vec3 t = at(uv + vec2(0.0, uTexel.y)) - P, b = P - at(uv - vec2(0.0, uTexel.y));
  vec3 N = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(t.z) < abs(b.z) ? t : b));
  P += N * (d0 * 0.0012);
  vec3 V = normalize(-P);
  float aspect = uTexel.y / uTexel.x;
  float radius = min(uRadius / (2.0 * uProj.y * d0), uMaxPx); // in screen heights
  int e = px.x ^ px.y; // 4x4 ordered pattern
  int o4 = ((e & 1) << 3) | ((px.y & 1) << 2) | (e & 2) | ((px.y >> 1) & 1);
  float turn = float(o4) / 16.0, jitter = float((o4 * 5 + 3) & 15) / 16.0;
  float vis = 0.0;
  for (int s = 0; s < SLICES; s++) {
    float phi = (float(s) + turn) * PI / float(SLICES);
    vec3 dir = vec3(cos(phi), sin(phi), 0.0);
    vec3 ortho = dir - dot(dir, V) * V;
    vec3 axis = normalize(cross(ortho, V));
    vec3 pn = N - axis * dot(N, axis);
    float len = max(length(pn), 1e-4);
    float n = sign(dot(ortho, pn)) * acos(clamp(dot(pn, V) / len, -1.0, 1.0));
    vec2 low = vec2(cos(n + PI * 0.5), cos(n - PI * 0.5));
    vec2 hz = low;
    for (int k = 0; k < STEPS; k++) {
      float q = (float(k) + 0.25 + jitter * 0.75) / float(STEPS);
      vec2 o = dir.xy * vec2(1.0 / aspect, 1.0) * (q * q * radius) + sign(dir.xy) * uTexel * 0.75;
      vec3 a = at(uv + o) - P, c = at(uv - o) - P;
      float la = max(length(a), 1e-4), lc = max(length(c), 1e-4);
      // occluders fade out towards the radius: a pole in front must not shade the wall behind it
      hz.x = max(hz.x, mix(low.x, dot(a, V) / la, clamp(1.6 - 1.6 * la / uRadius, 0.0, 1.0)));
      hz.y = max(hz.y, mix(low.y, dot(c, V) / lc, clamp(1.6 - 1.6 * lc / uRadius, 0.0, 1.0)));
    }
    float h0 = n + clamp(-acos(clamp(hz.y, -1.0, 1.0)) - n, -PI * 0.5, PI * 0.5);
    float h1 = n + clamp(acos(clamp(hz.x, -1.0, 1.0)) - n, -PI * 0.5, PI * 0.5);
    float cn = cos(n), sn = sin(n);
    vis += len * 0.25 * ((cn + 2.0 * h0 * sn - cos(2.0 * h0 - n)) + (cn + 2.0 * h1 * sn - cos(2.0 * h1 - n)));
  }
  vis = clamp(vis / float(SLICES), 0.0, 1.0);
  outColor = vec4(mix(vis, 1.0, smoothstep(40.0, 70.0, d0)), d0, 0.0, 1.0);
}
`;

// Five weighted reads per axis cancel the 4x4 rotation pattern; depth weights keep the shade off
// silhouettes.
const AO_BLUR = /* glsl */`
uniform sampler2D tSrc;
uniform vec2 uDir;
void main() {
  vec2 c = textureLod(tSrc, vUv, 0.0).rg;
  float sum = c.r, ws = 1.0;
  for (int i = 0; i < 4; i++) {
    float x = float(i) - (i < 2 ? 2.0 : 1.0); // -2, -1, 1, 2
    vec2 s = textureLod(tSrc, vUv + uDir * x, 0.0).rg;
    float w = max(0.0, 1.0 - abs(s.g - c.g) / (0.03 * c.g)) * (abs(x) > 1.5 ? 0.5 : 1.0);
    sum += s.r * w;
    ws += w;
  }
  outColor = vec4(sum / ws, c.g, 0.0, 1.0);
}
`;

export class AO {
  constructor(type) {
    this.enabled = false;
    this.amount = 1;       // look, set by the grade
    this.radius = 1.1;
    const f = { format: THREE.RGFormat };
    this.a = target(1, 1, type, { ...f, name: 'post.ao0' });
    this.b = target(1, 1, type, { ...f, name: 'post.ao1' });
    this.mat = shader('post.gtao', GTAO, {
      tDepth: { value: null }, uTexel: { value: new THREE.Vector2() },
      uProj: { value: new THREE.Vector4() }, uRadius: { value: 1 }, uMaxPx: { value: 0.12 },
    });
    this.blur = shader('post.aoBlur', AO_BLUR, { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } });
  }

  get texture() { return this.a.texture; }

  setSize(w, h) {
    this.a.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
    this.b.setSize(this.a.width, this.a.height);
  }

  render(gl, scene, proj) {
    const u = this.mat.uniforms;
    u.tDepth.value = scene.depthTexture;
    u.uTexel.value.set(1 / scene.width, 1 / scene.height);
    u.uProj.value.copy(proj);
    u.uRadius.value = this.radius;
    draw(gl, this.mat, this.a);
    const b = this.blur.uniforms;
    b.tSrc.value = this.a.texture; b.uDir.value.set(1 / this.a.width, 0);
    draw(gl, this.blur, this.b);
    b.tSrc.value = this.b.texture; b.uDir.value.set(0, 1 / this.a.height);
    draw(gl, this.blur, this.a);
  }

  dispose() { this.a.dispose(); this.b.dispose(); this.mat.dispose(); this.blur.dispose(); }
}

// Depth of field. The circle of confusion comes from world z, not view distance, because the
// playfield is the plane z = focusZ: everything within 2 m of it stays untouched. Alpha carries
// the signed amount of blur: positive behind the plane, negative in front of it.
const COC = /* glsl */`
${DEPTH}${LUMA}${SAFE}
uniform sampler2D tSrc;
uniform sampler2D tDepth;
uniform vec2 uTexel;
uniform vec4 uRowZ;   // camera matrix row: view space -> world z
uniform float uFocus;
float worldZ(vec2 uv) {
  float d = viewDist(textureLod(tDepth, uv, 0.0).r);
  return dot(uRowZ, vec4(viewPos(uv, d), 1.0));
}
void main() {
  vec3 sum = vec3(0.0);
  float ws = 0.0, z = -1e6;
  for (int i = 0; i < 4; i++) {
    vec2 o = vec2(float(i & 1) * 2.0 - 1.0, float(i >> 1) * 2.0 - 1.0) * uTexel;
    vec3 c = safe(textureLod(tSrc, vUv + o * 0.75, 0.0).rgb);
    float w = 1.0 / (1.0 + luma(c));
    sum += c * w;
    ws += w;
    z = max(z, worldZ(vUv + o * 0.5)); // the nearest surface decides, so focused edges stay whole
  }
  float d = z - uFocus;
  // the street's back wall and what stands before it stay crisp; the skyline goes soft
  float far = max(0.0, -d - 7.0), near = max(0.0, d - 3.0);
  outColor = vec4(sum / ws, d < 0.0 ? far / (far + 30.0) : -near / (near + 9.0));
}
`;

const GATHER = /* glsl */`
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uFar;   // largest blur radii in pixels of this target
uniform float uNear;
#define TAPS 16
void main() {
  vec4 c = textureLod(tSrc, vUv, 0.0);
  float own = c.a >= 0.0 ? c.a * uFar : -c.a * uNear;
  float reach = max(own, uNear);
  vec3 sum = c.rgb;
  float ws = 1.0, cover = 0.0, ang = 0.0;
  for (int i = 0; i < TAPS; i++) {
    float r = sqrt((float(i) + 0.5) / float(TAPS)) * reach;
    ang += 2.39996323;
    vec4 s = textureLod(tSrc, vUv + vec2(cos(ang), sin(ang)) * r * uTexel, 0.0);
    // what is behind or in focus never spreads over what is sharp; only the foreground may
    float size = s.a >= 0.0 ? min(s.a * uFar, own) : -s.a * uNear;
    float m = smoothstep(r - 1.0, r + 0.5, size) * step(0.05, size);
    sum += mix(sum / ws, s.rgb, m);
    ws += 1.0;
    cover += s.a < 0.0 ? m : 0.0;
  }
  float a = max(smoothstep(0.35, 1.35, own), clamp(cover * 2.2 / float(TAPS), 0.0, 1.0));
  outColor = vec4(sum / ws, a);
}
`;

export class DepthOfField {
  constructor(type) {
    this.enabled = false;
    this.amount = 1;       // look, set by the grade
    this.focusZ = 0;
    this.a = target(1, 1, type, { name: 'post.dof0' });
    this.b = target(1, 1, type, { name: 'post.dof1' });
    this.coc = shader('post.dofCoc', COC, {
      tSrc: { value: null }, tDepth: { value: null }, uTexel: { value: new THREE.Vector2() },
      uProj: { value: new THREE.Vector4() }, uRowZ: { value: new THREE.Vector4() }, uFocus: { value: 0 },
    });
    this.gather = shader('post.dofGather', GATHER, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uFar: { value: 0 }, uNear: { value: 0 } });
  }

  get texture() { return this.b.texture; }

  setSize(w, h) {
    this.a.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
    this.b.setSize(this.a.width, this.a.height);
  }

  render(gl, scene, proj, camera) {
    const u = this.coc.uniforms, e = camera.matrixWorld.elements;
    u.tSrc.value = scene.texture; u.tDepth.value = scene.depthTexture;
    u.uTexel.value.set(1 / scene.width, 1 / scene.height);
    u.uProj.value.copy(proj);
    u.uRowZ.value.set(e[2], e[6], e[10], e[14]);
    u.uFocus.value = this.focusZ;
    draw(gl, this.coc, this.a);
    const g = this.gather.uniforms, s = Math.min(this.a.width, this.a.height);
    g.tSrc.value = this.a.texture;
    g.uTexel.value.set(1 / this.a.width, 1 / this.a.height);
    g.uFar.value = s * 0.0062 * this.amount;
    g.uNear.value = s * 0.0085 * this.amount;
    draw(gl, this.gather, this.b);
  }

  dispose() { this.a.dispose(); this.b.dispose(); this.coc.dispose(); this.gather.dispose(); }
}
