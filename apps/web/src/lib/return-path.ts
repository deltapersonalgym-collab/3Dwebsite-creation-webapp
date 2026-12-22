/**
 * A page of one organization to return to after a detour (the payment page of Stripe), or null.
 * The value comes from the browser: an address of another site or another organization is never accepted.
 */
export function orgReturnPath(raw: unknown, orgSlug: string): string | null {
  if (typeof raw !== 'string' || !raw || raw.length > 500) return null;
  const here = 'http://return.invalid';
  let url: URL;
  try {
    // The parser also resolves `//host`, `/\host` and `..`, so the check sees what a browser would open
    url = new URL(raw, here);
  } catch {
    return null;
  }
  const home = `/app/${orgSlug}`;
  if (url.origin !== here) return null;
  if (url.pathname !== home && !url.pathname.startsWith(`${home}/`)) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}
