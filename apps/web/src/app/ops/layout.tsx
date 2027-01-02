import type { ReactNode } from 'react';
import { Logo } from '@/components/Brand';
import { DocumentLink } from '@/components/DocumentLink';
import { ClientTexts } from '@/i18n/ClientTexts';
import { PRODUCT_NAME } from '@/lib/brand';
import { MailNotice } from './MailNotice';
import { OpsNav } from './OpsNav';
import '../admin.css';

/** Screens of the people who run voxigon: customers, support and extension reviews. */
export default function OpsLayout({ children }: { children: ReactNode }) {
  return (
    <ClientTexts>
      <header className="adm-top">
        <DocumentLink href="/app" aria-label={PRODUCT_NAME}>
          <Logo height={18} aria-hidden="true" />
        </DocumentLink>
        <OpsNav />
        <span className="adm-badge adm-badge--warn">運営者</span>
      </header>
      <MailNotice />
      {children}
    </ClientTexts>
  );
}
