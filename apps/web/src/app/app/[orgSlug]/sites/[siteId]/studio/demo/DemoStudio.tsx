'use client';

import { defaultLang, type SiteDocument, type SiteLang } from '@mirai/site-schema';
import { useMemo, useState } from 'react';
import { useT } from '@/i18n/client';
import type { Stills } from '@/site-renderer/scene/stills';
import type { ScreenSize } from '../embed';
import type { DemoHandle } from './Handle';
import { LocalStudio } from './LocalStudio';
import { newWork } from './work';

export type { DemoHandle, FrameBox } from './Handle';

export interface DemoStudioProps {
  /** The site to start with. Later values are ignored: from then on it is the visitor's. */
  document: SiteDocument;
  /** The product has AI. */
  ai: boolean;
  /** Language of the site to show first. The interface follows the page (I18nProvider). */
  lang?: SiteLang;
  /** Fills its container instead of the window, and leaves the page around alone. */
  embedded?: boolean;
  /**
   * False while the page around only shows the studio: everything in it is inert, and its 3D moves
   * as on the published page. Only for `embedded`.
   */
  active?: boolean;
  /** Window of the visitor. A computer page is laid out for it. Only for `embedded`. */
  screen?: ScreenSize;
  /** Pictures of the 3D in the document, by scene. They are shown until the 3D runs. */
  stills?: Record<string, Stills>;
  /** The visitor has a session. What needs an account leads there, and not to the sign-up. */
  signedIn?: boolean;
  /** Called once, when the page on the canvas has really been drawn, with its 3D. */
  onReady?: (handle: DemoHandle) => void;
}

/**
 * The studio as a part of another page: one element that fills its container. What the visitor
 * changes in it is kept in their browser, and goes on at `/try` or in an account.
 */
export function DemoStudio({
  document: site,
  ai,
  lang,
  embedded = false,
  active = true,
  screen,
  stills,
  signedIn,
  onReady,
}: DemoStudioProps) {
  const t = useT();
  const [work] = useState(() =>
    newWork({
      template: null,
      lang: lang ?? defaultLang(site),
      document: site,
      summary: t('demo.revision.created'),
    }),
  );
  const [width, height] = [screen?.width, screen?.height];
  const embed = useMemo(
    () =>
      embedded ? { active, screen: width && height ? { width, height } : undefined } : undefined,
    [embedded, active, width, height],
  );
  return (
    <LocalStudio
      ai={ai}
      work={work}
      stored={false}
      home={null}
      setLocale={null}
      signedIn={signedIn}
      stills={stills}
      embed={embed}
      onReady={onReady}
    />
  );
}
