import { useEffect, useRef } from 'react';

/**
 * Runs once the component is gone for good. React mounts everything twice in development, and what
 * is on the page then has to survive that.
 */
export function useGone(clean: () => void) {
  const live = useRef(clean);
  const waiting = useRef(0);
  useEffect(() => {
    live.current = clean;
  });
  useEffect(() => {
    clearTimeout(waiting.current);
    return () => {
      waiting.current = window.setTimeout(() => live.current());
    };
  }, []);
}
