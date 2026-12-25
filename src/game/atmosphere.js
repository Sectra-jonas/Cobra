// The air of a level: everything that sits between the camera and the set and gives the picture
// depth. Drifting mist cards, light cones under the lamps with dust in them, motes (dust, pollen,
// embers), sun shafts, far-off searchlights and traffic, and out-of-focus shapes close to the lens.
//
// Each layer is one instanced draw built with the level and animated in its shader; per frame the
// CPU only moves a handful of uniforms. Everything is on layer 1 (main camera only), so none of
// it is drawn a second time into the wet-street reflection. What a level shows, and in which
// colours, is its `atmos` header field:
//
//   atmos: {
//     ambient: '#..',                 light on smoke, dust and rain away from any lamp
//     lamps: { '#hex': { gain, dy, dz } }  adjusts every light source of that colour
//     windows: { gain, dy, dz }       the same for lamps set into a facade at street level
//     mist: [{ z, y, h, color, density, speed, glow }], nearest-to-most-important first
//     cones: [{ match, h, r, gain }]  which light sources get a visible cone (by source colour)
//     motes: { count, color, size, rise, sway, flicker, lit }
//     shafts: { color, gain, lean, from, to },  searchlights: { ... },  traffic: { ... },
//     front: 'city' | 'rural' | 'factory',      foreground silhouettes, tinted `frontColor`
//     frontTop: false              without those that hang into the top of the picture
//   }
import * as THREE from 'three';
import * as TX from '../core/textures.js';
import { fieldUniforms, FIELD_GLSL } from '../core/lightpool.js';
import { setCharacterLight } from '../actors/charmat.js';

const instanced = (attrs, count, geo = new THREE.PlaneGeometry(1, 1)) => {
  const g = new THREE.InstancedBufferGeometry();
  g.index = geo.index;
  g.setAttribute('position', geo.attributes.position);
  g.setAttribute('uv', geo.attributes.uv);
  for (const [name, size, data] of attrs) g.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(data), size));
  g.instanceCount = count;
  return g;
};

function layer(scene, name, geo, material, order) {
  const m = new THREE.Mesh(geo, material);
  m.name = `atmos-${name}`;
  m.frustumCulled = false;
  m.matrixAutoUpdate = false;
  m.renderOrder = order;
  m.layers.set(1);
  scene.add(m);
  return m;
}

const glsl = (uniforms, vertexShader, fragmentShader, additive = true) => new THREE.ShaderMaterial({
  uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
});

// ------------------------------------------------------------------- mist

// Wide cards standing in the world, one per depth, always wider than the frame at their distance
// (three times, so that their ends stay outside when a scene turns the camera).
// The noise is anchored to the world, so the camera travels through it.
function mist(scene, U, cards) {
  const at = [], move = [], col = [];
  for (const c of cards) {
    const k = new THREE.Color(c.color);
    at.push(c.z, c.y ?? 0, c.h, c.density);
    move.push(c.speed ?? 0.2, c.scale ?? 1, c.glow ?? 1, Math.random() * 10);
    col.push(k.r, k.g, k.b);
  }
  return layer(scene, 'mist', instanced([['aAt', 4, at], ['aMove', 4, move], ['aCol', 3, col]], cards.length), glsl(U, /* glsl */`
    attribute vec4 aAt, aMove;
    attribute vec3 aCol;
    uniform vec3 uCam;
    uniform float uSpread;
    varying vec3 vP;
    varying vec4 vMove;
    varying vec4 vCol;
    void main() {
      float d = uCam.z - aAt.x;
      vP = vec3(uCam.x + position.x * 2.0 * (d * uSpread * 3.0 + 6.0), aAt.y + (position.y + 0.5) * aAt.z, position.y + 0.5);
      vMove = aMove;
      vCol = vec4(aCol, aAt.w * smoothstep(1.5, 6.0, d));
      gl_Position = projectionMatrix * viewMatrix * vec4(vP.xy, aAt.x, 1.0);
    }`, /* glsl */`
    uniform sampler2D uNoise;
    uniform float uTime;
    varying vec3 vP;
    varying vec4 vMove;
    varying vec4 vCol;
    ${FIELD_GLSL}
    void main() {
      vec2 p = vec2(vP.x * 0.021, vP.y * 0.06) * vMove.y + vMove.w;
      float t = uTime * vMove.x * 0.02;
      float n = texture2D(uNoise, p + vec2(t, 0.0)).r * 0.6 + texture2D(uNoise, p * 2.3 + vec2(-t * 1.7, t * 0.6)).g * 0.4;
      float body = smoothstep(0.30, 0.74, n);
      // hugs the ground, fades out upward along a ragged line, never shows its lower edge nor the
      // line where it stands on the street
      float v = vP.z, top = 1.0 - smoothstep(0.15, 1.0, v + (0.5 - n) * 0.55);
      float a = vCol.a * top * smoothstep(0.0, 0.10, v) * smoothstep(0.0, 0.55, vP.y) * (0.35 + 0.85 * body);
      vec3 f = lightField(vP.xy);
      a *= 1.0 + min(0.9, dot(f, vec3(0.4))) * vMove.z;
      gl_FragColor = vec4(vCol.rgb * uFieldAmb + f * 0.55 * vMove.z, min(a, 0.85));
    }`, false), 2);
}

