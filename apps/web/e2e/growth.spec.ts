import { createHmac } from 'node:crypto';
import http from 'node:http';
import { createPage, newId, type Page as SitePage } from '@mirai/site-schema';
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Cookie,
  type Page,
} from '@playwright/test';
import { expectAccessible } from './axe';
import { FAKE_CRM_PORT } from './env';
import {
  apiSignUp,
  expectNoHorizontalOverflow,
  shotScale,
  SiteApi,
  snap,
  uploadAsset,
  withE2eDb,
} from './helpers';
import { Studio, write } from './studio';

// M06 の実演（R06・R07）：事業情報の更新を差分承認・許可項目の自動反映で公開し、JS を無効にした閲覧者として
// 公開ページ・構造化データ・サイトマップを確かめる。URL の変更と旧URLからの転送。
// 公開ページからの資料請求（JS なし）、通知メール・資料のメール・試験用 CRM（test/fake-crm.ts）での受信、
// CRM 連携の一時停止と再開・失敗の追跡と送り直し。計測の同意、検索データの模擬接続、根拠つきの改善案の適用。
// メールは log ドライバー（送信しない）なので、送信待ちの記録（email_outbox）で内容を確かめる。

const CRM = `http://127.0.0.1:${FAKE_CRM_PORT}`;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

interface Fixture {
  cookies: Cookie[];
  org: { id: string; slug: string };
  pdfId: string;
  xff: string;
}
let fx: Fixture;

test.beforeAll(async ({ playwright }, testInfo) => {
  const baseURL = testInfo.project.use.baseURL!;
  // 登録の回数制限の枠をほかの試験と分けるため、別の送信元にする
  const xff = testInfo.project.name === 'desktop' ? '203.0.113.14' : '203.0.113.24';
  const request = await playwright.request.newContext({
    baseURL,
    extraHTTPHeaders: { 'x-forwarded-for': xff },
  });
  const { org } = await apiSignUp(request, `集客の確認（${testInfo.project.name}）`);
  const pdf = await uploadAsset(request, baseURL, org.id, {
    name: 'catalog-2026.pdf',
    mimeType: 'application/pdf',
    buffer: PDF,
  });
  fx = { cookies: (await request.storageState()).cookies, org, pdfId: pdf.id, xff };
  await request.dispose();
});

const rand = () => Math.random().toString(36).slice(2, 8);
const project = () => (test.info().project.name === 'desktop' ? 'd' : 'm');
const isMobile = () => test.info().project.name === 'mobile-390';
/** 操作の結果の通知（画面に複数の通知欄があるため、文面で特定する） */
const expectNotice = (page: Page, text: string | RegExp) =>
  expect(page.locator('.adm-alert--ok[role="status"]').filter({ hasText: text })).toBeVisible();

/** Follows a link of the site's menu. On a phone the menu opens first, which needs no script */
async function followMenu(v: Page, name: string) {
  if (isMobile()) await v.getByRole('button', { name: 'メニューを開く' }).click();
  await v.getByRole('navigation', { name: 'サイト内' }).getByRole('link', { name }).click();
}

/**
 * 公開サイトへ Node から要求する。*.localhost を手元に向けるのは Chromium だけなので、
 * 接続先を 127.0.0.1 にして Host を付ける（転送は追わない）
 */
function siteGet(
  url: string,
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: u.port,
        path: `${u.pathname}${u.search}`,
        headers: { host: u.host, 'x-forwarded-for': fx.xff },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    req.on('error', reject);
    req.end();
  });
}

