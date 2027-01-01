import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Cookie,
  type Page,
} from '@playwright/test';
import { UI_LOCALE_COOKIE } from '../src/i18n/locales';
import {
  apiSignUp,
  verifyEmailUrl,
  expectNoHorizontalOverflow,
  fetchSite,
  PASSWORD,
  SiteApi,
  uniqueEmail,
} from './helpers';
import { Studio } from './studio';

// 管理画面の表示言語（日本語・English・한국어）と、顧客サイトの言語（既定の言語＋翻訳版）を分けて扱う。
// 6-A の操作を通常の画面で通す。AI はワーカーの模擬AI（訳は辞書で作る開発用。訳の品質の証跡にはしない）。

const KANA = /[぀-ヿ]/;
const HANGUL = /[가-힯]/;
/** 辞書にないキー（「studio.bar.undo」のような表示） */
const MISSING_KEY =
  /\b(common|auth|nav|errors|errorPage|sites|studio|canvas|panels|inspector|editor|publish|org|content|extend)\.[a-z][A-Za-z0-9_]*\.[A-Za-z0-9_.]+\b/;

const BRIEF_JA =
  '店舗・オフィス向けのLED照明メーカー「ヒカリ照明」です。主力製品のリングライト R1（直径45cm、調光・調色対応）を紹介し、設備担当者からの資料請求につなげたい。';

const rid = () => `req_${Date.now()}${Math.random().toString(36).slice(2, 8)}`;

async function waitRun(request: APIRequestContext, base: string, runId: string) {
  await expect
    .poll(async () => (await (await request.get(`${base}/ai/runs/${runId}`)).json()).run.status, {
      timeout: 30_000,
    })
    .toBe('succeeded');
}

