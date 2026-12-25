// Attack telegraphs: a small sign over the attacker that closes as the blow lands, and thin aim
// lines for shooters. Two shapes, so the colour code also reads without colour:
//   pale open ring closing on a dot      -> can be interrupted, hit them first
//   red solid fang shape, ring in spikes -> cannot be stopped, get out of the way
// Everything is pooled and in the scene from load, so nothing is built or compiled mid-fight.
import * as THREE from 'three';

const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';

const SIGN_FRAG = /* glsl */`
  uniform vec3 uColor; uniform float uK; uniform float uHeavy; uniform float uA;
  varying vec2 vUv;
  float ring(float d, float r, float w) { return smoothstep(w, w * 0.35, abs(d - r)); }
  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float d = length(p), a = d > 0.001 ? atan(p.y, p.x) : 0.0;
    // the closing ring: smooth for pale, six spikes for red
    float r = mix(0.94, 0.40, uK);
    float spike = uHeavy * 0.13 * (abs(fract(a / 6.28318 * 6.0) * 2.0 - 1.0) - 0.5);
    float s = ring(d + spike, r, mix(0.085, 0.12, uHeavy));
    // the core: a dot, or a pair of fangs pointing down
    float dotc = smoothstep(0.2, 0.13, d);
    vec2 q = vec2(abs(p.x) - 0.17, p.y);
    float fang = step(-0.32, q.y) * step(q.y, 0.24) * smoothstep(0.03, -0.01, abs(q.x) - 0.15 * (q.y + 0.32) / 0.56);
    float core = mix(dotc, fang, uHeavy);
    float m = max(s, core);
    // dark halo so the sign holds up against bright skies
    float halo = max(smoothstep(0.24, 0.04, abs(d - r)), smoothstep(0.62, 0.2, d)) * 0.55;
    float flash = smoothstep(0.82, 1.0, uK);
    vec3 col = uColor * (1.0 + flash * 1.6);
    float al = max(m, halo * (1.0 - m)) * uA;
    if (al < 0.01) discard;
    gl_FragColor = vec4(mix(vec3(0.01, 0.01, 0.015), col, m), al);
  }`;

const LINE_FRAG = /* glsl */`
  uniform vec3 uColor; uniform float uK; uniform float uA;
  varying vec2 vUv;
  void main() {
    float e = 1.0 - abs(vUv.y - 0.5) * 2.0;
    // dashes run toward the target and close up into a solid line as the shot nears
    float dash = mix(smoothstep(0.35, 0.5, fract(vUv.x * 22.0 - uK * 6.0)), 1.0, smoothstep(0.55, 0.85, uK));
    float al = e * dash * (0.35 + 0.65 * uK) * uA * (1.0 - vUv.x * 0.55);
    if (al < 0.01) discard;
    gl_FragColor = vec4(uColor * (0.8 + uK * 1.2), al);
  }`;

// Where a lobbed bomb comes down: a ring on the floor with a second one closing onto it.
const MARK_FRAG = /* glsl */`
  uniform vec3 uColor; uniform float uK; uniform float uA;
  varying vec2 vUv;
  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float d = length(p), a = d > 0.001 ? atan(p.y, p.x) : 0.0;
    float seg = step(0.3, fract(a / 6.28318 * 12.0));
    float m = smoothstep(0.05, 0.02, abs(d - 0.93)) * seg + smoothstep(0.07, 0.02, abs(d - mix(0.93, 0.1, uK)));
    m += smoothstep(1.0, 0.2, d) * 0.18;
    float al = clamp(m, 0.0, 1.0) * uA;
    if (al < 0.01) discard;
    gl_FragColor = vec4(uColor * (0.7 + uK * 0.8), al);
  }`;

export const PALE = new THREE.Color(1.5, 1.9, 2.3), RED = new THREE.Color(4.2, 0.35, 0.22);

const signGeo = new THREE.PlaneGeometry(1, 1), lineGeo = new THREE.PlaneGeometry(1, 1).translate(0.5, 0, 0), markGeo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
signGeo.userData.shared = lineGeo.userData.shared = markGeo.userData.shared = true;

