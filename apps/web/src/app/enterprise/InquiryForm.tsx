'use client';

import { useState } from 'react';
import { AsyncForm, Field } from '@/components/Form';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';

/** The inquiry itself. What was sent is replaced by a confirmation, so that nobody sends it twice by accident */
export function InquiryForm({
  retentionDays,
  name,
  email,
}: {
  retentionDays: number;
  /** Known if the person is logged in */
  name?: string;
  email?: string;
}) {
  const t = useT();
  // One ID for this form: a second click or a retry after a lost answer stays one inquiry
  const [requestId] = useState(() => `inq_${crypto.randomUUID().replace(/-/g, '')}`);
  const [sentTo, setSentTo] = useState<string | null>(null);

  if (sentTo)
    return (
      <div role="status" className="adm-alert adm-alert--ok">
        <h2 className="adm-h2">{t('sales.enterprise.sent')}</h2>
        <p>{t('sales.enterprise.sentText', { email: sentTo })}</p>
      </div>
    );
  return (
    <AsyncForm
      submitLabel={t('sales.enterprise.submit')}
      onSubmit={async (data) => {
        await apiFetch('/api/v1/sales/inquiries', {
          body: { ...Object.fromEntries(data), requestId },
        });
        setSentTo(String(data.get('email')));
      }}
    >
      <Field label={t('sales.enterprise.company')}>
        <input name="company" required maxLength={100} autoComplete="organization" />
      </Field>
      <Field label={t('sales.enterprise.name')}>
        <input name="name" required maxLength={80} autoComplete="name" defaultValue={name} />
      </Field>
      <Field label={t('sales.enterprise.email')}>
        <input
          name="email"
          type="email"
          required
          maxLength={254}
          autoComplete="email"
          defaultValue={email}
        />
      </Field>
      <Field label={t('sales.enterprise.message')}>
        <textarea
          name="message"
          required
          maxLength={4000}
          rows={6}
          aria-describedby="inquiry-hint"
        />
      </Field>
      <p id="inquiry-hint" className="adm-muted">
        {t('sales.enterprise.messageHint')}
      </p>
      {/* Nobody can see or reach this field. A program that fills in everything gives itself away */}
      <div className="vx-visually-hidden" aria-hidden="true">
        <input name="_hp" type="text" tabIndex={-1} autoComplete="off" defaultValue="" />
      </div>
      <p className="adm-muted">{t('sales.enterprise.privacy', { days: retentionDays })}</p>
    </AsyncForm>
  );
}
