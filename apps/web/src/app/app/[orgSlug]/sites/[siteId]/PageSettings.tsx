'use client';

import type { EditOp, Page } from '@mirai/site-schema';
import { useT } from '@/i18n/client';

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
  const t = useT();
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
      changes.slug
        ? t('editor.page.change.slug', { from: page.slug, to: String(changes.slug) })
        : null,
      changes.title ? t('editor.page.change.title') : null,
      changes.description !== undefined || unset.includes('description')
        ? t('editor.page.change.description')
        : null,
      changes.seo || seoUnset.length > 0 ? t('editor.page.change.seo') : null,
    ].filter(Boolean);
    await commit(
      [{ op: 'update_page', pageId: page.id, changes, ...(unset.length ? { unset } : {}) }],
      t('editor.page.summary', {
        name: page.title,
        changes: parts.join(t('editor.page.change.separator')),
      }),
    );
  }

  return (
    <form
      key={`${page.id}:${page.slug}:${page.title}:${page.seo?.title ?? ''}:${page.seo?.description ?? ''}:${page.description ?? ''}:${page.seo?.noindex ?? false}`}
      className="adm-stack adm-card"
      style={{ padding: 12 }}
      aria-label={t('editor.page.formLabel')}
      onSubmit={async (e) => {
        e.preventDefault();
        await save(new FormData(e.currentTarget));
      }}
    >
      <strong>{t('editor.page.heading', { name: page.title })}</strong>
      <label className="adm-field">
        <span>{t('editor.page.title')}</span>
        <input
          name="title"
          required
          maxLength={200}
          defaultValue={page.title}
          disabled={disabled}
        />
      </label>
      <label className="adm-field">
        <span>{t('editor.page.slug')}</span>
        <input
          name="slug"
          required={!isHome}
          pattern={SLUG_PATTERN}
          maxLength={80}
          defaultValue={page.slug}
          disabled={disabled || isHome}
          placeholder={isHome ? t('editor.page.homePlaceholder') : undefined}
        />
        {isHome ? (
          <small className="adm-muted">{t('editor.page.homeSlugHint')}</small>
        ) : (
          <small className="adm-muted">{t('editor.page.slugHint')}</small>
        )}
      </label>
      <label className="adm-field">
        <span>{t('editor.page.description')}</span>
        <textarea
          name="description"
          rows={2}
          maxLength={300}
          defaultValue={page.description ?? ''}
          disabled={disabled}
        />
      </label>
      <details>
        <summary>{t('editor.page.seo')}</summary>
        <div className="adm-stack" style={{ marginTop: 8 }}>
          <label className="adm-field">
            <span>{t('editor.page.seoTitle')}</span>
            <input
              name="seoTitle"
              maxLength={120}
              defaultValue={page.seo?.title ?? ''}
              disabled={disabled}
            />
          </label>
          <label className="adm-field">
            <span>{t('editor.page.seoDescription')}</span>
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
            {t('editor.page.noindex')}
          </label>
        </div>
      </details>
      <div>
        <button className="adm-btn" disabled={disabled}>
          {t('editor.page.save')}
        </button>
      </div>
    </form>
  );
}