/** 日本語の既存サイト（模擬AIの初稿） */
async function japaneseSite(request: APIRequestContext, orgId: string, name: string) {
  const site = await SiteApi.create(request, orgId, name);
  const base = `/api/v1/orgs/${orgId}/sites/${site.siteId}`;
  const res = await request.post(`${base}/ai/runs`, {
    data: { kind: 'draft', instruction: BRIEF_JA, requestId: rid(), baseRevisionId: site.head },
  });
  expect([200, 202], await res.text()).toContain(res.status());
  await waitRun(request, base, (await res.json()).run.id);
  await site.draft();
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

/** 管理画面の文字（キャンバス・サイトの縮小表示・利用者が入れた名前を除く） */
async function chromeText(page: Page) {
  return page.evaluate(() => {
    const clone = document.body.cloneNode(true) as HTMLElement;
    clone
      .querySelectorAll(
        '[data-testid="preview"], .vx-sitethumb, script, style, [data-user-content], .vx-sitecard h2, option',
      )
      .forEach((n) => n.remove());
    return clone.innerText;
  });
}

async function uiContext(browser: Browser, locale: string, cookies: Cookie[] = []) {
  const ctx = await browser.newContext({
    locale,
    viewport: test.info().project.use.viewport ?? undefined,
    extraHTTPHeaders: { 'x-forwarded-for': `198.51.100.${1 + Math.floor(Math.random() * 250)}` },
  });
  if (cookies.length) await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  page.on('dialog', (d) => void d.accept());
  return { ctx, page };
}

test('韓国語の管理画面で、英語だけのサイトを新規に作る（説明は韓国語、サイトは英語）', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { ctx, page } = await uiContext(browser, 'ko-KR');
  try {
    // ブラウザの言語（韓国語）で管理画面が始まる
    await page.goto('/signup');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
    await page.getByLabel('이름').fill('Kim Test');
    await page.getByLabel('회사·단체명').fill('Hikari Korea');
    const email = uniqueEmail('ko');
    await page.getByLabel('이메일').fill(email);
    await page.getByLabel('비밀번호(10자 이상)').fill(PASSWORD);
    await page.getByRole('button', { name: '계정 만들기' }).click();
    await page.waitForURL(/\/app\/[^/]+$/);
    // D-13：AI を使う前に、確認メールのリンクを開く（無料の組織の AI は本人の無料の枠から引く）
    const appUrl = page.url();
    await page.goto(await verifyEmailUrl(email));
    await expect(page.locator('.adm-alert--ok')).toBeVisible();
    await page.goto(appUrl);
    await expect(
      page.getByRole('heading', { name: '어떤 사이트를 만들까요?', level: 1 }),
    ).toBeVisible();

    // 英語のサイトを作る（サイトの言語は管理画面の言語と別に選ぶ）
    await page.getByRole('button', { name: '빈 페이지 템플릿 열기' }).click();
    const start = page.getByRole('dialog', { name: '빈 페이지', exact: true });
    await start.getByLabel('사이트 이름').fill('Hikari Lighting');
    await start.getByLabel('사이트 언어').selectOption('en');
    await start.getByRole('button', { name: '사이트 만들기' }).click();
    await page.waitForURL(/\/sites\/[^/]+$/);
    const studio = new Studio(page);
    await expect(studio.preview).toBeVisible();
    // サイトの言語は英語だけ（言語が1つのサイトには、言語の切り替えを出さない）
    await studio.ready();
    await page.locator('.vx-rail').getByRole('button', { name: '언어', exact: true }).click();
    const languages = page.getByRole('complementary', { name: '언어', exact: true });
    await expect(languages.locator('li[data-lang]')).toHaveCount(1);
    await expect(languages.locator('li[data-lang="en"]')).toContainText('English');
    await expect(languages.locator('li[data-lang="en"]')).toContainText('기본 언어');
    await expect(page.getByTestId('edit-lang')).toHaveCount(0);

    // AI の初稿：依頼は韓国語の画面から。サイトの文章は英語
    await studio.open('AI');
    const panel = page.getByRole('region', { name: 'AI에 요청' });
    await panel.getByLabel('대상', { exact: true }).selectOption('new');
    await panel
      .getByLabel('누구에게 무엇을 전하고 어떤 행동을 기대하는지')
      .fill(
        'LED lighting maker Hikari Lighting. Introduce the Ring Light R1 (45 cm, dimmable) to facility managers and get brochure requests.',
      );
    await panel.getByRole('button', { name: 'AI에 요청' }).click();
    await expect(panel.getByTestId('ai-status')).toHaveText('완료', { timeout: 30_000 });
    const h1 = (await studio.preview.locator('h1').first().innerText()).trim();
    expect(h1).toMatch(/[A-Za-z]/);
    expect(h1).not.toMatch(KANA);
    expect(h1).not.toMatch(HANGUL);
    const siteText = await studio.preview.innerText();
    expect(siteText).not.toMatch(KANA);
    expect(siteText).not.toMatch(HANGUL);
    // 画面の説明は韓国語（日本語の混入・辞書にないキーがない）
    const ui = await chromeText(page);
    expect(ui).toMatch(HANGUL);
    expect(ui, ui.match(KANA)?.input?.slice(0, 200)).not.toMatch(KANA);
    expect(ui).not.toMatch(MISSING_KEY);
    if (studio.narrow) await expectNoHorizontalOverflow(page);
  } finally {
    await ctx.close();
  }
});

