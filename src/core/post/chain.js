// The post chain: scene (HDR, MSAA per tier, depth when a pass wants it) -> ambient occlusion ->
// depth of field -> bloom with streaks and light shafts -> one final pass to the canvas.
//
//   low      scene, bloom from a quarter, final with FXAA
//   medium   + MSAA 2x, streaks, shafts (sun levels only)
//   high     + MSAA 4x, bloom from half, ambient occlusion, depth of field
//
// The scene target follows the dynamic resolution; the canvas, and the bloom and shaft targets
// with it, keep a fixed size until the window changes.
import * as THREE from 'three';
import { target, compile } from './fullscreen.js';
import { Bloom } from './bloom.js';
import { Shafts } from './shafts.js';
import { AO, DepthOfField } from './depthfx.js';
import { FinalPass } from './final.js';

/** Best renderable colour type: half float, or 8 bit where nothing else can be drawn into. */
export function hdrType(gl) {
  const ctx = gl.getContext();
  if (!gl.extensions.has('EXT_color_buffer_float') && !gl.extensions.has('EXT_color_buffer_half_float')) return THREE.UnsignedByteType;
  // the extension alone is not proof on every driver: ask for a real framebuffer
  const tex = ctx.createTexture(), fb = ctx.createFramebuffer();
  ctx.bindTexture(ctx.TEXTURE_2D, tex);
  ctx.texImage2D(ctx.TEXTURE_2D, 0, ctx.RGBA16F, 4, 4, 0, ctx.RGBA, ctx.HALF_FLOAT, null);
  ctx.bindFramebuffer(ctx.FRAMEBUFFER, fb);
  ctx.framebufferTexture2D(ctx.FRAMEBUFFER, ctx.COLOR_ATTACHMENT0, ctx.TEXTURE_2D, tex, 0);
  const ok = ctx.checkFramebufferStatus(ctx.FRAMEBUFFER) === ctx.FRAMEBUFFER_COMPLETE;
  ctx.bindFramebuffer(ctx.FRAMEBUFFER, null);
  ctx.bindTexture(ctx.TEXTURE_2D, null);
  ctx.deleteFramebuffer(fb);
  ctx.deleteTexture(tex);
  gl.resetState();
  return ok ? THREE.HalfFloatType : THREE.UnsignedByteType;
}

export class PostChain {
  constructor(gl) {
    this.gl = gl;
    this.type = hdrType(gl);
    const t = this.type;
    // scene.render, wrapped by tools/perf.py like the passes below
    this.renderPass = {
      scene: null, camera: null,
      render: (dst) => { gl.setRenderTarget(dst); gl.render(this.renderPass.scene, this.renderPass.camera); },
    };
    this.ao = new AO(t);
    this.dof = new DepthOfField(t);
    this.bloom = new Bloom(t);
    this.shafts = new Shafts(t);
    this.final = new FinalPass();
    this.scene = null;       // the main render target
    this.shed = 0;           // optional passes switched off by the frame governor
    this.depthFx = 1;        // 0 while something without depth covers the picture (the title logo)
    this.playfield = 1;      // 0 in cutscenes, where depth of field has no fixed plane to keep sharp
    this.streaks = 0;
    this.proj = new THREE.Vector4();
    this.fwd = new THREE.Vector3();
  }

  /** The target the scene is drawn into: shaders must be compiled for it (Game.warmGpu). */
  get renderTarget1() { return this.scene; }

  /** Applies a tier: which passes exist, MSAA, final-pass variant. Follow with setSize. */
  configure(tier) {
    this.tier = tier;
    const gl = this.gl, ctx = gl.getContext();
    this.ao.enabled = tier.ao;
    this.dof.enabled = tier.dof;
    this.shafts.enabled = tier.shafts;
    this.depth = tier.ao || tier.dof;
    let samples = tier.msaa;
    if (samples > 0 && this.type === THREE.HalfFloatType) {
      const ok = ctx.getInternalformatParameter(ctx.RENDERBUFFER, ctx.RGBA16F, ctx.SAMPLES);
      samples = Math.min(samples, ok && ok.length ? ok[0] : 0);
    }
    this.samples = samples;
    const w = this.scene?.width || 1, h = this.scene?.height || 1;
    this.scene?.depthTexture?.dispose();
    this.scene?.dispose();
    this.scene = new THREE.WebGLRenderTarget(w, h, {
      type: this.type, samples, generateMipmaps: false,
      // without a reader the depth is thrown away in tile memory, which phones notice
      resolveDepthBuffer: this.depth,
      depthTexture: this.depth ? new THREE.DepthTexture(w, h, THREE.UnsignedIntType) : null,
    });
    this.scene.texture.name = 'post.scene';
    this.final.material = samples > 0 ? this.final.plain : this.final.fxaa;
    this.shed = 0;
    this.cw = this.ch = 0; // the tier decides the fixed targets' sizes too
  }

