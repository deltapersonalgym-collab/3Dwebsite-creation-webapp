import path from 'node:path';
import { expect, test, type APIRequestContext, type Browser, type Cookie } from '@playwright/test';
import {
  apiSignUp,
  fetchSite,
  replaceAsset,
  SiteApi,
  snap,
  uniqueEmail,
  uploadAsset,
  withE2eDb,
} from './helpers';

// 承認の後に、版を固定していない素材（ロゴの画像）だけを差し替えたときの、承認し直しの流れ（PR #1 の指摘 4842001134）。
// 文書は変えず、同じ版のまま：公開の拒否 → 編集者が承認し直しを依頼 → 別の承認者が承認 → 公開担当が公開画面から公開。
// 証跡：E2E_SHOTS があれば画面とトレース（Playwright trace）を保存する。

const PNG_A = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const PNG_B = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
const rid = () => `req_${Date.now()}${Math.random().toString(36).slice(2, 8)}`;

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
    extraHTTPHeaders: { 'x-forwarded-for': `198.51.100.${1 + Math.floor(Math.random() * 250)}` },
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
    extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.81' },
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    viewport: test.info().project.use.viewport ?? undefined,
    ...(process.env.E2E_SHOTS ? { deviceScaleFactor: 2 } : {}),
  });
  await ctx.addCookies(person.cookies);
  if (process.env.E2E_SHOTS)
    await ctx.tracing.start({ screenshots: true, snapshots: true, title: person.name });
  const page = await ctx.newPage();
  page.on('dialog', (d) => void d.accept());
  return { ctx, page };
}

/** 画面の操作を閉じる（E2E_SHOTS があればトレースを保存する） */
async function done(s: { ctx: Awaited<ReturnType<typeof as>>['ctx'] }, name: string) {
  const dir = process.env.E2E_SHOTS;
  if (dir) {
    const suffix = test.info().project.name === 'mobile-390' ? '-390' : '';
    await s.ctx.tracing.stop({ path: path.join(dir, `trace-${name}${suffix}.zip`) });
  }
  await s.ctx.close();
}

