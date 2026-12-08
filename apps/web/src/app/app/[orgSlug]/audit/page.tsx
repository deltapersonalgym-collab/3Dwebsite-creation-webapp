import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { can } from '@/server/authz';
import { pageOrg } from '@/server/page-auth';
import { listAuditEvents } from '@/server/services/audit-log';
import { listSites } from '@/server/services/sites';
import { AuditClient } from './AuditClient';

export const metadata: Metadata = { title: '監査履歴' };

export default async function AuditPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const { my, ctx } = await pageOrg(orgSlug, `/app/${orgSlug}/audit`);
  if (!can(my.role, 'audit.view')) notFound();
  const [first, sites] = await Promise.all([listAuditEvents(ctx, {}), listSites(ctx)]);
  return (
    <main className="adm-main adm-stack">
      <h1 className="adm-h1">監査履歴</h1>
      <p className="adm-muted">
        誰が・いつ・どのサイトのどの版に何をしたかの記録です。記録は追記のみで、書き換え・削除はできません（組織の削除のときだけ消えます）。担当者の名前とメールアドレスは記録した時点のものです。
      </p>
      <AuditClient
        orgId={my.org.id}
        initial={first}
        sites={sites.map((s) => ({ id: s.id, name: s.name }))}
      />
    </main>
  );
}
