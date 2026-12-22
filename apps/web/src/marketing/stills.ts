// Written by `pnpm stills:build home`. Do not edit.
import type { Still, StillKind } from '@/site-renderer/scene/stills';

/** The first view, the sample picture, the first of the objects that carry it, and the last view. */
export type HomeStill = StillKind | 'sample' | `${'pictures' | 'closing'}-${StillKind}`;

/** What the pictures in public/stills/home were made from, and their sizes. */
export const HOME_STILLS: Record<HomeStill, [hash: string, width: number, height: number]> = {
  wide: ['90ab24d9dd2c', 3240, 1440],
  phone: ['2ddec691c930', 1125, 2700],
  sample: ['8a60765caac9', 1400, 1400],
  'pictures-wide': ['f47d0464c945', 3240, 1440],
  'pictures-phone': ['e832728da89e', 1125, 2700],
  'closing-wide': ['7a3ddf39eafa', 3008, 1408],
  'closing-phone': ['954b5fb31f83', 1125, 2700],
};

export function homeStill(name: HomeStill): Still {
  const [hash, width, height] = HOME_STILLS[name];
  return { url: `/stills/home/${name}-${hash}.webp`, width, height };
}
