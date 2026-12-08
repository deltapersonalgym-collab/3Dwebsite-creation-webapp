/**
 * 拡張のサーバーからプラットフォームの API を呼ぶクライアント。
 * 拡張の id と秘密鍵、導入の id から短時間のアクセスの鍵を受け取り（期限前に自動で取り直す）、
 * 導入で許可された権限の範囲だけを読み書きする。
 */
import type { ExtensionPermission, SettingValues } from './manifest';
import type { FormField, PublishedPage } from './events';

export interface ClientOptions {
  /** プラットフォームの URL（例 https://app.example.jp） */
  baseUrl: string;
  extensionId: string;
  /** 登録時に表示された秘密鍵（mxs_…）。環境変数などの秘密の保存場所に置く */
  secret: string;
  installationId: string;
  /** 試験用に差し替える fetch */
  fetch?: typeof fetch;
}

export class ExtensionApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
  ) {
    super(message);
    this.name = 'ExtensionApiError';
  }
}

export interface InstallationInfo {
  installationId: string;
  siteId: string;
  extensionId: string;
  version: string;
  status: 'active' | 'disabled';
  permissions: ExtensionPermission[];
  /** 導入の設定。secret の項目もここでだけ受け取れる */
  settings: SettingValues;
}

export interface SiteInfo {
  id: string;
  name: string;
  /** 公開URL（未公開なら null） */
  url: string | null;
  publishedAt: string | null;
  pages: PublishedPage[];
}

export interface Fact {
  key: string;
  label: string;
  value: string;
  status: 'unverified' | 'verified' | 'rejected';
  updatedAt: string;
}

export interface FormSubmission {
  id: string;
  formId: string;
  formHeading: string;
  purpose: string;
  pagePath: string;
  fields: FormField[];
  submittedAt: string;
}

export interface AnalyticsRow {
  date: string;
  path: string;
  source: string;
  pageviews: number;
  entrances: number;
}

export class ExtensionClient {
  private token: { value: string; expiresAt: number } | null = null;
  private readonly fetchImpl: typeof fetch;
  private readonly base: string;

  constructor(private readonly opts: ClientOptions) {
    this.fetchImpl = opts.fetch ?? globalThis.fetch.bind(globalThis);
    this.base = opts.baseUrl.replace(/\/+$/, '');
  }

  private async parse<T>(res: Response): Promise<T> {
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (!res.ok) {
      const e = (body as { error?: { code?: string; message?: string } } | null)?.error;
      throw new ExtensionApiError(
        e?.message ?? `HTTP ${res.status}`,
        res.status,
        e?.code ?? 'http_error',
      );
    }
    return body as T;
  }

  /** アクセスの鍵（期限の1分前に取り直す） */
  async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt - 60_000 > Date.now()) return this.token.value;
    const basic = Buffer.from(`${this.opts.extensionId}:${this.opts.secret}`).toString('base64');
    const res = await this.fetchImpl(`${this.base}/api/ext/v1/token`, {
      method: 'POST',
      headers: { authorization: `Basic ${basic}`, 'content-type': 'application/json' },
      body: JSON.stringify({ installationId: this.opts.installationId }),
    });
    const r = await this.parse<{ accessToken: string; expiresAt: string }>(res);
    this.token = { value: r.accessToken, expiresAt: Date.parse(r.expiresAt) };
    return r.accessToken;
  }

  /** API を呼ぶ。アクセスの鍵が失効していれば1回だけ取り直す */
  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const token = await this.accessToken();
      const res = await this.fetchImpl(`${this.base}/api/ext/v1${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (res.status === 401 && attempt === 0) {
        this.token = null;
        continue;
      }
      return this.parse<T>(res);
    }
  }

  getInstallation(): Promise<InstallationInfo> {
    return this.request('GET', '/installation');
  }

  /** 権限 site.read */
  getSite(): Promise<SiteInfo> {
    return this.request('GET', '/site');
  }

  /** 権限 facts.read。確認済みの事業情報 */
  async listFacts(): Promise<Fact[]> {
    return (await this.request<{ facts: Fact[] }>('GET', '/facts')).facts;
  }

  /** 権限 facts.write。「未確認」として登録・更新する（担当者が確認するまで公開ページには使われない） */
  async putFact(key: string, input: { label: string; value: string }): Promise<Fact> {
    return (await this.request<{ fact: Fact }>('PUT', `/facts/${encodeURIComponent(key)}`, input))
      .fact;
  }

  /** 権限 forms.read。新しい順。since（ISO 日時）より後だけ */
  async listFormSubmissions(
    opts: { since?: string; limit?: number } = {},
  ): Promise<FormSubmission[]> {
    const q = new URLSearchParams();
    if (opts.since) q.set('since', opts.since);
    if (opts.limit) q.set('limit', String(opts.limit));
    const s = q.toString();
    return (
      await this.request<{ submissions: FormSubmission[] }>(
        'GET',
        `/form-submissions${s ? `?${s}` : ''}`,
      )
    ).submissions;
  }

  /** 権限 analytics.read。直近 days 日（日本時間）の日別の閲覧数 */
  async getAnalytics(days = 28): Promise<AnalyticsRow[]> {
    return (await this.request<{ rows: AnalyticsRow[] }>('GET', `/analytics?days=${days}`)).rows;
  }
}