// ------------------------------------------------------------- lamp cones

// A camera-facing trapezoid of light per lamp; the volume is in the shading: a hot spine that
// widens and dies toward the ground, with haze and (in rain) falling streaks moving through it.
function cones(scene, U, lamps, wet) {
  const at = [], dim = [], col = [];
  for (const l of lamps) {
    at.push(l.src.pos.x + (l.dx || 0), l.y, l.src.pos.z + (l.dz ?? 0), l.h);
    dim.push(l.r0 ?? 0.16, l.r, l.gain);
    col.push(l.src.color.r, l.src.color.g, l.src.color.b, 1);
  }
  const geo = instanced([['aAt', 4, at], ['aDim', 3, dim], ['aCol', 4, col]], lamps.length);
  geo.attributes.aCol.setUsage(THREE.DynamicDrawUsage);
  const mesh = layer(scene, 'cones', geo, glsl({ ...U, uWet: { value: wet ? 1 : 0 } }, /* glsl */`
    attribute vec4 aAt, aCol;
    attribute vec3 aDim;
    varying vec4 vC; // x offset, v, r0, r1
    varying vec4 vCol;
    varying vec2 vW;
    void main() {
      float v = 0.5 - position.y, w = mix(aDim.x, aDim.y, v) * 1.25;
      vec3 p = vec3(aAt.x + position.x * 2.0 * w, aAt.y - v * aAt.w, aAt.z);
      vC = vec4(position.x * 2.0 * w, v, aDim.x, aDim.y);
      vCol = vec4(aCol.rgb * aDim.z, aCol.a);
      vW = p.xy;
      gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
    }`, /* glsl */`
    uniform sampler2D uNoise;
    uniform float uTime, uWet;
    varying vec4 vC;
    varying vec4 vCol;
    varying vec2 vW;
    void main() {
      float v = max(0.0, vC.y), w = mix(vC.z, vC.w, v), u = abs(vC.x) / w;
      float body = exp(-u * u * 2.6) * (1.0 - smoothstep(0.75, 1.15, u));
      float fall = 0.16 / (0.16 + v) * pow(max(0.0, 1.0 - v), 0.8);
      float haze = texture2D(uNoise, vW * vec2(0.11, 0.08) + vec2(uTime * 0.018, uTime * 0.006)).r;
      float rain = texture2D(uNoise, vec2(vW.x * 1.9 + vW.y * 0.3, vW.y * 0.10 + uTime * 1.1)).b;
      float k = body * fall * (0.45 + haze * 1.1) * mix(1.0, 0.55 + 0.95 * rain * rain, uWet * smoothstep(0.02, 0.2, v));
      gl_FragColor = vec4(vCol.rgb * k * vCol.a, 1.0);
    }`), 4);
  mesh.userData.lamps = lamps;
  return mesh;
}

// ------------------------------------------------------------------ motes

