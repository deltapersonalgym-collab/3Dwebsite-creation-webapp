'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/** 中身を設計幅（px）で描き、親の幅に合わせて縮める（サイト一覧の縮小表示） */
export function FitScale({ width, children }: { width: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;
    const ro = new ResizeObserver(() => {
      el.style.transform = `scale(${parent.clientWidth / width})`;
    });
    ro.observe(parent);
    return () => ro.disconnect();
  }, [width]);
  return (
    <div ref={ref} className="vx-sitecard__render" style={{ width, transform: 'scale(0.25)' }}>
      {children}
    </div>
  );
}
