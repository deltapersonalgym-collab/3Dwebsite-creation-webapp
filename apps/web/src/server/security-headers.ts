import { isImpersonal } from '../lib/public-pages';

/**
 * Security headers of the app host: the admin UI, the API and the static files. Pure functions without
 * server code, because proxy.ts runs them for every request. Published customer sites are not decided here
 * (publish/csp.ts and publish/serve.ts).
 *
 * Every header that differs between routes is decided in this one table. Next copies the headers set by proxy.ts to
 * the response before the route runs, and a route handler cannot replace a header that is already there
 * (next/dist/server/send-response.js keeps the first value). A blanket policy in proxy.ts would therefore silently
 * drop the sandbox policy of uploaded files.
 */

/**
 * - `page`     HTML that never draws a 3D scene (log in, account, prices, operator screens, 404)
 * - `scene`    HTML that can draw a 3D scene (start page, templates, dashboard thumbnails, studio, previews)
 * - `api`      JSON and downloads
 * - `file`     uploaded files shown inside the app; the route decides about caching
 * - `callback` the small HTML answer of the Google consent callback
 * - `static`   files of the build and of /public, and the typefaces (app/fonts). Listed by name: an address nobody has thought of gets the strict
 *              page headers, not none (security-headers.test.ts compares the list with /public)
 */
export type RouteClass = 'page' | 'scene' | 'api' | 'file' | 'callback' | 'static';

export const CSP_REPORT_PATH = '/api/csp-report';

const FILE_ROUTES = [
  /^\/api\/v1\/orgs\/[^/]+\/assets\/[^/]+\/file$/,
  /^\/api\/v1\/orgs\/[^/]+\/sites\/[^/]+\/stills\/[^/]+$/,
  /^\/api\/v1\/share\/[^/]+\/(?:assets|stills)\/[^/]+$/,
];
const CALLBACK_ROUTE = '/api/v1/integrations/search-console/callback';
const STATIC_ROUTES =
  /^\/(?:_next|vendor|brand|fonts|stills|studio)\/|^\/(?:favicon\.ico|icon\.svg|apple-icon\.png|robots\.txt|sitemap\.xml)$/;
/** Files of /public that get another name when their content changes. Next would let browsers ask for them each time */
const HASHED_FILE = /^\/(?:fonts|stills)\/.+-[0-9a-f]{10,}\.(?:woff2|webp|jpg)$/;
/** Pictures of the public pages for links to them. Other sites show them from here */
const SHARED_FILE = /^\/stills\/share\/[^/]+$/;
/** Pages whose URL carries a one-time or sharing token. The address must not reach another site as the referrer */
const TOKEN_PAGES = /^\/(?:share|invite|reset-password|verify-email|notifications)(?:\/|$)/;

/**
 * Pages under /app link to each other with client-side navigation, and a document keeps the policy it was loaded
 * with. All of them therefore need the policy of the studio. Links from a `page` route to a `scene` route must load
 * a new document (plain `<a>`), otherwise the 3D scene would run under a policy that forbids it
 * (security-headers.test.ts checks this).
 */
const SCENE_ROUTES = /^\/$|^\/(?:app|preview|share|templates|try)(?:\/|$)/;
const NO_SCENE_ROUTES = /^\/app\/account(?:\/|$)/;

