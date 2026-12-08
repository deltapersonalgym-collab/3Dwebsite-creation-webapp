import type { Metadata } from 'next';
import Link from 'next/link';
import { can } from '@/server/authz';
import { orNotFound, pageOrg } from '@/server/page-auth';
import { FACT_CATEGORY_LABELS } from '@/server/services/facts';
import { getSite } from '@/server/services/sites';
import { FactsClient } from './FactsClient';

export const metadata: Metadata = { title: '事業情報' };

export default async function FactsPage({
  params,
}: {
  params: Promise<{ orgSlug: string; siteId: string }>;
}) {
  const { orgSlug, siteId } = await params;
  const { my, ctx } = await pageOrg(orgSlug, `/app/${orgSlug}/sites/${siteId}/facts`);
  const site = await orNotFound(getSite(ctx, siteId));
  return (
    <main className="adm-main adm-stack">
      <div className="adm-row" style={{ justifyContent: 'space-between' }}>
        <h1 className="adm-h1" style={{ margin: 0 }}>
          事業情報：{site.name}
        </h1>
        <Link className="adm-btn" href={`/app/${orgSlug}/sites/${siteId}`}>
          制作スタジオへ
        </Link>
      </div>
      <p className="adm-muted">
        業種・訪問者像・製品やサービス・所在地・連絡先・目標などを登録します。各項目に出典と確認状態を持ち、未確認の価格・実績はAIの生成や公開ページに使いません。
      </p>
      <FactsClient
        orgId={my.org.id}
        siteId={siteId}
        canEdit={can(my.role, 'site.edit')}
        canVerify={can(my.role, 'facts.verify')}
        canApprove={can(my.role, 'site.approve')}
        canPublish={can(my.role, 'site.publish')}
        categoryLabels={FACT_CATEGORY_LABELS}
      />
    </main>
  );
}
