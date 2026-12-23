import type { ReactNode } from 'react';
import { Logo } from '@/components/Brand';
import { DocumentLink } from '@/components/DocumentLink';
import { getT } from '@/i18n/server';
import { PRODUCT_NAME } from '@/lib/brand';
import type { MyOrg } from '@/server/services/context';
import type { LoggedInUser } from '@/server/services/sessions';
import { LogOutButton } from './LogOutButton';
import '../../admin.css';

/** The frame of the pages about the own account. They belong to no organization */
export async function AccountShell({
  user,
  orgs,
  title,
  below = false,
  children,
}: {
  user: LoggedInUser;
  orgs: MyOrg[];
  title: string;
  /** A page below the account page, with a way back to it */
  below?: boolean;
  children: ReactNode;
}) {
  const { t } = await getT(user);
  return (
    <>
      <header className="adm-top">
        <DocumentLink href="/app" aria-label={PRODUCT_NAME}>
          <Logo height={18} aria-hidden="true" />
        </DocumentLink>
        {orgs[0] && (
          <nav className="adm-tabs" aria-label={t('nav.mainMenu')}>
            <a href={`/app/${orgs[0].org.slug}`}>{t('org.account.back')}</a>
          </nav>
        )}
        <span className="adm-top__spacer" />
        <span className="adm-top__name">{user.displayName}</span>
        <LogOutButton />
      </header>
      <main className="adm-main">
        {below && (
          <DocumentLink className="adm-link adm-back" href="/app/account">
            {t('org.account.backToAccount')}
          </DocumentLink>
        )}
        <h1 className="adm-h1">{title}</h1>
        {children}
      </main>
    </>
  );
}
