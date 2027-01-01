import { expect, test, type Page } from '@playwright/test';
import {
  apiSignUp,
  expectNoHorizontalOverflow,
  expectUsable,
  ownAddress,
  PASSWORD,
  SiteApi,
  snap,
  uniqueEmail,
  verifyEmail,
  withE2eDb,
} from './helpers';
import { Studio } from './studio';

// A site begins with a request in words (T-183): on the front page, in the list of sites, and in the studio without an
// account. The AI builds it in the studio, under the eyes of the person who asked. The inference is simulated.

test.use(ownAddress(46, 47));

const ASK = 'どんなサイトを作りますか';
const BRIEF =
  '店舗やオフィス向けのリング型LED照明「リングライト R1」を紹介し、資料請求につなげたい。';
const chat = (page: Page) => page.getByRole('region', { name: 'AIに依頼' });
const field = (page: Page) => page.getByLabel(ASK, { exact: true });
const make = (page: Page) => page.getByRole('button', { name: 'サイトを作る', exact: true });
const siteOf = (page: Page) => page.url().match(/\/sites\/([0-9a-f-]{36})$/)![1]!;

/** The site has come into being, and it is the one that was saved. */
async function expectMade(page: Page, api: SiteApi) {
  await expect(chat(page).getByTestId('ai-status')).toHaveText('完了', { timeout: 30_000 });
  await expect(chat(page).getByTestId('ai-instruction')).toContainText('リングライト R1');
  const { document, revision } = await api.draft();
  expect(document.pages.length).toBeGreaterThanOrEqual(3);
  const { scene } = document.pages[0] as { scene?: { objects?: unknown[] } };
  expect(scene?.objects?.length).toBeGreaterThan(0);
  const studio = new Studio(page);
  await studio.revision(revision.number);
  await expect(studio.preview.locator('.site-hero')).toBeVisible();
}

