'use client';

import { useEffect } from 'react';

/** Marks the document as scrolled, so that the header over the first view gets a background. */
export function HeaderTone() {
  useEffect(() => {
    const root = document.documentElement;
    const read = () => root.toggleAttribute('data-scrolled', window.scrollY > 4);
    read();
    window.addEventListener('scroll', read, { passive: true });
    return () => {
      window.removeEventListener('scroll', read);
      root.removeAttribute('data-scrolled');
    };
  }, []);
  return null;
}
