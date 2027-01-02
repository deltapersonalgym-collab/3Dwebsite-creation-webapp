import { newId } from '@mirai/site-schema';
import { expect, test, type Page } from '@playwright/test';
import { apiSignUp, SiteApi } from './helpers';
import { Studio } from './studio';

// The canvas of the studio and the cards of the site list draw a customer's page inside ours. None of our own styles
// may reach it: a line has to break there, and a question has to look, as on the published page.

/**
 * How each text of the customer's page is set. Sizes are left out: the canvas and the cards show the page at a scale
 * of their own.
 */
const typeset = (page: Page) =>
  page
    .locator('.site-root')
    .first()
    .evaluate((root) => {
      const TEXT = [
        'display',
        'color',
        'font-weight',
        'word-break',
        'line-break',
        'overflow-wrap',
        'text-wrap-mode',
        'text-wrap-style',
      ];
      const MARK = ['content', 'position', 'border-style', 'transform', 'background-color'];
      const read = (el: Element, names: string[], part?: string) => {
        const style = getComputedStyle(el, part);
        return names.map((n) => `${part ?? ''} ${n}: ${style.getPropertyValue(n)}`.trim());
      };
      // Questions are open on the canvas, where their answers are written
      for (const d of root.querySelectorAll('details')) d.open = true;
      for (const a of root.getAnimations({ subtree: true }))
        if (a instanceof CSSTransition) a.finish();
      return Object.fromEntries(
        [...root.querySelectorAll('h1, h2, h3, p, li, th, td, dt, dd, summary')].map((el) => [
          `${el.localName} ${el.textContent.trim()}`,
          [...read(el, TEXT), ...read(el, MARK, '::before'), ...read(el, MARK, '::after')],
        ]),
      );
    });

test("a customer's page is set on the canvas and on its card as in the preview", async ({
  page,
}) => {
  const { org } = await apiSignUp(page.request, `見え方（${test.info().project.name}）`);
  const site = await SiteApi.create(page.request, org.id, '見え方の確認');
  const home = (await site.draft()).document.pages[0]!;
  const add = (type: string, props: Record<string, unknown>) => ({
    op: 'add_section',
    pageId: home.id,
    section: { id: newId('section'), type, props },
  });
  await site.edit([
    add('features', {
      heading: '選ばれる理由',
      items: [
        { id: newId('item'), title: '現場の採寸から', body: '設置の条件に合わせてご提案します。' },
      ],
    }),
    add('faq', {
      heading: 'よくある質問',
      items: [{ id: newId('item'), question: '見積もりは無料ですか', answer: '無料です。' }],
    }),
    add('specs', {
      heading: '主な仕様',
      rows: [{ id: newId('item'), label: '寸法', value: '幅450mm×奥行120mm×高さ450mm' }],
    }),
  ]);

  await page.goto(`/preview/${org.slug}/${site.siteId}`);
  await expect(page.locator('.site-faq summary')).toBeVisible();
  const reference = await typeset(page);
  expect(Object.keys(reference).join('\n')).toContain('summary 見積もりは無料ですか');

  await page.goto(`/app/${org.slug}`);
  await expect(page.locator('.vx-sitecard .site-faq summary')).toBeAttached();
  // A card draws only the sections that fit into it
  expect(reference).toMatchObject(await typeset(page));

  await page.goto(`/app/${org.slug}/sites/${site.siteId}`);
  await new Studio(page).ready();
  await expect(page.locator('.site-root .site-faq summary')).toBeAttached();
  expect(await typeset(page)).toEqual(reference);
});
