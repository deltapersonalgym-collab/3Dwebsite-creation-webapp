import type { AssetRef, SiteDocument } from '@mirai/site-schema';
import type { CSSProperties } from 'react';
import type { Stills } from '@/site-renderer/scene/stills';
import { SitePage } from '@/site-renderer/SitePage';
import { FitScale } from './FitScale';
import './site-thumb.css';

/** The screen a thumbnail stands for. Its box has the same proportions (site-thumb.css). */
const [WIDTH, HEIGHT] = [1280, 800];

/**
 * The first view of a site, drawn small. It is the page itself and not a screenshot, so it is always up
 * to date. Decorative: put the name of the site beside it.
 */
export function SiteThumb({
  doc,
  assetUrl = () => null,
  stills,
  typeset,
}: {
  /** The page to show comes first. */
  doc: SiteDocument;
  assetUrl?: (ref: AssetRef) => string | null;
  stills?: (sceneId: string) => Stills | null;
  /** The page around it brings the typefaces. */
  typeset?: boolean;
}) {
  const page = doc.pages[0]!;
  return (
    <div className="vx-sitethumb" inert aria-hidden="true">
      <FitScale width={WIDTH}>
        <div style={{ '--site-vh': `${HEIGHT / 100}px` } as CSSProperties}>
          <SitePage
            ctx={{
              doc,
              // What lies further down is out of view
              page: { ...page, sections: page.sections.slice(0, 3) },
              mode: 'preview',
              thumbnail: true,
              typeset,
              assetUrl,
              stills,
              pageHref: () => '#',
            }}
          />
        </div>
      </FitScale>
    </div>
  );
}
