import { hasForbiddenKey } from '@mirai/site-schema';
import { cookies, headers } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { ZodError } from 'zod';
import { isUiLocale, negotiateUiLocale, UI_LOCALE_COOKIE, type UiLocale } from '@/i18n/locales';
import { consumeRateLimit } from './auth/rate-limit';
import type { Permission } from './authz';
import { getConfig } from './config';
import { getDb } from './db/client';
import { isDatabaseUnavailable } from './db/errors';
import type { User } from './db/schema';
import { AppError, badRequest, forbidden, tooManyRequests, unauthorized } from './errors';
import { log } from './log';
import { localizeError } from './i18n-errors';
import { getSessionUser, SESSION_TTL_DAYS } from './services/accounts';
import { resolveOrgContext, type OrgContext } from './services/context';

export const SESSION_COOKIE = 'mirai_session';

export async function setSessionCookie(token: string, expiresAt: Date): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: getConfig().APP_BASE_URL.startsWith('https://'),
    path: '/',
    expires: expiresAt,
    maxAge: SESSION_TTL_DAYS * 24 * 3600,
  });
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

export async function clearSessionCookie(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}

export async function sessionToken(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value;
}

/** ログイン中の利用者（いなければ null）。画面・API の両方で使う。 */
export async function currentUser(): Promise<User | null> {
  // cookies() を先に読む（ビルド時の静的生成を避け、DB設定より前に動的な画面と判定させる）
  const token = await sessionToken();
  const s = await getSessionUser(getDb(), token);
  return s?.user ?? null;
}

export async function requireUser(): Promise<User> {
  const user = await currentUser();
  if (!user) throw unauthorized();
  return user;
}

export async function requireOrg(
  orgId: string,
  permission: Permission,
): Promise<OrgContext & { user: User }> {
  const user = await requireUser();
  const ctx = await resolveOrgContext(getDb(), user.id, orgId, permission);
  return { ...ctx, user };
}

/** 回数制限用の利用者IP。読むヘッダーは CLIENT_IP_HEADER で指定する（利用者が偽装できる左端の値は使わない）。 */
export async function clientIp(): Promise<string> {
  const h = await headers();
  return clientIpFrom(h, getConfig().CLIENT_IP_HEADER);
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

export async function readJson(req: NextRequest): Promise<unknown> {
  const text = await req.text();
  if (!text) return {};
  if (text.length > 2_000_000) throw new AppError(413, 'too_large', 'リクエストが大きすぎます');
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw badRequest('JSON の形式が正しくありません');
  }
  // プロトタイプの名前（__proto__ など）は、どの API でも受け付けない（検証で黙って捨てられ、受け付けたように見えるため）
  if (hasForbiddenKey(value))
    throw badRequest('使えない名前（__proto__・constructor・prototype）を含むため受け付けません');
  return value;
}

export function errorResponse(err: unknown, locale: UiLocale = 'ja'): NextResponse {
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
          message: localizeError(
            locale,
            'validation',
            err.issues[0]?.message ?? '入力内容を確認してください',
          ),
          details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      },
      { status: 400 },
    );
  }
  if (isDatabaseUnavailable(err)) {
    // Already logged by the pool. The step that failed was never sent to the database
    return NextResponse.json(
      {
        error: {
          code: 'unavailable',
          message: localizeError(
            locale,
            'internal',
            'ただいまサーバーに接続できません。少し待ってから、もう一度お試しください',
          ),
          details: null,
        },
      },
      { status: 503, headers: { 'retry-after': '5' } },
    );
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

/** API ルートの共通処理（CSRF 検査・エラー変換・JSON 応答・キャッシュ無効化）。 */
export function api<P extends Params = Params>(handler: Handler<P>) {
  return async (req: NextRequest, ctx: { params: Promise<P> }) => {
    try {
      checkOrigin(req);
      const result = await handler(req, ctx?.params ? await ctx.params : ({} as P));
      if (result instanceof Response) return result;
      return NextResponse.json(result ?? { ok: true }, {
        headers: { 'cache-control': 'no-store' },
      });
    } catch (err) {
      return errorResponse(err, await requestUiLocale(req));
    }
  };
}

/** API の応答の文言に使う言語（管理画面の表示言語の Cookie → ブラウザの言語） */
export async function requestUiLocale(req: Pick<NextRequest, 'cookies' | 'headers'>) {
  const c = req.cookies.get(UI_LOCALE_COOKIE)?.value;
  return isUiLocale(c) ? c : negotiateUiLocale(req.headers.get('accept-language'));
}
