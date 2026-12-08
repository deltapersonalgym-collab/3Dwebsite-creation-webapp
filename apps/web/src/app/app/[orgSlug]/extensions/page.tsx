import type { Metadata } from 'next';
import { can } from '@/server/authz';
import { pageOrg } from '@/server/page-auth';
import { extensionApiBase } from '@/server/services/extensions';
import { DeveloperClient } from './DeveloperClient';

export const metadata: Metadata = { title: '拡張の開発' };

export default async function DeveloperExtensionsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const { my } = await pageOrg(orgSlug, `/app/${orgSlug}/extensions`);
  return (
    <main className="adm-main adm-stack">
      <h1 className="adm-h1" style={{ margin: 0 }}>
        拡張の開発
      </h1>
      <p className="adm-muted">
        自社やお客さまのために作った拡張を登録し、運営者の審査に出します。承認された版はカタログに載り、各サイトの管理者が権限に同意して導入できます。作り方は開発者向けの文書（docs/extensions）を参照してください。
      </p>
      {can(my.role, 'extensions.develop') ? (
        <DeveloperClient orgId={my.org.id} apiBase={extensionApiBase()} />
      ) : (
        <div role="alert" className="adm-alert adm-alert--warn">
          拡張の登録・版の提出ができるのは所有者・管理者だけです。
        </div>
      )}
    </main>
  );
}
