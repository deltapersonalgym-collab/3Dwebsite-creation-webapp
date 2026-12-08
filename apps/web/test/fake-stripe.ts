import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { signStripePayload } from '../src/server/billing/stripe';

/**
 * 試験用の決済サービス（Stripe の API・決済画面・管理画面・Webhook の必要な部分だけを再現する）。
 * 実際の Stripe のテスト環境の代わりに、ローカルと CI で申込・失敗・再送・順序の逆転・二重の申込を再現する。
 * 結果は「試験用」であり、本番の請求の実績として扱わない。
 *
 * - 結合試験：new FakeStripe(...).start() をプロセス内で使う
 * - E2E：`pnpm exec tsx test/fake-stripe.ts <port>`（FAKE_STRIPE_WEBHOOK_URL・FAKE_STRIPE_WEBHOOK_SECRET）
 * - 試験の操作：POST /_control/*（更新日の到来・カードの失敗・通知の保留と逆順の配信・再送・取りこぼし・API の障害）
 *
 * 金額は試験用の仮の値（価格は製品責任者の決定 D-10 まで未定）。
 */

export const FAKE_PRICES = {
  starter: 'price_test_starter',
  business: 'price_test_business',
} as const;

type Obj = Record<string, unknown>;

interface Price {
  id: string;
  object: 'price';
  active: boolean;
  currency: string;
  unit_amount: number;
  tax_behavior: 'inclusive' | 'exclusive';
  recurring: { interval: 'month'; interval_count: 1 };
  livemode: false;
  nickname: string;
}

interface Customer {
  id: string;
  object: 'customer';
  name: string | null;
  email: string | null;
  metadata: Record<string, string>;
  /** 試験用：このカードは支払いに失敗する */
  cardFails: boolean;
  created: number;
}

interface Session {
  id: string;
  object: 'checkout.session';
  url: string | null;
  status: 'open' | 'complete' | 'expired';
  mode: 'subscription';
  customer: string;
  subscription: string | null;
  client_reference_id: string | null;
  expires_at: number;
  metadata: Record<string, string>;
  success_url: string;
  cancel_url: string;
  price: string;
  subscription_metadata: Record<string, string>;
  livemode: false;
}

interface Subscription {
  id: string;
  object: 'subscription';
  customer: string;
  status: 'active' | 'past_due' | 'canceled' | 'unpaid' | 'incomplete';
  cancel_at_period_end: boolean;
  canceled_at: number | null;
  ended_at: number | null;
  current_period_start: number;
  current_period_end: number;
  items: { object: 'list'; data: { id: string; price: Price; quantity: 1 }[] };
  metadata: Record<string, string>;
  latest_invoice: string | null;
  created: number;
  livemode: false;
}

interface Invoice {
  id: string;
  object: 'invoice';
  customer: string;
  subscription: string | null;
  number: string;
  status: 'open' | 'paid' | 'void';
  currency: string;
  amount_due: number;
  amount_paid: number;
  total: number;
  attempt_count: number;
  billing_reason: string;
  period_start: number;
  period_end: number;
  hosted_invoice_url: string;
  invoice_pdf: null;
  created: number;
  payment_intent: string | null;
  charge: string | null;
  livemode: false;
}

