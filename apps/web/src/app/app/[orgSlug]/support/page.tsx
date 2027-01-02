import type { Metadata } from 'next';
import { getT } from '@/i18n/server';
import { pageOrg } from '@/server/page-auth';
import { listTickets, SUPPORT_CATEGORIES } from '@/server/services/support';
import { SupportClient, type TicketSummary } from './SupportClient';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('org.support.title') };
}

export default async function SupportPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const { my, ctx } = await pageOrg(orgSlug, `/app/${orgSlug}/support`);
  const tickets = await listTickets(ctx);
  return (
    <main className="adm-main">
      <SupportClient
        orgId={my.org.id}
        orgSlug={orgSlug}
        seesAll={my.role === 'owner' || my.role === 'admin'}
        categories={SUPPORT_CATEGORIES}
        initial={JSON.parse(JSON.stringify(tickets)) as TicketSummary[]}
      />
    </main>
  );
}
