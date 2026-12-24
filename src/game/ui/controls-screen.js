// The controls screen: one page per device, opened on the device in use and switching by itself
// when the player picks up another one.
import { input } from '../../core/input.js';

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
const PAGES = {
  keyboard: () => [
    [keys('←', '→') + keys('A', 'D'), 'RUN', ''],
    [keys('SPACE', '↑'), 'JUMP', 'Hold it to jump higher.'],
    [keys('J') + k('LEFT CLICK'), 'STRIKE / SHOOT', 'Up close, keep pressing: headbutt, elbow, kick.'],
    [k('MOUSE'), 'AIM', 'Shots follow the pointer; the keys alone aim ahead.'],
    [keys('SHIFT', 'L'), 'DODGE', 'Slip through a blow or a bullet.'],
    [keys('Q', 'E'), 'COLD BLOOD', 'When the blue gauge is full.'],
    [keys('K') + k('RIGHT CLICK'), 'GRENADE', ''],
    [keys('↑', '↓'), 'CLIMB', 'At a ladder or a fire escape.'],
    [keys('↓') + keys('SPACE'), 'DROP DOWN', 'Through a platform. ↓ alone ducks.'],
    [keys('ESC', 'P'), 'PAUSE', ''],
  ],
  gamepad: () => {
    const { f, p } = pad();
    return [
      [p('LEFT STICK'), 'RUN', 'Tilt a little to walk.'],
      [f('a'), 'JUMP', 'Hold it to jump higher.'],
      [f('x') + p('rt'), 'STRIKE / SHOOT', 'Up close, keep pressing: headbutt, elbow, kick.'],
      [p('RIGHT STICK'), 'AIM', 'Let go and shots go straight ahead.'],
      [f('b') + p('rb'), 'DODGE', 'Slip through a blow or a bullet.'],
      [p('lb'), 'COLD BLOOD', 'When the blue gauge is full.'],
      [f('y') + p('lt'), 'GRENADE', ''],
      [p('STICK ↑ ↓'), 'CLIMB', 'At a ladder or a fire escape.'],
      [p('STICK ↓') + f('a'), 'DROP DOWN', 'Through a platform. ↓ alone ducks.'],
      [p('st'), 'PAUSE', ''],
    ];
  },
  touch: () => [
    [touch('LEFT THUMB'), 'RUN', 'The stick appears where your thumb lands.'],
    [touch('JUMP'), 'JUMP', 'Hold it to jump higher.'],
    [touch('FIRE'), 'STRIKE / SHOOT', 'Up close, keep tapping: headbutt, elbow, kick.'],
    [touch('DRAG FIRE'), 'AIM', 'Slide the thumb off FIRE toward the target.'],
    [touch('DODGE'), 'DODGE', 'Slip through a blow or a bullet.'],
    [touch('COLD'), 'COLD BLOOD', 'When its ring is full.'],
    [touch('THROW'), 'GRENADE', ''],
    [touch('STICK ↑ ↓'), 'CLIMB', 'At a ladder or a fire escape.'],
    [touch('STICK ↓') + touch('JUMP'), 'DROP DOWN', 'Through a platform. ↓ alone ducks.'],
    [touch('II'), 'PAUSE', 'Top right corner.'],
  ],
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
