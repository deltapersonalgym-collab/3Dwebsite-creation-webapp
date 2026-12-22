import type { AssetRef } from '@mirai/site-schema';

/** Where members of an organization read an uploaded file. `thumb` is the small version of an image. */
export function assetFileUrl(orgId: string, ref: AssetRef, thumb = false): string {
  const q = [ref.version && `v=${ref.version}`, thumb && 'thumb=1'].filter(Boolean).join('&');
  return `/api/v1/orgs/${orgId}/assets/${ref.assetId}/file${q ? `?${q}` : ''}`;
}
