import type { Metadata } from 'next';
import { getT } from '@/i18n/server';
import { LoginForm } from './LoginForm';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('auth.login.title') };
}

/** ログイン後に戻れる先（同じサイト内の管理画面・招待・検索データの接続の戻り先だけ） */
const SAFE_NEXT = /^\/(app|invite|api\/v1\/integrations\/search-console\/callback)([/?]|$)/;

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const { t } = await getT();
  return (
    <div className="adm-card adm-stack">
      <h1 className="adm-h1">{t('auth.login.title')}</h1>
      <LoginForm next={next && SAFE_NEXT.test(next) ? next : '/app'} />
      <p className="adm-muted">
        <a href="/forgot-password">{t('auth.login.forgot')}</a> ／{' '}
        <a href="/signup">{t('auth.login.signup')}</a>
      </p>
    </div>
  );
}
