import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Cookie,
  type Locator,
} from '@playwright/test';
import { UI_LOCALE_COOKIE } from '../src/i18n/locales';
import { apiSignUp, SiteApi, snap, uniqueEmail, verifyEmailUrl, withE2eDb } from './helpers';
import { Studio } from './studio';

// D-13（製品責任者の承認済みの方針）：AI の受付の画面の状態。
// - メールアドレスの未確認：AI は止まり、理由と確認メールの再送を示す。手動の編集・保存は続けられる
// - 無料の枠（全組織で1人1つ）の使い切り：どの無料の組織でも理由と戻る日を示して止める。有料のチームでは使える
// - 組織の上限：理由と戻る日を示して止める
// E2E の模擬の推論は単価 0 円のため、使い切った状態は利用の記録（合成の AI の実行）を DB に入れて作る。
// 無料の枠は e2e/env.ts の AI_FREE_ALLOWANCE_YEN（試験用の明示の値 100 円）。

const rid = () => `req_${Date.now()}${Math.random().toString(36).slice(2, 8)}`;
const ip = () => `198.51.100.${1 + Math.floor(Math.random() * 250)}`;

async function api(
  playwright: { request: { newContext: (o: object) => Promise<APIRequestContext> } },
  baseURL: string,
  locale = 'ja-JP',
) {
  return playwright.request.newContext({
    baseURL,
    extraHTTPHeaders: { 'x-forwarded-for': ip(), 'accept-language': locale },
  });
}

async function ui(browser: Browser, cookies: Cookie[], locale = 'ja-JP') {
  const ctx = await browser.newContext({
    locale,
    timezoneId: 'Asia/Tokyo',
    viewport: test.info().project.use.viewport ?? undefined,
    extraHTTPHeaders: { 'x-forwarded-for': ip() },
    ...(process.env.E2E_SHOTS ? { deviceScaleFactor: 2 } : {}),
  });
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  page.on('dialog', (d) => void d.accept());
  return { ctx, page };
}

/** 来月1日 0時（Asia/Tokyo）。無料の枠が戻る日 */
function nextMonthTokyo(): Date {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date());
  const y = Number(parts.find((p) => p.type === 'year')!.value);
  const m = Number(parts.find((p) => p.type === 'month')!.value);
  return new Date(Date.UTC(y, m, 1) - 9 * 3600_000);
}
const longDate = (locale: string) =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'Asia/Tokyo' }).format(
    nextMonthTokyo(),
  );

/** 保存済みの下書きの、最初のページの見出し */
const heading = (draft: Awaited<ReturnType<SiteApi['draft']>>) =>
  (draft.document.pages[0]!.sections[0] as unknown as { props: { heading?: string } }).props
    .heading;

/** 「AIに依頼」から初稿を依頼し、完了まで待つ（模擬の推論） */
async function askDraft(panel: Locator) {
  await panel.getByLabel('対象', { exact: true }).selectOption('new');
  await panel
    .getByLabel('誰に、何を伝え、どんな行動をしてほしいか')
    .fill(
      '店舗・オフィス向けのLED照明メーカー「ヒカリ照明」です。リングライト R1 を紹介し、資料請求につなげたい。',
    );
  await panel.getByRole('button', { name: 'AIに依頼', exact: true }).click();
  await expect(panel.getByTestId('ai-status')).toHaveText('完了', { timeout: 30_000 });
}

