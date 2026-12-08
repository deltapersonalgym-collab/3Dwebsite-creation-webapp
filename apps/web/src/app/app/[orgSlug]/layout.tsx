import Link from 'next/link';
import type { ReactNode } from 'react';
import { AdminNav } from '@/components/AdminNav';
import { getDb } from '@/server/db/client';
import { loadEntitlements, type Entitlements } from '@/server/billing/entitlements';
import { getConfig } from '@/server/config';
import { pageOrg } from '@/server/page-auth';
import { can } from '@/server/authz';
import { inOrg, listMyOrgs } from '@/server/services/context';
import { countPendingReviews } from '@/server/services/reviews';
import { PRODUCT_NAME } from '@/lib/brand';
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
  const { user, ctx } = await pageOrg(orgSlug, `/app/${orgSlug}`);
  const orgs = await listMyOrgs(getDb(), user.id);
  const { entitlements, pendingReviews } = await inOrg(ctx, async (tx) => ({
    entitlements: await loadEntitlements(tx, ctx.orgId),
    pendingReviews: await countPendingReviews(tx, ctx.orgId),
  }));
  const banner =
    deletionBanner(entitlements, orgSlug) ??
    (getConfig().BILLING_DRIVER === 'none' ? null : contractBanner(entitlements, orgSlug));
  return (
    <div className={banner ? 'adm adm--banner' : 'adm'}>
      <header className="adm-top">
        <Link className="adm-top__brand" href="/app">
          {PRODUCT_NAME}
        </Link>
        <AdminNav
          orgSlug={orgSlug}
          orgs={orgs.map((o) => ({ slug: o.org.slug, name: o.org.name }))}
          userName={user.displayName}
          canViewAudit={can(ctx.role, 'audit.view')}
          pendingReviews={pendingReviews}
        />
      </header>
      {banner && (
        <div
          role="alert"
          className={`adm-alert adm-alert--${banner.kind} billing-banner`}
          data-testid="contract-banner"
        >
          <span>{banner.text}</span>
          <a className="adm-btn adm-btn--small" href={banner.href}>
            {banner.linkLabel}
          </a>
        </div>
      )}
      {children}
    </div>
  );
}

const day = (d: Date | null) =>
  d ? d.toLocaleDateString('ja-JP', { dateStyle: 'long', timeZone: 'Asia/Tokyo' }) : '';

interface Banner {
  text: string;
  kind: 'warn' | 'error';
  href: string;
  linkLabel: string;
}

/** 組織の削除の予定を、組織のすべての画面の上部に知らせる（M09） */
function deletionBanner(e: Entitlements, orgSlug: string): Banner | null {
  if (!e.deletionScheduledFor) return null;
  const at = e.deletionScheduledFor.toLocaleString('ja-JP', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Asia/Tokyo',
  });
  return {
    kind: 'error',
    text: `この組織は${at}に削除されます。それまで管理画面は閲覧のみで、公開サイトは停止中です。所有者は組織の設定から取り消せます。`,
    href: `/app/${orgSlug}/settings`,
    linkLabel: '組織の設定を開く',
  };
}

/** 支払いの遅れ・制限・契約の終了を、組織のすべての画面の上部に知らせる（M08） */
function contractBanner(e: Entitlements, orgSlug: string): Banner | null {
  const billing = { href: `/app/${orgSlug}/billing`, linkLabel: '契約・請求を開く' };
  if (e.state === 'past_due')
    return {
      ...billing,
      kind: 'warn',
      text: `お支払いを確認できませんでした。${day(e.graceUntil)}までに支払い方法を更新してください。期限を過ぎると公開・AI・追加を止めます。`,
    };
  if (e.state === 'restricted')
    return {
      ...billing,
      kind: 'error',
      text: 'お支払いが確認できないため、公開・AI・追加を止めています（公開中のサイトの表示と編集は続けられます）。',
    };
  if (e.state === 'ended')
    return {
      ...billing,
      kind: 'error',
      text: e.purged
        ? '契約が終了し、保持期間を過ぎたためサイト・素材を削除しました。'
        : `契約が終了しました。公開サイトは停止中で、管理画面は閲覧のみです。${day(e.purgeAfter)}にサイト・素材を削除します。`,
    };
  return null;
}
