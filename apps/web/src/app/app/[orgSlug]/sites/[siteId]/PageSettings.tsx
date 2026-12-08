'use client';

import type { EditOp, Page } from '@mirai/site-schema';

const SLUG_PATTERN = '[a-z0-9]+(-[a-z0-9]+)*(/[a-z0-9]+(-[a-z0-9]+)*)*';

/**
 * 選択中のページのタイトル・URL・検索結果に出す文面を変える。
 * 公開済みのページの URL を変えると、次の公開で旧URLから新しいURLへ 301 で転送する（computeRedirects）。
 */
export function PageSettings({
  page,
  disabled,
  commit,
}: {
  page: Page;
  disabled: boolean;
  commit: (ops: EditOp[], summary?: string) => Promise<boolean>;
}) {
  const isHome = page.slug === '';

  async function save(form: FormData) {
    const text = (name: string) => String(form.get(name) ?? '').trim();
    const changes: Record<string, unknown> = {};
    const unset: string[] = [];
    const title = text('title');
    if (title && title !== page.title) changes.title = title;
    if (!isHome) {
      const slug = text('slug');
      if (slug && slug !== page.slug) changes.slug = slug;
    }
    const optional = (path: string, next: string, current: string | undefined) => {
      if (next === (current ?? '')) return;
      if (next) changes[path] = next;
      else if (current !== undefined) unset.push(path);
    };
    optional('description', text('description'), page.description);
    const seo: Record<string, unknown> = {};
    const seoUnset: string[] = [];
    const seoField = (key: 'title' | 'description', next: string) => {
      const current = page.seo?.[key];
      if (next === (current ?? '')) return;
      if (next) seo[key] = next;
      else if (current !== undefined) seoUnset.push(`seo.${key}`);
    };
    seoField('title', text('seoTitle'));
    seoField('description', text('seoDescription'));
    const noindex = form.get('noindex') === 'on';
    if (noindex !== (page.seo?.noindex ?? false)) {
      if (noindex) seo.noindex = true;
      else seoUnset.push('seo.noindex');
    }
    if (Object.keys(seo).length > 0) changes.seo = seo;
    unset.push(...seoUnset);
    if (Object.keys(changes).length === 0 && unset.length === 0) return;
    const parts = [
      changes.slug ? `URLを /${page.slug} から /${String(changes.slug)} に変更` : null,
      changes.title ? 'タイトルを変更' : null,
      changes.description !== undefined || unset.includes('description') ? '説明を変更' : null,
      changes.seo || seoUnset.length > 0 ? '検索結果の表示を変更' : null,
    ].filter(Boolean);
    await commit(
      [{ op: 'update_page', pageId: page.id, changes, ...(unset.length ? { unset } : {}) }],
      `ページ「${page.title}」の${parts.join('・')}`,
    );
  }

  return (
    <form
      key={`${page.id}:${page.slug}:${page.title}:${page.seo?.title ?? ''}:${page.seo?.description ?? ''}:${page.description ?? ''}:${page.seo?.noindex ?? false}`}
      className="adm-stack adm-card"
      style={{ padding: 12 }}
      aria-label="ページ設定"
      onSubmit={async (e) => {
        e.preventDefault();
        await save(new FormData(e.currentTarget));
      }}
    >
      <strong>ページ設定：{page.title}</strong>
      <label className="adm-field">
        <span>タイトル</span>
        <input
          name="title"
          required
          maxLength={200}
          defaultValue={page.title}
          disabled={disabled}
        />
      </label>
      <label className="adm-field">
        <span>このページのURL</span>
        <input
          name="slug"
          required={!isHome}
          pattern={SLUG_PATTERN}
          maxLength={80}
          defaultValue={page.slug}
          disabled={disabled || isHome}
          placeholder={isHome ? '（トップページ）' : undefined}
        />
        {isHome ? (
          <small className="adm-muted">トップページのURLは変えられません。</small>
        ) : (
          <small className="adm-muted">
            公開済みのページのURLを変えると、次の公開で旧URLから新しいURLへ転送します（301）。
          </small>
        )}
      </label>
      <label className="adm-field">
        <span>ページの説明（任意）</span>
        <textarea
          name="description"
          rows={2}
          maxLength={300}
          defaultValue={page.description ?? ''}
          disabled={disabled}
        />
      </label>
      <details>
        <summary>検索結果での表示</summary>
        <div className="adm-stack" style={{ marginTop: 8 }}>
          <label className="adm-field">
            <span>検索結果のタイトル（任意・空ならページのタイトル）</span>
            <input
              name="seoTitle"
              maxLength={120}
              defaultValue={page.seo?.title ?? ''}
              disabled={disabled}
            />
          </label>
          <label className="adm-field">
            <span>検索結果の説明文（任意・空ならページの説明か本文の冒頭）</span>
            <textarea
              name="seoDescription"
              rows={3}
              maxLength={300}
              defaultValue={page.seo?.description ?? ''}
              disabled={disabled}
            />
          </label>
          <label className="adm-row">
            <input
              type="checkbox"
              name="noindex"
              defaultChecked={page.seo?.noindex ?? false}
              disabled={disabled}
            />
            検索結果に出さない（noindex。サイトマップからも外します）
          </label>
        </div>
      </details>
      <div>
        <button className="adm-btn" disabled={disabled}>
          ページ設定を保存
        </button>
      </div>
    </form>
  );
}
