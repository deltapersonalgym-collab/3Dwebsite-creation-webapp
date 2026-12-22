import type { Metadata } from 'next';
import { getT } from '@/i18n/server';
import { safeNext } from '@/lib/safe-next';
import { LoginForm } from './LoginForm';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('auth.login.title') };
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  const { t } = await getT();
  return (
    <div className="adm-card adm-stack">
      <h1 className="adm-h1">{t('auth.login.title')}</h1>
      <LoginForm next={safeNext(next)} />
    </div>
  );
}
