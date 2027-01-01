import { expect, test, type APIRequestContext, type Cookie, type Page } from '@playwright/test';
import { apiSignUp, expectNoHorizontalOverflow, expectUsable, snap } from './helpers';
import { Studio } from './studio';

// M04 の実演：制作スタジオの「AIに依頼」から、文章だけで初稿を作り（R01）、
// 「製品だけ半分の速さで回して」で対象だけを変え、取り消す（R02）。壊れた出力・確認質問でも
// 下書きが壊れないことを確かめる（R03）。推論はワーカーの模擬AI（実推論の評価は D-05 の後）。

let fx: { cookies: Cookie[]; org: { id: string; slug: string } };

test.beforeAll(async ({ playwright }, testInfo) => {
  const request = await playwright.request.newContext({
    baseURL: testInfo.project.use.baseURL!,
    // 登録の回数制限（IPごと）を他の試験と分ける
    extraHTTPHeaders: {
      'x-forwarded-for': testInfo.project.name === 'desktop' ? '203.0.113.12' : '203.0.113.22',
    },
  });
  const { org } = await apiSignUp(request, `AI確認（${testInfo.project.name}）`);
  fx = { cookies: (await request.storageState()).cookies, org };
  await request.dispose();
});

interface Draft {
  revision: { id: string; number: number };
  document: {
    pages: {
      id: string;
      slug: string;
      kind: string;
      title: string;
      scene?: { motion: { rotateSpeed: number } };
    }[];
  };
}

async function setup(page: Page, name: string) {
  await page.context().addCookies(fx.cookies);
  const api = page.request;
  const res = await api.post(`/api/v1/orgs/${fx.org.id}/sites`, { data: { name } });
  expect(res.status()).toBe(200);
  const siteId = (await res.json()).site.id as string;
  const facts = `/api/v1/orgs/${fx.org.id}/sites/${siteId}/facts`;
  // 確認済みの価格と、未確認の導入実績（掲載してはいけない）
  const price = await api.post(facts, {
    data: {
      key: 'pricing.r1',
      category: 'pricing',
      label: '希望小売価格',
      value: '39,800円（税込）',
    },
  });
  await api.post(`${facts}/${(await price.json()).fact.id}/review`, {
    data: { status: 'verified' },
  });
  await api.post(facts, {
    data: { key: 'proof.customers', category: 'proof', label: '導入実績', value: '導入実績120社' },
  });
  await page.goto(`/app/${fx.org.slug}/sites/${siteId}`);
  // 作ったばかりのサイトは「AI」の欄が開いている（狭い画面では自分で開く）
  await new Studio(page).open('AI');
  return { siteId, draft: () => getDraft(api, siteId) };
}

async function getDraft(api: APIRequestContext, siteId: string): Promise<Draft> {
  const res = await api.get(`/api/v1/orgs/${fx.org.id}/sites/${siteId}`);
  return (await res.json()) as Draft;
}

/** AIに依頼し、結果の状態（完了・失敗・確認待ちなど）まで待つ */
async function ask(page: Page, text: string, kind: 'draft' | 'edit' = 'edit') {
  const panel = page.getByRole('region', { name: 'AIに依頼' });
  await panel.getByLabel('対象', { exact: true }).selectOption(kind === 'draft' ? 'new' : 'site');
  await panel
    .getByLabel(kind === 'draft' ? '誰に、何を伝え、どんな行動をしてほしいか' : '依頼内容')
    .fill(text);
  await panel.getByRole('button', { name: 'AIに依頼' }).click();
  await waitResult(panel, text);
  return panel;
}

/** 表示が今回の依頼に切り替わり（前の依頼の結果を読まない）、結果の状態になるまで待つ */
async function waitResult(panel: ReturnType<Page['getByRole']>, text: string) {
  await expect(panel.getByTestId('ai-instruction')).toContainText(text);
  await expect(panel.getByTestId('ai-status')).not.toHaveText(/順番待ち|作業中/, {
    timeout: 20_000,
  });
}

