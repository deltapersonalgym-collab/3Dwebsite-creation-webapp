'use client';

import type { SiteLang } from '@mirai/site-schema';
import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useUpgradePrompt } from '@/components/UpgradePrompt';
import { useLocale, useT } from '@/i18n/client';
import { planNeedText } from '@/i18n/plan-text';
import { RequestIds } from '@/lib/request-ids';
import type { PlanLimitDetails } from '@/server/billing/entitlements';
import type { KeptWorksProps } from './KeptWorks';
import { TemplateDialog, type StageComponent } from './TemplateDialog';
import { WaitingWork } from './WaitingWork';
import './templates.css';

const KeptWorks = dynamic(() => import('./KeptWorks').then((m) => m.KeptWorks), {
  ssr: false,
  loading: WaitingWork,
});

/** Key of the card for a site without a template. */
export const BLANK = 'blank';

export interface TemplateItem {
  key: string;
  name: string;
  thumb: ReactNode;
}

const addressOf = (key: string | null) => {
  const url = new URL(window.location.href);
  if (key) url.searchParams.set('template', key);
  else url.searchParams.delete('template');
  return `${url.pathname}${url.search}`;
};

/** Grows the picture of a card into the page it shows, or back (templates.css). */
function morph(card: Element | null | undefined, opening: boolean, change: () => void) {
  const thumb = card?.querySelector<HTMLElement>('.vx-sitethumb');
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!thumb || still || !document.startViewTransition) return change();
  const name = (on: boolean) => {
    thumb.style.viewTransitionName = on ? 'vx-template' : '';
  };
  name(opening);
  document
    .startViewTransition(() => {
      name(!opening);
      change();
    })
    .finished.finally(() => name(false));
}

export function Templates({
  orgId,
  orgSlug,
  orgName,
  first,
  items,
  lang: firstLang,
  open: firstOpen,
  full,
  kept,
}: {
  orgId: string;
  orgSlug: string;
  orgName: string;
  first: boolean;
  items: TemplateItem[];
  lang: SiteLang;
  open: string | null;
  /** The plan has no room for another site. */
  full: PlanLimitDetails | null;
  /** This browser keeps a site that was made without an account. */
  kept: Pick<KeptWorksProps, 'orgs' | 'languages'> | null;
}) {
  const t = useT();
  const locale = useLocale();
  const upgrade = useUpgradePrompt(orgId);
  const list = useRef<HTMLUListElement>(null);
  const [requestIds] = useState(() => new RequestIds('site'));
  const [name, setName] = useState(first ? orgName : '');
  const [lang, setLang] = useState(firstLang);
  const [open, setOpen] = useState(items.some((i) => i.key === firstOpen) ? firstOpen : null);
  // The page of a template brings the 3D along. It loads when somebody is about to need it
  const [Stage, setStage] = useState<StageComponent | null>(null);
  const load = useCallback(
    () =>
      import('./TemplateStage').then(
        (m) => setStage(() => m.TemplateStage),
        () => {},
      ),
    [],
  );
  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  // The back button closes a template, and a link opens one
  const pushed = useRef(false);
  useEffect(() => {
    const sync = () => {
      const key = new URL(window.location.href).searchParams.get('template');
      pushed.current = false;
      setOpen(items.some((i) => i.key === key) ? key : null);
    };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [items]);

  const card = (key: string | null) => list.current?.querySelector(`[data-template="${key}"]`);
  const show = async (key: string) => {
    await load();
    window.history.pushState(null, '', addressOf(key));
    pushed.current = true;
    morph(card(key), true, () => flushSync(() => setOpen(key)));
  };
  const close = () => {
    morph(card(open), false, () => flushSync(() => setOpen(null)));
    if (pushed.current) window.history.back();
    else window.history.replaceState(null, '', addressOf(null));
  };

  const chosen = items.find((i) => i.key === open);
  return (
    <>
      {full && (
        <div className="vx-planfull">
          <p>{planNeedText(t, locale, full)}</p>
          <button type="button" className="adm-btn" onClick={() => upgrade.show(full)}>
            {t('upgrade.see')}
          </button>
        </div>
      )}
      {!chosen && upgrade.element}
      {kept && (
        <>
          <KeptWorks
            {...kept}
            orgId={orgId}
            orgSlug={orgSlug}
            orgName={orgName}
            first={first}
            full={full}
            onLimit={upgrade.show}
            nameOf={(key) => items.find((i) => i.key === key)?.name}
          />
          <h2 className="adm-h2">{t('sites.create.kept.templates')}</h2>
        </>
      )}
      <ul ref={list} className="vx-templates" aria-label={t('sites.create.templates')}>
        {items.map((item) => (
          <li key={item.key} data-template={item.key}>
            {item.thumb}
            <button
              type="button"
              aria-label={t('sites.create.open', { name: item.name })}
              onPointerEnter={() => void load()}
              onFocus={() => void load()}
              onClick={() => void show(item.key)}
            >
              {item.name}
            </button>
          </li>
        ))}
      </ul>
      {chosen && (
        <TemplateDialog
          orgId={orgId}
          orgSlug={orgSlug}
          template={chosen.key === BLANK ? null : chosen.key}
          title={chosen.name}
          orgName={orgName}
          name={name}
          onName={setName}
          lang={lang}
          onLang={setLang}
          Stage={Stage}
          requestIds={requestIds}
          onLimit={upgrade.show}
          prompt={upgrade.element}
          onClose={close}
        />
      )}
    </>
  );
}
