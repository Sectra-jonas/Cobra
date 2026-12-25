// Boot + top-level flow: press-start -> intro cinematic -> title -> levels -> victory.
import { Renderer } from './core/renderer.js';
import { input } from './core/input.js';
import { sound } from './core/sound.js';
import { settings } from './core/settings.js';
import { HUD } from './game/hud.js';
import { Game, DIFFICULTY } from './game/game.js';
import { Director } from './game/intro.js';
import { Menus } from './game/menu.js';
import { LoadingCard } from './game/ui/loading.js';
import { layout } from './game/ui/layout.js';
import { progress } from './game/ui/progress.js';
import testLevel from './levels/test.js';

window.bootStarted?.(); // everything above has arrived: see index.html

const q = new URLSearchParams(location.search);
const app = document.getElementById('app');
const ui = document.getElementById('ui');
const boot = document.getElementById('boot');
const bootbar = document.getElementById('bootbar');
const setBoot = (f) => { if (bootbar) bootbar.style.width = `${Math.round(f * 100)}%`; };
// fade the boot screen out, then take it out of rendering: its pulsing prompt would otherwise
// keep repainting (invisibly) for the whole session
const hideBoot = () => { boot.classList.add('done'); setTimeout(() => { boot.hidden = true; }, 900); };
/** The game cannot run: say why in words a player can use, and keep the details in the console. */
function bootError(e, text) {
  console.error(e);
  boot.hidden = false;
  boot.classList.remove('done', 'ready');
  if (window.bootSay) window.bootSay('COBRA CANNOT START', text, true); else boot.querySelector('.t').textContent = text;
}

let renderer = null, hud = null, game = null, director = null, menus = null, loading = null;
let mode = 'boot';
let last = performance.now();
let levels = [];
let touch = null;                              // on-screen controls, once loaded (core/touch.js)
let entry = { score: 0 };                      // what the player brought into the level: restarting goes back to it
let run = [];                                  // results of the levels cleared since the last new game
let won = false;                               // the victory card has been shown for this run
let reveal = false;                            // fading back in behind a card

// Modules the game can do without: a failed download must not cost the player the game.
const optional = (p) => import(p).catch((e) => { console.warn('[cobra] running without', p, e.message); return null; });

// All of them or none: with one missing the game would start in the wrong place.
async function loadLevels() {
  const list = await Promise.all(['./levels/city.js', './levels/rural.js', './levels/factory.js'].map((p) => import(p)));
  return list.map((m) => m.default);
}

const unlockAudio = () => { sound.unlock(); };
window.addEventListener('pointerdown', unlockAudio);
window.addEventListener('keydown', unlockAudio);
sound.setMusicVolume(settings.get('music'));
sound.setSfxVolume(settings.get('sfx'));
settings.on('music', (v) => sound.setMusicVolume(v));
settings.on('sfx', (v) => sound.setSfxVolume(v));
settings.on('difficulty', (d) => { if (game) game.difficulty = DIFFICULTY[d] || game.difficulty; });
input.onKey((e) => { menus?.typed(e); });

const pauseGame = () => { if (mode === 'game' && game?.state === 'play') game.togglePause(); };

// Pauses when the player looks away, full screen, wake lock: core/platform.js. Without it the
// game still has to stop when the tab is hidden or the controller drops out.
function wirePlatform(platform) {
  if (platform?.initPlatform) {
    platform.initPlatform({ pause: pauseGame, suspend: (on) => sound.setSuspended?.(on), gesture: () => { if (!sound.ready) sound.unlock(); } });
    return;
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseGame(); });
  window.addEventListener('blur', pauseGame);
  window.addEventListener('gamepaddisconnected', () => { if (input.device === 'gamepad') pauseGame(); });
}

// ------------------------------------------------------------------ flow

async function toTitle(fromIntro = false) {
  if (!fromIntro) {
    mode = 'loading';
    input.setMode('menu');
    hud.show(false);
    await loading.show(levels[0], 'BACK TO THE STREETS');
    try {
      if (!await game.loadLevel(0)) return; // a newer load has taken over
      director.attach();
      // the title's logo lights need their own shader variants: build them now, drawn black
      renderer.fade = 1;
      director.warmup();
      while (game.restoring) await new Promise((r) => setTimeout(r, 100)); // it puts every object back as it was: the logo comes after
    } catch (e) { loadFailed(e, () => toTitle()); return; }
    await loading.done(900);
    director.toTitle(true); // opens the menu through onTitle
    return;
  }
  mode = 'title';
  input.setMode('menu');
  menus.title();
}

function startPlay() {
  mode = 'game';
  input.setMode('game');
  reveal = won = false;
  entry = { score: game.score };
  progress.reach(game.levelIndex);
  game.state = 'play';
  hud.show(true);
  hud.day(!!game.def.sky?.sunAmt);
  hud.banner(game.def.name, game.def.subtitle || '', 3.2);
  const id = game.loadId;
  if (game.def.location) setTimeout(() => { if (game.loadId === id && mode === 'game') hud.location(game.def.location, game.def.locationSub || ''); }, 1800);
  sound.playMusic(game.def.music || 'city');
  sound.setAmbience(game.def.ambience || null);
  if (document.hidden || game.restoring || renderer.contextLost) pauseGame(); // switched away, or lost the picture, while it loaded
}

