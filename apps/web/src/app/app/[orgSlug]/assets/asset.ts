import type { IconName } from '@/components/Icon';
import type { Asset as AssetRow, AssetVersion } from '@/server/db/schema';

export type Kind = AssetRow['kind'];
export type Rights = AssetRow['rights'];

/** A file of the library, as this page shows it: what is known about it, and its latest version */
export interface Asset {
  id: string;
  name: string;
  kind: Kind;
  rights: Rights;
  source: string | null;
  credit: string | null;
  usageTerms: string | null;
  updatedAt: string;
  version: number;
  contentType: string;
  size: number;
  width: number | null;
  height: number | null;
  model: { triangles: number; animations: number } | null;
}

/** As rows of the database, or the same as JSON from the API */
type Json<T> = { [K in keyof T]: T[K] extends Date ? Date | string : T[K] };
export type Facts = Json<
  Pick<AssetRow, 'id' | 'name' | 'kind' | 'rights' | 'source' | 'credit' | 'usageTerms'> &
    Pick<AssetRow, 'updatedAt'>
>;
export interface Stored {
  asset: Facts;
  version: Pick<AssetVersion, 'version' | 'contentType' | 'size' | 'width' | 'height' | 'details'>;
}

export const factsOf = ({ id, name, kind, rights, source, credit, usageTerms, ...a }: Facts) => ({
  id,
  name,
  kind,
  rights,
  source,
  credit,
  usageTerms,
  updatedAt: new Date(a.updatedAt).toISOString(),
});

export function toAsset({ asset, version: v }: Stored): Asset {
  return {
    ...factsOf(asset),
    version: v.version,
    contentType: v.contentType,
    size: v.size,
    width: v.width,
    height: v.height,
    model: v.details?.model
      ? {
          triangles: v.details.model.triangles,
          animations: v.details.model.animations.length,
        }
      : null,
  };
}

export const KINDS: Kind[] = ['image', 'model', 'video', 'document', 'font'];

export const SYMBOL: Record<Kind, IconName> = {
  image: 'image',
  model: 'cube',
  video: 'play',
  document: 'pages',
  font: 'text',
};

/** What the browser offers when files are chosen. The server decides by the content */
export const ACCEPT: Record<Kind, string> = {
  image: 'image/png,image/jpeg,image/webp,image/avif,image/gif,image/svg+xml',
  model: '.glb,model/gltf-binary',
  video: 'video/mp4',
  document: 'application/pdf',
  font: '.woff2,font/woff2',
};

const FORMATS: Record<string, string> = {
  'image/png': 'PNG',
  'image/jpeg': 'JPEG',
  'image/webp': 'WebP',
  'image/avif': 'AVIF',
  'image/gif': 'GIF',
  'image/svg+xml': 'SVG',
  'model/gltf-binary': 'GLB',
  'video/mp4': 'MP4',
  'application/pdf': 'PDF',
  'font/woff2': 'WOFF2',
};
export const formatOf = (contentType: string) => FORMATS[contentType] ?? contentType;

/** A guess from the name and the type, until the server has looked inside */
export function kindOf(file: File): Kind {
  if (file.type.startsWith('image/')) return 'image';
  if (file.type.startsWith('video/')) return 'video';
  if (/\.(glb|gltf)$/i.test(file.name)) return 'model';
  return /\.(woff2?|ttf|otf)$/i.test(file.name) ? 'font' : 'document';
}

/** The address of one version never changes its content, so the browser may keep it */
export const fileUrl = (api: string, id: string, version: number, thumb = false) =>
  `${api}/${id}/file?v=${version}${thumb ? '&thumb=1' : ''}`;
