'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/**
 * The heading of a step that has just replaced another one. It takes the focus, because the button that was pressed is
 * gone, and people who use a keyboard or a screen reader would otherwise start over at the top of the page.
 */
export function StepHeading({ id, children }: { id: string; children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <h2 id={id} ref={ref} tabIndex={-1} className="adm-h2" style={{ margin: 0 }}>
      {children}
    </h2>
  );
}
