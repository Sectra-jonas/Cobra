// Style meter: how well Cobra is fighting, from COLD to LETHAL. Varied, aggressive play fills
// it, repeating one move fills it less and less, time drains it and getting hit knocks it down
// a rank. The rank multiplies score, drives the music and pays out small pickups at the top.
import { sound } from '../core/sound.js';

export const RANKS = [
  { name: 'COLD', mult: 1, at: 0 },
  { name: 'COILED', mult: 2, at: 80 },
  { name: 'STRIKING', mult: 3, at: 200 },
  { name: 'VENOMOUS', mult: 4, at: 370 },
  { name: 'LETHAL', mult: 5, at: 600 },
];
const CAP = 800;

// Points per action. Kinds the table does not know (moves added elsewhere) count as DEFAULT.
export const POINTS = {
  melee: 14, bullet: 5, knife: 13, explosion: 16, kill: 22, multikill: 30, juggle: 16, wallsplat: 26, bowling: 30, fall: 20,
  stomp: 24, finisher: 45, perfectDodge: 40, dodge: 8, parry: 34, drum: 34, crash: 18, armorBreak: 30, smash: 7, interrupt: 24,
  headbutt: 14, elbow: 14, kick: 15, dive: 22, slide: 18, airkill: 26, pickup: 10,
};
const DEFAULT = 14;
const MEMORY = 7;        // how many recent actions count as "repeated"
const GRACE = 1.7;       // seconds without decay after an action

export class StyleMeter {
  constructor(game) {
    this.game = game;
    this.recent = [];
    this.reset();
  }

  reset() {
    this.points = 0;
    this.rank = 0;
    this.best ??= 0;          // the section's best survives a lost life
    this.idle = 0;
    this.recent.length = 0;
    this.dropCool = 0;
    this.killsAtTop = 0;
    this.stamp = {};
    this.counts ||= {};       // how often each kind was done this section (for the report)
  }

  get name() { return RANKS[this.rank].name; }
  get mult() { return RANKS[this.rank].mult; }
  /** Progress through the current rank, 0..1. */
  get frac() {
    const lo = RANKS[this.rank].at, hi = RANKS[this.rank + 1]?.at ?? CAP;
    return Math.max(0, Math.min(1, (this.points - lo) / (hi - lo)));
  }

  /** Reports an action. `kind` names the move; `points` overrides the table. Returns the points earned. */
  add(kind, points = POINTS[kind] ?? DEFAULT) {
    // several systems may report the same deed: one entry per kind and moment
    const now = this.game.time;
    if (this.stamp[kind] === now) return 0;
    this.stamp[kind] = now;
    this.counts[kind] = (this.counts[kind] || 0) + 1;
    let same = 0;
    for (const k of this.recent) if (k === kind) same++;
    // 1, 0.65, 0.42, 0.27 ... for the same move again and again; kills always count in full
    const fresh = kind === 'kill' || kind === 'multikill' ? 1 : Math.max(0.15, Math.pow(0.65, same));
    // a move not seen in the last few actions is worth a little extra
    const variety = same === 0 && this.recent.length >= 3 ? 1.25 : 1;
    const got = points * fresh * variety;
    if (kind !== 'kill') {
      this.recent.push(kind);
      if (this.recent.length > MEMORY) this.recent.shift();
    }
    this.points = Math.min(CAP, this.points + got);
    this.idle = 0;
    this.settle();
    return got;
  }

  /** Cobra got hit: one rank down, to just under halfway through the one below. */
  damaged() {
    if (this.points <= 0) return;
    const r = Math.max(0, this.rank - 1);
    const lo = RANKS[r].at, hi = RANKS[r + 1].at;
    this.points = Math.min(this.points, this.rank === 0 ? this.points * 0.4 : lo + (hi - lo) * 0.45);
    this.idle = GRACE;
    this.recent.length = 0;
    this.settle();
  }

  settle() {
    let r = 0;
    while (r + 1 < RANKS.length && this.points >= RANKS[r + 1].at) r++;
    // a little slack on the way down so the name does not flicker at a threshold
    if (r < this.rank && this.points > RANKS[this.rank].at - 14) r = this.rank;
    if (r === this.rank) return;
    const up = r > this.rank;
    this.rank = r;
    this.best = Math.max(this.best, r);
    if (up) sound.sfx('rankUp', { volume: 0.5 + r * 0.1, pitch: Math.pow(2, (r - 1) * 2 / 12) });
    else sound.sfx('rankDown', { volume: 0.6 });
    this.onRank?.(r, up);
  }

  update(dt) {
    this.dropCool = Math.max(0, this.dropCool - dt);
    this.idle += dt;
    if (this.idle > GRACE && this.points > 0) {
      // higher ranks are harder to hold
      this.points = Math.max(0, this.points - (16 + this.rank * 11) * dt);
      this.settle();
    }
  }

  /** Called for each kill: the pickup it should leave behind at high ranks, or null. */
  reward() {
    if (this.rank < 3 || this.dropCool > 0) return null;
    this.dropCool = this.rank === 4 ? 6 : 10;
    this.killsAtTop++;
    return this.killsAtTop % 3 === 0 ? 'grenades' : 'energy';
  }
}
