import type { ReactNode } from 'react';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { getT } from '@/i18n/server';
import { LOGO_SRC, PRODUCT_NAME } from '@/lib/brand';
import '../admin.css';

export default async function AuthLayout({ children }: { children: ReactNode }) {
  const { t } = await getT();
  return (
    <div className="adm-auth">
      <header className="adm-auth__top">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={LOGO_SRC} alt={PRODUCT_NAME} width={72} height={24} />
        <LanguageSwitcher />
      </header>
      <main className="adm-auth__body">{children}</main>
      <p className="adm-auth__tagline">{t('auth.tagline')}</p>
    </div>
  );
}