/** 製品（仕様の「消費電力」が事業情報に結びつく）と資料請求フォームのページを持つサイト */
async function growthSite(request: APIRequestContext, name: string) {
  const site = await SiteApi.create(request, fx.org.id, name);
  const draft = (await site.draft()) as Awaited<ReturnType<SiteApi['draft']>> & {
    site: { subdomain: string };
    document: { navigation: { items: unknown[] } };
  };
  const product: SitePage = {
    ...createPage({ title: 'リングライト R1', slug: 'r1', kind: 'product' }),
    sections: [
      {
        id: newId('section'),
        type: 'hero',
        props: { heading: 'リングライト R1', subheading: '撮影・配信のための調光ライト' },
      },
      {
        id: newId('section'),
        type: 'specs',
        props: {
          heading: '仕様',
          rows: [
            { id: newId('item'), label: '消費電力', value: '24W', factKey: 'product.r1.power' },
            { id: newId('item'), label: '色温度', value: '3000K〜6500K' },
          ],
        },
      },
    ],
  };
  const formId = newId('section');
  const contact: SitePage = {
    ...createPage({ title: '資料請求', slug: 'contact', kind: 'contact' }),
    sections: [
      {
        id: formId,
        type: 'contact_form',
        props: {
          heading: 'カタログ請求',
          purpose: 'document_request',
          fields: [
            { id: newId('field'), name: 'name', label: 'お名前', type: 'text', required: true },
            {
              id: newId('field'),
              name: 'email',
              label: 'メールアドレス',
              type: 'email',
              required: true,
            },
            { id: newId('field'), name: 'company', label: '会社名', type: 'text', required: false },
          ],
          submitLabel: '資料を請求する',
          successMessage: 'カタログをメールでお送りします。',
        },
      },
    ],
  };
  await site.edit([
    { op: 'add_page', page: product },
    { op: 'add_page', page: contact },
    {
      op: 'set_navigation',
      items: [
        ...draft.document.navigation.items,
        { id: newId('nav'), label: '製品', pageId: product.id },
        { id: newId('nav'), label: '資料請求', pageId: contact.id },
      ],
    },
  ]);
  const port = new URL(test.info().project.use.baseURL!).port;
  const publicUrl = `http://${draft.site.subdomain}.sites.localhost:${port}/`;
  const studio = `/app/${fx.org.slug}/sites/${site.siteId}`;
  return { site, product, contact, formId, publicUrl, studio };
}

/** 公開を依頼して終わるまで待つ（準備の操作。利用者の操作は画面で行う） */
async function publishNow(request: APIRequestContext, site: SiteApi) {
  const base = `/api/v1/orgs/${site.orgId}/sites/${site.siteId}/publications`;
  await site.draft();
  const res = await request.post(base, {
    data: { requestId: `e2e_${rand()}${rand()}`, revisionId: site.head },
  });
  expect(res.status(), await res.text()).toBe(202);
  const id = (await res.json()).publication.id as string;
  await expect
    .poll(
      async () => (await (await request.get(`${base}/${id}`)).json()).publication.status as string,
      { timeout: 30_000 },
    )
    .toBe('succeeded');
}

async function newVisitor(browser: Browser, opts: { javaScriptEnabled?: boolean } = {}) {
  const ctx = await browser.newContext({
    extraHTTPHeaders: { 'x-forwarded-for': fx.xff },
    locale: 'ja-JP',
    ...shotScale(),
    ...opts,
  });
  return { ctx, page: await ctx.newPage() };
}

/** 公開サイトのページの本文に text が出るまで開き直す（配信のキャッシュは数秒） */
async function expectPublicText(visitor: Page, url: string, text: string) {
  await expect
    .poll(
      async () => {
        await visitor.goto(url);
        return (await visitor.locator('main').textContent()) ?? '';
      },
      { timeout: 30_000 },
    )
    .toContain(text);
}

function jsonLd(html: string): Record<string, unknown>[] {
  const m = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html);
  expect(m, '構造化データがない').not.toBeNull();
  return (JSON.parse(m![1]!) as { '@graph': Record<string, unknown>[] })['@graph'];
}

async function outbox(to: string, kind: string) {
  return withE2eDb(async (c) => {
    const r = await c.query<{ subject: string; body_text: string }>(
      `select subject, body_text from email_outbox where to_address = $1 and kind = $2
       order by created_at`,
      [to.toLowerCase(), kind],
    );
    return r.rows;
  });
}

async function crmRequests(path: string) {
  const all = (await (await fetch(`${CRM}/_requests`)).json()) as {
    path: string;
    headers: Record<string, string>;
    body: string;
  }[];
  return all.filter((r) => r.path === path);
}

