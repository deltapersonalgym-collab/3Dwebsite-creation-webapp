'use client';

import { useEffect } from 'react';

/**
 * For a page whose first view lies under the header. Marks the document as scrolled, so that the
 * header gets a background, and as past the first view, so that the header takes over its button.
 */
export function HeaderTone() {
  useEffect(() => {
    const root = document.documentElement;
    const view = document.querySelector('#content > :first-child');
    const read = () => {
      root.toggleAttribute('data-scrolled', window.scrollY > 4);
      root.toggleAttribute('data-past', !!view && view.getBoundingClientRect().bottom < 120);
    };
    read();
    window.addEventListener('scroll', read, { passive: true });
    window.addEventListener('resize', read);
    return () => {
      window.removeEventListener('scroll', read);
      window.removeEventListener('resize', read);
      root.removeAttribute('data-scrolled');
      root.removeAttribute('data-past');
    };
  }, []);
  return null;
}
