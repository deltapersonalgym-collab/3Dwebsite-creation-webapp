import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { getT } from '@/i18n/server';
import { KEPT_WORK_COOKIE, TAKE_WORK } from '@/lib/kept-work';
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
  // Whoever has made a site without an account goes on with that site
  const kept = (await cookies()).get(KEPT_WORK_COOKIE)?.value === '1';
  return (
    <div className="adm-card adm-stack">
      <SignupForm next={safeNext(next ?? (kept ? TAKE_WORK : undefined))} />
    </div>
  );
}
