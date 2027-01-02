'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { StudioBackend } from '@/app/app/[orgSlug]/sites/[siteId]/studio/backend';
import { keptWorks } from '@/app/app/[orgSlug]/sites/[siteId]/studio/demo/kept-works';
import {
  LocalStudio,
  type LocalStudioProps,
} from '@/app/app/[orgSlug]/sites/[siteId]/studio/demo/LocalStudio';
import { newWork, type Work } from '@/app/app/[orgSlug]/sites/[siteId]/studio/demo/work';
import { useT } from '@/i18n/client';
import { uiLocaleCookie, type UiLocale } from '@/i18n/locales';
import { templateStill, TEMPLATE_STILLS } from '@/templates/stills';

type Shown = Pick<LocalStudioProps, 'work' | 'stored' | 'greeting'>;

const HOME = { href: '/', out: true };
const addressOf = (template: string) => `/try?template=${template}`;

/** Chooses what the studio shows: what this browser keeps, or a template. */
export function Try({
  fresh,
  ai,
  asked,
  kept,
  signedIn,
  templates,
}: {
  /** A site to begin with. */
  fresh: Work;
  ai: boolean;
  /** The template in the address. Without one, the newest work goes on. */
  asked: string | null;
  /** This browser keeps works. */
  kept: boolean;
  signedIn: boolean;
  templates: NonNullable<StudioBackend['starts']>['templates'];
}) {
  const t = useT();
  const router = useRouter();
  const [first] = useState({ fresh, asked, t });
  // Until the browser has answered nothing is shown. A template that gives way would only flicker
  const [shown, setShown] = useState<Shown | null>(kept ? null : { work: fresh, stored: false });
  const waiting = !shown;
  useEffect(() => {
    if (!waiting) return;
    let gone = false;
    void newest(first.asked).then((work) => {
      if (gone) return;
      if (!work) return setShown({ work: first.fresh, stored: false });
      setShown({ work, stored: true, greeting: cameHere() ? continued : undefined });
    });
    const continued: LocalStudioProps['greeting'] = ({ store, backend }) => ({
      tone: 'info',
      text: first.t('demo.starts.continued'),
      action: {
        label: first.t('demo.starts.again'),
        run: () => void backend.starts?.again(store),
      },
    });
    return () => {
      gone = true;
    };
  }, [waiting, first]);

  // Loading the page again leads back to this site, also after beginning again
  const template = shown?.work.template;
  useEffect(() => {
    if (!template) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('template') === template) return;
    url.searchParams.set('template', template);
    window.history.replaceState(null, '', url);
  }, [template]);

  const back = async (work: Work) => {
    const stored = await keptWorks.write(work).then(
      (r) => r === 'ok',
      () => false,
    );
    setShown({ work, stored });
  };
  const again = (old: Work) => {
    const { document, summary } = old.log[0]!;
    setShown({
      work: newWork({ template: old.template, lang: old.lang, document, summary }),
      stored: false,
      greeting: () => ({
        tone: 'ok',
        text: t('demo.starts.begun'),
        action: { label: t('demo.starts.undo'), run: () => void back(old) },
      }),
    });
  };
  const setLocale = (locale: UiLocale, changed: boolean) => {
    document.cookie = uiLocaleCookie(locale);
    if (changed) return router.refresh();
    // A template that is still as it was follows the language of the visitor
    const url = new URL(window.location.href);
    url.searchParams.delete('lang');
    window.location.replace(url);
  };
  if (!shown) return null;
  return (
    <LocalStudio
      key={shown.work.log[0]!.id}
      {...shown}
      ai={ai}
      home={HOME}
      signedIn={signedIn}
      setLocale={setLocale}
      starts={{ templates, href: addressOf }}
      onAgain={again}
      stills={stillsOf(shown.work)}
    />
  );
}

async function newest(template: string | null): Promise<Work | null> {
  try {
    const entry = (await keptWorks.list()).find((w) => !template || w.template === template);
    return entry ? await keptWorks.read(entry.id) : null;
  } catch {
    return null;
  }
}

/** By a link or an address, and not by loading the page again or going back to it. */
const cameHere = () => {
  const [visit] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
  return visit?.type === 'navigate';
};

function stillsOf({ template, log }: Work): LocalStudioProps['stills'] {
  const key = Object.keys(TEMPLATE_STILLS).find((k) => k === template) as
    | keyof typeof TEMPLATE_STILLS
    | undefined;
  if (!key) return undefined;
  const stills = { wide: templateStill(key, 'wide'), phone: templateStill(key, 'phone') };
  return Object.fromEntries(
    log[0]!.document.pages.flatMap((p) => (p.scene ? [[p.scene.id, stills]] : [])),
  );
}
