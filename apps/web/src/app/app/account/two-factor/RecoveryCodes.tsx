'use client';

import { useState } from 'react';
import { useFormat, useT } from '@/i18n/client';
import { StepHeading } from './StepHeading';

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
    <section className="adm-card adm-stack" aria-labelledby="recovery">
      <StepHeading id="recovery">{t('security.recovery.title')}</StepHeading>
      <p style={{ margin: 0 }}>{t('security.recovery.lead')}</p>
      <p className="adm-alert adm-alert--warn" style={{ margin: 0 }}>
        {t('security.recovery.once')}
      </p>
      <ol data-testid="recovery-codes" style={{ columns: '14em auto', margin: 0 }}>
        {codes.map((c) => (
          <li key={c}>
            <code>{c}</code>
          </li>
        ))}
      </ol>
      <div className="adm-row">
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
        <span role="status">{copied && t(`security.recovery.${copied}`)}</span>
      </div>
      <button
        type="button"
        className="adm-btn adm-btn--primary"
        style={{ justifySelf: 'start' }}
        onClick={onSaved}
      >
        {t('security.recovery.continue')}
      </button>
    </section>
  );
}
