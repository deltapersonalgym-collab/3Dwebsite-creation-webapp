import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { LIST_PRICES_JPY } from '../src/server/billing/list-prices';
import type { BillingInterval, PaidPlanKey } from '../src/server/billing/plans';
import { signStripePayload, STRIPE_API_VERSION } from '../src/server/billing/stripe';

/**
 * A fake Stripe: the parts of the API, the checkout page, the customer portal and the webhooks that voxigon uses.
 * Locally and in CI it replaces a Stripe test account, so that subscriptions, failures, repeated and reordered
 * notifications and double purchases can be reproduced. Its results are test results, never evidence of real billing.
 *
 * - Integration tests: `new FakeStripe(...).start()` inside the process
 * - E2E: `pnpm exec tsx test/fake-stripe.ts <port>` with FAKE_STRIPE_WEBHOOK_URL and FAKE_STRIPE_WEBHOOK_SECRET
 * - Test controls: POST /_control/* (renewal, failing card, held, reordered, repeated and lost notifications, outages)
 *
 * It follows API version 2026-12-16.endive (docs.stripe.com, read on 2026-12-22) and refuses requests for another
 * version, unknown parameters and parameters that Stripe would refuse, so that a mistake fails here and not in
 * production. What it assumes about Stripe without a statement in the documentation is marked "Assumption".
 *
 * Amounts are the proposed list prices (billing/list-prices.ts), not real charges.
 */

export const FAKE_PRICES = {
  personal: { month: 'price_test_personal_monthly', year: 'price_test_personal_yearly' },
  team: { month: 'price_test_team_monthly', year: 'price_test_team_yearly' },
} as const satisfies Record<PaidPlanKey, Record<BillingInterval, string>>;

type Obj = Record<string, unknown>;
type Meta = Record<string, string>;

interface Product {
  id: string;
  object: 'product';
  active: boolean;
  name: string;
  description: string | null;
  metadata: Meta;
  created: number;
  livemode: boolean;
}

interface Price {
  id: string;
  object: 'price';
  active: boolean;
  billing_scheme: 'per_unit';
  currency: string;
  unit_amount: number;
  tax_behavior: 'inclusive' | 'exclusive' | 'unspecified';
  recurring: { interval: BillingInterval; interval_count: number; usage_type: 'licensed' };
  type: 'recurring';
  product: string;
  lookup_key: string | null;
  nickname: string | null;
  metadata: Meta;
  created: number;
  livemode: boolean;
}

interface Customer {
  id: string;
  object: 'customer';
  name: string | null;
  email: string | null;
  preferred_locales: string[];
  /** Negative: credit that the next invoice uses */
  balance: number;
  metadata: Meta;
  /** The card of every subscription without one of its own. The customer portal changes only this one */
  invoice_settings: { default_payment_method: string | null };
  created: number;
}

/** A saved card. `works` is the answer of the bank, which a test can change */
interface PaymentMethod {
  id: string;
  customer: string;
  works: boolean;
}

interface Session {
  id: string;
  object: 'checkout.session';
  url: string | null;
  status: 'open' | 'complete' | 'expired';
  payment_status: 'paid' | 'unpaid';
  mode: 'subscription';
  customer: string;
  subscription: string | null;
  client_reference_id: string | null;
  expires_at: number;
  locale: string | null;
  custom_text: { submit: { message: string } | null };
  metadata: Meta;
  success_url: string;
  cancel_url: string | null;
  created: number;
  livemode: false;
}

interface SubscriptionItem {
  id: string;
  object: 'subscription_item';
  current_period_start: number;
  current_period_end: number;
  metadata: Meta;
  price: Price;
  quantity: 1;
  subscription: string;
}

interface Subscription {
  id: string;
  object: 'subscription';
  customer: string;
  status: 'active' | 'past_due' | 'canceled' | 'unpaid' | 'incomplete';
  billing_mode: { type: 'flexible' };
  billing_cycle_anchor: number;
  cancel_at: number | null;
  cancel_at_period_end: boolean;
  canceled_at: number | null;
  collection_method: 'charge_automatically';
  ended_at: number | null;
  items: { object: 'list'; data: [SubscriptionItem]; has_more: false; total_count: 1 };
  default_tax_rates: { id: string; object: 'tax_rate' }[];
  /** Charged before the default of the customer. Checkout stores the card here */
  default_payment_method: string | null;
  metadata: Meta;
  latest_invoice: string | null;
  pending_update: PendingUpdate | null;
  schedule: string | null;
  created: number;
  livemode: false;
}

interface PendingUpdate {
  expires_at: number;
  billing_cycle_anchor: number | null;
  subscription_items: { id: string; price: string }[];
}

interface Phase {
  start_date: number;
  end_date: number;
  items: { price: string; quantity: number }[];
  metadata: Meta;
  discounts: unknown[];
  default_tax_rates: string[];
  proration_behavior: string;
}

interface Schedule {
  id: string;
  object: 'subscription_schedule';
  status: 'active' | 'released' | 'canceled' | 'completed';
  customer: string;
  subscription: string | null;
  released_subscription: string | null;
  released_at: number | null;
  current_phase: { start_date: number; end_date: number } | null;
  phases: Phase[];
  end_behavior: 'release' | 'cancel';
  metadata: Meta;
  created: number;
  livemode: false;
}

interface InvoiceLine {
  id: string;
  object: 'line_item';
  amount: number;
  currency: string;
  description: string;
  period: { start: number; end: number };
  parent: {
    type: 'subscription_item_details';
    subscription_item_details: {
      subscription: string;
      subscription_item: string;
      proration: boolean;
    };
  };
  pricing: { type: 'price_details'; price_details: { price: string; product: string } };
  quantity: 1;
}

interface Invoice {
  id: string;
  object: 'invoice';
  customer: string;
  parent: {
    type: 'subscription_details';
    subscription_details: { subscription: string; metadata: Meta };
  };
  number: string | null;
  status: 'draft' | 'open' | 'paid' | 'void';
  currency: string;
  amount_due: number;
  amount_paid: number;
  amount_remaining: number;
  subtotal: number;
  total: number;
  starting_balance: number;
  ending_balance: number | null;
  attempt_count: number;
  billing_reason: string;
  lines: { object: 'list'; data: InvoiceLine[]; has_more: false; total_count: number };
  period_start: number;
  period_end: number;
  hosted_invoice_url: string | null;
  invoice_pdf: null;
  created: number;
  livemode: false;
}

/** A payment as the tests look at it (`amount - refunded` is what the customer really paid) */
export interface Charge {
  id: string;
  payment_intent: string;
  customer: string;
  invoice: string;
  amount: number;
  refunded: number;
  created: number;
}

interface PortalConfiguration {
  id: string;
  object: 'billing_portal.configuration';
  active: boolean;
  is_default: boolean;
  name: string | null;
  business_profile: Obj;
  default_return_url: string | null;
  features: Record<string, Obj>;
  metadata: Meta;
  created: number;
  livemode: boolean;
}

interface WebhookEndpoint {
  id: string;
  object: 'webhook_endpoint';
  api_version: string | null;
  description: string | null;
  enabled_events: string[];
  metadata: Meta;
  status: 'enabled' | 'disabled';
  url: string;
  created: number;
  livemode: boolean;
}

export interface SentEvent {
  id: string;
  type: string;
  created: number;
  body: string;
  deliveries: { at: number; status: number }[];
}

const DAY = 86_400;
const now = () => Math.floor(Date.now() / 1000);
const id = (prefix: string) => `${prefix}_${randomBytes(9).toString('hex')}`;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Stripe の形式（a[b][0][c]=v）を入れ子のオブジェクトにする */
export function parseForm(body: string): Obj {
  const out: Obj = {};
  for (const pair of body.split('&')) {
    if (!pair) continue;
    const [rawK, rawV = ''] = pair.split('=');
    const key = decodeURIComponent(rawK!.replace(/\+/g, ' '));
    const value = decodeURIComponent(rawV.replace(/\+/g, ' '));
    const parts = key.split(/[[\]]+/).filter(Boolean);
    let cur: Obj = out;
    parts.forEach((p, i) => {
      if (i === parts.length - 1) cur[p] = value;
      else cur = (cur[p] ??= {}) as Obj;
    });
  }
  return out;
}

/** The values of an indexed parameter (`a[0]=x&a[1]=y`, already parsed) */
function values<T = string>(v: unknown): T[] {
  if (v === undefined || v === '') return [];
  return typeof v === 'object' && v !== null ? (Object.values(v) as T[]) : [v as T];
}

/** `months` after the anchor: the same day of the month, or the last day of a shorter month (Stripe's rule) */
export function addMonths(anchor: number, months: number): number {
  const d = new Date(anchor * 1000);
  const t = new Date(d);
  t.setUTCDate(1);
  t.setUTCMonth(t.getUTCMonth() + months);
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d.getUTCDate(), last));
  return Math.floor(t.getTime() / 1000);
}

/** End of the period that starts at `start`, on the billing dates counted from the anchor */
function periodEnd(anchor: number, start: number, price: Price): number {
  const months = price.recurring.interval_count * (price.recurring.interval === 'year' ? 12 : 1);
  let k = 1;
  while (addMonths(anchor, k * months) <= start) k++;
  return addMonths(anchor, k * months);
}

class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly body: { type: string; code?: string; message: string; param?: string },
  ) {
    super(body.message);
  }
}
const invalid = (message: string, param?: string, code?: string) =>
  new ApiFailure(400, { type: 'invalid_request_error', message, param, code });
const missing = (what: string, value: string) =>
  new ApiFailure(404, {
    type: 'invalid_request_error',
    code: 'resource_missing',
    message: `No such ${what}: '${value}'`,
  });

/** Stripe refuses parameters it does not know */
function only(p: Obj, allowed: string[], prefix = '') {
  for (const k of Object.keys(p))
    if (!allowed.includes(k)) {
      const param = prefix ? `${prefix}[${k}]` : k;
      throw invalid(`Received unknown parameter: ${param}`, param, 'parameter_unknown');
    }
}

