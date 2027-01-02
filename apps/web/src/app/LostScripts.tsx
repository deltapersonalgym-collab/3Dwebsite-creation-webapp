import { headers } from 'next/headers';

/**
 * Runs before the scripts of the page and gets those again that did not arrive, until they do (for about a minute).
 * Without them a page is a picture: no button works, and nothing says so.
 *
 * Loading the page again does not help in Safari. It remembers that a file is lost if a `preload` link asked for it,
 * and React puts such a link on every page. Only a request of another kind makes it forget: hence `fetch` first, which
 * leaves the file in the cache for the script that follows. The address stays as the page wrote it, because the loader
 * of the bundler knows its files by that.
 *
 * Without a network a script is lost at once, before this one runs. The browser's list of what it loaded tells.
 */
export const LOST_SCRIPTS = `(() => {
  const known = new Set();
  const again = (src, n) => n < 7 && setTimeout(() => fetch(src).then((r) => {
    if (!r.ok) throw r.status;
    const s = document.createElement('script');
    s.src = src;
    s.onerror = () => again(src, n + 1);
    document.head.append(s);
  }).catch(() => again(src, n + 1)), 500 * 2 ** n);
  const lost = (e) => {
    const src = e.tagName === 'SCRIPT' && e.getAttribute('src');
    if (!src || known.has(src)) return;
    known.add(src);
    again(src, 0);
  };
  const hear = (e) => lost(e.target);
  addEventListener('error', hear, true);
  addEventListener('load', () => removeEventListener('error', hear, true), { once: true });
  const gone = new Set(performance.getEntriesByType('resource')
    .filter((r) => r.initiatorType === 'script' && (r.responseStatus === 0 || r.responseStatus > 399))
    .map((r) => r.name));
  for (const s of document.scripts) if (gone.has(s.src)) lost(s);
})()`;

/** Browsers hide the nonce of an element from scripts, so what React finds there differs from what it wrote. */
export async function LostScripts() {
  const sent = await headers();
  const policy =
    sent.get('content-security-policy') ?? sent.get('content-security-policy-report-only');
  const nonce = /'nonce-([^']+)'/.exec(policy ?? '')?.[1];
  return (
    // A plain inline script waits for the style sheets above it, and the news of a lost script would pass by meanwhile.
    // An asynchronous module does not wait
    <script
      type="module"
      async
      nonce={nonce}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: LOST_SCRIPTS }}
    />
  );
}