// Points that wrap around the camera (dust, pollen, embers) plus some pinned inside each cone.
function motes(scene, U, o, lamps, count) {
  const inCones = Math.min(lamps.length * 14, 420), n = count + inCones;
  const p = new Float32Array(n * 3), a = new Float32Array(n * 4), R = TX.rng(77);
  for (let i = 0; i < n; i++) {
    a[i * 4] = R(); a[i * 4 + 1] = 0.5 + R() * R(); a[i * 4 + 2] = R() * 6.28;
    if (i < count) { p[i * 3] = R(); p[i * 3 + 1] = R(); p[i * 3 + 2] = R(); a[i * 4 + 3] = 0; continue; }
    const l = lamps[i % lamps.length], v = 0.08 + R() * 0.8, w = l.r * (0.1 + v);
    p[i * 3] = l.src.pos.x + (R() - 0.5) * 1.3 * w; p[i * 3 + 1] = l.y - v * l.h; p[i * 3 + 2] = l.src.pos.z + (R() - 0.3) * w;
    a[i * 4 + 3] = 1 - v * 0.7;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('aM', new THREE.BufferAttribute(a, 4));
  const c = new THREE.Color(o.color ?? '#ffffff').multiplyScalar(o.gain ?? 1);
  const m = new THREE.Points(g, glsl({
    ...U, uColor: { value: c }, uSize: { value: o.size ?? 0.05 }, uRise: { value: o.rise ?? 0.05 }, uSway: { value: o.sway ?? 0.4 },
    uFlicker: { value: o.flicker ?? 0.5 }, uLit: { value: o.lit ?? 1 },
  }, /* glsl */`
    attribute vec4 aM; // id, size, phase, > 0: pinned in a cone
    uniform vec3 uCam, uColor;
    uniform float uTime, uSize, uRise, uSway, uFlicker, uLit, uPx;
    varying vec3 vCol;
    ${FIELD_GLSL}
    void main() {
      vec3 box = vec3(34.0, 11.0, 13.0), p;
      float t = uTime, sw = sin(t * (0.3 + aM.x * 0.5) + aM.z);
      if (aM.w > 0.0) p = position + vec3(sw * 0.22, sin(t * 0.4 + aM.z * 2.0) * 0.25, 0.0);
      else {
        vec3 lo = vec3(uCam.x - 17.0, uCam.y - 4.6, -3.0);
        p = position * box + vec3(sw * uSway + t * uSway * 0.35, t * uRise * (0.6 + aM.y), 0.0);
        p.xy = lo.xy + mod(p.xy - lo.xy, box.xy);
        p.z += lo.z;
      }
      vec4 mv = viewMatrix * vec4(p, 1.0);
      gl_Position = projectionMatrix * mv;
      float px = uSize * aM.y * uPx / -mv.z;
      gl_PointSize = clamp(px, 1.5, 24.0);
      // near motes are out of focus: larger and fainter; sub-pixel ones dim instead of blinking
      float a = min(1.0, px / 1.5) * (1.0 - uFlicker * (0.5 + 0.5 * sin(t * (1.0 + aM.x * 3.0) + aM.z * 5.0)));
      vec3 light = mix(vec3(1.0), uFieldAmb * 0.5 + lightField(p.xy) * 2.0, uLit);
      if (aM.w > 0.0) light = lightField(p.xy) * 2.5 * aM.w + 0.15;
      a *= smoothstep(uCam.y - 4.6, uCam.y - 3.6, p.y) * smoothstep(uCam.y + 6.4, uCam.y + 4.4, p.y) * step(0.02, p.y);
      vCol = uColor * light * a;
    }`, /* glsl */`
    varying vec3 vCol;
    void main() {
      float d = length(gl_PointCoord - 0.5) * 2.0;
      gl_FragColor = vec4(vCol * smoothstep(1.0, 0.15, d), 1.0);
    }`));
  m.name = 'atmos-motes';
  m.frustumCulled = false;
  m.matrixAutoUpdate = false;
  m.renderOrder = 5;
  m.layers.set(1);
  scene.add(m);
  return m;
}

// ------------------------------------------------------------- sun shafts

function shafts(scene, U, o, x0, x1) {
  const at = [], dim = [], R = TX.rng(o.seed ?? 31);
  for (let x = x0; x < x1; x += 2.5 + R() * 8) {
    for (let k = 0, n = 1 + Math.floor(R() * 3); k < n; k++) {
      at.push(x + k * (0.8 + R() * 1.6), 0, -1.6 + R() * 3.4, 0.35 + R() * 1.1);
      dim.push(o.lean * (0.9 + R() * 0.2), 0.35 + R() * 0.65, R() * 10);
    }
  }
  const n = at.length / 4;
  return layer(scene, 'shafts', instanced([['aAt', 4, at], ['aDim', 3, dim]], n), glsl({
    ...U, uColor: { value: new THREE.Color(o.color).multiplyScalar(o.gain ?? 1) }, uTop: { value: o.top ?? 11 },
  }, /* glsl */`
    attribute vec4 aAt; // x at the ground, -, z, half width
    attribute vec3 aDim; // lean (x per metre up), strength, seed
    uniform vec3 uCam;
    uniform float uTop;
    varying vec4 vS;
    void main() {
      float v = position.y + 0.5, y = v * uTop;
      vec3 p = vec3(aAt.x + aDim.x * y + position.x * 2.0 * aAt.w * mix(1.0, 0.6, v), y, aAt.z);
      vS = vec4(position.x * 2.0, v, aDim.y, aDim.z);
      gl_Position = abs(aAt.x - uCam.x) > 34.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(p, 1.0);
    }`, /* glsl */`
    uniform sampler2D uNoise;
    uniform vec3 uColor;
    uniform float uTime;
    varying vec4 vS;
    void main() {
      float e = 1.0 - vS.x * vS.x, n = texture2D(uNoise, vec2(vS.x * 0.10 + vS.w, vS.y * 0.12 - uTime * 0.006)).r;
      float a = e * e * vS.z * smoothstep(0.30, 0.72, n + 0.12 * sin(uTime * 0.2 + vS.w)) * smoothstep(0.0, 0.18, vS.y) * smoothstep(1.0, 0.55, vS.y);
      gl_FragColor = vec4(uColor * a, 1.0);
    }`), 3);
}

// ----------------------------------------------------------- far accents

// Two searchlights combing the clouds and a stream of headlights on a far flyover: a few quads
// behind the first rows of buildings, seen in the gaps and over the roofs.
function distance(scene, U, def) {
  const at = [], dim = [], col = [], kind = [];
  const s = def.searchlights, t = def.traffic;
  if (s) for (const b of s.beams) {
    const c = new THREE.Color(s.color).multiplyScalar(s.gain ?? 0.1);
    at.push(b.x, b.y ?? 0, b.z, b.h ?? 170); dim.push(b.phase ?? 0, b.speed ?? 0.13, b.sweep ?? 0.5); col.push(c.r, c.g, c.b); kind.push(0);
  }
  if (t) {
    const R = TX.rng(5);
    for (let i = 0; i < (t.count ?? 70); i++) {
      const out = i % 2, c = new THREE.Color(out ? '#ff2a16' : '#ffe2b0').multiplyScalar(out ? 1.6 : 2.4);
      at.push(R() * 260, t.y + (out ? 0.5 : 0), t.z - out * 3, out ? 0.34 : 0.46);
      dim.push((out ? -1 : 1) * (9 + R() * 4), R() * 10, 0); col.push(c.r, c.g, c.b); kind.push(1);
    }
  }
  if (!kind.length) return null;
  return layer(scene, 'distance', instanced([['aAt', 4, at], ['aDim', 3, dim], ['aCol', 3, col], ['aKind', 1, kind]], kind.length), glsl(U, /* glsl */`
    attribute vec4 aAt;
    attribute vec3 aDim, aCol;
    attribute float aKind;
    uniform vec3 uCam;
    uniform float uTime;
    varying vec4 vS;
    varying vec3 vCol;
    void main() {
      vec3 p;
      if (aKind < 0.5) { // beam: pivots at its lamp, fixed far away so it hardly moves with the camera
        float v = position.y + 0.5, an = sin(uTime * aDim.y + aDim.x) * aDim.z + sin(uTime * aDim.y * 0.37 + aDim.x * 3.0) * aDim.z * 0.4;
        vec2 q = vec2(position.x * 2.0 * mix(1.2, 13.0, v), v * aAt.w);
        p = vec3(uCam.x * 0.8 + aAt.x + q.x * cos(an) + q.y * sin(an), aAt.y - q.x * sin(an) + q.y * cos(an), aAt.z);
        vS = vec4(position.x * 2.0, v, 0.0, 0.0);
      } else {
        float x = mod(aAt.x + uTime * aDim.x - uCam.x, 260.0) - 130.0;
        p = vec3(uCam.x + x + position.x * aAt.w * 5.0, aAt.y + position.y * aAt.w * 2.6, aAt.z);
        vS = vec4(position.x * 2.0, position.y * 2.0, 1.0, 0.0);
      }
      vCol = aCol;
      gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
    }`, /* glsl */`
    varying vec4 vS;
    varying vec3 vCol;
    void main() {
      float a;
      if (vS.z < 0.5) { float e = 1.0 - vS.x * vS.x; a = e * e * pow(max(0.0, 1.0 - vS.y), 1.4) * smoothstep(0.0, 0.05, vS.y); }
      else a = pow(max(0.0, 1.0 - length(vS.xy * vec2(1.0, 1.0))), 2.2);
      gl_FragColor = vec4(vCol * a, 1.0);
    }`), 1);
}

// ------------------------------------------------------------- foreground

// Dark, defocused shapes between the camera and the street. Each theme is eight silhouettes drawn
// once on a canvas and blurred: 0-3 hang into the top of the frame, 4-7 stand along its bottom.
const TAU = Math.PI * 2;
const SHAPES = {
  city(c, R) {
    const wire = (y0, sag, y1, w) => { c.lineWidth = w; c.beginPath(); c.moveTo(-4, y0); c.quadraticCurveTo(128, (y0 + y1) / 2 + sag * 2, 260, y1); c.stroke(); };
    return [
      () => { wire(20, 26, 34, 5); wire(8, 34, 26, 3); wire(30, 18, 40, 4); for (const x of [60, 150, 210]) c.fillRect(x, 34 + Math.sin(x) * 6, 9, 14); },
      () => { wire(10, 40, 18, 5); c.lineWidth = 4; c.beginPath(); c.moveTo(120, 48); c.lineTo(120, 96); c.stroke(); c.beginPath(); c.moveTo(92, 124); c.quadraticCurveTo(120, 74, 148, 124); c.closePath(); c.fill(); },
      () => { c.fillRect(-4, 0, 264, 12); for (let x = 14; x < 256; x += 30) c.fillRect(x, 0, 6, 58); c.fillRect(-4, 56, 264, 9); },
      () => { wire(26, 20, 6, 6); wire(6, 30, 22, 3); c.save(); c.translate(168, 40); c.rotate(0.12); c.fillRect(-15, 0, 30, 76); for (const y of [14, 38, 62]) { c.beginPath(); c.arc(17, y, 10, -1.3, 1.3); c.fill(); } c.restore(); },
      () => { c.fillRect(-4, 170, 264, 14); c.fillRect(-4, 206, 264, 10); for (const x of [34, 128, 222]) c.fillRect(x - 6, 158, 12, 100); },
      () => { for (const x of [30, 226]) { c.beginPath(); c.arc(x, 150, 17, 0, TAU); c.fill(); c.fillRect(x - 12, 158, 24, 100); } c.lineWidth = 9; c.beginPath(); c.moveTo(30, 170); c.quadraticCurveTo(128, 232, 226, 170); c.stroke(); },
      () => { c.beginPath(); c.moveTo(66, 256); c.lineTo(66, 168); c.quadraticCurveTo(66, 146, 90, 146); c.lineTo(168, 146); c.quadraticCurveTo(192, 146, 192, 168); c.lineTo(192, 256); c.fill(); c.fillRect(58, 182, 142, 9); c.fillRect(112, 134, 32, 14); },
      () => { c.lineWidth = 5; for (let x = 6; x < 256; x += 22) { c.beginPath(); c.moveTo(x, 258); c.lineTo(x + R() * 6 - 3, 168 + R() * 10); c.stroke(); } c.fillRect(-4, 184, 264, 7); c.fillRect(-4, 236, 264, 7); },
    ];
  },
  rural(c, R) {
    const leaf = (x, y, l, a) => { c.save(); c.translate(x, y); c.rotate(a); c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(l * 0.5, -l * 0.32, l, 0); c.quadraticCurveTo(l * 0.5, l * 0.32, 0, 0); c.fill(); c.restore(); };
    const branch = (dir) => {
      c.lineWidth = 6; let x = dir > 0 ? -4 : 260, y = 14;
      for (let i = 0; i < 9; i++) { const nx = x + dir * 24, ny = y + 3 + R() * 9; c.beginPath(); c.moveTo(x, y); c.lineTo(nx, ny); c.stroke(); x = nx; y = ny; c.lineWidth = Math.max(1.5, c.lineWidth - 0.6);
        for (let k = 0; k < 9; k++) leaf(x + (R() - 0.5) * 26, y + (R() - 0.35) * 40, 16 + R() * 14, R() * TAU); }
    };
    const grass = (n, h, bend) => { for (let i = 0; i < n; i++) { const x = 20 + R() * 216, l = h * (0.55 + R() * 0.5), b = (R() - 0.4) * bend; c.lineWidth = 3 + R() * 3; c.beginPath(); c.moveTo(x, 260); c.quadraticCurveTo(x + b * 0.2, 256 - l * 0.6, x + b, 256 - l); c.stroke(); } };
    return [
      () => branch(1), () => branch(-1),
      // a bough reaching in from one side with a spray of leaves at its tip
      () => { branch(-1); for (let k = 0; k < 26; k++) leaf(60 + (R() - 0.5) * 80, 52 + (R() - 0.4) * 56, 18 + R() * 14, 1 + R() * 1.4); },
      () => { branch(1); },
      () => grass(46, 108, 70),
      () => { c.fillRect(112, 142, 26, 120); c.beginPath(); c.moveTo(108, 146); c.lineTo(125, 132); c.lineTo(142, 146); c.fill(); c.lineWidth = 3; for (const y of [170, 208]) { c.beginPath(); c.moveTo(-4, y - 4); c.quadraticCurveTo(64, y + 8, 125, y); c.quadraticCurveTo(190, y + 9, 260, y - 3); c.stroke(); } grass(16, 60, 40); },
      () => { grass(20, 70, 50); for (const [x, y] of [[74, 154], [134, 138], [188, 168]]) { c.lineWidth = 6; c.beginPath(); c.moveTo(x + 6, 260); c.quadraticCurveTo(x - 6, 210, x, y); c.stroke(); c.beginPath(); c.arc(x, y, 12, 0, TAU); c.fill(); for (let k = 0; k < 13; k++) leaf(x + Math.cos(k * 0.483) * 9, y + Math.sin(k * 0.483) * 9, 16, k * 0.483); leaf(x - 2, y + 48, 34, -0.5); leaf(x + 2, y + 66, 32, 3.5); } },
      () => { for (let i = 0; i < 24; i++) { const x = 16 + R() * 224, h = 78 + R() * 34, b = (R() - 0.3) * 30; c.lineWidth = 2.5; c.beginPath(); c.moveTo(x, 260); c.quadraticCurveTo(x, 220, x + b, 256 - h); c.stroke(); for (let k = 0; k < 6; k++) { leaf(x + b - 1, 256 - h + k * 6, 11, -0.9); leaf(x + b + 1, 256 - h + k * 6, 11, -2.2); } } },
    ];
  },
  factory(c) {
    const chain = (x, y0, y1, r) => { c.lineWidth = r * 0.55; for (let y = y0, k = 0; y < y1; y += r * 1.55, k++) { c.beginPath(); c.ellipse(x, y, k % 2 ? r * 0.28 : r * 0.72, r, 0, 0, TAU); c.stroke(); } };
    return [
      () => { chain(58, -6, 96, 10); chain(140, -6, 60, 10); chain(206, -6, 112, 8); },
      () => { c.fillRect(-4, 14, 264, 26); for (const x of [40, 190]) { c.fillRect(x, 6, 16, 42); } c.fillRect(-4, 52, 264, 8); c.beginPath(); c.arc(120, 66, 20, 0, TAU); c.lineWidth = 7; c.stroke(); c.fillRect(116, 40, 8, 26); },
      () => { chain(128, -6, 50, 9); c.fillRect(104, 48, 48, 34); c.lineWidth = 13; c.beginPath(); c.arc(128, 104, 19, -1.5, 2.6); c.stroke(); },
      () => { c.lineWidth = 6; for (let i = 0; i < 4; i++) { c.beginPath(); c.moveTo(-4, 8 + i * 5); c.bezierCurveTo(60, 50 + i * 16, 150, -6 + i * 12, 260, 24 + i * 6); c.stroke(); } },
      () => { c.fillRect(-4, 158, 264, 10); c.fillRect(-4, 198, 264, 7); for (const x of [30, 128, 226]) c.fillRect(x - 5, 158, 10, 100); c.fillRect(-4, 240, 264, 20); },
      () => { c.fillRect(-4, 196, 264, 34); for (const x of [58, 202]) c.fillRect(x - 9, 186, 18, 54); c.lineWidth = 8; c.beginPath(); c.arc(130, 160, 24, 0, TAU); c.stroke(); c.fillRect(126, 160, 8, 40); for (let k = 0; k < 3; k++) { c.save(); c.translate(130, 160); c.rotate(k * 1.047); c.fillRect(-24, -3, 48, 6); c.restore(); } },
      () => { for (const [x, h] of [[70, 100], [150, 84], [212, 108]]) { c.fillRect(x - 32, 256 - h, 62, h + 4); c.fillRect(x - 35, 256 - h, 68, 7); c.fillRect(x - 35, 256 - h * 0.55, 68, 6); } },
      () => { c.lineWidth = 12; for (let i = 0; i < 4; i++) { c.beginPath(); c.ellipse(128, 236 - i * 13, 74 - i * 5, 15, 0, 0, TAU); c.stroke(); } c.beginPath(); c.moveTo(190, 200); c.quadraticCurveTo(230, 150, 262, 168); c.stroke(); },
    ];
  },
};

const blurred = new Map();
function silhouettes(theme) {
  if (blurred.has(theme)) return blurred.get(theme);
  const C = 256, W = C * 4, H = C * 2, cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const c = cv.getContext('2d', { willReadFrequently: true });
  c.fillStyle = c.strokeStyle = '#fff';
  c.lineCap = 'round';
  SHAPES[theme](c, TX.rng(41)).forEach((draw, i) => {
    c.save();
    c.beginPath();
    c.rect((i % 4) * C, (i >> 2) * C, C, C);
    c.clip();
    c.translate((i % 4) * C, (i >> 2) * C);
    draw();
    c.restore();
  });
  const src = c.getImageData(0, 0, W, H).data;
  // canvas filters are missing on Safari: three passes of a small box blur, inside each cell
  let a = new Float32Array(W * H), b = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) a[i] = src[i * 4 + 3] / 255;
  const pass = (dx, dy, r) => {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const cx = x - (x % C), cy = y - (y % C);
      let s = 0;
      for (let k = -r; k <= r; k++) s += a[Math.min(cy + C - 1, Math.max(cy, y + k * dy)) * W + Math.min(cx + C - 1, Math.max(cx, x + k * dx))];
      b[y * W + x] = s / (2 * r + 1);
    }
    [a, b] = [b, a];
  };
  for (const r of [5, 4]) { pass(1, 0, r); pass(0, 1, r); }
  const out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (H - 1 - y) * W + x, v = a[y * W + x];
    // light catches the edges facing the street: density minus the density a little further in
    const inn = a[Math.min(H - 1, y + 5) * W + Math.min(W - 1, x + 3)];
    out[i * 4] = v * 255; out[i * 4 + 1] = Math.max(0, Math.min(1, (inn - v) * 1.6)) * 255; out[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(out, W, H);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  blurred.set(theme, t);
  return t;
}

