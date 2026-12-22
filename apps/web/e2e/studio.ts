import { expect, type Locator, type Page } from '@playwright/test';

type Tool = '追加' | '構成' | '素材' | 'AI' | 'デザイン' | '言語' | '履歴';

/**
 * Opens the page of a starting point for a new site. Without a site the dashboard shows them, later the
 * button on it does.
 */
export async function openTemplate(page: Page, template = '白紙'): Promise<Locator> {
  const start = page.getByRole('link', { name: 'サイトを作成' });
  const card = page.getByRole('button', { name: `${template}の見本を開く` });
  await expect(start.or(card)).toBeVisible();
  if (await start.isVisible()) await start.click();
  await card.click();
  return page.getByRole('dialog', { name: template, exact: true });
}

/**
 * Drives the studio the way a person does, on a PC and on a phone (390 px).
 *
 * The bar is on top. The tools on the left edge open one panel at a time beside them, and the
 * settings of the selection are on the right. On a phone the tools are at the bottom, and a panel or
 * the settings open as a sheet over half of the screen, so everything is opened before it is used.
 */
export class Studio {
  constructor(readonly page: Page) {}

  get narrow() {
    return (this.page.viewportSize()?.width ?? 1280) <= 900;
  }
  get preview() {
    return this.page.getByTestId('preview');
  }
  /** `data-state` says how saving stands, `data-revision` which revision was saved last. */
  get saveState() {
    return this.page.getByTestId('save-state');
  }
  /** The newest message about something that was done. */
  get ok() {
    return this.page.locator('[data-testid="studio-notice"][data-tone="ok"]').last();
  }
  get error() {
    return this.page.locator('[data-testid="studio-notice"][data-tone="error"]');
  }
  get conflict() {
    return this.page.getByTestId('conflict-band');
  }
  /** Pages and sections. */
  get left() {
    return this.panel('構成');
  }
  /** The settings of what is selected. */
  get right() {
    return this.panel('設定');
  }
  get sections() {
    return this.page.locator('ol[aria-label="セクション一覧"]');
  }
  get pages() {
    return this.page.locator('ul[aria-label="ページ一覧"]');
  }
  panel(name: Tool | '設定') {
    return this.page.getByRole('complementary', { name, exact: true });
  }
  private tool(name: Tool | '設定') {
    return this.page.locator('.vx-rail').getByRole('button', { name, exact: true });
  }

  /** Waits until the page reacts to input and has taken the layout for its width. */
  async ready() {
    await expect(this.page.locator('.vx-studio')).toHaveAttribute('data-ready', 'true');
  }
  /** Waits until nothing is left to save. */
  async saved() {
    await expect(this.saveState).toHaveAttribute('data-state', 'saved');
  }
  async revision(n: number) {
    await expect(this.saveState).toHaveAttribute('data-revision', String(n));
  }

  /** Opens a panel. It is only clicked when it is closed: a second click would put it away. */
  async open(name: Tool | '設定') {
    await this.ready();
    const panel = this.panel(name);
    if (!(await panel.isVisible())) await this.tool(name).click();
    await expect(panel).toBeVisible();
    return panel;
  }
  /** On a phone an open sheet hides half of the page. On a PC everything has its own place. */
  async closeSheets() {
    if (!this.narrow) return;
    await this.ready();
    const sheet = this.page.locator('.vx-panel');
    if (await sheet.isVisible())
      await sheet.getByRole('button', { name: '閉じる', exact: true }).first().click();
    await expect(sheet).toHaveCount(0);
  }

