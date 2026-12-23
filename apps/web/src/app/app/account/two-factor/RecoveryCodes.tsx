'use client';

import { useState } from 'react';
import { SettingsSection } from '@/components/Settings';
import { useFormat, useT } from '@/i18n/client';

/** The ten recovery codes, right after they were made. They are never shown again */
export function RecoveryCodes({
  email,
  codes,
  onSaved,
}: {
  email: string;
  codes: string[];
  onSaved: () => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const [copied, setCopied] = useState<'copied' | 'copyFailed' | null>(null);
  const text = [
    t('security.recovery.fileHead', {
      email,
      date: fmt.dateTime(new Date(), { dateOnly: true }),
    }),
    '',
    ...codes,
    '',
  ].join('\n');

  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'voxigon-recovery-codes.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <SettingsSection
      title={t('security.recovery.title')}
      help={t('security.recovery.lead')}
      takesFocus
    >
      <p>{t('security.recovery.once')}</p>
      <ol className="two-factor__codes" data-testid="recovery-codes">
        {codes.map((c) => (
          <li key={c}>
            <code>{c}</code>
          </li>
        ))}
      </ol>
      <div className="adm-actions">
        <button type="button" className="adm-btn" onClick={download}>
          {t('security.recovery.download')}
        </button>
        <button
          type="button"
          className="adm-btn"
          onClick={() =>
            navigator.clipboard.writeText(codes.join('\n')).then(
              () => setCopied('copied'),
              () => setCopied('copyFailed'),
            )
          }
        >
          {t('security.recovery.copy')}
        </button>
        <span role="status" className="adm-muted">
          {copied && t(`security.recovery.${copied}`)}
        </span>
      </div>
      <button type="button" className="adm-btn adm-btn--primary" onClick={onSaved}>
        {t('security.recovery.continue')}
      </button>
    </SettingsSection>
  );
}