test('メールアドレスの未確認：AI を止めて理由と再送を示し、手動の編集・保存は続く。確認の後は AI を使える', async ({
  browser,
  playwright,
}, testInfo) => {
  test.setTimeout(120_000);
  const baseURL = testInfo.project.use.baseURL!;
  const req = await api(playwright, baseURL);
  const email = uniqueEmail('d13-unverified');
  const { org } = await apiSignUp(req, 'メール未確認の組織', {
    plan: 'free',
    email,
    verified: false,
  });
  const site = await SiteApi.create(req, org.id, '未確認の人のサイト');
  const { ctx, page } = await ui(browser, (await req.storageState()).cookies);
  try {
    const url = `/app/${org.slug}/sites/${site.siteId}`;
    await page.goto(url);
    const studio = new Studio(page);
    await studio.open('AI');
    const panel = page.getByRole('region', { name: 'AIに依頼' });
    const admission = panel.getByTestId('ai-admission');
    await expect(admission).toHaveAttribute('data-state', 'email_unverified');
    await expect(admission).toContainText('AIを使うには、メールアドレスの確認が必要です');
    await expect(admission).toContainText('手動の編集・保存はこのまま続けられます');
    await expect(panel.getByRole('button', { name: 'AIに依頼', exact: true })).toBeDisabled();
    // 確認メールを再送する
    await admission.getByRole('button', { name: '確認メールを再送する' }).click();
    await expect(admission.getByRole('status')).toContainText('確認メールを送りました');
    await snap(page, 'd13-1-email-unverified', { mobile: true });
    const mails = await withE2eDb(
      async (c) =>
        (
          await c.query(
            `select count(*)::int as n from email_outbox where to_address = $1 and kind = 'email_verify'`,
            [email],
          )
        ).rows[0].n as number,
    );
    expect(mails).toBe(2);
    // API でも断り、実行の記録を作らない
    await site.draft();
    const direct = await req.post(`/api/v1/orgs/${org.id}/sites/${site.siteId}/ai/runs`, {
      data: {
        kind: 'edit',
        instruction: '見出しを短く',
        requestId: rid(),
        baseRevisionId: site.head,
      },
    });
    expect(direct.status()).toBe(403);
    expect((await direct.json()).error.code).toBe('email_unverified');

    // 見本のサイトを手で編集して保存できる
    await studio.editSection(0, '見出し', '未確認でも手で直した見出し');
    await studio.saved();
    await expect.poll(async () => heading(await site.draft())).toBe('未確認でも手で直した見出し');
    await expect(studio.preview.locator('h1').first()).toHaveText('未確認でも手で直した見出し');

    // 確認メールのリンクを開くと、AI を使える（無料の組織：本人の無料の枠）
    await page.goto(await verifyEmailUrl(email));
    await expect(page.locator('.adm-alert--ok')).toBeVisible();
    await page.goto(url);
    await studio.open('AI');
    await expect(panel.getByTestId('ai-admission')).toHaveCount(0);
    await expect(panel.getByTestId('ai-free-usage')).toContainText('無料の枠');
    await expect(panel.getByTestId('ai-free-usage')).toContainText(longDate('ja-JP'));
    await askDraft(panel);
    await snap(page, 'd13-2-verified', { mobile: true });
  } finally {
    await ctx.close();
    await req.dispose();
  }
});

