import type { Metadata } from 'next';
import Link from 'next/link';
import { can } from '@/server/authz';
import { orNotFound, pageOrg } from '@/server/page-auth';
import { getSite } from '@/server/services/sites';
import { FormsClient } from './FormsClient';

export const metadata: Metadata = { title: 'フォーム' };

export default async function FormsPage({
  params,
}: {
  params: Promise<{ orgSlug: string; siteId: string }>;
}) {
  const { orgSlug, siteId } = await params;
  const { my, ctx } = await pageOrg(orgSlug, `/app/${orgSlug}/sites/${siteId}/forms`);
  const site = await orNotFound(getSite(ctx, siteId));
  const canView = can(my.role, 'forms.view');
  return (
    <main className="adm-main adm-stack">
      <div className="adm-row" style={{ justifyContent: 'space-between' }}>
        <h1 className="adm-h1" style={{ margin: 0 }}>
          フォーム：{site.name}
        </h1>
        <Link className="adm-btn" href={`/app/${orgSlug}/sites/${siteId}`}>
          制作スタジオへ
        </Link>
      </div>
      <p className="adm-muted">
        公開ページのお問い合わせ・資料請求の受信内容と、通知メール・CRM
        連携・資料の送付の状況を確認します。受信内容は送り先の設定や送信の失敗にかかわらず、ここに必ず残ります。
      </p>
      {canView ? (
        <FormsClient
          orgId={my.org.id}
          orgSlug={orgSlug}
          siteId={siteId}
          canManage={can(my.role, 'forms.manage')}
        />
      ) : (
        <div role="alert" className="adm-alert adm-alert--warn">
          受信内容には個人情報が含まれるため、閲覧できるのは所有者・管理者・編集者だけです。
        </div>
      )}
    </main>
  );
}
