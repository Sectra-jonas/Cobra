// The card shown while a level is built: level art, its name, a bar and a tip for the device in
// use. Building blocks the main thread for long stretches, so everything that moves here runs on
// the compositor (transform animations), and the bar eases toward the end on an estimate.
import { input } from '../../core/input.js';
import { levelArt } from './icons.js';
import { splitName } from '../menu.js';

const TIPS = [
  () => ['BURGERS', 'Every burger hides a weapon. The burger pointer shows the way to the nearest one you still need, rooftops included.'],
  () => ['QUACKOMETER', 'The duck rides on what is left of your weapon. When it reaches the end you are back to your forehead.'],
  () => ['COLD BLOOD', `Fight to fill the blue gauge, then ${input.device === 'touch' ? 'tap' : 'press'} ${input.glyph('rage')}: the world slows down and you do not.`],
  () => ['DODGE', `${input.glyph('dodge')} slips you through a blow or a bullet. Wait for the attack, then go.`],
  () => ['LAST MOMENT', 'Dodge just as the blow lands and time slows for a second. It is yours to use.'],
  () => ['FINISHERS', 'Someone staggering with nothing left? Step in close and strike. That ends it.'],
  () => ['SLIDE', 'Duck at a full run and you slide, under the shots and into their legs.'],
  () => ['STYLE', 'Mix your moves. Variety raises your style rank, and the rank multiplies every point.'],
  () => ['AIM', input.device === 'touch' ? 'Drag your thumb off the fire button to aim at rooftops and stairwells.' : input.device === 'gamepad' ? 'Aim anywhere with the right stick. Let go and you shoot straight ahead.' : 'Shots follow the mouse pointer. With the keys alone you shoot straight ahead.'],
  () => ['UP CLOSE', `Keep ${input.device === 'touch' ? 'tapping' : 'pressing'} ${input.glyph('fire')} in reach of someone: headbutt, elbow, kick.`],
  () => ['INGRID', 'With Ingrid beside you, a lethal blow takes her instead of a life. Go and get her back.'],
  () => ['HEAT', 'The better your weapon, the more of the gang comes looking for it.'],
  () => ['PRAMS', 'The ladies with the prams do not brake. Jump.'],
  () => ['GOING DOWN', 'Hold down and jump to drop through a platform or a fire escape.'],
];
const painted = () => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); setTimeout(r, 200); });

export class LoadingCard {
  constructor(ui) {
    this.el = document.createElement('div');
    this.el.className = 'loading';
    this.el.setAttribute('role', 'status');
    ui.appendChild(this.el);
    this.expect = 6000; // ms, replaced by what the last load took
    this.tip = Math.floor(Math.random() * TIPS.length);
  }

  /** Resolves once the card is on screen, so the caller can start blocking the page. */
  async show(def, title = null) {
    const [no, name] = title ? ['', title] : splitName(def);
    const [head, text] = TIPS[this.tip = (this.tip + 1) % TIPS.length]();
    this.el.innerHTML = `<div class="art">${levelArt(def?.id)}</div><div class="in"><div class="no">${no}</div><h2>${name}</h2>
      <div class="tip"><b>${head}</b>${text}</div><div class="prog"><i></i></div></div>`;
    this.el.classList.add('on');
    this.t0 = performance.now();
    this.bar = this.el.querySelector('.prog i');
    this.run = this.bar.animate([{ transform: 'scaleX(.02)' }, { transform: 'scaleX(.6)', offset: 0.45 }, { transform: 'scaleX(.93)' }], { duration: this.expect, easing: 'ease-out', fill: 'forwards' });
    await painted();
    await new Promise((r) => setTimeout(r, 190)); // let it finish fading in over the scene
  }

  /** Fills the bar and fades out, after `min` ms on screen so the tip can be read. */
  async done(min = 1800) {
    const took = performance.now() - this.t0;
    this.expect = Math.max(1500, took * 1.1);
    const from = getComputedStyle(this.bar).transform;
    this.run.cancel();
    this.bar.animate([{ transform: from === 'none' ? 'scaleX(.5)' : from }, { transform: 'scaleX(1)' }], { duration: 260, fill: 'forwards', easing: 'ease-out' });
    await new Promise((r) => setTimeout(r, Math.max(300, min - took)));
    this.hide();
  }

  hide() {
    this.el.classList.remove('on');
    clearTimeout(this.gone);
    this.gone = setTimeout(() => { if (!this.el.classList.contains('on')) this.el.innerHTML = ''; }, 600);
  }
}
