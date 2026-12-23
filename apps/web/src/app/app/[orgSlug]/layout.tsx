import type { ReactNode } from 'react';
import { AdminShell } from '@/components/AdminNav';
import { getT } from '@/i18n/server';
import { getDb } from '@/server/db/client';
import { loadEntitlements, type Entitlements } from '@/server/billing/entitlements';
import { getConfig } from '@/server/config';
import { pageOrg, twoFactorPage } from '@/server/page-auth';
import { can } from '@/server/authz';
import { inOrg, listMyOrgs } from '@/server/services/context';
import { countPendingReviews } from '@/server/services/reviews';
import '../../admin.css';
import '../../../site-renderer/site.css';

export default async function OrgLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const { user, my, ctx } = await pageOrg(orgSlug, `/app/${orgSlug}`);
  const orgs = await listMyOrgs(getDb(), user.id);
  const { entitlements, pendingReviews } = await inOrg(ctx, async (tx) => ({
    entitlements: await loadEntitlements(tx, ctx.orgId),
    pendingReviews: await countPendingReviews(tx, ctx.orgId),
  }));
  const { t, dt } = await getT(user);
  const banners = [
    deletionBanner(entitlements, orgSlug, t, dt) ??
      (getConfig().BILLING_DRIVER === 'none' ? null : contractBanner(entitlements, orgSlug, t, dt)),
    twoFactorBanner(user.twoFactorEnabled ? null : my.org.requireTwoFactorFrom, orgSlug, t, dt),
  ].filter((b) => b !== null);
  return (
    <AdminShell
      orgSlug={orgSlug}
      orgs={orgs.map((o) => ({ slug: o.org.slug, name: o.org.name }))}
      userName={user.displayName}
      canViewAudit={can(ctx.role, 'audit.view')}
      pendingReviews={pendingReviews}
      banner={
        banners.length > 0 &&
        banners.map((banner) => (
          <div
            key={banner.testId}
            role="alert"
            className={`adm-alert adm-alert--${banner.kind} billing-banner`}
            data-testid={banner.testId}
          >
            <span>{banner.text}</span>
            <a className="adm-btn adm-btn--small" href={banner.href}>
              {banner.linkLabel}
            </a>
          </div>
        ))
      }
    >
      {children}
    </AdminShell>
  );
}

type T = Awaited<ReturnType<typeof getT>>['t'];
type Dt = Awaited<ReturnType<typeof getT>>['dt'];

const day = (d: Date | null, dt: Dt) => (d ? dt(d, { style: 'long', dateOnly: true }) : '');

interface Banner {
  testId: 'contract-banner' | 'two-factor-banner';
  text: string;
  kind: 'warn' | 'error';
  href: string;
  linkLabel: string;
}

/** 組織の削除の予定を、組織のすべての画面の上部に知らせる（M09） */
function deletionBanner(e: Entitlements, orgSlug: string, t: T, dt: Dt): Banner | null {
  if (!e.deletionScheduledFor) return null;
  const at = dt(e.deletionScheduledFor, { style: 'long' });
  return {
    testId: 'contract-banner',
    kind: 'error',
    text: t('nav.deletionBanner', { at }),
    href: `/app/${orgSlug}/settings`,
    linkLabel: t('nav.deletionLink'),
  };
}

/** 支払いの遅れ・制限・契約の終了を、組織のすべての画面の上部に知らせる（M08） */
function contractBanner(e: Entitlements, orgSlug: string, t: T, dt: Dt): Banner | null {
  const billing = {
    testId: 'contract-banner' as const,
    href: `/app/${orgSlug}/billing`,
    linkLabel: t('nav.billingLink'),
  };
  if (e.state === 'past_due')
    return { ...billing, kind: 'warn', text: t('nav.pastDue', { date: day(e.graceUntil, dt) }) };
  if (e.state === 'restricted') return { ...billing, kind: 'error', text: t('nav.restricted') };
  if (e.state === 'ended')
    return {
      ...billing,
      kind: 'error',
      text: e.purged ? t('nav.endedPurged') : t('nav.ended', { date: day(e.purgeAfter, dt) }),
    };
  return null;
}

/** Members without two-factor login, before the organization keeps them out */
function twoFactorBanner(from: Date | null, orgSlug: string, t: T, dt: Dt): Banner | null {
  if (!from) return null;
  return {
    testId: 'two-factor-banner',
    kind: 'warn',
    text: t('security.org.banner', { date: dt(from, { style: 'long' }) }),
    href: twoFactorPage(`/app/${orgSlug}`),
    linkLabel: t('security.twoFactor.setUp'),
  };
}
