'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { SceneWatchContext } from '@/site-renderer/scene/watch';

const HOLD = { hold: true };
const RUN = { hold: false };

/** Two phone screens of the same page. The 3D of the second one runs while it is in the window. */
export function Arrival({
  still,
  live,
  words,
}: {
  still: ReactNode;
  live: ReactNode;
  /** When, and what is there by then. */
  words: Record<'still' | 'live', [when: string, what: string]>;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setSeen(!!entry?.isIntersecting), {
      threshold: 0.2,
    });
    observer.observe(root.current!);
    return () => observer.disconnect();
  }, []);
  const figure = (key: 'still' | 'live', screen: ReactNode, watch: { hold: boolean }) => (
    <figure>
      <div className="home-screen home-screen--phone">
        <div className="vx-fit home-screen__page" inert aria-hidden="true">
          <SceneWatchContext value={watch}>{screen}</SceneWatchContext>
        </div>
      </div>
      <figcaption>
        <b>{words[key][0]}</b> {words[key][1]}
      </figcaption>
    </figure>
  );
  return (
    <div ref={root} className="home-arrival__screens">
      {figure('still', still, HOLD)}
      {figure('live', live, seen ? RUN : HOLD)}
    </div>
  );
}
