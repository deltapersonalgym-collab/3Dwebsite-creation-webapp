'use client';

import { Dialog } from '@/components/Dialog';
import { AsyncForm, Field } from '@/components/Form';
import { useT } from '@/i18n/client';
import { apiFetch, ApiError } from '@/lib/api-client';
import { factsOf, type Asset, type Facts, type Rights } from './asset';

export const RIGHTS: Rights[] = ['owned', 'licensed', 'generic', 'unknown'];

/** The same rights and source for all files that were added together */
export function Describe({
  api,
  assets,
  onChange,
  onClose,
}: {
  api: string;
  assets: Asset[];
  onChange: (id: string, next: Asset) => void;
  onClose: (done: boolean) => void;
}) {
  const t = useT();
  const count = assets.length;
  async function save(form: FormData) {
    const entries = [...form].filter(([, v]) => String(v).trim());
    const errors: unknown[] = [];
    for (const asset of assets)
      try {
        const { asset: saved } = await apiFetch<{ asset: Facts }>(`${api}/${asset.id}`, {
          method: 'PATCH',
          body: Object.fromEntries(entries),
        });
        onChange(asset.id, { ...asset, ...factsOf(saved) });
      } catch (e) {
        errors.push(e);
      }
    if (errors.length === 0) return onClose(true);
    const [first] = errors;
    throw new ApiError(
      0,
      'some_failed',
      t('content.assets.describe.failed', {
        count: errors.length,
        reason: first instanceof ApiError ? first.message : t('common.unexpectedError'),
      }),
      null,
    );
  }
  return (
    <Dialog title={t('content.assets.describe.title', { count })} onClose={() => onClose(false)}>
      <AsyncForm
        submitLabel={t('content.assets.describe.save', { count })}
        onSubmit={save}
        onCancel={() => onClose(false)}
      >
        {count > 1 && (
          <p className="adm-dialog__text">{t('content.assets.describe.text', { count })}</p>
        )}
        <Field label={t('content.assets.rights.label')}>
          <select name="rights" defaultValue="unknown">
            {RIGHTS.map((r) => (
              <option key={r} value={r}>
                {t(`content.assets.rights.${r}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('content.assets.source')}>
          <input
            name="source"
            maxLength={500}
            placeholder={t('content.assets.sourcePlaceholder')}
          />
        </Field>
        <Field label={t('content.assets.credit')}>
          <input name="credit" maxLength={200} />
        </Field>
        <Field label={t('content.assets.usageTerms')}>
          <textarea
            name="usageTerms"
            maxLength={2000}
            placeholder={t('content.assets.usageTermsPlaceholder')}
          />
        </Field>
      </AsyncForm>
    </Dialog>
  );
}