function foreground(scene, U, theme, color, x0, x1, hang) {
  const R = TX.rng(theme.length * 13), at = [], dim = [];
  // y: how far each one reaches past the edge of the frame it belongs to
  for (let x = x0 + R() * 6; x < x1; x += 7 + R() * 11) {
    const a = [x, R() * 0.35, 11.5 + R() * 2.5, 2.8 + R() * 1.2], d = [Math.floor(R() * 4), R() < 0.5 ? -1 : 1, 1];
    if (hang) { at.push(...a); dim.push(...d); }
  }
  for (let x = x0 + R() * 6; x < x1; x += 5 + R() * 9) {
    at.push(x, R() * 0.4, 12.2 + R() * 2.4, 2.2 + R() * 0.8);
    dim.push(4 + Math.floor(R() * 4), R() < 0.5 ? -1 : 1, 0);
  }
  const n = dim.length / 3;
  const mesh = layer(scene, 'front', instanced([['aAt', 4, at], ['aDim', 3, dim]], n), glsl({
    ...U, uShapes: { value: silhouettes(theme) }, uColor: { value: new THREE.Color(color) },
  }, /* glsl */`
    attribute vec4 aAt; // x, overlap with the edge, z, size
    attribute vec3 aDim; // cell, mirror, hangs from the top
    uniform vec3 uCam;
    uniform vec3 uEdge; // tan of the bottom and top edge of the view, metres climbed
    varying vec2 vUv, vCell;
    varying vec3 vNdc;
    varying vec2 vP;
    void main() {
      float hang = aDim.z;
      // hung from the frame edge at its own depth, whatever the zoom and lens; from there it
      // moves like any other thing in the world when the camera rises
      float edge = uCam.y + mix(uEdge.x, uEdge.y, hang) * (uCam.z - aAt.z) - uEdge.z;
      vec3 p = vec3(aAt.x + position.x * aAt.w, edge + (aAt.y * (hang * 2.0 - 1.0)) + (position.y + 0.5 - hang) * aAt.w, aAt.z);
      vCell = vec2(mod(aDim.x, 4.0), 1.0 - floor(aDim.x * 0.25));
      vUv = vec2(position.x * aDim.y + 0.5, position.y + 0.5);
      vP = p.xy;
      gl_Position = abs(aAt.x - uCam.x) > 16.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(p, 1.0);
      vNdc = vec3(gl_Position.xy, gl_Position.w);
    }`, /* glsl */`
    uniform sampler2D uShapes;
    uniform vec3 uColor;
    uniform vec4 uHero;  // hero in clip space (xy), aspect, overall opacity
    uniform float uTopFade;
    varying vec2 vUv, vCell;
    varying vec3 vNdc;
    varying vec2 vP;
    ${FIELD_GLSL}
    void main() {
      vec2 n = vNdc.xy / vNdc.z;
      vec4 t = texture2D(uShapes, (vCell + clamp(vUv, 0.01, 0.99)) * vec2(0.25, 0.5));
      // only ever at the edges of the frame, and gone wherever somebody has to be seen
      float band = n.y > 0.0 ? smoothstep(0.62, 0.82, n.y) * uTopFade : 1.0 - smoothstep(-0.70, -0.50, n.y);
      float hero = smoothstep(0.16, 0.40, length((n - uHero.xy) * vec2(uHero.z, 1.0)));
      float a = t.r * band * hero * uHero.w * smoothstep(0.0, 0.03, vUv.x) * smoothstep(1.0, 0.97, vUv.x);
      vec3 c = uColor + (uFieldAmb * 0.10 + lightField(vP) * 0.16) * t.g;
      gl_FragColor = vec4(c, a * 0.9);
    }`, false), 9);
  mesh.material.depthTest = false; // nearer than anything else, and it reaches below the street
  return mesh;
}