export interface FakeStripeOptions {
  /** An account without products, prices and settings, like right after signing up at Stripe */
  empty?: boolean;
  /** Other amounts than the list prices */
  prices?: Partial<Record<PaidPlanKey, Partial<Record<BillingInterval, number>>>>;
}

export class FakeStripe {
  readonly products = new Map<string, Product>();
  readonly prices = new Map<string, Price>();
  readonly customers = new Map<string, Customer>();
  readonly paymentMethods = new Map<string, PaymentMethod>();
  readonly sessions = new Map<string, Session>();
  readonly subscriptions = new Map<string, Subscription>();
  readonly schedules = new Map<string, Schedule>();
  readonly invoices = new Map<string, Invoice>();
  readonly charges: Charge[] = [];
  readonly refunds: { id: string; charge: string; amount: number; invoice: string }[] = [];
  readonly portalConfigurations = new Map<string, PortalConfiguration>();
  readonly webhookEndpoints = new Map<string, WebhookEndpoint>();
  readonly taxRates = new Map<
    string,
    { id: string; active: boolean; inclusive: boolean; percentage: number }
  >();
  readonly events: SentEvent[] = [];
  readonly apiCalls: {
    method: string;
    path: string;
    /** The key it was asked with */
    key: string;
    idempotencyKey: string | null;
    params: Obj;
  }[] = [];
  private readonly sessionData = new Map<
    string,
    { price: string; metadata: Meta; taxRates: string[] }
  >();
  private readonly endpointSecrets = new Map<string, string>();
  private readonly idempotency = new Map<
    string,
    { path: string; params: string; status: number; body: string }
  >();
  private held: SentEvent[] = [];
  private hold = false;
  private dropNext = 0;
  private failApi: { count: number; status: number; match?: RegExp } = { count: 0, status: 500 };
  private loseAnswers: { count: number; match?: RegExp } = { count: 0 };
  /** Runs while a request (`METHOD /path`) waits for its answer. The answer waits for it too */
  whilePending: ((call: string) => Promise<void> | void) | null = null;
  /** Invoices can be listed, but not together with their payments */
  refusePaymentsOfInvoices = false;
  private invoiceSeq = 0;
  private invoiceNumber = 0;
  private server = http.createServer((req, res) => {
    void this.handle(req, res).catch((err) => {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { type: 'api_error', message: String(err) } }));
    });
  });
  url = '';

  constructor(
    public webhook: { url: string; secret: string } | null = null,
    opts: FakeStripeOptions = {},
  ) {
    if (opts.empty) return;
    for (const plan of ['personal', 'team'] as const) {
      const product = this.newProduct({ name: plan === 'team' ? 'Team' : 'Personal' });
      for (const interval of ['month', 'year'] as const)
        this.newPrice({
          id: FAKE_PRICES[plan][interval],
          product: product.id,
          unit_amount: opts.prices?.[plan]?.[interval] ?? LIST_PRICES_JPY[plan][interval],
          interval,
        });
    }
    // Saved in the Dashboard. Without it Stripe refuses portal sessions that name no configuration
    this.newPortalConfiguration({ is_default: true });
  }

  async start(port = 0, host = '127.0.0.1'): Promise<string> {
    await new Promise<void>((r) => this.server.listen(port, host, r));
    const addr = this.server.address() as { port: number };
    this.url = `http://${host}:${addr.port}`;
    return this.url;
  }

  async stop(): Promise<void> {
    await new Promise<void>((r) => this.server.close(() => r()));
  }

  // -------------------------------------------------------------------------
  // Test controls
  // -------------------------------------------------------------------------

  /** From now on the bank declines (or accepts) every card the customer has saved so far */
  setCardFails(customerId: string, fails: boolean) {
    this.customer(customerId);
    for (const card of this.paymentMethods.values())
      if (card.customer === customerId) card.works = !fails;
  }

  /** 通知を保留する（flush で順番を指定して配信） */
  setHold(hold: boolean) {
    this.hold = hold;
  }

  async flush(order: 'forward' | 'reverse' = 'forward') {
    const list = order === 'reverse' ? [...this.held].reverse() : [...this.held];
    this.held = [];
    for (const ev of list) await this.deliver(ev);
    return list.map((e) => e.type);
  }

  /** 送った通知をもう一度送る（重複の再現） */
  async resend(eventIds: string[]) {
    for (const eid of eventIds) {
      const ev = this.events.find((e) => e.id === eid);
      if (ev) await this.deliver(ev);
    }
  }

  /** 次の n 件の通知を送らない（取りこぼしの再現。照合で回復できることを確かめる） */
  dropNextEvents(n: number) {
    this.dropNext = n;
  }

  /** The next n API calls fail before Stripe starts on them. `match` limits this to `METHOD /path` */
  failNextApiCalls(n: number, status = 500, match?: RegExp) {
    this.failApi = { count: n, status, match };
  }

  /** Stripe does what the next n API calls ask for, but the connection breaks before the answer arrives */
  loseNextAnswers(n: number, match?: RegExp) {
    this.loseAnswers = { count: n, match };
  }

  /** Holds the next call that matches back until `answer()`. `asked` resolves when it has arrived */
  pauseNextApiCall(match: RegExp) {
    let arrived!: () => void;
    let answer!: () => void;
    const asked = new Promise<void>((resolve) => (arrived = resolve));
    const answered = new Promise<void>((resolve) => (answer = resolve));
    const before = this.whilePending;
    this.whilePending = async (call) => {
      if (!match.test(call)) return before?.(call);
      this.whilePending = before;
      arrived();
      await answered;
    };
    return { asked, answer };
  }

  /**
   * The renewal date arrives. The subscription moves into the past by the rest of its period, so the old period ends
   * now and the new one starts now. A failing card makes it past_due. If it still fails until the next renewal, the
   * retries are over and the subscription is unpaid (the setting that docs/OPERATIONS.md asks for): it gets invoices, but
   * they stay drafts. A subscription with an end date ends, and a schedule moves on to its next phase.
   */
  async advance(subscriptionId: string) {
    const sub = this.subscription(subscriptionId);
    if (sub.status === 'canceled') return sub;
    const item = sub.items.data[0];
    const shift = item.current_period_end - now();
    const schedule = sub.schedule ? this.schedules.get(sub.schedule) : undefined;
    sub.billing_cycle_anchor -= shift;
    item.current_period_start -= shift;
    item.current_period_end -= shift;
    if (sub.cancel_at) sub.cancel_at -= shift;
    if (schedule) {
      for (const p of schedule.phases) {
        p.start_date -= shift;
        p.end_date -= shift;
      }
      if (schedule.current_phase) {
        schedule.current_phase.start_date -= shift;
        schedule.current_phase.end_date -= shift;
      }
    }
    if (sub.pending_update) await this.dropPendingUpdate(sub);
    if (sub.status === 'past_due') {
      const inv = this.newestInvoice(sub);
      const paid = inv?.status === 'open' && (await this.collect(inv, sub));
      if (!paid) sub.status = 'unpaid';
    }

    if (sub.cancel_at_period_end || (sub.cancel_at && sub.cancel_at <= item.current_period_end)) {
      await this.end(sub);
      return sub;
    }

    if (schedule?.status === 'active' && schedule.current_phase!.end_date <= now()) {
      const next = schedule.phases.find((p) => p.start_date >= schedule.current_phase!.end_date);
      if (next) {
        schedule.current_phase = { start_date: next.start_date, end_date: next.end_date };
        item.price = clone(this.price(next.items[0]!.price));
        // "Metadata on a schedule's phase will update the underlying subscription's metadata when the phase is entered"
        sub.metadata = { ...sub.metadata, ...next.metadata };
        sub.default_tax_rates = next.default_tax_rates.map(taxRate);
      } else {
        await this.release(schedule);
      }
    }

    item.current_period_start = item.current_period_end;
    // Months and years differ in length, so an anchor moved by days no longer falls on the billing dates (after three
    // years with a leap day the next period would last one day). This is a billing date: count the next ones from it
    sub.billing_cycle_anchor = item.current_period_start;
    item.current_period_end = periodEnd(
      sub.billing_cycle_anchor,
      item.current_period_start,
      item.price,
    );
    await this.emit('customer.subscription.updated', sub);
    const inv = this.createDraft(sub, [this.fullLine(sub)], 'subscription_cycle');
    if (sub.status !== 'unpaid') this.finalize(inv);
    await this.emit('invoice.created', inv);
    if (sub.status !== 'unpaid') await this.collect(inv, sub);
    return sub;
  }

  /** 決済画面を通さずに契約を作る（二重の申込の再現） */
  async createSubscriptionDirect(customerId: string, priceId: string, metadata: Meta) {
    const sub = this.newSubscription(customerId, priceId, metadata);
    sub.default_payment_method = this.newCard(customerId).id;
    const inv = this.createInvoice(sub, [this.fullLine(sub)], 'subscription_create');
    this.pay(inv);
    sub.status = 'active';
    await this.emit('customer.subscription.created', sub);
    await this.emit('invoice.paid', inv);
    return sub;
  }

  /** 決済画面の支払い（ブラウザの代わりに試験から呼べる） */
  async completeCheckout(sessionId: string, outcome: 'success' | 'decline' = 'success') {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error(`no session ${sessionId}`);
    if (s.status !== 'open') return { ok: false as const, reason: s.status };
    if (outcome === 'decline') return { ok: false as const, reason: 'card_declined' };
    const data = this.sessionData.get(sessionId)!;
    const sub = this.newSubscription(s.customer, data.price, data.metadata, data.taxRates);
    // Assumption: the documentation says that Checkout saves the card, not where. It is known to be the subscription
    sub.default_payment_method = this.newCard(s.customer).id;
    const inv = this.createInvoice(sub, [this.fullLine(sub)], 'subscription_create');
    this.pay(inv);
    sub.status = 'active';
    s.status = 'complete';
    s.payment_status = 'paid';
    s.subscription = sub.id;
    s.url = null;
    await this.emit('checkout.session.completed', s);
    await this.emit('customer.subscription.created', sub);
    await this.emit('invoice.paid', inv);
    return {
      ok: true as const,
      subscription: sub,
      redirect: s.success_url.replace('{CHECKOUT_SESSION_ID}', s.id),
    };
  }

  /**
   * The customer enters another card in the portal, or chooses a saved one. That changes the default of the customer and
   * nothing else: the subscription keeps its own card, and open invoices wait for the next retry.
   */
  async updateCard(
    customerId: string,
    { works = true, saved }: { works?: boolean; saved?: string } = {},
  ) {
    const customer = this.customer(customerId);
    const card = saved ?? this.newCard(customerId, works).id;
    customer.invoice_settings.default_payment_method = card;
    await this.emit('customer.updated', customer);
    return card;
  }

  /** An operator chooses another card for the subscription in the Dashboard */
  async setCardInDashboard(subscriptionId: string, works = true) {
    const sub = this.subscription(subscriptionId);
    sub.default_payment_method = this.newCard(sub.customer, works).id;
    await this.emit('customer.subscription.updated', sub);
    return sub.default_payment_method;
  }

  /**
   * The customer pays on the hosted invoice page with a card that works. Stripe saves such a card only for a customer
   * without a default card, which ours have since their first synchronization.
   */
  async payOnInvoicePage(url: string) {
    const inv = [...this.invoices.values()].find((i) => i.hosted_invoice_url === url);
    if (!inv) throw new Error(`no invoice at ${url}`);
    if (inv.status === 'open')
      await this.collect(inv, this.subscription(subscriptionOf(inv)), { works: true });
  }

  /** An operator refunds the payment of an invoice in the Dashboard: a part of it, or what is left */
  async refundInDashboard(invoiceId: string, amount?: number) {
    const charge = this.charges.find((c) => c.invoice === invoiceId);
    if (!charge) throw new Error(`no payment for ${invoiceId}`);
    return this.refund(charge, amount);
  }

  /** The customer cancels outside our screens (Dashboard). Flexible billing sets `cancel_at` only */
  async cancelInDashboard(subscriptionId: string) {
    const sub = this.subscription(subscriptionId);
    sub.cancel_at = sub.items.data[0].current_period_end;
    sub.canceled_at = now();
    await this.emit('customer.subscription.updated', sub);
  }

  // -------------------------------------------------------------------------
  // Objects
  // -------------------------------------------------------------------------

  private customer(cid: string): Customer {
    const c = this.customers.get(cid);
    if (!c) throw missing('customer', cid);
    return c;
  }
  private newCard(customer: string, works = true): PaymentMethod {
    this.customer(customer);
    const card = { id: id('pm'), customer, works };
    this.paymentMethods.set(card.id, card);
    return card;
  }
  /** The card named in a request. It has to belong to the customer */
  private cardOf(customer: string, pm: unknown, param: string): string {
    const card = this.paymentMethods.get(String(pm));
    if (card?.customer !== customer)
      throw invalid(`No such PaymentMethod: '${String(pm)}'`, param, 'resource_missing');
    return card.id;
  }
  /** The card Stripe charges: the one of the subscription, then the default of the customer */
  private cardInForce(sub: Subscription): PaymentMethod | undefined {
    const pm =
      sub.default_payment_method ??
      this.customer(sub.customer).invoice_settings.default_payment_method;
    return pm ? this.paymentMethods.get(pm) : undefined;
  }
  private price(pid: string): Price {
    const p = this.prices.get(pid);
    if (!p) throw missing('price', pid);
    return p;
  }
  private subscription(sid: string): Subscription {
    const s = this.subscriptions.get(sid);
    if (!s) throw missing('subscription', sid);
    return s;
  }

  newProduct(p: { id?: string; name: string; description?: string; metadata?: Meta }): Product {
    const product: Product = {
      id: p.id ?? id('prod'),
      object: 'product',
      active: true,
      name: p.name,
      description: p.description ?? null,
      metadata: { ...p.metadata },
      created: now(),
      livemode: false,
    };
    this.products.set(product.id, product);
    return product;
  }

  newPrice(p: {
    id?: string;
    product: string;
    unit_amount: number;
    interval: BillingInterval;
    interval_count?: number;
    currency?: string;
    tax_behavior?: Price['tax_behavior'];
    lookup_key?: string | null;
    nickname?: string | null;
    metadata?: Meta;
  }): Price {
    const price: Price = {
      id: p.id ?? id('price'),
      object: 'price',
      active: true,
      billing_scheme: 'per_unit',
      currency: p.currency ?? 'jpy',
      unit_amount: p.unit_amount,
      tax_behavior: p.tax_behavior ?? 'inclusive',
      recurring: {
        interval: p.interval,
        interval_count: p.interval_count ?? 1,
        usage_type: 'licensed',
      },
      type: 'recurring',
      product: p.product,
      lookup_key: p.lookup_key ?? null,
      nickname: p.nickname ?? null,
      metadata: { ...p.metadata },
      created: now(),
      livemode: false,
    };
    this.prices.set(price.id, price);
    return price;
  }

  newPortalConfiguration(p: Partial<PortalConfiguration> = {}): PortalConfiguration {
    const c: PortalConfiguration = {
      id: id('bpc'),
      object: 'billing_portal.configuration',
      active: true,
      is_default: false,
      name: null,
      business_profile: { headline: null, privacy_policy_url: null, terms_of_service_url: null },
      default_return_url: null,
      features: {},
      metadata: {},
      created: now(),
      livemode: false,
      ...p,
    };
    this.portalConfigurations.set(c.id, c);
    return c;
  }

  private newSubscription(
    customer: string,
    priceId: string,
    metadata: Meta,
    taxRates: string[] = [],
  ): Subscription {
    this.customer(customer);
    const price = this.price(priceId);
    const t = now();
    const sid = id('sub');
    const sub: Subscription = {
      id: sid,
      object: 'subscription',
      customer,
      status: 'incomplete',
      billing_mode: { type: 'flexible' },
      billing_cycle_anchor: t,
      cancel_at: null,
      cancel_at_period_end: false,
      canceled_at: null,
      collection_method: 'charge_automatically',
      ended_at: null,
      items: {
        object: 'list',
        data: [
          {
            id: id('si'),
            object: 'subscription_item',
            current_period_start: t,
            current_period_end: periodEnd(t, t, price),
            metadata: {},
            price: clone(price),
            quantity: 1,
            subscription: sid,
          },
        ],
        has_more: false,
        total_count: 1,
      },
      default_tax_rates: taxRates.map(taxRate),
      default_payment_method: null,
      metadata: { ...metadata },
      latest_invoice: null,
      pending_update: null,
      schedule: null,
      created: t + this.subscriptions.size, // 作成順を区別する
      livemode: false,
    };
    this.subscriptions.set(sub.id, sub);
    return sub;
  }

  private line(
    sub: Subscription,
    price: Price,
    amount: number,
    period: { start: number; end: number },
    proration: boolean,
    description: string,
  ): InvoiceLine {
    return {
      id: id('il'),
      object: 'line_item',
      amount,
      currency: price.currency,
      description,
      period,
      parent: {
        type: 'subscription_item_details',
        subscription_item_details: {
          subscription: sub.id,
          subscription_item: sub.items.data[0].id,
          proration,
        },
      },
      pricing: {
        type: 'price_details',
        price_details: { price: price.id, product: price.product },
      },
      quantity: 1,
    };
  }

  /** One full period at the current price */
  private fullLine(sub: Subscription): InvoiceLine {
    const item = sub.items.data[0];
    return this.line(
      sub,
      item.price,
      item.price.unit_amount,
      { start: item.current_period_start, end: item.current_period_end },
      false,
      `1 × ${this.label(item.price)}`,
    );
  }

  /**
   * A change of price: the invoice lines and the new billing period. The preview and the real change use this same
   * calculation, as Stripe promises for the same proration date.
   *
   * - The unused time of the old price is credited, by the second.
   * - Same billing period: the rest of the period is charged at the new price.
   * - Restarted period (`billing_cycle_anchor=now`): one full period of the new price is charged.
   */
  private change(sub: Subscription, to: Price, prorationDate: number, restart: boolean) {
    const item = sub.items.data[0];
    const { current_period_start: start, current_period_end: end } = item;
    if (prorationDate < start || prorationDate > end)
      throw invalid(
        'The proration date must be within the current billing period of the subscription.',
        'proration_date',
      );
    const rest = (end - prorationDate) / (end - start);
    const unused = { start: prorationDate, end };
    const credit = this.line(
      sub,
      item.price,
      -Math.round(item.price.unit_amount * rest),
      unused,
      true,
      `Unused time on ${this.label(item.price)}`,
    );
    if (!restart)
      return {
        lines: [
          credit,
          this.line(
            sub,
            to,
            Math.round(to.unit_amount * rest),
            unused,
            true,
            `Remaining time on ${this.label(to)}`,
          ),
        ],
        period: { start, end },
        anchor: sub.billing_cycle_anchor,
      };
    const t = now();
    const period = { start: t, end: periodEnd(t, t, to) };
    return {
      lines: [credit, this.line(sub, to, to.unit_amount, period, false, `1 × ${this.label(to)}`)],
      period,
      anchor: t,
    };
  }

  private label(price: Price): string {
    return `${this.products.get(price.product)?.name ?? price.id}（${price.recurring.interval}）`;
  }

  /** Total, balance and amount due of an invoice. A negative total becomes credit for later invoices */
  private amounts(customer: Customer, lines: InvoiceLine[]) {
    const total = lines.reduce((s, l) => s + l.amount, 0);
    const used = total > 0 ? Math.min(total, Math.max(0, -customer.balance)) : total;
    return {
      subtotal: total,
      total,
      starting_balance: customer.balance,
      ending_balance: customer.balance + used,
      amount_due: Math.max(0, total - Math.max(0, used)),
    };
  }

  private createInvoice(sub: Subscription, lines: InvoiceLine[], reason: string): Invoice {
    return this.finalize(this.createDraft(sub, lines, reason));
  }

  private createDraft(sub: Subscription, lines: InvoiceLine[], reason: string): Invoice {
    this.invoiceSeq += 1;
    const a = this.amounts(this.customer(sub.customer), lines);
    const item = sub.items.data[0];
    const inv: Invoice = {
      id: id('in'),
      object: 'invoice',
      customer: sub.customer,
      parent: {
        type: 'subscription_details',
        subscription_details: { subscription: sub.id, metadata: { ...sub.metadata } },
      },
      number: null,
      status: 'draft',
      currency: 'jpy',
      ...a,
      ending_balance: null,
      amount_paid: 0,
      amount_remaining: a.amount_due,
      attempt_count: 0,
      billing_reason: reason,
      lines: { object: 'list', data: lines, has_more: false, total_count: lines.length },
      period_start: item.current_period_start,
      period_end: item.current_period_end,
      hosted_invoice_url: null,
      invoice_pdf: null,
      created: now() + this.invoiceSeq,
      livemode: false,
    };
    this.invoices.set(inv.id, inv);
    sub.latest_invoice = inv.id;
    return inv;
  }

  /** The invoice gets its number and its page, and uses up the credit of the customer */
  private finalize(inv: Invoice): Invoice {
    this.invoiceNumber += 1;
    const customer = this.customer(inv.customer);
    const a = this.amounts(customer, inv.lines.data);
    customer.balance = a.ending_balance;
    return Object.assign(inv, a, {
      amount_remaining: a.amount_due,
      status: 'open',
      number: `TEST-${String(this.invoiceNumber).padStart(4, '0')}`,
      hosted_invoice_url: `${this.url}/invoice/${this.invoiceNumber}`,
    } satisfies Partial<Invoice>);
  }

  /** The invoice that decides the status of the subscription: "the most recent non-voided invoice" */
  private newestInvoice(sub: Subscription): Invoice | undefined {
    return [...this.invoices.values()]
      .filter((i) => subscriptionOf(i) === sub.id && i.status !== 'void')
      .sort((a, b) => b.created - a.created)[0];
  }

  private pay(inv: Invoice) {
    inv.attempt_count += 1;
    inv.status = 'paid';
    inv.amount_paid = inv.amount_due;
    inv.amount_remaining = 0;
    if (inv.amount_due > 0)
      this.charges.push({
        id: id('ch'),
        payment_intent: id('pi'),
        customer: inv.customer,
        invoice: inv.id,
        amount: inv.amount_due,
        refunded: 0,
        created: now(),
      });
  }

  /** Several refunds are possible until nothing is left of the payment */
  private async refund(charge: Charge, amount = charge.amount - charge.refunded) {
    const left = charge.amount - charge.refunded;
    if (left <= 0)
      throw invalid(
        `Charge ${charge.id} has already been refunded.`,
        undefined,
        'charge_already_refunded',
      );
    if (!(amount > 0 && amount <= left))
      throw invalid(
        `Refund amount (¥${amount}) is greater than unrefunded amount on charge (¥${left})`,
        'amount',
      );
    charge.refunded += amount;
    const r = { id: id('re'), charge: charge.id, amount, invoice: charge.invoice };
    this.refunds.push(r);
    await this.emit('charge.refunded', chargeObject(charge));
    return r;
  }

  /**
   * One attempt to pay an open invoice: at the renewal, as a retry, by API or on the hosted invoice page. A change that
   * waited for this payment is applied.
   */
  private async collect(
    inv: Invoice,
    sub: Subscription,
    card: { works: boolean } | undefined = this.cardInForce(sub),
  ): Promise<boolean> {
    const waiting = !!sub.pending_update && sub.latest_invoice === inv.id;
    if (inv.amount_due > 0 && !card?.works) {
      inv.attempt_count += 1;
      await this.emit('invoice.payment_failed', inv);
      if (sub.status === 'active' && !waiting) {
        sub.status = 'past_due';
        await this.emit('customer.subscription.updated', sub);
      }
      return false;
    }
    this.pay(inv);
    if (waiting) this.applyPendingUpdate(sub, inv);
    await this.emit('invoice.paid', inv);
    const settled =
      (sub.status === 'past_due' || sub.status === 'unpaid') && this.newestInvoice(sub) === inv;
    if (settled) sub.status = 'active';
    if (waiting || settled) await this.emit('customer.subscription.updated', sub);
    return true;
  }

  private readonly pendingChanges = new Map<
    string,
    { price: string; metadata: Meta; change: ReturnType<FakeStripe['change']> }
  >();

  private applyPendingUpdate(sub: Subscription, inv: Invoice) {
    const p = this.pendingChanges.get(sub.id)!;
    this.pendingChanges.delete(sub.id);
    sub.pending_update = null;
    this.applyChange(sub, this.price(p.price), p.change, p.metadata);
    sub.latest_invoice = inv.id;
  }

  /** The invoice of an unpaid change becomes void when the change expires or another one replaces it */
  private async dropPendingUpdate(sub: Subscription) {
    sub.pending_update = null;
    this.pendingChanges.delete(sub.id);
    const inv = sub.latest_invoice ? this.invoices.get(sub.latest_invoice) : undefined;
    if (inv?.status === 'open' && inv.billing_reason === 'subscription_update') {
      inv.status = 'void';
      await this.emit('invoice.voided', inv);
    }
  }

  private applyChange(
    sub: Subscription,
    price: Price,
    change: ReturnType<FakeStripe['change']>,
    metadata: Meta,
  ) {
    const item = sub.items.data[0];
    item.price = clone(price);
    item.current_period_start = change.period.start;
    item.current_period_end = change.period.end;
    sub.billing_cycle_anchor = change.anchor;
    sub.metadata = { ...sub.metadata, ...metadata };
  }

  private async end(sub: Subscription) {
    if (sub.schedule) await this.release(this.schedules.get(sub.schedule)!);
    sub.status = 'canceled';
    // 更新日が来た＝今終わった（試験では期間を進めるので、終了の時刻は今にする）
    sub.ended_at = now();
    sub.canceled_at = sub.canceled_at ?? now();
    sub.cancel_at_period_end = false;
    await this.emit('customer.subscription.deleted', sub);
  }

  private async release(s: Schedule) {
    const sub = s.subscription ? this.subscriptions.get(s.subscription) : undefined;
    s.status = 'released';
    s.released_at = now();
    s.released_subscription = s.subscription;
    s.subscription = null;
    s.current_phase = null;
    if (sub) sub.schedule = null;
    await this.emit('subscription_schedule.released', s);
  }

  private async emit(type: string, object: object) {
    const ev = {
      id: id('evt'),
      object: 'event',
      type,
      created: now(),
      livemode: false,
      api_version: STRIPE_API_VERSION,
      data: { object: clone(object) },
    };
    const sent: SentEvent = {
      id: ev.id,
      type,
      created: ev.created,
      body: JSON.stringify(ev),
      deliveries: [],
    };
    this.events.push(sent);
    if (this.dropNext > 0) {
      this.dropNext -= 1;
      return;
    }
    if (this.hold) {
      this.held.push(sent);
      return;
    }
    await this.deliver(sent);
  }

  /** To the receiver given to the constructor, and to the webhook endpoints that listen for this type */
  private async deliver(ev: SentEvent) {
    const targets = [...this.webhookEndpoints.values()]
      .filter(
        (e) =>
          e.status === 'enabled' &&
          (e.enabled_events.includes('*') || e.enabled_events.includes(ev.type)),
      )
      .map((e) => ({ url: e.url, secret: this.endpointSecrets.get(e.id)! }));
    if (this.webhook) targets.push(this.webhook);
    for (const t of targets) await this.deliverTo(t, ev);
  }

  private async deliverTo(target: { url: string; secret: string }, ev: SentEvent) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      let status = 0;
      try {
        const res = await fetch(target.url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'stripe-signature': signStripePayload(ev.body, target.secret, now()),
          },
          body: ev.body,
          signal: AbortSignal.timeout(10_000),
        });
        status = res.status;
        await res.text();
      } catch {
        status = 0;
      }
      ev.deliveries.push({ at: Date.now(), status });
      if (status >= 200 && status < 300) return;
      await new Promise((r) => setTimeout(r, 300 * attempt));
    }
  }

  // -------------------------------------------------------------------------
  // HTTP
  // -------------------------------------------------------------------------

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    const u = new URL(req.url ?? '/', 'http://x');
    const path = u.pathname;
    const method = req.method ?? 'GET';
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const html = (status: number, body: string) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>テスト決済</title><style>body{font-family:sans-serif;max-width:480px;margin:40px auto;padding:0 16px}button{display:block;width:100%;margin:12px 0;padding:12px;font-size:16px}.note{color:#a00}</style></head><body>${body}</body></html>`,
      );
    };
    const redirect = (to: string) => {
      res.writeHead(303, { location: to });
      res.end();
    };

    // --- Test controls ---
    if (path.startsWith('/_control/')) {
      const body = raw ? (JSON.parse(raw) as Obj) : {};
      const what = path.slice('/_control/'.length);
      if (what === 'state' && method === 'GET')
        return json(200, {
          customers: [...this.customers.values()],
          paymentMethods: [...this.paymentMethods.values()],
          subscriptions: [...this.subscriptions.values()],
          schedules: [...this.schedules.values()],
          invoices: [...this.invoices.values()],
          charges: this.charges,
          refunds: this.refunds,
          events: this.events.map((e) => ({ id: e.id, type: e.type, deliveries: e.deliveries })),
        });
      if (what === 'card') {
        this.setCardFails(String(body.customer), !!body.fails);
        return json(200, { ok: true });
      }
      if (what === 'update-card') {
        await this.updateCard(String(body.customer), { works: !body.fails });
        return json(200, { ok: true });
      }
      if (what === 'advance') return json(200, await this.advance(String(body.subscription)));
      if (what === 'refund') {
        const amount = body.amount === undefined ? undefined : Number(body.amount);
        return json(200, await this.refundInDashboard(String(body.invoice), amount));
      }
      if (what === 'hold') {
        this.setHold(!!body.hold);
        return json(200, { ok: true });
      }
      if (what === 'flush')
        return json(200, {
          delivered: await this.flush(body.order === 'reverse' ? 'reverse' : 'forward'),
        });
      if (what === 'resend') {
        const ids = Array.isArray(body.eventIds)
          ? (body.eventIds as string[])
          : this.events.slice(-Number(body.last ?? 1)).map((e) => e.id);
        await this.resend(ids);
        return json(200, { resent: ids });
      }
      if (what === 'drop') {
        this.dropNextEvents(Number(body.count ?? 1));
        return json(200, { ok: true });
      }
      if (what === 'fail-api') {
        this.failNextApiCalls(Number(body.count ?? 1), Number(body.status ?? 500));
        return json(200, { ok: true });
      }
      if (what === 'create-subscription')
        return json(
          200,
          await this.createSubscriptionDirect(
            String(body.customer),
            String(body.price),
            (body.metadata as Meta) ?? {},
          ),
        );
      if (what === 'complete-checkout')
        return json(
          200,
          await this.completeCheckout(
            String(body.session),
            body.outcome === 'decline' ? 'decline' : 'success',
          ),
        );
      return json(404, { error: 'unknown control' });
    }

    // --- Pages for the browser ---
    const checkoutPage = path.match(/^\/checkout\/(cs_test_[a-f0-9]+)(\/pay)?$/);
    if (checkoutPage) {
      const s = this.sessions.get(checkoutPage[1]!);
      if (!s) return html(404, '<p>見つかりません</p>');
      if (checkoutPage[2] && method === 'POST') {
        const form = parseForm(raw);
        const r = await this.completeCheckout(
          s.id,
          form.outcome === 'decline' ? 'decline' : 'success',
        );
        if (r.ok) return redirect(r.redirect);
        if (r.reason !== 'card_declined') return html(410, '<p>この決済画面は使えません。</p>');
        return html(
          402,
          this.checkoutHtml(s, 'カードが拒否されました。別のカードをお試しください。'),
        );
      }
      if (s.status !== 'open') return html(410, '<p>この決済画面は使えません。</p>');
      return html(200, this.checkoutHtml(s, ''));
    }
    const portalPage = path.match(/^\/portal\/(cus_[a-f0-9]+)(\/update-card)?$/);
    if (portalPage) {
      const c = this.customers.get(portalPage[1]!);
      if (!c) return html(404, '<p>見つかりません</p>');
      const back = u.searchParams.get('return') ?? '';
      if (portalPage[2] && method === 'POST') {
        await this.updateCard(c.id, { works: parseForm(raw).outcome !== 'decline' });
        return redirect(`/portal/${c.id}?return=${encodeURIComponent(back)}&updated=1`);
      }
      const subs = [...this.subscriptions.values()].filter((x) => x.customer === c.id);
      const open = [...this.invoices.values()].filter(
        (i) => i.customer === c.id && i.status === 'open',
      );
      return html(
        200,
        `<h1>テスト用の管理画面</h1><p>${escapeHtml(c.name ?? '')}</p>` +
          (u.searchParams.get('updated') ? '<p role="status">支払い方法を更新しました。</p>' : '') +
          `<ul>${subs.map((x) => `<li>${escapeHtml(this.label(x.items.data[0].price))}：${x.status}${x.cancel_at_period_end || x.cancel_at ? '（解約予約）' : ''}</li>`).join('')}</ul>` +
          `<p>未払いの請求：${open.length}件</p>` +
          [
            ['success', '有効なテストカード'],
            ['decline', '支払いに失敗するテストカード'],
          ]
            .map(
              ([outcome, card]) =>
                `<form method="post" action="/portal/${c.id}/update-card?return=${encodeURIComponent(back)}"><input type="hidden" name="outcome" value="${outcome}"><button type="submit">支払い方法を更新する（${card}）</button></form>`,
            )
            .join('') +
          `<p><a href="${escapeHtml(back)}">サービスに戻る</a></p>`,
      );
    }
    const invoicePage = path.match(/^\/invoice\/(\d+)(\/pay)?$/);
    if (invoicePage) {
      const inv = [...this.invoices.values()].find((i) =>
        i.hosted_invoice_url?.endsWith(`/invoice/${invoicePage[1]}`),
      );
      if (!inv) return html(404, '<p>見つかりません</p>');
      if (invoicePage[2] && method === 'POST') {
        await this.payOnInvoicePage(inv.hosted_invoice_url!);
        return redirect(`/invoice/${invoicePage[1]}`);
      }
      return html(
        200,
        `<h1>テスト用の請求書 ${invoicePage[1]}</h1><p>${inv.total.toLocaleString('ja-JP')}円：${inv.status}</p>` +
          (inv.status === 'open'
            ? `<form method="post" action="/invoice/${invoicePage[1]}/pay"><button type="submit">支払う（有効なテストカード）</button></form>`
            : ''),
      );
    }

    // --- API ---
    if (!path.startsWith('/v1/'))
      return json(404, { error: { type: 'invalid_request_error', message: 'not found' } });
    const auth = req.headers.authorization ?? '';
    if (!/^Bearer (sk|rk)_test_/.test(auth))
      return json(401, {
        error: { type: 'invalid_request_error', message: 'Invalid API Key provided' },
      });
    const version = req.headers['stripe-version'];
    if (version !== STRIPE_API_VERSION)
      return json(400, {
        error: {
          type: 'invalid_request_error',
          message: `This fake Stripe only knows version ${STRIPE_API_VERSION}, not ${String(version)}`,
        },
      });
    const idem = (req.headers['idempotency-key'] as string | undefined) ?? null;
    const rawParams = method === 'GET' ? u.search.slice(1) : raw;
    const params = parseForm(rawParams);
    this.apiCalls.push({
      method,
      path,
      key: auth.slice('Bearer '.length),
      idempotencyKey: idem,
      params,
    });
    const call = `${method} ${path}`;
    await this.whilePending?.(call);
    if (this.failApi.count > 0 && (!this.failApi.match || this.failApi.match.test(call))) {
      this.failApi.count -= 1;
      return json(this.failApi.status, { error: { type: 'api_error', message: '試験用の障害' } });
    }
    const lost = () => {
      const { count, match } = this.loseAnswers;
      if (count === 0 || (match && !match.test(call))) return false;
      this.loseAnswers.count -= 1;
      return true;
    };
    // Stripe ignores the keys of GET and DELETE
    const key = method === 'POST' ? idem : null;
    const prev = key ? this.idempotency.get(key) : undefined;
    if (prev) {
      if (prev.path !== path || prev.params !== rawParams)
        return json(400, {
          error: {
            type: 'idempotency_error',
            message: `Keys for idempotent requests can only be used with the same parameters they were first used with. Try using a key other than '${key}' if you meant to execute a different request.`,
          },
        });
      if (lost()) return void res.destroy();
      res.writeHead(prev.status, {
        'content-type': 'application/json',
        'idempotent-replayed': 'true',
      });
      res.end(prev.body);
      return;
    }
    let status = 200;
    let body: unknown;
    try {
      body = await this.api(method, path, params);
    } catch (err) {
      if (!(err instanceof ApiFailure)) throw err;
      status = err.status;
      body = { error: err.body };
    }
    const text = JSON.stringify(body);
    // A request that fails validation never started, so its key stays free. A declined card is a result
    if (key && (status === 200 || status === 402))
      this.idempotency.set(key, { path, params: rawParams, status, body: text });
    if (lost()) return void res.destroy();
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(text);
  }

  private checkoutHtml(s: Session, error: string) {
    const price = this.price(this.sessionData.get(s.id)!.price);
    const every = price.recurring.interval === 'year' ? '年額' : '月額';
    return `<h1>テスト決済</h1><p>試験用の決済画面です（実際には請求されません）。</p>
<p>${escapeHtml(this.products.get(price.product)?.name ?? price.id)}：${every}${price.unit_amount.toLocaleString('ja-JP')}円（税込）</p>
${error ? `<p class="note" role="alert">${error}</p>` : ''}
<p>${escapeHtml(s.custom_text.submit?.message ?? '')}</p>
<form method="post" action="/checkout/${s.id}/pay"><input type="hidden" name="outcome" value="success"><button type="submit">支払う（有効なテストカード）</button></form>
<form method="post" action="/checkout/${s.id}/pay"><input type="hidden" name="outcome" value="decline"><button type="submit">支払う（拒否されるテストカード）</button></form>
<p><a href="${escapeHtml(s.cancel_url ?? '')}">戻る</a></p>`;
  }

  /** Replace IDs with objects where the request asked for it (`expand[]=schedule`) */
  private expandSubscription(sub: Subscription, expand: string[]) {
    const out: Obj = { ...sub };
    for (const e of expand) {
      if (e === 'latest_invoice')
        out.latest_invoice = sub.latest_invoice ? this.invoices.get(sub.latest_invoice)! : null;
      else if (e === 'schedule')
        out.schedule = sub.schedule ? this.schedules.get(sub.schedule)! : null;
      else throw invalid(`This property cannot be expanded (${e}).`, 'expand');
    }
    return out;
  }

  private list<T extends { id: string }>(items: T[], p: Obj) {
    const limit = Number(p.limit ?? 10);
    if (!(limit >= 1 && limit <= 100)) throw invalid('Invalid limit', 'limit');
    let from = 0;
    if (p.starting_after) {
      const i = items.findIndex((x) => x.id === p.starting_after);
      if (i < 0) throw missing('object', String(p.starting_after));
      from = i + 1;
    }
    return {
      object: 'list',
      data: items.slice(from, from + limit),
      has_more: items.length > from + limit,
    };
  }

  private async api(method: string, path: string, p: Obj): Promise<unknown> {
    let m: RegExpMatchArray | null;
    const get = method === 'GET';
    const post = method === 'POST';

    // --- Customers ---
    if (post && path === '/v1/customers') {
      only(p, ['name', 'email', 'preferred_locales', 'metadata']);
      const c: Customer = {
        id: id('cus'),
        object: 'customer',
        name: (p.name as string) ?? null,
        email: (p.email as string) ?? null,
        preferred_locales: values(p.preferred_locales),
        balance: 0,
        metadata: (p.metadata as Meta) ?? {},
        invoice_settings: { default_payment_method: null },
        created: now(),
      };
      this.customers.set(c.id, c);
      return c;
    }
    if ((m = path.match(/^\/v1\/customers\/([^/]+)$/))) {
      const c = this.customer(m[1]!);
      if (post) {
        only(p, ['invoice_settings']);
        const settings = (p.invoice_settings ?? {}) as Obj;
        only(settings, ['default_payment_method'], 'invoice_settings');
        c.invoice_settings.default_payment_method = this.cardOf(
          c.id,
          settings.default_payment_method,
          'invoice_settings[default_payment_method]',
        );
        await this.emit('customer.updated', c);
      }
      return c;
    }

    // --- Products and prices ---
    if (post && path === '/v1/products') {
      only(p, ['id', 'name', 'description', 'metadata', 'active']);
      if (!p.name) throw invalid('Missing required param: name.', 'name', 'parameter_missing');
      if (p.id && this.products.has(String(p.id)))
        throw invalid('Product already exists.', 'id', 'resource_already_exists');
      return this.newProduct({
        id: p.id as string | undefined,
        name: String(p.name),
        description: p.description as string | undefined,
        metadata: p.metadata as Meta | undefined,
      });
    }
    if ((m = path.match(/^\/v1\/products\/([^/]+)$/))) {
      const product = this.products.get(m[1]!);
      if (!product) throw missing('product', m[1]!);
      if (post) {
        only(p, ['name', 'description', 'metadata', 'active']);
        if (p.name !== undefined) product.name = String(p.name);
        if (p.description !== undefined) product.description = String(p.description) || null;
        if (p.active !== undefined) product.active = p.active === 'true';
        if (p.metadata) product.metadata = { ...product.metadata, ...(p.metadata as Meta) };
      }
      return product;
    }
    if (get && path === '/v1/prices') {
      only(p, ['active', 'lookup_keys', 'product', 'limit', 'starting_after', 'currency', 'type']);
      const keys = values(p.lookup_keys);
      if (keys.length > 10) throw invalid('At most 10 lookup keys', 'lookup_keys');
      return this.list(
        [...this.prices.values()].filter(
          (x) =>
            (p.active === undefined || x.active === (p.active === 'true')) &&
            (!p.product || x.product === p.product) &&
            (!keys.length || (x.lookup_key !== null && keys.includes(x.lookup_key))),
        ),
        p,
      );
    }
    if (post && path === '/v1/prices') {
      only(p, [
        'currency',
        'product',
        'unit_amount',
        'recurring',
        'tax_behavior',
        'lookup_key',
        'transfer_lookup_key',
        'nickname',
        'metadata',
        'active',
      ]);
      const recurring = (p.recurring ?? {}) as Obj;
      only(recurring, ['interval', 'interval_count'], 'recurring');
      if (!this.products.has(String(p.product))) throw missing('product', String(p.product));
      this.takeLookupKey(p);
      return this.newPrice({
        product: String(p.product),
        unit_amount: Number(p.unit_amount),
        currency: String(p.currency),
        interval: recurring.interval as BillingInterval,
        interval_count: Number(recurring.interval_count ?? 1),
        tax_behavior: (p.tax_behavior as Price['tax_behavior']) ?? 'unspecified',
        lookup_key: (p.lookup_key as string) ?? null,
        nickname: (p.nickname as string) ?? null,
        metadata: p.metadata as Meta | undefined,
      });
    }
    if ((m = path.match(/^\/v1\/prices\/([^/]+)$/))) {
      const price = this.price(m[1]!);
      if (post) {
        only(p, [
          'active',
          'lookup_key',
          'transfer_lookup_key',
          'nickname',
          'metadata',
          'tax_behavior',
        ]);
        if (p.tax_behavior !== undefined && price.tax_behavior !== 'unspecified')
          throw invalid('You cannot change tax_behavior once it is set', 'tax_behavior');
        this.takeLookupKey(p, price.id);
        if (p.lookup_key !== undefined) price.lookup_key = String(p.lookup_key) || null;
        if (p.active !== undefined) price.active = p.active === 'true';
        if (p.nickname !== undefined) price.nickname = String(p.nickname) || null;
        if (p.tax_behavior !== undefined)
          price.tax_behavior = p.tax_behavior as Price['tax_behavior'];
        if (p.metadata) price.metadata = { ...price.metadata, ...(p.metadata as Meta) };
      }
      return price;
    }

    // --- Checkout ---
    if (post && path === '/v1/checkout/sessions') return this.createSession(p);
    if (get && path === '/v1/checkout/sessions') {
      only(p, ['customer', 'status', 'limit', 'starting_after']);
      return this.list(
        [...this.sessions.values()]
          .filter((s) => !p.customer || s.customer === p.customer)
          .filter((s) => !p.status || s.status === p.status)
          .reverse(),
        p,
      );
    }
    if ((m = path.match(/^\/v1\/checkout\/sessions\/([^/]+)(\/expire)?$/))) {
      const s = this.sessions.get(m[1]!);
      if (!s) throw missing('checkout.session', m[1]!);
      if (m[2] && post) {
        if (s.status !== 'open')
          throw invalid('Only Checkout Sessions with a status of open can be expired');
        s.status = 'expired';
        s.url = null;
        await this.emit('checkout.session.expired', s);
      }
      return s;
    }

    // --- Customer portal ---
    if (post && path === '/v1/billing_portal/sessions') {
      only(p, ['customer', 'return_url', 'locale', 'configuration']);
      const c = this.customer(String(p.customer ?? ''));
      if (p.configuration) {
        if (!this.portalConfigurations.get(String(p.configuration))?.active)
          throw missing('configuration', String(p.configuration));
      } else if (![...this.portalConfigurations.values()].some((x) => x.is_default)) {
        throw invalid(
          'No configuration provided and your test mode default configuration has not been created. Provide a configuration or create your default by saving your customer portal settings in test mode at https://dashboard.stripe.com/test/settings/billing/portal.',
        );
      }
      return {
        id: id('bps'),
        object: 'billing_portal.session',
        customer: c.id,
        configuration: p.configuration ?? null,
        locale: p.locale ?? null,
        return_url: p.return_url ?? null,
        url: `${this.url}/portal/${c.id}?return=${encodeURIComponent(String(p.return_url ?? ''))}`,
      };
    }
    if (path === '/v1/billing_portal/configurations') {
      if (get) {
        only(p, ['active', 'is_default', 'limit', 'starting_after']);
        return this.list(
          [...this.portalConfigurations.values()].filter(
            (c) =>
              (p.active === undefined || c.active === (p.active === 'true')) &&
              (p.is_default === undefined || c.is_default === (p.is_default === 'true')),
          ),
          p,
        );
      }
      if (!p.features) throw invalid('Missing required param: features.', 'features');
      return this.writePortalConfiguration(this.newPortalConfiguration(), p);
    }
    if ((m = path.match(/^\/v1\/billing_portal\/configurations\/([^/]+)$/))) {
      const c = this.portalConfigurations.get(m[1]!);
      if (!c) throw missing('configuration', m[1]!);
      return post ? this.writePortalConfiguration(c, p) : c;
    }

    // --- Tax rates ---
    if (get && (m = path.match(/^\/v1\/tax_rates\/([^/]+)$/))) {
      const rate = this.taxRates.get(m[1]!);
      if (!rate) throw missing('tax_rate', m[1]!);
      return rate;
    }

    // --- Webhook endpoints ---
    if (path === '/v1/webhook_endpoints') {
      if (get) return this.list([...this.webhookEndpoints.values()], p);
      only(p, ['url', 'enabled_events', 'api_version', 'description', 'metadata']);
      if (!values(p.enabled_events).length)
        throw invalid('Missing required param: enabled_events.', 'enabled_events');
      const e: WebhookEndpoint = {
        id: id('we'),
        object: 'webhook_endpoint',
        api_version: (p.api_version as string) ?? null,
        description: (p.description as string) ?? null,
        enabled_events: values(p.enabled_events),
        metadata: (p.metadata as Meta) ?? {},
        status: 'enabled',
        url: String(p.url),
        created: now(),
        livemode: false,
      };
      const secret = `whsec_${randomBytes(16).toString('hex')}`;
      this.webhookEndpoints.set(e.id, e);
      this.endpointSecrets.set(e.id, secret);
      // The only answer that contains the secret
      return { ...e, secret };
    }
    if ((m = path.match(/^\/v1\/webhook_endpoints\/([^/]+)$/))) {
      const e = this.webhookEndpoints.get(m[1]!);
      if (!e) throw missing('webhook_endpoint', m[1]!);
      if (post) {
        only(p, ['url', 'enabled_events', 'disabled', 'description', 'metadata']);
        if (p.url !== undefined) e.url = String(p.url);
        if (p.enabled_events !== undefined) e.enabled_events = values(p.enabled_events);
        if (p.description !== undefined) e.description = String(p.description) || null;
        if (p.disabled !== undefined) e.status = p.disabled === 'true' ? 'disabled' : 'enabled';
        if (p.metadata) e.metadata = { ...e.metadata, ...(p.metadata as Meta) };
      }
      return e;
    }

    // --- Subscriptions ---
    if (get && path === '/v1/subscriptions') {
      only(p, ['customer', 'status', 'limit', 'starting_after', 'expand', 'price']);
      const expand = values(p.expand).map((e) => {
        if (!e.startsWith('data.')) throw invalid('Expand a list with data.*', 'expand');
        return e.slice('data.'.length);
      });
      const list = [...this.subscriptions.values()]
        .filter((s) => !p.customer || s.customer === p.customer)
        // Without `status=all` Stripe leaves out the canceled ones
        .filter((s) => p.status === 'all' || s.status !== 'canceled')
        .sort((a, b) => b.created - a.created);
      const page = this.list(list, p);
      return { ...page, data: page.data.map((s) => this.expandSubscription(s, expand)) };
    }
    if ((m = path.match(/^\/v1\/subscriptions\/([^/]+)$/))) {
      const sub = this.subscription(m[1]!);
      if (get) return this.expandSubscription(sub, values(p.expand));
      if (method === 'DELETE') {
        if (sub.status === 'canceled') throw missing('subscription', sub.id);
        sub.canceled_at = now();
        await this.end(sub);
        return sub;
      }
      return this.updateSubscription(sub, p);
    }

    // --- Subscription schedules ---
    if (post && path === '/v1/subscription_schedules') {
      // Assumption for our use: only `from_subscription`, which Stripe accepts with no other phase parameter
      only(p, ['from_subscription']);
      const sub = this.subscription(String(p.from_subscription));
      if (sub.schedule)
        throw invalid(
          `You cannot migrate a subscription that is already attached to a schedule: \`${sub.schedule}\`.`,
        );
      if (sub.status === 'canceled') throw invalid('The subscription is canceled.');
      const item = sub.items.data[0];
      const phase: Phase = {
        start_date: item.current_period_start,
        end_date: item.current_period_end,
        items: [{ price: item.price.id, quantity: 1 }],
        metadata: {},
        discounts: [],
        default_tax_rates: sub.default_tax_rates.map((t) => t.id),
        proration_behavior: 'create_prorations',
      };
      const s: Schedule = {
        id: id('sub_sched'),
        object: 'subscription_schedule',
        status: 'active',
        customer: sub.customer,
        subscription: sub.id,
        released_subscription: null,
        released_at: null,
        current_phase: { start_date: phase.start_date, end_date: phase.end_date },
        phases: [phase],
        end_behavior: 'release',
        metadata: {},
        created: now(),
        livemode: false,
      };
      this.schedules.set(s.id, s);
      sub.schedule = s.id;
      await this.emit('subscription_schedule.created', s);
      return s;
    }
    if ((m = path.match(/^\/v1\/subscription_schedules\/([^/]+)(\/release)?$/))) {
      const s = this.schedules.get(m[1]!);
      if (!s) throw missing('subscription_schedule', m[1]!);
      if (get) return s;
      if (s.status !== 'active')
        throw invalid(
          `You cannot update or release a subscription schedule that is ${s.status}.`,
          undefined,
          'resource_invalid_state',
        );
      if (m[2]) {
        only(p, ['preserve_cancel_date']);
        await this.release(s);
        return s;
      }
      return this.updateSchedule(s, p);
    }

    // --- Invoices, payments, refunds ---
    if (post && path === '/v1/invoices/create_preview') return this.preview(p);
    if (get && path === '/v1/invoices') {
      only(p, ['customer', 'limit', 'starting_after', 'status', 'subscription', 'expand']);
      const expand = values(p.expand);
      if (expand.some((e) => e !== 'data.payments'))
        throw invalid(`This fake only expands data.payments (${expand.join()}).`, 'expand');
      if (expand.length && this.refusePaymentsOfInvoices)
        throw invalid('This property cannot be expanded (data.payments).', 'expand');
      const page = this.list(
        [...this.invoices.values()]
          .filter((i) => !p.customer || i.customer === p.customer)
          .sort((a, b) => b.created - a.created),
        p,
      );
      if (!expand.length) return page;
      const paymentsOf = (i: Invoice) =>
        this.charges.filter((c) => c.invoice === i.id).map(invoicePayment);
      const data = page.data.map((i) => ({
        ...i,
        payments: { object: 'list', data: paymentsOf(i), has_more: false },
      }));
      return { ...page, data };
    }
    if (get && (m = path.match(/^\/v1\/invoices\/([^/]+)$/))) {
      const inv = this.invoices.get(m[1]!);
      if (!inv) throw missing('invoice', m[1]!);
      return inv;
    }
    if (post && (m = path.match(/^\/v1\/invoices\/([^/]+)\/(finalize|pay)$/))) {
      const inv = this.invoices.get(m[1]!);
      if (!inv) throw missing('invoice', m[1]!);
      const sub = this.subscription(subscriptionOf(inv));
      // Stripe has more parameters. We rely on what it does without them
      only(p, []);
      if (m[2] === 'finalize') {
        if (inv.status !== 'draft')
          throw invalid("This invoice is already finalized, you can't re-finalize it.");
        this.finalize(inv);
        await this.emit('invoice.finalized', inv);
        // "If no amount is due after the customer's credit balance is applied, the invoice is marked `status=paid`"
        if (inv.amount_due === 0) await this.collect(inv, sub);
        return inv;
      }
      if (inv.status === 'paid') throw invalid('Invoice is already paid');
      if (inv.status !== 'open')
        throw invalid(`This fake only pays open invoices, not one that is ${inv.status}`);
      if (!(await this.collect(inv, sub)))
        throw new ApiFailure(402, {
          type: 'card_error',
          code: 'card_declined',
          message: 'Your card was declined.',
        });
      return inv;
    }
    if (get && path === '/v1/invoice_payments') {
      only(p, ['invoice', 'status', 'payment', 'limit', 'starting_after']);
      return this.list(
        this.charges.filter((c) => !p.invoice || c.invoice === p.invoice).map(invoicePayment),
        p,
      );
    }
    if (get && path === '/v1/charges') {
      only(p, ['customer', 'limit', 'starting_after']);
      return this.list(
        this.charges
          .filter((c) => !p.customer || c.customer === p.customer)
          .map(chargeObject)
          .reverse(),
        p,
      );
    }
    if (post && path === '/v1/refunds') {
      only(p, ['payment_intent', 'charge', 'amount', 'reason', 'metadata']);
      const charge = this.charges.find(
        (c) => c.id === p.charge || c.payment_intent === p.payment_intent,
      );
      if (!charge) throw missing('charge', String(p.charge ?? p.payment_intent));
      const r = await this.refund(charge, p.amount === undefined ? undefined : Number(p.amount));
      return {
        id: r.id,
        object: 'refund',
        amount: r.amount,
        currency: 'jpy',
        charge: charge.id,
        payment_intent: charge.payment_intent,
        metadata: p.metadata ?? {},
        status: 'succeeded',
      };
    }
    throw new ApiFailure(404, {
      type: 'invalid_request_error',
      message: `Unrecognized request URL (${method}: ${path}).`,
    });
  }

  private takeLookupKey(p: Obj, owner?: string) {
    if (!p.lookup_key) return;
    const holder = [...this.prices.values()].find(
      (x) => x.lookup_key === p.lookup_key && x.id !== owner,
    );
    if (!holder) return;
    if (p.transfer_lookup_key !== 'true')
      throw invalid(
        `A price (\`${holder.id}\`) already uses that lookup key.`,
        'lookup_key',
        'resource_already_exists',
      );
    holder.lookup_key = null;
  }

  private writePortalConfiguration(c: PortalConfiguration, p: Obj) {
    only(p, ['features', 'business_profile', 'default_return_url', 'metadata', 'name', 'active']);
    // Booleans and lists arrive as text in the form encoding
    const typed = (v: unknown): unknown => {
      if (v === 'true' || v === 'false') return v === 'true';
      if (v && typeof v === 'object') {
        const keys = Object.keys(v);
        if (keys.length && keys.every((k) => /^\d+$/.test(k))) return Object.values(v).map(typed);
        return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typed(x)]));
      }
      return v;
    };
    for (const [name, f] of Object.entries((p.features ?? {}) as Record<string, Obj>))
      c.features[name] = { ...c.features[name], ...(typed(f) as Obj) };
    if (p.business_profile)
      c.business_profile = { ...c.business_profile, ...(p.business_profile as Obj) };
    if (p.default_return_url !== undefined)
      c.default_return_url = String(p.default_return_url) || null;
    if (p.name !== undefined) c.name = String(p.name) || null;
    if (p.active !== undefined) c.active = p.active === 'true';
    if (p.metadata) c.metadata = { ...c.metadata, ...(p.metadata as Meta) };
    return c;
  }

  private createSession(p: Obj): Session {
    only(p, [
      'mode',
      'customer',
      'client_reference_id',
      'line_items',
      'success_url',
      'cancel_url',
      'locale',
      'custom_text',
      'metadata',
      'subscription_data',
    ]);
    if (p.mode !== 'subscription') throw invalid('Only subscriptions here', 'mode');
    const customer = this.customer(String(p.customer ?? ''));
    const line = values<{ price: string; quantity: string }>(p.line_items)[0];
    const price = this.price(line?.price ?? '');
    if (!price.active)
      throw invalid(
        'The price specified is inactive. This field only accepts active prices.',
        'line_items[0][price]',
        'price_inactive',
      );
    const data = (p.subscription_data ?? {}) as Obj;
    only(data, ['metadata', 'billing_mode', 'default_tax_rates'], 'subscription_data');
    if ((data.billing_mode as Obj | undefined)?.type !== 'flexible')
      throw invalid('This fake only has flexible billing', 'subscription_data[billing_mode][type]');
    const text = ((p.custom_text as Obj | undefined)?.submit as Obj | undefined)?.message;
    if (text !== undefined && String(text).length > 1200)
      throw invalid('Invalid string: at most 1200 characters', 'custom_text[submit][message]');
    const sid = `cs_test_${randomBytes(12).toString('hex')}`;
    const s: Session = {
      id: sid,
      object: 'checkout.session',
      url: `${this.url}/checkout/${sid}`,
      status: 'open',
      payment_status: 'unpaid',
      mode: 'subscription',
      customer: customer.id,
      subscription: null,
      client_reference_id: (p.client_reference_id as string) ?? null,
      expires_at: now() + DAY,
      locale: (p.locale as string) ?? null,
      custom_text: { submit: text === undefined ? null : { message: String(text) } },
      metadata: (p.metadata as Meta) ?? {},
      success_url: String(p.success_url),
      cancel_url: (p.cancel_url as string) ?? null,
      created: now(),
      livemode: false,
    };
    this.sessions.set(sid, s);
    this.sessionData.set(sid, {
      price: price.id,
      metadata: (data.metadata as Meta) ?? {},
      taxRates: values(data.default_tax_rates),
    });
    return s;
  }

  /** The parameters shared by the real change and its preview */
  private readChange(sub: Subscription, d: Obj) {
    const item = values<{ id?: string; price?: string }>(d.items)[0];
    if (!item?.price) return null;
    if (item.id !== sub.items.data[0].id)
      // Without the item ID Stripe adds a second item to the subscription instead of changing the first
      throw invalid('Pass the ID of the subscription item to change it', 'items[0][id]');
    const price = this.price(item.price);
    if (price.id === sub.items.data[0].price.id) return null;
    if (d.proration_behavior !== 'always_invoice')
      throw invalid('This fake only prorates with always_invoice', 'proration_behavior');
    const anchor = (d.billing_cycle_anchor as Obj | undefined)?.type;
    const restart = anchor === 'now';
    if (!restart && price.recurring.interval !== sub.items.data[0].price.recurring.interval)
      // Flexible billing keeps the old billing date here and bills a partial first period. We never want that
      throw invalid(
        'This fake needs billing_cycle_anchor[type]=now when the interval changes',
        'billing_cycle_anchor',
      );
    return {
      price,
      change: this.change(sub, price, Number(d.proration_date ?? now()), restart),
      restart,
    };
  }

  private preview(p: Obj) {
    only(p, ['subscription', 'customer', 'subscription_details']);
    const d = (p.subscription_details ?? {}) as Obj;
    only(
      d,
      ['items', 'proration_behavior', 'proration_date', 'billing_cycle_anchor'],
      'subscription_details',
    );
    const sub = this.subscription(String(p.subscription ?? ''));
    const c = this.readChange(sub, d);
    const lines = c ? c.change.lines : [this.fullLine(sub)];
    const t = now();
    return {
      id: `upcoming_${id('in')}`,
      object: 'invoice',
      customer: sub.customer,
      parent: {
        type: 'subscription_details',
        subscription_details: { subscription: sub.id, metadata: sub.metadata },
      },
      number: null,
      status: 'draft',
      currency: 'jpy',
      ...this.amounts(this.customer(sub.customer), lines),
      amount_paid: 0,
      attempt_count: 0,
      billing_reason: c ? 'subscription_update' : 'upcoming',
      lines: { object: 'list', data: lines, has_more: false, total_count: lines.length },
      period_start: t,
      period_end: t,
      hosted_invoice_url: null,
      invoice_pdf: null,
      created: t,
      livemode: false,
    };
  }

  private async updateSubscription(sub: Subscription, p: Obj): Promise<unknown> {
    only(p, [
      'items',
      'proration_behavior',
      'proration_date',
      'billing_cycle_anchor',
      'payment_behavior',
      'metadata',
      'cancel_at_period_end',
      'cancel_at',
      'default_payment_method',
      'expand',
    ]);
    const expand = values(p.expand);
    if (sub.status === 'canceled')
      throw invalid(
        'A canceled subscription can only update its cancellation_details and metadata.',
      );
    if (p.default_payment_method !== undefined)
      sub.default_payment_method = this.cardOf(
        sub.customer,
        p.default_payment_method,
        'default_payment_method',
      );
    if (p.cancel_at_period_end !== undefined || p.cancel_at !== undefined) {
      // Assumption: the documentation does not state this, but Stripe refuses it with this message
      if (sub.schedule)
        throw invalid(
          `The subscription is managed by the subscription schedule \`${sub.schedule}\`, and updating any cancelation behavior directly is not allowed. Please update the schedule instead.`,
          'cancel_at_period_end',
        );
      if (p.cancel_at_period_end !== undefined && p.cancel_at !== undefined)
        throw invalid('You cannot set both cancel_at_period_end and cancel_at', 'cancel_at');
      if (p.cancel_at_period_end === 'true') {
        sub.cancel_at_period_end = true;
        sub.cancel_at = sub.items.data[0].current_period_end;
        sub.canceled_at = now();
      } else if (p.cancel_at_period_end === 'false' || p.cancel_at === '') {
        sub.cancel_at_period_end = false;
        sub.cancel_at = null;
        sub.canceled_at = null;
      } else {
        throw invalid('This fake only clears cancel_at', 'cancel_at');
      }
    }
    const metadata = (p.metadata as Meta) ?? {};
    const c = this.readChange(sub, p);
    if (c) {
      if (sub.pending_update) await this.dropPendingUpdate(sub);
      const inv = this.createInvoice(sub, c.change.lines, 'subscription_update');
      if (inv.amount_due > 0 && !this.cardInForce(sub)?.works) {
        if (p.payment_behavior !== 'pending_if_incomplete')
          throw invalid('This fake only has pending_if_incomplete', 'payment_behavior');
        // The change waits for its payment: the subscription keeps its price and its status
        inv.attempt_count += 1;
        sub.pending_update = {
          expires_at: now() + 23 * 3600,
          billing_cycle_anchor: c.restart ? c.change.anchor : null,
          subscription_items: [{ id: sub.items.data[0].id, price: c.price.id }],
        };
        this.pendingChanges.set(sub.id, { price: c.price.id, metadata, change: c.change });
        await this.emit('invoice.payment_failed', inv);
        await this.emit('customer.subscription.updated', sub);
        return this.expandSubscription(sub, expand);
      }
      this.pay(inv);
      this.applyChange(sub, c.price, c.change, metadata);
      await this.emit('invoice.paid', inv);
    } else {
      sub.metadata = { ...sub.metadata, ...metadata };
    }
    await this.emit('customer.subscription.updated', sub);
    return this.expandSubscription(sub, expand);
  }

  private async updateSchedule(s: Schedule, p: Obj): Promise<Schedule> {
    only(p, ['phases', 'end_behavior', 'proration_behavior', 'metadata']);
    if (p.end_behavior) s.end_behavior = p.end_behavior as Schedule['end_behavior'];
    if (p.metadata) s.metadata = { ...s.metadata, ...(p.metadata as Meta) };
    if (p.phases) {
      const phases: Phase[] = [];
      for (const [i, raw] of values<Obj>(p.phases).entries()) {
        only(
          raw,
          [
            'start_date',
            'end_date',
            'items',
            'duration',
            'default_tax_rates',
            'discounts',
            'metadata',
            'proration_behavior',
          ],
          `phases[${i}]`,
        );
        const prev = phases[i - 1];
        if (i > 0 && raw.start_date !== undefined)
          throw invalid(
            'You can only set start_date on the first phase',
            `phases[${i}][start_date]`,
          );
        const start = prev ? prev.end_date : Number(raw.start_date);
        if (i === 0 && start !== s.current_phase!.start_date)
          throw invalid(
            'You can not modify the start date of the current phase.',
            'phases[0][start_date]',
          );
        const items = values<{ price: string; quantity?: string }>(raw.items).map((x) => ({
          price: this.price(x.price).id,
          quantity: Number(x.quantity ?? 1),
        }));
        if (!items.length) throw invalid('Missing items', `phases[${i}][items]`);
        const d = raw.duration as { interval: string; interval_count?: string } | undefined;
        if (!raw.end_date === !d)
          throw invalid('Set either end_date or duration', `phases[${i}][end_date]`);
        const end = d
          ? addMonths(start, Number(d.interval_count ?? 1) * (d.interval === 'year' ? 12 : 1))
          : Number(raw.end_date);
        if (end <= start)
          throw invalid('end_date must be after start_date', `phases[${i}][end_date]`);
        phases.push({
          start_date: start,
          end_date: end,
          items,
          metadata: (raw.metadata as Meta) ?? {},
          discounts: values(raw.discounts),
          default_tax_rates: values(raw.default_tax_rates),
          proration_behavior: String(raw.proration_behavior ?? 'create_prorations'),
        });
      }
      s.phases = phases;
      s.current_phase = { start_date: phases[0]!.start_date, end_date: phases[0]!.end_date };
    }
    await this.emit('subscription_schedule.updated', s);
    return s;
  }
}

