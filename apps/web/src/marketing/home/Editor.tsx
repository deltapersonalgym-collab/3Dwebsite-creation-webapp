'use client';

import type { SiteDocument } from '@mirai/site-schema';
import { useEffect } from 'react';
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
import { SitePage } from '@/site-renderer/SitePage';
import { firstView } from '../home-document';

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
  ai: boolean;
  signedIn: boolean;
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
  ai,
  signedIn,
  onReady,
}: EditorProps) {
  const scene = site.pages[0]?.scene;
  // The handles for the 3D are the first thing that appears when it opens
  useEffect(() => {
    import('@/app/app/[orgSlug]/sites/[siteId]/studio/scene/SceneTool').catch(() => {});
  }, []);
  return (
    <I18nProvider locale={lang} messages={texts}>
      <DemoStudio
        document={site}
        ai={ai}
        lang={lang}
        embedded
        active={active}
        signedIn={signedIn}
        screen={screen}
        stills={scene && { [scene.id]: stills }}
        onReady={onReady}
      />
    </I18nProvider>
  );
}

/** The first view again, after the visitor has changed it in the studio. */
export function ChangedView({
  handle,
  document: site,
  lang,
  leads,
  signedIn,
}: {
  handle: DemoHandle;
  document: SiteDocument;
  lang: UiLocale;
  leads: Record<string, string>;
  signedIn: boolean;
}) {
  const doc = firstView(site, { lang, known: signedIn });
  return (
    <SitePage
      ctx={{
        doc,
        page: doc.pages[0]!,
        lang,
        mode: 'published',
        bare: true,
        whole: true,
        assetUrl: handle.assetUrl,
        pageHref: (id) => leads[id] ?? '#',
      }}
    />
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