test.describe('無料の枠と組織の上限（日本語・English・한국어）', () => {
  test.skip(() => test.info().project.name !== 'desktop', '受付の判定は画面の幅によらない');

  test('無料の枠を使い切ったら、すべての無料の組織で理由と戻る日を示して止める。手動の編集は続き、有料のチームでは使える', async ({
    browser,
    playwright,
  }, testInfo) => {
    test.setTimeout(300_000);
    const baseURL = testInfo.project.use.baseURL!;
    // 本人：無料の組織 A を作り、無料の組織 B も作る
    const me = await api(playwright, baseURL);
    const { org: a } = await apiSignUp(me, '無料の組織A', { plan: 'free' });
    const siteA = await SiteApi.create(me, a.id, '組織Aのサイト');
    const bRes = await me.post('/api/v1/orgs', { data: { name: '無料の組織B' } });
    expect(bRes.status()).toBe(200);
    const b = (await bRes.json()).org as { id: string; slug: string };
    const siteB = await SiteApi.create(me, b.id, '組織Bのサイト');
    const meUser = (await (await me.get('/api/v1/auth/me')).json()).user as {
      id: string;
      email: string;
    };
    // 有料のチーム：別の人の組織（Team）に編集者として加わる
    const lead = await api(playwright, baseURL);
    const { org: team } = await apiSignUp(lead, '有料のチーム');
    const inv = await lead.post(`/api/v1/orgs/${team.id}/invitations`, {
      data: { email: meUser.email, role: 'editor' },
    });
    expect(inv.status(), await inv.text()).toBe(200);
    const token = await withE2eDb(async (c) => {
      const r = await c.query(
        `select body_text from email_outbox where to_address = $1 and kind = 'invitation'
         order by created_at desc limit 1`,
        [meUser.email],
      );
      return /token=([A-Za-z0-9_-]+)/.exec(r.rows[0].body_text as string)![1]!;
    });
    expect((await me.post('/api/v1/invitations/accept', { data: { token } })).status()).toBe(200);
    const teamSite = await SiteApi.create(lead, team.id, 'チームのサイト');

    // 今月の無料の枠（100円）を組織 A で使い切った記録（合成の AI の実行、150円）
    await withE2eDb((c) =>
      c.query(
        `insert into ai_runs (org_id, site_id, kind, status, instruction, request_id, requested_revision_id,
           created_by, cost_micro_yen, charge, simulated, finished_at)
         select $1, $2, 'edit', 'succeeded', '合成の利用（D-13の試験）', $3, s.draft_revision_id,
           $4, 150000000, 'personal', true, now()
         from sites s where s.id = $2`,
        [a.id, siteA.siteId, rid(), meUser.id],
      ),
    );
    const cookies = (await me.storageState()).cookies;

    // 日本語：組織 A・B の制作スタジオ
    const ja = await ui(browser, cookies, 'ja-JP');
    try {
      for (const [org, site, shot] of [
        [a, siteA, 'd13-3-free-exhausted-org-a'],
        [b, siteB, 'd13-4-free-exhausted-org-b'],
      ] as const) {
        await ja.page.goto(`/app/${org.slug}/sites/${site.siteId}`);
        const studio = new Studio(ja.page);
        await studio.open('AI');
        const panel = ja.page.getByRole('region', { name: 'AIに依頼' });
        const admission = panel.getByTestId('ai-admission');
        await expect(admission).toHaveAttribute('data-state', 'free_allowance_exhausted');
        await expect(admission).toContainText('今月の無料のAIの枠');
        await expect(admission).toContainText('参加しているすべての組織で1人1つ');
        await expect(admission).toContainText(`${longDate('ja-JP')}に戻ります`);
        await expect(admission).toContainText('手動の編集・保存は続けられます');
        await expect(panel.getByRole('button', { name: 'AIに依頼', exact: true })).toBeDisabled();
        await snap(ja.page, shot);
      }
      // 組織 B の API でも断る（理由と戻る日）
      await siteB.draft();
      const blocked = await me.post(`/api/v1/orgs/${b.id}/sites/${siteB.siteId}/ai/runs`, {
        data: {
          kind: 'edit',
          instruction: '見出しを短く',
          requestId: rid(),
          baseRevisionId: siteB.head,
        },
      });
      expect(blocked.status()).toBe(402);
      const body = await blocked.json();
      expect(body.error.code).toBe('ai_free_allowance_exhausted');
      expect(body.error.message).toContain(`${longDate('ja-JP')}に戻ります`);

      // 上限の後も、組織 B で手で編集して保存できる
      const studio = new Studio(ja.page);
      await studio.editSection(0, '見出し', '上限の後に手で直した見出し');
      await studio.saved();
      await expect
        .poll(async () => heading(await siteB.draft()))
        .toBe('上限の後に手で直した見出し');

      // 有料のチームでは、チームの枠で AI を使える（無料の枠の表示・制止はない）
      await ja.page.goto(`/app/${team.slug}/sites/${teamSite.siteId}`);
      await studio.open('AI');
      const panel = ja.page.getByRole('region', { name: 'AIに依頼' });
      await expect(panel.getByTestId('ai-admission')).toHaveCount(0);
      await expect(panel.getByTestId('ai-free-usage')).toHaveCount(0);
      await askDraft(panel);
      await snap(ja.page, 'd13-5-paid-team-allowed');
      const charge = await withE2eDb(
        async (c) =>
          (
            await c.query(
              `select charge from ai_runs where site_id = $1 and created_by = $2 order by created_at desc limit 1`,
              [teamSite.siteId, meUser.id],
            )
          ).rows[0].charge as string,
      );
      expect(charge).toBe('org');
    } finally {
      await ja.ctx.close();
    }

    // English・한국어：同じ状態を利用者の言語で示す
    for (const [locale, region, texts, shot] of [
      [
        'en-US',
        'Ask AI',
        ['The remaining free AI allowance this month', `It resets on ${longDate('en-US')}`],
        'd13-6-free-exhausted-en',
      ],
      [
        'ko-KR',
        'AI에 요청',
        ['이번 달 무료 AI 한도', `${longDate('ko-KR')}에 다시 사용할 수 있습니다`],
        'd13-7-free-exhausted-ko',
      ],
    ] as const) {
      // The language that somebody has chosen goes before the one of the browser
      const chosen = cookies.map((c) =>
        c.name === UI_LOCALE_COOKIE ? { ...c, value: locale.slice(0, 2) } : c,
      );
      const s = await ui(browser, chosen, locale);
      try {
        await s.page.goto(`/app/${a.slug}/sites/${siteA.siteId}`);
        await new Studio(s.page).open('AI');
        const admission = s.page.getByRole('region', { name: region }).getByTestId('ai-admission');
        await expect(admission).toHaveAttribute('data-state', 'free_allowance_exhausted');
        for (const t of texts) await expect(admission).toContainText(t);
        await snap(s.page, shot);
      } finally {
        await s.ctx.close();
      }
      // API の応答も利用者の言語（戻る日を含む）
      const r = await playwright.request.newContext({
        baseURL,
        extraHTTPHeaders: { 'x-forwarded-for': ip(), 'accept-language': locale },
        storageState: { cookies: chosen, origins: [] },
      });
      try {
        const res = await r.post(`/api/v1/orgs/${a.id}/sites/${siteA.siteId}/ai/runs`, {
          data: {
            kind: 'edit',
            instruction: 'shorter heading',
            requestId: rid(),
            baseRevisionId: (await siteA.draft()).revision.id,
          },
        });
        expect(res.status()).toBe(402);
        expect((await res.json()).error.message).toContain(texts[1]);
      } finally {
        await r.dispose();
      }
    }
    await me.dispose();
    await lead.dispose();
  });

  test('組織の上限に達したら理由と戻る日を示して止め、手動の編集は続く', async ({
    browser,
    playwright,
  }, testInfo) => {
    test.setTimeout(90_000);
    const req = await api(playwright, testInfo.project.use.baseURL!);
    const { org } = await apiSignUp(req, '上限に達したチーム');
    const site = await SiteApi.create(req, org.id, 'チームのサイト');
    await withE2eDb((c) =>
      c.query(`update organizations set ai_monthly_budget_yen = 0 where id = $1`, [org.id]),
    );
    const s = await ui(browser, (await req.storageState()).cookies);
    try {
      await s.page.goto(`/app/${org.slug}/sites/${site.siteId}`);
      const studio = new Studio(s.page);
      await studio.open('AI');
      const panel = s.page.getByRole('region', { name: 'AIに依頼' });
      const admission = panel.getByTestId('ai-admission');
      await expect(admission).toHaveAttribute('data-state', 'org_budget_exceeded');
      await expect(admission).toContainText('この組織の今月のAI利用の上限');
      await expect(admission).toContainText(`${longDate('ja-JP')}に戻ります`);
      await expect(panel.getByRole('button', { name: 'AIに依頼', exact: true })).toBeDisabled();
      await snap(s.page, 'd13-8-org-limit');
      await studio.editSection(0, '見出し', '上限の後も手で直せる');
      await studio.saved();
      await expect.poll(async () => heading(await site.draft())).toBe('上限の後も手で直せる');
    } finally {
      await s.ctx.close();
      await req.dispose();
    }
  });
});
