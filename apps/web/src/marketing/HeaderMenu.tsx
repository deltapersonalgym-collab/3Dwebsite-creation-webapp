'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/**
 * A menu of the header. Without JavaScript it opens and closes with its own button. With it, a press
 * elsewhere, Escape, the keyboard moving on and a followed link close it as well.
 */
export function HeaderMenu({ className, children }: { className: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const elsewhere = (e: PointerEvent) => {
      if (!el.contains(e.target as Node)) el.open = false;
    };
    const onward = (e: FocusEvent) => {
      if (e.relatedTarget && !el.contains(e.relatedTarget as Node)) el.open = false;
    };
    // The link may lead to a part of the same page, which the menu would cover
    const followed = (e: MouseEvent) => {
      if ((e.target as Element).closest('a')) el.open = false;
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !el.open) return;
      el.open = false;
      el.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', elsewhere);
    el.addEventListener('focusout', onward);
    el.addEventListener('click', followed);
    el.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', elsewhere);
      el.removeEventListener('focusout', onward);
      el.removeEventListener('click', followed);
      el.removeEventListener('keydown', escape);
    };
  }, []);
  return (
    <details ref={ref} className={className}>
      {children}
    </details>
  );
}