test('文章だけで初稿を作り、製品の回転だけを半分にして、取り消せる', async ({ page }) => {
  page.on('dialog', (d) => void d.accept());
  const { draft } = await setup(page, 'AIで作るサイト');
  const studio = new Studio(page);
  const start = await draft();
  expect(start.document.pages).toHaveLength(1);

  // 新しいサイトでは、新しく作る依頼が選ばれている
  const panel = page.getByRole('region', { name: 'AIに依頼' });
  await expect(panel.getByLabel('対象', { exact: true })).toHaveValue('new');
  await expect(panel.getByRole('heading', { name: 'どんなサイトを作りますか' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await expectUsable(page, panel.getByRole('button', { name: 'AIに依頼' }));

  await test.step('初稿：複数ページを作り、確認済みの価格だけを載せる', async () => {
    await ask(
      page,
      '店舗やオフィス向けのリング型LED照明「リングライト R1」を紹介し、資料請求につなげたい。設備担当者向け。',
      'draft',
    );
    await expect(panel.getByTestId('ai-status')).toHaveText('完了');
    await expect(panel.getByText('模擬AI（実推論ではありません）')).toBeVisible();
    // AIが保存した版を、画面にも取り込んでいる
    const d = await draft();
    expect(d.revision.number).toBeGreaterThan(start.revision.number);
    await studio.revision(d.revision.number);
    await studio.saved();
    await studio.open('構成');
    await expect(studio.pages.locator(':scope > li')).toHaveCount(d.document.pages.length);
    await studio.open('AI');
    expect(d.document.pages.length).toBeGreaterThanOrEqual(3);
    const text = JSON.stringify(d.document);
    expect(text).toContain('39,800円');
    expect(text).not.toContain('120社');
    await expect(page.getByTestId('preview')).toContainText('リングライト R1');
    await expectNoHorizontalOverflow(page);
  });

  const product = async () => (await draft()).document.pages.find((p) => p.kind === 'product')!;
  const home = async () => (await draft()).document.pages.find((p) => p.slug === '')!;
  const speed = (await product()).scene!.motion.rotateSpeed;
  const homeSpeed = (await home()).scene?.motion.rotateSpeed;

  await test.step('部分修正：「製品だけ半分の速さで回して」は製品ページの回転だけを変える', async () => {
    const before = await draft();
    await ask(page, '製品だけ半分の速さで回して');
    await expect(panel.getByTestId('ai-status')).toHaveText('完了');
    const changes = panel.getByRole('list', { name: 'AIによる変更' }).getByRole('listitem');
    await expect(changes).toHaveCount(1);
    await expect(changes.first()).toContainText('回転速度');
    expect((await product()).scene!.motion.rotateSpeed).toBe(speed / 2);
    expect((await home()).scene?.motion.rotateSpeed).toBe(homeSpeed);
    expect((await draft()).revision.number).toBe(before.revision.number + 1);
  });

  await test.step('取り消し：AIの変更だけを元に戻す', async () => {
    await panel.getByRole('button', { name: 'このAIの変更を取り消す' }).click();
    await expect(studio.ok).toContainText('の変更を取り消しました');
    expect((await product()).scene!.motion.rotateSpeed).toBe(speed);
  });

  await test.step('失敗：壊れた出力は保存せず、下書きを残して再試行を示す', async () => {
    const before = await draft();
    await ask(page, '製品だけ半分の速さで回して [[sim:invalid_json]]');
    await expect(panel.getByTestId('ai-status')).toHaveText('失敗');
    await expect(panel.getByRole('alert')).toContainText('下書きは変更していません');
    await expect(panel.getByRole('button', { name: 'もう一度試す' })).toBeVisible();
    expect((await draft()).revision.id).toBe(before.revision.id);
  });

  await test.step('確認質問：対象が分からない依頼は質問し、依頼を直して再依頼できる', async () => {
    await ask(page, 'いい感じにして');
    await expect(panel.getByTestId('ai-status')).toHaveText('確認待ち');
    await expect(panel.getByText('AIから確認があります')).toBeVisible();
    // 依頼は欄に戻っている。直した全体を送り、前の依頼は付かない
    const field = panel.getByLabel('依頼を直す');
    await expect(field).toHaveValue('いい感じにして');
    await snap(page, 'm04-ai-question', { mobile: true });
    await field.fill('製品ページの回転を半分の速さにしてください');
    await panel.getByRole('button', { name: 'AIに依頼' }).click();
    await waitResult(panel, '製品ページの回転を半分の速さにしてください');
    await expect(panel.getByTestId('ai-instruction')).not.toContainText('いい感じにして');
    await expect(panel.getByTestId('ai-status')).toHaveText('完了');
    expect((await product()).scene!.motion.rotateSpeed).toBe(speed / 2);
  });

  await test.step('履歴：依頼と結果が会話として残り、開き直しても続きから頼める', async () => {
    const turns = panel.getByRole('list', { name: '最近のAIへの依頼' }).locator(':scope > li');
    await expect(turns).toHaveCount(5);
    await page.reload();
    await studio.open('AI');
    await expect(turns).toHaveCount(5);
    await expect(turns.first()).toContainText('リングライト R1');
    await expect(turns.last()).toContainText('製品ページの回転を半分の速さにしてください');
    await expectNoHorizontalOverflow(page);
  });
});
