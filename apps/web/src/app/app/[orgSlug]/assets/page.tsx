import type { Metadata } from 'next';
import { getT } from '@/i18n/server';
import { can } from '@/server/authz';
import { getConfig } from '@/server/config';
import { pageOrg } from '@/server/page-auth';
import { listAssets, LIST_LIMIT } from '@/server/services/assets';
import { toAsset } from './asset';
import { AssetsClient } from './AssetsClient';
import './assets.css';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('content.assets.title') };
}

export default async function AssetsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ asset?: string }>;
}) {
  const { orgSlug } = await params;
  const { asset } = await searchParams;
  const { my, ctx } = await pageOrg(orgSlug, `/app/${orgSlug}/assets`);
  const rows = (await listAssets(ctx)).map(toAsset);
  return (
    <AssetsClient
      orgId={my.org.id}
      orgSlug={orgSlug}
      canEdit={can(my.role, 'asset.upload')}
      maxBytes={getConfig().UPLOAD_MAX_BYTES}
      rows={rows}
      cut={rows.length === LIST_LIMIT}
      initial={rows.some((a) => a.id === asset) ? asset! : null}
    />
  );
}
