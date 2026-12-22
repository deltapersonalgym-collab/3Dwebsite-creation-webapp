'use client';

import { useCallback, useSyncExternalStore } from 'react';

const NAME = (key: string) => `vx.known.${key}`;
const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};
const read = (key: string) => {
  try {
    return localStorage.getItem(NAME(key)) !== null;
  } catch {
    // Storage can be switched off. Then the help stays, which does no harm
    return false;
  }
};

/** Whether this person has used something once. Help for it is only in the way from then on. */
export function useKnown(key: string): boolean {
  return useSyncExternalStore(
    subscribe,
    useCallback(() => read(key), [key]),
    () => true,
  );
}

export function markKnown(key: string) {
  if (read(key)) return;
  try {
    localStorage.setItem(NAME(key), '1');
  } catch {
    return;
  }
  for (const cb of [...listeners]) cb();
}
