import type { Metadata } from 'next';
import { LoginForm } from './LoginForm';

export const metadata: Metadata = { title: 'ログイン' };

/** ログイン後に戻れる先（同じサイト内の管理画面・招待・検索データの接続の戻り先だけ） */
const SAFE_NEXT = /^\/(app|invite|api\/v1\/integrations\/search-console\/callback)([/?]|$)/;

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  return (
    <div className="adm-card adm-stack">
      <h1 className="adm-h1">ログイン</h1>
      <LoginForm next={next && SAFE_NEXT.test(next) ? next : '/app'} />
      <p className="adm-muted">
        <a href="/forgot-password">パスワードを忘れた場合</a> ／ <a href="/signup">新規登録</a>
      </p>
    </div>
  );
}
