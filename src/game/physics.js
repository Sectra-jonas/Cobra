// 2D platformer physics in the x/y plane: one-way ledges, solid blocks, ladders,
// hazards and moving platforms, bucketed along x for fast queries.
export const GRAVITY = 38;
const BUCKET = 8;

// Query results come from a small ring of reused arrays (queries run dozens of times per frame
// and used to allocate a Set each): read a result before issuing half a dozen further queries.
const RING = Array.from({ length: 8 }, () => []);
let ringAt = 0, stamp = 0;

// Where the segment (x0,y0)-(x1,y1) enters box `s` {x0,x1,y0,y1}: 0..1 along it, or -1. The
// normal of the face it enters through is left in `segN` (zero when it starts inside).
export const segN = { x: 0, y: 0 };
export function segBox(x0, y0, x1, y1, s, pad = 0) {
  const dx = x1 - x0, dy = y1 - y0;
  let t0 = 0, t1 = 1, nx = 0, ny = 0;
  if (Math.abs(dx) < 1e-9) { if (x0 <= s.x0 - pad || x0 >= s.x1 + pad) return -1; } else {
    let a = (s.x0 - pad - x0) / dx, b = (s.x1 + pad - x0) / dx;
    if (a > b) { const c = a; a = b; b = c; }
    if (a > t0) { t0 = a; nx = -Math.sign(dx); }
    if (b < t1) t1 = b;
    if (t0 >= t1) return -1;
  }
  if (Math.abs(dy) < 1e-9) { if (y0 <= s.y0 - pad || y0 >= s.y1 + pad) return -1; } else {
    let a = (s.y0 - pad - y0) / dy, b = (s.y1 + pad - y0) / dy;
    if (a > b) { const c = a; a = b; b = c; }
    if (a > t0) { t0 = a; nx = 0; ny = -Math.sign(dy); }
    if (b < t1) t1 = b;
    if (t0 >= t1) return -1;
  }
  segN.x = nx; segN.y = ny;
  return t0;
}

export class World {
  constructor() {
    this.ledges = [];   // { x0, x1, y, drop:true, mover?:obj }
    this.solids = [];   // { x0, x1, y0, y1 }
    this.ladders = [];  // { x, y0, y1 }
    this.hazards = [];  // { x0, x1, y0, y1, kind }
    this.buckets = new Map();
    this.movers = [];   // ledges whose x0/x1/y change each frame (conveyors are static but carry velocity)
    this.minX = 0;
    this.maxX = 300;
    this.castHit = { t: 1, x: 0, y: 0, nx: 0, ny: 0, item: null };
  }

  _bucketKeys(x0, x1) {
    const a = Math.floor(x0 / BUCKET), b = Math.floor(x1 / BUCKET);
    const keys = [];
    for (let k = a; k <= b; k++) keys.push(k);
    return keys;
  }

  _index(item, kind) {
    item._kind = kind;
    for (const k of this._bucketKeys(item.x0 ?? item.x, item.x1 ?? item.x)) {
      if (!this.buckets.has(k)) this.buckets.set(k, []);
      this.buckets.get(k).push(item);
    }
  }

  addLedge(x0, x1, y, opts = {}) {
    const l = { x0: Math.min(x0, x1), x1: Math.max(x0, x1), y, drop: opts.drop !== false, vx: opts.vx || 0, tag: opts.tag };
    this.ledges.push(l);
    if (opts.mover) { l.mover = true; l._kind = 'ledge'; this.movers.push(l); } else this._index(l, 'ledge');
    return l;
  }

  addSolid(x0, x1, y0, y1, opts = {}) {
    const s = { x0: Math.min(x0, x1), x1: Math.max(x0, x1), y0: Math.min(y0, y1), y1: Math.max(y0, y1), tag: opts.tag };
    this.solids.push(s);
    this._index(s, 'solid');
    return s;
  }

  removeSolid(s) {
    this.solids = this.solids.filter((o) => o !== s);
    for (const b of this.buckets.values()) {
      const i = b.indexOf(s);
      if (i >= 0) b.splice(i, 1);
    }
  }

  addLadder(x, y0, y1) {
    const l = { x, y0: Math.min(y0, y1), y1: Math.max(y0, y1) };
    this.ladders.push(l);
    this._index(l, 'ladder');
    return l;
  }

  addHazard(x0, x1, y0, y1, kind = 'pit') {
    const h = { x0, x1, y0, y1, kind };
    this.hazards.push(h);
    this._index(h, 'hazard');
    return h;
  }

