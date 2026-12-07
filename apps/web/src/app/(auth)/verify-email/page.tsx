'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';

function Verify() {
  const token = useSearchParams().get('token') ?? '';
  const [state, setState] = useState<'pending' | 'ok' | string>('pending');
  useEffect(() => {
    apiFetch('/api/v1/auth/verify-email', { body: { token } })
      .then(() => setState('ok'))
      .catch((e) => setState(e instanceof ApiError ? e.message : '確認に失敗しました'));
  }, [token]);
  if (state === 'pending') return <p role="status">確認しています…</p>;
  if (state === 'ok')
    return (
      <p role="status" className="adm-alert adm-alert--ok">
        メールアドレスを確認しました。<Link href="/app">管理画面へ</Link>
      </p>
    );
  return (
    <p role="alert" className="adm-alert adm-alert--error">
      {state}
    </p>
  );
}

export default function VerifyEmailPage() {
  return (
    <div className="adm-card adm-stack">
      <h1 className="adm-h1">メールアドレスの確認</h1>
      <Suspense>
        <Verify />
      </Suspense>
    </div>
  );
}
