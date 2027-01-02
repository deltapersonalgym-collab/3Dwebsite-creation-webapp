'use client';

import type { SiteLang } from '@mirai/site-schema';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { NeedsAccount, type Place } from './backend';
import { useStudio } from './context';

type PageOfSite = { slug: string; lang: SiteLang | null };

/**
 * How to get to a page around the studio: by its address, or without an account by a dialog that
 * says why one is needed.
 */
export function usePlaces() {
  const { backend, offer } = useStudio();
  return (to: Place, page?: PageOfSite): { href: string } | { run: () => void } => {
    const href = backend.href(to, page);
    return href ? { href } : { run: () => void offer(new NeedsAccount(to)) };
  };
}

export function PlaceLink({
  to,
  page,
  className,
  label,
  children,
}: {
  to: Place;
  page?: PageOfSite;
  className: string;
  /** For a link that is only an icon. */
  label?: string;
  children: ReactNode;
}) {
  const way = usePlaces()(to, page);
  const named = label ? { 'aria-label': label, title: label } : {};
  if ('run' in way)
    return (
      <button type="button" className={className} onClick={way.run} {...named}>
        {children}
      </button>
    );
  // The preview stands beside the studio, so that one can go on editing
  if (to === 'preview')
    return (
      <a className={className} href={way.href} target="_blank" rel="noopener" {...named}>
        {children}
      </a>
    );
  return (
    <Link className={className} href={way.href} {...named}>
      {children}
    </Link>
  );
}
