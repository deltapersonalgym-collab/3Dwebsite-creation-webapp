'use client';

import { useId, useState, type ReactNode } from 'react';
import { Dialog } from '@/components/Dialog';
import { DocumentLink } from '@/components/DocumentLink';
import { SettingsSection } from '@/components/Settings';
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

  return (
    <SettingsSection title={t('org.account.withdraw')} help={t('org.account.withdrawLead')}>
      {plan.deleteOrgs.length > 0 && (
        <OrgList title={t('org.account.deleteOrgs')}>
          {plan.deleteOrgs.map((o) => (
            <li key={o.id}>{t('org.account.deleteOrg', { name: o.name })}</li>
          ))}
        </OrgList>
      )}
      {plan.leaveOrgs.length > 0 && (
        <OrgList title={t('org.account.leaveOrgs')}>
          {plan.leaveOrgs.map((o) => (
            <li key={o.id}>{o.name}</li>
          ))}
        </OrgList>
      )}
      {plan.blockers.length > 0 ? (
        <div role="alert" className="adm-alert adm-alert--warn">
          <strong>{t('org.account.blocked')}</strong>
          <ul>
            {plan.blockers.map((b) => (
              <li key={`${b.orgId}:${b.code}`}>{blockerText(b)}</li>
            ))}
          </ul>
        </div>
      ) : (
        <form
          method="post"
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
          <label className="adm-check">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span>{t('org.account.agree')}</span>
          </label>
          {error && (
            <div role="alert" className="adm-alert adm-alert--error">
              {error}
            </div>
          )}
          <button className="adm-btn adm-btn--danger" disabled={pending || !agreed || !password}>
            {pending ? t('auth.submitting') : t('org.account.submit')}
          </button>
        </form>
      )}
      {/* Nothing on this page works any more */}
      {done && (
        <Dialog title={t('org.account.withdrawn')} onClose={() => window.location.assign('/')}>
          <div className="adm-stack">
            <p className="adm-dialog__text">{t('org.account.thanks')}</p>
            <div className="adm-actions">
              <DocumentLink className="adm-btn adm-btn--primary" href="/">
                {t('org.account.home')}
              </DocumentLink>
            </div>
          </div>
        </Dialog>
      )}
    </SettingsSection>
  );
}

function OrgList({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <div>
      <h3 id={id} className="adm-h3">
        {title}
      </h3>
      <ul className="adm-plain" aria-labelledby={id}>
        {children}
      </ul>
    </div>
  );
}
