import type { Metadata } from 'next';
import type { BillingOverview } from '@/components/PlanChange';
import { getT } from '@/i18n/server';
import { pageOrg } from '@/server/page-auth';
import { getAiUsage } from '@/server/services/ai';
import { getBillingOverview } from '@/server/services/billing';
import { BillingClient } from './BillingClient';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('org.billing.title') };
}

export default async function BillingPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const { my, ctx, user } = await pageOrg(orgSlug, `/app/${orgSlug}/billing`);
  const { t } = await getT(user);
  const [overview, ai] = await Promise.all([getBillingOverview(ctx), getAiUsage(ctx)]);
  return (
    <main className="adm-main adm-stack billing">
      <h1 className="adm-h1">{t('org.billing.title')}</h1>
      <BillingClient
        orgId={my.org.id}
        orgSlug={orgSlug}
        initial={JSON.parse(JSON.stringify(overview)) as BillingOverview}
        aiUsedYen={ai.usedYen}
      />
    </main>
  );
}
