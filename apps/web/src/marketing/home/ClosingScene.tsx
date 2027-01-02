'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SceneWatchContext } from '@/site-renderer/scene/watch';

/** Share of the way into the window after which the solid stands closed. */
const CLOSED = 0.9;

/** Closes the solid while the last part of the page scrolls into the window. */
export function ClosingScene({ children }: { children: ReactNode }) {
  const root = useRef<HTMLElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setNear(!!entry?.isIntersecting), {
      rootMargin: '30% 0px',
    });
    observer.observe(root.current!);
    return () => observer.disconnect();
  }, []);
  const watch = useMemo(
    () => ({
      hold: !near,
      offer: true,
      progress() {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 1;
        const { top, height } = root.current!.getBoundingClientRect();
        const way = (window.innerHeight - top) / Math.min(height, window.innerHeight);
        return Math.max(0, Math.min(1, way / CLOSED));
      },
    }),
    [near],
  );
  return (
    <section ref={root} className="home-closing">
      <SceneWatchContext value={watch}>{children}</SceneWatchContext>
    </section>
  );
}
