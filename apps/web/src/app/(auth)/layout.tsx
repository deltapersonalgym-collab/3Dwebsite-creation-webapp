import Link from 'next/link';
import type { ReactNode } from 'react';
import { Logo } from '@/components/Brand';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { getT } from '@/i18n/server';
import { PRODUCT_NAME } from '@/lib/brand';
import '../admin.css';

/** The screens before the workspace: the form on the left, a still of the voxigon solid on the right. */
export default async function AuthLayout({ children }: { children: ReactNode }) {
  const { t } = await getT();
  return (
    <div className="adm-auth">
      <header className="adm-auth__top">
        <Link href="/" aria-label={PRODUCT_NAME}>
          <Logo height={20} aria-hidden="true" />
        </Link>
        <LanguageSwitcher />
      </header>
      <main className="adm-auth__body">{children}</main>
      <p className="adm-auth__tagline">{t('auth.tagline')}</p>
      <div className="adm-auth__stage" aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/stills/solid.webp" alt="" width={1600} height={1600} />
      </div>
    </div>
  );
}