function make(geo, frag, order) {
  const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({
    uniforms: { uColor: { value: PALE.clone() }, uK: { value: 0 }, uHeavy: { value: 0 }, uA: { value: 1 } },
    vertexShader: VERT, fragmentShader: frag, transparent: true, depthWrite: false, depthTest: false,
  }));
  m.visible = false;
  m.renderOrder = order;
  m.frustumCulled = false;
  m.userData.used = false;
  return m;
}

export class Tells {
  constructor(game, signs = 7, lines = 5, marks = 5) {
    this.game = game;
    this.signs = [];
    this.lines = [];
    this.marks = [];
    this.drops = [];         // marks that outlive the throw, until the bomb goes off
    const g = new THREE.Group();
    g.name = 'tells';
    for (let i = 0; i < signs; i++) { const m = make(signGeo, SIGN_FRAG, 21); this.signs.push(m); g.add(m); }
    for (let i = 0; i < lines; i++) { const m = make(lineGeo, LINE_FRAG, 20); this.lines.push(m); g.add(m); }
    for (let i = 0; i < marks; i++) { const m = make(markGeo, MARK_FRAG, 4); m.material.depthTest = true; this.marks.push(m); g.add(m); }
    game.scene.add(g);
  }

  // Attackers call these every frame of a wind-up; whatever was not claimed is hidden in flush().
  sign(x, y, k, heavy) {
    const m = this.signs.find((s) => !s.userData.used);
    if (!m) return;
    m.userData.used = true;
    m.visible = true;
    // keep a readable size on small screens
    const h = this.game.renderer.height || 720;
    const s = (heavy ? 0.86 : 0.72) * Math.max(1, Math.min(1.7, 620 / h)) * (1 + 0.25 * Math.max(0, 1 - k * 6));
    m.position.set(x, y + s * 0.3, 0.7);
    m.scale.set(s, s, 1);
    const u = m.material.uniforms;
    u.uColor.value.copy(heavy ? RED : PALE);
    u.uK.value = Math.max(0, Math.min(1, k));
    u.uHeavy.value = heavy ? 1 : 0;
    u.uA.value = Math.min(1, k * 8);
  }

  line(x, y, angle, len, k, heavy) {
    const m = this.lines.find((s) => !s.userData.used);
    if (!m) return;
    m.userData.used = true;
    m.visible = true;
    m.position.set(x, y, 0.3);
    m.rotation.z = angle;
    m.scale.set(len, (heavy ? 0.13 : 0.08) * Math.max(1, Math.min(1.8, 620 / (this.game.renderer.height || 720))), 1);
    const u = m.material.uniforms;
    u.uColor.value.copy(heavy ? RED : PALE);
    u.uK.value = Math.max(0, Math.min(1, k));
    u.uA.value = Math.min(1, k * 6);
  }

  mark(x, y, r, k) {
    const m = this.marks.find((s) => !s.userData.used);
    if (!m) return;
    m.userData.used = true;
    m.visible = true;
    m.position.set(x, y + 0.05, 0.2);
    m.scale.set(r, 1, r * 0.7);
    const u = m.material.uniforms;
    u.uColor.value.copy(RED);
    u.uK.value = Math.max(0, Math.min(1, k));
    u.uA.value = Math.min(1, k * 5);
  }

  /** Keeps a mark burning for `t` seconds (game time) while the bomb is on its way. */
  drop(x, y, r, t) { this.drops.push({ x, y, r, t, life: t }); }

  flush(dt = 0) {
    for (const d of this.drops) { d.t -= dt; if (d.t > 0) this.mark(d.x, d.y, d.r, 1 - d.t / d.life * 0.6); }
    if (this.drops.length && this.drops.some((d) => d.t <= 0)) this.drops = this.drops.filter((d) => d.t > 0);
    for (const list of [this.signs, this.lines, this.marks]) for (const m of list) { m.visible = m.userData.used; m.userData.used = false; }
  }
}
