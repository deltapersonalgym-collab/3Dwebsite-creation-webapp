import type { AnchorHTMLAttributes } from 'react';

/**
 * Link that loads a new document instead of navigating on the client.
 *
 * A document keeps the Content-Security-Policy it was loaded with. The log-in, account and operator pages have a
 * policy without WebAssembly and workers, so entering the dashboard or the studio from there with next/link would
 * leave 3D scenes blocked (server/security-headers.ts; security-headers.test.ts keeps next/link out of those pages).
 */
export function DocumentLink({
  children,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return <a {...props}>{children}</a>;
}
