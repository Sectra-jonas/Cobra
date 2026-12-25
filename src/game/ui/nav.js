// Focus navigation for menus with arrow keys, D-pad or stick. The selection is the browser's own
// focus, so Tab, screen readers and the pointer all share it. Elements with class "nav" take part.
const visible = (e) => e.offsetParent !== null && !e.closest('[hidden]');

export const navItems = (root) => [...root.querySelectorAll('.nav')].filter(visible);

export function focusItem(el, scroll = true) {
  if (!el) return;
  el.focus({ preventScroll: true });
  if (scroll) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/** Moves the focus to the nearest item in a direction. Up and down wrap around. */
export function moveFocus(root, dir) {
  const items = navItems(root);
  if (!items.length) return false;
  const cur = items.includes(document.activeElement) ? document.activeElement : null;
  if (!cur) { focusItem(items[0]); return true; }
  const vert = dir === 'up' || dir === 'down', sign = dir === 'down' || dir === 'right' ? 1 : -1;
  const a = cur.getBoundingClientRect();
  const mid = (r) => (vert ? [(r.top + r.bottom) / 2, (r.left + r.right) / 2] : [(r.left + r.right) / 2, (r.top + r.bottom) / 2]);
  // how far apart two items are across the direction of travel (0 while they overlap)
  const gap = (r) => (vert ? Math.max(0, r.left - a.right, a.left - r.right) : Math.max(0, r.top - a.bottom, a.top - r.bottom));
  const [am, ac] = mid(a);
  let best = null, score = Infinity, far = null, farScore = -Infinity;
  for (const e of items) {
    if (e === cur) continue;
    const r = e.getBoundingClientRect();
    const [m, c] = mid(r);
    const along = (m - am) * sign, across = gap(r);
    if (along > 4) {
      if (!vert && across > 0) continue; // left and right stay on the row
      const s = along + across * 3 + Math.abs(c - ac) * 0.3;
      if (s < score) { score = s; best = e; }
    } else if (vert) {
      const s = -along - Math.abs(c - ac) * 0.3;
      if (s > farScore) { farScore = s; far = e; }
    }
  }
  best = best || (vert ? far : null);
  if (!best) return false;
  // a row of tabs is entered at the open tab, wherever the selection came from
  if (best.matches('[role=tab]') && !cur.matches('[role=tab]')) best = root.querySelector('[role=tab][aria-selected=true]') || best;
  focusItem(best);
  return true;
}