  /** The nth section in the layers. */
  section(n: number): Locator {
    return this.sections.locator(':scope > li').nth(n);
  }
  async selectSection(n: number) {
    await this.open('構成');
    await this.section(n).locator('.vx-row__select').first().click();
    await expect(this.section(n)).toHaveAttribute('data-selected', 'true');
  }
  /** The settings of the nth section. */
  async sectionForm(n: number) {
    await this.selectSection(n);
    return this.open('設定');
  }
  /** Writes a text in the settings. Leaving the field finishes it, and it is saved by itself. */
  async editSection(n: number, field: string, value: string) {
    const form = await this.sectionForm(n);
    await write(form.getByLabel(field, { exact: true }), value);
  }
  /** Something from the menu of the nth section. */
  async sectionAction(n: number, name: string) {
    await this.open('構成');
    await this.section(n)
      .getByRole('button', { name: /の操作$/ })
      .first()
      .click();
    await this.page.getByRole('menuitem', { name, exact: true }).click();
  }
  /** Adds a section behind the selected one. */
  async addSection(kind: string, look: string) {
    const panel = await this.open('追加');
    await panel.getByRole('radio', { name: 'セクション', exact: true }).click();
    await panel
      .getByRole('region', { name: kind, exact: true })
      .getByRole('button', { name: look, exact: true })
      .click();
  }

  /** The button of a page is called by its title and its address. */
  pageButton(title: string, slug: string) {
    return this.pages.getByRole('button', { name: new RegExp(`^${esc(title)}\\s*/${esc(slug)}$`) });
  }
  async selectPage(title: string, slug: string) {
    await this.open('構成');
    await this.pageButton(title, slug).click();
    await expect(this.pageButton(title, slug)).toHaveAttribute('aria-current', 'true');
  }
  async addPage(page: { title: string; slug: string; kind: string }) {
    const layers = await this.open('構成');
    await layers.getByRole('button', { name: 'ページを追加', exact: true }).click();
    const form = this.page.getByRole('form', { name: 'ページを追加' });
    await form.getByLabel('タイトル').fill(page.title);
    await form.getByLabel('URL').fill(page.slug);
    await form.getByLabel('種類').selectOption(page.kind);
    await form.getByRole('button', { name: '追加', exact: true }).click();
    await expect(form).toHaveCount(0);
  }
  /** The settings of the 3D as a whole. */
  async sceneForm() {
    const layers = await this.open('構成');
    await layers.getByRole('button', { name: '3D演出', exact: true }).click();
    return this.open('設定');
  }

  async device(name: 'PC' | 'スマホ') {
    await this.page
      .getByRole('radiogroup', { name: 'プレビューの端末' })
      .getByRole('radio', { name, exact: true })
      .click();
    await expect(this.preview).toHaveAttribute('data-device', name === 'PC' ? 'desktop' : 'mobile');
  }
  /** The menu behind the name of the site: its other screens. */
  async menu(name: '事業情報' | 'フォーム' | '成果' | '拡張' | '素材') {
    await this.ready();
    await this.page.getByRole('button', { name: 'サイトのメニュー' }).click();
    await this.page.getByRole('menuitem', { name, exact: true }).click();
  }
  /** The page without the editor, in a new tab. A phone has the link in the menu of the site. */
  async openPreview() {
    await this.ready();
    if (this.narrow) await this.page.getByRole('button', { name: 'サイトのメニュー' }).click();
    const [tab] = await Promise.all([
      this.page.context().waitForEvent('page'),
      this.page.getByRole(this.narrow ? 'menuitem' : 'link', { name: '全画面プレビュー' }).click(),
    ]);
    await tab.waitForLoadState('load');
    return tab;
  }
  private get back() {
    return this.page.getByRole('button', { name: '編集に戻る', exact: true });
  }
  /** Tries the page out: everything moves and links work, and nothing can be edited. */
  async play() {
    await this.page.getByRole('button', { name: '動きを確認', exact: true }).click();
    await expect(this.back).toBeVisible();
  }
  async stopPlaying() {
    await this.back.click();
    await expect(this.back).toHaveCount(0);
  }
  async undo() {
    await this.page.getByRole('button', { name: '直前の変更を取り消す' }).click();
  }
}

/** Fills a field and leaves it, which is what finishes an edit. */
export async function write(field: Locator, value: string) {
  await field.fill(value);
  await field.blur();
}

function esc(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}
