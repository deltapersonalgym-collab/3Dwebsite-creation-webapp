// Written by `pnpm stills:build home`. Do not edit.
import type { Still, StillKind } from '@/site-renderer/scene/stills';

/** The first view, the sample picture, the first of the objects that carry it, and the last view. */
export type HomeStill = StillKind | 'sample' | `${'pictures' | 'closing'}-${StillKind}`;

/** What the pictures in public/stills/home were made from, and their sizes. */
export const HOME_STILLS: Record<HomeStill, [hash: string, width: number, height: number]> = {
  wide: ['90ab24d9dd2c', 3240, 1440],
  phone: ['2ddec691c930', 1125, 2700],
  sample: ['8a60765caac9', 1400, 1400],
  'pictures-wide': ['df78cea829ea', 3240, 1440],
  'pictures-phone': ['cc1f4348a4a3', 1125, 2700],
  'closing-wide': ['ebbd7bf4f128', 3008, 1408],
  'closing-phone': ['825f584d53e9', 1125, 2700],
};

export function homeStill(name: HomeStill): Still {
  const [hash, width, height] = HOME_STILLS[name];
  return { url: `/stills/home/${name}-${hash}.webp`, width, height };
}
