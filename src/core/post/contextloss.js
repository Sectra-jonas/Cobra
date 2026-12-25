// WebGL context loss (driver reset, GPU process crash, a phone reclaiming memory in the
// background): keeps the page alive and tells the player, instead of a silent black screen.
const CSS = 'position:fixed;inset:0;z-index:200;display:grid;place-items:center;padding:24px;'
  + 'background:rgba(4,5,10,.97);color:#e9eefb;text-align:center;font-family:var(--font-display,Impact,sans-serif)';

/**
 * @param canvas  the WebGL canvas
 * @param hooks   { onLost(), onRestored() -> boolean|Promise<boolean> } - `onRestored` rebuilds what
 *                only lived on the GPU and resolves to true when play can go on
 */
export function guardContext(canvas, hooks) {
  let box = null, had = null; // had: the menu item or button selected before
  const close = () => {
    const at = document.activeElement, taken = at && at !== document.body && !box?.contains(at); // a menu that opened meanwhile has its own
    box?.remove();
    box = null;
    if (taken) return;
    canvas.focus?.();
    if (had?.isConnected) had.focus();
  };
  const show = () => {
    if (box) return;
    had = document.activeElement;
    box = document.createElement('div');
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-label', 'The picture was lost');
    box.style.cssText = CSS;
    box.innerHTML = '<div style="max-width:420px"><div style="font-size:clamp(30px,7vw,46px);line-height:1;letter-spacing:.06em">SIGNAL LOST</div>'
      + '<p data-msg style="font:15px/1.5 system-ui,sans-serif;color:#aab4d0;margin:14px 0 22px">Your device reset its graphics. '
      + 'Reload to get back to the streets. Your high score is safe.</p>'
      + '<button type="button" style="pointer-events:auto;min-width:180px;min-height:52px;padding:0 28px;border:0;border-radius:4px;'
      + 'background:#ff2f8e;color:#fff;font:600 24px/1 var(--font-display,Impact,sans-serif);letter-spacing:.08em;cursor:pointer">RELOAD</button></div>';
    const b = box.querySelector('button');
    b.addEventListener('click', () => location.reload());
    // the game listens on window for taps and keys; none of them should reach it from here
    for (const e of ['pointerdown', 'touchstart', 'mousedown', 'keydown']) box.addEventListener(e, (v) => v.stopPropagation());
    document.body.appendChild(box);
    b.focus();
  };
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault(); // asks the browser to restore it if it can
    hooks.onLost?.();
    show();
  });
  canvas.addEventListener('webglcontextrestored', async () => {
    // three.js has already rebuilt its state here and re-uploads geometry and textures on use
    let ok = false;
    try { ok = (await hooks.onRestored?.()) === true; } catch (e) { console.warn('[cobra] context restore failed', e); }
    if (ok) close();
  });
}
