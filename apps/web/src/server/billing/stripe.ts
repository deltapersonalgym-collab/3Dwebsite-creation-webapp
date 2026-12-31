import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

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
  /** 1: never repeat a failed request (used where waiting is worse than failing, like the prices on a page) */
  maxAttempts?: number;
  /** How much time is left for everything that is still to be asked. Each request gets at most that */
  timeLeftMs?: () => number;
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
export interface FormObject {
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

// --- The fields we use, in the shape of STRIPE_API_VERSION ---

export interface StripePrice {
  id: string;
  active: boolean;
  currency: string;
  /** JPY は最小単位が円 */
  unit_amount: number | null;
  tax_behavior?: 'inclusive' | 'exclusive' | 'unspecified' | null;
  recurring: { interval: 'day' | 'week' | 'month' | 'year'; interval_count: number } | null;
  livemode: boolean;
  product?: string;
  lookup_key?: string | null;
  nickname?: string | null;
  metadata?: Record<string, string>;
}

export interface StripeSubscriptionItem {
  id: string;
  price: StripePrice;
  quantity?: number;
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
  /**
   * The date the subscription ends. With flexible billing the customer portal and the Dashboard set only this field and
   * leave `cancel_at_period_end` at false.
   */
  cancel_at?: number | null;
  canceled_at: number | null;
  ended_at: number | null;
  /** 旧 API では subscription に、新しい API では item に期間がある */
  current_period_start?: number;
  current_period_end?: number;
  items: { data: StripeSubscriptionItem[] };
  metadata: Record<string, string>;
  /** The card of this subscription. Stripe charges it before the default of the customer */
  default_payment_method?: string | null;
  latest_invoice: string | StripeInvoice | null;
  /** A change that waits for its payment. It is not in force */
  pending_update?: { expires_at: number } | null;
  /** The schedule that manages the subscription: an ID, or the object when expanded */
  schedule?: string | StripeSchedule | null;
  created: number;
  livemode: boolean;
}

export interface StripeSchedulePhase {
  start_date: number;
  end_date: number;
  items: { price: string; quantity?: number }[];
  metadata?: Record<string, string> | null;
  discounts?: { discount?: string | null; coupon?: string | null }[] | null;
  default_tax_rates?: (string | { id: string })[] | null;
}

export interface StripeSchedule {
  id: string;
  status: 'not_started' | 'active' | 'completed' | 'released' | 'canceled';
  current_phase: { start_date: number; end_date: number } | null;
  phases: StripeSchedulePhase[];
  subscription: string | null;
  metadata?: Record<string, string> | null;
}

export interface StripeInvoiceLine {
  amount: number;
  period: { start: number; end: number };
  parent?: { subscription_item_details?: { proration?: boolean } | null } | null;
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
  lines?: { data: StripeInvoiceLine[] };
  /** Only when expanded */
  payments?: { data: StripeInvoicePayment[] };
}

/** One payment of an invoice. Refunds need it because an invoice no longer names its payment itself */
export interface StripeInvoicePayment {
  id: string;
  amount_paid: number | null;
  invoice: string;
  status: string;
  payment: { type: string; payment_intent?: string | null; charge?: string | null };
}

interface StripeCharge {
  id: string;
  payment_intent: string | null;
  /** The sum of all refunds */
  amount_refunded: number;
}

export interface StripeCheckoutSession {
  id: string;
  url: string | null;
  status: 'open' | 'complete' | 'expired' | null;
  customer: string | null;
  subscription: string | null;
  client_reference_id: string | null;
  expires_at: number;
  success_url?: string | null;
  metadata: Record<string, string>;
}

export interface StripeCustomer {
  id: string;
  metadata: Record<string, string>;
  /** `default_payment_method`: the card chosen in the customer portal */
  invoice_settings?: { default_payment_method?: string | null } | null;
  deleted?: boolean;
}

export interface StripeEvent {
  id: string;
  type: string;
  created: number;
  livemode: boolean;
  data: { object: { id?: string; object?: string } & Record<string, unknown> };
}

/** A change of price on a running subscription */
export interface PriceChange {
  price: string;
  plan: string;
  interval: string;
  /** Start a new billing period now. Needed when the interval changes */
  restartPeriod: boolean;
  /** The moment Stripe prorates from. The same value gives the preview and the change the same amounts */
  prorationDate: number;
}

interface StripeList<T> {
  data: T[];
  has_more: boolean;
}

/** With less time than this a request is not begun: Stripe could do what it asks for without us learning of it */
const MIN_REQUEST_MS = 1_000;

export class StripeClient {
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly opts: StripeOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  /** Low-level call. `body` becomes the query string of a GET and the form body of everything else */
  async request<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: FormObject,
    idempotencyKey?: string,
  ): Promise<T> {
    const query = method === 'GET' && body ? encodeForm(body) : '';
    const url = `${this.opts.apiBase.replace(/\/$/, '')}${path}${query ? `?${query}` : ''}`;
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

    const timeLeft = () => this.opts.timeLeftMs?.() ?? Infinity;
    if (timeLeft() < MIN_REQUEST_MS)
      throw new StripeApiError('決済サービスの応答に時間がかかっています', 0, 'timeout', true);
    // 冪等な要求（GET・DELETE・キー付きの変更）は通信の失敗・5xx を1回だけ再送する
    const attempts =
      method !== 'POST' || idempotencyKey ? Math.min(2, this.opts.maxAttempts ?? 2) : 1;
    for (let attempt = 1; ; attempt++) {
      const again = () => attempt < attempts && timeLeft() >= MIN_REQUEST_MS;
      let res: Response;
      let text: string;
      try {
        res = await this.fetchImpl(url, {
          method,
          headers,
          body: payload,
          signal: AbortSignal.timeout(
            Math.ceil(Math.min(this.opts.timeoutMs ?? 20_000, timeLeft())),
          ),
        });
        text = await res.text();
      } catch (err) {
        if (again()) continue;
        throw new StripeApiError(
          `決済サービスに接続できませんでした（${err instanceof Error ? err.name : 'error'}）`,
          0,
          'network',
          true,
        );
      }
      let json: unknown = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        // 応答が JSON でない（前段の障害など）
      }
      if (res.ok) return json as T;
      // 409: an equal request is still running, for example our first attempt, whose answer took too long
      const retryable = res.status === 409 || res.status === 429 || res.status >= 500;
      if (retryable && again()) continue;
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

  /** All objects of a list, page by page */
  async listAll<T extends { id: string }>(path: string, params: FormObject = {}): Promise<T[]> {
    const out: T[] = [];
    let after: string | undefined;
    // 10 pages of 100: far more than one account of ours has, and a bound on a misbehaving server
    for (let page = 0; page < 10; page++) {
      const r = await this.request<StripeList<T>>('GET', path, {
        ...params,
        limit: 100,
        starting_after: after,
      });
      out.push(...r.data);
      if (!r.has_more || !r.data.length) break;
      after = r.data.at(-1)!.id;
    }
    return out;
  }

  createCustomer(
    params: { name: string; email?: string; orgId: string; locale: string },
    idempotencyKey: string,
  ): Promise<StripeCustomer> {
    return this.request(
      'POST',
      '/v1/customers',
      {
        name: params.name,
        email: params.email,
        // The language of the invoices and e-mails that Stripe sends
        preferred_locales: [params.locale],
        metadata: { org_id: params.orgId },
      },
      idempotencyKey,
    );
  }

  retrieveCustomer(id: string): Promise<StripeCustomer> {
    return this.request('GET', `/v1/customers/${encodeURIComponent(id)}`);
  }

  /** The card of all future invoices without a card of their own, and the default in the customer portal */
  setCustomerCard(id: string, paymentMethod: string): Promise<StripeCustomer> {
    return this.request(
      'POST',
      `/v1/customers/${encodeURIComponent(id)}`,
      { invoice_settings: { default_payment_method: paymentMethod } },
      // Setting the same card twice changes nothing. A key made of the two IDs would be wrong: after a change to
      // another card and back, Stripe would answer with the stored result and not change anything
      `card:${randomUUID()}`,
    );
  }

  /** Stripe passes it on to a schedule attached to the subscription, so it also holds after a scheduled change */
  setSubscriptionCard(id: string, paymentMethod: string): Promise<StripeSubscription> {
    return this.request(
      'POST',
      `/v1/subscriptions/${encodeURIComponent(id)}`,
      { default_payment_method: paymentMethod },
      `card:${randomUUID()}`,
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
      interval: string;
      successUrl: string;
      cancelUrl: string;
      locale: string;
      /** Shown next to the pay button: renewal and cancellation terms */
      submitNote: string;
      taxRateId?: string;
    },
    idempotencyKey: string,
  ): Promise<StripeCheckoutSession> {
    const metadata = { org_id: params.orgId, plan: params.plan, interval: params.interval };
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
        locale: params.locale,
        custom_text: { submit: { message: params.submitNote } },
        // The price tells whether the page can still be used after a price change
        metadata: { ...metadata, price: params.price },
        subscription_data: {
          metadata,
          // The default of the pinned API version, written down because changePrice relies on it
          billing_mode: { type: 'flexible' },
          default_tax_rates: params.taxRateId ? [params.taxRateId] : undefined,
        },
      },
      idempotencyKey,
    );
  }

  retrieveCheckoutSession(id: string): Promise<StripeCheckoutSession> {
    return this.request('GET', `/v1/checkout/sessions/${encodeURIComponent(id)}`);
  }

  /** The payment pages on which the customer could still pay */
  listOpenCheckoutSessions(customer: string): Promise<StripeCheckoutSession[]> {
    return this.listAll('/v1/checkout/sessions', { customer, status: 'open' });
  }

  expireCheckoutSession(id: string): Promise<StripeCheckoutSession> {
    return this.request('POST', `/v1/checkout/sessions/${encodeURIComponent(id)}/expire`, {});
  }

  createPortalSession(params: {
    customer: string;
    returnUrl: string;
    locale: string;
    configuration?: string;
  }): Promise<{ url: string }> {
    return this.request('POST', '/v1/billing_portal/sessions', {
      customer: params.customer,
      return_url: params.returnUrl,
      locale: params.locale,
      configuration: params.configuration,
    });
  }

  retrieveSubscription(id: string): Promise<StripeSubscription> {
    return this.request('GET', `/v1/subscriptions/${encodeURIComponent(id)}`, {
      expand: ['schedule'],
    });
  }

  async listSubscriptions(customer: string): Promise<StripeSubscription[]> {
    const r = await this.request<StripeList<StripeSubscription>>('GET', '/v1/subscriptions', {
      customer,
      status: 'all',
      limit: 20,
      expand: ['data.schedule'],
    });
    return r.data;
  }

  /**
   * What the change would cost now. Stripe calculates it like the real change: the credit for the unused time, the new
   * price and the customer's balance. Nothing is changed or charged.
   */
  previewPriceChange(sub: StripeSubscription, change: PriceChange): Promise<StripeInvoice> {
    return this.request(
      'POST',
      '/v1/invoices/create_preview',
      {
        subscription: sub.id,
        subscription_details: {
          items: [{ id: firstItem(sub).id, price: change.price }],
          proration_behavior: 'always_invoice',
          proration_date: change.prorationDate,
          billing_cycle_anchor: change.restartPeriod ? { type: 'now' } : undefined,
        },
      },
      // Nothing is created, so repeating the request once after a network failure is safe
      `preview:${randomUUID()}`,
    );
  }

  /**
   * Change the price now: the unused time is credited and the difference is charged at once. If the charge does not go
   * through, Stripe keeps the old price and holds the change in `pending_update`.
   *
   * `billing_cycle_anchor` is explicit because with flexible billing a new interval alone does not start a new period.
   */
  changePrice(
    sub: StripeSubscription,
    change: PriceChange,
    idempotencyKey: string,
  ): Promise<StripeSubscription> {
    return this.request(
      'POST',
      `/v1/subscriptions/${encodeURIComponent(sub.id)}`,
      {
        items: [{ id: firstItem(sub).id, price: change.price }],
        proration_behavior: 'always_invoice',
        proration_date: change.prorationDate,
        billing_cycle_anchor: change.restartPeriod ? { type: 'now' } : undefined,
        payment_behavior: 'pending_if_incomplete',
        metadata: { plan: change.plan, interval: change.interval },
        expand: ['latest_invoice', 'schedule'],
      },
      idempotencyKey,
    );
  }

  /**
   * Change the price when the current period ends. Stripe does this with a subscription schedule of two phases: the
   * current period as it is, then the new price. After the second phase the schedule lets go of the subscription, which
   * then simply continues.
   *
   * Two calls, because a schedule made from a subscription accepts no phases at creation. The keys make a repeated
   * attempt continue where the first one stopped.
   */
  async schedulePriceChange(
    sub: StripeSubscription,
    change: { price: string; plan: string; interval: string },
    idempotencyKey: string,
  ): Promise<StripeSchedule> {
    const attached = typeof sub.schedule === 'string' ? sub.schedule : sub.schedule?.id;
    const schedule = attached
      ? await this.request<StripeSchedule>(
          'GET',
          `/v1/subscription_schedules/${encodeURIComponent(attached)}`,
        )
      : await this.request<StripeSchedule>(
          'POST',
          '/v1/subscription_schedules',
          { from_subscription: sub.id },
          `${idempotencyKey}:create`,
        );
    const current =
      schedule.phases.find((p) => p.start_date === schedule.current_phase?.start_date) ??
      schedule.phases[0];
    if (!current) throw new StripeApiError('契約の予定に期間がありません', 0, 'no_phase', false);
    return this.request(
      'POST',
      `/v1/subscription_schedules/${encodeURIComponent(schedule.id)}`,
      {
        end_behavior: 'release',
        // The running period keeps its price, so there is nothing to prorate
        proration_behavior: 'none',
        phases: [
          { ...phaseParams(current), end_date: current.end_date },
          {
            ...phaseParams(current),
            start_date: undefined,
            items: [{ price: change.price, quantity: 1 }],
            duration: { interval: change.interval, interval_count: 1 },
            proration_behavior: 'none',
            metadata: { ...current.metadata, plan: change.plan, interval: change.interval },
          },
        ],
      },
      `${idempotencyKey}:phases`,
    );
  }

  /** Let go of the subscription: it continues with what it has now, and the scheduled change is gone */
  releaseSchedule(id: string, idempotencyKey: string): Promise<StripeSchedule> {
    return this.request(
      'POST',
      `/v1/subscription_schedules/${encodeURIComponent(id)}/release`,
      {},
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

  /** Remove an end date that was set without `cancel_at_period_end` (customer portal, Dashboard) */
  clearCancelAt(id: string, idempotencyKey: string): Promise<StripeSubscription> {
    return this.request(
      'POST',
      `/v1/subscriptions/${encodeURIComponent(id)}`,
      { cancel_at: '' },
      idempotencyKey,
    );
  }

  /** すぐに解約する（重複した申込の取り消しに使う） */
  cancelSubscriptionNow(id: string): Promise<StripeSubscription> {
    return this.request('DELETE', `/v1/subscriptions/${encodeURIComponent(id)}`);
  }

  retrieveInvoice(id: string): Promise<StripeInvoice> {
    return this.request('GET', `/v1/invoices/${encodeURIComponent(id)}`);
  }

  /** Newest first. With their payments it is another request to Stripe, which may refuse it */
  async listInvoices(
    customer: string,
    opts: { payments?: boolean } = {},
  ): Promise<StripeInvoice[]> {
    const r = await this.request<StripeList<StripeInvoice>>('GET', '/v1/invoices', {
      customer,
      limit: 24,
      ...(opts.payments && { expand: ['data.payments'] }),
    });
    return r.data;
  }

  /**
   * What was given back of each of these invoices of a customer. A refund leaves the invoice as it was, only the charge
   * says it, so the charges are read once for all invoices. An invoice without a charge here is left out.
   */
  async refundedAmounts(customer: string, invoices: StripeInvoice[]): Promise<Map<string, number>> {
    const charges = await this.listAll<StripeCharge>('/v1/charges', { customer });
    const refunded = new Map<string, number>();
    for (const inv of invoices) {
      const payments = (inv.payments?.data ?? []).map((p) => p.payment);
      const mine = charges.filter((c) =>
        payments.some((p) =>
          p.payment_intent ? p.payment_intent === c.payment_intent : p.charge === c.id,
        ),
      );
      if (mine.length)
        refunded.set(
          inv.id,
          mine.reduce((sum, c) => sum + c.amount_refunded, 0),
        );
    }
    return refunded;
  }

  /**
   * Try to pay an invoice now with the default card, outside the retry schedule of Stripe. A draft (the invoices of an
   * `unpaid` subscription stay drafts) is finalized first. Stripe pays an invoice only once, so an attempt that is
   * repeated after an unclear answer never charges twice.
   */
  async payInvoice(invoice: StripeInvoice): Promise<StripeInvoice> {
    const path = `/v1/invoices/${encodeURIComponent(invoice.id)}`;
    let current = invoice;
    if (current.status === 'draft')
      current = await this.request('POST', `${path}/finalize`, {}, `finalize:${randomUUID()}`);
    // Finalizing already settles an invoice that the customer's credit covers
    if (current.status === 'paid') return current;
    return this.request('POST', `${path}/pay`, {}, `pay:${randomUUID()}`);
  }

  /**
   * 請求の返金（重複した申込の取り消し）。An invoice names its payments in a separate list, so read that first and
   * refund each payment. A payment that was refunded before counts as refunded: a repeated attempt has to end the same.
   */
  async refundInvoice(invoice: StripeInvoice, idempotencyKey: string): Promise<{ amount: number }> {
    const payments = await this.listAll<StripeInvoicePayment>('/v1/invoice_payments', {
      invoice: invoice.id,
      status: 'paid',
    });
    let amount = 0;
    for (const p of payments) {
      const target: FormObject | null = p.payment.payment_intent
        ? { payment_intent: p.payment.payment_intent }
        : p.payment.charge
          ? { charge: p.payment.charge }
          : null;
      if (!target) continue;
      try {
        const r = await this.request<{ amount: number }>(
          'POST',
          '/v1/refunds',
          { ...target, metadata: { invoice: invoice.id } },
          `${idempotencyKey}:${p.id}`,
        );
        amount += r.amount;
      } catch (err) {
        if (!(err instanceof StripeApiError && err.code === 'charge_already_refunded')) throw err;
        amount += p.amount_paid ?? 0;
      }
    }
    return { amount };
  }
}

function firstItem(sub: StripeSubscription): StripeSubscriptionItem {
  const item = sub.items.data[0];
  if (!item) throw new StripeApiError('契約の明細がありません', 0, 'no_item', false);
  return item;
}

/**
 * A phase of a schedule as update parameters. Stripe resets whatever a phase leaves out, so everything the subscription
 * already has (discounts given by an operator, tax rates, metadata) is sent back.
 */
function phaseParams(p: StripeSchedulePhase): FormObject {
  const taxRates = (p.default_tax_rates ?? []).map((t) => (typeof t === 'string' ? t : t.id));
  const discounts = (p.discounts ?? []).map((d) =>
    d.discount ? { discount: d.discount } : { coupon: d.coupon ?? undefined },
  );
  return {
    start_date: p.start_date,
    items: p.items.map((i) => ({ price: i.price, quantity: i.quantity ?? 1 })),
    default_tax_rates: taxRates.length ? taxRates : undefined,
    discounts: discounts.length ? discounts : undefined,
    metadata: p.metadata ?? undefined,
  };
}

/**
 * 呼び出す API の版を固定する（応答の形が予告なく変わらないように）. `billing setup` creates the webhook endpoint with the
 * same version. Before changing it, read the changelog between the two versions and update test/fake-stripe.ts.
 */
export const STRIPE_API_VERSION = '2026-12-16.endive';

/** 契約の期間（新旧どちらの API の形でも読む） */
export function subscriptionPeriod(sub: StripeSubscription): {
  start: Date | null;
  end: Date | null;
} {
  const item = sub.items.data[0];
  const start = item?.current_period_start ?? sub.current_period_start;
  const end = item?.current_period_end ?? sub.current_period_end;
  return {
    start: start ? new Date(start * 1000) : null,
    end: end ? new Date(end * 1000) : null,
  };
}

/** The date a running subscription is set to end, whichever of the two fields says so. null: it renews */
export function subscriptionEndsAt(sub: StripeSubscription): Date | null {
  if (sub.cancel_at_period_end) return subscriptionPeriod(sub).end;
  return sub.cancel_at ? new Date(sub.cancel_at * 1000) : null;
}

/** The ID of the schedule that manages the subscription */
export function subscriptionScheduleId(sub: StripeSubscription): string | null {
  return (typeof sub.schedule === 'string' ? sub.schedule : sub.schedule?.id) ?? null;
}

/** The price that replaces the current one when the period ends, if a schedule holds such a change */
export function scheduledPrice(
  sub: StripeSubscription,
): { price: string; at: Date; metadata: Record<string, string> } | null {
  const s = typeof sub.schedule === 'object' ? sub.schedule : null;
  if (!s || s.status !== 'active' || !s.current_phase) return null;
  const next = s.phases
    .filter((p) => p.start_date >= s.current_phase!.end_date)
    .sort((a, b) => a.start_date - b.start_date)[0];
  const price = next?.items[0]?.price;
  if (!next || !price || price === sub.items.data[0]?.price.id) return null;
  return { price, at: new Date(next.start_date * 1000), metadata: next.metadata ?? {} };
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
