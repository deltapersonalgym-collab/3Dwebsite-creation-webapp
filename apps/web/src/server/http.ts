import { hasForbiddenKey } from '@mirai/site-schema';
import { cookies, headers } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { ZodError } from 'zod';
import { isUiLocale, negotiateUiLocale, UI_LOCALE_COOKIE, type UiLocale } from '@/i18n/locales';
import { PAGE_LOCALE_HEADER } from '@/lib/public-pages';
import { DEVICE_COOKIE_DAYS, rememberDevice } from './auth/known-device';
import { consumeRateLimit } from './auth/rate-limit';
import type { Permission } from './authz';
import { isCutOff, readTextLimited } from './body-limit';
import { getConfig } from './config';
import { getDb } from './db/client';
import { isDatabaseUnavailable } from './db/errors';
import { isOrgGone, isWrongValue } from './db/query-error';
import { AppError, badRequest, forbidden, notFound, tooManyRequests, unauthorized } from './errors';
import { log } from './log';
import { localizeError, validationText } from './i18n-errors';
import { visitorNetwork } from './net/public-request';
import { hostRulesFromEnv, isAppHost, normalizeHost } from './publish/hosts';
import { appSecurityHeaders, securityOptionsFromEnv } from './security-headers';
import { openOrg, type OrgContext } from './services/context';
import {
  getSessionUser,
  revokeSession,
  type LoggedInUser,
  type NewSession,
} from './services/sessions';
import type { Actor } from './services/two-factor';

const isHttps = () => getConfig().APP_BASE_URL.startsWith('https://');

const AUTH_COOKIES = {
  /** The login. `lax`, so that links in mails open the page and not the login form */
  session: { name: 'vx_session', sameSite: 'lax' },
  /** The password was right, the second factor is missing (services/login.ts) */
  challenge: { name: 'vx_login', sameSite: 'strict' },
  /** This browser has logged in before (auth/known-device.ts) */
  device: { name: 'vx_device', sameSite: 'strict' },
} as const;
export type AuthCookie = keyof typeof AUTH_COOKIES;

/**
 * Over https the names start with `__Host-`. The browser then takes the cookie only from this exact host, so a site on
 * a neighbouring domain cannot plant one of its own.
 */
export function authCookie(which: AuthCookie, value: string, expiresAt: Date, https = isHttps()) {
  const { name, sameSite } = AUTH_COOKIES[which];
  return {
    name: https ? `__Host-${name}` : name,
    value,
    httpOnly: true,
    sameSite,
    secure: https,
    path: '/',
    expires: expiresAt,
    maxAge: Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000)),
  };
}

async function setAuthCookie(which: AuthCookie, value: string, expiresAt: Date): Promise<void> {
  (await cookies()).set(authCookie(which, value, expiresAt));
}

/** With the same attributes as when it was set: a browser ignores a deletion that breaks the rules of `__Host-` */
async function clearAuthCookie(which: AuthCookie): Promise<void> {
  await setAuthCookie(which, '', new Date(0));
}

export async function readAuthCookie(which: AuthCookie): Promise<string | undefined> {
  // cookies() を先に読む（ビルド時の静的生成を避け、DB設定より前に動的な画面と判定させる）
  const all = await cookies();
  return all.get(authCookie(which, '', new Date(0)).name)?.value;
}

export const setSessionCookie = (s: NewSession) => setAuthCookie('session', s.token, s.expiresAt);
export const clearSessionCookie = () => clearAuthCookie('session');
export const setChallengeCookie = (c: { token: string; expiresAt: Date }) =>
  setAuthCookie('challenge', c.token, c.expiresAt);

/** A new login in this browser. One that was there before ends: its token must not live on */
export async function startLogin(session: NewSession, email: string): Promise<void> {
  const before = await readAuthCookie('session');
  if (before) await revokeSession(getDb(), before);
  await setSessionCookie(session);
  await clearAuthCookie('challenge');
  await rememberBrowser(email);
}

/** From now on this browser has its own budget of wrong passwords for the account */
export async function rememberBrowser(email: string): Promise<void> {
  await setAuthCookie(
    'device',
    rememberDevice(await readAuthCookie('device'), email),
    new Date(Date.now() + DEVICE_COOKIE_DAYS * 86_400_000),
  );
}

