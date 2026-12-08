import type { Metadata } from 'next';
import Link from 'next/link';
import { can } from '@/server/authz';
import { orNotFound, pageOrg } from '@/server/page-auth';
import { getSite } from '@/server/services/sites';
import { PublishClient } from './PublishClient';

export const metadata: Metadata = { title: '公開' };

export default async function PublishPage({
  params,
}: {
  params: Promise<{ orgSlug: string; siteId: string }>;
}) {
  const { orgSlug, siteId } = await params;
  const { my, ctx, user } = await pageOrg(orgSlug, `/app/${orgSlug}/sites/${siteId}/publish`);
  const site = await orNotFound(getSite(ctx, siteId));
  return (
    <main className="adm-main adm-stack">
      <div className="adm-row" style={{ justifyContent: 'space-between' }}>
        <h1 className="adm-h1" style={{ margin: 0 }}>
          公開：{site.name}
        </h1>
        <Link className="adm-btn" href={`/app/${orgSlug}/sites/${siteId}`}>
          制作スタジオへ
        </Link>
      </div>
      <p className="adm-muted">
        下書きを確認してから公開します。公開版は作成が終わってから切り替わり、失敗・中止しても配信中の公開版はそのままです。過去の公開版へはすぐに戻せます。
      </p>
      <PublishClient
        orgId={my.org.id}
        siteId={siteId}
        canPublish={can(my.role, 'site.publish')}
        canEdit={can(my.role, 'site.edit')}
        canApprove={can(my.role, 'site.approve')}
        meId={user.id}
      />
    </main>
  );
}
