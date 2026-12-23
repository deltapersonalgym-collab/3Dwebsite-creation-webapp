import { randomUUID } from 'node:crypto';
import { HANDLED_STRIPE_EVENTS } from './events';
import { LIST_PRICES_JPY, STRIPE_PRODUCTS } from './list-prices';
import {
  BILLING_INTERVALS,
  PAID_PLAN_KEYS,
  PLANS,
  type BillingInterval,
  type PaidPlanKey,
} from './plans';
import {
  STRIPE_API_VERSION,
  StripeApiError,
  StripeClient,
  type FormObject,
  type StripePrice,
} from './stripe';

/**
 * `billing setup` (T-105): prepares a Stripe account for voxigon. Products, prices, the settings of the customer portal
 * and the webhook endpoint, exactly as the code expects them.
 *
 * - Without `--apply` it only reads and says what it would do.
 * - It can run again at any time: what is right stays, what is missing is made. A price that differs from the list is
 *   reported and never changed without `--replace-prices`, because the amount in Stripe is the one customers agreed to.
 * - It runs before the configuration of the app is complete (it prints the values that are missing there), so it reads
 *   its few settings itself instead of getConfig().
 * - It never prints a secret, except the signing secret of a webhook endpoint it has just created. Stripe shows that
 *   one only once.
 */
export const BILLING_SETUP_USAGE =
  '  billing setup [--apply] [--replace-prices]  決済サービス（Stripe）に商品・価格・ポータル・Webhook を用意する（--apply がなければ内容の表示だけ）';

type Env = Record<string, string | undefined>;
type Result = { code: number; message: string };

const PRICE_ENV: Record<PaidPlanKey, Record<BillingInterval, string>> = {
  personal: { month: 'STRIPE_PRICE_PERSONAL_MONTHLY', year: 'STRIPE_PRICE_PERSONAL_YEARLY' },
  team: { month: 'STRIPE_PRICE_TEAM_MONTHLY', year: 'STRIPE_PRICE_TEAM_YEARLY' },
};
const INTERVAL_JA: Record<BillingInterval, string> = { month: '月払い', year: '年払い' };
/** The names of the prices for programs (`lookup_key`). They stay when a price is replaced */
export const priceLookupKey = (plan: PaidPlanKey, interval: BillingInterval) =>
  `voxigon_${plan}_${interval === 'year' ? 'yearly' : 'monthly'}`;

export const WEBHOOK_PATH = '/api/v1/billing/stripe/webhook';
/** Marks the portal settings that belong to this command */
const PORTAL_MARK = { voxigon: 'portal' };

/**
 * What a customer can do in the Stripe portal. Changing the plan and canceling stay in voxigon: only there are the
 * limits checked and the consequences explained before the customer confirms (T-100, T-101).
 */
const PORTAL_FEATURES = {
  customer_update: { enabled: true, allowed_updates: ['name', 'email', 'address'] },
  invoice_history: { enabled: true },
  payment_method_update: { enabled: true },
  subscription_cancel: { enabled: false },
  subscription_update: { enabled: false },
} satisfies FormObject;

const yen = (n: number | null) => (n === null ? '金額なし' : `${n.toLocaleString('ja-JP')}円`);

interface Settings {
  apiBase: string;
  key: string;
  live: boolean;
  baseUrl: string;
}

/** The settings, or why this command must not run with them */
function readSettings(env: Env): Settings | { problem: string } {
  const appEnv = env.APP_ENV || 'development';
  if (!['development', 'test', 'staging', 'production'].includes(appEnv))
    return { problem: `APP_ENV=${appEnv} は使えません（development・staging・production）` };
  // Its own name, because the app's key may do less and is set already wherever the app runs
  const name = env.STRIPE_SETUP_KEY?.trim() ? 'STRIPE_SETUP_KEY' : 'STRIPE_SECRET_KEY';
  const key = env[name]?.trim() ?? '';
  if (!key)
    return {
      problem:
        'STRIPE_SETUP_KEY がありません。Stripe の設定用の鍵を環境変数に入れてから実行してください（コマンドの引数には書かないでください。docs/OPERATIONS.md 13章）',
    };
  const mode = key.match(/^(?:sk|rk)_(test|live)_/)?.[1];
  if (!mode)
    return {
      problem: `${name} が Stripe のシークレットキー（sk_test_・sk_live_・rk_test_・rk_live_）ではありません`,
    };
  const live = mode === 'live';
  const production = appEnv === 'production';
  if (live && !production)
    return {
      problem: `本番の鍵と APP_ENV=${appEnv} は一緒に使えません。本番の設定は APP_ENV=production で行ってください`,
    };
  if (!live && production)
    return {
      problem:
        'テスト環境の鍵と APP_ENV=production は一緒に使えません。本番には本番の鍵（sk_live_・rk_live_）を使ってください',
    };
  const apiBase = (env.STRIPE_API_BASE || 'https://api.stripe.com').replace(/\/$/, '');
  if (live && apiBase !== 'https://api.stripe.com')
    return {
      problem: '本番の鍵は https://api.stripe.com だけに送ります。STRIPE_API_BASE を外してください',
    };
  let base: URL;
  try {
    base = new URL(env.APP_BASE_URL || 'http://localhost:3000');
  } catch {
    return { problem: 'APP_BASE_URL が URL ではありません（例：https://app.example.com）' };
  }
  return { apiBase, key, live, baseUrl: base.origin };
}

