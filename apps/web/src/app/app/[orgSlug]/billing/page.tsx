import type { Metadata } from 'next';
import { pageOrg } from '@/server/page-auth';
import { getAiUsage } from '@/server/services/ai';
import { getBillingOverview } from '@/server/services/billing';
import { BillingClient, type BillingOverview } from './BillingClient';

export const metadata: Metadata = { title: '契約・請求' };

export default async function BillingPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const { my, ctx } = await pageOrg(orgSlug, `/app/${orgSlug}/billing`);
  const [overview, ai] = await Promise.all([getBillingOverview(ctx), getAiUsage(ctx)]);
  return (
    <main className="adm-main adm-stack billing">
      <h1 className="adm-h1">契約・請求</h1>
      <BillingClient
        orgId={my.org.id}
        orgSlug={orgSlug}
        initial={JSON.parse(JSON.stringify(overview)) as BillingOverview}
        aiUsedYen={ai.usedYen}
      />
    </main>
  );
}
