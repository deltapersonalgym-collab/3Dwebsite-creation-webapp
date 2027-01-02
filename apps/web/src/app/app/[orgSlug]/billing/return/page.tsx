import { redirect } from 'next/navigation';
import { orgReturnPath } from '@/lib/return-path';
import { pageOrg } from '@/server/page-auth';
import { confirmCheckout } from '@/server/services/billing';

/**
 * Back from the payment page of Stripe to the page where the upgrade started. The contract is fetched first, so that
 * the page already has the new plan. Anything else than a finished payment is explained on the billing page.
 */
export default async function CheckoutReturnPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug } = await params;
  const { session_id: sessionId, to } = await searchParams;
  const billing = `/app/${orgSlug}/billing`;
  const { ctx } = await pageOrg(orgSlug, billing);
  const back = orgReturnPath(to, orgSlug);
  const r = await confirmCheckout(ctx, sessionId).catch(() => null);
  if (back && r?.status === 'complete' && r.plan) {
    const url = new URL(back, 'http://return.invalid');
    // The upgrade prompt on that page tells the person that it worked (components/UpgradePrompt.tsx)
    url.searchParams.set('upgraded', r.plan);
    redirect(`${url.pathname}${url.search}${url.hash}`);
  }
  if (typeof sessionId !== 'string') redirect(billing);
  redirect(`${billing}?checkout=success&session_id=${encodeURIComponent(sessionId)}`);
}