// ------------------------------------------------------------------- build

const _v = new THREE.Vector3();

/**
 * Builds the level's air and hands the level's light to everything that reads it (character
 * light, light field, particles). Call after the level is built, before warmGpu.
 */
export function buildAtmosphere(game, def, tier) {
  const A = def.atmos || {}, scene = game.scene, parts = [];
  const len = def.length || 100;
  setCharacterLight(def);
  for (const [css, o] of Object.entries(A.lamps || {})) {
    const hex = new THREE.Color(css).getHex();
    for (const s of game.lights.sources) if (s.color.getHex() === hex) { s.intensity *= o.gain ?? 1; s.pos.y += o.dy ?? 0; s.pos.z += o.dz ?? 0; }
  }
  if (A.windows) for (const s of game.lights.sources) if (s.pos.z < -1 && s.pos.z > -1.7 && s.pos.y < 2.2) { s.intensity *= A.windows.gain; s.pos.y += A.windows.dy; s.pos.z += A.windows.dz; }
  game.lights.bakeField(-100, len + 60);
  fieldUniforms.uFieldAmb.value.set(A.ambient || '#8088a0');

  const U = {
    ...fieldUniforms,
    uTime: { value: 0 }, uCam: { value: new THREE.Vector3(0, 2.4, 22.5) }, uSpread: { value: 0.5 }, uPx: { value: 1300 },
    uEdge: { value: new THREE.Vector3() }, uNoise: { value: TX.noiseTexture(256, 121, 4, 6) }, uHero: { value: new THREE.Vector4(0, 0, 1.78, 1) }, uTopFade: { value: 1 },
  };

  const cards = (A.mist || []).slice(0, tier.fogLayers);
  if (cards.length) parts.push(mist(scene, U, cards));

  const lamps = [];
  for (const c of A.cones || []) {
    const hex = new THREE.Color(c.match).getHex();
    for (const src of game.lights.sources) {
      if (src.color.getHex() !== hex || src.pos.y < (c.minY ?? 1.5)) continue;
      const y = src.pos.y + (c.up ?? 0);
      lamps.push({ src, base: src.intensity, y, h: Math.min(c.h ?? 9, y - (c.floor ?? 0)), r: c.r, r0: c.r0, gain: c.gain, dx: c.dx, dz: c.dz, level: 1 });
    }
  }
  const coneMesh = lamps.length ? cones(scene, U, lamps, !!def.rain) : null;
  if (coneMesh) parts.push(coneMesh);
  if (A.motes) parts.push(motes(scene, U, A.motes, lamps, Math.round((A.motes.count ?? 120) * tier.particles)));
  if (A.shafts && tier.shafts) parts.push(shafts(scene, U, A.shafts, A.shafts.from ?? -10, A.shafts.to ?? len));
  if (A.searchlights || A.traffic) parts.push(distance(scene, U, A));
  const front = A.front && tier.foreground ? foreground(scene, U, A.front, A.frontColor || '#05060a', -14, len + 14, A.frontTop !== false) : null;
  if (front) parts.push(front);

  // where bullets leave holes: the front face of each solid prop, looked up once per solid here
  // (a raycast during play would stall the frame it lands in)
  game.particles.wet = !!def.rain;
  game.particles.wallAt = wallLookup(game);

  let show = 0, top = 1, focusY = 0, camX = 0;
  const high = (o) => { const b = o.body || o, y = b.y - focusY; return y > 2.6 && y < 8.5 && Math.abs(b.x - camX) < 14; };
  return {
    parts,
    update(dt, cam) {
      U.uTime.value += dt;
      U.uCam.value.copy(cam.position);
      U.uSpread.value = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * cam.aspect;
      const R = game.renderer;
      U.uPx.value = R.height * R.pixelRatio / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)));
      if (coneMesh) {
        // dying lamps take their cone with them
        const a = coneMesh.geometry.attributes.aCol;
        let dirty = false;
        for (let i = 0; i < lamps.length; i++) {
          const l = lamps[i], k = l.src.on ? Math.min(1, l.src.intensity / l.base) : 0;
          if (Math.abs(k - l.level) > 0.02) { l.level = k; a.setW(i, k); dirty = true; }
        }
        if (dirty) a.needsUpdate = true;
      }
      if (!front) return;
      // cinematics place the camera anywhere, so the foreground belongs to gameplay framing only;
      // on portrait screens every pixel of the narrow playfield is needed
      const play = game.state === 'play' && !game.camRig.override && game.camRig.blend < 0.02 && cam.aspect > 0.95;
      show = THREE.MathUtils.clamp(show + (play ? dt * 1.6 : -dt * 6), 0, 1);
      front.visible = show > 0.01;
      if (!front.visible) return;
      focusY = game.camRig.focus.y;
      camX = cam.position.x;
      const P = game.player.body, half = THREE.MathUtils.degToRad(cam.fov / 2);
      const pitch = Math.asin(cam.getWorldDirection(_v).y);
      U.uEdge.value.set(Math.tan(pitch - half), Math.tan(pitch + half), focusY);
      _v.set(P.x, P.y + 1, 0).project(cam);
      // up on the decks the whole frame is needed to read the next jump
      U.uHero.value.set(_v.x, _v.y, cam.aspect, show * THREE.MathUtils.clamp(1.9 - focusY, 0, 1));
      // somebody up on a high deck: clear the top of the frame
      let busy = P.y - focusY > 2.2;
      for (const e of game.enemies) if (e.alive && high(e)) busy = true;
      for (const p of game.pickups) if (!p.taken && high(p)) busy = true;
      if (game.boss?.alive && high(game.boss)) busy = true;
      top += ((busy ? 0.0 : 1) - top) * (1 - Math.exp(-4 * dt));
      U.uTopFade.value = top;
    },
  };
}

function wallLookup(game) {
  const ray = new THREE.Raycaster(), from = new THREE.Vector3(), back = new THREE.Vector3(0, 0, -1);
  const faces = [];
  for (const s of game.world.solids) {
    const src = game.builder.walkSrc.get(s);
    if (!src) continue;
    const y = (s.y0 + s.y1) / 2, w = s.x1 - s.x0, z = [];
    for (const side of [1, -1]) {
      let hit = null;
      for (const k of [0.12, 0.25, 0.5]) { // round things (barrels, hydrants) have no corner
        ray.set(from.set((side > 0 ? s.x0 : s.x1) + side * Math.min(k, w * 0.5), y, 30), back);
        hit ||= ray.intersectObject(src, true)[0];
      }
      z.push(hit ? hit.point.z : null);
    }
    faces.push({ s, z });
  }
  return (x, y, dir) => {
    for (const { s, z } of faces) if (y > s.y0 && y < s.y1 && x > s.x0 - 0.5 && x < s.x1 + 0.5) return z[dir > 0 ? 0 : 1];
    return null;
  };
}