/** 管理画面の表示言語（手動で選んだ値）。JavaScript からも読み書きするため httpOnly にしない */
export async function setUiLocaleCookie(locale: UiLocale): Promise<void> {
  (await cookies()).set(UI_LOCALE_COOKIE, locale, {
    sameSite: 'lax',
    secure: getConfig().APP_BASE_URL.startsWith('https://'),
    path: '/',
    maxAge: 400 * 24 * 3600,
  });
}

export interface CurrentLogin {
  user: LoggedInUser;
  sessionId: string;
}

export async function currentLogin(): Promise<CurrentLogin | null> {
  const token = await readAuthCookie('session');
  return getSessionUser(getDb(), token);
}

/** ログイン中の利用者（いなければ null）。画面・API の両方で使う。 */
export async function currentUser(): Promise<LoggedInUser | null> {
  return (await currentLogin())?.user ?? null;
}

export async function requireLogin(): Promise<CurrentLogin> {
  const login = await currentLogin();
  if (!login) throw unauthorized();
  return login;
}

export async function requireUser(): Promise<LoggedInUser> {
  return (await requireLogin()).user;
}

/** For services that write to the user by mail: in their language, or in that of the page */
export async function actorOf(req: NextRequest, user: LoggedInUser): Promise<Actor> {
  return { user, locale: await requestUiLocale(req) };
}

export async function requireOrg(
  orgId: string,
  permission: Permission,
): Promise<OrgContext & { user: LoggedInUser }> {
  const user = await requireUser();
  const ctx = await openOrg(getDb(), user.id, orgId, permission);
  return { ...ctx, user };
}

/** 回数制限用の利用者IP（IPv6 は /64 の単位）。読むヘッダーは CLIENT_IP_HEADER で指定する（利用者が偽装できる左端の値は使わない）。 */
export async function clientIp(): Promise<string> {
  const h = await headers();
  return visitorNetwork(clientIpFrom(h, getConfig().CLIENT_IP_HEADER));
}

export function clientIpFrom(h: Pick<Headers, 'get'>, headerName: string): string {
  const raw = h.get(headerName);
  if (!raw) return 'unknown';
  const parts = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return (headerName === 'x-forwarded-for' ? parts.at(-1) : parts[0]) ?? 'unknown';
}

export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<void> {
  const r = await consumeRateLimit(getDb(), key, limit, windowSeconds);
  if (!r.allowed) throw tooManyRequests(r.retryAfterSeconds);
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * CSRF 対策：変更系リクエストは同一オリジンからのものだけ受け付ける。
 * ブラウザは変更系の fetch/フォーム送信に Origin を付ける。Origin がない場合は
 * JSON 本文（単純リクエストでは送れない）に限り、非ブラウザのクライアントとして受け付ける。
 */
export function checkOrigin(req: NextRequest): void {
  if (!MUTATING.has(req.method)) return;
  const origin = req.headers.get('origin');
  if (!origin) {
    if ((req.headers.get('content-type') ?? '').startsWith('application/json')) return;
    throw forbidden('リクエスト元を確認できません');
  }
  const allowed = new Set([new URL(getConfig().APP_BASE_URL).origin]);
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  if (host) {
    const proto = req.headers.get('x-forwarded-proto') ?? req.nextUrl.protocol.replace(':', '');
    allowed.add(`${proto}://${host}`);
  }
  if (!allowed.has(origin)) throw forbidden('別のサイトからのリクエストは受け付けません');
}

const MAX_JSON_CHARS = 2_000_000;

export async function readJson(req: NextRequest): Promise<unknown> {
  // A UTF-16 unit takes at most three bytes in UTF-8, so this never refuses what the next check would allow
  const text = await readTextLimited(req, MAX_JSON_CHARS * 3);
  if (!text) return {};
  if (text.length > MAX_JSON_CHARS)
    throw new AppError(413, 'too_large', 'リクエストが大きすぎます');
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw badRequest('JSONの形式が正しくありません');
  }
  // プロトタイプの名前（__proto__ など）は、どの API でも受け付けない（検証で黙って捨てられ、受け付けたように見えるため）
  if (hasForbiddenKey(value))
    throw badRequest('使えない名前（__proto__・constructor・prototype）を含むため受け付けません');
  return value;
}