async function loadAndPlay(index) {
  mode = 'loading';
  input.setMode('menu');
  menus.hide();
  hud.show(false);
  await loading.show(levels[index]);
  renderer.fade = 1;
  renderer.letterbox = 0;
  director.detach();
  const score = game.score;
  try { if (!await game.loadLevel(index)) return; } catch (e) { loadFailed(e, () => { game.score = score; loadAndPlay(index); }); return; }
  game.score = score;
  game.player.scripted = false;
  game.player.control = true;
  game.camRig.override = null;
  game.camRig.blend = 0;
  await loading.done();
  renderer.fade = 0;
  startPlay();
}

function loadFailed(e, retry) {
  console.error(e);
  loading.hide();
  game.loading = false;
  game.state = 'idle';
  mode = 'card';
  menus.error('The level could not be built. Check the connection and try again.', retry);
}

/** Shows a card over the scene as the level left it. */
function card(show) {
  mode = 'card';
  hud.show(false);
  input.setMode('menu');
  show();
}

function cleared(stats) {
  const def = game.def, result = { grade: stats?.grade || null, score: Math.max(0, game.score - entry.score), time: stats?.time || 0 };
  run = run.filter((r) => r.def !== def);
  run.push({ def, ...result });
  return progress.record(def.id, result);
}

function wireGame() {
  game.onPause = (p) => { input.setMode(p ? 'menu' : 'game'); if (p) menus.pause(); else menus.hide(); };
  game.onLevelComplete = (stats) => {
    renderer.letterbox = 0;
    if (game.def.final) { victory(stats); return; }
    const better = cleared(stats), index = game.levelIndex, next = levels[index + 1];
    if (next) progress.reach(index + 1);
    setTimeout(() => card(() => {
      game.state = 'idle'; // the exit scene is over: hold its last frame behind the card
      reveal = true;
      menus.onContinue = () => { if (next) loadAndPlay(index + 1); else victory(null); };
      menus.levelCard(game.def, stats, next, better);
    }), 400);
  };
  game.onGameOver = () => {
    const index = game.levelIndex, score = game.score;
    const ask = () => {
      menus.onContinue = () => { game.newGame(menus.difficulty); run = []; loadAndPlay(index); };
      menus.gameOver(levels[index], score);
    };
    card(() => { if (menus.qualifies(score)) menus.nameEntry(score, ask); else ask(); });
  };
  game.onVictory = (stats) => victory(stats);
  menus.onStart = (diff, index = 0) => {
    game.newGame(diff);
    run = [];
    if (index > 0) { loadAndPlay(index); return; }
    // the title plays on the first level's street, so it is already built: glide straight in
    director.onGameStart = () => startPlay();
    director.startGame();
    mode = 'starting';
    input.setMode('cine');
  };
  menus.onResume = () => game.togglePause();
  const again = () => { sound.setMuffle(0); game.score = entry.score; loadAndPlay(game.levelIndex); };
  menus.onRestart = again;
  menus.onReplay = again;
  menus.onQuit = () => { sound.setMuffle(0); toTitle(); };
  menus.onGiveUp = () => toTitle();
  director.onTitle = () => { mode = 'title'; input.setMode('menu'); menus.title(); };
}

function victory(stats) {
  if (won) return;
  won = true;
  if (stats !== null) cleared(stats || game.report?.(0));
  progress.finish();
  sound.playMusic('victory');
  card(() => {
    menus.onContinue = () => { if (menus.qualifies(game.score)) menus.nameEntry(game.score, () => toTitle()); else toTitle(); };
    menus.victory(game.score, run);
  });
}

