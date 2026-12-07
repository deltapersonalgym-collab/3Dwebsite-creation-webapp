import type { Metadata } from 'next';
import { LoginForm } from './LoginForm';

export const metadata: Metadata = { title: 'ログイン' };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  return (
    <div className="adm-card adm-stack">
      <h1 className="adm-h1">ログイン</h1>
      <LoginForm next={next && /^\/(app|invite)([/?]|$)/.test(next) ? next : '/app'} />
      <p className="adm-muted">
        <a href="/forgot-password">パスワードを忘れた場合</a> ／ <a href="/signup">新規登録</a>
      </p>
    </div>
  );
}
