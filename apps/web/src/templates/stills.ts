// Written by `pnpm stills:build templates`. Do not edit.
import type { Still, StillKind } from '@/site-renderer/scene/stills';
import type { TemplateKey } from './index';

/** What the pictures in public/stills/templates were made from, and their sizes. */
export const TEMPLATE_STILLS: Record<
  TemplateKey,
  Record<StillKind, [hash: string, width: number, height: number]>
> = {
  launch: { wide: ['96d594d0d454', 3240, 1440], phone: ['2738b44a8249', 1125, 2700] },
  story: { wide: ['c56116a50085', 3240, 1440], phone: ['1f6816b1a8ce', 1125, 2700] },
  app: { wide: ['3e00351c0c74', 3240, 1440], phone: ['35b524575077', 1125, 2700] },
  shop: { wide: ['874fe045aeb4', 3240, 1440], phone: ['1a3554d08f6f', 1125, 2700] },
  studio: { wide: ['4a1aa489afbd', 3240, 1440], phone: ['8ab90e6d7536', 1125, 2700] },
  corporate: { wide: ['7e8001819d08', 3240, 1440], phone: ['a7239d4caf1a', 1125, 2700] },
  showroom: { wide: ['0f6a84827707', 3008, 1408], phone: ['089596a96134', 1125, 2700] },
  event: { wide: ['7bb46bcdcbd3', 3240, 1440], phone: ['b4e62cd960b7', 1125, 2700] },
};

export function templateStill(key: TemplateKey, kind: StillKind): Still {
  const [hash, width, height] = TEMPLATE_STILLS[key][kind];
  return { url: `/stills/templates/${key}-${kind}-${hash}.webp`, width, height };
}
