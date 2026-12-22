import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Cookie,
  type Page,
} from '@playwright/test';
import { FAKE_STRIPE_URL } from './env';
import {
  adminCli,
  apiSignUp,
  expectNoHorizontalOverflow,
  PASSWORD,
  SiteApi,
  snap,
  uniqueEmail,
  withE2eDb,
} from './helpers';

// M08 の実演（R09）：試験用の決済サービス（test/fake-stripe.ts）で、申込・カードの拒否・プラン変更（日割り）・
// 支払いの失敗と回復・通知の重複／順序逆転／取りこぼし・解約と公開の停止（410）・再契約・AI の再送を通常の画面と API で通す。
// 本物の決済サービスのテスト環境での確認は、鍵の設定（D-10）の後にステージングで行う（台帳を参照）。

interface Account {
  cookies: Cookie[];
  org: { id: string; slug: string };
  email: string;
}
interface Overview {
  account: {
    state: string;
    plan: string;
    periodEnd: string | null;
    endedAt: string | null;
    purgeAfter: string | null;
  };
  invoices: { id: string; total: number; amountPaid: number; status: string }[];
}

const xff = () => (test.info().project.name === 'desktop' ? '203.0.113.16' : '203.0.113.26');
const rand = () => Math.random().toString(36).slice(2, 8);

/** 登録の回数制限の枠をほかの試験と分けて登録し、Cookie を返す */
async function account(
  playwright: { request: { newContext: (o: object) => Promise<APIRequestContext> } },
  baseURL: string,
  orgName: string,
  plan: 'free' | 'business' = 'free',
): Promise<Account> {
  const request = await playwright.request.newContext({
    baseURL,
    extraHTTPHeaders: { 'x-forwarded-for': xff() },
  });
  const email = uniqueEmail('billing');
  const { org } = await apiSignUp(request, orgName, { plan, email });
  const cookies = (await request.storageState()).cookies;
  await request.dispose();
  return { cookies, org, email };
}

/** 試験用の決済サービスの操作（カードの失敗・更新日の到来・通知の保留など） */
async function fake<T = unknown>(what: string, body?: object): Promise<T> {
  const res = await fetch(`${FAKE_STRIPE_URL}/_control/${what}`, {
    method: body ? 'POST' : 'GET',
    body: body ? JSON.stringify(body) : undefined,
  });
  expect(res.status, `fake ${what}`).toBe(200);
  return (await res.json()) as T;
}

interface FakeState {
  subscriptions: { id: string; customer: string; status: string }[];
  invoices: { id: string; customer: string; status: string; amount_paid: number }[];
  charges: { id: string; customer: string; invoice: string; amount: number }[];
  events: { id: string; type: string; deliveries: unknown[] }[];
}

async function stripeIds(orgId: string) {
  return withE2eDb(async (c) => {
    const r = await c.query(
      'select stripe_customer_id, stripe_subscription_id from billing_accounts where org_id = $1',
      [orgId],
    );
    return {
      customer: r.rows[0]?.stripe_customer_id as string,
      subscription: r.rows[0]?.stripe_subscription_id as string,
    };
  });
}

async function overview(request: APIRequestContext, orgId: string): Promise<Overview> {
  const res = await request.get(`/api/v1/orgs/${orgId}/billing`);
  expect(res.status()).toBe(200);
  return (await res.json()) as Overview;
}

/** 通知（Webhook）をワーカーが処理して契約の状態が変わるまで待つ */
async function waitState(request: APIRequestContext, orgId: string, state: string, plan?: string) {
  await expect
    .poll(
      async () => {
        const o = await overview(request, orgId);
        return plan ? `${o.account.state}:${o.account.plan}` : o.account.state;
      },
      { timeout: 20_000 },
    )
    .toBe(plan ? `${state}:${plan}` : state);
}

