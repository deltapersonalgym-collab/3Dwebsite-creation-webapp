import { headers } from 'next/headers';

/**
 * Runs before the scripts of the page and gets those again that did not arrive, until they do (for about a minute).
 * Without them a page is a picture: no button works, and nothing says so.
 *
 * Loading the page again does not help in Safari. It remembers that a file is lost if a `preload` link asked for it,
 * and React puts such a link on every page. Only a request of another kind makes it forget: hence `fetch` first, which
 * leaves the file in the cache for the script that follows. The address stays as the page wrote it, because the loader
 * of the bundler knows its files by that.
 */
export const LOST_SCRIPTS = `(() => {
  const again = (src, n) => setTimeout(() => fetch(src).then((r) => {
    if (!r.ok) throw r.status;
    const s = document.createElement('script');
    s.src = src;
    document.head.append(s);
  }).catch(() => n < 6 && again(src, n + 1)), 500 * 2 ** n);
  const lost = (e) => {
    const src = e.target.tagName === 'SCRIPT' && e.target.getAttribute('src');
    if (src) again(src, 0);
  };
  addEventListener('error', lost, true);
  addEventListener('load', () => removeEventListener('error', lost, true), { once: true });
})()`;

/** Browsers hide the nonce of an element from scripts, so what React finds there differs from what it wrote. */
export async function LostScripts() {
  const sent = await headers();
  const policy =
    sent.get('content-security-policy') ?? sent.get('content-security-policy-report-only');
  const nonce = /'nonce-([^']+)'/.exec(policy ?? '')?.[1];
  return (
    <script
      nonce={nonce}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: LOST_SCRIPTS }}
    />
  );
}