async function start() {
  setBoot(0.1);
  const [list, platform, touchModule] = await Promise.all([q.get('level') === 'test' ? [testLevel] : loadLevels(), optional('./core/platform.js'), optional('./core/touch.js')]);
  levels = list;
  touch = touchModule?.touch || null;
  if (touch) { touch.onLayout = (box) => layout.setThumbs(box); if (touch.box) layout.setThumbs(touch.box); }
  wirePlatform(platform);
  setBoot(0.35);
  game = new Game(renderer, hud, levels);
  game.onProgress = (f) => setBoot(0.5 + f / 2);
  window.__game = game;
  window.__director = () => director;
  window.__input = input;
  menus = new Menus(ui, game, { platform, renderer });
  window.__menus = menus;
  loading = new LoadingCard(ui);
  director = new Director(game, ui);
  wireGame();
  game.newGame(q.get('difficulty') || menus.difficulty);
  setBoot(0.5);
  await game.propsPromise;
  window.bootLoaded?.();

  const direct = q.has('level');
  await game.loadLevel(direct ? (q.get('level') === 'test' ? 0 : Math.min(parseInt(q.get('level'), 10) || 0, levels.length - 1)) : 0);
  setBoot(1);
  if (direct) {
    hideBoot();
    startPlay();
    window.__ready = true;
    return;
  }
  director.attach();
  director.warmup();
  game.state = 'cinematic';
  renderer.fade = 1;
  // a gesture is required before audio can play: hold on a press-start screen
  hud.prime();
  boot.classList.add('ready');
  const prompt = () => {
    if (mode !== 'press') return;
    const go = { touch: 'TAP TO START', gamepad: 'PRESS ANY BUTTON' }[input.device] || (layout.touch ? 'TAP TO START' : 'PRESS ANY KEY');
    boot.querySelector('.t').innerHTML = `<div class="ok">READY</div><div class="go">${go}</div>`
      + `<div class="sub">${go === 'PRESS ANY KEY' ? 'OR CLICK ANYWHERE · ' : ''}HEADPHONES RECOMMENDED</div>`;
  };
  mode = 'press';
  prompt();
  input.onDevice?.(prompt);
  window.__ready = true;
  if (q.has('autostart')) beginIntro();
}

function beginIntro() {
  if (mode !== 'press') return;
  sound.unlock();
  hideBoot();
  if (q.has('skipintro')) { director.toTitle(true); return; }
  mode = 'intro';
  input.setMode('cine');
  director.startIntro();
}
window.addEventListener('keydown', () => beginIntro());
window.addEventListener('pointerdown', () => beginIntro());

// ------------------------------------------------------------------ loop

// What the on-screen controls show: one object, refilled every frame. The HUD steps aside with them.
const ctx = { rage: 0, rageActive: false, grenades: 0, dodge: 1, weapon: 'headbutt', nearLadder: false, cinematic: false };
function feedTouch() {
  const P = game.player;
  ctx.cinematic = game.state !== 'play' || renderer.letterbox > 0.5; // a scene inside the level: clear the picture
  if (game.state !== 'paused') hud.cine(ctx.cinematic);
  if (!touch || !P?.body) return;
  ctx.rage = P.rage || 0;
  ctx.rageActive = P.rageT > 0;
  ctx.grenades = P.grenades || 0;
  ctx.dodge = P.dodgeReady ?? 1;
  ctx.weapon = P.weapon;
  ctx.nearLadder = !!(P.body.climbing || game.world?.ladderAt?.(P.body.x, P.body.y + 0.1, 0.5));
  touch.setContext(ctx);
}

const fps = { el: null, n: 0, t: 0, worst: 0 };
function showFps(dt) {
  if (!settings.get('fps')) { if (fps.el) { fps.el.remove(); fps.el = null; } return; }
  if (!fps.el) { fps.el = document.createElement('div'); fps.el.className = 'fps'; fps.el.setAttribute('aria-hidden', 'true'); ui.appendChild(fps.el); }
  fps.n++; fps.t += dt; fps.worst = Math.max(fps.worst, dt);
  if (fps.t < 0.5) return;
  fps.el.textContent = `${Math.round(fps.n / fps.t)} FPS  ${Math.round(fps.worst * 1000)} ms`;
  fps.n = fps.t = fps.worst = 0;
}

function frame(now) {
  requestAnimationFrame(frame); // first, so that one bad frame cannot stop the game for good
  const full = Math.max(0, now - last) / 1000, rawDt = Math.min(0.05, full);
  window.__fps = (window.__fps || 60) * 0.95 + (1 / Math.max(1e-3, full)) * 0.05;
  last = now;
  input.update();
  if (input.pressed('c64') && mode !== 'boot' && menus?.mode !== 'name') { renderer.c64 = !renderer.c64; if (menus?.mode === 'settings') menus.settings.refresh(menus.el); }
  if (game && game.scene) {
    if (mode === 'press' && input.device === 'gamepad' && (input.pressed('confirm') || input.pressed('fire') || input.pressed('back'))) beginIntro();
    // the scene stands still while the graphics are restored: that shows everything once and then hides it again
    if (!game.loading && (mode === 'intro' || mode === 'title' || mode === 'starting' || mode === 'press')) director.update(rawDt);
    if (menus) menus.update(rawDt);
    if (mode === 'game') feedTouch();
    if (mode !== 'loading') game.update(rawDt);
    if (reveal) renderer.fade = Math.max(0, renderer.fade - rawDt * 1.6);
    game.render(rawDt);
  }
  showFps(full);
}

try {
  renderer = new Renderer(app);
  hud = new HUD(ui);
  try { input.buildTouch(ui); } catch (e) { console.error(e); } // keyboard and pad still work
  layout.refresh();
  app.querySelector('canvas')?.setAttribute('aria-label', 'COBRA game view');
} catch (e) { renderer = null; bootError(e, 'It needs WebGL 2, and this browser would not start it. Try another browser, or turn hardware acceleration on.'); }
if (renderer) {
  start().catch((e) => bootError(e, 'Check the connection and try again.'));
  requestAnimationFrame(frame);
}
