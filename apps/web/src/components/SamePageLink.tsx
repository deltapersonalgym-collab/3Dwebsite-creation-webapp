'use client';

import type { AnchorHTMLAttributes } from 'react';

/**
 * Link to something that the page shows by itself, by its address: whatever reads the address with `useSearchParams`
 * changes at once, without asking the server for the page. The back button leads back, and a new tab opens the same.
 */
export function SamePageLink({
  children,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return (
    <a
      {...props}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        window.history.pushState(null, '', props.href);
        window.scrollTo(0, 0);
      }}
    >
      {children}
    </a>
  );
}
