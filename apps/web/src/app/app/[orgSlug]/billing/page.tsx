import type { Metadata } from 'next';
import type { BillingOverview } from '@/components/PlanChange';
import { getT } from '@/i18n/server';
import { planChoice, withChoice } from '@/lib/plan-choice';
import { pageOrg } from '@/server/page-auth';
import { hasAi } from '@/server/config';
import { getAiUsage } from '@/server/services/ai';
import { getBillingOverview } from '@/server/services/billing';
import { BillingClient } from './BillingClient';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('org.billing.title') };
}

export default async function BillingPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ plan?: string | string[]; every?: string | string[] }>;
}) {
  const { orgSlug } = await params;
  const chosen = planChoice(await searchParams);
  const here = `/app/${orgSlug}/billing`;
  const { my, ctx, user } = await pageOrg(orgSlug, chosen ? withChoice(here, chosen) : here);
  const { t } = await getT(user);
  const [overview, ai] = await Promise.all([getBillingOverview(ctx), hasAi() && getAiUsage(ctx)]);
  return (
    <main className="adm-main">
      <h1 className="adm-h1">{t('org.billing.title')}</h1>
      <BillingClient
        orgId={my.org.id}
        orgSlug={orgSlug}
        initial={JSON.parse(JSON.stringify(overview)) as BillingOverview}
        aiUsedYen={ai ? ai.usedYen : 0}
        chosen={chosen}
      />
    </main>
  );
}
