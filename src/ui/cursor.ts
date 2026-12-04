/**
 * Ripple cursor: a small light with a slow ripple, like a drop on water.
 * Mouse / pen only (touch gets a tap ripple instead). The native cursor is hidden only after the
 * first real mouse move, so the pointer can never become invisible if this script fails.
 */
export function initCursor(root: HTMLElement) {
  const el = root.querySelector<HTMLElement>('#cursor')!;
  const html = document.documentElement;
  const fine = matchMedia('(hover: hover) and (pointer: fine)');
  let x = -100, y = -100, raf = 0;
  const place = () => { raf = 0; el.style.transform = `translate3d(${x}px, ${y}px, 0)`; };
  const interactive = (t: EventTarget | null) =>
    t instanceof Element && !!t.closest('button, a, input, [role="button"], summary, label');

  const ripple = (px: number, py: number) => {
    for (const cls of ['ripple', 'ripple b']) {
      const r = document.createElement('i');
      r.className = cls; r.style.left = `${px}px`; r.style.top = `${py}px`;
      document.body.appendChild(r);
      r.addEventListener('animationend', () => r.remove(), { once: true });
      setTimeout(() => r.remove(), 1600); // in case animations are disabled
    }
  };

  window.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
    if (!fine.matches) return;
    html.classList.add('cc'); el.classList.add('on');
    x = e.clientX; y = e.clientY;
    el.classList.toggle('hot', interactive(e.target));
    if (!raf) raf = requestAnimationFrame(place);
  }, { passive: true });
  window.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    // over the picture during the film, the WebGL layer answers instead (render/interact.ts)
    if (document.body.classList.contains('fx-on') && e.target instanceof Element && e.target.id === 'stage') return;
    ripple(e.clientX, e.clientY); // mouse click and touch tap alike
  }, { passive: true });
  document.addEventListener('mouseleave', () => el.classList.remove('on'));
  document.addEventListener('mouseenter', () => { if (html.classList.contains('cc')) el.classList.add('on'); });
}

/** No context menu, long-press callout, text selection or image drag anywhere in the work. */
export function suppressBrowserGestures() {
  const stop = (e: Event) => e.preventDefault();
  window.addEventListener('contextmenu', stop, { capture: true });
  window.addEventListener('dragstart', stop, { capture: true });
  window.addEventListener('selectstart', (e) => {
    if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
  }, { capture: true });
}