test('事業情報の更新を差分承認・自動反映で公開し、JS なしで本文・構造化データ・サイトマップ・旧URLの転送を確かめる（R06）', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  await page.context().addCookies(fx.cookies);
  const s = await growthSite(page.request, `SEO ${project()} ${rand()}`);
  // 消費電力を確認済みの事業情報として登録し、本文と一致した状態で公開する
  const facts = `/api/v1/orgs/${fx.org.id}/sites/${s.site.siteId}/facts`;
  const created = await page.request.post(facts, {
    data: { key: 'product.r1.power', category: 'offering', label: '消費電力', value: '24W' },
  });
  expect(created.status(), await created.text()).toBe(200);
  const factId = (await created.json()).fact.id as string;
  expect(
    (await page.request.post(`${facts}/${factId}/review`, { data: { status: 'verified' } })).ok(),
  ).toBe(true);
  await publishNow(page.request, s.site);

  // 事業情報を更新して確認済みにすると、承認待ちの変更案ができる（既定は差分承認）
  await page.goto(`${s.studio}/facts`);
  // 事業情報の表の行（キーで特定する。変更案の表にも「消費電力」の行がある）
  const row = page.getByRole('row').filter({ hasText: 'product.r1.power' });
  await row.getByRole('button', { name: '編集' }).click();
  await row.getByLabel('消費電力の内容').fill('20W');
  await row.getByRole('button', { name: '保存' }).click();
  await expect(row).toContainText('20W');
  await row.getByRole('button', { name: '確認済みにする' }).click();
  await expectNotice(page, '公開ページへの変更案を作りました（承認待ち）');
  const sync = page.getByRole('region', { name: '公開ページへの反映' });
  const pending = sync.getByTestId('sync-pending');
  await expect(pending).toContainText('リングライト R1');
  await expect(pending.locator('del')).toHaveText('24W');
  await expect(pending.locator('ins')).toHaveText('20W');
  await snap(sync, 'facts-sync-pending', { mobile: true });
  if (isMobile()) await expectNoHorizontalOverflow(page);

  // 公開ページは承認するまで変わらない
  const js = await newVisitor(browser);
  await js.page.goto(`${s.publicUrl}r1`);
  await expect(js.page.locator('main')).toContainText('24W');

  await sync.getByRole('button', { name: '承認して公開' }).click();
  await expect(sync.getByTestId('sync-empty')).toBeVisible();

  // JS を無効にした閲覧者（検索エンジン・AI の取得と同じ条件）で公開ページを取得する
  const nojs = await newVisitor(browser, { javaScriptEnabled: false });
  const v = nojs.page;
  await expectPublicText(v, `${s.publicUrl}r1`, '20W');
  await expect(v).toHaveTitle(/リングライト R1/);
  expect(await v.locator('link[rel="canonical"]').getAttribute('href')).toBe(`${s.publicUrl}r1`);
  const graph = jsonLd(await v.content());
  const productLd = graph.find((g) => g['@type'] === 'Product')!;
  expect(productLd.name).toBe('リングライト R1');
  expect(productLd.additionalProperty).toContainEqual({
    '@type': 'PropertyValue',
    name: '消費電力',
    value: '20W',
  });
  // 内部リンク（ナビゲーション）は公開URLの相対パスで、JS なしでもたどれる
  await followMenu(v, '資料請求');
  await expect(v.getByRole('heading', { name: 'カタログ請求' })).toBeVisible();
  expect(new URL(v.url()).pathname).toBe('/contact');
  await v.goto(`${s.publicUrl}r1`);
  await snap(v, 'public-r1-nojs', { fullPage: true });

  // 許可した項目は、確認済みになったときに承認なしで公開する
  await sync.getByText(/自動で反映する範囲/).click();
  await sync.getByRole('checkbox', { name: /消費電力/ }).check();
  await sync.getByRole('button', { name: '保存', exact: true }).click();
  await expectNotice(page, '1項目を自動で反映します');
  await row.getByRole('button', { name: '編集' }).click();
  await row.getByLabel('消費電力の内容').fill('18W');
  await row.getByRole('button', { name: '保存' }).click();
  await row.getByRole('button', { name: '確認済みにする' }).click();
  await expectNotice(page, '自動で反映して公開');
  await expectPublicText(v, `${s.publicUrl}r1`, '18W');
  await sync.getByText(/これまでの反映/).click();
  const auto = sync.getByTestId('sync-history').filter({ hasText: '18W' });
  await expect(auto).toContainText('自動');
  await expect(auto).toContainText('消費電力 20W→18W');
  await snap(sync, 'facts-sync-history');

  // 自動の反映を取り消すと、公開ページも反映前に戻る
  await auto.getByRole('button', { name: '取り消す' }).click();
  await expectNotice(page, '公開ページを反映前に戻しました');
  await expectPublicText(v, `${s.publicUrl}r1`, '20W');

  // URL を変えて公開すると、旧URLは新しいURLへ 301 で転送される（連鎖させない）
  await page.goto(s.studio);
  const studio = new Studio(page);
  await studio.selectPage('リングライト R1', 'r1');
  const settings = await studio.open('設定');
  await write(settings.getByLabel('URL', { exact: true }), 'ring-light');
  await settings.getByText('検索結果での見え方', { exact: true }).click();
  await write(
    settings.getByLabel('見出し', { exact: true }),
    'リングライト R1｜撮影・配信用の調光LEDライト',
  );
  await studio.saved();
  await snap(studio.right, 'page-settings', { mobile: true });
  await studio.open('構成');
  await expect(studio.pageButton('リングライト R1', 'ring-light')).toBeVisible();
  if (isMobile()) await expectNoHorizontalOverflow(page);
  await page.getByRole('link', { name: '公開', exact: true }).click();
  await page.getByRole('button', { name: '公開する', exact: true }).click();
  await expect
    .poll(
      async () => {
        const r = await siteGet(`${s.publicUrl}r1`);
        return [r.status, r.headers.location];
      },
      { timeout: 30_000 },
    )
    .toEqual([301, `${s.publicUrl}ring-light`]);
  await v.goto(`${s.publicUrl}r1`);
  expect(v.url()).toBe(`${s.publicUrl}ring-light`);
  await expect(v).toHaveTitle('リングライト R1｜撮影・配信用の調光LEDライト');
  await expect(v.locator('main')).toContainText('20W');

  // 下書きにだけあるページは公開されず、サイトマップにも載らない
  await page.goto(s.studio);
  await studio.addPage({ title: '準備中の新製品', slug: 'coming-soon', kind: 'product' });
  await studio.open('構成');
  await expect(studio.pageButton('準備中の新製品', 'coming-soon')).toBeVisible();
  await studio.saved();
  const sitemap = await siteGet(`${s.publicUrl}sitemap.xml`);
  expect(sitemap.status).toBe(200);
  const xml = sitemap.body.toString('utf8');
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).sort();
  expect(locs).toEqual([s.publicUrl, `${s.publicUrl}contact`, `${s.publicUrl}ring-light`].sort());
  expect((await siteGet(`${s.publicUrl}coming-soon`)).status).toBe(404);
  const robots = (await siteGet(`${s.publicUrl}robots.txt`)).body.toString('utf8');
  expect(robots).toContain(`Sitemap: ${s.publicUrl}sitemap.xml`);
  await js.ctx.close();
  await nojs.ctx.close();
});