  /** Scene pixels (dynamic) and canvas pixels (fixed per window size). */
  setSize(sw, sh, cw, ch) {
    this.scene.setSize(sw, sh);
    if (this.ao.enabled) this.ao.setSize(sw, sh);
    if (this.dof.enabled) this.dof.setSize(sw, sh);
    const u = this.final.uniforms;
    u.uTexel.value.set(1 / sw, 1 / sh);
    if (cw !== this.cw || ch !== this.ch) {
      this.cw = cw; this.ch = ch;
      this.bloom.setSize(cw, ch, this.tier.bloomScale);
      if (this.shafts.enabled) this.shafts.setSize(cw, ch, this.tier.bloomScale);
      u.uRes.value.set(cw, ch);
      u.uAspect.value = cw / ch;
      u.uGrainPx.value = Math.max(1, Math.round(Math.min(cw, ch) / 1000));
    }
  }

  get aoOn() { return this.ao.enabled && this.shed < 2 && this.ao.amount > 0; }
  get dofOn() { return this.dof.enabled && this.shed < 1 && this.dof.amount > 0; }

  render() {
    const gl = this.gl, cam = this.renderPass.camera, u = this.final.uniforms;
    const P = cam.projectionMatrix.elements;
    this.proj.set(1 / P[0], 1 / P[5], cam.near, cam.far);
    // Depth of field belongs to the side view of the playfield. Cinematic cameras look along the
    // street, where "2 m around z = 0" means nothing, so it fades out as the camera turns away.
    cam.getWorldDirection(this.fwd);
    const side = THREE.MathUtils.smoothstep(-this.fwd.z, 0.86, 0.96);
    const ao = this.aoOn ? this.ao.amount * this.depthFx : 0;
    const dof = this.dofOn ? side * this.depthFx * this.playfield : 0;
    this.shafts.update(cam, this.shed < 3 ? this.depthFx : 0);

    this.renderPass.render(this.scene);
    if (ao > 0.001) this.ao.render(gl, this.scene, this.proj);
    if (dof > 0.001) this.dof.render(gl, this.scene, this.proj, cam);
    this.bloom.streaks = this.tier.streaks ? this.streaks : 0;
    this.bloom.render(gl, this.scene, this.shafts);

    u.tScene.value = this.scene.texture;
    u.tBloom.value = this.bloom.texture;
    u.tAO.value = this.ao.texture;
    u.tDof.value = this.dof.texture;
    u.uAO.value = ao > 0.001 ? ao : 0;
    u.uDof.value = dof > 0.001 ? dof : 0;
    u.uBloom.value = this.bloom.mix;
    this.final.render(gl);
    gl.setRenderTarget(null);
  }

  /** Builds the programs of every tier's passes, so a change of quality in the pause menu has them. */
  compile() {
    const passes = [this.ao, this.dof, this.bloom, this.shafts, this.final];
    return compile(this.gl, new Set(passes.flatMap((p) => Object.values(p)).filter((v) => v?.isMaterial)));
  }

  /** Draws every pass of the tier once, so no program is first compiled during play. */
  prime() {
    const gl = this.gl, S = this.shafts;
    const cam = new THREE.PerspectiveCamera();
    cam.updateMatrixWorld();
    this.proj.set(1, 1, 0.3, 2000);
    const tiny = target(4, 4, THREE.UnsignedByteType, { name: 'post.prime' });
    gl.setRenderTarget(this.scene);
    gl.clear();
    if (this.ao.enabled) this.ao.render(gl, this.scene, this.proj);
    if (this.dof.enabled) this.dof.render(gl, this.scene, this.proj, cam);
    const streaks = this.bloom.streaks;
    this.bloom.streaks = this.tier.streaks ? 0.3 : 0;
    if (S.enabled) S.strength = 1;
    this.bloom.render(gl, this.scene, S);
    S.strength = 0;
    this.bloom.streaks = streaks;
    this.final.uniforms.tScene.value = this.scene.texture;
    this.final.uniforms.tBloom.value = this.bloom.texture;
    this.final.render(gl, tiny);
    gl.setRenderTarget(null);
    tiny.dispose();
  }
}
