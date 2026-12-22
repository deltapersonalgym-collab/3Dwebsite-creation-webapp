'use client';

import type { SiteDocument } from '@mirai/site-schema';
import {
  DemoStudio,
  type DemoHandle,
} from '@/app/app/[orgSlug]/sites/[siteId]/studio/demo/DemoStudio';
import {
  nearestAngles,
  transformAt,
  transformChanges,
} from '@/app/app/[orgSlug]/sites/[siteId]/studio/scene-ops';
import { I18nProvider } from '@/i18n/client';
import type { UiLocale } from '@/i18n/locales';
import type { Messages } from '@/i18n/messages';
import type { Stills } from '@/site-renderer/scene/stills';

export type { DemoHandle };
export interface EditorProps {
  lang: UiLocale;
  document: SiteDocument;
  /** Pictures of the 3D of the first page. */
  stills: Stills;
  texts: Messages;
  /** Window of the visitor. */
  screen: { width: number; height: number };
  active: boolean;
  onReady: (handle: DemoHandle) => void;
}

/** The studio of the product, on the front page. Loaded only where there is room for it. */
export function Editor({
  lang,
  document: site,
  stills,
  texts,
  screen,
  active,
  onReady,
}: EditorProps) {
  const scene = site.pages[0]?.scene;
  return (
    <I18nProvider locale={lang} messages={texts}>
      <DemoStudio
        document={site}
        lang={lang}
        embedded
        active={active}
        screen={screen}
        stills={scene && { [scene.id]: stills }}
        onReady={onReady}
      />
    </I18nProvider>
  );
}

/** Writes how an object was turned on the page around the studio, as the studio itself would. */
export function saveTurn(handle: DemoHandle, id: string, rotation: [number, number, number]) {
  const page = handle.store.get().doc.pages.find((p) => p.scene?.objects?.some((o) => o.id === id));
  const scene = page?.scene;
  const before = scene && transformAt(scene, id, 0)?.rotation;
  if (!scene || !before) return;
  const next = nearestAngles(rotation, before);
  if (next.every((v, i) => Math.abs(v - before[i]!) < 0.01)) return;
  const changes = transformChanges(scene, id, 0, { rotation: next });
  if (changes) handle.store.commit([{ op: 'update_scene', pageId: page.id, changes }]);
}