interface Product {
  id: string;
  name: string;
  active: boolean;
}
interface PortalConfiguration {
  id: string;
  metadata: Record<string, string> | null;
  features: Record<string, { enabled?: boolean; allowed_updates?: string[] } | undefined>;
}
interface WebhookEndpoint {
  id: string;
  url: string;
  status: string;
  api_version: string | null;
  enabled_events: string[];
  secret?: string;
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  new Set(a).size === new Set(b).size && a.every((x) => b.includes(x));

class Setup {
  readonly lines: string[] = [];
  /** Environment variables to set, in the order of .env.example */
  readonly values = new Map<string, string>();
  readonly notes: string[] = [];
  problems = 0;
  /** What was (or would be) created or changed */
  changes = 0;
  private readonly run = randomUUID();

  constructor(
    private readonly client: StripeClient,
    private readonly settings: Settings,
    private readonly opts: { apply: boolean; replacePrices: boolean },
  ) {}

  private title(text: string) {
    this.lines.push('', text);
  }
  private same(text: string) {
    this.lines.push(`  変更なし：${text}`);
  }
  private problem(text: string) {
    this.problems++;
    this.lines.push(`  確認が必要：${text}`);
  }

  /** One change at Stripe. In a dry run it is only described, and the answer is null */
  private async write<T>(
    verb: '作成' | '更新',
    text: string,
    path: string,
    params: FormObject,
  ): Promise<T | null> {
    const n = ++this.changes;
    if (!this.opts.apply) {
      this.lines.push(`  ${verb}します：${text}`);
      return null;
    }
    const done = await this.client.request<T>(
      'POST',
      path,
      params,
      `voxigon-setup:${this.run}:${n}`,
    );
    this.lines.push(`  ${verb}しました：${text}`);
    return done;
  }

  async account() {
    const mode = this.settings.live ? '本番環境（実際に請求します）' : 'テスト環境（請求しません）';
    // Only to show that the key belongs to the expected account. A restricted key may not read it
    const a = await this.client
      .request<{
        id: string;
        settings?: { dashboard?: { display_name?: string | null } | null } | null;
      }>('GET', '/v1/account')
      .catch((err: unknown) => {
        if (err instanceof StripeApiError && !err.retryable && err.status !== 401) return null;
        throw err;
      });
    const name = a?.settings?.dashboard?.display_name;
    this.lines.push(
      `Stripe：${mode}${a ? `、アカウント ${a.id}${name ? `（${name}）` : ''}` : ''}`,
    );
  }

  async products() {
    this.title('商品');
    for (const plan of PAID_PLAN_KEYS) {
      const { id, name } = STRIPE_PRODUCTS[plan];
      const found = await this.client
        .request<Product>('GET', `/v1/products/${id}`)
        .catch((err: unknown) => {
          if (err instanceof StripeApiError && err.status === 404) return null;
          throw err;
        });
      const label = `${name}（${id}）`;
      if (!found) {
        await this.write('作成', label, '/v1/products', {
          id,
          name,
          metadata: { voxigon_plan: plan },
        });
      } else if (found.name !== name || !found.active) {
        await this.write('更新', label, `/v1/products/${id}`, { name, active: true });
      } else this.same(label);
    }
  }

  async prices() {
    this.title('価格（税込）');
    const keys = PAID_PLAN_KEYS.flatMap((p) => BILLING_INTERVALS.map((i) => priceLookupKey(p, i)));
    // Archived prices keep their lookup key, and Stripe lists them only on request
    const found = [
      ...(await this.client.listAll<StripePrice>('/v1/prices', {
        lookup_keys: keys,
        active: true,
      })),
      ...(await this.client.listAll<StripePrice>('/v1/prices', {
        lookup_keys: keys,
        active: false,
      })),
    ];
    for (const plan of PAID_PLAN_KEYS)
      for (const interval of BILLING_INTERVALS)
        await this.price(
          plan,
          interval,
          found.find((p) => p.lookup_key === priceLookupKey(plan, interval)) ?? null,
        );
  }

