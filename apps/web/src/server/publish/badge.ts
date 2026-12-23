/**
 * "Made with voxigon" on the published pages of organizations whose plan does not remove it (T-103).
 *
 * The badge is not part of a published version. It is added while a page is served, from the plan at that moment: an
 * upgrade removes it from sites that were published long ago, and Free brings it back, both without publishing again.
 * Previews and shared drafts are served elsewhere and never have it.
 *
 * Plain HTML and CSS: no script, no request, nothing stored on the device of the visitor.
 */
export interface Badge {
  style: string;
  link: string;
}

// The doubled class and `all: initial` keep the look apart from the styles of the site. On small screens the badge is
// the last line of the page instead of covering it. On wide ones it lies in the corner where a 3D that fills the window
// has its buttons, so these move up by the height of the badge and a gap (`--site-floor` in site-renderer/site.css)
const SELECTOR = 'a.vx-made.vx-made';
const CSS =
  `${SELECTOR}{all:initial;box-sizing:border-box;position:fixed;right:16px;bottom:16px;z-index:40;padding:6px 10px;` +
  'border:1px solid #3d3d3d;border-radius:6px;background:#0c0c0c;color:#f4f4f4;' +
  'font:500 12px/1.4 system-ui,sans-serif;white-space:nowrap;cursor:pointer}' +
  `${SELECTOR}:hover{background:#1e1e1e}` +
  `${SELECTOR}:focus-visible{outline:2px solid #2b8cff;outline-offset:2px}` +
  `@media (max-width:640px){${SELECTOR}{position:static;display:block;width:fit-content;margin:16px auto}}` +
  '@media (min-width:641px){:root{--site-floor:38px}}' +
  `@media print{${SELECTOR}{display:none}}`;

const escapeAttribute = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** `nofollow`: search engines treat links that a tool puts on many sites as advertising */
export function madeWithBadge(appBaseUrl: string): Badge {
  return {
    style: `<style>${CSS}</style>`,
    link: `<a class="vx-made" lang="en" href="${escapeAttribute(appBaseUrl)}" target="_blank" rel="noopener nofollow">Made with voxigon</a>`,
  };
}

/** The style at the end of the head, the link as the last element of the page */
export function addBadge(html: string, badge: Badge): string {
  // Functions, because a replacement text gives `$` a special meaning
  return html
    .replace('</head>', () => `${badge.style}</head>`)
    .replace('</body>', () => `${badge.link}</body>`);
}