test.describe.serial('既存の日本語サイトに韓国語版・英語版を足す', () => {
  test.skip(
    () => test.info().project.name !== 'desktop',
    '多言語の流れはPCで通す（幅390pxは画面の確認で見る）',
  );
  let cookies: Cookie[] = [];
  let org: { id: string; slug: string };
  let site: SiteApi;
  let publicBase = '';
  let api: APIRequestContext | undefined;

  test.beforeAll(async ({ playwright }, testInfo) => {
    const request = await playwright.request.newContext({
      baseURL: testInfo.project.use.baseURL!,
      extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.51' },
    });
    org = (await apiSignUp(request, '多言語の確認')).org;
    cookies = (await request.storageState()).cookies;
    site = await japaneseSite(request, org.id, 'ヒカリ照明 製品サイト');
    publicBase = await publish(request, site);
    api = request;
  });
  test.afterAll(async () => {
    await api?.dispose();
  });

  test('韓国語版を追加し、日本語の指示で韓国語の見出しだけを短くする。日本語版・3D・公開版は変わらない', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.context().addCookies(cookies);
    page.on('dialog', (d) => void d.accept());
    const before = (await site.draft()).document as unknown as {
      pages: { sections: { props: Record<string, unknown> }[]; scene?: unknown }[];
    };
    const publicBefore = (await fetchSite(`${publicBase}/`)).text;
    const studio = new Studio(page);
    await page.goto(`/app/${org.slug}/sites/${site.siteId}`);

    await studio.open('言語');
    await page.getByRole('button', { name: '言語を追加' }).click();
    await page.getByRole('menuitem', { name: '한국어' }).click();
    await expect(page.getByTestId('translation-banner')).toBeVisible();
    await expect(page.getByTestId('edit-lang')).toHaveValue('ko');
    await page.getByRole('button', { name: /AIで訳を作る/ }).click();
    await expect(page.getByTestId('translate-status')).toContainText('訳（下書き）を作成', {
      timeout: 30_000,
    });
    await expect(page.getByTestId('lang-ko-summary')).toContainText('AIの下書き');
    await page.getByRole('button', { name: /下書きをすべて確認済みにする/ }).click();
    await expect(page.getByTestId('lang-ko-summary')).toContainText(/確認済み(\d+)／\1/);

    // 韓国語の見出しを長くしてから、日本語の指示で短くする
    const h1 = studio.preview.locator('h1').first();
    await expect(h1).toHaveText(HANGUL);
    await h1.dblclick();
    await expect(page.getByTestId('inline-editor')).toHaveAttribute('lang', 'ko');
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('히카리 조명의 매장과 사무실을 위한 LED 조명 라인업');
    await page.keyboard.press('Enter');
    await expect(studio.saveState).toHaveAttribute('data-state', 'saved');
    await h1.click();
    await page.getByTestId('toolbar-ai').click();
    const part = page.getByTestId('part-ai');
    await part.getByLabel('依頼内容').fill('韓国語版の見出しだけ短くして');
    await part.getByRole('button', { name: 'AIに依頼' }).click();
    await expect(part.getByTestId('part-ai-apply')).toBeVisible({ timeout: 30_000 });
    // 説明（要約）は日本語、提案の文章は韓国語
    await expect(part.getByTestId('part-ai-diff')).toContainText(HANGUL);
    await part.getByTestId('part-ai-apply').click();
    await expect(part.getByTestId('part-ai-status')).toHaveText('適用しました');
    await expect(h1).toHaveText('히카리 조명의 매장과 사무실을 위한');

    // 日本語版の本文・3D は変わらない（変わったのは韓国語の訳だけ）
    const after = (await site.draft()).document as unknown as typeof before & {
      translations?: Record<string, Record<string, { v: unknown; s: string }>>;
    };
    expect(after.pages.map((p) => p.sections.map((s) => s.props))).toEqual(
      before.pages.map((p) => p.sections.map((s) => s.props)),
    );
    expect(after.pages.map((p) => p.scene)).toEqual(before.pages.map((p) => p.scene));
    const ko = Object.values(after.translations?.ko ?? {}).map((e) => e.v);
    expect(ko).toContain('히카리 조명의 매장과 사무실을 위한');
    // 公開版は変わらない（公開するまで）
    expect((await fetchSite(`${publicBase}/`)).text).toBe(publicBefore);

    // 3D の変更の範囲は「全言語に反映／この言語のみ」を編集の前に示す
    const form = await studio.sceneForm();
    const scope = page.getByTestId('scene-scope');
    await expect(scope.getByRole('radio', { name: '全言語に反映' })).toBeChecked();
    // Only what can differ is there to change, and only this language changes
    const place = form.getByRole('combobox', { name: /での置き方$/ });
    await expect(place).toBeVisible();
    await scope.getByRole('radio', { name: /この言語のみ/ }).click();
    await expect(place).toHaveCount(0);
    await form.getByRole('radio', { name: '暗室' }).click();
    await expect(scope.getByText('この言語だけの設定があります')).toBeVisible();
    await expect(studio.saveState).toHaveAttribute('data-state', 'saved');
    type Lit = { pages: { scene: { lighting: { preset: string } } }[] };
    const lit = async () => {
      const doc = (await site.draft()).document as unknown as Lit & {
        translations: { ko: Record<string, { v: unknown }> };
      };
      const key = Object.keys(doc.translations.ko).find((k) => k.endsWith('.lighting.preset'));
      return [doc.pages[0]!.scene.lighting.preset, key && doc.translations.ko[key]!.v];
    };
    const shared = (before.pages[0] as unknown as Lit['pages'][number]).scene.lighting.preset;
    await expect.poll(lit).toEqual([shared, 'noir']);
    await scope.getByRole('button', { name: '全言語と同じに戻す' }).click();
    await expect(scope.getByText('この言語だけの設定があります')).toHaveCount(0);
    await expect.poll(lit).toEqual([shared, undefined]);
  });

  test('韓国語の入力（IME）：変換中は確定・自動保存しない。確定 → 保存 → 取り消し → 再読込', async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'Only Chromium lets a test compose letters');
    test.setTimeout(90_000);
    await page.context().addCookies(cookies);
    const studio = new Studio(page);
    await page.goto(`/app/${org.slug}/sites/${site.siteId}`);
    await studio.ready();
    await page.getByTestId('edit-lang').selectOption('ko');
    await expect(page.getByTestId('translation-banner')).toBeVisible();
    // 1行の項目（見出し）：ふだんは Enter で確定するので、変換中の Enter で確定しないことを確かめられる
    const sub = studio.preview.locator('h1[data-vx-path="props.heading"]').first();
    const original = (await sub.innerText()).trim();
    const start = (await site.draft()).revision.number;

    await sub.dblclick();
    const editor = page.getByTestId('inline-editor');
    await expect(editor).toBeFocused();
    await page.keyboard.press('ControlOrMeta+A');
    const cdp = await page.context().newCDPSession(page);
    // 変換中（「한국」を入力中）
    await cdp.send('Input.imeSetComposition', { text: '한국', selectionStart: 2, selectionEnd: 2 });
    // 変換中の Enter は確定にしない（編集欄は開いたまま）
    await page.keyboard.press('Enter');
    await expect(editor).toBeVisible();
    // 変換中は自動保存しない（3秒の自動保存を越えて待つ）
    await page.waitForTimeout(3_600);
    expect((await site.draft()).revision.number).toBe(start);
    // 変換を確定し、続けて入力 → Enter で保存
    await cdp.send('Input.insertText', { text: '한국' });
    await page.keyboard.type(' 매장용 조명');
    await page.keyboard.press('Enter');
    await expect(editor).toHaveCount(0);
    await expect(studio.saveState).toHaveAttribute('data-state', 'saved');
    await expect(sub).toHaveText('한국 매장용 조명');
    await expect.poll(async () => (await site.draft()).revision.number).toBe(start + 1);

    // 取り消し → 元の訳。再読込しても同じ
    await studio.undo();
    await expect(sub).toHaveText(original);
    await page.reload();
    await studio.ready();
    await page.getByTestId('edit-lang').selectOption('ko');
    await expect(sub).toHaveText(original);
  });

  test('日本語・韓国語だけ公開し、英語は下書き：URL・言語の切り替え・lang・hreflang・サイトマップ', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.context().addCookies(cookies);
    page.on('dialog', (d) => void d.accept());
    const studio = new Studio(page);
    await page.goto(`/app/${org.slug}/sites/${site.siteId}`);
    await studio.open('言語');
    // 英語版を足して訳を作る（公開しない）
    await page.getByRole('button', { name: '言語を追加' }).click();
    await page.getByRole('menuitem', { name: 'English' }).click();
    await expect(page.getByTestId('lang-en-summary')).toBeVisible();
    await page
      .locator('li[data-lang="en"]')
      .getByRole('button', { name: /AIで訳を作る/ })
      .click();
    await expect(page.getByTestId('lang-en-summary')).toContainText('AIの下書き', {
      timeout: 30_000,
    });
    // 韓国語だけ公開の対象にする
    await page.locator('li[data-lang="ko"]').getByLabel('この言語を公開する').check();
    await expect(page.getByTestId('lang-ko-publish')).toHaveText('公開する');
    await expect(page.getByTestId('lang-en-publish')).toHaveText('公開しない');
    await expect(studio.saveState).toHaveAttribute('data-state', 'saved');

    const origin = await publish(page.request, site);
    const ja = await fetchSite(`${origin}/`);
    const koRes = await fetchSite(`${origin}/ko`);
    const enRes = await fetchSite(`${origin}/en`);
    expect(ja.status).toBe(200);
    expect(koRes.status).toBe(200);
    expect(enRes.status).toBe(404);
    const jaHtml = ja.text;
    const koHtml = koRes.text;
    expect(jaHtml).toMatch(/<html[^>]* lang="ja"/);
    expect(koHtml).toMatch(/<html[^>]* lang="ko"/);
    for (const html of [jaHtml, koHtml]) {
      expect(html).toContain(`hreflang="ja" href="${origin}/"`);
      expect(html).toContain(`hreflang="ko" href="${origin}/ko"`);
      expect(html).toContain('hreflang="x-default"');
      expect(html).not.toContain('hreflang="en"');
      expect(html).not.toContain(`${origin}/en`);
    }
    expect(koHtml).toContain(`rel="canonical" href="${origin}/ko"`);
    const sitemap = (await fetchSite(`${origin}/sitemap.xml`)).text;
    expect(sitemap).toContain(`${origin}/ko`);
    expect(sitemap).not.toContain(`${origin}/en`);

    // 公開ページの言語の切り替え：同じページの別の言語へ。英語は出さない
    const v = await page.context().newPage();
    await v.goto(`${origin}/`);
    const langs = v.getByRole('navigation', { name: '言語' });
    await expect(langs.getByRole('link')).toHaveText(['日本語', '한국어']);
    await langs.getByRole('link', { name: '한국어' }).click();
    await expect(v).toHaveURL(`${origin}/ko`);
    await expect(v.locator('html')).toHaveAttribute('lang', 'ko');
    await expect(v.getByRole('heading', { level: 1 })).toHaveText(HANGUL);

    // 閲覧の集計への同意も、開いているページの言語で尋ねる
    const mode = await page.request.put(
      `/api/v1/orgs/${org.id}/sites/${site.siteId}/analytics-settings`,
      { data: { mode: 'consent_required' } },
    );
    expect(mode.status(), await mode.text()).toBe(200);
    const notice = v.getByRole('region', { name: '방문 집계 안내' });
    await expect(async () => {
      await v.reload();
      await expect(notice).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await notice.getByRole('button', { name: '거부', exact: true }).click();
    await expect(notice).toHaveCount(0);
    // Whoever changes their mind finds the question again in the footer
    const again = v.getByRole('button', { name: '방문 집계 설정' });
    await again.click();
    await expect(notice.getByRole('button', { name: '동의', exact: true })).toBeFocused();
    await notice.getByRole('button', { name: '동의', exact: true }).click();
    await expect(again).toBeFocused();
    await v.close();
  });
});