  query(x0, x1) {
    const out = RING[ringAt = (ringAt + 1) % RING.length];
    out.length = 0;
    const mark = ++stamp;
    for (let k = Math.floor(x0 / BUCKET), k1 = Math.floor(x1 / BUCKET); k <= k1; k++) {
      const b = this.buckets.get(k);
      if (b) for (const it of b) if (it._mark !== mark) { it._mark = mark; out.push(it); }
    }
    for (const m of this.movers) if (m.x1 >= x0 && m.x0 <= x1) out.push(m);
    return out;
  }

  // Highest support surface at x with top <= y + tolerance (for AI edge checks, spawning).
  groundAt(x, y, tol = 0.05) {
    let best = -Infinity;
    for (const it of this.query(x - 0.01, x + 0.01)) {
      if (it._kind === 'ledge' || it.mover) {
        if (x >= it.x0 && x <= it.x1 && it.y <= y + tol && it.y > best) best = it.y;
      } else if (it._kind === 'solid') {
        if (x >= it.x0 && x <= it.x1 && it.y1 <= y + tol && it.y1 > best) best = it.y1;
      }
    }
    return best;
  }

  ladderAt(x, y, reach = 0.55) {
    for (const it of this.query(x - reach, x + reach)) {
      if (it._kind !== 'ladder') continue;
      if (Math.abs(it.x - x) <= reach && y >= it.y0 - 0.05 && y <= it.y1 + 0.05) return it;
    }
    return null;
  }

  hazardAt(x, y, w, h) {
    for (const it of this.query(x - w, x + w)) {
      if (it._kind !== 'hazard') continue;
      if (x + w / 2 > it.x0 && x - w / 2 < it.x1 && y + h > it.y0 && y < it.y1) return it;
    }
    return null;
  }

  // First solid a segment runs into, at any angle: null, or the shared `castHit`
  // { t (0..1), x, y, nx, ny, item }. One-way ledges are open to shots from both sides.
  cast(x0, y0, x1, y1) {
    const h = this.castHit;
    h.item = null;
    h.t = 2;
    for (const it of this.query(Math.min(x0, x1), Math.max(x0, x1))) {
      if (it._kind !== 'solid') continue;
      const t = segBox(x0, y0, x1, y1, it);
      if (t >= 0 && t < h.t) { h.t = t; h.nx = segN.x; h.ny = segN.y; h.item = it; }
    }
    if (!h.item) return null;
    h.x = x0 + (x1 - x0) * h.t;
    h.y = y0 + (y1 - y0) * h.t;
    return h;
  }

  // True if a segment is blocked by a solid (line of sight for AI shots and aim assist).
  blocked(x0, y0, x1, y1) { return this.cast(x0, y0, x1, y1) !== null; }

  // True if the box (feet at x, y) overlaps no solid: room to stand up or to be nudged into.
  fits(x, y, w, h) {
    for (const s of this.query(x - w, x + w)) {
      if (s._kind === 'solid' && x + w / 2 > s.x0 + 0.01 && x - w / 2 < s.x1 - 0.01 && y + h > s.y0 + 0.01 && y < s.y1 - 0.01) return false;
    }
    return true;
  }
}

/**
 * Body: { x, y (feet), vx, vy, w, h, onGround, ground, dropTimer, climbing, ladder }
 * Integrates gravity and resolves collisions. Returns events {landed, hitHead, hitWall, fallSpeed, snap}.
 * opts: gravity, maxFall; assist: the player's forgiveness – jumps slip round the corner of a
 * ceiling instead of stopping dead, and feet that miss a ledge top by a little land on it
 * (`snap` = how far they were lifted, for smoothing the view).
 */
const LEDGE_SNAP = 0.32, CORNER = 0.34;

