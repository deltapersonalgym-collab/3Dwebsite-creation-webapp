'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/**
 * Says how an action went. The action may be far down the page, so a new message scrolls into view. Errors are read out
 * at once, everything else when the person pauses.
 */
export function Notice({ kind, children }: { kind: 'ok' | 'warn' | 'error'; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'nearest' });
  }, [children]);
  return (
    <div
      ref={ref}
      role={kind === 'error' ? 'alert' : 'status'}
      className={`adm-alert adm-alert--${kind} adm-notice`}
    >
      {children}
    </div>
  );
}
