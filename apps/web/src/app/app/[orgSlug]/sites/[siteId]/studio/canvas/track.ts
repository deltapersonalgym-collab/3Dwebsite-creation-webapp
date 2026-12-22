/** Follows a pointer from the press until it is let go, wherever it goes. */
export function track(
  start: { clientX: number; clientY: number; pointerId: number },
  h: {
    /** Distance on screen after which a press becomes a drag. */
    threshold?: number;
    cursor?: string;
    begin?(): void;
    move(e: PointerEvent): void;
    /** Let go after a drag. A press that never moved ends in `press` instead. */
    end(e: PointerEvent): void;
    press?(): void;
    /** Escape, or the window lost the pointer. */
    cancel?(): void;
  },
): void {
  const { threshold = 3 } = h;
  const html = document.documentElement;
  let moved = false;
  const stop = () => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', cancel, true);
    window.removeEventListener('blur', cancel);
    window.removeEventListener('keydown', keys, true);
    html.classList.remove('vx-dragging');
    html.style.removeProperty('--vx-cursor');
  };
  const move = (e: PointerEvent) => {
    if (e.pointerId !== start.pointerId) return;
    if (!moved) {
      if (Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) < threshold) return;
      moved = true;
      html.style.setProperty('--vx-cursor', h.cursor ?? 'grabbing');
      html.classList.add('vx-dragging');
      h.begin?.();
    }
    h.move(e);
  };
  const up = (e: PointerEvent) => {
    if (e.pointerId !== start.pointerId) return;
    stop();
    if (!moved) return h.press?.();
    swallowClick();
    h.end(e);
  };
  const cancel = () => {
    stop();
    if (moved) h.cancel?.();
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !moved) return;
    e.preventDefault();
    e.stopPropagation();
    swallowClick(true);
    cancel();
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', cancel, true);
  window.addEventListener('blur', cancel);
  window.addEventListener('keydown', keys, true);
}

/** The browser sends a click after every drag. It must not select what happens to be there. */
function swallowClick(untilUp = false) {
  const swallow = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };
  const off = () => window.removeEventListener('click', swallow, true);
  window.addEventListener('click', swallow, { capture: true, once: true });
  // Not every drag is followed by a click. The next real one has to count again
  if (untilUp)
    window.addEventListener('pointerup', () => setTimeout(off), { capture: true, once: true });
  else setTimeout(off);
}

/** Scrolls an area while a drag stays near its upper or lower edge. */
export function edgeScroll(pane: HTMLElement, onScroll: () => void) {
  const REACH = 56;
  let y: number | null = null;
  let frame = 0;
  const run = () => {
    frame = 0;
    if (y === null) return;
    const r = pane.getBoundingClientRect();
    const near = (d: number) => Math.min(1, Math.max(0, (REACH - d) / REACH));
    const speed = near(r.bottom - y) - near(y - r.top);
    if (!speed) return;
    const before = pane.scrollTop;
    pane.scrollTop += Math.sign(speed) * Math.ceil(speed * speed * 18);
    if (pane.scrollTop !== before) onScroll();
    frame = requestAnimationFrame(run);
  };
  return {
    at(clientY: number) {
      y = clientY;
      frame ||= requestAnimationFrame(run);
    },
    stop() {
      y = null;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}