  private async price(plan: PaidPlanKey, interval: BillingInterval, found: StripePrice | null) {
    const lookupKey = priceLookupKey(plan, interval);
    const amount = LIST_PRICES_JPY[plan][interval];
    const label = `${PLANS[plan].name} ${INTERVAL_JA[interval]}`;
    const use = (p: StripePrice | null) => {
      if (p) this.values.set(PRICE_ENV[plan][interval], p.id);
    };
    const create = (transfer: boolean) =>
      this.write<StripePrice>('作成', `${label} ${yen(amount)}（${lookupKey}）`, '/v1/prices', {
        product: STRIPE_PRODUCTS[plan].id,
        currency: 'jpy',
        unit_amount: amount,
        recurring: { interval },
        tax_behavior: 'inclusive',
        lookup_key: lookupKey,
        transfer_lookup_key: transfer || undefined,
        nickname: `${PLANS[plan].name} ${INTERVAL_JA[interval]}`,
        metadata: { voxigon_plan: plan, voxigon_interval: interval },
      });
    if (!found) return use(await create(false));

    const taxOpen = (found.tax_behavior ?? 'unspecified') === 'unspecified';
    // Differences that make the price wrong for this plan. Stripe cannot change them on an existing price
    const wrong = [
      found.product !== STRIPE_PRODUCTS[plan].id && '商品',
      found.currency !== 'jpy' && '通貨',
      (found.recurring?.interval !== interval || found.recurring.interval_count !== 1) && '期間',
      found.tax_behavior === 'exclusive' && '税の扱い（税別）',
      found.unit_amount === null && '金額の決め方',
    ].filter(Boolean);
    const otherAmount = found.unit_amount !== amount;
    if ((wrong.length || otherAmount) && this.opts.replacePrices) {
      this.notes.push(
        `${label} の今の契約は、前の価格（${found.id}、${yen(found.unit_amount)}）のまま続きます。環境変数を新しい価格に変えて配備した後、前の価格をダッシュボードでアーカイブできます。`,
      );
      return use(await create(true));
    }
    if (wrong.length) {
      this.problem(
        `${label}（${found.id}）は${wrong.join('・')}がこのプランと合いません。--replace-prices を付けると、一覧の金額（${yen(amount)}）で新しい価格を作ります`,
      );
      return;
    }
    const text = `${label} ${yen(found.unit_amount)}（${lookupKey}、${found.id}）`;
    if (!found.active || taxOpen)
      await this.write('更新', text, `/v1/prices/${found.id}`, {
        active: true,
        tax_behavior: taxOpen ? 'inclusive' : undefined,
      });
    else this.same(text);
    if (otherAmount)
      this.lines.push(
        `    金額がコードの一覧（${yen(amount)}）と違います。お客様に表示・請求するのは Stripe の金額です。一覧の金額に替えるときは --replace-prices を付けます`,
      );
    use(found);
  }

  async portal() {
    this.title('カスタマーポータル（支払い方法の変更・請求書）');
    const all = await this.client.listAll<PortalConfiguration>(
      '/v1/billing_portal/configurations',
      { active: true },
    );
    const mine = all.find((c) => c.metadata?.voxigon === PORTAL_MARK.voxigon);
    const right =
      mine &&
      Object.entries(PORTAL_FEATURES).every(([name, want]) => {
        const have = mine.features[name];
        return (
          (have?.enabled ?? false) === want.enabled &&
          (!('allowed_updates' in want) ||
            sameSet(want.allowed_updates, have?.allowed_updates ?? []))
        );
      });
    const what = '支払い方法・請求先・請求書を開ける。プランの変更と解約は voxigon の画面で行う';
    if (!mine) {
      const made = await this.write<PortalConfiguration>(
        '作成',
        what,
        '/v1/billing_portal/configurations',
        { name: 'voxigon', features: PORTAL_FEATURES, metadata: PORTAL_MARK },
      );
      if (made) this.values.set('STRIPE_PORTAL_CONFIGURATION', made.id);
      return;
    }
    if (right) this.same(`${what}（${mine.id}）`);
    else
      await this.write(
        '更新',
        `${what}（${mine.id}）`,
        `/v1/billing_portal/configurations/${mine.id}`,
        { features: PORTAL_FEATURES },
      );
    this.values.set('STRIPE_PORTAL_CONFIGURATION', mine.id);
  }

