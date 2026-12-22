// Written by `pnpm stills:build home`. Do not edit.
import type { Still, StillKind } from '@/site-renderer/scene/stills';

/** What the pictures in public/stills/home were made from, and their sizes. */
export const HOME_STILLS: Record<StillKind, [hash: string, width: number, height: number]> = {
  wide: ['90ab24d9dd2c', 3240, 1440],
  phone: ['2ddec691c930', 1125, 2700],
};

export function homeStill(kind: StillKind): Still {
  const [hash, width, height] = HOME_STILLS[kind];
  return { url: `/stills/home/${kind}-${hash}.webp`, width, height };
}
