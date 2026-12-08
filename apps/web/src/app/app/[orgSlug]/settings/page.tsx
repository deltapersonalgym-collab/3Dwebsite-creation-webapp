import type { Metadata } from 'next';
import { can } from '@/server/authz';
import { pageOrg } from '@/server/page-auth';
import { getDeletionStatus, listExports } from '@/server/services/org-data';
import { SettingsClient } from './SettingsClient';

export const metadata: Metadata = { title: '組織の設定' };

export default async function SettingsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const { my, ctx } = await pageOrg(orgSlug, `/app/${orgSlug}/settings`);
  const canExport = can(my.role, 'org.export');
  const [exports, deletion] = await Promise.all([
    canExport ? listExports(ctx) : Promise.resolve([]),
    getDeletionStatus(ctx),
  ]);
  return (
    <main className="adm-main adm-stack">
      <h1 className="adm-h1">組織の設定</h1>
      <SettingsClient
        org={{
          id: my.org.id,
          name: my.org.name,
          slug: my.org.slug,
          requirePublishApproval: my.org.requirePublishApproval,
        }}
        canManage={can(my.role, 'org.manage')}
        canExport={canExport}
        isOwner={my.role === 'owner'}
        readOnly={!!ctx.readOnly}
        exports={exports}
        deletion={deletion}
      />
    </main>
  );
}