/** 二重請求がないこと：決済サービス側で、1つの請求に支払いは1回、有料の契約は1つ */
async function expectNoDoubleCharge(customer: string) {
  const s = await fake<FakeState>('state');
  const charges = s.charges.filter((c) => c.customer === customer);
  const perInvoice = new Map<string, number>();
  for (const c of charges) perInvoice.set(c.invoice, (perInvoice.get(c.invoice) ?? 0) + 1);
  expect([...perInvoice.values()].every((n) => n === 1)).toBe(true);
  const live = s.subscriptions.filter(
    (x) =>
      x.customer === customer && ['active', 'past_due', 'unpaid', 'trialing'].includes(x.status),
  );
  expect(live.length).toBeLessThanOrEqual(1);
  return { charges, invoices: s.invoices.filter((i) => i.customer === customer) };
}

/** こちらの請求書の記録が決済サービスと一致する（件数・支払額） */
async function expectInvoicesMatch(orgId: string, customer: string) {
  const s = await fake<FakeState>('state');
  const theirs = s.invoices
    .filter((i) => i.customer === customer)
    .map((i) => `${i.id}:${i.status}:${i.amount_paid}`)
    .sort();
  await expect
    .poll(
      async () =>
        withE2eDb(async (c) =>
          (
            await c.query(
              'select stripe_invoice_id, status, amount_paid from billing_invoices where org_id = $1',
              [orgId],
            )
          ).rows
            .map((r) => `${r.stripe_invoice_id}:${r.status}:${r.amount_paid}`)
            .sort(),
        ),
      { timeout: 20_000 },
    )
    .toEqual(theirs);
}

const createSite = (request: APIRequestContext, orgId: string, name: string) =>
  request.post(`/api/v1/orgs/${orgId}/sites`, { data: { name } });

const state = (page: Page) => page.getByTestId('billing-state');

/**
 * 公開サイトを Cookie のない閲覧者として開き、応答の状態を返す
 * （*.sites.localhost は Chromium が手元に向ける。ホスト名の対応は数秒覚えている）
 */
async function visit(browser: Browser, url: string) {
  const ctx = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': xff() } });
  try {
    const page = await ctx.newPage();
    const res = (await page.goto(url))!;
    return { status: res.status(), text: await res.text() };
  } finally {
    await ctx.close();
  }
}

