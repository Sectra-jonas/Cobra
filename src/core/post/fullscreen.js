// Shared plumbing for the post chain: one full-screen triangle, a RawShaderMaterial factory
// (plain GLSL ES 3.00, so three prepends nothing and the programs do not depend on the render
// target) and the GLSL snippets several passes use.
import * as THREE from 'three';

const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const triangle = new THREE.BufferGeometry();
triangle.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const quad = new THREE.Mesh(triangle, null);
quad.frustumCulled = false;
quad.matrixAutoUpdate = false;

const VERT = /* glsl */`
precision highp float;
in vec3 position;
out vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

// highp samplers matter on mobile: mediump would quantise HDR colour and depth reads
const HEAD = /* glsl */`
precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 vUv;
out vec4 outColor;
`;

export const LUMA = /* glsl */`
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`;

// A single NaN/Inf pixel (bad normal, divide-by-zero in a material) would be smeared into big
// black blocks by any blur, so every read of the scene goes through this. It looks at the bits:
// some mobile compilers assume there are no NaNs and drop isnan().
export const SAFE = /* glsl */`
vec3 safe(vec3 c) { return any(greaterThanEqual(floatBitsToUint(c) & 0x7fffffffu, uvec3(0x7f800000u))) ? vec3(0.0) : clamp(c, 0.0, 64.0); }
`;

// Distance along the view axis (metres, positive) from a depth-buffer value of a perspective
// camera, and the view-space position. uProj = (1/P00, 1/P11, near, far).
export const DEPTH = /* glsl */`
uniform vec4 uProj;
float viewDist(float d) { return uProj.z * uProj.w / (uProj.w - d * (uProj.w - uProj.z)); }
vec3 viewPos(vec2 uv, float dist) { return vec3((uv * 2.0 - 1.0) * uProj.xy * dist, -dist); }
`;

/** Full-screen material. `opts.blend`: true = add onto the target. */
export function shader(name, fragment, uniforms, { defines = {}, blend = false } = {}) {
  const m = new THREE.RawShaderMaterial({
    name, uniforms, defines, glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: HEAD + fragment,
    depthTest: false, depthWrite: false, toneMapped: false,
    blending: blend ? THREE.CustomBlending : THREE.NoBlending,
  });
  if (blend) { m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneFactor; m.blendEquation = THREE.AddEquation; }
  return m;
}

/** Draws `material` over all of `target` (null = the canvas). */
export function draw(gl, material, target) {
  const auto = gl.autoClear;
  // Clearing first tells tile-based GPUs not to load the old contents; blending needs them.
  gl.autoClear = material.blending === THREE.NoBlending && target !== null;
  gl.setRenderTarget(target);
  quad.material = material;
  gl.render(quad, camera);
  gl.autoClear = auto;
}

/** Builds the programs of full-screen materials ahead of their first use. Resolves when linked. */
export function compile(gl, materials) {
  const scene = new THREE.Scene();
  for (const m of materials) scene.add(new THREE.Mesh(triangle, m));
  return gl.compileAsync(scene, camera);
}

export function target(w, h, type, { format = THREE.RGBAFormat, filter = THREE.LinearFilter, name = '' } = {}) {
  const rt = new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
    type, format, minFilter: filter, magFilter: filter, depthBuffer: false, generateMipmaps: false,
  });
  rt.texture.name = name;
  return rt;
}
