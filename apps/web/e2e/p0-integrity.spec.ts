import { expect, test, type APIRequestContext, type Cookie } from '@playwright/test';
import { apiSignUp, fetchSite, SiteApi, snap } from './helpers';
import { Studio } from './studio';

// P0（技術的な完全性）の回帰：画面を通さない API の直接の呼び出しと、通常の画面の操作の両方で確かめる。
// AI はワーカーの模擬AI（開発用）。訳の品質の証跡にはしない。

const rid = () => `req_${Date.now()}${Math.random().toString(36).slice(2, 8)}`;
const BRIEF_JA =
  '店舗・オフィス向けのLED照明メーカー「ヒカリ照明」です。主力製品のリングライト R1（直径45cm、調光・調色対応）を紹介し、設備担当者からの資料請求につなげたい。';

type Doc = {
  pages: {
    id: string;
    slug: string;
    sections: { id: string; type: string; props: Record<string, unknown> }[];
  }[];
  translations?: Record<string, Record<string, { v: unknown; s: string; h: string }>>;
};

async function waitRun(request: APIRequestContext, base: string, runId: string) {
  await expect
    .poll(async () => (await (await request.get(`${base}/ai/runs/${runId}`)).json()).run.status, {
      timeout: 30_000,
    })
    .toBe('succeeded');
}

/** 日本語の既存サイト（模擬AIの初稿）に韓国語版を足し、AI の訳をすべて確認済みにする */
async function bilingualSite(request: APIRequestContext, orgId: string) {
  const site = await SiteApi.create(request, orgId, 'ヒカリ照明 製品サイト');
  const base = `/api/v1/orgs/${orgId}/sites/${site.siteId}`;
  let res = await request.post(`${base}/ai/runs`, {
    data: { kind: 'draft', instruction: BRIEF_JA, requestId: rid(), baseRevisionId: site.head },
  });
  await waitRun(request, base, (await res.json()).run.id);
  await site.draft();
  await site.edit([{ op: 'update_meta', changes: { languages: [{ lang: 'ko', publish: true }] } }]);
  res = await request.post(`${base}/ai/runs`, {
    data: { kind: 'translate', contentLocale: 'ko', requestId: rid(), baseRevisionId: site.head },
  });
  await waitRun(request, base, (await res.json()).run.id);
  const doc = (await site.draft()).document as unknown as Doc;
  const ko = doc.translations?.ko ?? {};
  await site.edit([
    {
      op: 'set_translations',
      lang: 'ko',
      entries: Object.fromEntries(Object.entries(ko).map(([k, e]) => [k, { ...e, s: 'approved' }])),
    },
  ]);
  return site;
}

async function publish(request: APIRequestContext, site: SiteApi) {
  const base = `/api/v1/orgs/${site.orgId}/sites/${site.siteId}/publications`;
  await site.draft();
  const res = await request.post(base, { data: { requestId: rid(), revisionId: site.head } });
  expect(res.status(), await res.text()).toBe(202);
  const id = (await res.json()).publication.id as string;
  await expect
    .poll(async () => (await (await request.get(`${base}/${id}`)).json()).publication.status, {
      timeout: 30_000,
    })
    .toBe('succeeded');
  const d = (await site.draft()) as unknown as { site: { subdomain: string } };
  const port = new URL(test.info().project.use.baseURL!).port;
  return `http://${d.site.subdomain}.sites.localhost:${port}`;
}

