/** A site shown inside another page (studio, template preview) and used there. */

/** Address of a page of the site. The page around it opens it (see followLink). */
export const framedHref = (pageId: string) => `#page:${pageId}`;
export const framedPage = (href: string | null | undefined) =>
  href?.startsWith('#page:') ? href.slice(6) : null;

/**
 * Makes a click do what it will do on the published site, without leaving the page around it.
 * `root` holds the site.
 */
export function followLink(
  e: { target: EventTarget; preventDefault(): void },
  root: HTMLElement,
  openPage: (pageId: string) => void,
) {
  const target = e.target as Element;
  const menu = root.querySelector<HTMLElement>('#site-menu');
  if (target.closest('.site-menu-button, .site-menu-close'))
    return void menu?.toggleAttribute('data-open');
  const href = target.closest('a')?.getAttribute('href');
  if (!href) return;
  e.preventDefault();
  menu?.removeAttribute('data-open');
  const page = framedPage(href);
  if (page) openPage(page);
  else if (href.startsWith('#')) {
    const el = root.querySelector(`[id="${CSS.escape(href.slice(1))}"]`);
    const pane = root.closest<HTMLElement>('[data-scroller]');
    if (el && pane) scrollWithin(pane, el);
    else el?.scrollIntoView({ behavior: 'smooth' });
  } else if (/^https?:/.test(href)) window.open(href, '_blank', 'noopener');
}

/** The page around the site stays where it is. */
function scrollWithin(pane: HTMLElement, el: Element) {
  const [p, e] = [pane.getBoundingClientRect(), el.getBoundingClientRect()];
  const scale = p.height / pane.offsetHeight || 1;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  pane.scrollTo({
    top: pane.scrollTop + (e.top - p.top) / scale,
    behavior: calm ? 'auto' : 'smooth',
  });
}
