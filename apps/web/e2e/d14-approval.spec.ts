import path from 'node:path';
import { expect, test, type APIRequestContext, type Browser, type Cookie } from '@playwright/test';
import { apiSignUp, fetchSite, SiteApi, snap, uniqueEmail, withE2eDb } from './helpers';

// D-14（製品責任者の承認済みの方針）の画面と API：
// (a) 承認が必須の組織で過去の公開版へ戻す：依頼 → 別の承認者の承認 → 実行（承認まで今の公開版を配信）
// (b) 請求書は所有者・管理者だけ（画面と API）
// (c) 公開の差分に関わった人（所有者・管理者も含む）は承認できない
// 証跡：E2E_SHOTS があれば画面とトレースを保存する。

const rid = () => `req_${Date.now()}${Math.random().toString(36).slice(2, 8)}`;
const ip = () => `198.51.100.${1 + Math.floor(Math.random() * 250)}`;

interface Person {
  name: string;
  cookies: Cookie[];
}

async function api(
  playwright: { request: { newContext: (o: object) => Promise<APIRequestContext> } },
  baseURL: string,
  cookies: Cookie[] = [],
) {
  return playwright.request.newContext({
    baseURL,
    extraHTTPHeaders: { 'x-forwarded-for': ip() },
    storageState: { cookies, origins: [] },
  });
}

async function invitationToken(email: string): Promise<string> {
  const body = await withE2eDb(
    async (c) =>
      (
        await c.query(
          `select body_text from email_outbox where to_address = $1 and kind = 'invitation'
           order by created_at desc limit 1`,
          [email],
        )
      ).rows[0]?.body_text as string | undefined,
  );
  const m = body?.match(/token=([A-Za-z0-9_-]+)/);
  if (!m) throw new Error(`招待メールがありません: ${email}`);
  return m[1]!;
}

async function as(browser: Browser, person: Person) {
  const ctx = await browser.newContext({
    extraHTTPHeaders: { 'x-forwarded-for': ip() },
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    viewport: test.info().project.use.viewport ?? undefined,
    ...(process.env.E2E_SHOTS ? { deviceScaleFactor: 2 } : {}),
  });
  await ctx.addCookies(person.cookies);
  if (process.env.E2E_SHOTS)
    await ctx.tracing.start({ screenshots: true, snapshots: true, title: person.name });
  const page = await ctx.newPage();
  return { ctx, page };
}

async function done(s: Awaited<ReturnType<typeof as>>, name: string) {
  const dir = process.env.E2E_SHOTS;
  if (dir) {
    const suffix = test.info().project.name === 'mobile-390' ? '-390' : '';
    await s.ctx.tracing.stop({ path: path.join(dir, `trace-${name}${suffix}.zip`) });
  }
  await s.ctx.close();
}

/** 承認が必須の組織と、管理者・編集者・承認者・公開担当 */
async function team(
  playwright: Parameters<typeof api>[0],
  baseURL: string,
  label: string,
): Promise<{
  org: { id: string; slug: string };
  owner: APIRequestContext;
  people: Record<'admin' | 'editor' | 'approver' | 'publisher' | 'owner', Person>;
}> {
  const owner = await api(playwright, baseURL);
  const { org } = await apiSignUp(owner, `${label} ${Math.random().toString(36).slice(2, 6)}`, {
    displayName: '所有 太郎',
  });
  expect(
    (
      await owner.patch(`/api/v1/orgs/${org.id}`, { data: { requirePublishApproval: true } })
    ).status(),
  ).toBe(200);
  const people = {
    owner: { name: '所有 太郎', cookies: (await owner.storageState()).cookies },
  } as Record<'admin' | 'editor' | 'approver' | 'publisher' | 'owner', Person>;
  for (const [key, role, name] of [
    ['admin', 'admin', '管理 花子'],
    ['editor', 'editor', '編集 一郎'],
    ['approver', 'approver', '承認 二郎'],
    ['publisher', 'publisher', '公開 四郎'],
  ] as const) {
    const email = uniqueEmail(key);
    const inv = await owner.post(`/api/v1/orgs/${org.id}/invitations`, { data: { email, role } });
    expect(inv.status(), await inv.text()).toBe(200);
    const r = await api(playwright, baseURL);
    await apiSignUp(r, `${name}の組織`, { plan: 'free', email, displayName: name });
    const acc = await r.post('/api/v1/invitations/accept', {
      data: { token: await invitationToken(email) },
    });
    expect(acc.status(), await acc.text()).toBe(200);
    people[key] = { name, cookies: (await r.storageState()).cookies };
    await r.dispose();
  }
  return { org, owner, people };
}

