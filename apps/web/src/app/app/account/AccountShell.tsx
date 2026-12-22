import type { ReactNode } from 'react';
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
  children,
}: {
  user: LoggedInUser;
  orgs: MyOrg[];
  title: string;
  children: ReactNode;
}) {
  const { t } = await getT(user);
  const back = orgs[0] ? `/app/${orgs[0].org.slug}` : '/app';
  return (
    <div className="adm">
      <header className="adm-top">
        <DocumentLink className="adm-top__brand" href="/app">
          {PRODUCT_NAME}
        </DocumentLink>
        <nav aria-label={t('nav.mainMenu')}>
          <a href={back}>{t('org.account.back')}</a>
        </nav>
        <span className="adm-top__spacer" />
        <span className="adm-muted">{user.displayName}</span>
        <LogOutButton />
      </header>
      <main className="adm-main adm-stack" style={{ maxWidth: 760 }}>
        <h1 className="adm-h1">{title}</h1>
        {children}
      </main>
    </div>
  );
}
