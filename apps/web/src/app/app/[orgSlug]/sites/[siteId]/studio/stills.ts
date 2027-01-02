'use client';

import { localizeDocument, siteLangs, type SiteDocument } from '@mirai/site-schema';
import { useEffect } from 'react';
import { completeStills } from '@/components/stills';
import { stillFrames } from '@/site-renderer/scene/stills';
import { useStudio } from './context';

/** Drawing takes the graphics chip for a moment, so it waits until the hands are still. */
const QUIET = 4000;

/** What the pictures depend on, as far as it is part of the document. A language can have its own settings. */
export function looks(doc: SiteDocument): string {
  const { primary, surface, text } = doc.theme.colors;
  const pages = siteLangs(doc).flatMap((lang) => localizeDocument(doc, lang).pages);
  const scenes = pages.flatMap(({ scene, sections }) =>
    scene ? [scene, stillFrames({ scene, sections })] : [],
  );
  return JSON.stringify([primary, surface, text, ...scenes]);
}

/** Keeps the pictures of the 3D up to date while somebody works on the site. */
export function Stills({ orgId, siteId }: { orgId: string; siteId: string }) {
  const { store, canEdit, playing } = useStudio();
  useEffect(() => {
    if (!canEdit || playing) return;
    let done = '';
    let timer: ReturnType<typeof setTimeout>;
    let run: AbortController | null = null;
    const draw = async () => {
      const { save, settled } = store.get();
      const now = looks(settled);
      if (save !== 'saved' || document.hidden || now === done) return;
      const mine = (run = new AbortController());
      await completeStills(orgId, siteId, { signal: mine.signal });
      if (!mine.signal.aborted) done = now;
    };
    const wait = () => {
      run?.abort();
      clearTimeout(timer);
      timer = setTimeout(() => void draw(), QUIET);
    };
    const events = ['pointerdown', 'pointermove', 'wheel', 'keydown', 'visibilitychange'] as const;
    for (const e of events) document.addEventListener(e, wait, { passive: true });
    const stop = store.subscribe(wait);
    wait();
    return () => {
      stop();
      for (const e of events) document.removeEventListener(e, wait);
      clearTimeout(timer);
      run?.abort();
    };
  }, [store, orgId, siteId, canEdit, playing]);
  return null;
}
