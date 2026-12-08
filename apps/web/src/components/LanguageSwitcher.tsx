'use client';

import { useId, useState } from 'react';
import { useLocale, useSetLocale, useT } from '@/i18n/client';
import { UI_LOCALE_LABELS, UI_LOCALES, type UiLocale } from '@/i18n/locales';
import { Icon } from './Icon';

/**
 * 管理画面の表示言語の切り替え（ログイン前・後の両方）。選択肢は各言語の自称で出す。
 * 切り替えても画面は再読込しない（編集中の内容・選択・履歴を保つ）。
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
    </span>
  );
}
