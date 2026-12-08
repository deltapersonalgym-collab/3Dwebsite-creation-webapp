import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getT } from '@/i18n/server';
import { can } from '@/server/authz';
import { pageOrg } from '@/server/page-auth';
import { listAuditEvents } from '@/server/services/audit-log';
import { listSites } from '@/server/services/sites';
import { AuditClient } from './AuditClient';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('org.audit.title') };
}

export default async function AuditPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const { my, ctx, user } = await pageOrg(orgSlug, `/app/${orgSlug}/audit`);
  const { t } = await getT(user);
  if (!can(my.role, 'audit.view')) notFound();
  const [first, sites] = await Promise.all([listAuditEvents(ctx, {}), listSites(ctx)]);
  return (
    <main className="adm-main adm-stack">
      <h1 className="adm-h1">{t('org.audit.title')}</h1>
      <p className="adm-muted">{t('org.audit.lead')}</p>
      <AuditClient
        orgId={my.org.id}
        initial={first}
        sites={sites.map((s) => ({ id: s.id, name: s.name }))}
      />
    </main>
  );
}
