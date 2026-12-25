// Dynamic resolution: decides from real frame intervals how much of the picture to render. It is
// pure logic (no three.js, no clock of its own), fed one interval per frame.
//
// - Works at any refresh rate: the display's own interval is measured, and a frame rate is only
//   "slow" when it falls short of 60 (or of the display, if that is slower).
// - Quick to drop, slow to rise: half a second of slow frames drops the ratio, in proportion to
//   the shortfall; rising takes seconds of full-speed frames and gets rarer each time it fails.
// - Every step reallocates the scene targets, so steps are quantised and spaced apart.
// - Not every slow frame is the GPU's fault (busy CPU, iOS low power mode capping at 30 Hz): if
//   shading far fewer pixels buys nothing, the picture gets its resolution back and stays there.
// - At the lowest resolution it sheds the optional passes one at a time (`shed` = how many).
// - Ten seconds with nothing left to give (`stuck`): the tier itself is too much for the device,
//   and Renderer.reviewQuality() acts on that before the next level.
const STUCK = 10000;
const STEP = 0.05;
const quant = (v) => Math.round(v / STEP) * STEP;

export class FrameGovernor {
  constructor() {
    this.configure({ min: 0.7, max: 1, start: 1, optional: 0 });
  }

  /** New limits. `optional`: how many passes may be shed at the minimum ratio. */
  configure({ min, max, start = max, optional = 0 }) {
    this.max = max;
    this.min = Math.min(min, max);
    this.optional = optional;
    this.ratio = Math.min(this.max, Math.max(this.min, start));
    this.shed = 0;
    this.refresh = 0;       // measured display interval, ms (0 = not known yet)
    this.riseWait = 8000;   // ms of calm needed before trying more pixels
    this.capped = 0;        // > 0: an interval no resolution change can beat, ms
    this.trial = null;      // the state before a run of drops, to judge whether they helped
    this.floor = 0;         // ms at the minimum with everything shed, less what went well since
    this.reset(1500);
  }

  get stuck() { return this.floor >= STUCK; }

  /** New limits without a fresh start (browser zoom, another monitor). */
  limit(min, max) {
    this.max = max;
    this.min = Math.min(min, max);
    this.ratio = Math.min(max, Math.max(this.min, this.ratio));
    this.reset();
  }

  /** Forget the current measurements (level load, tab switch, resize); ignore the next `settle` ms. */
  reset(settle = 800) {
    this.win = [];
    this.settle = settle;
    this.sinceChange = 0;
    this.fast = 0;
  }

  /** One frame interval in ms. Returns true when `ratio` or `shed` changed. */
  feed(ms) {
    if (!(ms > 0)) return false;
    if (ms > 250) { this.reset(); return false; } // hidden tab, level load, a debugger
    if (this.settle > 0) { this.settle -= ms; return false; }
    const down = this.ratio <= this.min + 0.01 && this.shed >= this.optional;
    // good times make up for bad ones
    this.floor = down ? Math.min(STUCK * 2, this.floor + ms) : Math.max(0, this.floor - ms * 0.5);
    this.sinceChange += ms;
    this.win.push(ms);
    const n = this.win.length;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += this.win[i];
    if (n < 12 || sum < 450) return false;
    // drop the two worst frames: a lone hitch says nothing about the load
    const s = this.win.slice().sort((a, b) => a - b);
    let avg = 0;
    for (let i = 0; i < n - 2; i++) avg += s[i];
    avg /= n - 2;
    const p10 = s[Math.floor(n * 0.1)];
    this.win.length = 0;
    this.refresh = this.refresh ? Math.min(this.refresh * 1.002, p10) : p10;
    this.refresh = Math.max(this.refresh, 1000 / 240);
    if (this.capped && avg < this.capped * 0.8) this.capped = 0; // the cap has lifted
    const goal = Math.max(1000 / 60, this.capped);
    if (avg > goal * (this.capped ? 1.35 : 1.18)) { this.fast = 0; return this.drop(avg, goal); }
    this.fast = avg < Math.max(this.refresh, this.capped) * 1.12 ? this.fast + sum : 0;
    if (this.sinceChange > 3000) this.trial = null; // the last drop did its job
    if (this.fast >= this.riseWait && this.sinceChange >= this.riseWait) return this.rise();
    return false;
  }

  changed(settle) {
    this.win.length = 0;
    this.settle = settle; // the reallocation itself is a hitch
    this.sinceChange = 0;
    this.fast = 0;
    return true;
  }

  drop(avg, goal) {
    // a rise that did not hold: wait longer before the next one
    if (this.rose && this.sinceChange < 12000) this.riseWait = Math.min(90000, this.riseWait * 2);
    this.rose = false;
    // `home`: where this run of drops began; `ratio`, `avg`: the slowest point measured on it
    if (!this.trial) this.trial = { home: this.ratio, shed: this.shed, ratio: this.ratio, avg };
    const T = this.trial;
    if (avg > T.avg * 1.05) { T.avg = avg; T.ratio = this.ratio; } // the load itself went up
    if (this.ratio * this.ratio < T.ratio * T.ratio * 0.62 && avg > T.avg * 0.94) {
      this.capped = avg;
      this.ratio = T.home;
      this.shed = T.shed;
      this.trial = null;
      return this.changed(1500);
    }
    if (this.ratio > this.min + 0.01) {
      const k = Math.sqrt(goal / avg); // pixels scale with the square
      const next = Math.max(this.min, Math.min(this.ratio - 0.1, quant(this.ratio * Math.max(0.65, k))));
      this.ratio = next;
      return this.changed(350);
    }
    if (this.shed < this.optional) { this.shed++; return this.changed(350); }
    return false;
  }

  rise() {
    if (this.shed > 0) this.shed--;
    else if (this.ratio < this.max - 0.01) this.ratio = Math.min(this.max, this.ratio + 0.1);
    else return false;
    this.rose = true;
    this.trial = null;
    return this.changed(350);
  }
}
