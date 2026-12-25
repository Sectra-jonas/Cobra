// Atmosphere: procedural sky dome, distant skyline with procedural windows,
// GPU rain, lightning, and a planar-reflection wet street.
import * as THREE from 'three';
import * as TX from './textures.js';
import { fieldUniforms, FIELD_GLSL } from './lightpool.js';

// ------------------------------------------------------------------ sky

export class Sky {
  constructor(scene, opts = {}) {
    this.uniforms = {
      uTop: { value: new THREE.Color(opts.top || '#05070f') },
      uMid: { value: new THREE.Color(opts.mid || opts.horizon || '#2a1a3a') }, // band between horizon and zenith
      uHorizon: { value: new THREE.Color(opts.horizon || '#2a1a3a') },
      uBottom: { value: new THREE.Color(opts.bottom || '#0b0a10') },
      uGlow: { value: new THREE.Color(opts.glow || '#ff6a2a') },       // city light pollution / sunset band
      uGlowAmt: { value: opts.glowAmt ?? 0.5 },
      uSunDir: { value: new THREE.Vector3(...(opts.sunDir || [0.3, 0.35, -1])).normalize() },
      uSunColor: { value: new THREE.Color(opts.sunColor || '#dfe8ff') },
      uSunSize: { value: opts.sunSize ?? 0.9994 },
      uSunAmt: { value: opts.sunAmt ?? 1 },                            // brightness of the disk and its halo
      uMoon: { value: opts.moon ? 1 : 0 },
      uStars: { value: opts.stars ?? 0 },
      uClouds: { value: opts.clouds ?? 0.5 },
      uCloudColor: { value: new THREE.Color(opts.cloudColor || '#3a2c40') },
      uCloudLit: { value: new THREE.Color(opts.cloudLit || '#ff8a4a') },
      uTime: { value: 0 },
      uNoise: { value: TX.noiseTexture(256, 121, 4, 6) },
      uLightning: { value: 0 },
      uBolt: { value: new THREE.Vector3(0, 0.2, -1) },                 // direction of the last strike
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: /* glsl */`
        varying vec3 vDir;
        void main() {
          vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
          vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position = p.xyww;
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uTop, uMid, uHorizon, uBottom, uGlow, uSunColor, uCloudColor, uCloudLit;
        uniform vec3 uSunDir, uBolt;
        uniform float uGlowAmt, uSunSize, uSunAmt, uMoon, uStars, uClouds, uTime, uLightning;
        uniform sampler2D uNoise;
        varying vec3 vDir;
        float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        void main() {
          vec3 d = normalize(vDir);
          float h = d.y, hc = clamp(h, 0.0, 1.0);
          vec3 S = normalize(uSunDir);
          float sd = max(dot(d, S), 0.0);
          // three-stop gradient: the gameplay camera only ever sees the lowest 20 degrees
          vec3 col = mix(uHorizon, uMid, smoothstep(0.03, 0.26, h));
          col = mix(col, uTop, smoothstep(0.16, 0.62, h));
          // forward scattering warms the whole side of the sky the sun is on
          col = mix(col, uSunColor * uGlow * 1.6 + uGlow * 0.15, (1.0 - uMoon) * uGlowAmt * 0.55 * pow(sd, 5.0) * exp(-hc * 3.0));
          col = mix(col, uBottom, smoothstep(0.0, -0.15, h));
          // horizon glow: a tight bright line of haze plus a wide falloff
          col += uGlow * uGlowAmt * (exp(-abs(h) * 9.0) * 0.42 + exp(-abs(h) * 34.0) * 0.3) * mix(1.0, 0.55 + 0.9 * sd, 1.0 - uMoon);

          // two cloud decks: high thin streaks and lower broken banks, both lit from the sun or
          // moon side (the density a step toward the light stands in for self-shadowing)
          float cover = 0.0;
          if (uClouds > 0.0 && h > -0.02) {
            vec2 pl = d.xz / (h + 0.10);
            vec2 toL = normalize(S.xz + 1e-4) * 0.045;
            vec2 u1 = pl * vec2(0.05, 0.16) + vec2(uTime * 0.0016, 0.0);
            float hi = smoothstep(0.46, 0.86, texture2D(uNoise, u1).g * 0.65 + texture2D(uNoise, u1 * 3.1 + 0.2).r * 0.35);
            hi *= smoothstep(0.02, 0.2, h) * 0.55 * uClouds;
            col = mix(col, mix(uCloudColor, uCloudLit, 0.35 + 0.65 * pow(sd, 3.0)), hi);
            vec2 u2 = pl * 0.17 + vec2(uTime * 0.004, 0.0);
            float n = texture2D(uNoise, u2).r * 0.62 + texture2D(uNoise, u2 * 2.7 + 0.3).g * 0.38;
            float nl = texture2D(uNoise, u2 + toL).r * 0.62 + texture2D(uNoise, (u2 + toL) * 2.7 + 0.3).g * 0.38;
            cover = smoothstep(0.42, 0.74, n) * uClouds * smoothstep(-0.02, 0.10, h);
            float lit = clamp(0.35 + (n - nl) * 5.0, 0.0, 1.0);
            float edge = smoothstep(0.9, 0.1, cover) * pow(sd, 8.0); // silver lining
            vec3 cc = mix(uCloudColor, uCloudLit, clamp(lit * (0.35 + 0.65 * pow(sd, 2.0)) + exp(-hc * 7.0) * 0.4, 0.0, 1.0));
            cc += uSunColor * edge * 0.7 * uSunAmt;
            float bolt = pow(max(dot(d, uBolt), 0.0), 26.0);
            cc += vec3(0.62, 0.70, 1.0) * uLightning * (0.35 + bolt * 5.0) * (0.4 + lit);
            col = mix(col, cc, cover);
          }
          // sun or moon, behind the clouds
          float veil = 1.0 - cover * 0.9;
          if (uMoon > 0.5) {
            float disk = smoothstep(uSunSize, uSunSize + 0.00012, dot(d, S));
            vec2 mp = (d.xy - S.xy) / sqrt(2.0 * (1.0 - uSunSize)); // -1..1 over the disk
            float seas = texture2D(uNoise, mp * 0.21 + 0.37).r * 0.7 + texture2D(uNoise, mp * 0.6 + 0.1).g * 0.3;
            float limb = sqrt(max(0.0, 1.0 - dot(mp, mp)));
            col = mix(col, uSunColor * (0.55 + 1.5 * smoothstep(0.35, 0.65, seas)) * (0.55 + 0.55 * limb) * uSunAmt, disk * veil);
            float ang = sqrt(max(0.0, 2.0 - 2.0 * dot(d, S)));
            float halo = exp(-ang * 22.0) * 0.34 + exp(-ang * 5.0) * 0.09;
            halo += 0.05 * smoothstep(0.035, 0.0, abs(ang - 0.36)); // ice ring
            col += uSunColor * halo * uSunAmt * (1.0 - disk) * (0.55 + 0.45 * veil);
          } else {
            float disk = smoothstep(uSunSize, uSunSize + 0.0003, dot(d, S));
            col += uSunColor * (disk * 4.0 * veil + pow(sd, 220.0) * 0.7 + pow(sd, 30.0) * 0.26) * uSunAmt;
          }
          if (uStars > 0.0 && h > 0.0) {
            vec3 sp = d * 380.0, si = floor(sp);
            float s = hash(si);
            float tw = 0.65 + 0.35 * sin(uTime * (1.5 + s * 4.0) + s * 40.0);
            float dot0 = smoothstep(0.75, 0.1, length(fract(sp) - 0.5));
            col += mix(vec3(0.7, 0.8, 1.0), vec3(1.0, 0.85, 0.7), hash(si + 9.0)) * step(0.9962, s) * dot0 * tw * uStars * 1.6 * smoothstep(0.02, 0.3, h) * (1.0 - cover);
          }
          float flash = pow(max(dot(d, uBolt), 0.0), 9.0);
          col += vec3(0.45, 0.52, 0.85) * uLightning * (0.18 + 0.8 * flash) * smoothstep(-0.1, 0.25, h);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(900, 48, 24), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 50; // after everything opaque: only the sky that shows is shaded
    scene.add(this.mesh);
  }
  update(dt, camera) {
    this.uniforms.uTime.value += dt;
    this.mesh.position.copy(camera.position);
  }
}

// --------------------------------------------------------------- skyline

// Distant buildings as one instanced mesh; windows are computed in the shader
// from world position so every building gets crisp procedural detail for free.
export function makeSkyline(scene, { x0 = -50, x1 = 400, z = -80, count = 60, minH = 20, maxH = 90, depth = 14, seed = 1, wall = '#0b0d14', fogColor = '#0a0c14', lit = 0.35, aviation = true, warm = 0.75, layerFade = 0.4, haze = '#1c1220' } = {}) {
  const R = TX.rng(seed);
  const geo = new THREE.BoxGeometry(1, 1, 1);
  geo.translate(0, 0.5, 0);
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uWall: { value: new THREE.Color(wall) },
      uLit: { value: lit },
      uWarm: { value: warm },
      uFade: { value: layerFade },
      uFogCol: { value: new THREE.Color(fogColor) },
      uHaze: { value: new THREE.Color(haze) },
      uTime: { value: 0 },
    }]),
    fog: true,
    vertexShader: /* glsl */`
      varying vec3 vW;
      varying vec3 vN;
      flat varying vec3 vSeed; // interpolated, it would drift by an ulp and flip the hashes
      varying vec3 vScale;
      #include <fog_pars_vertex>
      void main() {
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        vN = normalize(mat3(instanceMatrix) * normal);
        vSeed = instanceMatrix[3].xyz;
        vScale = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uWall;
      uniform float uLit, uWarm, uFade, uTime;
      uniform vec3 uFogCol, uHaze;
      varying vec3 vW;
      varying vec3 vN;
      flat varying vec3 vSeed;
      varying vec3 vScale;
      #include <fog_pars_fragment>
      float h21(vec2 p) { p = fract(p * vec2(234.34, 435.345)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
      void main() {
        float bseed = h21(vSeed.xz * 0.013);
        vec3 wall = uWall * (0.8 + bseed * 0.5);
        vec3 col = wall;
        vec2 fp = abs(vN.z) > 0.5 ? vW.xy : vW.zy;
        // per-building grid style
        vec2 cell = vec2(1.4 + bseed * 1.4, 3.2);
        vec2 g = fp / cell;
        vec2 gi = floor(g), gf = fract(g);
        // window edges soften to the pixel size, so far rows glow steadily instead of crawling
        vec2 aa = clamp(fwidth(g), 0.02, 0.5);
        vec2 w0 = smoothstep(vec2(0.18, 0.25) - aa, vec2(0.18, 0.25) + aa, gf) * (1.0 - smoothstep(vec2(0.82, 0.80) - aa, vec2(0.82, 0.80) + aa, gf));
        float win = w0.x * w0.y;
        float r = h21(gi + vSeed.xz);
        float on = step(1.0 - uLit * (0.6 + bseed * 0.8), r);
        // horizontal band buildings (office floors all lit)
        if (bseed > 0.82) on = step(0.35, h21(vec2(gi.y, vSeed.x)));
        vec3 wc = mix(vec3(0.55, 0.75, 1.0), vec3(1.0, 0.72, 0.42), step(1.0 - uWarm, h21(gi * 1.7 + 3.0)));
        wc *= 0.35 + pow(h21(gi * 2.3 + 7.0), 2.0) * 1.3; // most windows are dim, a few burn
        wc *= 0.75 + 0.45 * gf.y;                          // lit from the ceiling
        float top = vSeed.y + vScale.y;
        float roof = step(top - 0.6, vW.y);
        col += wall * 0.9 * step(0.5, vN.y); // roofs catch the sky
        col *= mix(0.72, 1.0, step(0.5, abs(vN.z))); // side walls fall into shade
        col = mix(col, wc * 2.0, win * on * (1.0 - roof) * step(0.5, abs(vN.z) + abs(vN.x)));
        // the odd curtain-wall tower wears a lit crown
        float crown = step(0.86, h21(vSeed.zx * 0.07)) * smoothstep(top - 5.0, top - 0.6, vW.y) * step(0.5, abs(vN.z));
        col += mix(vec3(0.9, 0.35, 0.2), vec3(0.25, 0.5, 0.9), step(0.93, h21(vSeed.zx * 0.07))) * crown * 0.35;
        // aviation light on tall buildings
        float blink = step(0.5, fract(uTime * 0.5 + bseed));
        if (vScale.y > 55.0 && vW.y > top - 0.8 && abs(vW.x - vSeed.x) < 0.6 && vN.z > 0.5) col += vec3(6.0, 0.2, 0.1) * blink;
        // aerial perspective: each row sits in its own haze, thickest and warmest down in the streets
        float low = exp(-max(vW.y, 0.0) * 0.045);
        col = mix(col, uFogCol + uHaze * low * 0.9, clamp(uFade + low * 0.45, 0.0, 0.94));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  const d = new THREE.Object3D();
  let x = x0;
  for (let i = 0; i < count; i++) {
    const w = 8 + R() * 18;
    const h = minH + Math.pow(R(), 1.6) * (maxH - minH);
    d.position.set(x + w / 2, 0, z - R() * depth);
    d.scale.set(w, h, 8 + R() * 10);
    d.updateMatrix();
    mesh.setMatrixAt(i, d.matrix);
    x += w + R() * 3;
    if (x > x1) x = x0 + R() * 20;
  }
  mesh.frustumCulled = false;
  scene.add(mesh);
  mesh.userData.update = (dt) => { mat.uniforms.uTime.value += dt; };
  return mesh;
}

// ------------------------------------------------------------------ rain

// One instanced draw in two depth layers: a dense curtain of fine streaks through the scene, and
// a few long, soft, fast ones close to the lens. The wind leans and drives both and comes in
// gusts, and every streak lights up in the colour of the lamps it falls past (the light field).
export class Rain {
  constructor(scene, { count = 6000, area = [64, 30, 24], color = '#9fb3d8', opacity = 0.3, wind = -0.16, speed = 24 } = {}) {
    const near = Math.round(count * 0.035);
    const geo = new THREE.InstancedBufferGeometry();
    const base = new THREE.PlaneGeometry(1, 1);
    geo.index = base.index;
    geo.attributes.position = base.attributes.position;
    geo.attributes.uv = base.attributes.uv;
    const off = new Float32Array(count * 4), kind = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      off[i * 4] = Math.random();
      off[i * 4 + 1] = Math.random();
      off[i * 4 + 2] = Math.random();
      off[i * 4 + 3] = 0.75 + Math.random() * 0.5;
      kind[i] = i < near ? 1 : 0;
    }
    geo.setAttribute('aOff', new THREE.InstancedBufferAttribute(off, 4));
    geo.setAttribute('aNear', new THREE.InstancedBufferAttribute(kind, 1));
    geo.instanceCount = count;
    this.wind = wind;
    this.gust = 0;
    this.uniforms = {
      ...fieldUniforms,
      uFall: { value: 0 },                            // metres fallen by a drop of speed 1
      uBlow: { value: 0 },                            // metres it was carried sideways
      uLean: { value: wind },
      uCenter: { value: new THREE.Vector3() },
      uArea: { value: new THREE.Vector3(...area) },
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
      uFlash: { value: 0 },
    };
    this.speed = speed;
    this.time = 0;
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */`
        attribute vec4 aOff;
        attribute float aNear;
        uniform float uFall, uBlow, uLean, uOpacity, uFlash;
        uniform vec3 uCenter, uArea, uColor;
        varying vec2 vUv;
        varying vec3 vCol;
        ${FIELD_GLSL}
        void main() {
          vUv = uv;
          vec3 area = mix(uArea, vec3(9.0, 7.0, 5.0), aNear);
          vec3 p = vec3(aOff.x * area.x + uBlow * aOff.w, aOff.y * area.y - uFall * aOff.w, aOff.z * area.z);
          // both layers wrap around the camera, but stay put in the world while it moves
          vec2 lo = uCenter.xy - area.xy * 0.5;
          p.xy = lo + mod(p.xy - lo, area.xy);
          p.z = uCenter.z - mix(9.5, 3.0, aNear) - p.z;
          float d = uCenter.z - p.z;
          // width grows with distance so far streaks never drop under a pixel and shimmer
          vec2 size = mix(vec2(0.006 + d * 0.0006, 0.55 + 0.45 * aOff.w), vec2(0.011, 0.75), aNear);
          vec3 q = vec3(position.x * size.x + position.y * size.y * uLean, position.y * size.y, 0.0);
          vec4 mv = viewMatrix * vec4(p + q, 1.0);
          gl_Position = projectionMatrix * mv;
          vec3 lit = uFieldAmb * 0.8 + lightField(p.xy) * (1.0 - aNear) * smoothstep(9.0, 2.0, abs(p.z)) * 1.6;
          float a = uOpacity * mix(1.0, 0.42, aNear) * smoothstep(1.0, 4.0, d) * (0.55 + 0.45 * aOff.w);
          vCol = uColor * (lit + uFlash * 2.2) * a;
          if (p.y < 0.0 && aNear < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // nothing falls through the street
        }`,
      fragmentShader: /* glsl */`
        varying vec2 vUv;
        varying vec3 vCol;
        void main() {
          float a = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.7, vUv.y) * (1.0 - abs(vUv.x - 0.5) * 2.0);
          gl_FragColor = vec4(vCol * a, 1.0);
        }`,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.layers.set(1);
    scene.add(this.mesh);
  }

  update(dt, camera, flash = 0) {
    this.time += dt;
    const t = this.time, U = this.uniforms;
    // gusts: slow swells with a sharper one now and then
    this.gust = 0.35 * Math.sin(t * 0.31) + 0.25 * Math.sin(t * 0.83 + 1.7) + 0.9 * Math.max(0, Math.sin(t * 0.19 + 4) * Math.sin(t * 0.47) - 0.35);
    const w = this.wind * (1 + this.gust);
    U.uFall.value += this.speed * dt;
    U.uBlow.value += -this.speed * w * dt;
    U.uLean.value = -w; // streaks lie along their velocity
    U.uCenter.value.copy(camera.position);
    U.uFlash.value = flash;
  }
}

// ------------------------------------------------------------- lightning

// Bolts are built with the level (a handful of branched shapes) and only picked, mirrored and
// placed during play. Flat ribbons that face the street are enough at 300 m.
export class Lightning {
  constructor(scene, sky, { min = 7, max = 18 } = {}) {
    this.sky = sky;
    this.next = 4 + Math.random() * 6;
    this.min = min; this.max = max;
    this.level = 0;
    this.seqT = 1;
    this.pulses = [[0, 1], [0.07, 0.35], [0.12, 0.9], [0.24, 0.55]]; // [start, strength] of the strokes
    this.uniforms = { uLevel: { value: 0 }, uGrow: { value: 1 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: 'attribute vec3 aB; varying vec3 vB; void main() { vB = aB; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      // aB: across the ribbon (-1..1), brightness, distance from the cloud 0..1
      fragmentShader: `uniform float uLevel, uGrow; varying vec3 vB;
        void main() {
          float a = abs(vB.x), core = smoothstep(0.28, 0.05, a), glow = pow(max(0.0, 1.0 - a), 3.0);
          float k = vB.y * uLevel * step(vB.z, uGrow);
          gl_FragColor = vec4((vec3(5.0, 5.2, 7.0) * core + vec3(0.5, 0.6, 1.4) * glow) * k, 1.0);
        }`,
    });
    this.bolts = [];
    for (let i = 0; i < 5; i++) {
      const m = new THREE.Mesh(boltGeometry(TX.rng(900 + i * 17)), mat);
      m.visible = false;
      m.frustumCulled = false;
      m.layers.set(1);
      scene.add(m);
      this.bolts.push(m);
    }
    this.bolt = this.bolts[0];
    this.onStrike = null;
  }

  strike(camera) {
    const dist = Math.random(), dx = (Math.random() - 0.5) * 150, z = -260 - dist * 160;
    this.bolt = this.bolts[(Math.random() * this.bolts.length) | 0];
    this.bolt.position.set(camera.position.x + dx, 0, z);
    this.bolt.scale.x = Math.random() < 0.5 ? -1 : 1;
    this.bolt.updateMatrix();
    this.sky.uniforms.uBolt.value.set(dx, 95, z - camera.position.z).normalize();
    this.seqT = 0;
    if (this.onStrike) this.onStrike(dist);
  }

  update(dt, camera) {
    this.next -= dt;
    if (this.next <= 0) {
      this.next = this.min + Math.random() * (this.max - this.min);
      this.strike(camera);
    }
    let lvl = 0;
    if (this.seqT < 0.6) {
      this.seqT += dt;
      for (const [t, a] of this.pulses) if (this.seqT >= t) lvl = Math.max(lvl, a * Math.exp(-(this.seqT - t) * 16));
    }
    this.level = lvl;
    this.uniforms.uLevel.value = lvl;
    this.uniforms.uGrow.value = Math.min(1, 0.25 + this.seqT * 22); // the leader races to the ground
    for (const b of this.bolts) b.visible = b === this.bolt && lvl > 0.04;
    this.sky.uniforms.uLightning.value = lvl;
  }
}

function boltGeometry(R) {
  const pos = [], data = [], idx = [];
  const ribbon = (pts, width, bright) => {
    const base = pos.length / 3;
    pts.forEach((p, i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / l, ny = (b[0] - a[0]) / l;
      const w = width * (1 - 0.6 * i / (pts.length - 1));
      for (const s of [-1, 1]) { pos.push(p[0] + nx * w * s, p[1] + ny * w * s, 0); data.push(s, bright * (1 - 0.5 * i / pts.length), 1 - p[1] / 130); }
      if (i) { const q = base + i * 2; idx.push(q - 2, q - 1, q, q - 1, q + 1, q); }
    });
  };
  const grow = (x, y, dir, len, width, bright, depth) => {
    const pts = [[x, y]], steps = Math.max(4, Math.round(len / 4));
    let a = dir;
    for (let i = 0; i < steps && y > 0; i++) {
      a += (R() - 0.5) * 1.1; a += (dir - a) * 0.35;
      x += Math.sin(a) * 4 + (R() - 0.5) * 1.6; y -= Math.cos(a) * 4;
      pts.push([x, y]);
      if (depth < 2 && R() < (depth ? 0.12 : 0.2)) grow(x, y, a + (R() < 0.5 ? -1 : 1) * (0.5 + R() * 0.5), len * (0.2 + R() * 0.3), width * 0.5, bright * 0.5, depth + 1);
    }
    if (pts.length > 2) ribbon(pts, width, bright);
  };
  grow(0, 130, (R() - 0.5) * 0.3, 160, 2.1, 1, 0);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aB', new THREE.Float32BufferAttribute(data, 3));
  g.setIndex(idx);
  return g;
}

// --------------------------------------------------------- wet street

const RIPPLE_GLSL = /* glsl */`
  float rh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  // expanding rings from raindrops, as a slope (xy) to bend the reflection with
  vec2 ripples(vec2 p, float t) {
    vec2 acc = vec2(0.0);
    for (int L = 0; L < 2; L++) {
      float sc = L == 0 ? 1.9 : 3.3;
      vec2 q = p * sc + float(L) * 7.3;
      vec2 ci = floor(q);
      for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
        vec2 c = ci + vec2(i, j);
        float r = rh(c);
        float ph = fract(t * (0.7 + r * 0.5) + r);
        vec2 ctr = c + vec2(rh(c + 1.3 + floor(t * (0.7 + r * 0.5) + r)), rh(c + 7.1));
        vec2 dv = q - ctr;
        float d = length(dv), front = ph * 0.9;
        float ring = sin((d - front) * 42.0) * smoothstep(front - 0.22, front - 0.04, d) * smoothstep(front + 0.02, front - 0.02, d) * (1.0 - ph) * (1.0 - ph);
        acc += dv / (d + 1e-3) * ring;
      }
    }
    return acc;
  }
`;

const _n = new THREE.Vector3(0, 1, 0), _plane = new THREE.Plane(), _planePos = new THREE.Vector3(), _camPos = new THREE.Vector3();
const _view = new THREE.Vector3(), _look = new THREE.Vector3(), _target = new THREE.Vector3(), _rot = new THREE.Matrix4();
const _clip = new THREE.Vector4(), _q = new THREE.Vector4();

export class WetGround {
  /**
   * Applies planar wet reflections to `materials` (MeshStandardMaterials of meshes lying in y = planeY).
   * scale: size of the reflection relative to the frame (tier.reflections); 0 skips the
   * mirrored scene pass altogether and leaves the environment map's reflections on the water.
   */
  constructor(renderer, { planeY = 0, scale = 0.5, strength = 0.85, rain = 1, puddleScale = 0.07, coverage = 0.55, tint = '#ffffff' } = {}) {
    this.renderer = renderer;
    this.planeY = planeY;
    this.enabled = scale > 0;
    this.scale = scale || 0.25;
    const s = renderer.getDrawingBufferSize(new THREE.Vector2());
    this.rt = new THREE.WebGLRenderTarget(this.enabled ? Math.max(2, s.x * scale) : 2, this.enabled ? Math.max(2, s.y * scale) : 2, {
      type: THREE.HalfFloatType, generateMipmaps: this.enabled, minFilter: this.enabled ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter, magFilter: THREE.LinearFilter,
    });
    this.camera = new THREE.PerspectiveCamera();
    this.camera.layers.set(0);
    this.texMatrix = new THREE.Matrix4();
    this.uniforms = {
      uRefl: { value: this.rt.texture },
      uTexMatrix: { value: this.texMatrix },
      uPuddle: { value: TX.puddleMask({ coverage }) },
      uWaves: { value: TX.noiseNormal(256, 111, 8, 3) },
      uTime: { value: 0 },
      uRain: { value: rain },
      uReflStrength: { value: this.enabled ? strength : 0 },
      uPuddleScale: { value: puddleScale },
      uReflTint: { value: new THREE.Color(tint) },
      // mip levels are counted from the reflection's own size: keep the blur the same width on
      // screen whatever scale the tier renders it at
      uLodBias: { value: Math.log2(this.scale / 0.5) },
    };
    this.meshes = [];
    this.size = new THREE.Vector2();
  }

  apply(mesh) {
    const mat = mesh.material;
    const U = this.uniforms;
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, U);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform mat4 uTexMatrix; varying vec4 vReflUv; varying vec3 vWPos;')
        .replace('#include <project_vertex>', '#include <project_vertex>\n vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vReflUv = uTexMatrix * vec4(vWPos, 1.0);');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform sampler2D uRefl; uniform sampler2D uPuddle; uniform sampler2D uWaves;
          uniform float uTime, uRain, uReflStrength, uPuddleScale, uLodBias; uniform vec3 uReflTint;
          varying vec4 vReflUv; varying vec3 vWPos;
          ${RIPPLE_GLSL}`)
        // standing water: the mask is sharpened to a shoreline and broken up at small scale, with
        // a wide damp margin around it where the asphalt is only dark and glossy
        .replace('#include <map_fragment>', `#include <map_fragment>
          float pudRaw = texture2D(uPuddle, vWPos.xz * uPuddleScale).r;
          float shore = (texture2D(uWaves, vWPos.xz * 0.45).r - 0.5) * 0.5;
          float pud = smoothstep(0.42, 0.62, pudRaw + shore * (1.0 - pudRaw) * pudRaw * 4.0);
          float damp = smoothstep(0.0, 0.5, pudRaw + shore * 0.3);
          diffuseColor.rgb *= mix(mix(0.92, 0.6, damp), 0.3, pud);`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor * mix(0.82, 0.55, damp), 0.045, pud);`)
        .replace('#include <opaque_fragment>', `
          {
            vec2 rip = ripples(vWPos.xz, uTime) * uRain;
            // two crossing trains of wavelets keep still water alive
            vec2 wav = (texture2D(uWaves, vWPos.xz * 0.21 + uTime * vec2(0.021, 0.013)).xy + texture2D(uWaves, vWPos.xz * 0.37 - uTime * vec2(0.017, 0.023)).xy - 1.0);
            vec2 slope = rip * 0.011 * (0.25 + pud) + wav * mix(0.05, 0.011, pud) + normal.xy * 0.012 * (1.0 - pud);
            vec2 ruv = vReflUv.xy / vReflUv.w + slope * vec2(0.6, 1.0);
            // roughness-aware blur; on rough ground also a vertical smear, the long wet streaks
            // under every lamp
            float lod = max(0.0, mix(1.4 + roughnessFactor * 3.4, 0.25, pud) + uLodBias);
            float smear = 0.05 * (1.0 - pud);
            vec3 refl = textureLod(uRefl, ruv, lod).rgb * 0.5 + textureLod(uRefl, ruv + vec2(0.0, smear), lod + 0.5).rgb * 0.25 + textureLod(uRefl, ruv - vec2(0.0, smear), lod + 0.5).rgb * 0.25;
            refl = min(refl, vec3(12.0)) * uReflTint;
            vec3 vn = normalize(vec3(slope * 2.0, 0.0) + normalize(normal));
            float ndv = clamp(dot(vn, normalize(vViewPosition)), 0.0, 1.0);
            float fres = 0.04 + 0.96 * pow(1.0 - ndv, 3.6);
            float amt = min(0.96, uReflStrength * mix(0.32 * (0.6 + damp * 0.6), 1.12, pud) * fres);
            outgoingLight = outgoingLight * (1.0 - amt * 0.7) + refl * amt;
          }
          #include <opaque_fragment>`);
    };
    mat.customProgramCacheKey = () => 'wetground2';
    mat.needsUpdate = true;
    this.meshes.push(mesh);
  }

  resize() {
    if (!this.enabled) return;
    const s = this.renderer.getDrawingBufferSize(this.size);
    this.rt.setSize(Math.max(2, Math.floor(s.x * this.scale)), Math.max(2, Math.floor(s.y * this.scale)));
  }

  update(dt, scene, camera) {
    this.uniforms.uTime.value += dt;
    if (!this.enabled) return;
    // Re-rendered every other frame (it costs as much CPU as the main pass). The puddles sample
    // it through the matrix of the camera it was rendered from, so static scenery stays
    // world-locked in between and only moving things lag a frame - invisible in a blurred,
    // rippled reflection. Camera cuts and jumps re-render immediately.
    const cut = !this.camPos || this.camPos.distanceToSquared(camera.position) > 0.25 || this.camFov !== camera.fov;
    if (!cut && !this.stale) { this.stale = true; return; }
    this.stale = false;
    (this.camPos ||= new THREE.Vector3()).copy(camera.position);
    this.camFov = camera.fov;
    const renderer = this.renderer;
    _planePos.set(camera.position.x, this.planeY, 0);
    _camPos.copy(camera.position);
    if (_camPos.y < this.planeY) return;
    _view.copy(_planePos).sub(_camPos).reflect(_n).negate().add(_planePos);
    _rot.extractRotation(camera.matrixWorld);
    _look.set(0, 0, -1).applyMatrix4(_rot).add(_camPos);
    _target.copy(_planePos).sub(_look).reflect(_n).negate().add(_planePos);
    const vc = this.camera;
    vc.position.copy(_view);
    vc.up.set(0, 1, 0).applyMatrix4(_rot).reflect(_n);
    vc.lookAt(_target);
    vc.far = camera.far;
    vc.near = camera.near;
    vc.updateMatrixWorld();
    vc.projectionMatrix.copy(camera.projectionMatrix);
    this.texMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.texMatrix.multiply(vc.projectionMatrix).multiply(vc.matrixWorldInverse);
    // oblique near plane clip
    _plane.setFromNormalAndCoplanarPoint(_n, _planePos);
    _plane.applyMatrix4(vc.matrixWorldInverse);
    const clip = _clip.set(_plane.normal.x, _plane.normal.y, _plane.normal.z, _plane.constant);
    const pm = vc.projectionMatrix.elements;
    _q.set(
      (Math.sign(clip.x) + pm[8]) / pm[0],
      (Math.sign(clip.y) + pm[9]) / pm[5],
      -1.0,
      (1.0 + pm[10]) / pm[14],
    );
    clip.multiplyScalar(2.0 / clip.dot(_q));
    pm[2] = clip.x; pm[6] = clip.y; pm[10] = clip.z + 1.0 - 0.003; pm[14] = clip.w;

    for (const m of this.meshes) m.visible = false;
    const prevRT = renderer.getRenderTarget();
    const prevShadow = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(scene, vc);
    renderer.setRenderTarget(prevRT);
    renderer.shadowMap.autoUpdate = prevShadow;
    for (const m of this.meshes) m.visible = true;
  }
}
