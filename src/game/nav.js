// Route finding for the gang. The level's ledges and solid tops become "surfaces" (stretches one
// can simply walk along, split where a crate stands on them or a hazard burns through them)
// joined by links: ladders both ways, hops onto something higher, drops through one-way decks,
// steps off an edge and leaps over gaps. Built once with the level; a search over the ~100
// surfaces of a level costs a fraction of a millisecond and enemies stagger theirs.
import { GRAVITY } from './physics.js';

const HALF = 0.33;            // half a body
const HOP_MAX = 3.35;         // highest ledge an agile enemy jumps to
const GAP_MAX = 5.4;          // widest gap it leaps

/** Take-off velocity that lands exactly on (dx, dy), clearing the target by `over`. */
export function ballistic(dx, dy, over = 0.7) {
  const vy = Math.sqrt(2 * GRAVITY * (Math.max(0, dy) + over));
  const T = (vy + Math.sqrt(Math.max(0, vy * vy - 2 * GRAVITY * dy))) / GRAVITY;
  return { vx: dx / T, vy, T };
}

export class Nav {
  constructor(world) {
    this.world = world;
    this.nodes = [];
    this.build();
  }

  build() {
    const W = this.world;
    const raw = [];
    for (const l of W.ledges) if (!l.mover) raw.push({ x0: l.x0, x1: l.x1, y: l.y, drop: l.drop !== false, ledge: true });
    for (const s of W.solids) if (s.y1 < 14) raw.push({ x0: s.x0, x1: s.x1, y: s.y1, drop: false, ledge: false });
    raw.sort((a, b) => a.y - b.y || a.x0 - b.x0);
    // touching pieces of the same height and kind are one surface
    const merged = [];
    for (const r of raw) {
      const m = merged.find((o) => o.ledge === r.ledge && Math.abs(o.y - r.y) < 0.06 && r.x0 <= o.x1 + 0.5 && r.x1 >= o.x0 - 0.5);
      if (m) { m.x0 = Math.min(m.x0, r.x0); m.x1 = Math.max(m.x1, r.x1); } else merged.push({ ...r });
    }
    // cut out what stands in the way: solids that need a jump, and hazards
    for (const m of merged) {
      let parts = [[Math.max(m.x0, -40), Math.min(m.x1, W.maxX + 40)]];
      const cut = (a, b) => {
        const next = [];
        for (const [p, q] of parts) {
          if (b <= p || a >= q) { next.push([p, q]); continue; }
          if (a > p) next.push([p, a]);
          if (b < q) next.push([b, q]);
        }
        parts = next;
      };
      for (const s of W.solids) if (s.y0 < m.y + 1.6 && s.y1 > m.y + 0.36) cut(s.x0 - HALF, s.x1 + HALF);
      for (const h of W.hazards) if (h.y0 < m.y + 1 && h.y1 > m.y + 0.02) cut(h.x0 - 0.1, h.x1 + 0.1);
      for (const [a, b] of parts) if (b - a > 0.12) this.nodes.push({ id: this.nodes.length, x0: a, x1: b, y: m.y, drop: m.drop, ledge: m.ledge, links: [] });
    }
    this.link();
  }

