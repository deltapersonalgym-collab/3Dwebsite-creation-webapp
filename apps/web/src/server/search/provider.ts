/**
 * 検索データの取得元（Google Search Console）。google は OAuth 2.0（認可コード、オフライン）で
 * 読み取り専用の権限（webmasters.readonly）を得て Search Analytics API を呼ぶ。
 * simulated は開発・試験用の模擬で、外部に接続せず決まったデータを返す（実績として表示しない）。
 */
import { createHash, randomBytes } from 'node:crypto';
import { getConfig, searchConsoleDriver } from '../config';

export const SEARCH_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';

export interface SearchProperty {
  siteUrl: string;
  permissionLevel: string;
}
export interface SearchRow {
  /** YYYY-MM-DD */
  date: string;
  key: string;
  clicks: number;
  impressions: number;
  /** 平均掲載順位 */
  position: number;
}
/** 模擬データを作るときの手掛かり（google は使わない） */
export interface SearchContext {
  hosts: string[];
  pages: { path: string; title: string }[];
}
export type SearchDimension = 'page' | 'query';

export class SearchProviderError extends Error {
  constructor(
    message: string,
    /** search_auth（認可の取り消し・期限切れ）・search_forbidden・search_http・search_network */
    public readonly code: string,
    public readonly retryable: boolean,
  ) {
    super(message);
  }
}

export interface SearchProvider {
  name: 'google' | 'simulated';
  simulated: boolean;
  authorizeUrl(state: string, redirectUri: string): string;
  exchangeCode(code: string, redirectUri: string): Promise<{ refreshToken: string }>;
  listProperties(refreshToken: string, ctx: SearchContext): Promise<SearchProperty[]>;
  query(
    refreshToken: string,
    property: string,
    range: { startDate: string; endDate: string },
    dimension: SearchDimension,
    ctx: SearchContext,
  ): Promise<SearchRow[]>;
  revoke(refreshToken: string): Promise<void>;
}

