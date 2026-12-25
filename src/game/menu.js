// DOM menus: title, new game, level select, settings, controls, pause, and the cards between
// levels (tally and grade, game over, C64-style name entry, victory). One screen is open at a
// time; `mode` names it. The selection is the browser's own focus (ui/nav.js), so mouse, touch,
// keyboard, gamepad and screen readers all drive the same elements.
import { input } from '../core/input.js';
import { sound } from '../core/sound.js';
import { settings } from '../core/settings.js';
import { ICONS, levelArt } from './ui/icons.js';
import { layout, reducedMotion, addStyle } from './ui/layout.js';
import { MENU_CSS } from './ui/menu-css.js';
import { progress, NAME_LENGTH } from './ui/progress.js';
import { SettingsScreen, DIFFICULTIES } from './ui/settings-screen.js';
import { ControlsScreen } from './ui/controls-screen.js';
import { focusItem, moveFocus, navItems } from './ui/nav.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pad6 = (n) => String(Math.max(0, Math.round(n))).padStart(6, '0');
const clock = (t) => `${Math.floor(t / 60)}:${String(Math.round(t) % 60).padStart(2, '0')}`;
/** 'LEVEL 1 — THE CITY' -> ['LEVEL 1', 'THE CITY'] */
export const splitName = (def) => { const p = String(def?.name || '').split(' — '); return p.length > 1 ? p : ['', p[0]]; };

const BACK = `<button type="button" class="nav back" data-act="back" aria-label="Back"><i aria-hidden="true" style="width:20px">${ICONS.back}</i><span>BACK</span></button>`;
// what a tally line is worth: points earned, marks toward the grade ('24/30') or a plain score
const worth = (r, n) => (r.max ? `${n}/${r.max}` : r.plain ? pad6(n) : `+${n}`);
const btn = (act, label, { cls = '', v = '', icon = '' } = {}) => `<button type="button" class="nav btn ${cls}" data-act="${act}"${v !== '' ? ` data-v="${esc(v)}"` : ''}>${label}${icon ? ICONS[icon] : ''}</button>`;
const item = (act, label, small = '', cls = '', role = 'menuitem') => `<button type="button" role="${role}" class="nav it ${cls}" data-act="${act}">${label}${small ? `<small>${esc(small)}</small>` : ''}</button>`;
const TAB_PADS = [4, 5]; // shoulder buttons flip through tabs
// the big cards lie side by side, upright phones stack them
const CARD_HINTS = () => [[layout.kind === 'port' ? 'move' : 'change', 'SELECT'], ['confirm', 'CONFIRM'], ['back', 'BACK']];