test.describe.serial('契約・請求（R09）', () => {
  test.skip(
    () => test.info().project.name !== 'desktop',
    '契約の流れは PC で1回通す（画面幅の確認は別の試験）',
  );

  let owner: Account;
  let ids: { customer: string; subscription: string };
  let publicUrl = '';

  test.beforeAll(async ({ playwright }, testInfo) => {
    owner = await account(playwright, testInfo.project.use.baseURL!, `契約の確認 ${rand()}`);
  });

  test.beforeEach(async ({ page }) => {
    await page.context().addCookies(owner.cookies);
    page.on('dialog', (d) => void d.accept());
  });

  test('無料プランの上限 → 申込（決済画面の使い回し・カードの拒否）→ 契約中。通知の重複で二重に計上しない', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const req = page.request;
    // 無料プランはサイト1件まで（上限の超過は 402 と理由）
    expect((await createSite(req, owner.org.id, 'サイト1')).status()).toBe(200);
    const over = await createSite(req, owner.org.id, 'サイト2');
    expect(over.status()).toBe(402);
    expect((await over.json()).error).toMatchObject({ code: 'plan_limit' });

    await page.goto(`/app/${owner.org.slug}/billing`);
    await expect(state(page)).toHaveText('無料プラン');
    await expect(page.getByTestId('plan-starter')).toContainText('4,980／月（税込）');
    await snap(page, 'm08-billing-free', { fullPage: true });

    await page.getByRole('button', { name: 'スタンダードを申し込む' }).click();
    await page.waitForURL((u) => u.href.startsWith(`${FAKE_STRIPE_URL}/checkout/cs_test_`));
    const first = page.url();
    await expect(page.getByText('starter：月額 4,980円（税込）')).toBeVisible();

    // 申し込みをやめて戻り、もう一度押しても同じ決済画面（同じ組織から2つ申し込めない）
    await page.getByRole('link', { name: '戻る' }).click();
    await page.waitForURL(new RegExp(`/app/${owner.org.slug}/billing`));
    await expect(
      page.getByRole('status').filter({ hasText: 'お申し込みを中断しました' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'スタンダードを申し込む' }).click();
    await page.waitForURL(/\/checkout\/cs_test_/);
    expect(page.url()).toBe(first);

    // カードの拒否：契約は作られない
    await page.getByRole('button', { name: '支払う（拒否されるテストカード）' }).click();
    await expect(page.getByRole('alert')).toContainText('カードが拒否されました');
    await page.getByRole('button', { name: '支払う（有効なテストカード）' }).click();
    await page.waitForURL(new RegExp(`/app/${owner.org.slug}/billing`));
    await expect(
      page.getByRole('status').filter({ hasText: 'お申し込みが完了しました' }),
    ).toBeVisible();
    await expect(state(page)).toHaveText('契約中');
    await expect(page.getByTestId('billing-plan')).toHaveText('スタンダード');
    await snap(page, 'm08-billing-active', { fullPage: true });

    ids = await stripeIds(owner.org.id);
    const before = await expectNoDoubleCharge(ids.customer);
    expect(before.charges.map((c) => c.amount)).toEqual([4980]);

    // 同じ通知が3回ずつ届いても（再送）、請求書・状態は1件分
    const s = await fake<FakeState>('state');
    const recent = s.events.slice(-3).map((e) => e.id);
    await fake('resend', { eventIds: recent });
    await fake('resend', { eventIds: recent });
    await expect
      .poll(
        () =>
          withE2eDb(
            async (c) =>
              (
                await c.query(
                  `select count(*)::int as n from billing_events where id = any($1) and deliveries >= 3 and status = 'processed'`,
                  [recent],
                )
              ).rows[0].n,
          ),
        { timeout: 20_000 },
      )
      .toBe(3);
    await expectInvoicesMatch(owner.org.id, ids.customer);
    const o = await overview(req, owner.org.id);
    expect(o.invoices).toHaveLength(1);
    expect(o.account.state).toBe('active');
    await expectNoDoubleCharge(ids.customer);

    // スタンダードはサイト3件まで
    expect((await createSite(req, owner.org.id, 'サイト2')).status()).toBe(200);
  });

  test('プラン変更（日割り）：通知が逆順に届いても最新の状態。下位への変更は利用量が収まるときだけ', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const req = page.request;
    await page.goto(`/app/${owner.org.slug}/billing`);
    await fake('hold', { hold: true });
    try {
      await page.getByRole('button', { name: 'ビジネスに変更' }).click();
      await expect(
        page.getByRole('status').filter({ hasText: 'ビジネスプランに変更しました' }),
      ).toBeVisible();
      await expect(page.getByTestId('billing-plan')).toHaveText('ビジネス');
    } finally {
      await fake('hold', { hold: false });
    }
    // 保留していた通知を逆順に配信（古い「スタンダード」の通知が後に届く）
    const delivered = await fake<{ delivered: string[] }>('flush', { order: 'reverse' });
    expect(delivered.delivered.length).toBeGreaterThan(0);
    await expect
      .poll(
        () =>
          withE2eDb(
            async (c) =>
              (
                await c.query(
                  `select count(*)::int as n from billing_events where org_id = $1 and status in ('received', 'failed')`,
                  [owner.org.id],
                )
              ).rows[0].n,
          ),
        { timeout: 20_000 },
      )
      .toBe(0);
    await waitState(req, owner.org.id, 'active', 'business');
    // 日割りの差額は1回だけ請求される
    const { charges } = await expectNoDoubleCharge(ids.customer);
    expect(charges).toHaveLength(2);
    expect(charges[1]!.amount).toBeGreaterThan(0);
    expect(charges[1]!.amount).toBeLessThanOrEqual(19800 - 4980);
    await expectInvoicesMatch(owner.org.id, ids.customer);

    // サイトを4件にすると、スタンダード（3件まで）へは変えられない
    for (const n of [3, 4])
      expect((await createSite(req, owner.org.id, `サイト${n}`)).status()).toBe(200);
    await page.reload();
    const starter = page.getByTestId('plan-starter');
    await expect(starter).toContainText('サイト 4件（上限 3件）');
    await expect(starter.getByRole('button', { name: 'スタンダードに変更' })).toBeDisabled();
    const down = await req.post(`/api/v1/orgs/${owner.org.id}/billing/plan`, {
      data: { plan: 'starter' },
    });
    expect(down.status()).toBe(409);
    expect((await down.json()).error.code).toBe('over_plan_limits');
  });

  test('支払いの失敗：猶予中の知らせ → 制限（公開・追加を止める）→ 支払い方法の更新で回復', async ({
    page,
    browser,
  }) => {
    test.setTimeout(90_000);
    const req = page.request;
    // 公開しておく（制限中も公開中のサイトは表示し続ける）
    const site = await SiteApi.create(req, owner.org.id, '公開中のサイト');
    const pub = await req.post(`/api/v1/orgs/${owner.org.id}/sites/${site.siteId}/publications`, {
      data: { requestId: `pub-${rand()}-${rand()}`, revisionId: site.head },
    });
    expect(pub.status(), await pub.text()).toBeLessThan(300);
    const pubId = (await pub.json()).publication.id as string;
    await expect
      .poll(
        async () =>
          (
            await (
              await req.get(
                `/api/v1/orgs/${owner.org.id}/sites/${site.siteId}/publications/${pubId}`,
              )
            ).json()
          ).publication.status,
        { timeout: 30_000 },
      )
      .toBe('succeeded');
    const settings = await (
      await req.get(`/api/v1/orgs/${owner.org.id}/sites/${site.siteId}/publish-settings`)
    ).json();
    publicUrl = settings.subdomainUrl as string;

    await fake('card', { customer: ids.customer, fails: true });
    await fake('advance', { subscription: ids.subscription });
    await waitState(req, owner.org.id, 'past_due');
    await page.goto(`/app/${owner.org.slug}`);
    await expect(page.getByTestId('contract-banner')).toContainText(
      'お支払いを確認できませんでした',
    );
    // 猶予中は使い続けられる
    expect((await createSite(req, owner.org.id, '猶予中のサイト')).status()).toBe(200);
    await snap(page, 'm08-banner-past-due');

    // 2回目の更新日も未払い：制限（公開・AI・追加を止める。表示と編集は続く）
    await fake('advance', { subscription: ids.subscription });
    await waitState(req, owner.org.id, 'restricted');
    const blocked = await createSite(req, owner.org.id, '制限中のサイト');
    expect(blocked.status()).toBe(402);
    expect((await blocked.json()).error.code).toBe('payment_required');
    expect((await visit(browser, publicUrl)).status).toBe(200);

    await page.goto(`/app/${owner.org.slug}/billing`);
    await expect(state(page)).toHaveText('利用を制限中（未払い）');
    await expect(page.getByTestId('contract-banner')).toContainText('公開・AI・追加を止めています');
    await snap(page, 'm08-billing-restricted', { fullPage: true });
    await page.getByRole('button', { name: '支払い方法を更新する' }).click();
    await page.waitForURL((u) => u.href.startsWith(`${FAKE_STRIPE_URL}/portal/`));
    await page.getByRole('button', { name: '支払い方法を更新する（有効なテストカード）' }).click();
    await expect(page.getByRole('status')).toHaveText('支払い方法を更新しました。');
    await page.getByRole('link', { name: 'サービスに戻る' }).click();
    await page.waitForURL(new RegExp(`/app/${owner.org.slug}/billing`));
    await waitState(req, owner.org.id, 'active', 'business');
    await page.reload();
    await expect(state(page)).toHaveText('契約中');
    await expect(page.getByTestId('contract-banner')).toHaveCount(0);
    expect((await createSite(req, owner.org.id, '回復後のサイト')).status()).toBe(200);
    await expectNoDoubleCharge(ids.customer);
    await expectInvoicesMatch(owner.org.id, ids.customer);
  });

  test('通知の取りこぼし：運営の顧客管理で決済サービスと照合して回復する', async ({
    page,
    browser,
    playwright,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    const req = page.request;
    const before = await overview(req, owner.org.id);
    // 更新日の通知（請求書の作成・支払い）が届かない
    await fake('drop', { count: 2 });
    await fake('advance', { subscription: ids.subscription });
    const stale = await overview(req, owner.org.id);
    expect(stale.invoices).toHaveLength(before.invoices.length);

    const op = await account(playwright, baseURL!, `運営 ${rand()}`);
    expect(adminCli(['operator', 'grant', op.email])).toContain('運営者');
    const ctx = await browser.newContext({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
    try {
      await ctx.addCookies(op.cookies);
      const ops = await ctx.newPage();
      await ops.goto('/ops/customers');
      await ops.getByLabel('組織の名前・URL名で探す').fill(owner.org.slug);
      await ops.getByRole('button', { name: '探す' }).click();
      const row = ops.getByTestId(`customer-${owner.org.slug}`);
      await expect(row).toContainText('契約中');
      await row.getByRole('link').first().click();
      await expect(ops.getByTestId('ops-customer-state')).toHaveText('契約中');
      await ops.getByRole('button', { name: '決済サービスと照合する' }).click();
      await expect(ops.getByRole('status')).toContainText('決済サービスの状態に合わせました');
      await snap(ops, 'm08-ops-customer', { fullPage: true });
    } finally {
      await ctx.close();
    }
    const after = await overview(req, owner.org.id);
    expect(after.invoices).toHaveLength(before.invoices.length + 1);
    expect(new Date(after.account.periodEnd!).getTime()).toBeGreaterThan(
      new Date(before.account.periodEnd!).getTime(),
    );
    await expectInvoicesMatch(owner.org.id, ids.customer);
    await expectNoDoubleCharge(ids.customer);
    // 照合の操作は監査履歴に残る
    const audit = await withE2eDb(
      async (c) =>
        (
          await c.query(
            `select count(*)::int as n from audit_events where org_id = $1 and action = 'billing.operator_reconciled'`,
            [owner.org.id],
          )
        ).rows[0].n,
    );
    expect(audit).toBe(1);
  });

  test('AI の依頼の再送・ジョブの再配送で利用量を二重に計上しない', async ({ page }) => {
    test.setTimeout(90_000);
    const req = page.request;
    const site = await SiteApi.create(req, owner.org.id, 'AIの再送');
    const base = `/api/v1/orgs/${owner.org.id}/sites/${site.siteId}/ai/runs`;
    const usage0 = (await (await req.get(`/api/v1/orgs/${owner.org.id}/ai/usage`)).json()).usage;
    const body = {
      kind: 'edit',
      instruction: '見出しを短くして',
      requestId: `ai-${rand()}-${rand()}`,
      baseRevisionId: site.head,
    };
    const a = await req.post(base, { data: body });
    const b = await req.post(base, { data: body });
    expect(a.status()).toBe(202);
    expect(b.status()).toBe(200);
    const runId = (await a.json()).run.id as string;
    expect((await b.json()).run.id).toBe(runId);
    await expect
      .poll(async () => (await (await req.get(`${base}/${runId}`)).json()).run.status, {
        timeout: 30_000,
      })
      .toMatch(/^(succeeded|needs_input|refused|failed)$/);
    const usage1 = (await (await req.get(`/api/v1/orgs/${owner.org.id}/ai/usage`)).json()).usage;
    expect(Number(usage1.runs)).toBe(Number(usage0.runs) + 1);

    // ワーカーが完了を記録する前に止まった場合と同じく、同じジョブがもう一度届く
    const jobId = await withE2eDb(async (c) => {
      const r = await c.query(
        `update jobs set status = 'queued', run_at = now(), locked_by = null, lease_expires_at = null
          where id = (select job_id from ai_runs where id = $1) returning id, attempts`,
        [runId],
      );
      return r.rows[0] as { id: string; attempts: number };
    });
    await expect
      .poll(
        () =>
          withE2eDb(
            async (c) =>
              (await c.query('select status, attempts from jobs where id = $1', [jobId.id]))
                .rows[0],
          ),
        { timeout: 20_000 },
      )
      .toMatchObject({ status: 'succeeded', attempts: jobId.attempts + 1 });
    const usage2 = (await (await req.get(`/api/v1/orgs/${owner.org.id}/ai/usage`)).json()).usage;
    expect(usage2.usedYen).toBe(usage1.usedYen);
    expect(Number(usage2.runs)).toBe(Number(usage1.runs));
    await page.goto(`/app/${owner.org.slug}/billing`);
    await expect(page.getByRole('row', { name: /今月のAIの利用/ })).toContainText(
      `${Math.ceil(usage2.usedYen).toLocaleString('ja-JP')}円`,
    );
  });

  test('解約：予約と取り消し → 期間の終わりで公開を停止（410）・閲覧のみ・保持期間の表示 → 再契約で再開', async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    const req = page.request;
    await page.goto(`/app/${owner.org.slug}/billing`);
    await page.getByRole('button', { name: '期間の終わりで解約する' }).click();
    await expect(state(page)).toHaveText('解約の予約中');
    await page.getByRole('button', { name: '解約の予約を取り消す' }).click();
    await expect(state(page)).toHaveText('契約中');
    await page.getByRole('button', { name: '期間の終わりで解約する' }).click();
    await expect(state(page)).toHaveText('解約の予約中');
    await snap(page, 'm08-billing-canceling');

    await fake('advance', { subscription: ids.subscription });
    await waitState(req, owner.org.id, 'ended');

    // 公開サイト：利用者への表示（「公開を終了しました」）と同じく 410
    await expect
      .poll(async () => (await visit(browser, publicUrl)).status, { timeout: 15_000 })
      .toBe(410);
    expect((await visit(browser, publicUrl)).text).toContain('このサイトは公開を終了しました');

    // 管理画面は閲覧のみ。保持期間（30日）の後の削除日を表示する
    const blocked = await createSite(req, owner.org.id, '終了後のサイト');
    expect(blocked.status()).toBe(402);
    expect((await blocked.json()).error.code).toBe('contract_ended');
    const o = await overview(req, owner.org.id);
    const days = (Date.parse(o.account.purgeAfter!) - Date.parse(o.account.endedAt!)) / 86_400_000;
    expect(days).toBe(30);
    const purgeDay = new Date(o.account.purgeAfter!).toLocaleDateString('ja-JP', {
      dateStyle: 'long',
      timeZone: 'Asia/Tokyo',
    });
    await page.reload();
    await expect(state(page)).toHaveText('契約終了');
    await expect(page.getByTestId('contract-banner')).toContainText(
      `${purgeDay}にサイト・素材を削除します`,
    );
    await expect(page.getByRole('alert').filter({ hasText: '公開を終了しました' })).toContainText(
      purgeDay,
    );
    await snap(page, 'm08-billing-ended', { fullPage: true });

    // 保持期間内に再び申し込めば、公開サイトもそのまま戻る
    await page.getByRole('button', { name: 'スタンダードを申し込む' }).click();
    await page.waitForURL(/\/checkout\/cs_test_/);
    await page.getByRole('button', { name: '支払う（有効なテストカード）' }).click();
    await page.waitForURL(new RegExp(`/app/${owner.org.slug}/billing`));
    await expect(state(page)).toHaveText('契約中');
    await expect
      .poll(async () => (await visit(browser, publicUrl)).status, { timeout: 15_000 })
      .toBe(200);
    ids = await stripeIds(owner.org.id);
    await expectNoDoubleCharge(ids.customer);
    await expectInvoicesMatch(owner.org.id, ids.customer);
  });
});

test('問い合わせ：顧客の問い合わせに運営が返信し、顧客の画面とメールに届く', async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  test.skip(test.info().project.name !== 'desktop', '画面幅の確認は別の試験');
  test.setTimeout(90_000);
  const customer = await account(playwright, baseURL!, `問い合わせの確認 ${rand()}`);
  await page.context().addCookies(customer.cookies);
  const subject = `請求書の宛名 ${rand()}`;
  await page.goto(`/app/${customer.org.slug}/support`);
  await page.getByLabel('種類').selectOption({ label: '契約・請求' });
  await page.getByLabel('件名').fill(subject);
  await page.getByLabel('内容').fill('請求書の宛名を会社名にしたいです。');
  // 二度押し：同じ識別子で送るので1件
  const send = page.getByRole('button', { name: '送信する' });
  await send.dblclick();
  await expect(page.getByRole('heading', { name: subject })).toBeVisible();
  const ticketId = new URL(page.url()).searchParams.get('ticket')!;
  const count = await withE2eDb(
    async (c) =>
      (
        await c.query('select count(*)::int as n from support_tickets where org_id = $1', [
          customer.org.id,
        ])
      ).rows[0].n,
  );
  expect(count).toBe(1);

  const op = await account(playwright, baseURL!, `運営 ${rand()}`);
  adminCli(['operator', 'grant', op.email]);
  const ctx = await browser.newContext({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
  try {
    await ctx.addCookies(op.cookies);
    const ops = await ctx.newPage();
    await ops.goto('/ops/support');
    await ops.getByRole('link', { name: subject }).click();
    await ops
      .getByLabel('返信（作成者にメールで届きます）')
      .fill('宛名は請求書の画面から変更できます。');
    await ops.getByRole('button', { name: '送信する' }).click();
    await expect(ops.getByText('宛名は請求書の画面から変更できます。')).toBeVisible();
    await expect(ops.getByText('返信済み', { exact: true })).toBeVisible();
    await snap(ops, 'm08-ops-support', { fullPage: true });
  } finally {
    await ctx.close();
  }

  await page.goto(`/app/${customer.org.slug}/support?ticket=${ticketId}`);
  const reply = page.locator('.support__msg--operator');
  await expect(reply).toContainText('運営チーム');
  await expect(reply).toContainText('宛名は請求書の画面から変更できます。');
  await expect(page.getByText('返信あり', { exact: true })).toBeVisible();
  await snap(page, 'm08-support-thread', { fullPage: true });
  const mail = await withE2eDb(
    async (c) =>
      (
        await c.query(
          `select body_text from email_outbox where to_address = $1 and kind = 'support.replied'`,
          [customer.email],
        )
      ).rows,
  );
  expect(mail).toHaveLength(1);
  expect(mail[0].body_text).toContain('宛名は請求書の画面から変更できます。');
});

test('退会：消えるもの・残るものを示し、パスワードで確認する。以後はログインできない', async ({
  page,
  playwright,
  baseURL,
}) => {
  test.skip(test.info().project.name !== 'desktop', '画面幅の確認は別の試験');
  const user = await account(playwright, baseURL!, `退会の確認 ${rand()}`);
  await page.context().addCookies(user.cookies);
  await page.goto(`/app/${user.org.slug}`);
  await page.getByTitle('アカウント').click();
  await page.waitForURL('**/app/account');
  await expect(page.getByText('削除する組織（あなただけが所属）')).toBeVisible();
  await page.getByLabel('パスワード（本人の確認）').fill('wrong-password-000');
  await page.getByLabel('上の内容を確認し、取り消せないことに同意します').check();
  await page.getByRole('button', { name: '退会する' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'パスワードが違います' })).toBeVisible();
  await page.getByLabel('パスワード（本人の確認）').fill(PASSWORD);
  await page.getByRole('button', { name: '退会する' }).click();
  await expect(page.getByRole('heading', { name: '退会しました' })).toBeVisible();
  await snap(page, 'm08-withdrawn');
  const login = await page.request.post('/api/v1/auth/login', {
    data: { email: user.email, password: PASSWORD },
  });
  expect(login.status()).toBe(401);
  const orgs = await withE2eDb(
    async (c) =>
      (await c.query('select count(*)::int as n from organizations where id = $1', [user.org.id]))
        .rows[0].n,
  );
  expect(orgs).toBe(0);
});

test('契約・請求・問い合わせ・アカウントの画面は幅390pxでも横にはみ出さない', async ({
  page,
  playwright,
  baseURL,
}) => {
  test.skip(test.info().project.name !== 'mobile-390', 'PC は上の試験で確かめる');
  const user = await account(playwright, baseURL!, `幅の確認 ${rand()}`);
  await page.context().addCookies(user.cookies);
  for (const path of [
    `/app/${user.org.slug}/billing`,
    `/app/${user.org.slug}/support`,
    '/app/account',
  ]) {
    await page.goto(path);
    await expect(page.locator('h1')).toBeVisible();
    await expectNoHorizontalOverflow(page);
  }
  await page.goto(`/app/${user.org.slug}/billing`);
  await snap(page, 'm08-billing-free', { mobile: true, fullPage: true });
});