/** URL のパス（プロパティの URL を外したもの）。解釈できなければ null */
export function pathOfPage(url: string): string | null {
  try {
    const u = new URL(url);
    return decodeURIComponent(u.pathname) || '/';
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Google
// ---------------------------------------------------------------------------
const TIMEOUT_MS = 15_000;
const ROW_LIMIT = 25_000;
const MAX_PAGES = 4;

async function call(url: string, init: RequestInit): Promise<{ status: number; json: unknown }> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    throw new SearchProviderError(
      `Google に接続できませんでした（${err instanceof Error ? err.message : String(err)}）`,
      'search_network',
      true,
    );
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

function httpError(status: number, json: unknown, what: string): SearchProviderError {
  const body = (json ?? {}) as { error?: unknown; error_description?: string };
  const err =
    typeof body.error === 'object' && body.error
      ? (body.error as { message?: string; status?: string })
      : null;
  const detail =
    err?.message ?? body.error_description ?? (typeof body.error === 'string' ? body.error : '');
  if (status === 400 && body.error === 'invalid_grant')
    return new SearchProviderError(
      'Google の認可が取り消されたか期限切れです。接続し直してください',
      'search_auth',
      false,
    );
  if (status === 401)
    return new SearchProviderError(
      'Google の認可が無効です。接続し直してください',
      'search_auth',
      false,
    );
  if (status === 403)
    return new SearchProviderError(
      `このプロパティを読む権限がありません${detail ? `（${detail}）` : ''}`,
      'search_forbidden',
      false,
    );
  return new SearchProviderError(
    `${what}に失敗しました（${status}${detail ? `：${detail}` : ''}）`,
    'search_http',
    status >= 500 || status === 429,
  );
}

export function googleProvider(): SearchProvider {
  const c = getConfig();
  const clientId = c.GOOGLE_OAUTH_CLIENT_ID ?? '';
  const clientSecret = c.GOOGLE_OAUTH_CLIENT_SECRET ?? '';

  async function token(params: Record<string, string>) {
    const { status, json } = await call(c.GOOGLE_OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        ...params,
      }).toString(),
    });
    if (status !== 200) throw httpError(status, json, '認可');
    return json as { access_token?: string; refresh_token?: string; scope?: string };
  }

  async function accessToken(refreshToken: string): Promise<string> {
    const t = await token({ grant_type: 'refresh_token', refresh_token: refreshToken });
    if (!t.access_token)
      throw new SearchProviderError('Google から認可を得られませんでした', 'search_auth', false);
    return t.access_token;
  }

  return {
    name: 'google',
    simulated: false,
    authorizeUrl(state, redirectUri) {
      const u = new URL(c.GOOGLE_OAUTH_AUTH_URL);
      u.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: SEARCH_SCOPE,
        access_type: 'offline',
        // 更新用の鍵（refresh_token）を必ず受け取る
        prompt: 'consent',
        include_granted_scopes: 'true',
        state,
      }).toString();
      return u.toString();
    },
    async exchangeCode(code, redirectUri) {
      const t = await token({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
      if (!t.refresh_token)
        throw new SearchProviderError(
          'Google から更新用の鍵を受け取れませんでした。もう一度接続してください',
          'search_auth',
          false,
        );
      if (t.scope && !t.scope.split(' ').includes(SEARCH_SCOPE))
        throw new SearchProviderError(
          'Search Console の読み取りが許可されませんでした。許可して接続し直してください',
          'search_auth',
          false,
        );
      return { refreshToken: t.refresh_token };
    },
    async listProperties(refreshToken) {
      const at = await accessToken(refreshToken);
      const { status, json } = await call(`${c.GOOGLE_SEARCH_CONSOLE_API}/sites`, {
        headers: { authorization: `Bearer ${at}` },
      });
      if (status !== 200) throw httpError(status, json, 'プロパティの取得');
      const entries = ((json as { siteEntry?: SearchProperty[] } | null)?.siteEntry ?? []).filter(
        (e) => typeof e.siteUrl === 'string' && e.permissionLevel !== 'siteUnverifiedUser',
      );
      return entries.map((e) => ({ siteUrl: e.siteUrl, permissionLevel: e.permissionLevel }));
    },
    async query(refreshToken, property, range, dimension) {
      const at = await accessToken(refreshToken);
      const out: SearchRow[] = [];
      for (let page = 0; page < MAX_PAGES; page++) {
        const { status, json } = await call(
          `${c.GOOGLE_SEARCH_CONSOLE_API}/sites/${encodeURIComponent(property)}/searchAnalytics/query`,
          {
            method: 'POST',
            headers: { authorization: `Bearer ${at}`, 'content-type': 'application/json' },
            body: JSON.stringify({
              startDate: range.startDate,
              endDate: range.endDate,
              dimensions: ['date', dimension],
              rowLimit: ROW_LIMIT,
              startRow: page * ROW_LIMIT,
            }),
          },
        );
        if (status !== 200) throw httpError(status, json, '検索データの取得');
        const rows =
          (
            json as {
              rows?: { keys: string[]; clicks: number; impressions: number; position: number }[];
            } | null
          )?.rows ?? [];
        for (const r of rows) {
          const [date, raw] = r.keys;
          if (!date || raw === undefined) continue;
          const key = dimension === 'page' ? pathOfPage(raw) : raw;
          if (key === null) continue;
          out.push({
            date,
            key,
            clicks: Math.round(r.clicks),
            impressions: Math.round(r.impressions),
            position: r.position,
          });
        }
        if (rows.length < ROW_LIMIT) break;
      }
      return out;
    },
    async revoke(refreshToken) {
      await call(`${c.GOOGLE_OAUTH_REVOKE_URL}?token=${encodeURIComponent(refreshToken)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
      }).catch(() => undefined);
    },
  };
}

// ---------------------------------------------------------------------------
// 模擬（開発・試験）
// ---------------------------------------------------------------------------
/** 0〜1 の決まった値（同じ入力なら同じ） */
function unit(s: string): number {
  return createHash('sha256').update(s).digest().readUInt32BE(0) / 0xffffffff;
}

function* days(start: string, end: string) {
  const d = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);
  while (d <= last) {
    yield d.toISOString().slice(0, 10);
    d.setUTCDate(d.getUTCDate() + 1);
  }
}

export function simulatedProvider(): SearchProvider {
  return {
    name: 'simulated',
    simulated: true,
    authorizeUrl(state, redirectUri) {
      // 外部に出ず、そのまま戻り先へ（同意したものとして扱う）
      const u = new URL(redirectUri);
      u.search = new URLSearchParams({
        code: `simulated-${randomBytes(8).toString('hex')}`,
        state,
      }).toString();
      return u.toString();
    },
    async exchangeCode(code) {
      if (!code.startsWith('simulated-'))
        throw new SearchProviderError('認可コードが不正です', 'search_auth', false);
      return { refreshToken: `simulated-refresh-${randomBytes(8).toString('hex')}` };
    },
    async listProperties(refreshToken, ctx) {
      if (refreshToken.includes('revoked'))
        throw new SearchProviderError(
          'Google の認可が無効です。接続し直してください',
          'search_auth',
          false,
        );
      return [
        ...ctx.hosts.flatMap((h) => [
          { siteUrl: `sc-domain:${h}`, permissionLevel: 'siteOwner' },
          { siteUrl: `https://${h}/`, permissionLevel: 'siteFullUser' },
        ]),
        { siteUrl: 'sc-domain:unrelated.example', permissionLevel: 'siteRestrictedUser' },
      ];
    },
    async query(refreshToken, property, range, dimension, ctx) {
      if (refreshToken.includes('revoked'))
        throw new SearchProviderError(
          'Google の認可が無効です。接続し直してください',
          'search_auth',
          false,
        );
      const out: SearchRow[] = [];
      const keys =
        dimension === 'page'
          ? ctx.pages.map((p, i) => ({
              key: p.path,
              weight: i === 0 ? 1 : 0.6,
              ctr: i === 1 ? 0.005 : 0.06,
            }))
          : ctx.pages.slice(0, 5).flatMap((p) => [
              { key: p.title, weight: 0.5, ctr: 0.05 },
              { key: `${p.title} 価格`, weight: 0.3, ctr: 0.02 },
            ]);
      for (const date of days(range.startDate, range.endDate)) {
        for (const k of keys) {
          const impressions = Math.round(
            k.weight * (20 + unit(`${property}:${k.key}:${date}`) * 40),
          );
          if (impressions === 0) continue;
          out.push({
            date,
            key: k.key,
            impressions,
            clicks: Math.round(impressions * k.ctr),
            position: 3 + unit(`pos:${k.key}`) * 8,
          });
        }
      }
      return out;
    },
    async revoke() {},
  };
}

let override: SearchProvider | null = null;
/** 試験用：取得元を差し替える */
export function setSearchProviderForTests(p: SearchProvider | null) {
  override = p;
}

/** 設定に従う取得元（none なら null） */
export function getSearchProvider(): SearchProvider | null {
  if (override) return override;
  const driver = searchConsoleDriver();
  if (driver === 'google') return googleProvider();
  if (driver === 'simulated') return simulatedProvider();
  return null;
}
