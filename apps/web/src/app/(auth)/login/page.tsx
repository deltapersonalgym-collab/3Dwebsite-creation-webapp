import type { Metadata } from 'next';
import { getT } from '@/i18n/server';
import { safeNext } from '@/lib/safe-next';
import { LoginForm } from './LoginForm';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('auth.login.title'), description: t('auth.login.description') };
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  return (
    <div className="adm-card adm-stack">
      <LoginForm next={safeNext(next)} />
    </div>
  );
}
