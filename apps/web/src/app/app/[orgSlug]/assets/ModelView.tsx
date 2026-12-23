'use client';

import { createScene } from '@mirai/site-schema';
import { useMemo } from 'react';
import { useLocale } from '@/i18n/client';
import { SceneBlock } from '@/site-renderer/scene/SceneBlock';
import { SITE_STRINGS } from '@/site-renderer/strings';

const COLORS = { primary: '#ffffff', surface: '#151515', text: '#f4f4f4' };

/** The model itself, in the light of a studio. It turns when it is dragged, and stands still otherwise */
export function ModelView({
  id,
  version,
  name,
  url,
}: {
  id: string;
  version: number;
  name: string;
  url: string;
}) {
  const lang = useLocale();
  const scene = useMemo(() => {
    const s = createScene('product_turntable', name, lang);
    return {
      ...s,
      model: { asset: { assetId: id, version } },
      camera: { ...s.camera, distance: 3.4 },
      motion: { ...s.motion, autoRotate: false },
      background: { color: COLORS.surface, transparent: true },
    };
  }, [id, version, name, lang]);
  return (
    <SceneBlock
      scene={scene}
      modelUrl={url}
      posterUrl={null}
      illustrative={false}
      hotspotHrefs={{}}
      colors={COLORS}
      preview
      strings={SITE_STRINGS[lang].scene}
    />
  );
}