test('承認の後に素材だけを差し替えたら公開を止め、同じ版で承認し直して公開できる（以前の公開の承認の記録は残る）', async ({
  browser,
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const baseURL = testInfo.project.use.baseURL!;
  // 所有者が組織を作り、公開に承認を必須にして、編集者・承認者2人・公開担当を招待する
  const ownerReq = await api(playwright, baseURL);
  const { org } = await apiSignUp(ownerReq, `承認し直し ${Math.random().toString(36).slice(2, 6)}`);
  expect(
    (
      await ownerReq.patch(`/api/v1/orgs/${org.id}`, { data: { requirePublishApproval: true } })
    ).status(),
  ).toBe(200);
  const people: Record<string, Person> = {};
  for (const [key, role, name] of [
    ['editor', 'editor', '編集 一郎'],
    ['approver1', 'approver', '承認 一郎'],
    ['approver2', 'approver', '承認 二郎'],
    ['publisher', 'publisher', '公開 四郎'],
  ] as const) {
    const email = uniqueEmail(key);
    const inv = await ownerReq.post(`/api/v1/orgs/${org.id}/invitations`, {
      data: { email, role },
    });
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
  const editorReq = await api(playwright, baseURL, people.editor!.cookies);
  const a1Req = await api(playwright, baseURL, people.approver1!.cookies);
  const pubReq = await api(playwright, baseURL, people.publisher!.cookies);
  try {
    // 編集者：ロゴの画像（版を固定しない参照）を置いた版を作る
    const site = await SiteApi.create(editorReq, org.id, '承認し直しのサイト');
    const asset = await uploadAsset(editorReq, baseURL, org.id, {
      name: 'logo.png',
      mimeType: 'image/png',
      buffer: PNG_A,
    });
    await site.edit([{ op: 'update_theme', changes: { logo: { assetId: asset.id } } }]);
    const rev = (await site.draft()).revision;
    const base = `/api/v1/orgs/${org.id}/sites/${site.siteId}`;
    // 承認（承認 一郎）→ 公開 #1
    const r1 = (
      await (await editorReq.post(`${base}/reviews`, { data: { revisionId: rev.id } })).json()
    ).review;
    expect(
      (
        await a1Req.post(`${base}/reviews/${r1.id}/decision`, { data: { decision: 'approve' } })
      ).status(),
    ).toBe(200);
    const p1 = await pubReq.post(`${base}/publications`, {
      data: { requestId: rid(), revisionId: rev.id },
    });
    expect(p1.status(), await p1.text()).toBe(202);
    const p1id = (await p1.json()).publication.id;
    await expect
      .poll(
        async () =>
          (await (await pubReq.get(`${base}/publications/${p1id}`)).json()).publication.status,
        {
          timeout: 30_000,
        },
      )
      .toBe('succeeded');
    const d = (await site.draft()) as unknown as { site: { subdomain: string } };
    const origin = `http://${d.site.subdomain}.sites.localhost:${new URL(baseURL).port}`;
    /** 公開版のヘッダーのロゴの画像の URL */
    const logoSrc = async () =>
      /class="site-brand"[^>]*>\s*<img[^>]*src="([^"]+)"/.exec(
        (await fetchSite(`${origin}/`)).text,
      )?.[1];
    const logo1 = await logoSrc();

    // 承認の後に、文書を変えずにロゴの画像だけ差し替える
    await replaceAsset(editorReq, baseURL, org.id, asset.id, {
      name: 'logo-v2.png',
      mimeType: 'image/png',
      buffer: PNG_B,
    });
    expect((await site.draft()).revision.id).toBe(rev.id);

    // 1) 公開担当：公開の画面で理由が示され、公開のボタンは押せない。API でも断る
    const pub = await as(browser, people.publisher!);
    await pub.page.goto(`/app/${org.slug}/sites/${site.siteId}/publish`);
    await expect(pub.page.getByTestId('review-outdated')).toContainText(
      '承認の後に、この版で使う素材（画像・3Dモデル）が差し替えられました（1件）',
    );
    await expect(pub.page.getByTestId('approval-required')).toHaveText(
      '承認の後に素材が差し替えられました。もう一度承認を依頼してください',
    );
    await expect(pub.page.getByRole('button', { name: '公開する', exact: true })).toBeDisabled();
    await snap(pub.page, 'p0-reapproval-1-blocked', { mobile: true, fullPage: true });
    const blocked = await pubReq.post(`${base}/publications`, {
      data: { requestId: rid(), revisionId: rev.id },
    });
    expect(blocked.status()).toBe(409);
    expect((await blocked.json()).error.code).toBe('approval_outdated');

    // 2) 編集者：同じ版のまま、公開の画面から承認し直しを依頼する（重複の依頼は同じ依頼にまとまる）
    const ed = await as(browser, people.editor!);
    await ed.page.goto(`/app/${org.slug}/sites/${site.siteId}/publish`);
    await expect(ed.page.getByTestId('review-outdated')).toBeVisible();
    await ed.page.getByLabel('承認者への伝言（任意）').fill('ロゴの画像を差し替えました');
    await ed.page.getByRole('button', { name: 'この版の承認を依頼する' }).click();
    await expect(ed.page.getByTestId('review-status')).toContainText('承認待ち');
    await expect(ed.page.getByTestId('review-outdated')).toHaveCount(0);
    await snap(ed.page, 'p0-reapproval-2-requested', { mobile: true });
    await done(ed, 'p0-reapproval-editor');
    const dup = await editorReq.post(`${base}/reviews`, { data: { revisionId: rev.id } });
    expect(dup.status()).toBe(200);
    const dupBody = await dup.json();
    expect(dupBody.created).toBe(false);
    const r2 = dupBody.review;
    expect(r2.id).not.toBe(r1.id);

    // 3) 別の承認者（承認 二郎）が差し替えを確認して承認する
    const a2 = await as(browser, people.approver2!);
    await a2.page.goto(`/app/${org.slug}/sites/${site.siteId}/publish#review`);
    await expect(a2.page.getByTestId('review-status')).toContainText('承認待ち');
    await a2.page.getByLabel('コメント（差し戻しは必須）').fill('差し替えたロゴを確認しました');
    await a2.page.getByRole('button', { name: '承認する' }).click();
    await expect(a2.page.getByTestId('review-status')).toContainText('承認済み');
    await expect(a2.page.getByTestId('review-status')).toContainText('承認 二郎');
    await snap(a2.page, 'p0-reapproval-3-approved', { mobile: true });
    await done(a2, 'p0-reapproval-approver2');

    // 4) 公開担当：公開の画面から公開する。公開 #2 は承認 二郎、公開 #1 の承認の記録（承認 一郎）は残る
    await pub.page.reload();
    await expect(pub.page.getByTestId('review-outdated')).toHaveCount(0);
    await expect(pub.page.getByTestId('approval-required')).toHaveCount(0);
    await pub.page.getByRole('button', { name: '公開する', exact: true }).click();
    await expect(pub.page.getByTestId('live-status')).toContainText('配信中：公開 #2', {
      timeout: 30_000,
    });
    await expect(pub.page.getByTestId('publication-2-approval')).toHaveText(
      '承認：承認 二郎（依頼：編集 一郎）',
    );
    await expect(pub.page.getByTestId('publication-1-approval')).toHaveText(
      '承認：承認 一郎（依頼：編集 一郎）',
    );
    await snap(pub.page, 'p0-reapproval-4-published', { mobile: true, fullPage: true });
    await done(pub, 'p0-reapproval-publisher');
    // 公開版は差し替えた画像を使う
    const logo2 = await logoSrc();
    expect(logo1).toBeTruthy();
    expect(logo2).toBeTruthy();
    expect(logo2).not.toBe(logo1);
  } finally {
    await ownerReq.dispose();
    await editorReq.dispose();
    await a1Req.dispose();
    await pubReq.dispose();
  }
});
