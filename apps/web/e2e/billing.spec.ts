import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Cookie,
  type Locator,
  type Page,
} from '@playwright/test';
import { E2E_BASE_URL, FAKE_STRIPE_URL } from './env';
import {
  adminCli,
  apiSignUp,
  expectNoHorizontalOverflow,
  loseAnswers,
  lostConnection,
  PASSWORD,
  SiteApi,
  snap,
  uniqueEmail,
  withE2eDb,
} from './helpers';
import { openTemplate, Studio } from './studio';

// M08 の実演（R09）：試験用の決済サービス（test/fake-stripe.ts）で、申込・カードの拒否・プランと支払いの間隔の変更
// （金額の確認・日割り・期間の終わりでの変更）・支払いの失敗と回復・通知の重複／順序逆転／取りこぼし・解約と公開の停止（410）・
// 再契約・Free への移行・AI の再送を通常の画面と API で通す。上限に達した画面からの申し込み、Enterprise の相談も確かめる。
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
    interval: string | null;
    periodEnd: string | null;
    endedAt: string | null;
    purgeAfter: string | null;
  };
  invoices: { id: string; total: number; amountPaid: number; status: string }[];
}

// An address may sign up ten times an hour. The second attempt of a failed group needs ten more
const xff = () =>
  `203.0.113.${(test.info().project.name === 'desktop' ? 16 : 26) + 100 * test.info().retry}`;
const rand = () => Math.random().toString(36).slice(2, 8);