test('from the front page to a finished site: the request comes along through sign-up and the confirmed address', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto('/ja');
  await expect(page.locator('h1').first()).toContainText('言葉でつくる');
  await expect(make(page)).toBeDisabled();
  await expectNoHorizontalOverflow(page);
  await expectUsable(page, field(page));
  await field(page).fill(BRIEF);
  await expectUsable(page, make(page));
  await snap(page, 'brief-front-page', { mobile: true });
  // Enter sends, as in a chat
  await field(page).press('Enter');

  await page.waitForURL(/\/signup\?next=/);
  await expect(page.getByText('書いていただいた内容でサイトを作り始めます')).toBeVisible();
  const email = uniqueEmail('brief');
  await page.getByLabel('お名前').fill('照明 花子');
  await page.getByLabel('会社・団体名').fill('リング照明');
  await page.getByLabel('メールアドレス').fill(email);
  await page.getByLabel(/^パスワード/).fill(PASSWORD);
  await page.getByRole('button', { name: 'アカウントを作成' }).click();

  await page.waitForURL(/\/sites\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const org = page.url().match(/\/app\/([^/]+)\//)![1]!;
  await new Studio(page).open('AI');
  await expect(chat(page)).toContainText(BRIEF);
  await expect(chat(page)).toContainText('メールアドレスを確認すると、すぐに作り始めます');
  await expect(chat(page).getByTestId('ai-admission')).toHaveAttribute(
    'data-state',
    'email_unverified',
  );
  await snap(page, 'brief-waiting', { mobile: true });

  // The mail is opened elsewhere. Here it begins by itself, once
  await verifyEmail(page.request, email);
  const orgId = await withE2eDb(
    async (c) => (await c.query('select id from organizations where slug = $1', [org])).rows[0].id,
  );
  const api = new SiteApi(page.request, orgId as string, siteOf(page));
  await expectMade(page, api);
  await snap(page, 'brief-made', { mobile: true });
  await page.reload();
  await new Studio(page).open('AI');
  await expect(
    chat(page).getByRole('list', { name: '最近のAIへの依頼' }).locator(':scope > li'),
  ).toHaveCount(1);
});

test('in the workspace: the first site and every later one begin in the same field', async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { org } = await apiSignUp(request, 'ことばの会社');
  await page.context().addCookies((await request.storageState()).cookies);
  await page.goto(`/app/${org.slug}`);
  await expect(page.getByRole('heading', { name: ASK, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: '見本から始める' })).toBeVisible();
  await page.getByRole('button', { name: '製品の紹介', exact: true }).click();
  await expect(field(page)).not.toHaveValue('');
  await expectNoHorizontalOverflow(page);
  await snap(page, 'brief-first-site', { mobile: true });
  await field(page).fill(`${BRIEF} [[sim:slow]]`);
  await make(page).click();
  await page.waitForURL(/\/sites\/[0-9a-f-]{36}$/);
  await new Studio(page).open('AI');

  // It grows on the page, and nobody can change it meanwhile
  await expect(page.getByTestId('growing-band')).toBeVisible({ timeout: 20_000 });
  // What is written meanwhile is about this site, also where the site takes a moment to arrive
  const next = '見出しを短くして';
  await chat(page).getByRole('textbox').fill(next);
  const saved = /\/api\/v1\/.*\/sites\/[0-9a-f-]{36}$/;
  await page.route(saved, async (route) => {
    await new Promise((ok) => setTimeout(ok, 1500));
    await route.fallback();
  });
  const asked = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/ai/runs'));
  await chat(page).getByRole('button', { name: 'AIに依頼' }).click({ timeout: 30_000 });
  expect((await asked).postDataJSON()).toMatchObject({ kind: 'edit', instruction: next });
  await page.unroute(saved);
  await expect(page.getByTestId('growing-band')).toHaveCount(0);
  const first = chat(page).locator('.vx-turn').first();
  await expect(first).toHaveAttribute('data-status', 'succeeded');
  const api = new SiteApi(page.request, org.id, siteOf(page));
  const { document } = await api.draft();
  expect(document.pages.length).toBeGreaterThanOrEqual(3);

  // Another thing in the 3D, by words alone. Nothing else of the site moves
  await expect(chat(page).getByTestId('ai-status')).not.toHaveText(/待機|実行/, {
    timeout: 30_000,
  });
  const before = (await api.draft()).document;
  await chat(page).getByRole('textbox').fill('3Dをケーキに変えて');
  await chat(page).getByRole('button', { name: 'AIに依頼' }).click();
  const turn = chat(page).locator('.vx-turn').last();
  await expect(turn).toContainText('3Dをケーキに変えて');
  await expect(turn).toHaveAttribute('data-status', 'succeeded', { timeout: 30_000 });
  const after = (await api.draft()).document;
  const cake = (d: typeof after) => JSON.stringify(d.pages[0]).includes('"下の段"');
  expect([cake(before), cake(after)]).toEqual([false, true]);
  expect(after.pages.map((p) => p.sections)).toEqual(before.pages.map((p) => p.sections));
  await snap(page, 'brief-another-thing', { mobile: true });

  // The next one, beside the site that is there now
  await page.goto(`/app/${org.slug}`);
  await expect(field(page)).toHaveValue('');
  await expect(page.getByRole('heading', { name: ASK })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await snap(page, 'brief-next-site', { mobile: true });
});

test('in the studio without an account: the request is kept, and the account begins with it', async ({
  page,
}) => {
  await page.goto('/try');
  const studio = new Studio(page);
  await studio.ready();
  await studio.open('AI');
  const panel = chat(page);
  await panel.getByLabel('対象', { exact: true }).selectOption('new');
  await panel.getByRole('textbox').fill(BRIEF);
  await panel.getByRole('button', { name: 'AIに依頼' }).click();
  const offer = page.getByRole('dialog');
  await expect(offer).toContainText('書いた依頼はそのまま残り');
  await offer.getByRole('link', { name: '新規登録' }).click();
  await page.waitForURL(/\/signup\?next=%2Fapp%3Fbrief%3D1/);
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('voxigon.brief') ?? '{}').text),
  ).toBe(BRIEF);
});
