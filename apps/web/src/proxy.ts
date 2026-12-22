import { NextResponse, type NextRequest } from 'next/server';
import {
  hostRulesFromEnv,
  isAppHost,
  normalizeHost,
  SITE_HOST_PREFIX,
} from './server/publish/hosts';
import { API_CSP, appSecurityHeaders, securityOptionsFromEnv } from './server/security-headers';

const rules = hostRulesFromEnv(process.env);
const security = securityOptionsFromEnv(process.env);

/**
 * Next copies the whole request body into memory when this function runs, cuts it at 10 MB without an error and does
 * so before anybody has logged in. The two routes that receive uploads (up to UPLOAD_MAX_BYTES) are therefore left
 * out. `api()` in server/http.ts repeats the host check and the headers for them.
 */
export const config = {
  matcher: ['/((?!api/v1/orgs/[^/]+/assets(?:/[^/]+/versions)?$).*)'],
};

/**
 * Paths that must not open on the app host: the internal path of the published sites (a customer's page must not get
 * the origin of the admin UI), and Next's image optimizer, which the product does not use and which would convert
 * images for anybody without a login.
 */
const isClosed = (pathname: string) =>
  pathname === SITE_HOST_PREFIX ||
  pathname.startsWith(`${SITE_HOST_PREFIX}/`) ||
  pathname === '/_next/image';

/** "/%zz" and the like are not URLs */
function isDecodable(pathname: string): boolean {
  try {
    decodeURIComponent(pathname);
    return true;
  } catch {
    return false;
  }
}

/**
 * ホスト名で振り分ける。管理画面のホスト名はそのまま、それ以外（サブドメイン・独自ドメイン）は
 * 公開版の配信（/site-host/<ホスト名>/...）へ書き換える。公開サイトのホスト名からは管理画面・API に届かない。
 */
export function proxy(request: NextRequest) {
  const host = normalizeHost(request.headers.get('host'));
  const { pathname, search } = request.nextUrl;
  // Only for the app host: its HSTS may cover all subdomains, which nobody may decide for a customer's domain
  const forApp = isAppHost(host, rules)
    ? appSecurityHeaders(pathname, security, {
        forwardedProto: request.headers.get('x-forwarded-proto'),
      })
    : null;
  // Next answers such a path with 500, on both kinds of hosts
  if (!isDecodable(pathname))
    return new NextResponse('Bad Request', {
      status: 400,
      headers: forApp?.response ?? {
        'x-content-type-options': 'nosniff',
        'content-security-policy': API_CSP,
        'cache-control': 'no-store',
      },
    });
  if (forApp) {
    if (isClosed(pathname)) {
      return new NextResponse('Not Found', { status: 404, headers: forApp.response });
    }
    // Next reads the nonce for its own scripts from the policy in the request. A value sent by the client is dropped
    const headers = new Headers(request.headers);
    headers.delete('content-security-policy');
    headers.delete('content-security-policy-report-only');
    for (const [k, v] of Object.entries(forApp.request)) headers.set(k, v);
    const res = NextResponse.next({ request: { headers } });
    for (const [k, v] of Object.entries(forApp.response)) res.headers.set(k, v);
    return res;
  }
  const dest = `${SITE_HOST_PREFIX}/${encodeURIComponent(host!)}${pathname === '/' ? '' : pathname}${search}`;
  // request.nextUrl は 127.0.0.1 を localhost に置き換えるため、元の request.url を基準にする。
  // 基準のオリジンがずれると Next は「外部への書き換え」と見なして自分自身へ中継してしまう
  return NextResponse.rewrite(new URL(dest, request.url));
}