test.describe('API の直接の呼び出し（P0-01・P0-06・P0-08）', () => {
  test.skip(() => test.info().project.name !== 'desktop', '画面の幅によらない（PC だけで通す）');

  test('訳の書き込みの検証・プロトタイプの名前・組織をまたぐ書き込み・組織の作成の回数', async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(90_000);
    const baseURL = testInfo.project.use.baseURL!;
    const a = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.71' },
    });
    const b = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.72' },
    });
    try {
      const orgA = (await apiSignUp(a, 'P0 の検証 A')).org;
      const orgB = (await apiSignUp(b, 'P0 の検証 B')).org;
      const site = await SiteApi.create(a, orgA.id, 'P0 の検証サイト');
      await site.edit([
        { op: 'update_meta', changes: { languages: [{ lang: 'ko', publish: false }] } },
      ]);
      const doc = (await site.draft()).document as unknown as Doc;
      const page = doc.pages.find((p) => p.sections.length) ?? doc.pages[0]!;
      const sec = page.sections[0]!;
      const url = `/api/v1/orgs/${orgA.id}/sites/${site.siteId}/edits`;
      const put = (key: string, v: unknown, lang = 'ko') =>
        a.post(url, {
          data: {
            baseRevisionId: site.head,
            ops: [
              { op: 'set_translations', lang, entries: { [key]: { v, s: 'approved', h: 'x' } } },
            ],
          },
        });
      for (const [key, v, lang, status] of [
        [`page:${page.id}.slug`, 'evil', 'ko', 400],
        [`section:${sec.id}.type`, 'hero', 'ko', 400],
        ['section:sec_nope000001.props.heading', 'x', 'ko', 409],
        [`section:${sec.id}.props.__proto__.x`, 'x', 'ko', 400],
        [`page:${page.id}.title`, 123, 'ko', 400],
        [`page:${page.id}.title`, 'Home', 'en', 400],
      ] as const) {
        const res = await put(key, v, lang);
        expect([key, res.status()]).toEqual([key, status]);
      }
      // own property の __proto__ を含む本文は、どの API でも 400
      const raw = await a.post(url, {
        headers: { 'content-type': 'application/json' },
        data: `{"baseRevisionId":"${site.head}","ops":[{"op":"update_meta","changes":{"__proto__":{"name":"x"}}}]}`,
      });
      expect(raw.status()).toBe(400);
      // 版は増えていない
      expect((await site.draft()).revision.id).toBe(site.head);

      // 他の組織の利用者は、正しい訳でも書き込めない（サイトが見えない）
      const cross = await b.post(url, {
        data: {
          baseRevisionId: site.head,
          ops: [
            {
              op: 'set_translations',
              lang: 'ko',
              entries: { [`page:${page.id}.title`]: { v: '침입', s: 'approved', h: 'x' } },
            },
          ],
        },
      });
      expect([403, 404]).toContain(cross.status());
      const crossOwnOrgUrl = await b.post(`/api/v1/orgs/${orgB.id}/sites/${site.siteId}/edits`, {
        data: { baseRevisionId: site.head, ops: [{ op: 'update_meta', changes: { name: 'x' } }] },
      });
      expect(crossOwnOrgUrl.status()).toBe(404);

      // 組織の作成は1人1日5回まで（全体の AI の枠を使い切らせない）
      const created: number[] = [];
      for (let i = 0; i < 6; i++)
        created.push(
          (await a.post('/api/v1/orgs', { data: { name: `追加の組織 ${i}` } })).status(),
        );
      expect(created).toEqual([200, 200, 200, 200, 200, 429]);
    } finally {
      await a.dispose();
      await b.dispose();
    }
  });
});

