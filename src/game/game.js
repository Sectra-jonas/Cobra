// Game orchestrator: owns the scene for the current level and runs gameplay.
import * as THREE from 'three';
import { World, moveBody } from './physics.js';
import { Particles, setParticleScale } from '../core/particles.js';
import { LightPool } from '../core/lightpool.js';
import { Sky, makeSkyline, Rain, Lightning, WetGround } from '../core/environment.js';
import { CameraRig } from './camera.js';
import { Player } from './player.js';
import { Enemy, Pram, prewarmEnemies, freeRigs, ENEMY_TYPES } from './enemies.js';
import { Ingrid } from './ingrid.js';
import { Pickup, pickupWarmSet } from './pickups.js';
import { Projectiles, WEAPONS, projectileWarmSet } from './combat.js';
import { SUMMONS } from './boss.js';
import { Poses } from '../actors/rig.js';
import { Traffic, Helicopter } from './ambient.js';
import { LevelBuilder, loadProps } from './level.js';
import { buildAccents } from './accents.js';
import { buildAtmosphere } from './atmosphere.js';
import { resolveQuality } from '../core/quality.js';
import { texturesIn, uploadTextures, evictTextures, setRelief, breathe } from '../core/textures.js';
import { input } from '../core/input.js';
import { sound } from '../core/sound.js';
import { settings } from '../core/settings.js';
import { StyleMeter, RANKS } from './style.js';
import { Destructibles } from './destructibles.js';
import { Squad } from './squad.js';
import { Tells } from './tells.js';
import { Nav } from './nav.js';

export const DIFFICULTY = {
  cop: { id: 'cop', name: 'COP', damage: 0.6, enemyHp: 0.8, enemySpeed: 0.9, enemyCooldown: 1.3, playerDamage: 1.2, spawn: 0.75 },
  zombie: { id: 'zombie', name: 'ZOMBIE SQUAD', damage: 1, enemyHp: 1, enemySpeed: 1, enemyCooldown: 1, playerDamage: 1, spawn: 1 },
  cobra: { id: 'cobra', name: 'COBRA', damage: 1.5, enemyHp: 1.2, enemySpeed: 1.1, enemyCooldown: 0.75, playerDamage: 0.9, spawn: 1.3 },
};

const LIFE_FIRST = 20000, LIFE_STEP = 60000; // points: about one life a section, so that losing one counts
const WAVE_REST = 1.2; // s between the last man but one going down and the next wave

function makeEnvMap(renderer, colors) {
  const s = new THREE.Scene();
  s.background = new THREE.Color(colors.bg || '#05060a');
  const room = new THREE.Mesh(new THREE.BoxGeometry(20, 10, 20), new THREE.MeshBasicMaterial({ color: colors.room || '#0b0c12', side: THREE.BackSide }));
  s.add(room);
  for (const p of colors.panels || []) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.h), new THREE.MeshBasicMaterial({ color: new THREE.Color(p.color).multiplyScalar(p.i || 3), side: THREE.DoubleSide }));
    m.position.set(...p.pos);
    m.lookAt(0, 0, 0);
    s.add(m);
  }
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(s, 0.04);
  pm.dispose();
  for (const m of s.children) { m.geometry.dispose(); m.material.dispose(); }
  return rt; // dispose it with the level
}

// The shadow pass draws every caster with one shared depth material and only re-picks its
// program (face side, instancing, map / alpha test copied from the caster) when some other
// parameter changes, so which depth variants exist depends on draw order: a pram's double-sided
// hood drawn right after an instanced mesh compiled a new one mid-game. Stand-ins for every
// combination, compiled with the level, cover any order. They must cast shadows: drawn only as
// ordinary meshes they compile the fogged variants, and the shadow pass (no scene, no fog) uses
// fog-less ones, which then existed only if the level's own casters happened to hit each order.
let depthStandIns = null;
function shadowDepthVariants() {
  if (depthStandIns) return depthStandIns;
  const g = new THREE.Group();
  const geo = new THREE.PlaneGeometry(0.01, 0.01);
  const tex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  tex.needsUpdate = true;
  for (const side of [THREE.FrontSide, THREE.BackSide, THREE.DoubleSide]) {
    for (const [map, alphaTest] of [[null, 0], [tex, 0], [tex, 0.5]]) {
      const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side, map, alphaTest });
      g.add(new THREE.Mesh(geo, m), new THREE.InstancedMesh(geo, m, 1));
    }
  }
  for (const c of g.children) c.castShadow = true;
  depthStandIns = g;
  return g;
}

const _p = new THREE.Vector3();

// Motion streaks at the edges of the picture for his fastest moves (renderer.speed).
const RUSH = { airDash: 0.7, slide: 0.45, roll: 0.35, dive: 0.7 };

export class Game {
  constructor(renderer, hud, levels) {
    this.renderer = renderer;
    this.hud = hud;
    this.levels = levels;
    this.camRig = new CameraRig(renderer.width / renderer.height); // never 0/0, even in a hidden container
    this.state = 'idle';
    this.difficulty = DIFFICULTY.zombie;
    this.hi = 50000;
    this.onProgress = null; // called with 0..1 while a level is built: for a loading bar
    try { this.hi = Math.max(this.hi, parseInt(localStorage.getItem('cobra.hi') || '0', 10) || 0); } catch (e) { /* storage blocked */ }
    this.timeScale = 1;
    this.slowT = 0;
    this.stopT = 0;
    this.timers = [];
    this.propsPromise = loadProps().then((p) => { this.props = p; return p; });
    this.onLevelComplete = null;
    this.onGameOver = null;
    this.onVictory = null;
    renderer.onContextLost = () => { if (this.state === 'play') this.togglePause(); };
    renderer.onContextRestored = () => this.restoreGpu();
  }

  // After a lost WebGL context three.js uploads geometry and textures again by itself; only what
  // was rendered on the GPU (the environment map) must be remade. True = play can go on.
  async restoreGpu() {
    this.restoring = true; // a level that is ready meanwhile starts paused (main.js)
    // a gamepad can resume behind the message
    const pause = () => { if (this.state === 'play' && input.mode === 'game') this.togglePause(); };
    let loadId = 0;
    try {
      pause();
      while (this.loading) await new Promise((r) => setTimeout(r, 100)); // the level on its way comes first
      if (!this.scene) return false;
      pause();
      loadId = this.loadId;
      this.loading = true; // nothing is drawn until the textures are back
      this.envRT = makeEnvMap(this.renderer.gl, this.def.env || {}); // the old one went with the context
      this.scene.environment = this.envRT.texture;
      const { extra, rigs } = this.pooled; // people, cars and pickups still to come went with it as well
      await this.warmGpu(extra.filter((o) => !o.parent), rigs);
    } finally {
      if (loadId === this.loadId) this.loading = false; // or a level load has taken over
      this.restoring = false;
    }
    return true;
  }

  newGame(difficulty = 'zombie') {
    this.difficultyName = DIFFICULTY[difficulty] ? difficulty : 'zombie';
    this.difficulty = DIFFICULTY[this.difficultyName];
    this.score = 0;
    this.lives = 3;
    this.nextLife = LIFE_FIRST;
    this.levelIndex = 0;
    this.totalKills = 0;
  }

  // ------------------------------------------------------------ time
  /**
   * Runs `fn` after `seconds` of game time. Replaces setTimeout for everything in play: it waits
   * while the game is paused, stretches with slow motion and dies with the level.
   */
  after(seconds, fn) {
    const t = { t: seconds, fn };
    this.timers.push(t);
    return t;
  }