  /** Last, so that the signing secret it may print is never lost to an error in a later step */
  async webhook() {
    this.title('Webhook');
    const url = `${this.settings.baseUrl}${WEBHOOK_PATH}`;
    if (!url.startsWith('https://')) {
      this.lines.push(
        `  飛ばします：Stripe は ${url} に通知を送れません。手元では Stripe CLI の`,
        `    stripe listen --forward-to ${url}`,
        '    を使い、表示された署名の鍵（whsec_）を STRIPE_WEBHOOK_SECRET に設定してください',
      );
      return;
    }
    const events = [...HANDLED_STRIPE_EVENTS];
    const mine = (await this.client.listAll<WebhookEndpoint>('/v1/webhook_endpoints')).filter(
      (e) => e.url === url,
    );
    const what = `${url}（イベント ${events.length}種類）`;
    if (!mine.length) {
      const made = await this.write<WebhookEndpoint>('作成', what, '/v1/webhook_endpoints', {
        url,
        enabled_events: events,
        api_version: STRIPE_API_VERSION,
        description: 'voxigon: subscriptions and invoices',
      });
      if (made?.secret) this.values.set('STRIPE_WEBHOOK_SECRET', made.secret);
      return;
    }
    if (mine.length > 1)
      this.problem(
        `同じ URL の宛先が ${mine.length}件あります（${mine.map((e) => e.id).join('、')}）。使わないほうをダッシュボードで削除してください`,
      );
    for (const e of mine) {
      if (!sameSet(e.enabled_events, events) || e.status !== 'enabled')
        await this.write('更新', `${what}（${e.id}）`, `/v1/webhook_endpoints/${e.id}`, {
          enabled_events: events,
          disabled: false,
        });
      else this.same(`${what}（${e.id}）`);
      // The receiver reads only the type and the IDs and asks for the state again, so another version still works
      if (e.api_version !== STRIPE_API_VERSION)
        this.lines.push(
          `    API の版が ${e.api_version ?? 'アカウントの既定'} です（コードは ${STRIPE_API_VERSION}）。版は後から変えられません。そろえるときは、この宛先を削除してからもう一度実行してください`,
        );
    }
    this.notes.push(
      'Webhook の署名の鍵（STRIPE_WEBHOOK_SECRET）は、作成したときだけ表示します。手元にないときは、ダッシュボードの Webhook の画面でこの宛先を開き、署名シークレットを表示してください。',
    );
  }
}

export async function runBillingSetup(env: Env, args: string[]): Promise<Result> {
  const unknown = args.filter((a) => a !== '--apply' && a !== '--replace-prices');
  if (unknown.length) return { code: 2, message: ['使い方:', BILLING_SETUP_USAGE].join('\n') };
  const settings = readSettings(env);
  if ('problem' in settings) return { code: 2, message: settings.problem };
  const apply = args.includes('--apply');
  const setup = new Setup(
    new StripeClient({ secretKey: settings.key, apiBase: settings.apiBase }),
    settings,
    { apply, replacePrices: args.includes('--replace-prices') },
  );
  let failure: string | null = null;
  try {
    await setup.account();
    await setup.products();
    await setup.prices();
    await setup.portal();
    await setup.webhook();
  } catch (err) {
    if (!(err instanceof StripeApiError)) throw err;
    // Stripe masks keys in its messages. This makes sure of it
    failure = err.message.replaceAll(settings.key, '（鍵）');
  }

  const out = [...setup.lines];
  if (failure)
    out.push(
      '',
      `Stripe がエラーを返したため、ここで止めました：${failure}`,
      apply
        ? 'ここまでの設定は残っています。原因を直してからもう一度実行すると、残りだけを行います。'
        : '何も変えていません。',
    );
  const values = [...setup.values];
  // Switches the contracts on, so it stands with the values it needs
  if (values.length) values.unshift(['BILLING_DRIVER', 'stripe']);
  const lines = values.map(([k, v]) => ({ k, line: `${k}=${v}`, set: env[k] === v }));
  const missing = lines.filter((l) => !l.set);
  if (missing.length)
    out.push('', '設定する環境変数（アプリの設定に、このまま貼る）', ...missing.map((l) => l.line));
  if (lines.length > missing.length)
    out.push(
      '',
      `設定済み：${lines
        .filter((l) => l.set)
        .map((l) => l.k)
        .join('、')}`,
    );
  if (setup.values.has('STRIPE_WEBHOOK_SECRET'))
    out.push(
      '',
      '注意：STRIPE_WEBHOOK_SECRET は秘密の値で、表示するのは今回だけです。秘密管理に保存し、この出力をチャット・課題の管理・リポジトリに貼らないでください。',
    );
  if (setup.notes.length) out.push('', ...setup.notes);
  if (!apply && !failure)
    out.push(
      '',
      setup.changes
        ? `Stripe にはまだ何も書き込んでいません。上の ${setup.changes}件を行うには --apply を付けて実行してください。`
        : setup.problems
          ? `確認が必要な項目が ${setup.problems}件あります。ほかに書き込むものはありません。`
          : 'Stripe の設定はそろっています。書き込むものはありません。',
    );
  return { code: failure || setup.problems ? 1 : 0, message: out.join('\n').trim() };
}
