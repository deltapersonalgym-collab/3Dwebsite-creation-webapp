import type { Metadata } from 'next';
import { can } from '@/server/authz';
import { pageOrg } from '@/server/page-auth';
import { listSites } from '@/server/services/sites';
import { CreateSiteForm } from './CreateSiteForm';

export const metadata: Metadata = { title: 'サイト' };

export default async function SitesPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const { my, ctx } = await pageOrg(orgSlug, `/app/${orgSlug}`);
  const sites = await listSites(ctx);
  return (
    <main className="adm-main adm-stack">
      <h1 className="adm-h1">{my.org.name} のサイト</h1>
      {can(my.role, 'site.create') && <CreateSiteForm orgId={my.org.id} orgSlug={orgSlug} />}
      {sites.length === 0 ? (
        <p className="adm-muted">まだサイトがありません。</p>
      ) : (
        <ul className="adm-list" aria-label="サイト一覧">
          {sites.map((s) => (
            <li key={s.id} className="adm-card adm-row" style={{ justifyContent: 'space-between' }}>
              <div>
                <strong>{s.name}</strong>
                <div className="adm-muted">
                  版 {s.draftRevisionNumber}・更新{' '}
                  {s.updatedAt.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}
                </div>
              </div>
              <div className="adm-row">
                <a className="adm-btn" href={`/app/${orgSlug}/sites/${s.id}/facts`}>
                  事業情報
                </a>
                <a className="adm-btn adm-btn--primary" href={`/app/${orgSlug}/sites/${s.id}`}>
                  制作スタジオを開く
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