export function moveBody(world, b, dt, opts = {}) {
  const ev = { landed: false, hitHead: false, hitWall: 0, fallSpeed: 0, snap: 0 };
  if (b.dropTimer > 0) b.dropTimer -= dt;
  if (b.climbing) {
    b.x += (b.ladder.x - b.x) * Math.min(1, dt * 18);
    b.y += b.vy * dt;
    b.onGround = false;
    return ev;
  }
  const gravity = opts.gravity ?? GRAVITY;
  const vy0 = b.vy;
  b.vy = Math.max(-(opts.maxFall ?? 32), b.vy - gravity * dt);

  // carried by ground (conveyors / moving platforms)
  if (b.onGround && b.ground) {
    if (b.ground.vx) b.x += b.ground.vx * dt;
    if (b.ground.mover && Math.abs(b.ground.y - b.y) < 0.6) b.y = b.ground.y;
  }

  // horizontal
  const prevX = b.x;
  b.x += b.vx * dt;
  const hw = b.w / 2;
  for (const s of world.query(Math.min(prevX, b.x) - hw - 1, Math.max(prevX, b.x) + hw + 1)) {
    if (s._kind !== 'solid') continue;
    if (b.y + b.h <= s.y0 + 0.001 || b.y >= s.y1 - 0.001) continue;
    if (b.x + hw <= s.x0 || b.x - hw >= s.x1) continue;
    const step = s.y1 - b.y;
    // step-up for low obstacles (curbs, steps)
    if (step <= 0.36 && b.onGround) { b.y = s.y1; continue; }
    if (opts.assist && !b.onGround && step <= LEDGE_SNAP && b.vy < 4 && world.fits(b.x, s.y1, b.w, b.h)) {
      ev.snap = step;
      b.y = s.y1;
      b.vy = Math.min(b.vy, 0);
      continue;
    }
    if (prevX <= s.x0 - hw + 0.001 || b.vx > 0) { b.x = s.x0 - hw; ev.hitWall = 1; }
    else { b.x = s.x1 + hw; ev.hitWall = -1; }
    b.vx = 0;
  }
  if (b.x < world.minX + hw) { b.x = world.minX + hw; ev.hitWall = -1; }
  if (b.x > world.maxX - hw) { b.x = world.maxX - hw; ev.hitWall = 1; }

  // vertical (trapezoidal: jump height must not depend on the frame rate)
  const prevY = b.y;
  b.y += (Math.max(-32, vy0) + b.vy) * 0.5 * dt;
  const wasGround = b.onGround;
  b.onGround = false;
  const footL = b.x - hw * 0.6, footR = b.x + hw * 0.6;
  let support = null, supportY = -Infinity, near = null, nearY = Infinity;
  const canSnap = opts.assist && !wasGround && b.vy < 0.5;
  for (const s of world.query(b.x - hw - 1, b.x + hw + 1)) {
    if (s._kind === 'ledge' || s.mover) {
      if (b.vy > 0.001 && !canSnap) continue;
      if (footR < s.x0 || footL > s.x1) continue;
      if (b.dropTimer > 0 && s.drop && b.dropFrom === s) continue;
      if (b.vy <= 0.001 && prevY >= s.y - 0.02 && b.y <= s.y + 0.001) { if (s.y > supportY) { support = s; supportY = s.y; } }
      else if (canSnap && s.y > b.y && s.y - b.y <= LEDGE_SNAP && s.y < nearY) { near = s; nearY = s.y; }
    } else if (s._kind === 'solid') {
      if (b.x + hw <= s.x0 + 0.02 || b.x - hw >= s.x1 - 0.02) continue;
      if (b.vy <= 0.001 && prevY >= s.y1 - 0.02 && b.y <= s.y1 + 0.001 && s.y1 > supportY) { support = s; supportY = s.y1; }
      else if (b.vy > 0 && prevY + b.h <= s.y0 + 0.02 && b.y + b.h >= s.y0) {
        // clipped a corner: slide round it and keep rising
        const left = b.x + hw - s.x0, right = s.x1 - (b.x - hw);
        const nx = left < right ? s.x0 - hw - 0.005 : s.x1 + hw + 0.005;
        if (opts.assist && Math.min(left, right) <= CORNER && world.fits(nx, b.y, b.w, b.h)) { b.x = nx; continue; }
        b.y = s.y0 - b.h; b.vy = 0; ev.hitHead = true;
      }
    }
  }
  if (!support && near && !(b.dropTimer > 0) && world.fits(b.x, nearY, b.w, b.h)) {
    ev.snap = nearY - b.y;
    support = near;
    supportY = nearY;
  }
  if (support) {
    if (!wasGround) { ev.landed = true; ev.fallSpeed = Math.max(0, -b.vy); }
    b.y = supportY;
    b.vy = 0;
    b.onGround = true;
    b.ground = support;
  } else {
    b.ground = null;
  }
  return ev;
}

// Starts dropping through the ledge the body stands on (if droppable).
export function dropThrough(b) {
  if (b.onGround && b.ground && b.ground._kind === 'ledge' && b.ground.drop) {
    b.dropFrom = b.ground;
    b.dropTimer = 0.25;
    b.onGround = false;
    b.y -= 0.05;
    b.vy = -2;
    return true;
  }
  return false;
}

export function overlap(a, b) {
  return a.x - a.w / 2 < b.x + b.w / 2 && a.x + a.w / 2 > b.x - b.w / 2 && a.y < b.y + b.h && a.y + a.h > b.y;
}