  tickTimers(dt) {
    if (!this.timers.length) return;
    const list = this.timers;
    let fired = false;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (t.done) continue;
      t.t -= dt;
      if (t.t <= 0) {
        t.done = fired = true;
        t.fn();
        if (this.timers !== list) return;    // the level was left from inside a callback
      }
    }
    if (fired) this.timers = list.filter((t) => !t.done);
  }

  get combo() { return this.style ? this.style.mult : 1; }

  // ------------------------------------------------------------ loading
  /** Builds a level. Resolves to its definition, or to null when a newer load has taken over. */
  async loadLevel(index) {
    const loadId = this.loadId = (this.loadId || 0) + 1;
    this.loading = true;
    await this.propsPromise;
    await this.warming; // an older load hands the pooled models back first
    if (loadId !== this.loadId) return null;
    this.dispose();
    // Building a level takes seconds. Between its parts the page gets to draw and take input;
    // false: another load has started meanwhile.
    const next = async (done) => { this.onProgress?.(done); await breathe(); return loadId === this.loadId; };
    this.levelIndex = index;
    const def = this.levels[index];
    const scene = new THREE.Scene();
    // the root never moves: without this every render recomputes all ~3000 world matrices
    // (static props opt out via matrixAutoUpdate, but a dirty root forces its whole tree);
    // render() updates the graph once per frame for both the reflection and the main pass
    scene.matrixAutoUpdate = false;
    scene.matrixWorldAutoUpdate = false;
    this.scene = scene;
    this.world = new World();
    this.world.minX = def.minX ?? -6;
    this.world.maxX = def.length + 6;
    this.renderer.reviewQuality?.(); // `auto` may step down here, and only here
    const tier = this.renderer.quality ?? resolveQuality(this.renderer.gl);
    setParticleScale(tier.particles);
    if (setRelief(tier.relief)) evictTextures(this.oldTextures); // clones would hold on to the old size
    this.renderer.gl.shadowMap.type = tier.softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    this.particles = new Particles(scene);
    this.lights = new LightPool(scene, def.lightPool ?? tier.lights);
    this.projectiles = new Projectiles(this);
    this.countShots();
    this.style = new StyleMeter(this);
    this.squad = new Squad(this);
    this.tells = new Tells(this);
    this.destructibles = new Destructibles(this);
    this.stats = { time: 0, kills: 0, damage: 0, hurts: 0, deaths: 0, shots: 0, shotHits: 0, finishers: 0, perfectDodges: 0, bestRank: 0 };
    this.dmgNums = [];
    this.numBudget = 4;
    this.lastKill = -9;
    this.lowHp = 0;
    this.beatT = 0;
    this.lastHp = 100;
    this.fadeIn = 0;
    this.renderer.rageLook = this.renderer.lowHealth = this.renderer.speed = 0;
    this.slowT = this.stopT = 0;
    this.heard = 1;
    sound.setSlowMo(1);
    this.drive = this.driveSet = 0.3;
    this.sparePlayer = false;
    this.exitNagT = 0;
    this.outroStats = null;
    this.tipGap = 0;
    this.enemies = [];
    this.prams = [];
    this.pickups = [];
    this.kills = 0;
    this.burgers = new Set();
    this.time = 0;
    this.spawnT = 3;
    this.exitOpen = false;
    this.lock = null;
    this.bossActive = false;
    this.bossStarted = false;
    this.boss = null;
    this.finaleHook = null;
    this.arenaBurgers = null;
    this.fl1 = this.fl2 = this.fl3 = this.fl4 = this.fl5 = false;
    this.outroIn = this.outroDoor = this.outroEngine = this.outroDone = false;
    this.exitCar = null;
    this.startCar = null;
    this.introDressing = null;
    this.hud.boss(null);

    // atmosphere
    scene.fog = new THREE.FogExp2(def.fog.color, def.fog.density);
    scene.background = new THREE.Color(def.fog.color);
    this.envRT = makeEnvMap(this.renderer.gl, def.env || {});
    scene.environment = this.envRT.texture;
    scene.environmentIntensity = def.envIntensity ?? 0.6;
    this.sky = new Sky(scene, def.sky);
    const hemi = new THREE.HemisphereLight(def.hemi.sky, def.hemi.ground, def.hemi.intensity);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(def.sun.color, def.sun.intensity);
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(this.renderer.quality?.shadowSize ?? 2048);
    const sc = sun.shadow.camera;
    sc.left = -26; sc.right = 26; sc.top = 18; sc.bottom = -12; sc.near = 1; sc.far = 140;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.03;
    scene.add(sun, sun.target);
    this.sun = sun;
    this.sunDir = new THREE.Vector3(...def.sun.dir).normalize();
    this.sunBase = def.sun.intensity;
    if (def.fill) {
      const fill = new THREE.DirectionalLight(def.fill.color, def.fill.intensity);
      fill.position.set(...def.fill.dir).multiplyScalar(50);
      scene.add(fill);
    }

    for (const sl of def.skyline || []) {
      const m = makeSkyline(scene, { x0: -160, x1: def.length + 120, ...sl, fogColor: def.fog.color, count: sl.count || 80 });
      this.levelUpdaters = this.levelUpdaters || [];
      (this.skylineMeshes ||= []).push(m);
    }
    this.rain = def.rain ? new Rain(scene, { count: Math.round(6000 * tier.rain), ...def.rainOpts }) : null;
    this.lightning = def.lightning ? new Lightning(scene, this.sky) : null;
    if (this.lightning) this.lightning.onStrike = (dist) => {
      this.after(0.3 + dist * 2.2, () => sound.thunder(dist));
    };
    this.wet = def.wet ? new WetGround(this.renderer.gl, { strength: def.wet.strength ?? 0.85, coverage: def.wet.coverage ?? 0.55, rain: def.rain ? 1 : 0, scale: tier.reflections }) : null;

    // build
    if (!await next(0.02)) return null;
    const L = new LevelBuilder(this, def, this.props || {});
    this.builder = L;
    def.build(L, this);
    if (!await next(0.1)) return null;
    if (L.missing.size) console.warn('[cobra] missing props:', [...L.missing].join(', '));
    this.nav = new Nav(this.world);
    if (def.accents) scene.add(buildAccents(this.world, L, def.accents));
    if (this.wet) for (const m of L.wetMeshes || []) this.wet.apply(m);
    if (new URLSearchParams(location.search).has('debug')) this.drawColliders();

    // ambient life
    this.traffic = def.traffic ? new Traffic(this, def.traffic) : null;
    this.heli = def.helicopter ? new Helicopter(this, def.helicopter) : null;
    if (!await next(0.12)) return null;

    // actors
    this.player = new Player(this);
    this.player.reset(true);
    this.player.spawnAt(def.start.x, def.start.y);
    this.checkpoint = { x: def.start.x, y: def.start.y };
    if (!await next(0.13)) return null;
    this.ingrid = new Ingrid(this);
    this.ingrid.setSpots(L.ingridSpots);
    if (!await next(0.14)) return null;
    this.ingridTrigger = def.ingridTrigger ?? def.length * 0.3;
    for (const b of L.burgers) this.pickups.push(new Pickup(this, 'burger', b.x, b.y, { weapon: b.weapon }));
    for (const p of L.pickups) this.pickups.push(new Pickup(this, p.kind, p.x, p.y));
    this.particles.floorAt = (x, y) => { const g = this.world.groundAt(x, y); return isFinite(g) ? g : -20; };
    this.particles.onShellBounce = (it) => sound.sfx('shell', { x: it.x, volume: 0.25 });
    this.atmosphere = buildAtmosphere(this, def, tier); // needs every lamp, pickup and prop of the level

    this.camRig.setBounds(this.world.minX, this.world.maxX);
    this.camRig.minY = 0;
    this.camRig.snap(def.start.x, def.start.y);
    this.renderer.setGrade(def.grade || {});
    this.hud.update(0, this.hudState());
    if (!await next(0.15)) return null;
    const foes = prewarmEnemies(this, def.boss ? SUMMONS : []);
    if (!await next(0.2)) return null;
    this.pooled = { extra: [...foes.extra, ...(this.traffic?.pool || []), projectileWarmSet(), pickupWarmSet()], rigs: [...foes.rigs, this.ingrid.rig] };
    await this.warmGpu(this.pooled.extra, this.pooled.rigs);
    if (loadId !== this.loadId) return null;
    this.loading = false;
    this.state = 'play';
    this.tipT = 0;
    this.tips = this.makeTips(index);
    sound.playMusic(def.music || 'city');
    sound.setAmbience(def.ambience || null);
    sound.setMusicIntensity(0.3);
    return def;
  }

  /**
   * First-time prompts, one idea each. `at`: earliest moment in seconds; `when`: the situation it
   * is about, so a prompt turns up when it is useful; `now`: a warning, which does not wait for a
   * status line to finish. `text` is read when shown, because the names depend on the device in use
   * at that moment; the HUD draws what is in brackets as a keycap.
   */
  makeTips(index) {
    this.tipGap = 0;
    const K = (a) => `[${input.glyph(a)}]`;
    const thumbs = () => input.device === 'touch', press = () => (thumbs() ? 'TAP' : 'PRESS');
    const P = this.player, near = (d) => this.enemies.some((e) => e.alive && Math.abs(e.body.x - P.body.x) < d);
    const sign = (heavy) => this.tells.signs.some((m) => m.visible && m.material.uniforms.uHeavy.value === heavy);
    const rage = { at: 8, when: () => P.rage >= 1, text: () => `COLD BLOOD IS READY — ${press()} ${K('rage')} TO SLOW THE WORLD`, dur: 3.6 };
    const above = () => { const b = this.missingBurger(); return b && Math.abs(b.x - P.body.x) < 8 && b.y > P.body.y + 2; };
    if (index === 0) return [
      { at: 0.6, text: () => `${K('move') === '[STICK]' ? 'DRAG THE ' : ''}${K('move')} TO RUN`, dur: 2.4 },
      { at: 3, when: () => near(12), text: () => `TAP ${K('fire')} TO STRIKE — KEEP TAPPING FOR A COMBO` },
      { at: 3, when: above, text: () => 'BURGERS HIDE WEAPONS — LOOK UP, ONE IS CLOSE BY' },
      { at: 4, when: () => sign(1), text: () => `RED FANGS MEAN GET CLEAR — ${press()} ${K('dodge')} TO ROLL`, dur: 3.6 },
      { at: 5, text: () => `THE WAY OUT TAKES FOUR BURGERS, INGRID AND ${this.def.quota} OF THE GANG`, dur: 4 },
      { at: 5, when: () => P.body.onGround && this.world.ladderAt(P.body.x, P.body.y + 0.1, 1.2)?.y1 > P.body.y + 1, text: () => `HOLD ${K('up')} TO CLIMB THE LADDER` },
      { at: 7, text: () => `HOLD ${K('jump')} TO ${thumbs() ? 'GO' : 'JUMP'} HIGHER` },
      { at: 10, when: () => sign(0), text: () => 'PALE RINGS MEAN HIT FIRST — A BLOW STOPS THE ATTACK' },
      { at: 12, when: () => WEAPONS[P.weapon] && !WEAPONS[P.weapon].melee, text: () => (thumbs() ? `DRAG ${K('fire')} TO AIM WHERE YOU LIKE` : `AIM WITH THE ${K('aim')}`), dur: 3.4 },
      { at: 14, when: () => this.enemies.some((e) => e.canFinish && Math.abs(e.body.x - P.body.x) < 5), text: () => 'HE IS REELING — GET CLOSE AND STRIKE TO FINISH HIM', dur: 3 },
      rage,
      { at: 18, when: () => this.missingBurger(), text: () => 'THE BURGER MARKER LEADS TO YOUR NEXT WEAPON', dur: 3.4 },
      { at: 20, when: () => P.grenades > 0 && near(12), text: () => (thumbs() ? `TAP ${K('grenade')} FOR A GRENADE` : `PRESS ${K('grenade')} TO THROW A GRENADE`) },
      { at: 24, when: () => P.body.onGround && P.body.y > 2.5, text: () => `${K('down')} + ${K('jump')} TO DROP DOWN A FLOOR` },
      { at: 32, when: () => near(14) && this.destructibles.list.some((d) => d.kind === 'drum' && d.alive && Math.abs(d.x - P.body.x) < 12), text: () => 'RED DRUMS BLOW UP — SET ONE OFF WHEN THEY STAND CLOSE', dur: 3.4 },
      { at: 36, when: () => near(12) && Math.abs(P.body.vx) > 4, text: () => `${K('down') === '[↓]' ? 'PRESS' : 'PULL'} ${K('down')} AT A RUN TO SLIDE INTO THEIR LEGS`, dur: 3.4 },
    ];
    if (index === 1) return [
      { at: 0.5, now: true, when: () => this.enemies.some((e) => e.alive && e.bike && (P.body.x - e.body.x) * e.facing > 8), text: () => `ENGINES — HOLD ${K('jump')} TO LET THE BIKE PASS UNDER YOU`, dur: 3.2 },
      { at: 12, text: () => 'MIX YOUR MOVES — VARIETY RAISES YOUR STYLE RANK', dur: 3.4 },
      { at: 8, when: () => this.enemies.some((e) => e.armor > 0 && Math.abs(e.body.x - P.body.x) < 9), text: () => 'SCALE PLATING — GRENADES CRACK IT FASTEST' },
      rage,
    ];
    // the long jump goes with the first pool and again with the last, a good second before the rim
    return [
      { at: 3, now: true, when: () => P.body.x > 44 && P.body.x < 60, text: () => `MOLTEN METAL AHEAD — HOLD ${K('jump')} FOR A LONG JUMP`, dur: 3.6 },
      { at: 3, now: true, when: () => P.body.x > 112 && P.body.x < 130, text: () => `${press()} ${K('dodge')} IN MID-AIR TO DASH FORWARD`, dur: 3.4 },
      { at: 3, now: true, when: () => P.body.x > 170 && P.body.x < 187, text: () => `MORE MOLTEN METAL — RUN UP AND HOLD ${K('jump')}`, dur: 3.4 },
      rage,
    ];
  }

  // three.js compiles shaders and uploads meshes/textures lazily, on first draw. On D3D
  // (ANGLE + FXC) a lit-material shader takes 100-400 ms to compile, so every enemy type,
  // prop or effect seen for the first time froze the game. Before play, every program the
  // level can use is compiled in parallel (KHR_parallel_shader_compile) for the render-target
  // output the pipeline really draws into (compiling for the canvas gives other, tone-mapped
  // variants), then one frame is drawn with everything visible and unculled so all meshes,
  // textures and shadow-depth variants are GPU-resident. `extra` are objects that only enter
  // the scene during play; `rigs` also get their fade-out (transparent) variants compiled.
  // While the driver compiles, this thread computes the textures a slice at a time, and those
  // only the level before this one used leave the GPU.
  warmGpu(extra, rigs) {
    const run = this.warmUp(extra, rigs);
    this.warming = run.catch(() => {}); // the caller hears about errors
    return run;
  }

  async warmUp(extra, rigs) {
    const R = this.renderer, gl = R.gl, scene = this.scene, cam = this.camRig.cam;
    const loadId = this.loadId, wanted = () => loadId === this.loadId;
    const t0 = performance.now();
    const tmp = new THREE.Group();
    tmp.add(shadowDepthVariants());
    for (const o of extra) tmp.add(o);
    for (const r of rigs) if (r && !r.root.parent) tmp.add(r.root);
    scene.add(tmp);
    // lights keep their effective visibility: the light count is part of every program
    const lit = new Map();
    scene.traverse((o) => {
      if (!o.isLight) return;
      let v = true;
      for (let p = o; p; p = p.parent) if (!p.visible) { v = false; break; }
      lit.set(o, v);
    });
    const saved = [];
    scene.traverse((o) => {
      saved.push([o, o.visible, o.frustumCulled]);
      o.visible = lit.has(o) ? lit.get(o) : true;
      o.frustumCulled = false;
    });
    const compile = () => {
      const prev = gl.getRenderTarget();
      gl.setRenderTarget(R.composer.renderTarget1);
      const done = gl.compileAsync(scene, cam);
      gl.setRenderTarget(prev);
      return done;
    };
    const draw = () => {
      scene.updateMatrixWorld();
      if (this.wet) this.wet.update(0, scene, cam);
      R.render(scene, cam, 0);
    };
    // after a lost context three.js never hears of the programs it waits for: stop waiting,
    // restoreGpu() does all of this again
    let stop;
    const reset = new Promise((r) => { stop = r; });
    gl.domElement.addEventListener('webglcontextrestored', stop);
    try {
      const compiled = Promise.all([compile(), R.composer.compile?.()]);
      const textures = texturesIn(scene, gl);
      for (const t of this.textures) textures.add(t); // after a lost context: what is pooled as well
      this.textures = textures;
      evictTextures([...this.oldTextures].filter((t) => !textures.has(t)));
      this.oldTextures = [];
      await uploadTextures(gl, textures, wanted, (f) => this.onProgress?.(0.2 + f * 0.65));
      await Promise.race([compiled, reset]);
      if (!wanted()) return;
      for (const r of rigs) r?.setOpacity(0.5);
      await Promise.race([compile(), reset]);
      if (!wanted()) return;
      const fade = R.fade; // read here: the screen may have been faded in while this waited
      try {
        R.fade = 1;
        draw(); // ANGLE finishes some D3D shader work on a program's first draw, not at link
        for (const r of rigs) r?.setOpacity(1);
        draw();
      } finally { R.fade = fade; }
    } finally {
      gl.domElement.removeEventListener('webglcontextrestored', stop);
      for (const [o, v, f] of saved) { o.visible = v; o.frustumCulled = f; }
      scene.remove(tmp);
      tmp.clear(); // a pooled rig that still had a parent would be left out next time
      if (this.wet) this.wet.camPos = null; // the puddles still mirror what was only shown for this: draw them anew
    }
    this.onProgress?.(1);
    this.warmMs = Math.round(performance.now() - t0);
  }

  drawColliders() {
    const g = new THREE.Group();
    const lm = (c) => new THREE.LineBasicMaterial({ color: c, depthTest: false, transparent: true });
    const seg = (pts, c) => { const geo = new THREE.BufferGeometry().setFromPoints(pts); const l = new THREE.Line(geo, lm(c)); l.renderOrder = 999; g.add(l); };
    const V = (x, y) => new THREE.Vector3(x, y, 0.6);
    for (const l of this.world.ledges) seg([V(l.x0, l.y), V(l.x1, l.y)], '#3dff6a');
    for (const s of this.world.solids) if (s.y1 - s.y0 < 50) seg([V(s.x0, s.y0), V(s.x1, s.y0), V(s.x1, s.y1), V(s.x0, s.y1), V(s.x0, s.y0)], '#ff3b3b');
    for (const l of this.world.ladders) seg([V(l.x, l.y0), V(l.x, l.y1)], '#ffe14d');
    for (const h of this.world.hazards) seg([V(h.x0, h.y0), V(h.x1, h.y0), V(h.x1, h.y1), V(h.x0, h.y1), V(h.x0, h.y0)], '#ff9a1a');
    this.scene.add(g);
  }

  dispose() {
    this.timers = [];
    // warmGpu frees those the next level does without
    this.oldTextures = [...(this.oldTextures || []), ...(this.textures || [])];
    this.textures = [];
    if (!this.scene) return;
    // whatever is pooled across levels goes home first: it must survive the sweep below
    for (const e of this.enemies) e.remove();
    for (const p of this.prams) p.remove();
    for (const p of this.pickups) if (!p.taken) p.dispose();
    this.enemies = []; this.prams = []; this.pickups = [];
    const free = (o) => {
      if (o.isMesh || o.isPoints) {
        if (o.geometry && !o.geometry.userData?.shared) o.geometry.dispose?.();
      }
      if (o.isInstancedMesh) o.dispose(); // its instance buffers
    };
    this.scene.traverse(free);
    for (const car of this.traffic?.pool || []) car.traverse(free); // most wait outside the scene
    // render targets are not reachable from the scene graph
    this.wet?.rt.dispose();
    this.sun?.dispose(); // the shadow map
    this.envRT?.dispose();
    this.envRT = null;
    this.scene.clear(); // painters kept for their textures may still know the prop they belong to
    this.scene = null;
    this.skylineMeshes = [];
  }

  // ------------------------------------------------------------ queries
  hittables() {
    const out = [];
    for (const e of this.enemies) if (e.alive) out.push(e);
    for (const p of this.prams) if (p.alive) out.push(p);
    for (const p of this.destructibles.list) if (p.alive) out.push(p);
    if (this.boss && this.boss.alive) out.push(this.boss);
    // Ingrid can be hit while she waits in view, never while she follows on Cobra's heels
    const ing = this.ingrid;
    if (ing && ing.state === 'waiting' && Math.abs(ing.body.x - this.camRig.focus.x) < this.camRig.visibleHalfWidth()) out.push(ing);
    return out;
  }

  playerHittables() { return this.sparePlayer ? [] : [this.player]; }

  // Counts what Cobra fires, for the accuracy on the section report.
  countShots() {
    const spawn = this.projectiles.spawn.bind(this.projectiles);
    this.projectiles.spawn = (o) => {
      if (o.owner === 'player' && (o.kind === 'bullet' || o.kind === 'knife')) this.stats.shots++;
      return spawn(o);
    };
  }

  get def() { return this.levels[this.levelIndex]; }

  weaponTier() { return WEAPONS[this.player.weapon].tier + (this.player.pill > 0 ? 1 : 0); }

  // ------------------------------------------------------------ events
  hitStop(t) { this.stopT = Math.max(this.stopT, t); }
  slowMo(t, scale = 0.25) { this.slowT = t; this.slowScale = scale; sound.sfx('slowmo'); }

  /**
   * An explosion nobody threw (drums, a wrecked bike). `foes` / `hero`: damage at the centre to
   * the gang and to Cobra. Returns how many of the gang it caught. Ingrid is never harmed.
   */
  blast(x, y, { radius = 3, foes = 100, hero = 0, byPlayer = true, move = 'blast' } = {}) {
    this.sparePlayer = hero <= 0;
    this.projectiles.explode(x, y, 'prop', radius, hero);
    this.sparePlayer = false;
    const list = this.boss && this.boss.alive ? [...this.enemies, this.boss] : [...this.enemies];
    let n = 0;
    for (const e of list) {
      if (!e.alive) continue;
      const b = e.bounds(), dx = (b.x0 + b.x1) / 2 - x, dy = (b.y0 + b.y1) / 2 - y, d = Math.hypot(dx, dy);
      if (d > radius + 0.6) continue;
      const k = 1 - Math.min(1, d / (radius + 0.6)) * 0.55;
      e.hit(foes * k, { x, y, dir: Math.sign(dx) || 1, kind: 'explosion', move, owner: byPlayer ? 'player' : 'prop', launch: 10.5 * k, push: 9 * k, stun: 1 });
      n++;
    }
    return n;
  }

  popText(text, x, y, kind = 'score') {
    const s = this.camRig.toScreen(_p.set(x, y, 0), this.renderer.width, this.renderer.height);
    this.hud.popup(s.x, s.y, text, kind === 'neg');
  }

  // Damage numbers: hits on one target within a fifth of a second add up to one number, and no
  // more than a handful appear per second, so automatic fire never floods the DOM.
  damageNumber(target, dmg, kind = 'dmg') {
    if (!settings.get('damageNumbers') || dmg < 1 || dmg > 900) return;
    const b = target.body;
    if (this.hud.damage) {
      const s = this.camRig.toScreen(_p.set(b.x, b.y + 2, 0), this.renderer.width, this.renderer.height);
      this.hud.damage(s.x, s.y, dmg, { crit: kind === 'big', key: target });
      return;
    }
    let r = this.dmgNums.find((n) => n.target === target);
    if (!r) {
      if (this.dmgNums.length >= 8) return;
      r = { target, sum: 0, t: 0.2 };
      this.dmgNums.push(r);
    }
    r.sum += dmg;
    r.x = b.x; r.y = b.y + 2;
  }

  flushDamageNumbers(dt) {
    this.numBudget = Math.min(4, this.numBudget + dt * 8);
    let w = 0;
    for (const n of this.dmgNums) {
      n.t -= dt;
      if (n.t > 0 || this.numBudget < 1) { if (n.t > -0.3) this.dmgNums[w++] = n; continue; }
      this.numBudget--;
      this.popText(String(Math.round(n.sum)), n.x, n.y, 'dmg');
    }
    this.dmgNums.length = w;
  }

  addScore(points, x, y) {
    const pts = points > 0 ? points * this.combo : points;
    const before = this.score;
    this.score = Math.max(0, this.score + pts);
    if (x !== undefined) {
      this.popText((pts > 0 ? '+' : '') + pts, x, y, pts < 0 ? 'neg' : 'score');
    }
    while (this.score >= this.nextLife) {
      this.lives++;
      this.nextLife += LIFE_STEP;
      sound.sfx('extraLife');
      this.hud.toast('EXTRA LIFE!');
    }
    if (this.score > this.hi) { this.hi = this.score; }
    return before;
  }

  onEnemyKilled(e, info = {}) {
    this.kills++;
    this.totalKills++;
    this.stats.kills++;
    const mine = info.owner !== 'enemy' && info.owner !== 'hazard' && info.owner !== 'prop';
    if (mine && this.style) {
      this.style.add('kill', 22 + (e.elite ? 25 : 0));
      if (this.time - this.lastKill < 0.7) this.style.add('multikill');
      this.lastKill = this.time;
      if (info.kind === 'finisher') this.stats.finishers++;
    }
    if (e.cfg) this.addScore(e.score ?? e.cfg.score, e.body.x, e.body.y + 2.1);
    const P = this.player;
    // pays out at high ranks; otherwise the odd grenade, or a lifeline when he is nearly done
    const drop = mine && this.style?.reward() || (Math.random() < 0.07 ? 'grenades' : P.hp < P.maxHp * 0.3 && Math.random() < 0.3 ? 'energy' : e.elite ? 'energy' : null);
    this.dropPickup(drop, e.body.x, e.body.y + 1);
    if (this.kills === this.def.quota) {
      this.hud.toast('GANG QUOTA MET');
      sound.sfx('objective');
      this.checkObjectives();
    }
    if (this.lock && this.lockCleared()) this.slowMo(0.9, 0.3);
  }

  onBurger(w) {
    const found = !this.burgers.has(w);
    this.burgers.add(w);
    if (found && this.burgers.size === 4) { sound.sfx('objective'); this.hud.toast('ALL FOUR BURGERS FOUND'); }
    this.checkObjectives();
  }

  onIngridRescued() { this.checkObjectives(); }

  objectivesMet() {
    return this.burgers.size >= 4 && this.kills >= this.def.quota && this.ingrid.state === 'following';
  }

  /** The way out is open and Ingrid is there to take it with him. */
  get canLeave() { return this.exitOpen && this.ingrid.following; }

  checkObjectives() {
    if (!this.exitOpen && this.objectivesMet()) {
      this.exitOpen = true;
      sound.sfx('sectionClear');
      this.hud.banner('SECTION CLEAR', this.def.exitText || 'Head east with Ingrid', 3);
      sound.setMusicIntensity(1);
      if (this.def.onExitOpen) this.def.onExitOpen(this);
    }
  }

  onPlayerDeath() {
    this.lives--;
    this.stats.deaths++;
    this.style.reset();
    this.deathT = this.lives > 0 ? 1.5 : 1;
    this.camRig.zoomTarget = 1.25;
    this.hud.banner(this.lives > 0 ? 'COBRA DOWN' : 'GAME OVER', this.lives > 0 ? `${this.lives} ${this.lives === 1 ? 'LIFE' : 'LIVES'} LEFT` : 'Crime wins this round', 2.4);
  }

  // Back on his feet, never into the thick of it: inside a locked arena on the emptier side,
  // otherwise at the last checkpoint, with everyone near it sent back to the edge of the frame.
  respawn() {
    const P = this.player, W = this.world;
    P.reset(false);
    let { x, y } = this.checkpoint;
    if (this.bossActive || this.lock) {
      const x0 = W.minX + 1.4, x1 = W.maxX - 1.4;
      const foes = this.bossActive && this.boss ? [...this.enemies, this.boss] : this.enemies;
      const clear = (at) => foes.reduce((d, e) => (e.alive ? Math.min(d, Math.abs(e.body.x - at)) : d), 40);
      let best = -1;
      for (const at of [x0, x1, P.body.x]) {
        const c = Math.max(x0, Math.min(x1, at)), gy = W.groundAt(c, 0.5);
        if (!isFinite(gy) || W.hazardAt(c, gy + 0.05, 1.4, 1)) continue;
        const d = clear(c);
        if (d > best) { best = d; x = c; y = gy; }
      }
    }
    P.spawnAt(x, y + 0.05);
    P.invuln = 2.5;
    P.grenades = Math.max(P.grenades, 3);
    this.lowHp = 0;
    this.lastHp = P.hp;
    this.camRig.zoomTarget = 1;
    if (Math.abs(this.camRig.focus.x - x) > 10) this.camRig.snap(x, y);
    this.projectiles.clear();
    this.tells.drops.length = 0;
    for (const d of this.destructibles.list) if (d.fuse >= 0 && Math.abs(d.x - x) < 6) d.fuse = -1;
    for (const p of this.prams) if (p.alive && Math.abs(p.body.x - x) < 9) p.remove();
    for (const e of [...this.enemies]) {
      if (!e.alive) continue;
      if (e.attack) e.dropAttack();
      e.cool = Math.max(e.cool, 1.6);
      if (Math.abs(e.body.x - x) >= 8) continue;
      if (this.lock) this.relocate(e); else e.leave();
    }
    const ing = this.ingrid;
    if (ing.state === 'following') ing.rejoin(x, y);
    this.renderer.fade = 0.9;
    this.fadeIn = 0.35;
  }

  spawnEnemy(type, x, y, opts = {}) {
    if (!ENEMY_TYPES[type]) return null;
    const e = new Enemy(this, type, x, y, opts);
    this.enemies.push(e);
    return e;
  }

  // Sends in the next wave of an encounter. Spawns carry `wave` (1 by default) and `delay`
  // (seconds into their wave); a later wave comes once all but one of the earlier are down.
  nextWave(enc) {
    enc.wave++;
    let last = 0;
    for (const s of enc.spawns) {
      if ((s.wave || 1) !== enc.wave) continue;
      last = Math.max(last, s.delay || 0);
      this.after(s.delay || 0, () => {
        if (this.state === 'finale' || this.state === 'outro' || this.bossActive) return;
        const e = this.spawnFor(s, enc);
        if (e) enc.spawned.push(e);
      });
    }
    enc.waveEnd = this.time + last + 0.1;
  }

  updateWaves() {
    for (const enc of this.builder.encounters) {
      if (!enc.done || !enc.spawned || enc.wave >= enc.lastWave || this.time < enc.waveEnd || !this.player.alive) continue;
      // a breath between waves, once all but one are down
      if (enc.spawned.reduce((n, e) => n + (e.alive ? 1 : 0), 0) > 1) enc.restAt = 0;
      else if (!enc.restAt) enc.restAt = this.time + WAVE_REST;
      else if (this.time >= enc.restAt) { enc.restAt = 0; this.nextWave(enc); }
    }
  }

  lockCleared() {
    const enc = this.lock.enc;
    return enc.wave >= enc.lastWave && this.time > enc.waveEnd && enc.spawned.every((e) => !e.alive);
  }

  // Ground just beyond the edge of the frame, for walking in: { x, y, facing } or null.
  edgeSpot(side, extra = 1.3) {
    const x = this.camRig.focus.x + side * (this.camRig.visibleHalfWidth() + extra);
    const gy = this.standOn(x, 0.05) - 0.05;
    if (!isFinite(gy) || gy > 2.6 || !(Math.abs(this.world.groundAt(x, gy + 0.1) - gy) < 0.1) || x < (this.def.minX ?? -6) + 1 || x > this.def.length + 5 || this.world.hazardAt(x, gy + 0.05, 1.2, 1)) return null;
    // somewhere he can actually walk in from (not behind a closed gate or a wall)
    const P = this.player.body, from = this.nav.at(x, gy), to = this.nav.at(P.x, P.y);
    if (!from || (to && from !== to && !this.nav.route(from, x, to, P.x, false))) return null;
    return { x, y: gy + 0.05, facing: -side };
  }

  // The feet height for a body put down at (x, y): raised above any crate or car in that spot.
  standOn(x, y) {
    for (let k = 0; k < 5; k++) {
      let top = -Infinity;
      for (const s of this.world.solids) if (s.x0 < x + 0.36 && s.x1 > x - 0.36 && s.y0 < y + 1.7 && s.y1 > y + 0.02) top = Math.max(top, s.y1);
      if (top === -Infinity) break;
      y = top + 0.05;
    }
    return y;
  }

  // Scripted spawns happen where the level says as long as nobody can see it; in plain sight
  // they step out of the dark behind the lane (upper tiers) or walk in from the edge instead.
  spawnFor(s, enc) {
    let x = s.x ?? enc.x + (s.dx || 0), y = s.y ?? 0.05;
    // on top of whatever stands at that spot, never inside it
    y = this.standOn(x, y);
    const opts = { emerge: s.emerge, facing: s.facing, elite: s.elite };
    const seen = Math.abs(x - this.camRig.focus.x) < this.camRig.visibleHalfWidth() + 0.7;
    if (s.type === 'biker' && !s.emerge) {
      const side = s.facing ? -s.facing : Math.sign(x - this.player.body.x) || 1;
      const at = this.bikeSpot(side);
      if (!at) return null;
      x = at.x; y = at.y;
      opts.facing = at.facing;
    } else if (!s.emerge && seen) {
      if (y > 1.2) opts.emerge = true;
      else {
        const side = Math.sign(x - this.player.body.x) || 1;
        const at = this.edgeSpot(side) || this.edgeSpot(-side) || this.edgeSpot(side, 3) || this.edgeSpot(-side, 3);
        if (at) { x = at.x; y = at.y; opts.facing = at.facing; opts.entering = true; } else opts.emerge = true;
      }
    } else if (!s.emerge) opts.entering = true;
    return this.spawnEnemy(s.type, x, y, opts);
  }

  // Where a bike starts: well outside the frame, and further where the view is narrow, so that its
  // headlight at the edge always gives about a second of warning. It comes from the other side (or
  // from closer by) if crates would stop it before anybody has seen it. { x, y, facing } or null.
  bikeSpot(side) {
    const W = this.world, half = this.camRig.visibleHalfWidth(), f = this.camRig.focus.x, far = Math.max(22, half + 9);
    for (const [s, d] of [[side, far], [-side, far], [side, half + 9], [-side, half + 9]]) {
      const x = f + s * d, a = Math.min(x - 1, f + s * (half - 3)), b = Math.max(x + 1, f + s * (half - 3)), y = W.groundAt(x, 1);
      if (!isFinite(y) || y > 0.6 || W.solids.some((q) => q.x0 < b && q.x1 > a && q.y0 < 1.5 && q.y1 > y + 0.1)) continue;
      return { x, y: y + 0.05, facing: -s };
    }
    return null;
  }

  // Moves a body a little sideways unless something solid is there. A body pushed even slightly
  // into a crate would be thrown out on its far side by the collision code, into the next crate.
  nudge(b, dx) {
    const x = b.x + dx, hw = b.w / 2;
    for (const s of this.world.solids) if (s.x0 < x + hw && s.x1 > x - hw && s.y0 < b.y + b.h && s.y1 > b.y + 0.02) return;
    b.x = x;
  }

  // Anyone who still ends up inside a solid (a hard launch into a stack) climbs out on top.
  unwedge(e) {
    const b = e.body;
    for (const s of this.world.solids) {
      if (b.x < s.x0 + 0.05 || b.x > s.x1 - 0.05 || b.y + 0.4 < s.y0 || b.y + 0.4 > s.y1) continue;
      b.y = this.standOn(b.x, b.y);
      b.vx = b.vy = 0;
      e.hop = e.link = null;
      return;
    }
  }

  // Somebody ended up where he can neither fight nor be fought: bring him back in from the edge.
  relocate(e) {
    if (e.carrying || e.bike) return;
    const side = Math.sign(e.body.x - this.player.body.x) || 1;
    const at = this.edgeSpot(side) || this.edgeSpot(-side);
    if (!at) { e.leave(); return; }
    Object.assign(e.body, { x: at.x, y: at.y, vx: 0, vy: 0, climbing: false, onGround: false });
    e.entering = true;
    e.facing = at.facing;
    e.link = e.ban = e.hop = null;
    e.stuckT = e.lostT = 0;
    if (e.state !== 'active') e.setState('active');
  }

  spawnPram(mesh, x, y, vx) {
    this.prams.push(new Pram(this, mesh, x, y, vx));
  }

  // Picks a spawn location just off-screen on a random walkable tier.
  ambientSpawn() {
    const def = this.def;
    const cam = this.camRig;
    const half = cam.visibleHalfWidth();
    const P = this.player.body;
    const pool = def.enemyPool;
    let total = 0;
    for (const [, w] of pool) total += w;
    let r = Math.random() * total, type = pool[0][0];
    for (const [t, w] of pool) { r -= w; if (r <= 0) { type = t; break; } }
    // never generate a character mid-game: fall back to a type with a pooled rig
    if (!freeRigs(type)) {
      const alt = pool.filter(([t]) => freeRigs(t));
      if (!alt.length) return null;
      type = alt[Math.floor(Math.random() * alt.length)][0];
    }
    // door spawn when a doorway is on screen
    const doors = this.builder.doors.filter((d) => Math.abs(d.x - cam.focus.x) < half - 2 && Math.abs(d.x - P.x) > 4);
    if (doors.length && Math.random() < 0.35 && type !== 'biker') {
      const d = doors[Math.floor(Math.random() * doors.length)];
      return this.spawnEnemy(type, d.x, d.y, { emerge: true, facing: P.x > d.x ? 1 : -1 });
    }
    const side = Math.random() < (P.vx > 1 ? 0.75 : P.vx < -1 ? 0.25 : 0.5) ? 1 : -1;
    let x = cam.focus.x + side * (half + 1.5);
    if (x < this.world.minX + 1 || x > this.world.maxX - 1) return null;
    if (type === 'biker') {
      // from further out: its headlight announces it at the edge of the frame first
      const at = this.enemies.some((e) => e.alive && e.bike) ? null : this.bikeSpot(side);
      return at && this.spawnEnemy('biker', at.x, at.y, { facing: at.facing });
    }
    // collect tiers at x
    const tiers = [];
    for (const it of this.world.query(x - 0.1, x + 0.1)) {
      if ((it._kind === 'ledge' || it._kind === 'solid') && x >= it.x0 + 0.4 && x <= it.x1 - 0.4) {
        // with room to stand, and a way from there to Cobra
        const y = it._kind === 'ledge' ? it.y : it.y1, from = this.nav.at(x, y, 0.2), to = this.nav.at(P.x, P.y);
        if (this.standOn(x, y + 0.05) > y + 0.06 || !from || (to && from !== to && !this.nav.route(from, x, to, P.x, ENEMY_TYPES[type].agile))) continue;
        tiers.push(y);
      }
    }
    if (!tiers.length) return null;
    const preferHigh = type === 'bazooka' || type === 'bomber';
    tiers.sort((a, b) => a - b);
    let y = preferHigh ? tiers[tiers.length - 1] : tiers[Math.floor(Math.random() * tiers.length)];
    if (y > 14) y = tiers[0];
    if (this.world.hazardAt(x, y + 0.05, 1.2, 1)) return null;
    // deep into a section the odd one comes armoured
    const late = this.levelIndex > 0 ? P.x / def.length : P.x / def.length - 0.45;
    return this.spawnEnemy(type, x, y + 0.05, { facing: -side, elite: Math.random() < late * 0.16 });
  }

  // ------------------------------------------------------------ update
  update(rawDt) {
    if (this.state === 'idle' || !this.scene || this.loading) return;
    if (input.pressed('pause') && (this.state === 'play' || this.state === 'paused')) this.togglePause();
    if (this.state === 'paused') { this.renderOnly = true; return; }
    this.renderOnly = false;

    let dt = rawDt;
    if (this.stopT > 0) { this.stopT -= rawDt; dt = rawDt * 0.02; }
    if (this.slowT > 0) {
      this.slowT -= rawDt;
      dt *= this.slowScale;
    }
    const def = this.def;
    const P = this.player;
    P.update(dt);
    this.renderer.speed = RUSH[P.move?.type || P.action?.type] || 0;
    // Cold Blood: Cobra keeps his pace while everything below runs slower
    const ws = P.worldScale ?? 1;
    const heard = this.slowT > 0 ? this.slowScale : ws < 1 ? Math.max(ws, 0.5) : 1;
    if (heard !== this.heard) { this.heard = heard; sound.setSlowMo(heard); }
    if (this.state === 'play') this.stats.time += dt;
    dt *= ws;
    this.dt = dt;
    this.time += dt;
    this.tickTimers(dt);
    if (!this.scene || this.loading) return;    // a timer left the level
    this.trackHealth(dt, rawDt);
    this.style.update(dt);
    this.squad.update(dt);
    this.ingrid.update(dt);
    if (this.state === 'play' && this.ingrid.state === 'hidden' && (P.body.x > this.ingridTrigger || this.weaponTier() >= 2 && P.body.x > this.ingridTrigger * 0.6) && this.builder.ingridSpots.length) {
      this.ingrid.appear(this.ingrid.nextSpot());
    }
    for (const e of this.enemies) e.update(dt);
    this.tells.flush(dt);
    this.enemies = this.enemies.filter((e) => !e.removed);
    // keep the gang from stacking into one spot
    const live = this.enemies.filter((e) => e.alive && e.state === 'active' && !e.bike && !e.hop && !e.body.climbing);
    for (const e of live) this.unwedge(e);
    for (let i = 0; i < live.length; i++) {
      for (let j = i + 1; j < live.length; j++) {
        const a = live[i].body, c = live[j].body;
        const dx = c.x - a.x;
        if (Math.abs(dx) < 0.62 && Math.abs(a.y - c.y) < 0.5) {
          const push = (0.62 - Math.abs(dx)) * 0.5 * Math.min(1, dt * 12) * (dx >= 0 ? 1 : -1);
          this.nudge(a, -push); this.nudge(c, push);
        }
      }
    }
    for (const p of this.prams) p.update(dt);
    this.prams = this.prams.filter((p) => !p.dead);
    this.projectiles.update(dt);
    for (const p of this.pickups) p.update(dt);
    this.pickups = this.pickups.filter((p) => !p.taken);
    this.destructibles.update(dt);
    if (this.boss) this.boss.update(dt);

    // scripted encounters (never from a cinematic moving the player around, e.g. the intro drive-in)
    for (const enc of this.builder.encounters) {
      if (enc.done || P.body.x < enc.x || this.state !== 'play' || !P.alive) continue;
      if (this.lock || (enc.requires && !enc.requires(this))) continue;
      enc.done = true;
      enc.spawned = [];
      enc.wave = 0;
      enc.lastWave = enc.spawns.reduce((m, s) => Math.max(m, s.wave || 1), 1);
      this.nextWave(enc);
      if (enc.banner) this.hud.banner(enc.banner, enc.sub || '', 2.2);
      if (enc.lock) {
        this.lock = { enc, x0: enc.x - enc.lock, x1: enc.x + enc.lock, enemies: enc.spawned };
        this.camRig.setBounds(this.lock.x0 - 2, this.lock.x1 + 2);
        this.world.minX = this.lock.x0; this.world.maxX = this.lock.x1;
        // whoever is still outside walks in; the new borders must not snatch him to the edge
        for (const e of this.enemies) if (e.alive && !e.bike && (e.body.x < this.lock.x0 + 0.6 || e.body.x > this.lock.x1 - 0.6)) e.entering = true;
      }
      if (enc.onStart) enc.onStart(this);
    }
    this.updateWaves();
    if (this.lock) {
      const L = this.lock;
      for (const e of L.enemies) {
        // nobody may hold the gate shut from somewhere Cobra cannot see
        if (!e.alive || e.bike) continue;
        e.awayT = e.onScreen(-0.5) ? 0 : (e.awayT || 0) + dt;
        if (e.awayT > 5) { e.awayT = 0; this.relocate(e); }
      }
      if (this.lockCleared()) {
        this.world.minX = def.minX ?? -6; this.world.maxX = def.length + 6;
        this.camRig.setBounds(this.world.minX, this.world.maxX);
        this.hud.toast('AREA CLEAR — MOVE ON');
        this.lock = null;
        if (L.enc.onClear) L.enc.onClear(this);
      }
    }

    // ambient spawning (faithful: tougher weapon => more opposition). Locked fights are composed
    // by the level, so nobody wanders into those.
    if (this.state === 'play' && P.alive && !this.bossActive && def.enemyPool.length) {
      const tier = this.weaponTier();
      const alive = this.enemies.reduce((n, e) => n + (e.alive ? 1 : 0), 0);
      if (!this.lock) this.spawnT -= dt * this.difficulty.spawn * (1 + tier * 0.22);
      // from a trickle at the start of a section to the full crowd toward its end
      const ramp = Math.min(1, 0.55 + P.body.x / def.length * 0.75);
      const maxAlive = Math.round((def.maxAlive ?? 4) * ramp) + tier;
      if (!this.lock && this.spawnT <= 0 && alive < maxAlive && P.body.x > (def.safeStart ?? 12) && P.body.x < (def.spawnEnd ?? def.length - 10)) {
        this.ambientSpawn();
        this.spawnT = (def.spawnInterval ?? 3.6) * (1.25 - ramp * 0.3) * (0.7 + Math.random() * 0.6);
      }
      // the score follows the fight: how many are close, and how well it is going
      const near = this.enemies.reduce((n, e) => n + (e.alive && Math.abs(e.body.x - P.body.x) < 14 ? 1 : 0), 0);
      const drive = this.exitOpen ? 1 : Math.min(1, 0.22 + near * 0.11 + this.style.rank * 0.13 + (this.lock ? 0.3 : 0) + (P.rageT > 0 ? 0.3 : 0));
      this.drive += (drive - this.drive) * Math.min(1, dt * 1.5);
      if (Math.abs(this.drive - this.driveSet) > 0.04) { this.driveSet = this.drive; sound.setMusicIntensity(this.drive); }
    }

    // checkpoints
    for (const c of this.builder.checkpoints) {
      if (this.state === 'play' && P.alive && P.body.onGround && P.body.x > c.x && c.x > this.checkpoint.x) {
        this.checkpoint = { x: c.x, y: c.y };
        P.grenades = Math.max(P.grenades, 2);
        if (c.x > def.start.x + 5) { this.hud.toast('CHECKPOINT', 1.4); sound.sfx('objective', { volume: 0.4 }); }
      }
    }
    // first-time prompts
    if (this.tips && this.state === 'play') {
      this.tipT = (this.tipT || 0) + dt;
      // situational ones wait for their moment without holding up the rest
      this.tipGap = (this.tipGap || 0) - dt;
      if (this.tipGap <= 0 && !this.lock && P.control && P.alive) {
        const busy = this.hud.toastT > 0;
        const i = this.tips.findIndex((t) => (t.now || !busy) && this.tipT > t.at && (!t.when || t.when()));
        if (i >= 0) { const [t] = this.tips.splice(i, 1); this.hud.toast(t.text(), t.dur || 3.2, t.text); this.tipGap = (t.dur || 3.2) + 1; }
      }
    }
    // pull the camera back a touch when a crowd is on screen
    const crowd = this.enemies.reduce((n, e) => n + (e.alive && Math.abs(e.body.x - P.body.x) < 16 ? 1 : 0), 0);
    if (!this.camRig.override) this.camRig.zoomTarget = P.alive ? (crowd >= 3 ? 0.9 : 1) : this.camRig.zoomTarget;

    // death / respawn: a quick dip to black instead of a long wait
    if (!P.alive && this.state === 'play') {
      this.deathT -= rawDt;
      if (this.lives > 0) this.renderer.fade = Math.max(this.renderer.fade || 0, Math.min(1, 1 - this.deathT / 0.25));
      if (this.deathT <= 0) {
        if (this.lives > 0) this.respawn();
        else { this.state = 'gameover'; sound.playMusic('gameover'); this.saveHi(); this.after(2.2, () => this.onGameOver && this.onGameOver()); }
      }
    } else if (this.fadeIn > 0) {
      this.fadeIn -= rawDt;
      this.renderer.fade = Math.max(0, this.fadeIn / 0.35 * 0.9);
    }

    // exit
    if (!def.boss && this.state === 'play' && this.canLeave && P.body.x >= this.builder.exitX && P.alive) this.completeLevel();
    if (this.state === 'play' && P.body.x >= this.builder.exitX - 2 && !this.bossStarted && !this.canLeave && !this.exitNagT) {
      this.exitNagT = 4;
      const need = [];
      if (this.burgers.size < 4) need.push(`${4 - this.burgers.size} BURGER${4 - this.burgers.size > 1 ? 'S' : ''}`);
      if (this.ingrid.state !== 'following') need.push('INGRID');
      if (this.kills < def.quota) need.push(`${def.quota - this.kills} MORE KILLERS`);
      this.hud.banner('NOT YET', 'Still need: ' + need.join(' · '), 2.6);
    }
    if (this.exitNagT) { this.exitNagT -= dt; if (this.exitNagT <= 0) this.exitNagT = 0; }

    // boss arena: he does not go in without Ingrid, she could not follow once it is closed
    if (def.boss && this.boss && this.canLeave && !this.bossStarted && P.body.x > def.arena.x0 + 4 && P.alive) this.startBoss();
    if (this.bossActive && this.boss) this.hud.boss(this.boss.name, this.boss.hp / this.boss.maxHp);
    if (this.state === 'finale') this.updateFinale(dt);
    if (this.state === 'outro') this.updateOutro(dt);
    if (this.arenaBurgers) {
      for (const ab of this.arenaBurgers) {
        if (ab.pickup && ab.pickup.taken) { ab.pickup = null; ab.t = 22; }
        if (!ab.pickup && this.bossActive) { ab.t -= dt; if (ab.t <= 0) ab.pickup = this.addPickup('burger', ab.x, ab.y, ab.weapon); }
      }
    }

    // level scripts & props animation
    for (const u of this.builder.updaters) u(dt, this.time);
    this.builder.syncLights();
    if (def.onUpdate) def.onUpdate(this, dt);
    this.updateEmitters(dt);
    if (this.traffic) this.traffic.update(dt);
    if (this.heli) this.heli.update(dt);

    // camera
    const cb = P.body;
    this.camRig.update(rawDt * (this.slowT > 0 ? 0.6 : 1), { x: cb.x, y: cb.y, facing: P.facing, vx: cb.vx, vy: cb.vy, onGround: cb.onGround, climbing: cb.climbing });
    sound.setListenerX(this.camRig.focus.x);
    this.updateAtmosphere(dt);
    this.particles.update(dt);
    this.lights.update(dt, this.camRig.focus, this.time);
    this.updatePointers();
    this.flushDamageNumbers(rawDt);
    this.hud.update(rawDt, this.hudState());
  }

  // Follows Cobra's health whoever changed it: style and stats on a loss, the near-death look
  // and heartbeat while it is low.
  trackHealth(dt, rawDt) {
    const P = this.player, R = this.renderer;
    const lost = this.lastHp - P.hp;
    if (lost > 0.5 && this.state !== 'cinematic') {
      this.stats.damage += Math.min(lost, this.lastHp);
      this.stats.hurts++;
      this.style.damaged();
    }
    this.lastHp = P.hp;
    const max = P.maxHp || 100;
    const want = P.alive && this.state === 'play' ? Math.max(0, Math.min(1, 1.15 - P.hp / (max * 0.3))) : 0;
    this.lowHp += (want - this.lowHp) * Math.min(1, rawDt * 5);
    if (this.lowHp < 0.01) this.lowHp = 0;
    if (R.lowHealth !== this.lowHp) R.lowHealth = this.lowHp;
    if (want > 0) {
      this.beatT -= rawDt;
      if (this.beatT <= 0) { this.beatT = 1.15 - want * 0.35; sound.sfx('heartbeat', { volume: 0.35 + want * 0.35 }); }
    } else this.beatT = 0;
  }

  updateEmitters(dt) {
    const fx = this.camRig.focus.x;
    const P = this.particles;
    for (const e of this.builder.emitters) {
      if (Math.abs(e.pos.x - fx) > 26) continue;
      e.acc += dt * e.rate;
      while (e.acc >= 1) {
        e.acc -= 1;
        const p = e.pos;
        switch (e.type) {
          case 'steam': P.steam(p.x, p.y, p.z); break;
          case 'smoke': P.smoke(p.x, p.y, p.z, { color: [0.18, 0.17, 0.17, 0.4], color1: [0.3, 0.29, 0.29, 0], size: 1, size1: 4, life: 4, vy: 1.4 }); break;
          case 'sparks': if (Math.random() < 0.4) P.sparks(p.x, p.y, p.z, 8); break;
          case 'embers': P.embers(p.x, p.y, p.z, 2, 1.2); break;
          case 'drip': P.splash(p.x, Math.max(0, this.world.groundAt(p.x, p.y)), p.z, 3); break;
          case 'dust': P.dust(p.x, p.y, p.z, 1, [0.8, 0.7, 0.5]); break;
          default: break;
        }
      }
    }
  }

  updateAtmosphere(dt) {
    const cam = this.camRig.cam;
    this.sky.update(dt, cam);
    for (const m of this.skylineMeshes || []) m.userData.update?.(dt);
    // shadow camera follows the action
    const f = this.camRig.focus;
    this.sun.target.position.set(f.x, f.y, 0);
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir, 60);
    let flash = 0;
    if (this.lightning) {
      this.lightning.update(dt, cam);
      flash = this.lightning.level;
      this.sun.intensity = this.sunBase + flash * 6;
      if (flash > 0.8) this.renderer.doFlash('#cfd8ff', 0.08, 10);
    }
    if (this.rain) {
      this.rain.update(dt, cam, flash);
      // ambient splashes on the street around the camera
      const half = this.camRig.visibleHalfWidth();
      for (let i = 0; i < 3; i++) {
        const x = f.x + (Math.random() * 2 - 1) * half;
        const z = Math.random() * 6 - 1;
        const gy = this.world.groundAt(x, 20);
        this.particles.splash(x, z > 0.8 ? 0 : (isFinite(gy) ? gy : 0), z, 2);
      }
    }
    this.atmosphere?.update(dt, cam);
  }

  updatePointers() {
    const w = this.renderer.width, h = this.renderer.height;
    const half = this.camRig.visibleHalfWidth();
    const fx = this.camRig.focus.x;
    let target = null, kind = null;
    const ing = this.ingrid;
    const free = this.state === 'play' && this.renderer.letterbox < 0.5; // no signposts in a scene
    if (!free) target = null;
    else if ((ing.state === 'waiting' || ing.state === 'carried') && Math.abs(ing.body.x - fx) > half - 1) { target = ing.body; kind = 'heart'; }
    else if (this.exitOpen && !this.bossStarted && Math.abs(this.builder.exitX - fx) > half - 1) { target = { x: this.builder.exitX, y: 1 }; kind = 'exit'; }
    if (target) {
      const s = this.camRig.toScreen(new THREE.Vector3(target.x, target.y + 1.2, 0), w, h);
      this.hud.arrow(kind, s.x, s.y, w, h);
    } else this.hud.arrow(null);
    // second pointer: the nearest of the four burgers still missing, while it is out of frame
    // (two city burgers sit on rooftops, above the camera's view from the street)
    const b = free ? this.missingBurger() : null;
    const s = b && this.camRig.toScreen(new THREE.Vector3(b.x, b.y + 0.5, 0), w, h);
    if (s && (s.x < 20 || s.x > w - 20 || s.y < 20 || s.y > h - 20)) this.hud.arrow('burger', s.x, s.y, w, h, 'h-barrow');
    else this.hud.arrow(null, 0, 0, w, h, 'h-barrow');
  }

  missingBurger() {
    const pb = this.player.body;
    let best = null, bd = Infinity;
    for (const p of this.pickups) {
      if (p.kind !== 'burger' || p.taken || this.burgers.has(p.weapon)) continue;
      const d = Math.hypot(p.x - pb.x, p.y - pb.y);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  hudState() {
    const P = this.player, S = this.style, st = this.stats;
    const style = this.styleOut ||= {};
    style.rank = S.rank; style.name = S.name; style.frac = S.frac; style.mult = S.mult;
    return {
      style, stats: st, maxHp: P.maxHp || 100,
      rage: P.rage, rageActive: (P.rageT || 0) > 0, rageT: P.rageT, dodge: P.dodgeReady,
      score: this.score, hi: this.hi, lives: this.lives, grenades: P.grenades, weapon: P.weapon, owned: P.owned,
      quack: P.weapon === 'headbutt' ? 0 : P.weaponTime, pill: P.pill, hp: P.hp, burgers: this.burgers, ingrid: this.ingrid.state,
      kills: this.kills, quota: this.def.quota, level: this.def.hudName || this.def.name, combo: this.combo,
    };
  }

  togglePause() {
    if (this.state === 'play') {
      this.state = 'paused';
      const P = this.player; // pausing lets go of every button: nothing pressed or held before it comes out after it
      if (P.cock >= 0) P.cancelAction();
      P.fireBuffer = P.grenadeBuffer = 0;
      P.grenadeHeld = false;
      this.hud.dim(true);
      sound.setMuffle(0.85);
      sound.sfx('pause');
      this.onPause && this.onPause(true);
    } else if (this.state === 'paused') {
      this.state = 'play';
      this.hud.dim(false);
      sound.setMuffle(0);
      this.onPause && this.onPause(false);
    }
  }

  addPickup(kind, x, y, weapon) {
    const p = new Pickup(this, kind, x, y, { weapon });
    this.pickups.push(p);
    return p;
  }

  /** Something small falls out of a crate or a beaten man. Never builds a model: skipped when none is free. */
  dropPickup(kind, x, y) {
    if (!kind || !Pickup.free(kind)) return null;
    const P = this.player.body;
    const p = new Pickup(this, kind, x, y, { drop: true, vx: Math.sign(P.x - x) * 1.6 + (Math.random() - 0.5), vy: 5.5 });
    this.pickups.push(p);
    return p;
  }

  startBoss() {
    const def = this.def;
    const A = def.arena;
    this.bossStarted = true;
    this.bossActive = true;
    this.world.minX = A.x0 - 1; this.world.maxX = A.x1 + 1;
    this.camRig.setBounds(A.x0 - 3, A.x1 + 3);
    for (const e of [...this.enemies]) if (e.alive) e.leave();
    if (this.ingrid.state === 'following') {
      this.ingrid.state = 'hiding';
      this.ingrid.body.x = A.x0 - 0.5; this.ingrid.body.y = 0;
      this.ingrid.body.vx = 0; // or her last step slides her across the whole arena
    }
    this.boss.wake();
    this.arenaBurgers = (def.arenaBurgers || []).map((b) => ({ ...b, t: 6, pickup: null }));
    sound.playMusic('boss', { fade: 0.5 });
    sound.sfx('bossLaugh', { x: this.boss.body.x });
    this.hud.banner('THE NIGHT SLASHER', 'He has been waiting for you', 3);
    this.renderer.letterbox = 1;
    this.player.control = false;
    const bx = this.boss.body.x, by = this.boss.body.y;
    this.camRig.override = { pos: new THREE.Vector3(bx - 2, by + 1.8, 7.5), look: new THREE.Vector3(bx, by + 1.7, 0), fov: 28, blendTime: 0.9 };
    this.after(3.2, () => {
      if (this.state !== 'play') return;
      this.camRig.override = null;
      this.renderer.letterbox = 0;
      this.player.control = true;
    });
  }

  bossDefeated(boss) {
    this.state = 'finale';
    this.finaleT = 0;
    this.bossActive = false;
    this.renderer.fade = 0; // in case it caught Cobra on his way to a respawn
    this.hud.boss(null);
    this.hud.cine(true);
    input.setMode('cine');
    this.player.control = false;
    this.player.body.vx = 0;
    this.slowMo(1.6, 0.3);
    sound.sfx('bossRoar', { x: boss.body.x });
    sound.duck(0.6, 2);
    this.outroStats = this.report(0);
    for (const e of [...this.enemies]) if (e.alive) e.hit(999, { dir: 1, kind: 'explosion', owner: 'prop' });
    this.renderer.letterbox = 1;
  }

  // The film's ending: a moving hook catches the Night Slasher and carries him into the furnace.
  updateFinale(dt) {
    const B = this.boss;
    const A = this.def.arena;
    this.finaleT += dt;
    const t = this.finaleT;
    const b = B.body;
    const P = this.player;
    const p = B.pose;
    for (const k in p) p[k] = 0;
    const hook = this.finaleHook;
    const { lerp, smoothstep } = THREE.MathUtils;
    if (t < 1.4) {
      // staggers back toward the furnace while the hook comes down
      const dx = A.furnaceX - b.x, dir = Math.sign(dx) || 1;
      b.vx = 0;
      moveBody(this.world, b, dt); // struck down in mid-leap, he lands first
      if (Math.abs(dx) > 0.1) b.x += dir * 1.6 * dt;
      B.facing = -dir;
      B.rig.setFacing(B.facing);
      p.spineX = -0.3; p.headX = -0.4; p.shLZ = 0.8; p.shRZ = -0.8; p.knLX = 0.3; p.knRX = 0.4;
      B.rig.update(dt, p, 8);
      B.rig.root.position.set(b.x, b.y, 0);
      // it comes down on the near side of the catwalks, not through them
      if (hook) { hook.visible = true; hook.position.set(b.x, lerp(12, b.y + 1.6, Math.min(1, t / 1.4)), 1.3); }
      if (t > 0.2 && !this.fl1) { this.fl1 = true; sound.sfx('hookChain', { x: b.x }); }
    } else {
      if (!this.fl2) {
        this.fl2 = true;
        sound.sfx('metalHit', { x: b.x, pitch: 0.5 });
        sound.sfx('bossRoar', { x: b.x });
        this.particles.blood(b.x, b.y + 1.4, 0.2, 1, 24);
        this.camRig.shake(0.6);
        this.hud.banner("\u201CYOU'RE THE DISEASE\u2026\u201D", '', 2.2);
        this.hookX0 = b.x; this.hookY0 = b.y;
      }
      // hauled off his feet, carried up and along, held in front of the fire, then swung back into the mouth
      const k = Math.min(1, (t - 1.4) / 4.2), mouth = A.furnaceX + 2; // where the level puts the furnace
      const e = smoothstep(k, 0, 0.8);
      const hx = lerp(this.hookX0, mouth, e);
      const up = lerp(this.hookY0 + 1.6, 4.6 + Math.sin(e * Math.PI) * 3, smoothstep(k, 0.02, 0.2));
      const hy = lerp(up, 2.9, smoothstep(k, 0.5, 0.8));
      const back = 2.9 * smoothstep(k, 0.88, 1), hz = 1.3 * smoothstep(k, 0, 0.05) - back; // out past the catwalks and the hood
      if (hook) hook.position.set(hx, hy, 1.3 - back);
      b.x = hx; b.y = hy - 1.6;
      Poses.idle(p, t);
      p.spineX = 0.5; p.neckX = 0.4; p.shLX = 0.3; p.shRX = 0.4; p.shLZ = 0.15; p.shRZ = -0.15; p.elLX = -0.2; p.elRX = -0.3;
      p.thLX = Math.sin(t * 3) * 0.2; p.thRX = -Math.sin(t * 3) * 0.2; p.knLX = 0.4; p.knRX = 0.5;
      B.rig.update(dt, p, 6);
      B.rig.root.position.set(b.x, b.y, hz);
      if (Math.random() < 0.6) this.particles.embers(b.x, b.y, hz + 0.3, 1, 0.5);
      if (t > 3.6 && !this.fl3) { this.fl3 = true; this.hud.banner("\u201C\u2026AND I'M THE CURE.\u201D", '', 2.6); }
      if (k >= 1 && !this.fl4) {
        this.fl4 = true;
        B.rig.root.visible = false;
        if (hook) hook.visible = false;
        this.particles.explosion(mouth, 2.2, -1.2, 2.2);
        this.lights.flash(mouth, 3, 1.5, '#ff7a20', 600, 30, 1.2);
        this.renderer.doFlash('#ffb070', 0.5, 2);
        this.camRig.shake(0.9);
        sound.sfx('furnaceRoar');
        sound.sfx('explosion');
      }
    }
    // camera: wide dramatic angle on the action, ending square in front of the furnace
    const cx = THREE.MathUtils.lerp((P.body.x + b.x) / 2, b.x - 1.5, THREE.MathUtils.clamp((t - 1.4) / 2, 0, 1));
    this.camRig.override = { pos: new THREE.Vector3(cx - 3, 3.2, 15), look: new THREE.Vector3(b.x, Math.max(2, b.y + 1), 0), fov: 32, blendTime: 1.2 };
    // Cobretti watches; Ingrid runs to him
    P.settle(dt);
    const pp = P.tmp;
    for (const k2 in pp) pp[k2] = 0;
    Poses.idle(pp, t, 0);
    P.facing = Math.sign(b.x - P.body.x) || 1;
    P.scripted = true;
    P.scriptPose = pp;
    P.scriptPos = new THREE.Vector3(P.body.x, P.body.y, 0);
    P.scriptYaw = null;
    P.rig.setFacing(P.facing);
    if (t > 6.5 && this.ingrid.state === 'hiding') {
      // she runs to Cobretti (quietly — the moment belongs to the finale)
      this.ingrid.state = 'following';
      this.ingrid.trail.length = 0;
      this.ingrid.trail.push({ x: this.ingrid.body.x, y: 0, c: false, gr: true }, { x: P.body.x, y: P.body.y, c: false, gr: true });
      sound.sfx('ingridThanks');
    }
    if (t > 9 && !this.fl5) {
      this.fl5 = true;
      this.state = 'victory';
      this.addScore(25000, P.body.x, P.body.y + 2.5);
      this.saveHi();
      this.renderer.letterbox = 0;
      this.after(1.5, () => this.onVictory && this.onVictory(this.outroStats));
    }
  }

  /**
   * The section report: what onLevelComplete and the menus get. Grade C, B, A or S from a score
   * out of 100; `breakdown` lists what it is made of: [{ label, value, points, max }].
   */
  report(bonus) {
    const s = this.stats, def = this.def, st = this.style;
    s.finishers = Math.max(s.finishers, st.counts.finisher || 0);
    s.perfectDodges = st.counts.perfectDodge || 0;
    s.bestRank = st.best;
    const acc = s.shots ? Math.min(1, s.shotHits / s.shots) : null;
    const par = def.par ?? def.length * 0.75;
    const t = Math.round(s.time), k = (x) => Math.max(0, Math.min(1, x));
    const rows = [
      { label: 'STYLE', value: RANKS[st.best].name, points: st.best * 6 + Math.min(6, s.finishers + s.perfectDodges), max: 30 },
      { label: 'DAMAGE TAKEN', value: String(Math.round(s.damage)), points: 30 * k(1 - (s.damage - 40) / 360), max: 30 },
      { label: 'TIME', value: `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`, points: 20 * k(1.5 - t / par * 0.5), max: 20 },
      { label: 'ACCURACY', value: acc === null ? '—' : `${Math.round(acc * 100)}%`, points: acc === null ? 7 : 10 * k(acc / 0.7), max: 10 },
      { label: 'LIVES LOST', value: String(s.deaths), points: 10 * k(1 - s.deaths / 2), max: 10 },
    ];
    for (const r of rows) r.points = Math.round(r.points);
    const total = rows.reduce((n, r) => n + r.points, 0);
    const grade = total >= 86 ? 'S' : total >= 70 ? 'A' : total >= 50 ? 'B' : 'C';
    return { ...s, kills: this.kills, time: s.time, bonus, accuracy: acc, bestRankName: RANKS[st.best].name, breakdown: rows, total, grade };
  }

  completeLevel() {
    this.state = 'outro';
    this.outroT = 0;
    const P = this.player;
    P.control = false;
    this.saveHi();
    const bonus = 2000 + Math.max(0, Math.round(P.hp)) * 20;
    const stats = this.outroStats = this.report(bonus), lives = this.lives, before = this.addScore(bonus);
    stats.bonus = this.score - before; // what it came to at his style rank
    stats.extraLife = this.lives > lives;
    sound.playMusic('levelclear');
    this.hud.banner('SECTION COMPLETE', this.def.outroText || 'Ingrid is safe — for now', 3);
    this.hud.cine(true);
    input.setMode('cine');
    this.after(2.6, () => this.hud.show(false));
    for (const e of [...this.enemies]) if (e.alive) e.leave();
    this.tells.flush(99);
    this.renderer.letterbox = 1;
  }

  // Exit cinematic: Cobra (and Ingrid) walk to the Mercury, climb in, and it pulls away.
  updateOutro(dt) {
    const P = this.player;
    const car = this.exitCar;
    this.outroT += dt;
    const t = this.outroT;
    const tx = car ? car.position.x - 0.4 : P.body.x + 30;
    const pp = P.tmp;
    for (const k in pp) pp[k] = 0;
    P.scripted = true;
    P.scriptPose = pp;
    P.scriptYaw = null;
    const b = P.body;
    P.settle(dt);
    if (!this.outroIn) {
      const dx = tx - b.x;
      if (Math.abs(dx) > 0.15 && t < 6) {
        b.x += Math.sign(dx) * Math.min(Math.abs(dx), 4.2 * dt);
        P.facing = Math.sign(dx);
        P.runPhase += dt * 4.2 * (2 * Math.PI / 3.1);
        Poses.walk(pp, P.runPhase, 1);
      } else {
        this.outroIn = true;
        this.outroInT = t;
        if (car) { car.userData.setDoor?.(1, 'L'); sound.sfx('carDoor'); }
      }
      P.scriptPos = new THREE.Vector3(b.x, b.y, Math.min(1, t * 0.3) * (car ? car.position.z - 1.4 : 0));
    } else {
      const k = t - this.outroInT;
      Poses.idle(pp, t);
      P.scriptVisible = k < 0.7;
      if (this.ingrid.state === 'following' && k > 0.9) { this.ingrid.state = 'hidden'; this.ingrid.rig.root.visible = false; }
      if (car) {
        if (k > 1.0 && !this.outroDoor) { this.outroDoor = true; car.userData.setDoor?.(0, 'L'); sound.sfx('carDoor'); }
        if (k > 1.6 && !this.outroEngine) { this.outroEngine = true; sound.sfx('engineIdle'); car.userData.setLights?.(true); }
        if (k > 2.2) {
          const v = Math.min(18, (k - 2.2) * 9);
          car.position.x += v * dt;
          car.updateMatrixWorld(true); // and its lights go with it
          for (const L of car.userData.lights || []) if (L.ref?.src) L.ref.src.pos.copy(L.pos).applyMatrix4(car.matrixWorld);
          for (const n of ['wheelFL', 'wheelFR', 'wheelRL', 'wheelRR']) { const w = car.getObjectByName(n); if (w) w.rotation.z -= v * dt / 0.36; }
          if (Math.random() < 0.7) this.particles.splash(car.position.x - 2.4, 0, car.position.z, 3);
        }
      }
    }
    const fx = car ? Math.min(car.position.x, (this.builder.exitX || b.x) + 8) : b.x;
    this.camRig.override = { pos: new THREE.Vector3(fx - 6, 2.2, 12), look: new THREE.Vector3(fx, 1.2, 0), fov: 32, blendTime: 1.5 };
    if (t > 7.5 && !this.outroDone) {
      this.outroDone = true;
      this.renderer.fade = 0;
      this.onLevelComplete && this.onLevelComplete(this.outroStats);
    }
    if (t > 6.2) this.renderer.fade = Math.min(1, (t - 6.2) / 1.2);
  }

  saveHi() {
    try { localStorage.setItem('cobra.hi', String(this.hi)); } catch (e) { /* storage blocked */ }
  }

  // ------------------------------------------------------------ render
  render(rawDt) {
    if (!this.scene || this.loading) return;
    const cam = this.camRig.cam;
    this.scene.updateMatrixWorld();
    if (this.wet && !this.renderOnly) this.wet.update(this.dt || rawDt, this.scene, cam);
    this.renderer.render(this.scene, cam, rawDt);
  }
}
