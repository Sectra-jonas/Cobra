// Crowd direction for a fair fight. Only holders of an attack token may commit to an attack;
// everyone else keeps a slot around Cobra on either side, repositions or jeers. Who gets a
// free token is decided here once per frame, so no enemy type is favoured by update order.

// tokens: attackers at once; gap: pause between two grants; react: time from noticing Cobra to
// the first attack; wind: tell length; aimErr: worst aim error (rad); lead: how much of his
// movement shooters anticipate; heavy: share of red attacks.
export const TACTICS = {
  cop: { tokens: 1, gap: 0.75, react: 0.85, wind: 1.25, aimErr: 0.13, lead: 0, heavy: 0.22, shots: 1 },
  zombie: { tokens: 2, gap: 0.42, react: 0.55, wind: 1, aimErr: 0.065, lead: 0.35, heavy: 0.34, shots: 1 },
  cobra: { tokens: 3, gap: 0.2, react: 0.3, wind: 0.84, aimErr: 0.03, lead: 0.7, heavy: 0.45, shots: 2 },
};

export class Squad {
  constructor(game) {
    this.game = game;
    this.holders = new Set();
    this.gapT = 0;
    this.slotT = 0;
    this.tauntT = 3;
  }

  get tac() { return TACTICS[this.game.difficultyName] || TACTICS.zombie; }

  /** How many may attack at once right now. */
  get limit() {
    const g = this.game;
    if (g.bossActive && g.boss?.alive) return g.boss.busy ? 0 : 1;    // summoned help never piles on
    // out of breath: the gang gives a badly hurt Cobra a little room
    const n = this.tac.tokens;
    return g.player.hp < g.player.maxHp * 0.25 ? Math.max(1, n - 1) : n;
  }

  release(e) {
    if (!this.holders.delete(e)) return;
    e.token = false;
    this.gapT = Math.max(this.gapT, this.tac.gap * (0.8 + Math.random() * 0.4));
  }

  update(dt) {
    const g = this.game;
    this.gapT -= dt;
    for (const e of this.holders) if (!e.alive || e.removed) this.release(e);
    // grant: closest first, but anyone kept waiting moves up the queue
    if (this.gapT <= 0 && this.holders.size < this.limit) {
      let best = null, bs = -1e9;
      const P = g.player.body;
      for (const e of g.enemies) {
        if (!e.alive || !e.wants || e.token) continue;
        const s = e.waitT * 1.6 - Math.abs(e.body.x - P.x) * 0.35 + (e.crowded ? 3 : 0) + Math.random() * 0.8;
        if (s > bs) { bs = s; best = e; }
      }
      if (best) {
        best.token = true;
        best.tokenT = 0;
        best.waitT = 0;
        this.holders.add(best);
        this.gapT = this.tac.gap;
      }
    }
    this.slotT -= dt;
    if (this.slotT <= 0) { this.slotT = 0.25; this.assignSlots(); }
    this.tauntT -= dt;
    if (this.tauntT <= 0) {
      this.tauntT = 2.8 + Math.random() * 3.5;
      const idle = g.enemies.filter((e) => e.canTaunt?.());
      if (idle.length) idle[(Math.random() * idle.length) | 0].taunt();
    }
  }

  // Close fighters share both sides of Cobra: at most one more on one side than on the other,
  // each with its own distance.
  assignSlots() {
    const g = this.game, P = g.player.body;
    const sides = { '-1': [], 1: [] };
    for (const e of g.enemies) {
      if (!e.alive || !e.melee || e.state !== 'active' || e.carrying) continue;
      const d = Math.abs(e.body.x - P.x);
      if (d > 11 || Math.abs(e.body.y - P.y) > 2.2) { e.side = 0; e.crossing = false; continue; }
      const s = (e.crossing && e.side) || Math.sign(e.body.x - P.x) || 1;
      e.side = s;
      sides[s].push(e);
    }
    const dist = (e) => Math.abs(e.body.x - P.x);
    for (const s of [-1, 1]) sides[s].sort((a, b) => dist(a) - dist(b));
    for (const s of [-1, 1]) {
      const own = sides[s], other = sides[-s];
      if (own.length < other.length + 2) continue;
      // the outermost free one runs round behind
      const e = [...own].reverse().find((x) => !x.token && !x.attack);
      if (e && this.passable(e, -s)) { own.splice(own.indexOf(e), 1); other.push(e); e.side = -s; e.crossing = true; }
    }
    for (const s of [-1, 1]) {
      let i = 0;
      for (const e of sides[s]) e.slot = e.token ? 1 : 2.5 + (i++) * 1.05;
    }
  }

  // Room to stand on the far side: no wall, edge or hazard there.
  passable(e, s) {
    const g = this.game, W = g.world, P = g.player.body;
    const x = P.x + s * 2.6;
    if (x < W.minX + 1 || x > W.maxX - 1) return false;
    const gy = W.groundAt(x, P.y + 0.4);
    return Math.abs(gy - e.body.y) < 0.4 && !W.blocked(e.body.x, e.body.y + 0.6, x, e.body.y + 0.6) && !W.hazardAt(x, gy, 1, 1);
  }
}
