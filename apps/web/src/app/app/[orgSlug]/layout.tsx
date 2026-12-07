import Link from 'next/link';
import type { ReactNode } from 'react';
import { AdminNav } from '@/components/AdminNav';
import { getDb } from '@/server/db/client';
import { pageOrg } from '@/server/page-auth';
import { listMyOrgs } from '@/server/services/context';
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
  const { user } = await pageOrg(orgSlug, `/app/${orgSlug}`);
  const orgs = await listMyOrgs(getDb(), user.id);
  return (
    <div className="adm">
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
      {children}
    </div>
  );
}
