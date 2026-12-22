'use client';

import { createStarterDocument, type SiteDocument } from '@mirai/site-schema';
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { followLink, framedHref } from '@/site-renderer/framed';
import { SitePage } from '@/site-renderer/SitePage';
import { buildTemplate, type TemplateKey } from '@/templates';
import { templateStill } from '@/templates/stills';
import type { StageComponent } from './TemplateDialog';

/** Stands for the name of the site while a template is written. */
const NAME = '\uE000';

/** Puts the name in. What does not contain it stays the same object, so that the 3D keeps running. */
function fill<T>(value: T, name: string): T {
  if (typeof value === 'string')
    return (value.includes(NAME) ? value.replaceAll(NAME, name) : value) as T;
  if (!value || typeof value !== 'object') return value;
  let changed = false;
  const inner = (v: unknown) => {
    const next = fill(v, name);
    if (next !== v) changed = true;
    return next;
  };
  const copy = Array.isArray(value)
    ? value.map(inner)
    : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, inner(v)]));
  return changed ? (copy as T) : value;
}

/** The page of a template at work: it scrolls, its links lead on, and the 3D answers the pointer. */
export const TemplateStage: StageComponent = ({ template, name, lang, device, label }) => {
  const source = useMemo<SiteDocument>(
    () =>
      template
        ? buildTemplate(template as TemplateKey, { name: NAME, lang })
        : createStarterDocument({ name: NAME, lang }),
    [template, lang],
  );
  const doc = useMemo(() => fill(source, name), [source, name]);
  const [pageId, setPageId] = useState(source.pages[0]!.id);
  const page = doc.pages.find((p) => p.id === pageId) ?? doc.pages[0]!;

  const screen = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  useLayoutEffect(() => {
    const el = screen.current!;
    const measure = () => setHeight(el.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={screen}
      className="vx-template__screen"
      data-device={device}
      role="region"
      aria-label={label}
      tabIndex={0}
      style={height ? ({ '--site-vh': `${height / 100}px` } as CSSProperties) : undefined}
      onClick={(e) =>
        followLink(e, screen.current!, (id) => {
          setPageId(id);
          screen.current!.scrollTo({ top: 0 });
        })
      }
      onSubmit={(e) => {
        // The form of the site, not the one around it
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <SitePage
        key={page.id}
        ctx={{
          doc,
          page,
          lang,
          mode: 'preview',
          framed: true,
          assetUrl: () => null,
          stills: template
            ? () => ({
                wide: templateStill(template as TemplateKey, 'wide'),
                phone: templateStill(template as TemplateKey, 'phone'),
              })
            : undefined,
          pageHref: framedHref,
        }}
      />
    </div>
  );
};
