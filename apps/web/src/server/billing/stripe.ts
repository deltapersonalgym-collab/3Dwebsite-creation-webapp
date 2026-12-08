import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * 決済サービス（Stripe）の REST API。SDK を使わず fetch で呼ぶ（依存を増やさず、試験用の決済サービスに向けられるため）。
 *
 * - 変更系は Idempotency-Key を付ける。同じキーの再送は決済サービス側で1件にまとまる（二重の申込・請求を防ぐ）。
 * - Webhook の内容は信用せず、署名を検証したうえで最新の状態を API から取り直して反映する（順序の逆転に強くする）。
 */

export interface StripeOptions {
  secretKey: string;
  apiBase: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class StripeApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string | null,
    /** 時間をおけば成功し得る（429・5xx・通信の失敗） */
    public readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'StripeApiError';
  }
}

type FormValue = string | number | boolean | null | undefined | FormObject | FormValue[];
interface FormObject {
  [key: string]: FormValue;
}

/** Stripe の形式（items[0][price]=...）に変換する */
export function encodeForm(obj: FormObject): string {
  const out: string[] = [];
  const walk = (prefix: string, v: FormValue) => {
    if (v === undefined || v === null) return;
    if (Array.isArray(v)) {
      v.forEach((item, i) => walk(`${prefix}[${i}]`, item));
    } else if (typeof v === 'object') {
      for (const [k, child] of Object.entries(v)) walk(prefix ? `${prefix}[${k}]` : k, child);
    } else {
      out.push(`${encodeURIComponent(prefix)}=${encodeURIComponent(String(v))}`);
    }
  };
  walk('', obj);
  return out.join('&');
}

// --- 使う項目だけの型（Stripe の API 2024 以降の形） ---

export interface StripePrice {
  id: string;
  active: boolean;
  currency: string;
  /** JPY は最小単位が円 */
  unit_amount: number | null;
  tax_behavior?: 'inclusive' | 'exclusive' | 'unspecified' | null;
  recurring: { interval: 'day' | 'week' | 'month' | 'year'; interval_count: number } | null;
  livemode: boolean;
}

export interface StripeSubscriptionItem {
  id: string;
  price: StripePrice;
  current_period_start?: number;
  current_period_end?: number;
}

export interface StripeSubscription {
  id: string;
  customer: string;
  status:
    | 'incomplete'
    | 'incomplete_expired'
    | 'trialing'
    | 'active'
    | 'past_due'
    | 'canceled'
    | 'unpaid'
    | 'paused';
  cancel_at_period_end: boolean;
  canceled_at: number | null;
  ended_at: number | null;
  /** 旧 API では subscription に、新しい API では item に期間がある */
  current_period_start?: number;
  current_period_end?: number;
  items: { data: StripeSubscriptionItem[] };
  metadata: Record<string, string>;
  latest_invoice: string | { id: string } | null;
  created: number;
  livemode: boolean;
}

export interface StripeInvoice {
  id: string;
  customer: string;
  subscription?: string | null;
  /** 新しい API では parent.subscription_details.subscription */
  parent?: { subscription_details?: { subscription?: string | null } | null } | null;
  number: string | null;
  status: 'draft' | 'open' | 'paid' | 'uncollectible' | 'void' | null;
  currency: string;
  amount_due: number;
  amount_paid: number;
  total: number;
  attempt_count: number;
  billing_reason: string | null;
  period_start: number;
  period_end: number;
  hosted_invoice_url: string | null;
  invoice_pdf: string | null;
  created: number;
  /** 支払いの ID（返金に使う。新しい API では payments 経由） */
  payment_intent?: string | null;
  charge?: string | null;
}

export interface StripeCheckoutSession {
  id: string;
  url: string | null;
  status: 'open' | 'complete' | 'expired' | null;
  customer: string | null;
  subscription: string | null;
  client_reference_id: string | null;
  expires_at: number;
  metadata: Record<string, string>;
}

export interface StripeCustomer {
  id: string;
  metadata: Record<string, string>;
  deleted?: boolean;
}

export interface StripeEvent {
  id: string;
  type: string;
  created: number;
  livemode: boolean;
  data: { object: { id?: string; object?: string } & Record<string, unknown> };
}

interface StripeList<T> {
  data: T[];
  has_more: boolean;
}