test('公開ページから資料請求（JS なし）：通知・資料・CRM で受信し、二重登録せず、一時停止・失敗・送り直しを追跡できる（R07）', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  await page.context().addCookies(fx.cookies);
  const s = await growthSite(page.request, `フォーム ${project()} ${rand()}`);
  const hook = `/hooks/${project()}-${rand()}`;
  const notifyTo = `sales-${rand()}@example.com`;

  // 受信設定：通知メール・CRM（試験用の受け手）・送る資料
  await page.goto(`${s.studio}/forms`);
  const settings = page.getByRole('region', { name: '受信設定' });
  await expect(settings).toContainText('カタログ請求');
  await settings.getByLabel('アドレスを追加').fill(notifyTo);
  await settings.getByRole('button', { name: '追加', exact: true }).click();
  await expectNotice(page, `${notifyTo}に確認メールを送りました`);
  const recipient = settings.getByTestId('recipient').filter({ hasText: notifyTo });
  await expect(recipient).toContainText('承諾待ち');

  // メンバーでないアドレスの持ち主が、届いたメールのリンクから承諾する（アカウントは要らない）
  const [asked] = await outbox(notifyTo, 'notify_address');
  const agree = new URL(/https?:\/\/\S+\/notifications\?token=\S+/.exec(asked!.body_text)![0]);
  const other = await newVisitor(browser);
  await other.page.goto(agree.pathname + agree.search);
  await expect(
    other.page.getByRole('heading', { name: 'フォームの通知を受け取りますか？' }),
  ).toBeVisible();
  await expectAccessible(other.page);
  await expectNoHorizontalOverflow(other.page);
  await snap(other.page, 'notify-ask', { mobile: true });
  await other.page.getByRole('button', { name: '受け取る', exact: true }).click();
  await expect(other.page.getByRole('heading', { name: '通知を受け取っています' })).toBeFocused();
  await other.ctx.close();

  // 資料は選ぶと保存し、CRM は接続すると署名用の鍵を一度だけ見せる
  await settings
    .getByLabel('「カタログ請求」で送る資料')
    .selectOption({ label: 'catalog-2026.pdf' });
  await expectNotice(page, '送る資料を変更しました');
  await expect(recipient).toContainText('通知中');
  await settings.getByLabel('WebhookのURL').fill(`${CRM}${hook}`);
  await settings.getByRole('button', { name: '接続', exact: true }).click();
  const secret = (await page.getByTestId('webhook-secret').locator('code').textContent())!;
  expect(secret.length).toBeGreaterThanOrEqual(32);
  await page.getByRole('button', { name: '保管したので閉じる' }).click();
  await expect(page.getByTestId('webhook-state')).toContainText('送信中');
  if (isMobile()) await expectNoHorizontalOverflow(page);
  await publishNow(page.request, s.site);

  // JS を無効にした訪問者が公開ページから送る
  const { ctx, page: v } = await newVisitor(browser, { javaScriptEnabled: false });
  const visitorEmail = `visitor-${rand()}@example.com`;
  const fill = async (name: string) => {
    await expect
      .poll(
        async () => {
          await v.goto(`${s.publicUrl}contact`);
          return v.getByRole('button', { name: '資料を請求する' }).isEnabled();
        },
        { timeout: 30_000 },
      )
      .toBe(true);
    await v.getByLabel(/お名前/).fill(name);
    await v.getByLabel(/メールアドレス/).fill(visitorEmail);
    await v.getByLabel(/会社名/).fill('ヒカリ照明（架空）');
    await v.getByRole('button', { name: '資料を請求する' }).click();
    await expect(v.getByRole('heading', { name: '送信しました' })).toBeVisible();
    await expect(v.locator('body')).toContainText('カタログをメールでお送りします。');
    await snap(v, 'form-done');
  };
  await fill('資料 花子');
  // 戻って同じ内容をもう一度送っても、1件として記録する
  await fill('資料 花子');

  // 通知メールと資料のメール（ダウンロード用の署名つきリンク）を送信待ちに積む
  await expect
    .poll(async () => (await outbox(notifyTo, 'form_notify')).length, { timeout: 30_000 })
    .toBe(1);
  const [notify] = await outbox(notifyTo, 'form_notify');
  expect(notify!.subject).toContain('資料請求がありました：カタログ請求');
  expect(notify!.body_text).toContain('資料 花子');
  expect(notify!.body_text).toContain(`通知の受け取りをやめる：${agree.href}`);
  await expect
    .poll(async () => (await outbox(visitorEmail, 'form_document')).length, { timeout: 30_000 })
    .toBe(1);
  const [docMail] = await outbox(visitorEmail, 'form_document');
  const link = /(http:\/\/\S+\/_m\/d\/\S+)/.exec(docMail!.body_text)![1]!;
  expect(link.startsWith(s.publicUrl)).toBe(true);
  const file = await siteGet(link);
  expect(file.status).toBe(200);
  expect(file.headers['content-type']).toContain('application/pdf');
  expect(file.headers['content-disposition']).toContain('catalog-2026.pdf');
  expect(file.body.subarray(0, 5).toString()).toBe('%PDF-');
  // A link that lost its end on the way says so in the language of the browser
  const abroad = await browser.newContext({ locale: 'en-US' });
  const reader = await abroad.newPage();
  expect((await reader.goto(link.slice(0, -8)))!.status()).toBe(404);
  await expect(reader.getByRole('heading', { name: 'Document not found' })).toBeVisible();
  await expect(reader.locator('html')).toHaveAttribute('lang', 'en');
  await abroad.close();

  // CRM には署名と再送の識別子つきで1回だけ届く
  await expect.poll(async () => (await crmRequests(hook)).length, { timeout: 30_000 }).toBe(1);
  const [first] = await crmRequests(hook);
  const payload = JSON.parse(first!.body) as { id: string; fields: Record<string, string> };
  expect(payload.fields).toMatchObject({ name: '資料 花子', email: visitorEmail });
  expect(first!.headers['idempotency-key']).toBe(payload.id);
  const sig = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(first!.headers['x-voxigon-signature']!)!;
  expect(sig[2]).toBe(
    createHmac('sha256', secret).update(`${sig[1]}.${first!.body}`).digest('hex'),
  );

  // 受信一覧：1件にまとめ、届け先ごとの状態が見える
  await page.reload();
  const list = page.getByRole('region', { name: '受信一覧' });
  await expect(list.getByTestId('submission')).toHaveCount(1);
  await expect(list.getByTestId('submission')).toContainText('同じ内容の再送1回');
  await expect(list.locator('[data-channel="webhook"]')).toHaveAttribute('data-status', 'sent');

  // CRM 連携を一時停止すると、届いた受信は保留する
  await page.getByTestId('webhook-state').getByRole('button', { name: '一時停止' }).click();
  await expect(page.getByTestId('webhook-state')).toContainText('一時停止中');
  await fill('保留 次郎');
  await expect
    .poll(
      async () => {
        await list.getByRole('button', { name: '最新の状態に更新' }).click();
        return list
          .getByTestId('submission')
          .filter({ hasText: '保留 次郎' })
          .locator('[data-channel="webhook"]')
          .getAttribute('data-status');
      },
      { timeout: 30_000 },
    )
    .toBe('paused');
  expect(await crmRequests(hook)).toHaveLength(1);

  // CRM が拒否する状態で再開すると失敗が記録され、運営者が理由を見て送り直せる
  await fetch(`${CRM}/_respond`, { method: 'POST', body: JSON.stringify({ status: 400 }) });
  await page
    .getByTestId('webhook-state')
    .getByRole('button', { name: '再開して保留分を送る' })
    .click();
  await expectNotice(page, '保留していた1件を送ります');
  const held = list
    .getByTestId('submission')
    .filter({ hasText: '保留 次郎' })
    .locator('[data-channel="webhook"]');
  await expect
    .poll(
      async () => {
        await list.getByRole('button', { name: '最新の状態に更新' }).click();
        return held.getAttribute('data-status');
      },
      { timeout: 30_000 },
    )
    .toBe('failed');
  await expect(held).toContainText('受け取り側がHTTP 400を返しました');
  await snap(page, 'forms-failed', { mobile: true, fullPage: true });
  await held.getByRole('button', { name: '送り直す' }).click();
  await expect
    .poll(
      async () => {
        await list.getByRole('button', { name: '最新の状態に更新' }).click();
        return held.getAttribute('data-status');
      },
      { timeout: 30_000 },
    )
    .toBe('sent');
  const forHeld = (await crmRequests(hook)).slice(1);
  expect(forHeld).toHaveLength(2);
  // 再送は同じ識別子で届き、受け手は重複を見分けられる
  expect(forHeld[0]!.headers['idempotency-key']).toBe(forHeld[1]!.headers['idempotency-key']);
  expect(forHeld[0]!.headers['idempotency-key']).not.toBe(payload.id);
  await snap(list, 'forms-resent');

  // 成果画面のフォームの完了は、重複を除いた件数と到達を示す
  await page.goto(`${s.studio}/insights`);
  const forms = page.getByTestId('forms-card');
  await expect(forms.locator('[data-state]')).toHaveAttribute('data-state', 'measured');
  await expect(forms.getByTestId('submissions')).toHaveText('2');
  if (isMobile()) await expectNoHorizontalOverflow(page);
  await ctx.close();
});

