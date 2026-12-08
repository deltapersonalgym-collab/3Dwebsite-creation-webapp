import type { Metadata } from 'next';
import Link from 'next/link';
import { can } from '@/server/authz';
import { orNotFound, pageOrg } from '@/server/page-auth';
import { getSite } from '@/server/services/sites';
import { ExtensionsClient } from './ExtensionsClient';

export const metadata: Metadata = { title: '拡張' };

export default async function SiteExtensionsPage({
  params,
}: {
  params: Promise<{ orgSlug: string; siteId: string }>;
}) {
  const { orgSlug, siteId } = await params;
  const { my, ctx } = await pageOrg(orgSlug, `/app/${orgSlug}/sites/${siteId}/extensions`);
  const site = await orNotFound(getSite(ctx, siteId));
  const canManage = can(my.role, 'extensions.manage');
  return (
    <main className="adm-main adm-stack">
      <div className="adm-row" style={{ justifyContent: 'space-between' }}>
        <h1 className="adm-h1" style={{ margin: 0 }}>
          拡張：{site.name}
        </h1>
        <Link className="adm-btn" href={`/app/${orgSlug}/sites/${siteId}`}>
          制作スタジオへ
        </Link>
      </div>
      <p className="adm-muted">
        外部の事業者が作った機能（予約・カレンダー・計測・CRM
        連携など）をサイトに追加します。拡張は同意した権限の範囲でだけサイトのデータを使え、止まっても公開ページは代わりの表示で配信を続けます。
      </p>
      {!canManage && (
        <div role="note" className="adm-alert adm-alert--warn">
          拡張の導入・設定・削除ができるのは所有者・管理者だけです。状態は確認できます。
        </div>
      )}
      <ExtensionsClient orgId={my.org.id} siteId={siteId} canManage={canManage} />
    </main>
  );
}
