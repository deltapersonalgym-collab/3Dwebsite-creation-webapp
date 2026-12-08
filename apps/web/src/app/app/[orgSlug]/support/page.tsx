import type { Metadata } from 'next';
import { pageOrg } from '@/server/page-auth';
import { listTickets, SUPPORT_CATEGORIES } from '@/server/services/support';
import { SupportClient, type TicketSummary } from './SupportClient';

export const metadata: Metadata = { title: '問い合わせ' };

export default async function SupportPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const { my, ctx } = await pageOrg(orgSlug, `/app/${orgSlug}/support`);
  const tickets = await listTickets(ctx);
  return (
    <main className="adm-main adm-stack">
      <h1 className="adm-h1">問い合わせ</h1>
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
