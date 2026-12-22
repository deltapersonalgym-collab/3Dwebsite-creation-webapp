'use client';

import { useId, useState } from 'react';
import { useLocale, useSetLocale, useT } from '@/i18n/client';
import { UI_LOCALE_LABELS, UI_LOCALES, type UiLocale } from '@/i18n/locales';
import { Icon } from './Icon';

/**
 * Changes the language of the screens, before and after signing in. Each choice is written in its
 * own language. The page is not reloaded, so edits, the selection and the history stay.
 */
export function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
  const t = useT();
  const locale = useLocale();
  const setLocale = useSetLocale();
  const [busy, setBusy] = useState(false);
  const id = useId();
  return (
    <span className="vx-lang" title={t('common.languageHint')}>
      <Icon name="language" size={16} />
      <label htmlFor={id} className={compact ? 'vx-visually-hidden' : undefined}>
        {t('common.language')}
      </label>
      <select
        id={id}
        value={locale}
        disabled={busy}
        data-testid="ui-locale"
        onChange={async (e) => {
          setBusy(true);
          try {
            await setLocale(e.target.value as UiLocale);
          } finally {
            setBusy(false);
          }
        }}
      >
        {UI_LOCALES.map((l) => (
          <option key={l} value={l} lang={l}>
            {UI_LOCALE_LABELS[l]}
          </option>
        ))}
      </select>
      <Icon name="chevronDown" size={12} />
    </span>
  );
}
