// The controls screen: one page per device, opened on the device in use and switching by itself
// when the player picks up another one.
import { input } from '../../core/input.js';
import { settings } from '../../core/settings.js';

const k = (s, cls = '') => `<kbd class="${cls}">${s}</kbd>`;
const keys = (...a) => a.map((s) => k(s)).join('');
const touch = (s) => k(s, 't');

const playstation = () => /dualshock|dualsense|playstation|054c/i.test(input.pad?.id || '');
const pad = () => {
  const ps = playstation();
  const face = ps ? { a: '✕', b: '○', x: '□', y: '△' } : { a: 'A', b: 'B', x: 'X', y: 'Y' };
  const n = ps ? { lb: 'L1', rb: 'R1', lt: 'L2', rt: 'R2', st: 'OPTIONS', se: 'SHARE' } : { lb: 'LB', rb: 'RB', lt: 'LT', rt: 'RT', st: 'MENU', se: 'VIEW' };
  const f = (b) => k(face[b], `pad ${b}`), p = (s) => k(n[s] || s, 'pad');
  return { f, p };
};

// rows: [keys, action, how]
const HOW = {
  jump: 'Hold it to jump higher.',
  dodge: 'Rolls through blows and bullets, dashes in mid-air. At the last moment, time slows.',
  rage: 'When the blue gauge is full.',
  grenade: 'Hold it to aim, let go to throw.',
  slide: 'While running. Takes their legs away.',
  dive: 'In the air, bare-handed.',
  climb: 'At a ladder or a fire escape.',
  drop: 'Down through a platform.',
};
const PAGES = {
  keyboard: () => [
    [keys('←', '→') + keys('A', 'D'), 'RUN', ''],
    [keys('SPACE', '↑'), 'JUMP', HOW.jump],
    [keys('J') + k('LEFT CLICK'), 'STRIKE / SHOOT', 'Up close, keep pressing: headbutt, elbow, kick.'],
    [k('MOUSE'), 'AIM', 'Shots follow the pointer; the keys alone aim ahead.'],
    [keys('SHIFT', 'L'), 'DODGE', HOW.dodge],
    [keys('Q', 'E'), 'COLD BLOOD', HOW.rage],
    [keys('↓'), 'SLIDE', HOW.slide],
    [keys('SPACE', 'J'), 'DIVE KICK', HOW.dive],
    [keys('K') + k('RIGHT CLICK'), 'GRENADE', HOW.grenade],
    [keys('↑', '↓'), 'CLIMB', HOW.climb],
    [keys('↓', 'SPACE'), 'DROP', HOW.drop],
    [keys('ESC', 'P'), 'PAUSE', ''],
  ],
  gamepad: () => {
    const { f, p } = pad();
    return [
      [p('LEFT STICK'), 'RUN', 'Tilt a little to walk.'],
      [f('a'), 'JUMP', HOW.jump],
      [f('x') + p('rt'), 'STRIKE / SHOOT', 'Up close, keep pressing: headbutt, elbow, kick.'],
      [p('RIGHT STICK'), 'AIM', 'Let go and shots go straight ahead.'],
      [f('b') + p('rb'), 'DODGE', HOW.dodge],
      [p('lb'), 'COLD BLOOD', HOW.rage],
      [p('STICK ↓'), 'SLIDE', HOW.slide],
      [f('a') + f('x'), 'DIVE KICK', HOW.dive],
      [f('y') + p('lt'), 'GRENADE', HOW.grenade],
      [p('STICK ↑ ↓'), 'CLIMB', HOW.climb],
      [p('STICK ↓') + f('a'), 'DROP', HOW.drop],
      [p('st'), 'PAUSE', ''],
    ];
  },
  touch: () => {
    const cross = settings.get('touchMove') === 'dpad', dir = (...a) => (cross ? a.map(touch).join('') : touch(`STICK ${a.join(' ')}`));
    return [
      [cross ? dir('←', '→') : touch('STICK'), 'RUN', cross ? 'The pad stays where it is.' : 'It appears where your thumb lands.'],
      [touch('JUMP'), 'JUMP', HOW.jump],
      [touch('FIRE'), 'STRIKE / SHOOT', 'Up close, keep tapping: headbutt, elbow, kick.'],
      [touch('DRAG FIRE'), 'AIM', 'Slide the thumb off FIRE toward the target.'],
      [touch('DODGE'), 'DODGE', HOW.dodge],
      [touch('COLD'), 'COLD BLOOD', 'When its ring is full.'],
      [dir('↓'), 'SLIDE', HOW.slide],
      [touch('JUMP') + touch('FIRE'), 'DIVE KICK', HOW.dive],
      [touch('THROW'), 'GRENADE', HOW.grenade],
      [dir('↑', '↓'), 'CLIMB', HOW.climb],
      [dir('↓') + touch('JUMP'), 'DROP', HOW.drop],
      [touch('II'), 'PAUSE', 'Top right corner.'],
    ];
  },
};
const NAMES = [['keyboard', 'KEYBOARD + MOUSE'], ['gamepad', 'GAMEPAD'], ['touch', 'TOUCH']];

export class ControlsScreen {
  constructor() { this.tab = null; }

  html() {
    const tab = this.tab || input.device;
    return `<div class="tabs" role="tablist" aria-label="Devices">${NAMES.map(([id, name]) => `<button type="button" class="nav" role="tab" data-act="tab" data-v="${id}" aria-selected="${id === tab}" aria-controls="m-tabbody">${name}</button>`).join('')}</div>
      <div class="m-body" id="m-tabbody" role="tabpanel" tabindex="0">${this.rowsHtml()}</div>`;
  }

  rowsHtml() {
    const rows = PAGES[this.tab || input.device]();
    return `<div class="ctl">${rows.map(([keysHtml, name, how]) => `<div class="k"><span>${keysHtml}</span><div><b>${name}</b>${how ? `<i>${how}</i>` : ''}</div></div>`).join('')}</div>
      <div class="tips"><p class="tipbox"><b>COLD BLOOD</b> Fighting fills the blue gauge. Set it off and the whole world slows down, except you.</p>
      <p class="tipbox"><b>BURGERS</b> Each one hides a weapon, some of them up on the roofs. Weapons wear out: watch the duck. Find all four burgers, get Ingrid and thin out the gang to move on.</p></div>`;
  }
}
