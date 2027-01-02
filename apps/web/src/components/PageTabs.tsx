'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef, type ElementType } from 'react';
import { DocumentLink } from './DocumentLink';

/** The pages of one thing. On a phone the row scrolls: it starts where the current page is */
export function PageTabs({
  label,
  links,
  as: To = DocumentLink,
  className = '',
}: {
  /** What the pages have in common, for screen readers */
  label: string;
  links: readonly { href: string; label: string }[];
  /** Another link component, where the pages may change without a new document */
  as?: ElementType<{ href: string; 'aria-current'?: 'page' }>;
  className?: string;
}) {
  const path = usePathname();
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const row = ref.current;
    const current = row?.querySelector<HTMLElement>('[aria-current]');
    if (row && current) row.scrollLeft = current.offsetLeft - row.offsetLeft - 16;
  }, [path]);
  return (
    <nav ref={ref} className={`adm-tabs ${className}`.trim()} aria-label={label}>
      {links.map((l) => (
        <To key={l.href} href={l.href} aria-current={path.startsWith(l.href) ? 'page' : undefined}>
          {l.label}
        </To>
      ))}
    </nav>
  );
}