export interface Charge {
  id: string;
  customer: string;
  invoice: string;
  amount: number;
  refunded: number;
  created: number;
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

export class FakeStripe {
  readonly prices = new Map<string, Price>();
  readonly customers = new Map<string, Customer>();
  readonly sessions = new Map<string, Session>();
  readonly subscriptions = new Map<string, Subscription>();
  readonly invoices = new Map<string, Invoice>();
  readonly charges: Charge[] = [];
  readonly refunds: { id: string; charge: string; amount: number; invoice: string }[] = [];
  readonly events: SentEvent[] = [];
  readonly apiCalls: { method: string; path: string; idempotencyKey: string | null }[] = [];
  private readonly idempotency = new Map<string, { path: string; status: number; body: string }>();
  private held: SentEvent[] = [];
  private hold = false;
  private dropNext = 0;
  private failApi: { count: number; status: number } = { count: 0, status: 500 };
  private invoiceSeq = 0;
  private server = http.createServer((req, res) => {
    void this.handle(req, res).catch((err) => {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { type: 'api_error', message: String(err) } }));
    });
  });
  url = '';

  constructor(
    public webhook: { url: string; secret: string } | null = null,
    opts: { starterYen?: number; businessYen?: number } = {},
  ) {
    const price = (pid: string, amount: number, nickname: string): Price => ({
      id: pid,
      object: 'price',
      active: true,
      currency: 'jpy',
      unit_amount: amount,
      tax_behavior: 'inclusive',
      recurring: { interval: 'month', interval_count: 1 },
      livemode: false,
      nickname,
    });
    this.prices.set(
      FAKE_PRICES.starter,
      price(FAKE_PRICES.starter, opts.starterYen ?? 4980, 'starter'),
    );
    this.prices.set(
      FAKE_PRICES.business,
      price(FAKE_PRICES.business, opts.businessYen ?? 19800, 'business'),
    );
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
  // 試験の操作
  // -------------------------------------------------------------------------

  setCardFails(customerId: string, fails: boolean) {
    const c = this.customers.get(customerId);
    if (!c) throw new Error(`no customer ${customerId}`);
    c.cardFails = fails;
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

  /** 次の n 回の API 呼び出しを失敗させる（障害の再現） */
  failNextApiCalls(n: number, status = 500) {
    this.failApi = { count: n, status };
  }

  /**
   * 更新日の到来：期間を進め、請求する。カードが失敗するなら未払い（past_due）、
   * 解約の予約があれば契約を終える。未払いのまま2回目の更新日を迎えたら unpaid にする。
   */
  async advance(subscriptionId: string) {
    const sub = this.subscriptions.get(subscriptionId);
    if (!sub) throw new Error(`no subscription ${subscriptionId}`);
    if (sub.status === 'canceled') return sub;
    if (sub.cancel_at_period_end) {
      sub.status = 'canceled';
      // 更新日が来た＝今終わった（試験では期間を進めるので、終了の時刻は今にする）
      sub.ended_at = now();
      sub.canceled_at = sub.canceled_at ?? now();
      sub.cancel_at_period_end = false;
      await this.emit('customer.subscription.deleted', sub);
      return sub;
    }
    const start = sub.current_period_end;
    sub.current_period_start = start;
    sub.current_period_end = start + 30 * DAY;
    const price = sub.items.data[0]!.price;
    const inv = this.createInvoice(sub, price.unit_amount, 'subscription_cycle');
    await this.emit('invoice.created', inv);
    await this.collect(inv, sub);
    return sub;
  }

  /** 決済画面を通さずに契約を作る（二重の申込の再現） */
  async createSubscriptionDirect(
    customerId: string,
    priceId: string,
    metadata: Record<string, string>,
  ) {
    const sub = this.newSubscription(customerId, priceId, metadata);
    const inv = this.createInvoice(
      sub,
      sub.items.data[0]!.price.unit_amount,
      'subscription_create',
    );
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
    const customer = this.customers.get(s.customer)!;
    if (outcome === 'decline' || customer.cardFails) {
      return { ok: false as const, reason: 'card_declined' };
    }
    const sub = this.newSubscription(s.customer, s.price, s.subscription_metadata);
    const inv = this.createInvoice(
      sub,
      sub.items.data[0]!.price.unit_amount,
      'subscription_create',
    );
    this.pay(inv);
    sub.status = 'active';
    s.status = 'complete';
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

  /** 支払い方法の更新：有効なカードにして、未払いの請求を払い直す */
  async updateCard(customerId: string) {
    this.setCardFails(customerId, false);
    for (const inv of this.invoices.values()) {
      if (inv.customer !== customerId || inv.status !== 'open') continue;
      const sub = inv.subscription ? this.subscriptions.get(inv.subscription) : undefined;
      await this.collect(inv, sub);
    }
  }

  // -------------------------------------------------------------------------
  // 内部の処理
  // -------------------------------------------------------------------------

  private newSubscription(customer: string, priceId: string, metadata: Record<string, string>) {
    const price = this.prices.get(priceId);
    if (!price) throw new Error(`no price ${priceId}`);
    const t = now();
    const sub: Subscription = {
      id: id('sub'),
      object: 'subscription',
      customer,
      status: 'incomplete',
      cancel_at_period_end: false,
      canceled_at: null,
      ended_at: null,
      current_period_start: t,
      current_period_end: t + 30 * DAY,
      items: { object: 'list', data: [{ id: id('si'), price: clone(price), quantity: 1 }] },
      metadata: { ...metadata },
      latest_invoice: null,
      created: t + this.subscriptions.size, // 作成順を区別する
      livemode: false,
    };
    this.subscriptions.set(sub.id, sub);
    return sub;
  }

  private createInvoice(sub: Subscription, amount: number, reason: string): Invoice {
    this.invoiceSeq += 1;
    const inv: Invoice = {
      id: id('in'),
      object: 'invoice',
      customer: sub.customer,
      subscription: sub.id,
      number: `TEST-${String(this.invoiceSeq).padStart(4, '0')}`,
      status: 'open',
      currency: 'jpy',
      amount_due: Math.max(0, amount),
      amount_paid: 0,
      total: amount,
      attempt_count: 0,
      billing_reason: reason,
      period_start: sub.current_period_start,
      period_end: sub.current_period_end,
      hosted_invoice_url: `${this.url}/invoice/${this.invoiceSeq}`,
      invoice_pdf: null,
      created: now() + this.invoiceSeq,
      payment_intent: null,
      charge: null,
      livemode: false,
    };
    this.invoices.set(inv.id, inv);
    sub.latest_invoice = inv.id;
    return inv;
  }

  private pay(inv: Invoice) {
    inv.attempt_count += 1;
    inv.status = 'paid';
    inv.amount_paid = inv.amount_due;
    if (inv.amount_due > 0) {
      const ch: Charge = {
        id: id('ch'),
        customer: inv.customer,
        invoice: inv.id,
        amount: inv.amount_due,
        refunded: 0,
        created: now(),
      };
      this.charges.push(ch);
      inv.charge = ch.id;
      inv.payment_intent = id('pi');
    }
  }

  /** 請求を払う（失敗なら未払い） */
  private async collect(inv: Invoice, sub: Subscription | undefined) {
    const customer = this.customers.get(inv.customer)!;
    if (customer.cardFails && inv.amount_due > 0) {
      inv.attempt_count += 1;
      await this.emit('invoice.payment_failed', inv);
      if (sub && sub.status !== 'canceled') {
        // 2回目の未払いで unpaid（Stripe の「未払いのままにする」設定に相当）
        sub.status = sub.status === 'past_due' ? 'unpaid' : 'past_due';
        await this.emit('customer.subscription.updated', sub);
      }
      return false;
    }
    this.pay(inv);
    await this.emit('invoice.paid', inv);
    if (sub && (sub.status === 'past_due' || sub.status === 'unpaid')) {
      sub.status = 'active';
      await this.emit('customer.subscription.updated', sub);
    }
    return true;
  }

  private async emit(type: string, object: object) {
    const ev = {
      id: id('evt'),
      object: 'event',
      type,
      created: now(),
      livemode: false,
      api_version: '2024-06-20',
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

  private async deliver(ev: SentEvent) {
    if (!this.webhook) return;
    for (let attempt = 1; attempt <= 3; attempt++) {
      let status = 0;
      try {
        const res = await fetch(this.webhook.url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'stripe-signature': signStripePayload(ev.body, this.webhook.secret, now()),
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

    // --- 試験の操作 ---
    if (path.startsWith('/_control/')) {
      const body = raw ? (JSON.parse(raw) as Obj) : {};
      const what = path.slice('/_control/'.length);
      if (what === 'state' && method === 'GET')
        return json(200, {
          customers: [...this.customers.values()],
          subscriptions: [...this.subscriptions.values()],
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
        await this.updateCard(String(body.customer));
        return json(200, { ok: true });
      }
      if (what === 'advance') return json(200, await this.advance(String(body.subscription)));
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
            (body.metadata as Record<string, string>) ?? {},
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

    // --- 決済画面（ブラウザ） ---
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
        await this.updateCard(c.id);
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
          `<ul>${subs.map((x) => `<li>${x.items.data[0]!.price.nickname}：${x.status}${x.cancel_at_period_end ? '（解約予約）' : ''}</li>`).join('')}</ul>` +
          `<p>未払いの請求：${open.length}件</p>` +
          `<form method="post" action="/portal/${c.id}/update-card?return=${encodeURIComponent(back)}"><button type="submit">支払い方法を更新する（有効なテストカード）</button></form>` +
          `<p><a href="${escapeHtml(back)}">サービスに戻る</a></p>`,
      );
    }
    const invoicePage = path.match(/^\/invoice\/(\d+)$/);
    if (invoicePage) return html(200, `<h1>テスト用の請求書 ${invoicePage[1]}</h1>`);

    // --- API ---
    if (!path.startsWith('/v1/'))
      return json(404, { error: { type: 'invalid_request_error', message: 'not found' } });
    const auth = req.headers.authorization ?? '';
    if (!/^Bearer (sk|rk)_test_/.test(auth))
      return json(401, {
        error: { type: 'authentication_error', message: 'Invalid API Key provided' },
      });
    const idem = (req.headers['idempotency-key'] as string | undefined) ?? null;
    this.apiCalls.push({ method, path: `${path}${u.search}`, idempotencyKey: idem });
    if (this.failApi.count > 0) {
      this.failApi.count -= 1;
      return json(this.failApi.status, { error: { type: 'api_error', message: '試験用の障害' } });
    }
    if (idem && method !== 'GET') {
      const prev = this.idempotency.get(idem);
      if (prev) {
        if (prev.path !== path)
          return json(400, {
            error: {
              type: 'idempotency_error',
              message: 'Keys for idempotent requests can only be used with the same parameters',
            },
          });
        res.writeHead(prev.status, {
          'content-type': 'application/json',
          'idempotent-replayed': 'true',
        });
        res.end(prev.body);
        return;
      }
    }
    const params = method === 'GET' ? Object.fromEntries(u.searchParams) : parseForm(raw);
    const [status, body] = await this.api(method, path, params as Obj);
    const text = JSON.stringify(body);
    if (idem && method !== 'GET' && status < 500)
      this.idempotency.set(idem, { path, status, body: text });
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(text);
  }

  private checkoutHtml(s: Session, error: string) {
    const price = this.prices.get(s.price)!;
    return `<h1>テスト決済</h1><p>試験用の決済画面です（実際には請求されません）。</p>
<p>${price.nickname}：月額 ${price.unit_amount.toLocaleString('ja-JP')}円（税込）</p>
${error ? `<p class="note" role="alert">${error}</p>` : ''}
<form method="post" action="/checkout/${s.id}/pay"><input type="hidden" name="outcome" value="success"><button type="submit">支払う（有効なテストカード）</button></form>
<form method="post" action="/checkout/${s.id}/pay"><input type="hidden" name="outcome" value="decline"><button type="submit">支払う（拒否されるテストカード）</button></form>
<p><a href="${escapeHtml(s.cancel_url)}">戻る</a></p>`;
  }

  private async api(method: string, path: string, p: Obj): Promise<[number, unknown]> {
    const notFound = (what: string): [number, unknown] => [
      404,
      {
        error: {
          type: 'invalid_request_error',
          code: 'resource_missing',
          message: `No such ${what}`,
        },
      },
    ];
    const bad = (message: string): [number, unknown] => [
      400,
      { error: { type: 'invalid_request_error', message } },
    ];
    let m: RegExpMatchArray | null;

    if (method === 'POST' && path === '/v1/customers') {
      const c: Customer = {
        id: id('cus'),
        object: 'customer',
        name: (p.name as string) ?? null,
        email: (p.email as string) ?? null,
        metadata: (p.metadata as Record<string, string>) ?? {},
        cardFails: false,
        created: now(),
      };
      this.customers.set(c.id, c);
      return [200, c];
    }
    if (method === 'GET' && (m = path.match(/^\/v1\/prices\/([^/]+)$/))) {
      const pr = this.prices.get(m[1]!);
      return pr ? [200, pr] : notFound('price');
    }
    if (method === 'POST' && path === '/v1/checkout/sessions') {
      const customer = String(p.customer ?? '');
      if (!this.customers.has(customer)) return notFound('customer');
      const items = p.line_items as Record<string, { price: string }> | undefined;
      const price = items?.['0']?.price;
      if (!price || !this.prices.has(price)) return bad('line_items[0][price] が不正です');
      const sid = `cs_test_${randomBytes(12).toString('hex')}`;
      const subData = (p.subscription_data as { metadata?: Record<string, string> }) ?? {};
      const s: Session = {
        id: sid,
        object: 'checkout.session',
        url: `${this.url}/checkout/${sid}`,
        status: 'open',
        mode: 'subscription',
        customer,
        subscription: null,
        client_reference_id: (p.client_reference_id as string) ?? null,
        expires_at: now() + DAY,
        metadata: (p.metadata as Record<string, string>) ?? {},
        success_url: String(p.success_url),
        cancel_url: String(p.cancel_url),
        price,
        subscription_metadata: subData.metadata ?? {},
        livemode: false,
      };
      this.sessions.set(sid, s);
      return [200, s];
    }
    if ((m = path.match(/^\/v1\/checkout\/sessions\/([^/]+)(\/expire)?$/))) {
      const s = this.sessions.get(m[1]!);
      if (!s) return notFound('checkout.session');
      if (m[2] && method === 'POST') {
        if (s.status !== 'open')
          return bad('Only Checkout Sessions with a status of open can be expired');
        s.status = 'expired';
        s.url = null;
        await this.emit('checkout.session.expired', s);
      }
      return [200, s];
    }
    if (method === 'POST' && path === '/v1/billing_portal/sessions') {
      const c = this.customers.get(String(p.customer ?? ''));
      if (!c) return notFound('customer');
      return [
        200,
        {
          id: id('bps'),
          object: 'billing_portal.session',
          url: `${this.url}/portal/${c.id}?return=${encodeURIComponent(String(p.return_url ?? ''))}`,
        },
      ];
    }
    if (method === 'GET' && path === '/v1/subscriptions') {
      const list = [...this.subscriptions.values()]
        .filter((s) => !p.customer || s.customer === p.customer)
        .sort((a, b) => b.created - a.created);
      return [200, { object: 'list', data: list, has_more: false }];
    }
    if ((m = path.match(/^\/v1\/subscriptions\/([^/]+)$/))) {
      const sub = this.subscriptions.get(m[1]!);
      if (!sub) return notFound('subscription');
      if (method === 'GET') return [200, sub];
      if (method === 'DELETE') {
        if (sub.status === 'canceled') return notFound('subscription');
        sub.status = 'canceled';
        sub.canceled_at = now();
        sub.ended_at = now();
        sub.cancel_at_period_end = false;
        await this.emit('customer.subscription.deleted', sub);
        return [200, sub];
      }
      if (method === 'POST') {
        if (sub.status === 'canceled')
          return bad(
            'A canceled subscription can only update its cancellation_details and metadata.',
          );
        if (p.cancel_at_period_end !== undefined)
          sub.cancel_at_period_end = p.cancel_at_period_end === 'true';
        if (p.metadata)
          sub.metadata = { ...sub.metadata, ...(p.metadata as Record<string, string>) };
        const items = p.items as Record<string, { id?: string; price?: string }> | undefined;
        const newPrice = items?.['0']?.price;
        if (newPrice && newPrice !== sub.items.data[0]!.price.id) {
          const price = this.prices.get(newPrice);
          if (!price) return notFound('price');
          const old = sub.items.data[0]!.price;
          const remaining = Math.max(
            0,
            (sub.current_period_end - now()) / (sub.current_period_end - sub.current_period_start),
          );
          const proration = Math.round((price.unit_amount - old.unit_amount) * remaining);
          const customer = this.customers.get(sub.customer)!;
          // pending_if_incomplete：差額を払えなければ変更しない
          if (proration > 0 && customer.cardFails) {
            return [200, { ...sub, pending_update: { subscription_items: [{ price: newPrice }] } }];
          }
          sub.items.data[0] = { ...sub.items.data[0]!, price: clone(price) };
          const inv = this.createInvoice(sub, proration, 'subscription_update');
          this.pay(inv);
          await this.emit('invoice.paid', inv);
        }
        await this.emit('customer.subscription.updated', sub);
        return [200, sub];
      }
    }
    if (method === 'GET' && path === '/v1/invoices') {
      const list = [...this.invoices.values()]
        .filter((i) => !p.customer || i.customer === p.customer)
        .sort((a, b) => b.created - a.created)
        .slice(0, Number(p.limit ?? 10));
      return [200, { object: 'list', data: list, has_more: false }];
    }
    if (method === 'GET' && (m = path.match(/^\/v1\/invoices\/([^/]+)$/))) {
      const inv = this.invoices.get(m[1]!);
      return inv ? [200, inv] : notFound('invoice');
    }
    if (method === 'POST' && path === '/v1/refunds') {
      const charge = this.charges.find(
        (c) =>
          c.id === p.charge ||
          (p.payment_intent && this.invoices.get(c.invoice)?.payment_intent === p.payment_intent),
      );
      if (!charge) return notFound('charge');
      const amount = charge.amount - charge.refunded;
      if (amount <= 0) return bad('Charge has already been refunded.');
      charge.refunded += amount;
      const r = {
        id: id('re'),
        object: 'refund',
        charge: charge.id,
        amount,
        status: 'succeeded',
        invoice: charge.invoice,
      };
      this.refunds.push(r);
      return [200, r];
    }
    return notFound(`route ${method} ${path}`);
  }
}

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