function decoded(pathname: string): string {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

export function routeClass(rawPathname: string): RouteClass {
  const pathname = decoded(rawPathname);
  if (pathname === '/api' || pathname.startsWith('/api/')) {
    if (FILE_ROUTES.some((r) => r.test(pathname))) return 'file';
    return pathname === CALLBACK_ROUTE ? 'callback' : 'api';
  }
  if (STATIC_ROUTES.test(pathname)) return 'static';
  if (SCENE_ROUTES.test(pathname) && !NO_SCENE_ROUTES.test(pathname)) return 'scene';
  return 'page';
}

export interface SecurityHeaderOptions {
  /** The app is served over HTTPS (APP_BASE_URL) */
  https: boolean;
  /** report-only: pages report violations without blocking them (for the first rollout) */
  cspMode: 'enforce' | 'report-only';
  hstsMaxAge: number;
  hstsPreload: boolean;
  /** `next dev`: React and the bundler need eval, inline styles and a WebSocket */
  dev: boolean;
}

export const DEFAULT_HSTS_MAX_AGE = 31_536_000;

/** config.ts validates the same variables at start-up; an unusable value falls back to the strict default here */
export function securityOptionsFromEnv(
  env: Record<string, string | undefined>,
): SecurityHeaderOptions {
  const maxAge = Number(env.HSTS_MAX_AGE ?? '');
  return {
    https: (env.APP_BASE_URL ?? '').startsWith('https://'),
    cspMode: env.CSP_MODE === 'report-only' ? 'report-only' : 'enforce',
    hstsMaxAge:
      env.HSTS_MAX_AGE && Number.isInteger(maxAge) && maxAge >= 0 ? maxAge : DEFAULT_HSTS_MAX_AGE,
    hstsPreload: env.HSTS_PRELOAD === 'true' || env.HSTS_PRELOAD === '1',
    dev: env.NODE_ENV === 'development',
  };
}

const policy = (directives: [string, ...string[]][]) =>
  directives.map(([name, ...sources]) => [name, ...sources].join(' ')).join('; ');

/**
 * Policy of the HTML pages.
 *
 * Scripts: only the scripts of this response (nonce) and what they load ('strict-dynamic'). 'self' is the fallback
 * for browsers without 'strict-dynamic'.
 *
 * Styles: React writes `style={{…}}` of server-rendered markup as style attributes, which cannot carry a nonce, so
 * attributes are allowed and `<style>` elements are not. The plain style-src is the fallback for browsers that do not
 * know the -elem/-attr directives (Safari before 15.4, Firefox before 108); it must not contain a nonce, because a
 * nonce switches 'unsafe-inline' off.
 *
 * Images, uploads and 3D models come from this host (the API reads the storage), and Stripe is opened as a page of
 * its own, not by a form or a frame. No storage or Stripe origin is therefore needed.
 *
 * 3D scenes: three.js runs the Draco and Basis decoders (WebAssembly) in workers created from blob: URLs, and reads
 * textures inside a GLB file through blob: and data: URLs.
 */
export function pageCsp(o: { nonce: string; scene: boolean; dev?: boolean }): string {
  const only = (on: boolean | undefined, ...sources: string[]) => (on ? sources : []);
  return policy([
    ['default-src', "'self'"],
    [
      'script-src',
      "'self'",
      `'nonce-${o.nonce}'`,
      "'strict-dynamic'",
      ...only(o.scene, "'wasm-unsafe-eval'"),
      ...only(o.dev, "'unsafe-eval'"),
    ],
    ['style-src', "'self'", "'unsafe-inline'"],
    ['style-src-elem', "'self'", ...(o.dev ? ["'unsafe-inline'"] : [`'nonce-${o.nonce}'`])],
    ['style-src-attr', "'unsafe-inline'"],
    ['img-src', "'self'", ...only(o.scene, 'blob:', 'data:')],
    ['font-src', "'self'"],
    ['connect-src', "'self'", ...only(o.scene, 'blob:', 'data:'), ...only(o.dev, 'ws:', 'wss:')],
    ['worker-src', ...(o.scene ? ['blob:'] : ["'none'"])],
    ['frame-src', "'none'"],
    ['object-src', "'none'"],
    ['base-uri', "'self'"],
    ['form-action', "'self'"],
    ['frame-ancestors', "'none'"],
    ['report-uri', CSP_REPORT_PATH],
  ]);
}

/** JSON and downloads never load anything and are never framed */
export const API_CSP =
  "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** Uploaded files opened in a tab: no scripts, no access to the app's origin (an SVG can contain markup) */
export const UPLOADED_FILE_CSP =
  "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox";

/** The callback answers with a few lines of HTML that use style attributes */
export const CALLBACK_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** Nothing in the product uses these features. Listed one by one, because there is no "deny everything" value */
export const PERMISSIONS_POLICY = [
  'accelerometer',
  'autoplay',
  'browsing-topics',
  'camera',
  'display-capture',
  'encrypted-media',
  'geolocation',
  'gyroscope',
  'hid',
  'magnetometer',
  'microphone',
  'midi',
  'payment',
  'publickey-credentials-create',
  'publickey-credentials-get',
  'screen-wake-lock',
  'serial',
  'usb',
  'xr-spatial-tracking',
]
  .map((f) => `${f}=()`)
  .join(', ');

/** Browsers accept a preload request only with includeSubDomains and at least one year */
export function hstsValue(o: Pick<SecurityHeaderOptions, 'hstsMaxAge' | 'hstsPreload'>): string {
  return o.hstsPreload
    ? `max-age=${Math.max(o.hstsMaxAge, DEFAULT_HSTS_MAX_AGE)}; includeSubDomains; preload`
    : `max-age=${o.hstsMaxAge}`;
}

export const NO_STORE = 'private, no-cache, no-store, max-age=0, must-revalidate';
/** Pages without anything personal stay in the browser, so that going back shows them at once, as they were left */
export const KEEP_FOR_WAY_BACK = 'private, no-cache';

/** A new value for every response (128 random bits) */
export function newNonce(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
}

export interface AppHeaders {
  /** Headers to put on the request: Next reads the nonce for its own scripts from the policy in the request */
  request: Record<string, string>;
  response: Record<string, string>;
}

/** The headers of one request to the app host */
export function appSecurityHeaders(
  pathname: string,
  o: SecurityHeaderOptions,
  input: { forwardedProto?: string | null; nonce?: string } = {},
): AppHeaders {
  const cls = routeClass(pathname);
  const proto = input.forwardedProto?.split(',')[0]?.trim().toLowerCase();
  const response: Record<string, string> = {
    'x-content-type-options': 'nosniff',
    'referrer-policy': TOKEN_PAGES.test(decoded(pathname))
      ? 'no-referrer'
      : 'strict-origin-when-cross-origin',
    'cross-origin-resource-policy': 'same-origin',
    // Must not be sent over plain HTTP (RFC 6797, 7.2)
    ...(o.https && proto !== 'http' ? { 'strict-transport-security': hstsValue(o) } : {}),
  };
  const request: Record<string, string> = {};
  switch (cls) {
    case 'page':
    case 'scene': {
      const csp = pageCsp({
        nonce: input.nonce ?? newNonce(),
        scene: cls === 'scene',
        dev: o.dev,
      });
      const name =
        o.cspMode === 'report-only'
          ? 'content-security-policy-report-only'
          : 'content-security-policy';
      request[name] = csp;
      response[name] = csp;
      response['permissions-policy'] = PERMISSIONS_POLICY;
      response['cross-origin-opener-policy'] = 'same-origin';
      // Also protects against framing while the policy above only reports
      response['x-frame-options'] = 'DENY';
      response['cache-control'] = isImpersonal(pathname) ? KEEP_FOR_WAY_BACK : NO_STORE;
      break;
    }
    case 'api':
      response['content-security-policy'] = API_CSP;
      response['cache-control'] = 'no-store';
      break;
    case 'callback':
      response['content-security-policy'] = CALLBACK_CSP;
      response['cache-control'] = 'no-store';
      break;
    case 'file':
      response['content-security-policy'] = UPLOADED_FILE_CSP;
      break;
    case 'static':
      if (HASHED_FILE.test(pathname))
        response['cache-control'] = 'public, max-age=31536000, immutable';
      if (SHARED_FILE.test(pathname)) response['cross-origin-resource-policy'] = 'cross-origin';
      break;
  }
  return { request, response };
}
