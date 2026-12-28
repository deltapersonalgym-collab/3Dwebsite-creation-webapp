'use client';

import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';

/** Draws its content at a design width (px) and scales it to the width of the box around it. */
export function FitScale({ width, children }: { width: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    const box = el?.parentElement;
    // .vx-fit has done it before any script ran, except in browsers from before 2023
    if (!el || !box || ('registerProperty' in CSS && CSS.supports('rotate', 'atan2(1px, 1px)')))
      return;
    const fit = new ResizeObserver(() => {
      el.style.transform = `scale(${box.clientWidth / width})`;
    });
    fit.observe(box);
    return () => fit.disconnect();
  }, [width]);
  return (
    <div ref={ref} className="vx-fit" style={{ '--w': width } as CSSProperties}>
      {children}
    </div>
  );
}
