import { createHash } from 'node:crypto';
import { GA4_CSP } from '../analytics/collect';

/**
 * Content-Security-Policy of a published page, built from what the page contains.
 *
 * It is computed when the page is served, from the HTML as it is sent, and not saved with the publication:
 * - it cannot drift from the content, and covers what the server adds to the stored page
 * - publications made before this policy existed get it as well, also after they are restored, without new data
 * - a mistake is repaired by a deployment; with stored policies every customer would have to publish again
 *
 * The scan looks for tags. Text written by a customer cannot look like one: React escapes `<` in text and attributes,
 * and scriptJson() escapes it in embedded JSON.
 */
export interface PageFeatures {
  /** The 3D runtime: a module script whose Draco/Basis decoders are WebAssembly in blob: workers */
  scene: boolean;
  /**
   * The publication brings a KTX2 decoder made before scripts/basis-without-eval.mjs, which builds functions from
   * strings. A publication keeps the files it was made with, so its models would lose their textures without
   * 'unsafe-eval'. Publishing again removes the need.
   */
  evalDecoder: boolean;
  form: boolean;
  /**
   * Hashes of the `<style>` elements. The renderer writes none, but the server may add one while it serves the page.
   * Only these elements apply then, and not one that is put into the page later in the browser
   */
  styles: string[];
}

const NO_EVAL_DECODER = /^<!DOCTYPE html><html\b[^>]*\bdata-mirai-vendor="[^"]*-noeval-[^"]*"/;
const STYLE_ELEMENTS = /<style\b[^>]*>([\s\S]*?)<\/style>/g;
const hashSource = (text: string) =>
  `'sha256-${createHash('sha256').update(text).digest('base64')}'`;

export function pageFeatures(html: string): PageFeatures {
  const scene = /<script\b[^>]*\btype="module"/.test(html);
  return {
    scene,
    evalDecoder: scene && !NO_EVAL_DECODER.test(html),
    form: html.includes('<form'),
    styles: [...html.matchAll(STYLE_ELEMENTS)].map((m) => hashSource(m[1]!)),
  };
}

/** What is added to the page while it is served. It depends on settings of the site, not on the publication */
export interface ServedAdditions {
  /** The measurement or extension script (files of this host) */
  script: boolean;
  /** Google Analytics after consent */
  ga4: boolean;
  /** Origins of the extension blocks shown on this page */
  frameOrigins: string[];
}

const NOTHING_ADDED: ServedAdditions = { script: false, ga4: false, frameOrigins: [] };

export function publishedPageCsp(
  page: PageFeatures,
  added: ServedAdditions = NOTHING_ADDED,
): string {
  const { scene } = page;
  const script = scene || added.script || added.ga4;
  const ga = added.ga4 ? GA4_CSP : { script: [], img: [], connect: [] };
  const directives: (string[] | null)[] = [
    ['default-src', "'self'"],
    script
      ? [
          'script-src',
          "'self'",
          ...(scene ? ["'wasm-unsafe-eval'"] : []),
          ...(page.evalDecoder ? ["'unsafe-eval'"] : []),
          ...ga.script,
        ]
      : ['script-src', "'none'"],
    scene ? ['worker-src', "'self'", 'blob:'] : ['worker-src', "'none'"],
    // Theme colours are CSS variables in style attributes. The plain style-src is the fallback for browsers that do
    // not know the two directives after it
    ['style-src', "'self'", "'unsafe-inline'"],
    // The Google tag is not our code, so its style elements are not judged here
    added.ga4 ? null : ['style-src-elem', "'self'", ...page.styles],
    ['style-src-attr', "'unsafe-inline'"],
    ['img-src', "'self'", 'data:', ...(scene ? ['blob:'] : []), ...ga.img],
    script
      ? ['connect-src', "'self'", ...(scene ? ['data:', 'blob:'] : []), ...ga.connect]
      : ['connect-src', "'none'"],
    ['font-src', "'self'"],
    ['frame-src', "'self'", ...added.frameOrigins],
    ['object-src', "'none'"],
    ['base-uri', "'none'"],
    ['form-action', page.form ? "'self'" : "'none'"],
    ['frame-ancestors', "'self'"],
  ];
  return directives
    .filter((d) => d !== null)
    .map((d) => d.join(' '))
    .join('; ');
}

/** Short pages written by the server itself (site not found, form sent). One `<style>` element, no scripts */
export const NOTICE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

/** Uploaded files (an SVG can contain markup): no scripts, no access to the site's origin */
export const PUBLISHED_ASSET_CSP =
  "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; sandbox";

/** Device features no published page uses. An extension frame cannot get them either, because it has no `allow` */
export const SITE_PERMISSIONS_POLICY = [
  'browsing-topics',
  'camera',
  'display-capture',
  'geolocation',
  'hid',
  'microphone',
  'midi',
  'payment',
  'serial',
  'usb',
]
  .map((f) => `${f}=()`)
  .join(', ');

/**
 * Part of the ETag of a page. A browser that asks again with an old ETag keeps the policy it has stored (Safari
 * ignores the policy of a 304 answer), so a changed policy must give a new ETag.
 */
export const POLICY_VERSION = createHash('sha256')
  .update(
    [
      SITE_PERMISSIONS_POLICY,
      // Every combination of the seven switches
      ...Array.from({ length: 2 ** 7 }, (_, n) => {
        const on = (bit: number) => (n >> bit) % 2 === 1;
        return publishedPageCsp(
          { scene: on(0), evalDecoder: on(1), form: on(2), styles: on(3) ? [hashSource('')] : [] },
          { script: on(4), ga4: on(5), frameOrigins: on(6) ? ['https://x.example'] : [] },
        );
      }),
    ].join('\n'),
  )
  .digest('hex')
  .slice(0, 12);