const taxRate = (tid: string) => ({ id: tid, object: 'tax_rate' as const });
const subscriptionOf = (inv: Invoice) => inv.parent.subscription_details.subscription;

/** Neither the payment nor the invoice names the other one. Only the invoice payment does */
const chargeObject = (c: Charge) => ({
  id: c.id,
  object: 'charge',
  amount: c.amount,
  amount_refunded: c.refunded,
  created: c.created,
  currency: 'jpy',
  customer: c.customer,
  payment_intent: c.payment_intent,
  refunded: c.refunded === c.amount,
  status: 'succeeded',
});

const invoicePayment = (c: Charge) => ({
  id: `inpay_${c.id.slice(3)}`,
  object: 'invoice_payment',
  amount_paid: c.amount,
  amount_requested: c.amount,
  currency: 'jpy',
  invoice: c.invoice,
  is_default: true,
  payment: { type: 'payment_intent', payment_intent: c.payment_intent },
  status: 'paid',
});

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// E2E では独立したプロセスとして動かす
if (process.argv[1] && /fake-stripe\.ts$/.test(process.argv[1])) {
  const port = Number(process.argv[2] ?? 12111);
  const webhookUrl = process.env.FAKE_STRIPE_WEBHOOK_URL;
  const secret = process.env.FAKE_STRIPE_WEBHOOK_SECRET;
  const fake = new FakeStripe(webhookUrl && secret ? { url: webhookUrl, secret } : null);
  void fake.start(port).then((u) => console.warn(`fake stripe on ${u}`));
}