/** 登録の回数制限の枠をほかの試験と分けて登録し、Cookie を返す */
async function account(
  playwright: { request: { newContext: (o: object) => Promise<APIRequestContext> } },
  baseURL: string,
  orgName: string,
  plan: 'free' | 'team' = 'free',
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
    // An answer that never comes fails here, and does not use up the whole test without a word
    signal: AbortSignal.timeout(40_000),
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

/** 届いた通知の処理は後から決済サービスを読み直す。残っていると、次の試験で起こす変化まで読んでしまう */
const noticesHandled = () =>
  expect
    .poll(
      () =>
        withE2eDb(async (c) => {
          const open = `select count(*)::int as n from jobs
            where type = 'billing.event' and status in ('queued', 'running')`;
          return (await c.query(open)).rows[0].n;
        }),
      { timeout: 20_000 },
    )
    .toBe(0);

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
const BADGE = 'Made with voxigon';

/** 画面の金額（¥69,780）を数にする */
const yen = async (l: Locator) => Number((await l.innerText()).replace(/[^\d-]/g, ''));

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
    '契約の流れはPCで1回通す（画面幅の確認は別の試験）',
  );

  let owner: Account;
  let ids: { customer: string; subscription: string };
  let publicUrl = '';

  test.beforeAll(async ({ playwright }, testInfo) => {
    owner = await account(playwright, testInfo.project.use.baseURL!, `契約の確認 ${rand()}`);
  });

  // 確認は画面の中のダイアログで行う（ブラウザの confirm・alert は使わない）
  const browserDialogs: string[] = [];
  test.beforeEach(async ({ page }) => {
    await page.context().addCookies(owner.cookies);
    page.on('dialog', (d) => {
      browserDialogs.push(d.message());
      void d.dismiss();
    });
  });
  test.afterEach(() => expect(browserDialogs).toEqual([]));

  test('Free プランの上限 → 申込（決済画面の使い回し・カードの拒否）→ 契約中。通知の重複で二重に計上しない', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const req = page.request;
    // Free プランはサイト1件まで（上限の超過は 402 と理由）
    expect((await createSite(req, owner.org.id, 'サイト1')).status()).toBe(200);
    const over = await createSite(req, owner.org.id, 'サイト2');
    expect(over.status()).toBe(402);
    expect((await over.json()).error).toMatchObject({
      code: 'plan_limit',
      details: { limit: 'sites', current: 1, max: 1, plan: 'free', requiredPlan: 'personal' },
    });

    await page.goto(`/app/${owner.org.slug}/billing`);
    await expect(state(page)).toHaveText('Freeプラン');
    const personal = page.getByTestId('plan-personal');
    await expect(personal).toContainText('1,980／月（税込）');
    // 年払いに切り替えると、どのプランも年の料金になる
    await page.getByRole('radio', { name: '年払い' }).check();
    await expect(personal).toContainText('17,760／年（税込）');
    await expect(personal).toContainText('1か月あたり¥1,480');
    await expect(page.getByTestId('plan-team')).toContainText('71,760／年（税込）');
    await page.getByRole('radio', { name: '月払い' }).check();
    await expect(personal).toContainText('1,980／月（税込）');
    await snap(page, 'm08-billing-free', { fullPage: true });

    await page.getByRole('button', { name: 'Personalを申し込む' }).click();
    await page.waitForURL((u) => u.href.startsWith(`${FAKE_STRIPE_URL}/checkout/cs_test_`));
    const first = page.url();
    await expect(page.getByText('Personal：月額1,980円（税込）')).toBeVisible();

    // 申し込みをやめて戻り、もう一度押しても同じ決済画面（同じ組織から2つ申し込めない）
    await page.getByRole('link', { name: '戻る' }).click();
    await page.waitForURL(new RegExp(`/app/${owner.org.slug}/billing`));
    await expect(
      page.getByRole('status').filter({ hasText: 'お申し込みを中断しました' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Personalを申し込む' }).click();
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
    await expect(page.getByTestId('billing-plan')).toHaveText('Personal（月払い）');
    await snap(page, 'm08-billing-active', { fullPage: true });

    ids = await stripeIds(owner.org.id);
    const before = await expectNoDoubleCharge(ids.customer);
    expect(before.charges.map((c) => c.amount)).toEqual([1980]);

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

    // Personal はサイト3件まで
    expect((await createSite(req, owner.org.id, 'サイト2')).status()).toBe(200);
  });

  test('プラン変更（月払い → 上位の年払い）：請求の前に金額を示し、同じ額を1回だけ請求する。通知が逆順に届いても最新の状態。下位への変更は利用量が収まるときだけ', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const req = page.request;
    await page.goto(`/app/${owner.org.slug}/billing`);
    await page.getByRole('radio', { name: '年払い' }).check();
    const changeTo = page.getByRole('button', { name: 'Teamに変更' });
    const dialog = page.getByRole('dialog', { name: 'Team（年払い）に変更' });
    // 金額を見てからやめると、何も変わらない
    await changeTo.click();
    await expect(dialog.getByTestId('due-now')).toBeVisible();
    await dialog.getByRole('button', { name: '変更しない' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(changeTo).toBeFocused();
    expect((await expectNoDoubleCharge(ids.customer)).charges).toHaveLength(1);

    await fake('hold', { hold: true });
    let due = 0;
    try {
      await changeTo.click();
      await expect(dialog).toContainText('確定すると、すぐにTeam（年払い）に変わります。');
      due = await yen(dialog.getByTestId('due-now'));
      // 年の料金から、使っていない Personal の期間の分を引いた額
      expect(due).toBeLessThan(71_760);
      expect(due).toBeGreaterThanOrEqual(71_760 - 1_980);
      await expect(dialog).toContainText('Personal（月払い）の残りの期間の分');
      await snap(page, 'm08-billing-change');
      await dialog
        .getByRole('button', { name: `¥${due.toLocaleString('ja-JP')}を支払って変更する` })
        .click();
      await expect(
        page.getByRole('status').filter({ hasText: 'Team（年払い）に変更しました' }),
      ).toBeVisible();
      await expect(page.getByTestId('billing-plan')).toHaveText('Team（年払い）');
    } finally {
      await fake('hold', { hold: false });
    }
    // 保留していた通知を逆順に配信（古い「Personal」の通知が後に届く）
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
    await waitState(req, owner.org.id, 'active', 'team');
    // 画面で示した差額が、1回だけ請求される
    const { charges } = await expectNoDoubleCharge(ids.customer);
    expect(charges).toHaveLength(2);
    expect(charges[1]!.amount).toBe(due);
    await expectInvoicesMatch(owner.org.id, ids.customer);

    // サイトを4件にすると、Personal（3件まで）へは変えられない
    for (const n of [3, 4])
      expect((await createSite(req, owner.org.id, `サイト${n}`)).status()).toBe(200);
    await page.reload();
    const personal = page.getByTestId('plan-personal');
    await expect(personal).toContainText('サイト4件（上限3件）');
    await expect(personal.getByRole('button', { name: 'Personalに変更' })).toBeDisabled();
    for (const path of ['plan', 'plan/preview']) {
      const down = await req.post(`/api/v1/orgs/${owner.org.id}/billing/${path}`, {
        data: {
          plan: 'personal',
          interval: 'month',
          mode: 'period_end',
          requestId: `down-${rand()}-${rand()}`,
        },
      });
      expect(down.status()).toBe(409);
      expect((await down.json()).error.code).toBe('over_plan_limits');
    }
  });

  test('支払いの間隔（年払い → 月払い）：支払い済みの期間の終わりに変わる。今の請求はなく、それまで取り消せる', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const req = page.request;
    const { charges } = await expectNoDoubleCharge(ids.customer);
    await page.goto(`/app/${owner.org.slug}/billing`);
    await page.getByRole('radio', { name: '月払い' }).check();
    await page.getByRole('button', { name: '月払いに変更' }).click();
    const dialog = page.getByRole('dialog', { name: 'Team（月払い）に変更' });
    await expect(dialog.getByTestId('due-now')).toHaveText('¥0');
    await expect(dialog).toContainText('それまではTeam（年払い）のまま使えます');
    await expect(dialog).toContainText('に¥7,980');
    await dialog.getByRole('button', { name: '変更を予約する' }).click();
    await expect(page.getByRole('status').filter({ hasText: '変更を予約しました' })).toBeVisible();
    await expect(page.getByTestId('billing-plan')).toHaveText('Team（年払い）');
    await expect(page.getByTestId('plan-team')).toContainText('変更を予約中');

    await page.getByRole('button', { name: '変更の予約を取り消す' }).click();
    await expect(
      page.getByRole('status').filter({ hasText: '変更の予約を取り消しました' }),
    ).toBeVisible();
    await expect(page.getByText('変更を予約中')).toHaveCount(0);
    expect((await overview(req, owner.org.id)).account.interval).toBe('year');
    expect((await expectNoDoubleCharge(ids.customer)).charges).toHaveLength(charges.length);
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
    // 「サイトを作成」の画面は、見本の代わりに理由と行き先を示す
    await page.goto(`/app/${owner.org.slug}/new`);
    const reason = page.getByTestId('new-site-blocked');
    await expect(reason).toContainText('お支払いを確認できないため、公開・AI・追加を止めています');
    await expectNoHorizontalOverflow(page);

    await reason.getByRole('link', { name: '契約・請求を開く' }).click();
    await expect(state(page)).toHaveText('利用を制限中（未払い）');
    await expect(page.getByTestId('contract-banner')).toContainText('公開・AI・追加を止めています');
    await snap(page, 'm08-billing-restricted', { fullPage: true });
    // 未払いの間も解約を予約でき、契約が終わる日を示し、取り消せる
    const cancel = page.getByRole('button', { name: '期間の終わりで解約する' });
    await cancel.click();
    const dialog = page.getByRole('dialog', { name: '解約の予約' });
    await expect(dialog).toContainText('お支払いの済んでいない請求は残ります');
    await dialog.getByRole('button', { name: '解約を予約する' }).click();
    const { periodEnd } = (await overview(req, owner.org.id)).account;
    const endDay = new Date(periodEnd!).toLocaleDateString('ja-JP', {
      dateStyle: 'long',
      timeZone: 'Asia/Tokyo',
    });
    await expect(page.locator('main')).toContainText(
      `${endDay}に契約が終わります。解約の予約はいつでも取り消せます`,
    );
    await expect(state(page)).toHaveText('利用を制限中（未払い）');
    await expect(cancel).toHaveCount(0);
    await page.getByRole('button', { name: '解約の予約を取り消す' }).click();
    await expect(
      page.getByRole('status').filter({ hasText: '解約の予約を取り消しました' }),
    ).toBeVisible();
    await expect(cancel).toBeVisible();
    // 新しいカードでも支払えないとき：戻った画面で分かる
    await page.getByRole('button', { name: '支払い方法を更新する' }).click();
    await page.waitForURL((u) => u.href.startsWith(`${FAKE_STRIPE_URL}/portal/`));
    await page
      .getByRole('button', { name: '支払い方法を更新する（支払いに失敗するテストカード）' })
      .click();
    await page.getByRole('link', { name: 'サービスに戻る' }).click();
    await expect(page.getByText('お支払いはまだ確認できていません')).toBeVisible();
    await expect(state(page)).toHaveText('利用を制限中（未払い）');
    await page.getByRole('button', { name: '支払い方法を更新する' }).click();
    await page.waitForURL((u) => u.href.startsWith(`${FAKE_STRIPE_URL}/portal/`));
    await page.getByRole('button', { name: '支払い方法を更新する（有効なテストカード）' }).click();
    await expect(page.getByRole('status')).toHaveText('支払い方法を更新しました。');
    await page.getByRole('link', { name: 'サービスに戻る' }).click();
    await page.waitForURL(new RegExp(`/app/${owner.org.slug}/billing`));
    // 再読み込みしなくても、戻った画面が元に戻っている
    await expect(state(page)).toHaveText('契約中');
    await expect(page.getByTestId('contract-banner')).toHaveCount(0);
    await waitState(req, owner.org.id, 'active', 'team');
    // Firefox drops a reload when the page finishes a refresh of its own at that moment
    await expect(async () => void (await page.reload())).toPass({ timeout: 20_000 });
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
    await noticesHandled();
    const before = await overview(req, owner.org.id);
    // 更新日の通知（契約の期間・請求書の作成・支払い）が1つも届かない
    await fake('drop', { count: 3 });
    await fake('advance', { subscription: ids.subscription });
    const stale = await overview(req, owner.org.id);
    expect(stale.invoices).toHaveLength(before.invoices.length);
    // ダッシュボードでの一部の返金の通知も届かない
    const { charges } = await expectNoDoubleCharge(ids.customer);
    await fake('drop', { count: 1 });
    await fake('refund', { invoice: charges[0]!.invoice, amount: 543 });

    const op = await account(playwright, baseURL!, `運営 ${rand()}`);
    expect(adminCli(['operator', 'grant', op.email])).toContain('運営者');
    const ctx = await browser.newContext({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
    try {
      await ctx.addCookies(op.cookies);
      const ops = await ctx.newPage();
      await ops.goto('/ops/customers');
      await ops.getByRole('searchbox').fill(owner.org.slug);
      await ops.getByRole('button', { name: '探す' }).click();
      const row = ops.getByTestId(`customer-${owner.org.slug}`);
      await expect(row).toContainText('契約中');
      await row.getByRole('link').first().click();
      await expect(ops.getByTestId('ops-customer-state')).toHaveText('契約中');
      await ops.getByRole('button', { name: '決済サービスと照合する' }).click();
      await expect(ops.getByRole('status')).toContainText('決済サービスの状態に合わせました');
      await expect(ops.locator('main')).toContainText('543 JPY');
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
    await page.goto(`/app/${owner.org.slug}/billing`);
    await expect(page.locator('main')).toContainText('（返金¥543）');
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
    const cancel = async () => {
      await page.getByRole('button', { name: '期間の終わりで解約する' }).click();
      const dialog = page.getByRole('dialog', { name: '解約の予約' });
      // サイトが多いため Free では続けられない。理由と、利用を終えるとどうなるかを示す
      await expect(dialog.getByRole('radio', { name: 'Freeプランで続ける' })).toBeDisabled();
      await expect(dialog).toContainText('今の利用量がFreeの上限を超えているため、選べません');
      await expect(dialog.getByRole('radio', { name: '利用を終える' })).toBeChecked();
      await expect(dialog).toContainText('30日後にサイト・素材を削除します');
      return dialog;
    };
    // やめると何も変わらない
    await (await cancel()).getByRole('button', { name: '解約しない' }).click();
    await expect(state(page)).toHaveText('契約中');
    await (await cancel()).getByRole('button', { name: '解約を予約する' }).click();
    await expect(state(page)).toHaveText('解約の予約中');
    await page.getByRole('button', { name: '解約の予約を取り消す' }).click();
    await expect(state(page)).toHaveText('契約中');
    await (await cancel()).getByRole('button', { name: '解約を予約する' }).click();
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

    // 申し込めるのは、今の利用量が収まるプランだけ。小さいプランには、超えている項目と、先に申し込むプランを示す
    await page.getByRole('radio', { name: '月払い' }).check();
    const personal = page.getByTestId('plan-personal');
    await expect(personal.getByRole('button', { name: 'Personalを申し込む' })).toBeDisabled();
    await expect(personal).toContainText(/今の利用量が上限を超えています：サイト\d+件（上限3件）/);
    await expect(page.locator('main')).toContainText(
      '先にTeamを申し込めば、サイトや素材を減らしてからPersonalに変更できます',
    );
    const small = await req.post(`/api/v1/orgs/${owner.org.id}/billing/checkout`, {
      data: { plan: 'personal', interval: 'month' },
    });
    expect(small.status()).toBe(409);
    expect((await small.json()).error.code).toBe('over_plan_limits');

    // 保持期間内に再び申し込めば、公開サイトもそのまま戻る
    await page.getByRole('button', { name: 'Teamを申し込む' }).click();
    await page.waitForURL(/\/checkout\/cs_test_/);
    await page.getByRole('button', { name: '支払う（有効なテストカード）' }).click();
    await page.waitForURL(new RegExp(`/app/${owner.org.slug}/billing`));
    await expect(state(page)).toHaveText('契約中');
    // The notice above every page goes without a reload
    await expect(page.getByTestId('contract-banner')).toHaveCount(0);
    await expect
      .poll(async () => (await visit(browser, publicUrl)).status, { timeout: 15_000 })
      .toBe(200);
    ids = await stripeIds(owner.org.id);
    await expectNoDoubleCharge(ids.customer);
    await expectInvoicesMatch(owner.org.id, ids.customer);
    await waitState(req, owner.org.id, 'active', 'team');
  });

  test('Free への移行：サイトを1件にして解約すると、公開したまま続き「Made with voxigon」を表示する', async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    const req = page.request;
    expect((await visit(browser, publicUrl)).text).not.toContain(BADGE);

    // 公開中のサイトだけを残してアーカイブする（1件は画面から、ほかは API から）
    const others = await withE2eDb(
      async (c) =>
        (
          await c.query(
            `select id, name from sites
              where org_id = $1 and archived_at is null and published_publication_id is null
              order by created_at`,
            [owner.org.id],
          )
        ).rows as { id: string; name: string }[],
    );
    expect(others.length).toBeGreaterThan(1);
    const last = others.pop()!;
    for (const s of others) {
      const res = await req.patch(`/api/v1/orgs/${owner.org.id}/sites/${s.id}`, {
        data: { archived: true },
      });
      expect(res.status(), await res.text()).toBe(200);
    }
    await page.goto(`/app/${owner.org.slug}`);
    await page.getByRole('button', { name: `${last.name}の操作` }).click();
    await page.getByRole('menuitem', { name: 'アーカイブ' }).click();
    await expect(page.getByRole('status').filter({ hasText: last.name })).toContainText(
      'をアーカイブしました',
    );
    await expect(page.getByTestId('archived-sites')).toContainText(last.name);

    await page.goto(`/app/${owner.org.slug}/billing`);
    await page.getByRole('button', { name: '期間の終わりで解約する' }).click();
    const dialog = page.getByRole('dialog', { name: '解約の予約' });
    await expect(dialog.getByRole('radio', { name: 'Freeプランで続ける' })).toBeChecked();
    await expect(dialog).toContainText('サイトは公開したままで');
    await dialog.getByRole('button', { name: '解約を予約する' }).click();
    await expect(state(page)).toHaveText('解約の予約中');
    await expect(page.locator('main')).toContainText(
      'Freeプランに移ります。サイトは公開したままです',
    );
    // 契約が終わるまでは有料のプランのまま
    expect((await visit(browser, publicUrl)).text).not.toContain(BADGE);

    await fake('advance', { subscription: ids.subscription });
    await waitState(req, owner.org.id, 'free', 'free');
    await expect
      .poll(async () => (await visit(browser, publicUrl)).text.includes(BADGE), { timeout: 15_000 })
      .toBe(true);
    const visitor = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': xff() } });
    try {
      const site = await visitor.newPage();
      expect((await site.goto(publicUrl))!.status()).toBe(200);
      const badge = site.getByRole('link', { name: BADGE });
      await expect(badge).toBeVisible();
      await expect(badge).toHaveAttribute('href', E2E_BASE_URL);
      await snap(site, 'm08-free-badge');
      await site.setViewportSize({ width: 390, height: 844 });
      await expectNoHorizontalOverflow(site);
    } finally {
      await visitor.close();
    }

    await page.reload();
    await expect(state(page)).toHaveText('Freeプラン');
    await expect(page.getByTestId('contract-banner')).toHaveCount(0);
    const over = await createSite(req, owner.org.id, 'Freeの2件目');
    expect(over.status()).toBe(402);
    expect((await over.json()).error.code).toBe('plan_limit');
    await expectNoDoubleCharge(ids.customer);
    await expectInvoicesMatch(owner.org.id, ids.customer);
  });
});

test('上限に達した操作：その画面から申し込み、戻って続けられる。申し込めない人には依頼する相手を示す', async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  test.skip(test.info().project.name !== 'desktop', '画面幅の確認は別の試験');
  test.setTimeout(120_000);
  const owner = await account(playwright, baseURL!, `上限の案内 ${rand()}`);
  expect((await createSite(page.request, owner.org.id, 'x')).status()).toBe(401);
  await page.context().addCookies(owner.cookies);
  expect((await createSite(page.request, owner.org.id, '1つ目のサイト')).status()).toBe(200);
  const home = `/app/${owner.org.slug}`;
  const start = (p: Page) => p.getByRole('dialog', { name: 'お店と商品', exact: true });
  const submit = (p: Page) => start(p).getByRole('button', { name: 'サイトを作成' });
  const create = async (p: Page) => {
    await p.goto(home);
    const dialog = await openTemplate(p, 'お店と商品');
    await dialog.getByLabel('サイト名').fill('2つ目のサイト');
    await submit(p).click();
  };
  const sites = (p: Page) => p.getByRole('dialog', { name: 'サイトの数が上限に達しています' });

  // 管理者：サイトは作れるが、契約は所有者だけが行える
  const admin = await account(playwright, baseURL!, `管理者の組織 ${rand()}`);
  await withE2eDb((c) =>
    c.query(
      `insert into memberships (org_id, user_id, role) select $1, id, 'admin' from users where email = $2`,
      [owner.org.id, admin.email],
    ),
  );
  const ctx = await browser.newContext({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
  try {
    await ctx.addCookies(admin.cookies);
    const p = await ctx.newPage();
    await create(p);
    await expect(sites(p)).toContainText('所有者（試験 太郎）に依頼してください');
    await expect(sites(p)).toContainText('¥1,980／月（税込）');
    await expect(sites(p).getByRole('button', { name: /申し込む|変更/ })).toHaveCount(0);
  } finally {
    await ctx.close();
  }

  // 所有者：何が上限か、どのプランならできるか、いくらか
  await create(page);
  await expect(sites(page)).toContainText('Freeプランで使えるサイトは1件までです');
  await expect(sites(page)).toContainText('Personalプランで増やせます');
  await expect(sites(page)).toContainText('¥1,980／月（税込）');
  await snap(page, 'm08-upgrade-prompt');
  // キーボードで閉じると、元の操作に戻る（入力した内容も残る）
  await page.keyboard.press('Escape');
  await expect(sites(page)).toHaveCount(0);
  await expect(submit(page)).toBeFocused();
  await expect(start(page).getByLabel('サイト名')).toHaveValue('2つ目のサイト');

  // 申し込みをやめると、同じ画面に戻るだけ
  await page.keyboard.press('Enter');
  await sites(page).getByRole('radio', { name: '年払い' }).check();
  await expect(sites(page)).toContainText('¥17,760／年（税込）');
  await sites(page).getByRole('button', { name: 'Personalを申し込む' }).click();
  await page.waitForURL(/\/checkout\/cs_test_/);
  await expect(page.getByText('Personal：年額17,760円（税込）')).toBeVisible();
  await page.getByRole('link', { name: '戻る' }).click();
  // The same template is open, with what was typed
  const back = `${home}/new?template=shop`;
  await page.waitForURL(back);
  await expect(start(page).getByLabel('サイト名')).toHaveValue('2つ目のサイト');
  await expect(page.getByText('Personalプランに変わりました')).toHaveCount(0);

  // 支払うと同じ画面に戻り、続けられる
  await submit(page).click();
  await sites(page).getByRole('button', { name: 'Personalを申し込む' }).click();
  await page.waitForURL(/\/checkout\/cs_test_/);
  await page.getByRole('button', { name: '支払う（有効なテストカード）' }).click();
  await page.waitForURL((u) => u.pathname === `${home}/new`);
  await expect(start(page).getByRole('status')).toHaveText(
    'Personalプランに変わりました。先ほどの操作を続けられます。',
  );
  await expect(page).toHaveURL(back);
  await expect(start(page).getByLabel('サイト名')).toHaveValue('2つ目のサイト');
  await submit(page).click();
  await page.waitForURL(new RegExp(`${home}/sites/[^/]+$`));

  // 契約中：金額を確かめて、その場でプランを変える
  await page.goto(`${home}/settings`);
  const approval = page.getByTestId('require-approval');
  await approval.click();
  const feature = page.getByRole('dialog', {
    name: '公開の承認を必須にする設定は、今のプランに含まれません',
  });
  await expect(feature).toContainText('¥7,980／月（税込）');
  await feature.getByRole('button', { name: 'Teamに変更' }).click();
  const change = page.getByRole('dialog', { name: 'Team（月払い）に変更' });
  const due = await yen(change.getByTestId('due-now'));
  expect(due).toBeGreaterThan(0);
  expect(due).toBeLessThanOrEqual(7_980 - 1_980);
  await change.getByRole('button', { name: /を支払って変更する$/ }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Teamプランに変わりました' }),
  ).toBeVisible();
  await expect(approval).not.toBeChecked();
  await approval.click();
  await expect(approval).toBeChecked();
  const { charges } = await expectNoDoubleCharge((await stripeIds(owner.org.id)).customer);
  expect(charges.map((c) => c.amount)).toEqual([1_980, due]);
});

test('制作スタジオで上限に達した操作：編集を失わずに理由とプランを示し、申し込んだ後に続けられる', async ({
  page,
  playwright,
  baseURL,
}) => {
  test.skip(test.info().project.name !== 'desktop', '画面幅の確認は別の試験');
  test.setTimeout(120_000);
  const owner = await account(playwright, baseURL!, `スタジオの上限 ${rand()}`);
  await page.context().addCookies(owner.cookies);
  const created = await createSite(page.request, owner.org.id, '上限を試すサイト');
  const { site } = (await created.json()) as { site: { id: string } };
  const address = `/app/${owner.org.slug}/sites/${site.id}`;
  // 今月の無料の AI の枠を使い切った状態（模擬の推論は 0 円なので、利用の記録を入れる）
  await withE2eDb((c) =>
    c.query(
      `insert into ai_runs (org_id, site_id, kind, status, instruction, request_id, requested_revision_id,
         created_by, cost_micro_yen, charge, simulated, finished_at)
       select $1, $2, 'edit', 'succeeded', '合成の利用（上限の試験）', $3, s.draft_revision_id, u.id,
         150000000, 'personal', true, now()
       from sites s, users u where s.id = $2 and u.email = $4`,
      [owner.org.id, site.id, `req_${rand()}${rand()}${rand()}`, owner.email],
    ),
  );
  await page.goto(address);
  const studio = new Studio(page);
  await studio.editSection(0, '見出し', '上限の前に書いた見出し');
  await studio.revision(2);

  // 言語：追加は保存されず、画面も元に戻る。先に書いた見出しは残る
  const languages = page.getByTestId('languages');
  const addEnglish = async () => {
    await studio.open('言語');
    await languages.getByRole('button', { name: '言語を追加' }).click();
    await page.getByRole('menuitem', { name: 'English' }).click();
  };
  await addEnglish();
  const limit = page.getByRole('dialog', { name: '言語の数が上限に達しています' });
  await expect(limit).toContainText('1つのサイトで使える言語は1つまでです');
  await expect(limit).toContainText('Personalプランで増やせます');
  await snap(page, 'm08-upgrade-prompt-studio');
  // キーは案内だけに効き、後ろの部品は消えない
  await page.keyboard.press('Delete');
  await page.keyboard.press('Escape');
  await expect(limit).toHaveCount(0);
  await expect(languages.locator('li[data-lang]')).toHaveCount(1);
  await studio.saved();
  await studio.revision(2);
  await expect(studio.preview.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(studio.preview).toContainText('上限の前に書いた見出し');

  // AI：止まっている理由の横から、同じ案内を開ける
  await studio.open('AI');
  const admission = page.getByTestId('ai-admission');
  await expect(admission).toHaveAttribute('data-state', 'free_allowance_exhausted');
  await admission.getByRole('button', { name: '使えるプランを見る' }).click();
  const ai = page.getByRole('dialog', { name: 'AIの利用額が、今月の上限に達しています' });
  await ai.getByRole('button', { name: 'Personalを申し込む' }).click();
  await page.waitForURL(/\/checkout\/cs_test_/);
  await page.getByRole('button', { name: '支払う（有効なテストカード）' }).click();

  // 支払うとスタジオに戻り、止まっていた操作が両方できる
  await page.waitForURL((u) => u.pathname === address);
  await expect(studio.ok).toHaveText(/Personalプランに変わりました/);
  await studio.open('AI');
  await expect(page.getByTestId('ai-free-usage')).toHaveCount(0);
  await expect(admission).toHaveCount(0);
  await addEnglish();
  await expect(languages.locator('li[data-lang]')).toHaveCount(2);
  await studio.revision(3);
});

test('Enterprise の相談：契約の画面から送り、運営者が読んで状態を変え、削除できる', async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  test.skip(test.info().project.name !== 'desktop', '画面幅の確認は別の試験');
  test.setTimeout(90_000);
  const customer = await account(playwright, baseURL!, `相談の確認 ${rand()}`);
  const op = await account(playwright, baseURL!, `運営 ${rand()}`);
  adminCli(['operator', 'grant', op.email]);
  await page.context().addCookies(customer.cookies);
  await page.goto(`/app/${customer.org.slug}/billing`);
  await page.getByRole('link', { name: 'Enterpriseの相談をする' }).click();
  await page.waitForURL('**/enterprise');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Enterpriseの相談');
  // ログイン中なら、名前とメールアドレスは入っている
  await expect(page.getByLabel('お名前')).toHaveValue('試験 太郎');
  await expect(page.getByLabel('メールアドレス')).toHaveValue(customer.email);
  const company = `相談の会社 ${rand()}`;
  await page.getByLabel('会社名・団体名').fill(company);
  await page.getByLabel('相談の内容').fill('サイト <b>30件</b> の見積もりをお願いします。');
  const send = page.getByRole('button', { name: '相談を送る' });
  await send.click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'HTMLのタグは送信できません' }),
  ).toBeVisible();
  await page.getByLabel('相談の内容').fill('サイト30件の見積もりをお願いします。');
  await send.dblclick();
  await expect(page.getByRole('status')).toContainText('相談を受け付けました');
  await expect(page.getByRole('status')).toContainText(`返信は${customer.email}に送ります`);
  await snap(page, 'm08-enterprise-sent');

  // 運営者へのメールには、相談の内容を書かない
  const mail = await withE2eDb(
    async (c) =>
      (
        await c.query(
          `select body_text from email_outbox where to_address = $1 and kind = 'sales.inquiry'`,
          [op.email],
        )
      ).rows as { body_text: string }[],
  );
  expect(mail).toHaveLength(1);
  expect(mail[0]!.body_text).not.toContain(company);
  const link = mail[0]!.body_text.match(/https?:\S+/)![0];

  expect((await page.request.get('/api/v1/ops/inquiries')).status()).toBe(403);
  const ctx = await browser.newContext({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
  try {
    await ctx.addCookies(op.cookies);
    const ops = await ctx.newPage();
    await ops.goto(link);
    const item = ops.getByTestId('inquiry').filter({ hasText: company });
    await expect(item).toHaveCount(1);
    await expect(item).toContainText('サイト30件の見積もりをお願いします。');
    await expect(item.getByRole('link', { name: customer.email })).toHaveAttribute(
      'href',
      `mailto:${customer.email}`,
    );
    await snap(ops, 'm08-ops-inquiries', { fullPage: true });
    await item.getByRole('button', { name: '返信済みにする' }).click();
    await expect(item.getByText('返信済み', { exact: true })).toBeVisible();
    await item.getByRole('button', { name: '削除' }).click();
    const sure = ops.getByRole('dialog', { name: `「${company}」の相談を削除しますか？` });
    await sure.getByRole('button', { name: '削除しない' }).click();
    await expect(item).toHaveCount(1);
    await item.getByRole('button', { name: '削除' }).click();
    await sure.getByRole('button', { name: '削除する' }).click();
    await expect(item).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test('Enterprise の相談：返事が途切れても同じ内容は1件のまま、直した内容は別に届く', async ({
  page,
}) => {
  test.skip(test.info().project.name !== 'desktop', '画面幅の確認は別の試験');
  // 相談は、1つのアドレスから1時間に5件まで
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': '203.0.113.54' });
  const lose = await loseAnswers(page, '**/api/v1/sales/inquiries');
  const company = `送り直す会社 ${rand()}`;
  await page.goto('/ja/enterprise');
  await page.getByLabel('会社名・団体名').fill(company);
  await page.getByLabel('お名前').fill('試験 花子');
  await page.getByLabel('メールアドレス').fill('old@example.com');
  await page.getByLabel('相談の内容').fill('見積もりをお願いします。');
  const send = page.getByRole('button', { name: '相談を送る' });
  lose(2);
  for (let i = 0; i < 2; i += 1) {
    const answer = page.waitForEvent('requestfailed');
    await send.click();
    await answer;
    await expect(send).toBeEnabled();
    await expect(lostConnection(page)).toBeVisible();
  }
  // 返信先の誤りに気づいて直した
  await page.getByLabel('メールアドレス').fill('new@example.com');
  await send.click();
  await expect(page.getByRole('status')).toContainText('返信はnew@example.comに送ります');
  const rows = await withE2eDb(
    async (c) =>
      (
        await c.query('select email from sales_inquiries where company = $1 order by created_at', [
          company,
        ])
      ).rows as { email: string }[],
  );
  expect(rows.map((r) => r.email)).toEqual(['old@example.com', 'new@example.com']);
});

test('決済サービスの準備：配布する管理コマンドが、--apply までは何も書き込まず、2回目は何も変えない', () => {
  test.skip(test.info().project.name !== 'desktop', '画面のない試験は1回だけ');
  const plan = adminCli(['billing', 'setup']);
  expect(plan).toContain('作成します：Personal 月払い 1,980円（voxigon_personal_monthly）');
  expect(plan).toContain('作成します：Team 年払い 71,760円（voxigon_team_yearly）');
  expect(plan).toContain('Stripe にはまだ何も書き込んでいません');
  const done = adminCli(['billing', 'setup', '--apply']);
  for (const name of ['PERSONAL_MONTHLY', 'PERSONAL_YEARLY', 'TEAM_MONTHLY', 'TEAM_YEARLY'])
    expect(done).toMatch(new RegExp(`^STRIPE_PRICE_${name}=price_\\w+$`, 'm'));
  const again = adminCli(['billing', 'setup', '--apply']);
  expect(again).not.toMatch(/作成しました|更新しました/);
  for (const out of [plan, done, again]) expect(out).not.toContain('sk_test');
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
  // ブラウザーの「戻る」は一覧へ。一覧から同じ問い合わせを開ける
  await page.goBack();
  await page.getByRole('link', { name: subject }).click();
  await expect(page).toHaveURL((u) => u.searchParams.get('ticket') === ticketId);
  await expect(page.getByRole('heading', { name: subject })).toBeVisible();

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
    // 「戻る」は一覧へ。返信したので「対応待ち」には残らない
    await ops.goBack();
    await expect(ops.getByRole('button', { name: '対応待ち' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(ops.getByRole('link', { name: subject })).toHaveCount(0);
    await ops.getByRole('button', { name: '返信済み' }).click();
    await expect(ops.getByRole('link', { name: subject })).toBeVisible();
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

  // 顧客の返信の返事が途切れた。書き直して送ると、書き直した方も届く
  const answer = page.getByRole('textbox');
  const lose = await loseAnswers(page, '**/support/tickets/*/messages');
  await answer.fill('ありがとうございます。');
  lose(1);
  await page.getByRole('button', { name: '送信する' }).click();
  await expect(lostConnection(page)).toBeVisible();
  await expect(answer).toHaveValue('ありがとうございます。');
  await answer.fill('ありがとうございます。変更できました。');
  await page.getByRole('button', { name: '送信する' }).click();
  await expect(page.locator('.support__msg').last()).toHaveText(
    'ありがとうございます。変更できました。',
  );
  await expect(page.locator('.support__msg')).toHaveCount(4);
  await expect(answer).toHaveValue('');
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

test('契約・請求・問い合わせ・アカウント・相談の画面と上限の案内は幅390pxでも横にはみ出さない', async ({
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
    '/enterprise',
  ]) {
    await page.goto(path);
    await expect(page.locator('h1')).toBeVisible();
    await expectNoHorizontalOverflow(page);
  }
  await page.goto(`/app/${user.org.slug}/billing`);
  await snap(page, 'm08-billing-free', { mobile: true, fullPage: true });

  expect((await createSite(page.request, user.org.id, '1つ目')).status()).toBe(200);
  await page.goto(`/app/${user.org.slug}`);
  await page.getByRole('link', { name: 'サイトを作成' }).click();
  // The page says so before anybody picks a template
  await expect(page.locator('main')).toContainText('Freeプランで使えるサイトは1件までです');
  await expectNoHorizontalOverflow(page);
  await page.getByRole('button', { name: '使えるプランを見る' }).click();
  const prompt = page.getByRole('dialog', { name: 'サイトの数が上限に達しています' });
  await expect(prompt.getByRole('button', { name: 'Personalを申し込む' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await snap(page, 'm08-upgrade-prompt', { mobile: true });
});