/** Error answers depend on who asks, so they are never stored either */
export function errorResponse(err: unknown, locale: UiLocale = 'ja'): NextResponse {
  const res = errorBody(err, locale);
  res.headers.set('cache-control', 'no-store');
  return res;
}

function errorBody(err: unknown, locale: UiLocale): NextResponse {
  if (err instanceof AppError) {
    const res = NextResponse.json(
      {
        error: {
          code: err.code,
          message: localizeError(locale, err.code, err.message, err.details),
          details: err.details ?? null,
        },
      },
      { status: err.status },
    );
    if (err.status === 429) {
      const retry = (err.details as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds;
      if (retry) res.headers.set('retry-after', String(retry));
    }
    return res;
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: {
          code: 'validation',
          message: validationText(locale, err.issues),
          details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      },
      { status: 400 },
    );
  }
  if (isWrongValue(err)) {
    log.warn('value refused by the database', { err });
    return errorBody(
      badRequest('保存できない文字が含まれているか、IDや数値の形式が正しくありません'),
      locale,
    );
  }
  if (isOrgGone(err)) return errorBody(notFound('組織'), locale);
  if (isDatabaseUnavailable(err)) {
    // Already logged by the pool. The step that failed was never sent to the database
    return NextResponse.json(
      {
        error: {
          code: 'unavailable',
          message: localizeError(
            locale,
            'unavailable',
            'ただいまサーバーに接続できません。少し待ってから、もう一度お試しください',
          ),
          details: null,
        },
      },
      { status: 503, headers: { 'retry-after': '5' } },
    );
  }
  if (isCutOff(err)) {
    log.info('request cut off');
    return NextResponse.json({ error: { code: 'cut_off', details: null } }, { status: 499 });
  }
  log.error('unhandled api error', { err });
  return NextResponse.json(
    {
      error: {
        code: 'internal',
        message: localizeError(
          locale,
          'internal',
          'サーバーでエラーが発生しました。時間をおいて再試行してください',
        ),
        details: null,
      },
    },
    { status: 500 },
  );
}

type Params = Record<string, string>;
type Handler<P extends Params> = (req: NextRequest, params: P) => Promise<unknown>;

/**
 * proxy.ts sets the same headers and keeps the published sites away from the API, but it does not see the upload
 * routes (`config.matcher` there). Repeating both here also keeps a route safe if the matcher ever changes.
 */
function withSecurityHeaders<R extends Response>(req: NextRequest, res: R): R {
  const { response } = appSecurityHeaders(
    new URL(req.url).pathname,
    securityOptionsFromEnv(process.env),
    { forwardedProto: req.headers.get('x-forwarded-proto') },
  );
  for (const [k, v] of Object.entries(response)) if (!res.headers.has(k)) res.headers.set(k, v);
  return res;
}

function assertAppHost(req: NextRequest): void {
  const host = normalizeHost(req.headers.get('host'));
  if (!isAppHost(host, hostRulesFromEnv(process.env))) throw notFound('ページ');
}

/** API ルートの共通処理（ホスト名・CSRF の検査・エラー変換・JSON 応答・キャッシュ無効化・安全のためのヘッダー）。 */
export function api<P extends Params = Params>(handler: Handler<P>) {
  return async (req: NextRequest, ctx: { params: Promise<P> }) => {
    try {
      assertAppHost(req);
      checkOrigin(req);
      const result = await handler(req, ctx?.params ? await ctx.params : ({} as P));
      return withSecurityHeaders(
        req,
        result instanceof Response
          ? result
          : NextResponse.json(result ?? { ok: true }, { headers: { 'cache-control': 'no-store' } }),
      );
    } catch (err) {
      return withSecurityHeaders(req, errorResponse(err, await requestUiLocale(req)));
    }
  };
}

/** API の応答の文言に使う言語（要求を送ったページの言語 → 管理画面の表示言語の Cookie → ブラウザの言語） */
export async function requestUiLocale(req: Pick<NextRequest, 'cookies' | 'headers'>) {
  const page = req.headers.get(PAGE_LOCALE_HEADER);
  if (isUiLocale(page)) return page;
  const c = req.cookies.get(UI_LOCALE_COOKIE)?.value;
  return isUiLocale(c) ? c : negotiateUiLocale(req.headers.get('accept-language'));
}