test('管理画面を3言語で開き、辞書にないキー・ほかの言語の混入・はみ出しがない', async ({
  browser,
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const request = await playwright.request.newContext({
    baseURL: testInfo.project.use.baseURL!,
    extraHTTPHeaders: {
      'x-forwarded-for': testInfo.project.name === 'desktop' ? '203.0.113.52' : '203.0.113.53',
    },
  });
  // 利用者が入れる名前は ASCII にする（混入の判定から外すため）
  const { org } = await apiSignUp(request, 'Acme Lighting', { displayName: 'Alex Kim' });
  // サイトの文章（ページ名など）は利用者の内容なので、判定から外れるよう英語のサイトにする
  const created = await request.post(`/api/v1/orgs/${org.id}/sites`, {
    data: { name: 'Acme Site', lang: 'en' },
  });
  expect(created.status()).toBe(200);
  const site = { siteId: (await created.json()).site.id as string };
  const cookies = (await request.storageState()).cookies;
  const screens: [string, string][] = [
    ['sites', `/app/${org.slug}`],
    ['new-site', `/app/${org.slug}/new`],
    ['studio', `/app/${org.slug}/sites/${site.siteId}`],
    ['publish', `/app/${org.slug}/sites/${site.siteId}/publish`],
    ['facts', `/app/${org.slug}/sites/${site.siteId}/facts`],
    ['forms', `/app/${org.slug}/sites/${site.siteId}/forms`],
    ['insights', `/app/${org.slug}/sites/${site.siteId}/insights`],
    ['site-extensions', `/app/${org.slug}/sites/${site.siteId}/extensions`],
    ['assets', `/app/${org.slug}/assets`],
    ['reviews', `/app/${org.slug}/reviews`],
    ['members', `/app/${org.slug}/members`],
    ['audit', `/app/${org.slug}/audit`],
    ['settings', `/app/${org.slug}/settings`],
    ['billing', `/app/${org.slug}/billing`],
    ['support', `/app/${org.slug}/support`],
    ['extensions', `/app/${org.slug}/extensions`],
    ['account', `/app/account`],
    ['two-factor', `/app/account/two-factor`],
  ];
  for (const locale of ['ja', 'en', 'ko'] as const) {
    const { ctx, page } = await uiContext(browser, locale, cookies);
    await ctx.addCookies([
      {
        name: 'vx_ui_locale',
        value: locale,
        url: testInfo.project.use.baseURL!,
      },
    ]);
    try {
      for (const [name, path] of screens) {
        await page.goto(path);
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await page.waitForLoadState('networkidle');
        const ui = await chromeText(page);
        expect(ui, `${locale} ${path}`).not.toMatch(MISSING_KEY);
        if (locale !== 'ja')
          expect(
            ui,
            `${locale} ${path}: ${ui.match(new RegExp(`.{0,30}${KANA.source}.{0,30}`))?.[0]}`,
          ).not.toMatch(KANA);
        if (locale === 'ko') expect(ui).toMatch(HANGUL);
        if (testInfo.project.name === 'mobile-390') await expectNoHorizontalOverflow(page);
        if (process.env.E2E_SHOTS)
          await page.screenshot({
            path: `${process.env.E2E_SHOTS}/i18n-${locale}-${name}${testInfo.project.name === 'mobile-390' ? '-390' : ''}.png`,
          });
      }
    } finally {
      await ctx.close();
    }
  }
  await request.dispose();
});

test('a page is in one language, also when the browser has forgotten which', async ({
  page,
  context,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'The width does not matter');
  const { org } = await apiSignUp(page.request, 'Acme Lighting', { displayName: 'Alex Kim' });
  const remembered = async () =>
    (await context.cookies()).find((c) => c.name === UI_LOCALE_COOKIE)?.value;
  expect(await remembered()).toBe('ja');
  // Chosen on another device, for example
  const chosen = await page.request.put('/api/v1/ui-locale', { data: { locale: 'ko' } });
  expect(chosen.status()).toBe(200);
  await context.clearCookies({ name: UI_LOCALE_COOKIE });
  await page.goto(`/app/${org.slug}/billing`);
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
  await expect(page).toHaveTitle(HANGUL);
  const ui = await chromeText(page);
  expect(ui).toMatch(HANGUL);
  expect(ui).not.toMatch(KANA);
  expect(await remembered()).toBeUndefined();
});
