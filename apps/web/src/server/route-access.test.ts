import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Who may open what. Every API handler and every page checks the caller with one of the shared functions below, which
 * also ask operators and members for the second factor where it is required. A new route without the check of its area
 * fails here until it gets one, or is added to the public ones together with the reason why that is safe.
 */
const API_CHECKS: [RegExp, RegExp][] = [
  [/^\/api\/v1\/ops\//, /\brequireOperator\(/],
  [/^\/api\/v1\/orgs\/\[orgId\]/, /\brequireOrg\(/],
  [/^\/api\/v1\/share\/\[token\]\/(?:assets|stills)\//, /\bshareViewer\(/],
  [/^\/api\/ext\//, /\bauthenticateExtension\(/],
  [/^\/api\//, /\brequire(?:User|Login|Org|Operator)\(/],
];
const PUBLIC_API: Record<string, string> = {
  'POST /api/csp-report': 'browsers send reports without a login; limited, and only logged',
  'GET /api/health': 'for the monitoring; answers with states, not with data',
  'GET /api/health/live': 'for the load balancer; says that this process answers',
  'GET /api/internal/tls/ask': 'the TLS proxy shows its own token; yes or no for a host',
  'POST /api/ext/v1/token': 'this is where an extension proves its secret',
  'POST /api/v1/auth/signup': 'before the login',
  'POST /api/v1/auth/login': 'before the login',
  'POST /api/v1/auth/login/second-factor': 'before the login; needs the cookie of the first step',
  'POST /api/v1/auth/logout': 'ends only the session of its own cookie',
  'POST /api/v1/auth/password-reset': 'before the login; the answer is always the same',
  'POST /api/v1/auth/password-reset/confirm': 'needs the token from the mail',
  'POST /api/v1/auth/verify-email': 'needs the token from the mail',
  'POST /api/v1/billing/stripe/webhook': 'checks the signature of Stripe',
  'POST /api/v1/notification-addresses': 'needs the signed link from the mail; limited per visitor',
  'GET /api/v1/integrations/search-console/callback': 'checks the signed state and its user',
  'POST /api/v1/sales/inquiries': 'an inquiry needs no account; limited per visitor and in total',
  'POST /api/v1/share/[token]/code':
    'needs the shared link; sends the code to invited addresses only',
  'POST /api/v1/share/[token]/verify': 'needs the shared link and the code from the mail',
  'PUT /api/v1/ui-locale': 'language of the own browser; saved for a user only with a login',
};

/** Handlers outside the API, where nobody is logged in. */
const PUBLIC_FILES: Record<string, string> = {
  '/fonts/[version]/[file]':
    'typefaces of the sites: a fixed list of files, the same for everybody',
  '/site-host/[host]/[[...path]]':
    'published sites for everybody; closed on the host of the app (proxy.ts)',
  '/studio/texts/[locale]': 'the words of the interface, the same for everybody',
};

const PAGE_CHECKS: [RegExp, RegExp][] = [
  [/^\/ops\b/, /\bpageOperator\(/],
  [/^\/(?:app|preview)\/\[orgSlug\]/, /\bpageOrg\(/],
  [/^\/share\//, /\bshareViewer\(/],
  [/^\//, /\bpage(?:User|Login)\(/],
];
const PUBLIC_PAGES: Record<string, string> = {
  '/': 'the front page of the product; asks only whether there is a login cookie',
  '/pricing': 'prices and limits of the plans, the same for everybody',
  '/templates/[key]': 'a built-in template with example texts',
  '/terms': 'the terms of service',
  '/privacy': 'the privacy policy',
  '/legal': 'who sells the product',
  '/login': 'before the login',
  '/signup': 'before the login',
  '/forgot-password': 'before the login',
  '/reset-password': 'needs the token from the mail',
  '/verify-email': 'needs the token from the mail',
  '/invite': 'needs the token from the mail',
  '/notifications': 'needs the signed link from the mail; opening it changes nothing',
  '/try': 'the studio without an account; the site stays in the browser of the visitor',
  '/enterprise':
    'what the plan includes and the form for an inquiry; fills in the own name with a login',
};

const app = path.resolve(import.meta.dirname, '../app');

/** The files of this name with their address: "(auth)/login/page.tsx" is "/login" */
const routes = (name: string) =>
  readdirSync(app, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && e.name === name)
    .map((e) => ({
      address: `/${path
        .relative(app, e.parentPath)
        .split(path.sep)
        .filter((s) => s && !s.startsWith('('))
        .join('/')}`,
      source: readFileSync(path.join(e.parentPath, e.name), 'utf8'),
    }));

const isChecked = (checks: [RegExp, RegExp][], address: string, source: string) =>
  checks.find(([area]) => area.test(address))![1].test(source);

describe('access checks of the routes', () => {
  it('every API handler checks the caller or is public for a reason', () => {
    const files = routes('route.ts').filter((r) => r.address.startsWith('/api/'));
    const handlers = files.flatMap(({ address, source }) =>
      source.split(/^(?=export )/m).flatMap((part) => {
        const method = /^export (?:const|async function|function) ([A-Z]+)\b/.exec(part)?.[1];
        return method ? [{ name: `${method} ${address}`, address, part }] : [];
      }),
    );
    // A handler written in another form would not be seen
    expect(new Set(handlers.map((h) => h.address)).size).toBe(files.length);
    const open = handlers
      .filter((h) => !isChecked(API_CHECKS, h.address, h.part))
      .map((h) => h.name);
    expect(open.sort()).toEqual(Object.keys(PUBLIC_API).sort());
  });

  it('no other handler exists without a reason to be public', () => {
    const files = routes('route.ts').filter((r) => !r.address.startsWith('/api/'));
    expect(files.map((r) => r.address).sort()).toEqual(Object.keys(PUBLIC_FILES).sort());
  });

  it('every page checks the visitor or is public for a reason', () => {
    const pages = routes('page.tsx');
    expect(pages.length).toBeGreaterThan(25);
    const open = pages
      .filter((p) => !isChecked(PAGE_CHECKS, p.address, p.source))
      .map((p) => p.address);
    expect(open.sort()).toEqual(Object.keys(PUBLIC_PAGES).sort());
  });
});