test('going back to a version whose form has lost its document says so, and the form can be given another one', async ({
  page,
}) => {
  await page.context().addCookies(fx.cookies);
  const baseURL = test.info().project.use.baseURL!;
  const s = await growthSite(page.request, `戻す ${project()} ${rand()}`);
  const old = { name: 'old.pdf', mimeType: 'application/pdf', buffer: PDF };
  const { id } = await uploadAsset(page.request, baseURL, fx.org.id, old);
  const forms = `/api/v1/orgs/${fx.org.id}/sites/${s.site.siteId}/forms`;
  const chosen = await page.request.put(forms, { data: { documents: { [s.formId]: id } } });
  expect(chosen.status(), await chosen.text()).toBe(200);
  await publishNow(page.request, s.site);
  await s.site.edit([{ op: 'remove_section', pageId: s.contact.id, sectionId: s.formId }]);
  await publishNow(page.request, s.site);
  const deleted = await page.request.delete(`/api/v1/orgs/${fx.org.id}/assets/${id}`, {
    headers: { origin: baseURL },
  });
  expect(deleted.status(), await deleted.text()).toBe(200);

  await page.goto(`${s.studio}/publish`);
  const checks = page.getByRole('list', { name: '公開中のページの確認（注意）' });
  await expect(page.getByTestId('live-status')).toContainText('配信中：公開 #2');
  await expect(checks).toBeHidden();
  await page.getByRole('button', { name: '1つ前の公開版に戻す' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '戻す', exact: true }).click();
  await expectNotice(page, '公開 #1の内容に戻しました');
  await expect(checks).toContainText('資料請求フォームで送る資料がありません');
  await snap(page, 'restored-without-document', { mobile: true, fullPage: true });
  if (isMobile()) await expectNoHorizontalOverflow(page);

  await page.goto(`${s.studio}/forms`);
  const settings = page.getByRole('region', { name: '受信設定' });
  await expect(settings.getByText('公開中のページにだけあります')).toBeVisible();
  await expect(settings.getByText('このファイルは削除されています')).toBeVisible();
  await snap(page, 'forms-online-only', { mobile: true, fullPage: true });
  await settings
    .getByLabel('公開中のページの「カタログ請求」で送る資料')
    .selectOption({ label: 'catalog-2026.pdf' });
  await expectNotice(page, '送る資料を変更しました');
  await expect(settings.getByText('このファイルは削除されています')).toBeHidden();
  await expectAccessible(page);
  if (isMobile()) await expectNoHorizontalOverflow(page);
  await page.goto(`${s.studio}/publish`);
  await expect(page.getByTestId('live-status')).toContainText('公開 #1を復元');
  await expect(checks).toBeHidden();
});

