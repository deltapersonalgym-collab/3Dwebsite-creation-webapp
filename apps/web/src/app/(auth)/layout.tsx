import type { ReactNode } from 'react';
import { Logo } from '@/components/Brand';
import { DocumentLink } from '@/components/DocumentLink';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { ClientTexts } from '@/i18n/ClientTexts';
import { getT } from '@/i18n/server';
import '../admin.css';

/** The screens before the workspace: the form on the left, a still of the voxigon solid on the right. */
export default async function AuthLayout({ children }: { children: ReactNode }) {
  const { t } = await getT();
  return (
    <ClientTexts>
      <div className="adm-auth">
        <header className="adm-auth__top">
          <DocumentLink href="/">
            <Logo height={20} />
          </DocumentLink>
          <LanguageSwitcher compact />
        </header>
        <main className="adm-auth__body">{children}</main>
        <footer className="adm-auth__tagline">{t('auth.tagline')}</footer>
        <div className="adm-auth__stage" aria-hidden="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/stills/solid.webp" alt="" width={1600} height={1600} />
        </div>
      </div>
    </ClientTexts>
  );
}