export class StripeClient {
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly opts: StripeOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: FormObject,
    idempotencyKey?: string,
  ): Promise<T> {
    const url = `${this.opts.apiBase.replace(/\/$/, '')}${path}`;
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.opts.secretKey}`,
      'stripe-version': STRIPE_API_VERSION,
    };
    let payload: string | undefined;
    if (body && method !== 'GET') {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      payload = encodeForm(body);
    }
    if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;

    // 冪等な要求（GET・キー付きの変更）は通信の失敗・5xx を1回だけ再送する
    const canRetry = method === 'GET' || !!idempotencyKey;
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          method,
          headers,
          body: payload,
          signal: AbortSignal.timeout(this.opts.timeoutMs ?? 20_000),
        });
      } catch (err) {
        if (canRetry && attempt < 2) continue;
        throw new StripeApiError(
          `決済サービスに接続できませんでした（${err instanceof Error ? err.name : 'error'}）`,
          0,
          'network',
          true,
        );
      }
      const text = await res.text();
      let json: unknown = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        // 応答が JSON でない（前段の障害など）
      }
      if (res.ok) return json as T;
      const retryable = res.status === 429 || res.status >= 500;
      if (retryable && canRetry && attempt < 2) continue;
      const e = (json as { error?: { message?: string; code?: string; type?: string } } | null)
        ?.error;
      throw new StripeApiError(
        e?.message ?? `決済サービスがエラーを返しました（${res.status}）`,
        res.status,
        e?.code ?? e?.type ?? null,
        retryable,
      );
    }
  }

  createCustomer(
    params: { name: string; email?: string; orgId: string },
    idempotencyKey: string,
  ): Promise<StripeCustomer> {
    return this.request(
      'POST',
      '/v1/customers',
      {
        name: params.name,
        email: params.email,
        preferred_locales: ['ja'],
        metadata: { org_id: params.orgId },
      },
      idempotencyKey,
    );
  }

  retrievePrice(id: string): Promise<StripePrice> {
    return this.request('GET', `/v1/prices/${encodeURIComponent(id)}`);
  }

  createCheckoutSession(
    params: {
      customer: string;
      price: string;
      orgId: string;
      plan: string;
      successUrl: string;
      cancelUrl: string;
    },
    idempotencyKey: string,
  ): Promise<StripeCheckoutSession> {
    return this.request(
      'POST',
      '/v1/checkout/sessions',
      {
        mode: 'subscription',
        customer: params.customer,
        client_reference_id: params.orgId,
        line_items: [{ price: params.price, quantity: 1 }],
        success_url: params.successUrl,
        cancel_url: params.cancelUrl,
        locale: 'ja',
        metadata: { org_id: params.orgId, plan: params.plan },
        subscription_data: { metadata: { org_id: params.orgId, plan: params.plan } },
      },
      idempotencyKey,
    );
  }

  retrieveCheckoutSession(id: string): Promise<StripeCheckoutSession> {
    return this.request('GET', `/v1/checkout/sessions/${encodeURIComponent(id)}`);
  }

  expireCheckoutSession(id: string): Promise<StripeCheckoutSession> {
    return this.request('POST', `/v1/checkout/sessions/${encodeURIComponent(id)}/expire`, {});
  }

  createPortalSession(params: { customer: string; returnUrl: string }): Promise<{ url: string }> {
    return this.request('POST', '/v1/billing_portal/sessions', {
      customer: params.customer,
      return_url: params.returnUrl,
      locale: 'ja',
    });
  }

  retrieveSubscription(id: string): Promise<StripeSubscription> {
    return this.request('GET', `/v1/subscriptions/${encodeURIComponent(id)}`);
  }

  async listSubscriptions(customer: string): Promise<StripeSubscription[]> {
    const r = await this.request<StripeList<StripeSubscription>>(
      'GET',
      `/v1/subscriptions?customer=${encodeURIComponent(customer)}&status=all&limit=20`,
    );
    return r.data;
  }

  /** プランの変更（日割りで差額を請求・充当する） */
  changeSubscriptionPrice(
    sub: StripeSubscription,
    price: string,
    plan: string,
    idempotencyKey: string,
  ): Promise<StripeSubscription> {
    const item = sub.items.data[0];
    if (!item) throw new StripeApiError('契約の明細がありません', 0, 'no_item', false);
    return this.request(
      'POST',
      `/v1/subscriptions/${encodeURIComponent(sub.id)}`,
      {
        items: [{ id: item.id, price }],
        proration_behavior: 'always_invoice',
        payment_behavior: 'pending_if_incomplete',
        metadata: { plan },
      },
      idempotencyKey,
    );
  }

  setCancelAtPeriodEnd(
    id: string,
    cancel: boolean,
    idempotencyKey: string,
  ): Promise<StripeSubscription> {
    return this.request(
      'POST',
      `/v1/subscriptions/${encodeURIComponent(id)}`,
      { cancel_at_period_end: cancel },
      idempotencyKey,
    );
  }

  /** すぐに解約する（重複した申込の取り消しに使う） */
  cancelSubscriptionNow(id: string, idempotencyKey: string): Promise<StripeSubscription> {
    return this.request(
      'DELETE',
      `/v1/subscriptions/${encodeURIComponent(id)}`,
      undefined,
      idempotencyKey,
    );
  }

  retrieveInvoice(id: string): Promise<StripeInvoice> {
    return this.request('GET', `/v1/invoices/${encodeURIComponent(id)}`);
  }

  async listInvoices(customer: string, limit = 24): Promise<StripeInvoice[]> {
    const r = await this.request<StripeList<StripeInvoice>>(
      'GET',
      `/v1/invoices?customer=${encodeURIComponent(customer)}&limit=${limit}`,
    );
    return r.data;
  }

  /** 請求の返金（重複した申込の取り消し） */
  refundInvoice(
    invoice: StripeInvoice,
    idempotencyKey: string,
  ): Promise<{ id: string; amount: number; status: string }> {
    const body: FormObject = invoice.payment_intent
      ? { payment_intent: invoice.payment_intent }
      : { charge: invoice.charge ?? undefined };
    return this.request(
      'POST',
      '/v1/refunds',
      { ...body, metadata: { invoice: invoice.id } },
      idempotencyKey,
    );
  }
}

/** 呼び出す API の版を固定する（応答の形が予告なく変わらないように） */
export const STRIPE_API_VERSION = '2024-06-20';

/** 契約の期間（新旧どちらの API の形でも読む） */
export function subscriptionPeriod(sub: StripeSubscription): {
  start: Date | null;
  end: Date | null;
} {
  const item = sub.items.data[0];
  const start = sub.current_period_start ?? item?.current_period_start;
  const end = sub.current_period_end ?? item?.current_period_end;
  return {
    start: start ? new Date(start * 1000) : null,
    end: end ? new Date(end * 1000) : null,
  };
}

export function invoiceSubscriptionId(inv: StripeInvoice): string | null {
  return inv.subscription ?? inv.parent?.subscription_details?.subscription ?? null;
}

/**
 * Webhook の署名（Stripe-Signature: t=...,v1=...）を検証する。
 * 署名対象は `${t}.${本文}`、鍵は whsec_ を含む文字列そのもの。古すぎる・未来すぎる時刻は再送攻撃として拒否する。
 */
export function verifyStripeSignature(
  rawBody: string,
  header: string | null,
  secret: string,
  opts: { toleranceSec?: number; now?: number } = {},
): { ok: true } | { ok: false; reason: 'missing' | 'malformed' | 'stale' | 'mismatch' } {
  if (!header) return { ok: false, reason: 'missing' };
  let t: number | null = null;
  const sigs: string[] = [];
  for (const part of header.split(',')) {
    const [k, v] = part.split('=', 2).map((s) => s?.trim());
    if (k === 't' && v && /^\d+$/.test(v)) t = Number(v);
    else if (k === 'v1' && v && /^[0-9a-f]{64}$/i.test(v)) sigs.push(v.toLowerCase());
  }
  if (t === null || sigs.length === 0) return { ok: false, reason: 'malformed' };
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const tolerance = opts.toleranceSec ?? 300;
  if (Math.abs(now - t) > tolerance) return { ok: false, reason: 'stale' };
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest();
  for (const s of sigs) {
    const got = Buffer.from(s, 'hex');
    if (got.length === expected.length && timingSafeEqual(got, expected)) return { ok: true };
  }
  return { ok: false, reason: 'mismatch' };
}

/** 試験用：署名を作る（試験用の決済サービスと単体試験で使う） */
export function signStripePayload(rawBody: string, secret: string, t: number): string {
  const sig = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return `t=${t},v1=${sig}`;
}