test('計測の同意に従って実測・データなし・未接続を区別し、検索データを許可済みのプロパティで接続して根拠つきの改善案を適用する（R06・R07）', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  await page.context().addCookies(fx.cookies);
  const s = await growthSite(page.request, `成果 ${project()} ${rand()}`);
  await publishNow(page.request, s.site);

  // 計測していない・検索データ未接続・フォームの送信なし
  await page.goto(`${s.studio}/insights`);
  const analytics = page.getByTestId('analytics-card');
  const search = page.getByTestId('search-card');
  const forms = page.getByTestId('forms-card');
  await expect(analytics.locator('[data-state]')).toHaveAttribute('data-state', 'not_connected');
  await expect(search.locator('[data-state]')).toHaveAttribute('data-state', 'not_connected');
  await expect(forms.locator('[data-state]')).toHaveAttribute('data-state', 'no_data');
  await expect(page.getByTestId('period')).toContainText('期間：');
  await expect(page.getByTestId('proposals-empty')).toBeVisible();
  if (isMobile()) await expectNoHorizontalOverflow(page);

  // 計測しない間は公開ページに計測のスクリプトがない
  const off = await newVisitor(browser);
  await off.page.goto(s.publicUrl);
  await expect(off.page.locator('script[src^="/_m/m-"]')).toHaveCount(0);
  await off.ctx.close();

  // 同意した訪問者だけ集計する（再公開は不要）
  await analytics.getByLabel(/同意した訪問者だけ集計する/).click();
  await expect(analytics.getByLabel(/同意した訪問者だけ集計する/)).toBeChecked();
  await expect(analytics.locator('[data-state]')).toHaveAttribute('data-state', 'no_data');

  // 同意しない訪問者は数えない
  const deny = await newVisitor(browser);
  await expect
    .poll(
      async () => {
        await deny.page.goto(s.publicUrl);
        return deny.page.locator('script[src^="/_m/m-"]').count();
      },
      { timeout: 15_000 },
    )
    .toBe(1);
  const banner = deny.page.getByRole('region', { name: '閲覧の集計について' });
  await expect(banner).toBeVisible();
  await snap(deny.page, 'consent-banner', { mobile: true });
  await banner.getByRole('button', { name: '同意しない' }).click();
  await expect(banner).toBeHidden();
  await deny.page.goto(`${s.publicUrl}r1`);
  await expect(deny.page.getByRole('region', { name: '閲覧の集計について' })).toHaveCount(0);
  await deny.ctx.close();

  // 同意した訪問者の閲覧（トップ→製品）を数える
  const ok = await newVisitor(browser);
  await ok.page.goto(s.publicUrl);
  const collected = ok.page.waitForRequest((r) => r.url().endsWith('/_m/e'));
  await ok.page
    .getByRole('region', { name: '閲覧の集計について' })
    .getByRole('button', { name: '同意する' })
    .click();
  await collected;
  const second = ok.page.waitForRequest((r) => r.url().endsWith('/_m/e'));
  await followMenu(ok.page, '製品');
  await second;

  // The visitor stays until both views have arrived: a closed browser drops what it is still sending
  await expect
    .poll(
      async () => {
        await page.reload();
        await expect(analytics.locator('[data-state]')).toBeVisible();
        return (await analytics.getByTestId('pageviews').allTextContents()).join();
      },
      { timeout: 30_000 },
    )
    .toBe('2');
  await ok.ctx.close();
  await expect(analytics.locator('[data-state]')).toHaveAttribute('data-state', 'measured');
  await expect(analytics.getByTestId('entrances')).toHaveText('1');
  await expect(analytics.getByTestId('sources')).toContainText('直接');

  // 検索データ：接続 → 許可済みのプロパティから選ぶ（模擬の取得元。実績として表示しない）
  await search.getByRole('button', { name: 'Google Search Consoleと接続する' }).click();
  await expectNotice(page, '読み込むプロパティを選んでください');
  const props = search.getByTestId('properties');
  await expect(props).toContainText('このサイト');
  await expect(props).toContainText('このサイトのホスト名ではありません');
  await snap(search, 'search-properties');
  const host = new URL(s.publicUrl).hostname;
  await props.getByRole('button', { name: `sc-domain:${host}` }).click();
  await expectNotice(page, '接続しました');
  await expect
    .poll(
      async () => {
        await page.reload();
        return search.locator('[data-state]').getAttribute('data-state');
      },
      { timeout: 30_000 },
    )
    .toBe('simulated');
  await expect(search.locator('[data-state]')).toHaveText('模擬データ（実績ではありません）');
  await expect(search).toContainText(`sc-domain:${host}`);
  await expect(search.getByTestId('queries')).toContainText('リングライト R1');
  await snap(page, 'insights', { mobile: true, fullPage: true });

  // 改善案は根拠（値・取得元）と期間を示す。書き換えた文面を下書きに適用する
  const proposal = page.locator('[data-testid="proposal"][data-kind="search_ctr"]');
  await expect(proposal).toContainText('模擬データに基づく案');
  const period = (await page.getByTestId('period').textContent())!.match(
    /(\d{4}-\d{2}-\d{2})〜(\d{4}-\d{2}-\d{2})/,
  )!;
  await expect(proposal.locator('caption')).toHaveText(`根拠（${period[1]}〜${period[2]}）`);
  await expect(proposal.locator('table')).toContainText('Google Search Console（模擬）');
  await expect(proposal).toContainText('期待する行動：');
  await snap(proposal, 'insights-proposal');
  const newTitle = 'リングライト R1｜配信・撮影向けの調光LEDライト';
  await proposal.getByLabel(/ページのタイトル.*の新しい文面/).fill(newTitle);
  await proposal.getByRole('button', { name: '下書きに適用' }).click();
  await expectNotice(page, '下書きに反映しました');
  if (isMobile()) await expectNoHorizontalOverflow(page);

  // 下書きの版の履歴に「改善案」として残り、公開するまで公開ページは変わらない
  await page.goto(s.studio);
  await new Studio(page).open('履歴');
  await expect(page.getByLabel('版の履歴').locator('li').first()).toContainText('改善案');
  const draft = await s.site.draft();
  const product = (draft.document.pages as unknown as SitePage[]).find((p) => p.slug === 'r1')!;
  expect(product.seo?.title).toBe(newTitle);

  // 接続を外すと未接続に戻り、取り込んだデータも消える
  await page.goto(`${s.studio}/insights`);
  await search.getByRole('button', { name: '接続を外す' }).click();
  await page
    .getByRole('dialog', { name: '検索データの接続を外しますか？' })
    .getByRole('button', { name: '接続を外す' })
    .click();
  await expectNotice(page, '検索データの接続を外しました');
  await expect(search.locator('[data-state]')).toHaveAttribute('data-state', 'not_connected');
});