/** 編集者が依頼し、承認者が承認し、公開担当が公開する（API） */
async function publishApproved(
  reqs: Record<'editor' | 'approver' | 'publisher', APIRequestContext>,
  base: string,
  revisionId: string,
) {
  const r = await (await reqs.editor.post(`${base}/reviews`, { data: { revisionId } })).json();
  if (r.review.status === 'pending') {
    const d = await reqs.approver.post(`${base}/reviews/${r.review.id}/decision`, {
      data: { decision: 'approve' },
    });
    expect(d.status(), await d.text()).toBe(200);
  }
  const p = await reqs.publisher.post(`${base}/publications`, {
    data: { requestId: rid(), revisionId },
  });
  expect(p.status(), await p.text()).toBe(202);
  const id = (await p.json()).publication.id as string;
  await expect
    .poll(
      async () =>
        (await (await reqs.publisher.get(`${base}/publications/${id}`)).json()).publication.status,
      { timeout: 30_000 },
    )
    .toBe('succeeded');
  return id;
}

test('承認が必須の組織で過去の公開版へ戻す：依頼 → 別の承認者の承認 → 実行。承認まで今の公開版を配信する', async ({
  browser,
  playwright,
}, testInfo) => {
  test.setTimeout(180_000);
  const baseURL = testInfo.project.use.baseURL!;
  const { org, owner, people } = await team(playwright, baseURL, '復元の承認');
  const reqs = {
    editor: await api(playwright, baseURL, people.editor.cookies),
    approver: await api(playwright, baseURL, people.approver.cookies),
    publisher: await api(playwright, baseURL, people.publisher.cookies),
  };
  try {
    const site = await SiteApi.create(reqs.editor, org.id, '最初の公開の名前');
    const base = `/api/v1/orgs/${org.id}/sites/${site.siteId}`;
    const p1 = await publishApproved(reqs, base, (await site.draft()).revision.id);
    await site.edit([{ op: 'update_meta', changes: { name: '二度目の公開の名前' } }]);
    await publishApproved(reqs, base, (await site.draft()).revision.id);
    const d = (await site.draft()) as unknown as { site: { subdomain: string } };
    const origin = `http://${d.site.subdomain}.sites.localhost:${new URL(baseURL).port}`;
    expect((await fetchSite(`${origin}/`)).text).toContain('二度目の公開の名前');

    // 1) 公開担当：公開 #1 へ戻す承認を依頼する。今の公開版（#2）はそのまま配信する
    const pub = await as(browser, people.publisher);
    await pub.page.goto(`/app/${org.slug}/sites/${site.siteId}/publish`);
    await expect(pub.page.getByTestId('restore-1')).toHaveText('この版へ戻す承認を依頼');
    await pub.page.getByTestId('restore-1').click();
    await pub.page
      .getByRole('dialog', { name: '公開 #1 へ戻す承認を依頼しますか？' })
      .getByRole('button', { name: '承認を依頼する' })
      .click();
    await expect(pub.page.getByTestId('restore-review-pending')).toContainText('承認待ち：公開 #1');
    await expect(pub.page.getByTestId('restore-review-pending')).toContainText('配信中の公開 #2');
    await expect(pub.page.getByTestId('live-status')).toContainText('配信中：公開 #2');
    await snap(pub.page, 'd14-1-restore-requested', { mobile: true, fullPage: true });
    // API：承認の前の実行は断る。公開サイトは #2 のまま
    const early = await reqs.publisher.post(`${base}/publications/restore`, {
      data: { requestId: rid(), publicationId: p1 },
    });
    expect(early.status()).toBe(409);
    expect((await early.json()).error.code).toBe('approval_required');
    expect((await fetchSite(`${origin}/`)).text).toContain('二度目の公開の名前');

    // 2) 承認者（依頼した人とは別）：戻す先・配信中の版を見て承認する
    const ap = await as(browser, people.approver);
    await ap.page.goto(`/app/${org.slug}/sites/${site.siteId}/publish`);
    const panel = ap.page.getByTestId('restore-review');
    await expect(panel).toContainText('公開 #1');
    await expect(panel).toContainText('依頼：公開 四郎');
    await panel.getByLabel('コメント（差し戻しは必須）').fill('#1 に戻すことを確認しました');
    await panel.getByRole('button', { name: '復元を承認する' }).click();
    await expect(ap.page.getByTestId('restore-review-approved')).toContainText('承認：承認 二郎');
    await snap(ap.page, 'd14-2-restore-approved', { mobile: true, fullPage: true });
    await done(ap, 'd14-restore-approver');

    // 3) 公開担当：承認された復元を実行する。公開 #3（#1 を復元）が配信され、承認の記録が残る
    await pub.page.reload();
    await pub.page.getByTestId('restore-execute').click();
    await pub.page
      .getByRole('dialog', { name: '公開 #1 の内容に戻しますか？' })
      .getByRole('button', { name: '戻す', exact: true })
      .click();
    await expect(pub.page.getByTestId('live-status')).toContainText('配信中：公開 #3', {
      timeout: 30_000,
    });
    await expect(pub.page.getByTestId('live-status')).toContainText('公開 #1 を復元');
    await expect(pub.page.getByTestId('publication-3-approval')).toHaveText(
      '承認：承認 二郎（依頼：公開 四郎）',
    );
    await expect(pub.page.getByTestId('publication-1')).toBeVisible();
    await expect(pub.page.getByTestId('publication-2')).toBeVisible();
    await snap(pub.page, 'd14-3-restored', { mobile: true, fullPage: true });
    await done(pub, 'd14-restore-publisher');
    expect((await fetchSite(`${origin}/`)).text).toContain('最初の公開の名前');
  } finally {
    await owner.dispose();
    for (const r of Object.values(reqs)) await r.dispose();
  }
});

