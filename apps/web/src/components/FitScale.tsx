'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/** Draws its content at a design width (px) and scales it to the width of the box around it. */
export function FitScale({ width, children }: { width: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // Known before any script runs, and the box needs `container-type: inline-size` for it
  const scale = `scale(tan(atan2(100cqw, ${width}px)))`;
  useEffect(() => {
    const el = ref.current;
    const box = el?.parentElement;
    if (!el || !box || CSS.supports('transform', scale)) return;
    const fit = new ResizeObserver(() => {
      el.style.transform = `scale(${box.clientWidth / width})`;
    });
    fit.observe(box);
    return () => fit.disconnect();
  }, [width, scale]);
  return (
    <div ref={ref} className="vx-fitscale" style={{ width, transform: scale }}>
      {children}
    </div>
  );
}
