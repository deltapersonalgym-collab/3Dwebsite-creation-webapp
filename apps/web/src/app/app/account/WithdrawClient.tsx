'use client';

import Link from 'next/link';
import { useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';

interface Plan {
  deleteOrgs: { id: string; name: string }[];
  leaveOrgs: { id: string; name: string }[];
  blockers: { orgId: string; orgName: string; code: string; message: string }[];
}

/** 退会：何が消え、何が残るかを先に示し、パスワードで本人を確かめてから実行する */
export function WithdrawClient({ plan }: { plan: Plan }) {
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
          退会しました
        </h2>
        <p style={{ margin: 0 }}>
          ご利用ありがとうございました。登録していたメールアドレスに完了のお知らせを送りました。
        </p>
        <Link className="adm-btn" style={{ justifySelf: 'start' }} href="/">
          トップページへ
        </Link>
      </section>
    );

  return (
    <section className="adm-card adm-stack" aria-labelledby="withdraw">
      <h2 id="withdraw" className="adm-h2" style={{ margin: 0 }}>
        退会
      </h2>
      <p style={{ margin: 0 }}>
        退会するとアカウントを削除し、ログインできなくなります。取り消しはできません。
      </p>
      {plan.deleteOrgs.length > 0 && (
        <div>
          <strong>削除する組織（あなただけが所属）</strong>
          <ul>
            {plan.deleteOrgs.map((o) => (
              <li key={o.id}>
                {o.name}（サイト・公開中のページ・フォームの受信・素材を含めて削除します）
              </li>
            ))}
          </ul>
        </div>
      )}
      {plan.leaveOrgs.length > 0 && (
        <div>
          <strong>所属を外れる組織（組織とサイトは残ります）</strong>
          <ul>
            {plan.leaveOrgs.map((o) => (
              <li key={o.id}>{o.name}</li>
            ))}
          </ul>
        </div>
      )}
      {blocked ? (
        <div role="alert" className="adm-alert adm-alert--warn">
          <strong>退会の前に次の対応が必要です。</strong>
          <ul style={{ margin: '8px 0 0' }}>
            {plan.blockers.map((b) => (
              <li key={`${b.orgId}:${b.code}`}>{b.message}</li>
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
              setError(
                err instanceof ApiError ? err.message : '退会できませんでした。再度お試しください',
              );
            } finally {
              setPending(false);
            }
          }}
        >
          <label className="adm-field">
            <span>パスワード（本人の確認）</span>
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
            <span>上の内容を確認し、取り消せないことに同意します</span>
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
            {pending ? '処理中…' : '退会する'}
          </button>
        </form>
      )}
    </section>
  );
}
