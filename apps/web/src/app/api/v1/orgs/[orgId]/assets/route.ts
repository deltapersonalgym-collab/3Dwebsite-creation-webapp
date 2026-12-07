import { api, requireOrg } from '@/server/http';
import { listAssets, uploadAsset } from '@/server/services/assets';
import { readUpload } from '@/server/upload';

type P = { orgId: string };
const KINDS = ['image', 'model', 'video', 'document', 'font'] as const;

export const GET = api<P>(async (req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  const siteId = req.nextUrl.searchParams.get('siteId') ?? undefined;
  const kindParam = req.nextUrl.searchParams.get('kind');
  const kind = KINDS.find((k) => k === kindParam);
  return { assets: await listAssets(ctx, { siteId, kind }) };
});

/** multipart: file と name / rights / source / credit / usageTerms / siteId */
export const POST = api<P>(async (req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'asset.upload');
  const { bytes, filename, fields } = await readUpload(req);
  const meta = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== ''));
  return uploadAsset(ctx, { bytes, filename }, meta);
});
