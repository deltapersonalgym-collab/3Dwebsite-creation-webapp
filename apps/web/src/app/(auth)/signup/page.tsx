import type { Metadata } from 'next';
import { getT } from '@/i18n/server';
import { safeNext } from '@/lib/safe-next';
import { SignupForm } from './SignupForm';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('auth.signup.title'), description: t('auth.signup.description') };
}

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  return (
    <div className="adm-card adm-stack">
      <SignupForm next={safeNext(next)} />
    </div>
  );
}
