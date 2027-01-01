import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { expect, test, type Page } from '@playwright/test';
import { E2E_BASE_URL, E2E_ENV, WITHOUT_AI_PORT } from './env';
import { apiSignUp, ownAddress, SiteApi } from './helpers';
import { Studio } from './studio';

// A deployment without AI (AI_DRIVER=none): the same build on a server of its own, beside the usual one. No screen
// may offer AI or speak of it.

const url = `http://127.0.0.1:${WITHOUT_AI_PORT}`;
const AI = /\bAI(?![a-z])/;

test.use({ baseURL: url, ...ownAddress(19, 29) });

let server: ChildProcess;
test.beforeAll(async () => {
  server = spawn('node', ['.next/standalone/apps/web/server.js'], {
    env: {
      ...process.env,
      ...E2E_ENV,
      AI_DRIVER: 'none',
      APP_BASE_URL: url,
      PORT: String(WITHOUT_AI_PORT),
      HOSTNAME: '0.0.0.0',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  await expect(async () => {
    expect((await fetch(`${url}/api/health/live`)).status).toBe(200);
  }).toPass({ timeout: 30_000 });
});
test.afterAll(async () => {
  server.kill();
  await once(server, 'exit');
});

/** Everything that a person can read on the page, or hear from it. */
const words = (page: Page) =>
  page.evaluate(() => {
    const names = ['aria-label', 'title', 'placeholder', 'alt', 'data-tip'];
    return [
      document.body.innerText,
      ...[...document.querySelectorAll(names.map((n) => `[${n}]`).join())].flatMap((e) =>
        names.map((n) => e.getAttribute(n) ?? ''),
      ),
    ].join('\n');
  });
const expectNone = async (page: Page, where: string) =>
  expect(await words(page), where).not.toMatch(AI);

test('the public pages do not speak of AI', async ({ page }) => {
  for (const lang of ['ja', 'en', 'ko'])
    for (const path of ['', '/pricing', '/enterprise']) {
      await page.goto(`/${lang}${path}`);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await expectNone(page, `/${lang}${path}`);
    }
  // Nothing is asked for in words there, and the buttons of the first view stand in their place
  await page.goto('/ja');
  await expect(page.locator('.home-brief')).toHaveCount(0);
  await expect(page.locator('.home-stage__first .site-actions a').first()).toBeVisible();
  // What is looked for is there where the product has it
  await page.goto(`${E2E_BASE_URL}/ja/pricing`);
  expect(await words(page)).toMatch(AI);
});

/** Everything that the studio shows about a page: its panels, a part of it, and a second language. */
async function lookAround(page: Page) {
  const studio = new Studio(page);
  await studio.ready();
  await expect(page.locator('.vx-rail').getByRole('button', { name: 'AI' })).toHaveCount(0);
  for (const panel of ['追加', '構成', '素材', 'デザイン', '履歴'] as const) {
    await studio.open(panel);
    await expectNone(page, panel);
  }
  // The bar at a selected part, and its settings
  await studio.sectionForm(0);
  await expectNone(page, 'the settings of a section');
  await studio.closeSheets();
  await studio.preview.locator('h1').first().click();
  await expect(page.getByTestId('selection-box')).toBeVisible();
  await expect(page.getByTestId('toolbar-ai')).toHaveCount(0);
  await expectNone(page, 'a selected heading');

  const languages = await studio.open('言語');
  await languages.getByRole('button', { name: '言語を追加' }).click();
  await page.getByRole('menuitem', { name: 'English' }).click();
  // The translations are written by hand
  const first = languages.getByTestId('translation-items').locator('li').first();
  await expect(first).toBeVisible();
  await expectNone(page, 'a second language');
  await first.getByRole('textbox').fill('Written by hand');
  await first.getByRole('textbox').blur();
  await expect(languages.getByTestId('lang-en-summary')).toContainText('確認済み1');
  await expectNone(page, 'a translation');
}

test('the studio without an account offers none, and languages are written by hand', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.goto('/try?template=launch');
  await lookAround(page);
});

test('the workspace offers none: studio, plans, history and settings', async ({ page }) => {
  test.setTimeout(90_000);
  const { org } = await apiSignUp(page.request, '手で作る会社');
  const api = await SiteApi.create(page.request, org.id, '手で作るサイト');
  await page.goto(`/app/${org.slug}/sites/${api.siteId}`);
  // An empty site begins with what can be added. A phone shows the page first
  const studio = new Studio(page);
  if (!studio.narrow) await expect(studio.panel('追加')).toBeVisible();
  await lookAround(page);

  for (const path of ['', '/new', '/billing', '/audit', '/members', '/settings', '/assets']) {
    await page.goto(`/app/${org.slug}${path}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNone(page, path || 'the dashboard');
  }
  await page.goto(`/app/${org.slug}/sites/${api.siteId}/facts`);
  await page.getByRole('button', { name: '項目を追加' }).first().click();
  const form = page.getByRole('dialog', { name: '項目を追加' });
  await expect(form.getByRole('combobox', { name: '出典' })).toBeVisible();
  await expect(form.locator('option', { hasText: AI })).toHaveCount(0);
  await expectNone(page, 'a new fact');
});
