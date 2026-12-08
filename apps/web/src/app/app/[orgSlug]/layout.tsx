import Link from 'next/link';
import type { ReactNode } from 'react';
import { AdminNav } from '@/components/AdminNav';
import { getDb } from '@/server/db/client';
import { loadEntitlements, type Entitlements } from '@/server/billing/entitlements';
import { getConfig } from '@/server/config';
import { pageOrg } from '@/server/page-auth';
import { inOrg, listMyOrgs } from '@/server/services/context';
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
  const contract =
    getConfig().BILLING_DRIVER === 'none'
      ? null
      : await inOrg(ctx, (tx) => loadEntitlements(tx, ctx.orgId));
  const banner = contract ? contractBanner(contract) : null;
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
        />
      </header>
      {banner && (
        <div
          role="alert"
          className={`adm-alert adm-alert--${banner.kind} billing-banner`}
          data-testid="contract-banner"
        >
          <span>{banner.text}</span>
          <a className="adm-btn adm-btn--small" href={`/app/${orgSlug}/billing`}>
            契約・請求を開く
          </a>
        </div>
      )}
      {children}
    </div>
  );
}

const day = (d: Date | null) =>
  d ? d.toLocaleDateString('ja-JP', { dateStyle: 'long', timeZone: 'Asia/Tokyo' }) : '';

/** 支払いの遅れ・制限・契約の終了を、組織のすべての画面の上部に知らせる（M08） */
function contractBanner(e: Entitlements): { text: string; kind: 'warn' | 'error' } | null {
  if (e.state === 'past_due')
    return {
      kind: 'warn',
      text: `お支払いを確認できませんでした。${day(e.graceUntil)}までに支払い方法を更新してください。期限を過ぎると公開・AI・追加を止めます。`,
    };
  if (e.state === 'restricted')
    return {
      kind: 'error',
      text: 'お支払いが確認できないため、公開・AI・追加を止めています（公開中のサイトの表示と編集は続けられます）。',
    };
  if (e.state === 'ended')
    return {
      kind: 'error',
      text: e.purged
        ? '契約が終了し、保持期間を過ぎたためサイト・素材を削除しました。'
        : `契約が終了しました。公開サイトは停止中で、管理画面は閲覧のみです。${day(e.purgeAfter)}にサイト・素材を削除します。`,
    };
  return null;
}