export class Menus {
  /** opts: { renderer, platform, levels } (platform: core/platform.js when it is there) */
  constructor(ui, game, { renderer = game.renderer, platform = null, levels = game.levels } = {}) {
    addStyle(MENU_CSS);
    this.ui = ui;
    this.game = game;
    this.renderer = renderer;
    this.levels = levels;
    this.el = document.createElement('div');
    this.el.className = 'menu';
    ui.appendChild(this.el);
    this.mode = null;
    this.screen = null;
    this.rep = {};
    this.lockEnd = 0;
    this.settings = new SettingsScreen({
      canFullscreen: !!platform?.canFullscreen?.(),
      homeScreen: !!(platform?.isIOS && !platform.canFullscreen?.() && !platform.isStandalone?.()),
      isFullscreen: () => !!platform?.isFullscreen?.(),
      setFullscreen: (on) => platform?.toggleFullscreen?.(on),
      isC64: () => this.renderer.c64,
      setC64: (on) => { this.renderer.c64 = on; },
    });
    this.controlsPage = new ControlsScreen();
    platform?.onFullscreenChange?.(() => { if (this.mode === 'settings') this.settings.refresh(this.el); });

    const el = this.el;
    // A finger may still be down when a screen opens (the tap that skipped the intro): its click then
    // lands on whatever appeared under it. Only a press that began on this screen counts.
    window.addEventListener('pointerdown', () => { this.pressedOn = this.screen; }, true);
    const press = (t) => {
      if (this.busy) return;
      if (t) this.act(t.dataset.act, t.dataset.v, t); else if (this.screen?.tally) this.skipTally();
    };
    el.addEventListener('click', (e) => {
      if (e.detail && this.pressedOn !== this.screen) return; // detail 0: keyboard, pad or a screen reader
      const t = e.target.closest('[data-act]');
      if (e.detail && this.tapped === (t || el)) { this.tapped = null; return; }
      press(t);
    });
    // Browsers make no click for a finger while another one is down: a thumb still resting where the
    // stick was, or two thumbs overlapping on the letters. Those taps are read here.
    const fingers = new Map(); // pointerId -> { t: item under it, screen, x, y, shared: not alone on the glass }
    window.addEventListener('pointerdown', (e) => {
      this.tapped = null;
      if (e.pointerType === 'mouse') return;
      if (e.isPrimary) fingers.clear();
      const p = { t: e.target.closest?.('[data-act]') || null, screen: this.screen, x: e.clientX, y: e.clientY, shared: fingers.size > 0 };
      for (const q of fingers.values()) q.shared = true;
      fingers.set(e.pointerId, p);
    }, true);
    window.addEventListener('pointercancel', (e) => fingers.delete(e.pointerId), true);
    window.addEventListener('pointerup', (e) => {
      const p = fingers.get(e.pointerId);
      fingers.delete(e.pointerId);
      if (!p?.shared || !this.mode || p.screen !== this.screen || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 24) return;
      const at = document.elementFromPoint(e.clientX, e.clientY), t = at?.closest('[data-act]') || null;
      if (!at || !el.contains(at) || t !== p.t) return;
      this.tapped = t || el; // should a click follow after all, it is spent
      if (t?.matches('.nav') && !this.busy) focusItem(t, false);
      press(t);
    }, true);
    el.addEventListener('pointerdown', (e) => { if (this.mode === 'settings') this.settings.drag(e); });
    // hovering selects, but only when the mouse really moves (not when a screen opens under it)
    el.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || (!e.movementX && !e.movementY)) return;
      const t = e.target.closest('.nav');
      if (t && t !== document.activeElement && !t.matches('.tabs *') && this.mode !== 'settings') { focusItem(t, false); sound.sfx('uiMove'); }
    });
    // Enter, Space and the arrows come through input.js like the pad's buttons; the browser's own
    // handling of them would press a focused button twice
    const own = (e) => {
      if (this.mode && !e.ctrlKey && !e.metaKey && !e.altKey && ['Enter', 'NumpadEnter', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace'].includes(e.code)) e.preventDefault();
    };
    // a press beside the items (or the late half of the tap that opened the screen) keeps the selection
    window.addEventListener('mousedown', (e) => { if (this.mode && (this.pressedOn !== this.screen || !e.target.closest?.('button, a, input, [tabindex]'))) e.preventDefault(); });
    window.addEventListener('keydown', own);
    window.addEventListener('keyup', own);
    input.onDevice?.(() => this.paintHints());
  }

  get difficulty() { return settings.get('difficulty'); }
  get paused() { return this.game.state === 'paused'; }
  get busy() { return performance.now() < this.lockEnd; }
  /** Ignores input for a moment. Clock time, so a slow device is not locked for longer. */
  lock(s) { this.lockEnd = performance.now() + s * 1000; }
  // How long a card that turns up by itself holds still. Its buttons lie where the thumbs have just
  // been fighting, so fingers and pads wait until it can have been seen.
  get cardLock() { return input.device === 'keyboard' ? 0.35 : 0.9; }

  // ---------------------------------------------------------------- frame
  /**
   * Shows a screen. opts: dim (darken the scene behind), focus (selector of the first selection),
   * back (function, or none if there is no way back), scroll (up/down scroll the text),
   * lock (seconds the screen ignores input, so the press that opened it cannot act on it),
   * hints ([[action glyph, text], ...] for the footer, or a function that returns them).
   */
  open(mode, html, opts = {}) {
    this.mode = mode;
    this.screen = opts;
    this.el.innerHTML = html;
    this.el.classList.add('on');
    this.el.classList.toggle('dim', opts.dim !== false);
    this.lock(opts.lock ?? 0.12);
    this.rep = {};
    this.paintHints();
    focusItem((opts.focus && this.el.querySelector(opts.focus)) || navItems(this.el).find((e) => !e.matches('.back, .tabs *')) || navItems(this.el)[0]);
  }

  hide() {
    this.el.classList.remove('on', 'dim');
    this.mode = null;
    this.screen = null;
    if (this.el.contains(document.activeElement)) document.activeElement.blur();
  }

  // Footer hints for keyboard and pad; fingers have buttons for everything.
  paintHints() {
    const box = this.el.querySelector('.hint');
    if (!box || !this.screen) return;
    const kb = input.device === 'keyboard', { hints, back } = this.screen;
    const list = (typeof hints === 'function' ? hints() : hints) || [['move', 'SELECT'], ['confirm', 'CONFIRM'], ...(back ? [['back', 'BACK']] : [])];
    const glyph = (a) => (a === 'move' ? (kb ? '↑ ↓' : 'STICK') : a === 'change' ? (kb ? '← →' : 'STICK ← →') : input.glyph(a));
    box.innerHTML = input.device === 'touch' ? '' : list.map(([a, t]) => (a ? `<kbd class="${kb ? '' : 'pad'}">${glyph(a)}</kbd> ${t}` : `<span>${t}</span>`)).join('');
    if (this.mode === 'controls' && !this.controlsPage.tab) this.redraw();
  }

  // Replaces the tab content without touching the rest of the sheet.
  redraw() {
    const page = this.mode === 'settings' ? this.settings : this.controlsPage;
    const cur = page.tab || input.device;
    for (const t of this.el.querySelectorAll('[role=tab]')) t.setAttribute('aria-selected', String(t.dataset.v === cur));
    const body = this.el.querySelector('#m-tabbody');
    body.innerHTML = page.rowsHtml();
    body.scrollTop = 0;
  }

  sheet(title, body, { sub = '', side = '', foot = '', cls = '', back = true, raw = false } = {}) {
    return `<section class="sheet ${cls}" role="dialog" aria-modal="true" aria-labelledby="m-title">
      <header class="m-head">${back ? BACK : ''}<h2 id="m-title">${title}</h2>${sub ? `<div class="sub">${sub}</div>` : ''}${side}</header>
      ${raw ? body : `<div class="m-body">${body}</div>`}
      <footer class="m-foot"><div class="hint" aria-hidden="true"></div>${foot}</footer></section>`;
  }

  // ---------------------------------------------------------------- title
  title() { this.mainMenu(0.45); }

  mainMenu(lock) {
    const at = Math.min(progress.reached, this.levels.length - 1), [no, name] = splitName(this.levels[at]);
    const where = layout.title.side === 'split' ? no : `${no} · ${name}`;
    const items = [
      progress.played && item('continue', 'CONTINUE', where, 'big'),
      item('new', progress.played ? 'NEW GAME' : 'START GAME', '', progress.played ? '' : 'big'),
      this.levels.length > 1 && item('levels', 'LEVEL SELECT'),
      item('settings', 'SETTINGS'),
      item('controls', 'CONTROLS'),
      item('scores', 'HI-SCORES'),
      item('about', 'ABOUT'),
    ].filter(Boolean).join('');
    this.open('main', `<div class="m-main"><div class="m-list" role="menu" aria-label="Main menu">${items}</div>
      <div class="m-credit">Based on Ocean Software's 1986 COBRA</div><div class="hint m-hint" aria-hidden="true"></div></div>`,
    { dim: false, lock, focus: this.last && `[data-act=${this.last}]`, hints: [['move', 'SELECT'], ['confirm', 'CONFIRM']] });
  }

  newGame() {
    const cards = DIFFICULTIES.map((d, i) => `<button type="button" class="nav pick" data-act="start" data-v="${d.id}"><span class="tx">
      <span class="heads" aria-hidden="true">${[0, 1, 2].map((j) => `<span class="${j <= i ? 'on' : ''}">${ICONS.skull}</span>`).join('')}</span>
      <b>${d.name}</b><p>${d.text}</p>${d.id === this.difficulty ? `<span class="cur">${progress.played ? 'LAST PLAYED' : 'RECOMMENDED'}</span>` : ''}</span></button>`).join('');
    this.open('newgame', this.sheet('NEW GAME', `<div class="picks">${cards}</div>`, { sub: 'CHOOSE A DIFFICULTY' }),
      { focus: `[data-v=${this.difficulty}]`, back: () => this.mainMenu(), hints: CARD_HINTS });
  }

  levelSelect() {
    const cards = this.levels.map((def, i) => {
      const [no, name] = splitName(def), open = i <= progress.reached, b = progress.best[def.id ?? i];
      const res = !open ? `<p>Clear ${esc(splitName(this.levels[i - 1])[1])} to open it.</p>`
        : b ? `<span class="res"><span>BEST <strong>${pad6(b.score)}</strong></span>${b.time ? `<span>TIME <strong>${clock(b.time)}</strong></span>` : ''}</span>` : '<span class="res">NOT CLEARED YET</span>';
      return `<button type="button" class="nav pick ${open ? '' : 'locked'}" data-act="level" data-v="${i}" ${open ? '' : 'aria-disabled="true"'}>
        <span class="art">${levelArt(def.id)}<span class="num">${esc(no)}</span>${open ? '' : `<span class="lk">${ICONS.lock}</span>`}${b?.grade ? `<span class="grade" aria-label="Grade ${esc(b.grade)}">${esc(b.grade)}</span>` : ''}</span>
        <span class="tx"><b>${esc(name)}</b>${res}</span></button>`;
    }).join('');
    const diff = DIFFICULTIES.find((d) => d.id === this.difficulty) || DIFFICULTIES[1];
    this.open('levels', this.sheet('LEVEL SELECT', `<div class="picks">${cards}</div>`, { sub: diff.name, cls: 'levels' }),
      { focus: `[data-v="${Math.min(progress.reached, this.levels.length - 1)}"]`, back: () => this.mainMenu(), hints: CARD_HINTS });
  }

  // ---------------------------------------------------------------- shared by title and pause
  settingsMenu() {
    this.open('settings', this.sheet('SETTINGS', this.settings.html(), { raw: true, cls: 'full', side: btn('defaults', 'DEFAULTS', { cls: 'alt small' }) }),
      { focus: '.row', back: () => this.home(), hints: [['move', 'SELECT'], ['change', 'CHANGE'], ['back', 'BACK']] });
  }

  controls() {
    this.controlsPage.tab = null; // follow the device in use until a tab is chosen
    this.open('controls', this.sheet('CONTROLS', this.controlsPage.html(), { raw: true, cls: 'full' }),
      { focus: '[role=tab][aria-selected=true]', scroll: true, back: () => this.home(), hints: [['change', 'DEVICE'], ['move', 'SCROLL'], ['back', 'BACK']] });
  }

  home() { if (this.paused) this.pause(this.last); else this.mainMenu(); }

  about() {
    this.open('about', this.sheet('ABOUT', `
      <p>A tribute to <i>Cobra</i> by Ocean Software (1986) for the Commodore 64, ZX Spectrum and Amstrad CPC, based on the Warner Bros. film. The C64 version was written by Zach Townsend with graphics by Karen Davies, from an idea by Jonathan Smith, whose Spectrum version won Newsfield's Best Platform Game award. Martin Galway wrote the music.</p>
      <p>This remake keeps the original's rules (headbutts, weapons in burgers, the Quackometer, prams, bazooka women, Ingrid and the Night Slasher) and rebuilds everything else: real-time lighting, rain, wet streets, procedural models, music and sound. No image or audio files are used.</p>
      <p>Press F2 on a keyboard, or use SETTINGS, to see it the way 1986 did.</p>`, { sub: 'A MODERN REMAKE', cls: 'mid full' }),
    { scroll: true, back: () => this.mainMenu(), hints: [['move', 'SCROLL'], ['back', 'BACK']] });
  }

  hiscores(mark = -1, done = null) {
    const rows = progress.scores.map(([n, s], i) => `<div class="r${i === mark ? ' me' : ''}"><span>${String(i + 1).padStart(2, '0')}</span><span>${esc(n)}</span><span>${pad6(s)}</span></div>`).join('');
    this.open('scores', this.sheet('HI-SCORES', `<div class="names">${rows}</div>`, { sub: 'COBRA HALL OF FAME', cls: 'slim full', back: !done, foot: done ? btn('go', 'CONTINUE', { icon: 'next' }) : '' }),
      { scroll: true, back: done ? null : () => this.mainMenu(), go: done, focus: done ? '.btn' : '.back', hints: done ? [['confirm', 'CONTINUE']] : [['back', 'BACK']] });
  }

  // ---------------------------------------------------------------- pause
  pause(focus) {
    const g = this.game, s = g.hudState?.() || {};
    const line = (icon, name, value, ok) => `<div class="ln${ok ? ' ok' : ''}"><span class="ico">${ICONS[icon]}</span><span class="n">${name}</span><span class="v">${value}${ok ? ' ✓' : ''}</span></div>`;
    const ing = { hidden: 'MISSING', waiting: 'NEEDS YOU', following: 'WITH YOU', carried: 'KIDNAPPED', fleeing: 'RUNNING', gone: 'TAKEN', hiding: 'HIDING' }[s.ingrid] || '';
    const [no, name] = splitName(g.def);
    this.open('pause', `<div class="m-pause"><div><h2 id="m-title">PAUSED</h2><div class="m-list" role="menu" aria-labelledby="m-title">
        ${item('resume', 'RESUME', '', 'big')}${item('restart', 'RESTART LEVEL')}${item('settings', 'SETTINGS')}${item('controls', 'CONTROLS')}${item('quit', 'QUIT TO TITLE')}</div></div>
      <aside class="stat"><h3>${esc([no, name].filter(Boolean).join(' · '))}</h3>
        ${line('burger', 'Burgers', `${s.burgers?.size ?? 0} of 4`, s.burgers?.size >= 4)}${line('heart', 'Ingrid', ing, s.ingrid === 'following')}${line('skull', 'Gang', `${Math.min(s.kills, s.quota)} of ${s.quota}`, s.kills >= s.quota)}${line('cobra', 'Lives', s.lives)}
        <div class="ln"><span class="n">Score</span><span class="v">${pad6(s.score)}</span></div></aside>
      <div class="hint m-hint" aria-hidden="true"></div></div>`, { focus: focus && `[data-act=${focus}]`, back: () => this.act('resume') });
  }

  confirmQuit(kind) {
    const quit = kind === 'quit';
    this.open('confirm', this.sheet(quit ? 'QUIT TO TITLE?' : 'RESTART LEVEL?', `<p class="over">${quit ? 'This level starts over the next time you continue.' : 'You keep your lives and go back to the score you entered this level with.'}</p>`,
      { cls: 'slim', back: false, foot: `${btn('back', 'CANCEL', { cls: 'alt' })}${btn(`do-${kind}`, quit ? 'QUIT' : 'RESTART')}` }),
    { focus: '[data-act=back]', back: () => this.pause(kind), hints: [] });
  }

  // ---------------------------------------------------------------- cards
  /**
   * Level cleared. stats: { kills, time, bonus, extraLife?, grade?, breakdown? } where breakdown is a list of
   * { label, value, points, max? } lines, where points of max count toward the grade.
   * `better`: what progress.record() said improved.
   */
  levelCard(def, stats = {}, next = null, better = {}) {
    const rows = [];
    const b = Array.isArray(stats.breakdown) ? stats.breakdown : [];
    for (const r of b) rows.push({ label: r.label, value: r.value ?? '', points: r.points, max: r.max });
    if (!b.length) {
      if (stats.kills !== undefined) rows.push({ label: 'GANG TAKEN DOWN', value: stats.kills });
      if (stats.time !== undefined) rows.push({ label: 'TIME', value: clock(stats.time) });
    }
    if (stats.bonus) rows.push({ label: 'ENERGY BONUS', points: stats.bonus });
    if (stats.extraLife) rows.push({ label: 'EXTRA LIFE', value: '+1' });
    this.result('level', `${esc(splitName(def)[1])} CLEARED`, rows, {
      sub: next ? `NEXT: ${esc(splitName(next)[1])}` : '', grade: stats.grade, note: better.grade && !better.first ? 'NEW BEST GRADE' : better.score && !better.first ? 'NEW BEST SCORE' : '',
      foot: `${btn('replay', 'PLAY AGAIN', { cls: 'alt' })}${btn('go', 'CONTINUE', { icon: 'next' })}`,
    });
  }

  /** run: the levels cleared on the way here, [{ def, grade, score }] */
  victory(score, run = []) {
    const rows = run.map((r) => ({ label: splitName(r.def)[1], value: r.grade ? `GRADE ${r.grade}` : '', points: r.score, plain: true }));
    this.result('victory', 'THE CURE', rows, { sub: 'THE NIGHT SLASHER IS DEAD · INGRID IS SAFE', lead: '“You\'re the disease… and I\'m the cure.”', total: 'FINAL SCORE', score, foot: btn('go', 'CONTINUE', { icon: 'next' }) });
  }

  // Tally lines slide in one after another and count up, then the grade lands. A press skips
  // to the end, the next one continues.
  result(mode, title, rows, { sub, grade, note = '', lead = '', total = 'SCORE', score = this.game.score, foot }) {
    const num = (v) => (typeof v === 'number' ? v : null);
    const line = (r, cls = '') => `<div class="tr ${cls}"><span>${esc(r.label)}</span><b><i style="font-style:normal">${esc(r.value ?? '')}</i>${r.points || r.max ? `<em>${worth(r, r.points)}</em>` : ''}</b></div>`;
    const html = `${lead ? `<p class="lead">${lead}</p>` : ''}<div class="result"><div class="tally">${rows.map((r) => line(r)).join('')}${line({ label: total, value: pad6(score) }, 'total')}</div>
      ${grade ? `<div class="rank"><span>GRADE</span><b>${esc(grade)}</b>${note ? `<span class="new">${note}</span>` : ''}</div>` : note ? `<div class="rank"><span class="new">${note}</span></div>` : ''}</div>`;
    this.open(mode, this.sheet(title, html, { sub, back: false, foot, cls: mode === 'victory' ? 'win' : '' }), { focus: '[data-act=go]', lock: this.cardLock, hints: [['confirm', 'CONTINUE']] });
    const els = [...this.el.querySelectorAll('.tr')];
    this.screen.tally = {
      t: 0, i: -1, grade: this.el.querySelector('.rank'),
      rows: els.map((el, i) => { const last = i === els.length - 1; return { el, val: el.querySelector('i'), pts: el.querySelector('em'), n: last ? score : num(rows[i].value), row: rows[i], p: last ? 0 : rows[i].points || 0, last }; }),
    };
    if (reducedMotion.matches) this.skipTally();
  }

  tickTally(dt) {
    const T = this.screen.tally, STEP = 0.42;
    T.t += dt;
    const i = Math.floor(T.t / STEP);
    if (i !== T.i && i < T.rows.length) { T.i = i; T.rows[i].el.classList.add('in'); T.rows[i].el.scrollIntoView({ block: 'nearest' }); sound.sfx('uiMove', { pitch: 0.8 + i * 0.06 }); }
    T.rows.forEach((r, j) => {
      if (j > i || r.done) return;
      const k = Math.min(1, (T.t - j * STEP) / (STEP * (r.last ? 2 : 0.9))), e = 1 - (1 - k) ** 3;
      if (r.n !== null) r.val.textContent = r.last ? pad6(r.n * e) : Math.round(r.n * e);
      if (r.p) r.pts.textContent = worth(r.row, Math.round(r.p * e));
      if (k >= 1) r.done = true;
    });
    if (T.t > T.rows.length * STEP + 0.5) this.endTally(true);
  }

  endTally(show) {
    const T = this.screen.tally;
    this.screen.tally = null;
    if (!T.grade) return;
    T.grade.classList.add('in');
    if (!show || reducedMotion.matches) return;
    T.grade.animate([{ transform: 'scale(2.6)', opacity: 0 }, { transform: 'scale(.94)', opacity: 1, offset: 0.6 }, { transform: 'scale(1)' }], { duration: 380, easing: 'cubic-bezier(.3,.9,.4,1)' });
    sound.sfx('impactBoom', { volume: 0.5 });
  }

  skipTally() {
    const T = this.screen.tally;
    if (!T) return;
    for (const r of T.rows) {
      r.el.classList.add('in');
      if (r.n !== null) r.val.textContent = r.last ? pad6(r.n) : r.n;
      if (r.p) r.pts.textContent = worth(r.row, r.p);
    }
    T.rows[T.rows.length - 1].el.scrollIntoView({ block: 'nearest' }); // on a low screen the list scrolls
    this.endTally(false);
    this.lock(0.15);
  }

  gameOver(def, score) {
    const [no, name] = splitName(def);
    this.open('gameover', this.sheet('GAME OVER', `<p class="over">The street wins this round. Your score: <strong>${pad6(score)}</strong></p>
      <p class="over">Go again from <strong>${esc([no, name].filter(Boolean).join(' · '))}</strong> with three lives? The score starts over.</p>`,
    { cls: 'slim', back: false, foot: `${btn('giveup', 'QUIT', { cls: 'alt' })}${btn('go', 'TRY AGAIN', { icon: 'next' })}` }), { focus: '[data-act=go]', lock: Math.max(0.5, this.cardLock), hints: [] });
  }

  /** Something failed to load: say so and offer a way out instead of a black screen. */
  error(text, retry) {
    this.open('error', this.sheet('THAT DID NOT LOAD', `<p class="over">${esc(text)}</p>`, { cls: 'slim', back: false, foot: `${btn('reload', 'RELOAD PAGE', { cls: 'alt' })}${retry ? btn('go', 'TRY AGAIN', { icon: 'next' }) : ''}` }), { go: retry, focus: retry ? '[data-act=go]' : undefined, hints: [] });
  }

  // ---------------------------------------------------------------- name entry
  qualifies(score) { return progress.qualifies(score); }

  nameEntry(score, done) {
    this.entry = { name: progress.name, score, done };
    const cells = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'].map((c) => `<button type="button" class="nav" data-act="key" data-v="${c}">${c}</button>`).join('');
    this.open('name', this.sheet('NEW HI-SCORE', `<div class="slots" role="img" aria-live="polite">${'<span></span>'.repeat(NAME_LENGTH)}</div>
      <div class="keys" role="group" aria-label="Letters">${cells}<button type="button" class="nav w2" data-act="key" data-v=" ">SPACE</button><button type="button" class="nav w2" data-act="erase" aria-label="Delete">${ICONS.erase}</button></div>`,
    { sub: `ENTER YOUR NAME · ${pad6(score)}`, cls: 'full', back: false, foot: btn('submit', 'DONE') }),
    { focus: progress.name || input.device === 'keyboard' ? '[data-act=submit]' : '[data-v=A]', lock: this.cardLock,
      hints: () => (input.device === 'keyboard' ? [['', 'TYPE YOUR NAME'], ['backspace', 'DELETE'], ['confirm', 'DONE']] : [['move', 'SELECT'], ['confirm', 'PICK'], ['back', 'DELETE']]) });
    this.paintName();
  }

  paintName() {
    const name = this.entry.name, box = this.el.querySelector('.slots');
    box.setAttribute('aria-label', `Name: ${name || 'empty'}`);
    [...box.children].forEach((s, i) => { s.textContent = name[i] || ''; s.className = i === Math.min(name.length, NAME_LENGTH - 1) ? 'at' : ''; });
  }

  type(c) {
    if (this.entry.name.length >= NAME_LENGTH) { sound.sfx('uiBack'); return; }
    this.entry.name += c;
    sound.sfx('typewriter');
    this.paintName();
  }

  erase() {
    this.entry.name = this.entry.name.slice(0, -1);
    sound.sfx('uiMove');
    this.paintName();
  }

  submitName() {
    const { name, score, done } = this.entry;
    sound.sfx('uiSelect');
    this.hiscores(progress.addScore(name, score), done);
  }

  /** Every keydown comes through here: a physical keyboard types straight into the name. */
  typed(e) {
    if (this.mode !== 'name' || this.busy || e.ctrlKey || e.metaKey) return;
    if (/^[a-zA-Z0-9 ]$/.test(e.key)) this.type(e.key.toUpperCase());
    else if (e.key === 'Backspace') this.erase();
    else if (e.key === 'Enter' && !e.repeat) { this.submitName(); input.setMode('menu'); } // spent: the table must not take it too
  }

  // ---------------------------------------------------------------- input
  update(dt) {
    if (!this.mode) return;
    if (this.screen.tally) this.tickTally(dt);
    if (this.busy) return;
    // letters are also WASD, Space and Enter: while a name is typed, typed() has the keyboard
    const typing = this.mode === 'name' && input.device === 'keyboard';
    for (const d of ['up', 'down', 'left', 'right']) {
      if (typing) break;
      if (input.pressed(d)) { this.rep[d] = 0.38; this.move(d); } else if (!input.down(d)) this.rep[d] = 0;
      else if ((this.rep[d] -= dt) <= 0) { this.rep[d] = this.screen.scroll ? 0.05 : 0.09; this.move(d); }
      if (this.busy || !this.mode) return;
    }
    this.shoulders();
    if (typing) return;
    // Esc is back and pause, Start is pause and confirm: while paused, Start always resumes
    if (this.mode === 'name' && input.pressed('pause')) this.submitName();
    else if (input.pressed('back')) this.goBack();
    else if (this.paused && input.pressed('pause')) this.act('resume');
    else if (input.pressed('confirm')) this.confirm();
  }

  move(d) {
    const cur = document.activeElement;
    if (this.mode === 'settings' && (d === 'left' || d === 'right') && cur?.matches?.('.row')) { this.settings.adjust(cur, d === 'left' ? -1 : 1); return; }
    if (this.screen.scroll && (d === 'up' || d === 'down')) { this.el.querySelector('.m-body')?.scrollBy({ top: d === 'up' ? -44 : 44 }); return; }
    const before = document.activeElement;
    moveFocus(this.el, d);
    const now = document.activeElement;
    if (now === before) return;
    sound.sfx('uiMove');
    if (now.matches('[role=tab]') && before?.matches?.('[role=tab]')) this.act('tab', now.dataset.v, now, true);
  }

  // Shoulder buttons flip tabs wherever the focus is.
  shoulders() {
    if (input.device !== 'gamepad' || !input.pad) return;
    const held = TAB_PADS.map((i) => !!input.pad.buttons[i]?.pressed), was = this.held || held;
    this.held = held;
    const step = (held[1] && !was[1] ? 1 : 0) - (held[0] && !was[0] ? 1 : 0);
    const tabs = step ? [...this.el.querySelectorAll('[role=tab]')] : [];
    if (!tabs.length) return;
    const i = tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true'), t = tabs[(i + step + tabs.length) % tabs.length];
    this.act('tab', t.dataset.v, t);
    focusItem(this.mode === 'settings' ? this.el.querySelector('.row') : t);
  }

  goBack() {
    if (this.mode === 'name') { this.erase(); return; }
    if (this.screen.back) { sound.sfx('uiBack'); this.screen.back(); this.spend(); } else if (this.screen.tally) this.skipTally();
  }

  confirm() {
    if (this.screen.tally) { this.skipTally(); return; }
    const cur = document.activeElement;
    if (this.mode === 'settings' && cur?.matches?.('.row')) { this.settings.confirm(cur); return; }
    if (cur && this.el.contains(cur) && cur.matches('.nav')) cur.click();
    else focusItem(navItems(this.el)[0]);
  }

  // The press that closed a screen must not also reach the game (Esc is pause as well as back).
  spend() { if (this.paused) input.setMode('menu'); }

  act(id, v, el, quiet = false) {
    if (this.screen?.tally) { this.skipTally(); if (id === 'go') return; }
    if (!quiet && !['pick', 'toggle', 'key', 'erase', 'back'].includes(id)) sound.sfx('uiSelect');
    switch (id) {
      case 'continue': this.leave(() => this.onStart?.(this.difficulty, Math.min(progress.reached, this.levels.length - 1))); break;
      case 'new': this.last = 'new'; this.newGame(); break;
      case 'start': settings.set('difficulty', v); this.leave(() => this.onStart?.(v, 0)); break;
      case 'levels': this.last = id; this.levelSelect(); break;
      case 'level':
        if (+v > progress.reached) { sound.sfx('uiBack'); el.animate?.([{ transform: 'translateX(-5px)' }, { transform: 'translateX(5px)' }, { transform: 'none' }], 160); break; }
        this.leave(() => this.onStart?.(this.difficulty, +v)); break;
      case 'settings': this.last = id; this.settingsMenu(); break;
      case 'controls': this.last = id; this.controls(); break;
      case 'scores': this.last = id; this.hiscores(); break;
      case 'about': this.last = id; this.about(); break;
      case 'tab': (this.mode === 'settings' ? this.settings : this.controlsPage).tab = v; this.redraw(); break;
      case 'pick': this.settings.pick(el); focusItem(el.closest('.row'), false); break;
      case 'toggle': this.settings.confirm(el); break;
      case 'defaults': this.settings.reset(); this.redraw(); break;
      case 'key': this.type(v); break;
      case 'erase': this.erase(); break;
      case 'submit': this.submitName(); break;
      case 'back': this.goBack(); break;
      case 'resume': this.leave(this.onResume); break;
      case 'restart': case 'quit': this.last = id; this.confirmQuit(id); break;
      case 'do-restart': this.leave(this.onRestart); break;
      case 'do-quit': this.last = null; this.leave(this.onQuit); break;
      case 'replay': this.leave(this.onReplay); break;
      case 'giveup': this.last = null; this.leave(this.onGiveUp); break;
      case 'go': this.leave(this.screen.go || this.onContinue); break;
      case 'reload': location.reload(); break;
      default: break;
    }
  }

  leave(fn) { this.hide(); fn?.(); }
}
