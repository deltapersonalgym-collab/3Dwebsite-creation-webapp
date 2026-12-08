import { expect, type Locator, type Page } from '@playwright/test';

/**
 * 制作スタジオの操作（PC・幅390pxの両方で使う）。
 * 構成：上部のバー／左の構成（ページ・レイヤー）／中央のキャンバス／右の設定（設定・AI・デザイン・言語・履歴）。
 * 狭い画面では左右の欄を閉じた状態で始まるため、操作の前に開く。
 */
export class Studio {
  constructor(readonly page: Page) {}

  get narrow() {
    return (this.page.viewportSize()?.width ?? 1280) <= 900;
  }
  get preview() {
    return this.page.getByTestId('preview');
  }
  /** 版の番号（上部のバー） */
  get badge() {
    return this.page.locator('.vx-topbar__site .adm-badge');
  }
  get saveState() {
    return this.page.getByTestId('save-state');
  }
  /** 成功の知らせ（保存・取り消し・復元）。新しいものが最後に出る */
  get ok() {
    return this.page.locator('[data-testid="studio-notice"].adm-alert--ok').last();
  }
  /** エラーの知らせ */
  get error() {
    return this.page.locator('[data-testid="studio-notice"].adm-alert--error');
  }
  get left() {
    return this.page.getByRole('complementary', { name: '構成', exact: true });
  }
  get right() {
    return this.page.getByRole('complementary', { name: '設定', exact: true });
  }
  /** レイヤーのセクションの一覧（狭い画面で左の欄を閉じていても属性を確かめられるよう CSS で探す） */
  get sections() {
    return this.page.locator('ol[aria-label="セクション一覧"]');
  }
  get pages() {
    return this.page.locator('ul[aria-label="ページ一覧"]');
  }
  /** 画面幅に合わせた構成（狭い画面では左右の欄を閉じる）が決まるまで待つ */
  async ready() {
    await expect(this.page.locator('.vx-studio')).toHaveAttribute(
      'data-narrow',
      this.narrow ? 'true' : 'false',
    );
  }

  async openLeft() {
    await this.ready();
    if (!(await this.left.isVisible()))
      await this.page
        .getByRole('button', { name: '構成（ページ・レイヤー）の表示を切り替える' })
        .click();
    await expect(this.left).toBeVisible();
    return this.left;
  }
  async closeLeft() {
    if (!this.narrow) return;
    await this.ready();
    if (await this.left.isVisible())
      await this.left.getByRole('button', { name: '閉じる' }).first().click();
    await expect(this.left).toBeHidden();
  }
  /** 右の欄を開き、指定したタブ（設定・AI・デザイン・言語・履歴）に切り替える */
  async openRight(tab?: '設定' | 'AI' | 'デザイン' | '言語' | '履歴') {
    await this.ready();
    if (this.narrow) await this.closeLeft();
    if (!(await this.right.isVisible()))
      await this.page.getByRole('button', { name: '設定の表示を切り替える' }).click();
    await expect(this.right).toBeVisible();
    if (tab) {
      const t = this.right.getByRole('tab', { name: tab, exact: true });
      await t.click();
      await expect(t).toHaveAttribute('aria-selected', 'true');
    }
    return this.right;
  }
  async closeRight() {
    if (!this.narrow) return;
    await this.ready();
    if (await this.right.isVisible())
      await this.right.getByRole('button', { name: '閉じる' }).first().click();
    await expect(this.right).toBeHidden();
  }

  /** レイヤーのセクション（n番目） */
  section(n: number): Locator {
    return this.sections.locator(':scope > li').nth(n);
  }
  /** レイヤーでセクションを選ぶ（右の設定にそのセクションの編集が出る） */
  async selectSection(n: number) {
    await this.openLeft();
    await this.section(n).locator('.vx-row__select').click();
    await expect(this.section(n)).toHaveAttribute('data-selected', 'true');
  }
  /** 選んだセクションの編集（右の設定） */
  async sectionForm(n: number) {
    await this.selectSection(n);
    const right = await this.openRight('設定');
    const form = right.getByRole('form', { name: /の編集$/ });
    await expect(form).toBeVisible();
    return form;
  }
  /** セクションの文言を右の設定で変えて保存する */
  async editSection(n: number, field: string, value: string) {
    const form = await this.sectionForm(n);
    await form.getByLabel(field, { exact: true }).fill(value);
    await form.getByRole('button', { name: '保存', exact: true }).click();
  }
  /** 選んだセクションの行の操作（スマホのみ先頭へ・削除など）。必要なら左の欄を開く */
  async sectionAction(n: number, name: string) {
    await this.selectSection(n);
    await this.openLeft();
    await this.section(n).getByRole('button', { name, exact: true }).click();
  }
  /** ページを選ぶ（ページ一覧のボタン名は「タイトル」と「/URL」） */
  pageButton(title: string, slug: string) {
    return this.pages.getByRole('button', { name: new RegExp(`^${esc(title)}\\s*/${esc(slug)}$`) });
  }
  async selectPage(title: string, slug: string) {
    await this.openLeft();
    await this.pageButton(title, slug).click();
    await expect(this.pageButton(title, slug)).toHaveAttribute('aria-current', 'true');
  }
  /** 3D演出の設定（右の設定） */
  async sceneForm() {
    await this.openLeft();
    await this.left.getByRole('button', { name: /^3D演出/ }).click();
    const right = await this.openRight('設定');
    const form = right.getByRole('form', { name: '3D演出の設定' });
    await expect(form).toBeVisible();
    return form;
  }
  /** 端末の切り替え */
  async device(name: 'PC' | 'スマホ') {
    await this.page
      .getByRole('group', { name: 'プレビューの端末' })
      .getByRole('button', { name, exact: true })
      .click();
    await expect(this.preview).toHaveAttribute('data-device', name === 'PC' ? 'desktop' : 'mobile');
  }
  /** 上部の「その他」から事業情報・フォーム・成果・拡張・素材の画面へ */
  async menu(name: '事業情報' | 'フォーム' | '成果' | '拡張' | '素材') {
    await this.page.locator('.vx-menu > summary').click();
    await this.page.getByRole('menuitem', { name, exact: true }).click();
  }
  async undo() {
    await this.page.getByRole('button', { name: '直前の変更を取り消す' }).click();
  }
}

function esc(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}
