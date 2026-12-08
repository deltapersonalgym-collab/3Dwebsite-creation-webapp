import type { Metadata } from 'next';
import Link from 'next/link';
import { can } from '@/server/authz';
import { orNotFound, pageOrg } from '@/server/page-auth';
import { getSite } from '@/server/services/sites';
import { InsightsClient } from './InsightsClient';

export const metadata: Metadata = { title: '成果' };

export default async function InsightsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; siteId: string }>;
  searchParams: Promise<{ search?: string }>;
}) {
  const { orgSlug, siteId } = await params;
  const { search } = await searchParams;
  const { my, ctx } = await pageOrg(orgSlug, `/app/${orgSlug}/sites/${siteId}/insights`);
  const site = await orNotFound(getSite(ctx, siteId));
  return (
    <main className="adm-main adm-stack">
      <div className="adm-row" style={{ justifyContent: 'space-between' }}>
        <h1 className="adm-h1" style={{ margin: 0 }}>
          成果：{site.name}
        </h1>
        <Link className="adm-btn" href={`/app/${orgSlug}/sites/${siteId}`}>
          制作スタジオへ
        </Link>
      </div>
      <p className="adm-muted">
        公開ページへの流入、フォームの受信、検索データを、期間と取得元を付けて示します。データがない項目は「データなし」、計測・接続していない項目は「未接続」と表示し、推定で埋めません。順位や問い合わせ数は保証しません。
      </p>
      <InsightsClient
        orgId={my.org.id}
        orgSlug={orgSlug}
        siteId={siteId}
        canManage={can(my.role, 'analytics.manage')}
        canEdit={can(my.role, 'site.edit')}
        searchResult={search ?? null}
      />
    </main>
  );
}
