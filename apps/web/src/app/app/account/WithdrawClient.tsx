'use client';

import { useState } from 'react';
import { DocumentLink } from '@/components/DocumentLink';
import { useT } from '@/i18n/client';
import type { MessageKey } from '@/i18n/t';
import { apiFetch, ApiError } from '@/lib/api-client';

interface Plan {
  deleteOrgs: { id: string; name: string }[];
  leaveOrgs: { id: string; name: string }[];
  blockers: { orgId: string; orgName: string; code: string; message: string }[];
}

/** 退会：何が消え、何が残るかを先に示し、パスワードで本人を確かめてから実行する */
export function WithdrawClient({ plan }: { plan: Plan }) {
  const t = useT();
  /** 退会を止めている理由を理由コードから表示する（知らないコードはサーバーの文言のまま） */
  const blockerText = (b: Plan['blockers'][number]) => {
    const key = `org.blockers.withdraw.${b.code}` as MessageKey;
    const text = t(key, { org: b.orgName });
    return text === key ? b.message : text;
  };
  const [password, setPassword] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const blocked = plan.blockers.length > 0;

  if (done)
    return (
      <section className="adm-card adm-stack" role="status">
        <h2 className="adm-h2" style={{ margin: 0 }}>
          {t('org.account.withdrawn')}
        </h2>
        <p style={{ margin: 0 }}>{t('org.account.thanks')}</p>
        <DocumentLink className="adm-btn" style={{ justifySelf: 'start' }} href="/">
          {t('org.account.home')}
        </DocumentLink>
      </section>
    );

  return (
    <section className="adm-card adm-stack" aria-labelledby="withdraw">
      <h2 id="withdraw" className="adm-h2" style={{ margin: 0 }}>
        {t('org.account.withdraw')}
      </h2>
      <p style={{ margin: 0 }}>{t('org.account.withdrawLead')}</p>
      {plan.deleteOrgs.length > 0 && (
        <div>
          <strong>{t('org.account.deleteOrgs')}</strong>
          <ul>
            {plan.deleteOrgs.map((o) => (
              <li key={o.id}>{t('org.account.deleteOrg', { name: o.name })}</li>
            ))}
          </ul>
        </div>
      )}
      {plan.leaveOrgs.length > 0 && (
        <div>
          <strong>{t('org.account.leaveOrgs')}</strong>
          <ul>
            {plan.leaveOrgs.map((o) => (
              <li key={o.id}>{o.name}</li>
            ))}
          </ul>
        </div>
      )}
      {blocked ? (
        <div role="alert" className="adm-alert adm-alert--warn">
          <strong>{t('org.account.blocked')}</strong>
          <ul style={{ margin: '8px 0 0' }}>
            {plan.blockers.map((b) => (
              <li key={`${b.orgId}:${b.code}`}>{blockerText(b)}</li>
            ))}
          </ul>
        </div>
      ) : (
        <form
          className="adm-stack"
          onSubmit={async (e) => {
            e.preventDefault();
            setPending(true);
            setError(null);
            try {
              await apiFetch('/api/v1/auth/withdraw', { body: { password } });
              setDone(true);
            } catch (err) {
              setError(err instanceof ApiError ? err.message : t('org.account.failed'));
            } finally {
              setPending(false);
            }
          }}
        >
          <label className="adm-field">
            <span>{t('org.account.password')}</span>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          <label className="adm-row">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span>{t('org.account.agree')}</span>
          </label>
          {error && (
            <div role="alert" className="adm-alert adm-alert--error">
              {error}
            </div>
          )}
          <button
            className="adm-btn adm-btn--danger"
            style={{ justifySelf: 'start' }}
            disabled={pending || !agreed || !password}
          >
            {pending ? t('auth.submitting') : t('org.account.submit')}
          </button>
        </form>
      )}
    </section>
  );
}