  /** The surface under (x, y), or the closest one just below. */
  at(x, y, tol = 0.5) {
    let best = null, bd = 1e9;
    for (const n of this.nodes) {
      const dx = x < n.x0 ? n.x0 - x : x > n.x1 ? x - n.x1 : 0;
      if (dx > 0.75) continue;
      const dy = y - n.y;
      if (dy < -tol || dy > 40) continue;
      const d = Math.abs(dy) + dx * 0.8;
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }

  link() {
    const W = this.world, N = this.nodes;
    const add = (a, b, kind, x, tx, cost, extra) => a.links.push({ to: b, kind, x, tx, cost, dy: b.y - a.y, ...extra });
    const landing = (x, y) => (W.hazardAt(x, y + 0.02, 0.5, 1.2) ? null : this.at(x, y, 0.2));
    const clear = (x, y0, y1) => !W.solids.some((s) => x > s.x0 - 0.2 && x < s.x1 + 0.2 && s.y0 < y1 && s.y1 > y0);
    for (const a of N) {
      for (const b of N) {
        if (a === b) continue;
        const dy = b.y - a.y;
        const o0 = Math.max(a.x0, b.x0), o1 = Math.min(a.x1, b.x1);
        const gap = o0 - o1; // > 0: apart
        if (gap > GAP_MAX) continue;
        const right = b.x0 + b.x1 > a.x0 + a.x1;
        if (Math.abs(dy) <= 0.36 && gap <= 0.75) {
          add(a, b, 'walk', right ? Math.min(a.x1, b.x0) : Math.max(a.x0, b.x1), right ? b.x0 : b.x1, 0.1);
        } else if (dy > 0.36 && dy <= HOP_MAX && b.ledge && gap < -0.5) {
          // straight up through a one-way deck, anywhere the way up is clear
          for (const [p, q] of this.runs(o0 + 0.2, o1 - 0.2, (x) => clear(x, a.y + 0.4, b.y + 1.8))) add(a, b, 'hop', p, null, 1.4 + dy * 0.2, { x1: q });
        } else if (dy > 0.36 && dy <= 2.75 && gap <= 1.6) {
          // onto a crate, a car, a rim: from beside it
          for (const s of [-1, 1]) {
            const from = s < 0 ? b.x0 - (b.ledge ? 0.5 : 0.62) : b.x1 + (b.ledge ? 0.5 : 0.62);
            if (from < a.x0 - 0.35 || from > a.x1 + 0.35) continue;
            const to = s < 0 ? Math.min(b.x0 + 0.45, (b.x0 + b.x1) / 2) : Math.max(b.x1 - 0.45, (b.x0 + b.x1) / 2);
            add(a, b, 'leap', from, to, 1.2 + dy * 0.2);
          }
        }
        if (gap > 0.5 && gap <= GAP_MAX && dy <= 2.2 && dy >= -3.4 && !(Math.abs(dy) <= 0.36 && gap <= 0.75)) {
          const x = right ? a.x1 - 0.1 : a.x0 + 0.1, tx = right ? Math.min(b.x0 + 0.4, (b.x0 + b.x1) / 2) : Math.max(b.x1 - 0.4, (b.x0 + b.x1) / 2);
          // nothing solid in the flight path, and a real gap (not a stretch with floor to walk on)
          const mid = (x + tx) / 2, top = Math.max(a.y, b.y);
          if (clear(mid, top + 0.5, top + 2) && Math.abs(tx - x) < 6.6) {
            // high enough for the rims on either side
            let rim = top;
            for (const s of W.solids) if (s.x1 > Math.min(x, tx) && s.x0 < Math.max(x, tx) && s.y1 > rim && s.y1 < top + 2) rim = s.y1;
            add(a, b, 'leap', x, tx, 1.6 + gap * 0.25, { over: 0.7 + (rim - top) });
          }
        }
      }
      if (a.drop && a.y > 0.4) {
        // drop through: group the deck into stretches above the same surface
        let run = null;
        for (let x = a.x0 + 0.35; x <= a.x1 - 0.35; x += 0.5) {
          const g = W.groundAt(x, a.y - 0.15, 0);
          const b = isFinite(g) && a.y - g < 7.5 ? landing(x, g) : null;
          if (run && run.b === b) run.q = x;
          else {
            if (run?.b) add(a, run.b, 'drop', run.p, null, 0.7, { x1: run.q });
            run = { b, p: x, q: x };
          }
        }
        if (run?.b) add(a, run.b, 'drop', run.p, null, 0.7, { x1: run.q });
      }
      for (const s of [-1, 1]) {
        const ex = s < 0 ? a.x0 : a.x1, ox = ex + s * 0.75;
        const g = W.groundAt(ox, a.y - 0.05, 0);
        if (!isFinite(g) || a.y - g > 7.5 || a.y - g < 0.36) continue;
        const b = landing(ox + s * 0.3, g);
        if (b && b !== a && clear(ox, g + 0.4, a.y + 1.5)) add(a, b, 'off', ex, ox + s * 0.3, 0.5, { dir: s });
      }
    }
    for (const l of W.ladders) {
      const lo = this.at(l.x, l.y0, 0.4), hi = this.at(l.x, l.y1, 0.4);
      if (!lo || !hi || lo === hi || Math.abs(hi.y - l.y1) > 0.5 || Math.abs(lo.y - l.y0) > 0.6) continue;
      const cost = 0.8 + (l.y1 - l.y0) / 3.4;
      add(lo, hi, 'climb', l.x, l.x, cost, { ladder: l });
      add(hi, lo, 'climb', l.x, l.x, cost * 0.9, { ladder: l });
    }
  }

  // Stretches of [a, b] where ok(x) holds, sampled every half metre.
  runs(a, b, ok) {
    const out = [];
    let p = null, q = null;
    for (let x = a; x <= b + 1e-6; x += 0.5) {
      if (ok(x)) { if (p === null) p = x; q = x; } else if (p !== null) { out.push([p, q]); p = null; }
    }
    if (p !== null) out.push([p, q]);
    return out;
  }

  /**
   * First link of the quickest route from (x, node a) to (tx, node b), or null. `agile`: hops and
   * leaps allowed; `ban`: a link to avoid (the one that just failed).
   */
  route(a, x, b, tx, agile = true, ban = null, speed = 3.6) {
    if (!a || !b || a === b) return null;
    const best = new Map([[a, { c: 0, x, first: null }]]);
    const open = [a];
    let goal = null;
    while (open.length) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (best.get(open[i]).c < best.get(open[bi]).c) bi = i;
      const n = open.splice(bi, 1)[0];
      const s = best.get(n);
      if (n === b) { goal = s; break; }
      if (s.done) continue;
      s.done = true;
      for (const l of n.links) {
        if (l === ban || (!agile && (l.kind === 'hop' || l.kind === 'leap') && l.dy > 1.3)) continue;
        const lx = l.x1 !== undefined ? Math.max(l.x, Math.min(l.x1, s.x)) : l.x;
        const c = s.c + Math.abs(lx - s.x) / speed + l.cost;
        if (c > 14) continue;
        const ax = l.tx ?? lx;
        const total = c + (l.to === b ? Math.abs(tx - ax) / speed : 0);
        const o = best.get(l.to);
        if (o && o.c <= total) continue;
        best.set(l.to, { c: total, x: ax, first: s.first || l, done: false });
        open.push(l.to);
      }
    }
    return goal?.first || null;
  }
}