test.describe
  .serial('承認後の原文の変更と公開（P0-02）・言語ごとの転送と内部ヘッダー（P0-03・P0-07）', () => {
  let cookies: Cookie[] = [];
  let org: { id: string; slug: string };
  let site: SiteApi;
  let api: APIRequestContext | undefined;
  let publicBase = '';

  test.beforeAll(async ({ playwright }, testInfo) => {
    const request = await playwright.request.newContext({
      baseURL: testInfo.project.use.baseURL!,
      extraHTTPHeaders: {
        'x-forwarded-for': testInfo.project.name === 'desktop' ? '203.0.113.73' : '203.0.113.74',
      },
    });
    org = (await apiSignUp(request, 'P0 の承認と転送')).org;
    cookies = (await request.storageState()).cookies;
    site = await bilingualSite(request, org.id);
    publicBase = await publish(request, site);
    api = request;
  });
  test.afterAll(async () => {
    await api?.dispose();
  });

  test('日本語の原文を変えると韓国語の訳は「更新の候補」になり、確認し直すまで公開できない', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.context().addCookies(cookies);
    const doc = (await site.draft()).document as unknown as Doc;
    const home = doc.pages.find((p) => p.slug === '')!;
    const hero = home.sections.find((s) => s.type === 'hero')!;
    const key = `section:${hero.id}.props.heading`;
    await site.edit([
      {
        op: 'update_section',
        pageId: home.id,
        sectionId: hero.id,
        changes: { props: { heading: '承認の後に変えた日本語の見出し' } },
      },
    ]);
    // 公開前の確認（API）：誤り
    const check = await (
      await page.request.get(`/api/v1/orgs/${org.id}/sites/${site.siteId}/publish-check`)
    ).json();
    expect(check.canPublish).toBe(false);
    expect(check.checks.map((c: { code: string }) => c.code)).toContain('translation_stale');

    // 公開の画面：理由を示し、公開のボタンは押せない
    await page.goto(`/app/${org.slug}/sites/${site.siteId}/publish`);
    await expect(page.getByText(/訳した後に原文が変わりました/)).toBeVisible();
    await expect(page.getByRole('button', { name: '公開する', exact: true })).toBeDisabled();
    await snap(page, 'p0-stale-publish-blocked', { mobile: true });

    // 制作スタジオの言語：更新の候補の項目を「この訳のまま確認済みにする」
    const studio = new Studio(page);
    await page.goto(`/app/${org.slug}/sites/${site.siteId}`);
    await studio.openRight('言語');
    await page.locator('li[data-lang="ko"] button.vx-row').click();
    const item = page.locator(`li.vx-tritem[data-key="${key}"]`);
    await expect(item).toHaveAttribute('data-state', 'stale');
    await expect(item).toContainText('承認の後に変えた日本語の見出し');
    await snap(page, 'p0-stale-item', { mobile: true });
    await item.getByRole('button', { name: 'この訳のまま確認済みにする' }).click();
    await expect(studio.saveState).toHaveAttribute('data-state', 'saved');
    await expect(page.locator(`li.vx-tritem[data-key="${key}"]`)).toHaveCount(0);
    await expect
      .poll(async () => {
        const c = await (
          await page.request.get(`/api/v1/orgs/${org.id}/sites/${site.siteId}/publish-check`)
        ).json();
        return c.canPublish;
      })
      .toBe(true);
    const after = (await site.draft()).document as unknown as Doc;
    expect(after.translations!.ko![key]!.s).toBe('approved');
  });

  test('URL を変えて公開すると、/ko/旧URL は /ko/新URL へ。応答に内部の経路を出さない', async () => {
    test.skip(test.info().project.name !== 'desktop', '配信は画面の幅によらない');
    const doc = (await site.draft()).document as unknown as Doc;
    const product = doc.pages.find((p) => p.slug && p.slug !== '')!;
    const oldSlug = product.slug;
    const before = await fetchSite(`${publicBase}/ko/${oldSlug}`);
    expect(before.status).toBe(200);
    expect(before.headers['x-middleware-rewrite']).toBeUndefined();
    await site.edit([
      { op: 'update_page', pageId: product.id, changes: { slug: `${oldSlug}-new` } },
    ]);
    await publish(api!, site);
    const ko = await fetchSite(`${publicBase}/ko/${oldSlug}?utm_source=p0`);
    expect(ko.status).toBe(301);
    expect(ko.headers.location).toBe(`${publicBase}/ko/${oldSlug}-new?utm_source=p0`);
    expect(ko.headers['x-middleware-rewrite']).toBeUndefined();
    const ja = await fetchSite(`${publicBase}/${oldSlug}`);
    expect(ja.headers.location).toBe(`${publicBase}/${oldSlug}-new`);
    for (const path of ['/', '/ko', '/no-such-page', '/sitemap.xml'])
      expect(
        (await fetchSite(`${publicBase}${path}`)).headers['x-middleware-rewrite'],
      ).toBeUndefined();
  });
});