test.describe('自分の変更の承認の禁止と、請求書の表示', () => {
  test.skip(() => test.info().project.name !== 'desktop', '判定は画面の幅によらない');

  test('公開の差分に関わった管理者は承認できず、関わっていない承認者は承認できる', async ({
    browser,
    playwright,
  }, testInfo) => {
    test.setTimeout(150_000);
    const baseURL = testInfo.project.use.baseURL!;
    const { org, owner, people } = await team(playwright, baseURL, '自分の変更');
    const reqs = {
      editor: await api(playwright, baseURL, people.editor.cookies),
      approver: await api(playwright, baseURL, people.approver.cookies),
      publisher: await api(playwright, baseURL, people.publisher.cookies),
      admin: await api(playwright, baseURL, people.admin.cookies),
    };
    try {
      const site = await SiteApi.create(reqs.editor, org.id, '差分のサイト');
      const base = `/api/v1/orgs/${org.id}/sites/${site.siteId}`;
      await publishApproved(reqs, base, (await site.draft()).revision.id);
      // 管理者が名前を変え、編集者が承認を依頼する
      const adminSite = new SiteApi(reqs.admin, org.id, site.siteId);
      await adminSite.draft();
      await adminSite.edit([{ op: 'update_meta', changes: { name: '管理者が変えた名前' } }]);
      const rev = (await site.draft()).revision.id;
      const r = await (
        await reqs.editor.post(`${base}/reviews`, { data: { revisionId: rev } })
      ).json();

      const ad = await as(browser, people.admin);
      await ad.page.goto(`/app/${org.slug}/sites/${site.siteId}/publish#review`);
      await expect(ad.page.getByTestId('review-ineligible')).toContainText(
        'あなたの変更（編集・AIの提案の適用・素材の差し替え）が含まれるため承認できません',
      );
      await expect(ad.page.getByTestId('review-contributors')).toContainText('管理 花子');
      await expect(ad.page.getByRole('button', { name: '承認する', exact: true })).toBeDisabled();
      await snap(ad.page, 'd14-4-self-approval-blocked', { fullPage: true });
      await done(ad, 'd14-self-approval-admin');
      const denied = await reqs.admin.post(`${base}/reviews/${r.review.id}/decision`, {
        data: { decision: 'approve' },
      });
      expect(denied.status()).toBe(403);
      expect((await denied.json()).error.code).toBe('self_approval_forbidden');

      const ap = await as(browser, people.approver);
      await ap.page.goto(`/app/${org.slug}/sites/${site.siteId}/publish#review`);
      await expect(ap.page.getByTestId('review-ineligible')).toHaveCount(0);
      await ap.page.getByRole('button', { name: '承認する', exact: true }).click();
      await expect(ap.page.getByTestId('review-status')).toContainText('承認済み');
      await done(ap, 'd14-self-approval-approver');
    } finally {
      await owner.dispose();
      for (const x of Object.values(reqs)) await x.dispose();
    }
  });

  test('請求書の一覧・金額・リンクは所有者・管理者だけ（画面と API）。設定は別の承認者が要ることを示す', async ({
    browser,
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const baseURL = testInfo.project.use.baseURL!;
    const { org, owner, people } = await team(playwright, baseURL, '請求書の表示');
    // 合成の請求書（決済サービスから届いた請求書と同じ形）
    await withE2eDb((c) =>
      c.query(
        `insert into billing_invoices (org_id, stripe_invoice_id, number, status, currency, total,
           amount_due, amount_paid, issued_at, hosted_invoice_url)
         values ($1, $2, 'E2E-0001', 'paid', 'jpy', 19800, 19800, 19800, now(),
           'https://invoice.example.test/e2e-0001')`,
        [org.id, `in_e2e_${rid()}`],
      ),
    );
    for (const [key, can] of [
      ['owner', true],
      ['admin', true],
      ['editor', false],
      ['approver', false],
      ['publisher', false],
    ] as const) {
      const r = await api(playwright, baseURL, people[key].cookies);
      const o = await (await r.get(`/api/v1/orgs/${org.id}/billing`)).json();
      expect([key, o.canViewInvoices]).toEqual([key, can]);
      if (can) {
        expect(o.invoices).toHaveLength(1);
        expect(o.invoices[0]).toMatchObject({ total: 19800, number: 'E2E-0001' });
      } else {
        expect(o.invoices).toBeNull();
        expect(JSON.stringify(o)).not.toContain('E2E-0001');
        expect(JSON.stringify(o)).not.toContain('invoice.example.test');
      }
      // AI の利用と上限の表示（金額の請求ではない）は編集する役割も見られる
      const ai = await r.get(`/api/v1/orgs/${org.id}/ai/usage`);
      expect(ai.status()).toBe(200);
      await r.dispose();
    }
    const ow = await as(browser, people.owner);
    await ow.page.goto(`/app/${org.slug}/billing`);
    await expect(ow.page.getByText('E2E-0001')).toBeVisible();
    await expect(ow.page.getByRole('link', { name: '請求書を表示' })).toHaveAttribute(
      'href',
      'https://invoice.example.test/e2e-0001',
    );
    await snap(ow.page, 'd14-5-invoices-owner', { fullPage: true });
    await ow.page.goto(`/app/${org.slug}/settings`);
    await expect(ow.page.getByTestId('approval-separate')).toContainText(
      '承認の権限を持つ人（所有者・管理者・承認者）がもう1人必要です',
    );
    await snap(ow.page, 'd14-7-settings-approval', { fullPage: true });
    await done(ow, 'd14-invoices-owner');

    const ed = await as(browser, people.editor);
    await ed.page.goto(`/app/${org.slug}/billing`);
    await expect(ed.page.getByTestId('invoices-restricted')).toContainText(
      '請求書（一覧・金額・ダウンロード）は所有者・管理者だけが見られます',
    );
    await expect(ed.page.getByText('E2E-0001')).toHaveCount(0);
    await expect(ed.page.getByRole('link', { name: '請求書を表示' })).toHaveCount(0);
    await snap(ed.page, 'd14-6-invoices-editor', { fullPage: true });
    await done(ed, 'd14-invoices-editor');
    await owner.dispose();
  });
});
