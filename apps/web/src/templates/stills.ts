// Written by `pnpm stills:build templates`. Do not edit.
import type { Still, StillKind } from '@/site-renderer/scene/stills';
import type { TemplateKey } from './index';

/** What the pictures in public/stills/templates were made from, and their sizes. */
export const TEMPLATE_STILLS: Record<
  TemplateKey,
  Record<StillKind, [hash: string, width: number, height: number]>
> = {
  launch: { wide: ['51f7553db710', 3240, 1440], phone: ['2e2ccdf300d1', 1125, 2700] },
  story: { wide: ['b1d6b0db7d5b', 3240, 1440], phone: ['91311027bc3b', 1125, 2700] },
  app: { wide: ['8865477f95da', 3240, 1440], phone: ['9959f7cbe808', 1125, 2700] },
  shop: { wide: ['61e76ab2b39b', 3240, 1440], phone: ['512bb0af4df3', 1125, 2700] },
  studio: { wide: ['c87b35b2ddb9', 3240, 1440], phone: ['8134086e24fd', 1125, 2700] },
  corporate: { wide: ['080af8d6a170', 3240, 1440], phone: ['73eb2887c727', 1125, 2700] },
  showroom: { wide: ['72913fd27449', 3008, 1408], phone: ['58dec0c2ae40', 1125, 2700] },
  event: { wide: ['0e5cfc49381a', 3240, 1440], phone: ['f31578aef3c1', 1125, 2700] },
};

export function templateStill(key: TemplateKey, kind: StillKind): Still {
  const [hash, width, height] = TEMPLATE_STILLS[key][kind];
  return { url: `/stills/templates/${key}-${kind}-${hash}.webp`, width, height };
}
