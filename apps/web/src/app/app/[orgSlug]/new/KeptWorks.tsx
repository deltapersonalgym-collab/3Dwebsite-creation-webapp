'use client';

import type { AssetRef, Page, SiteDocument } from '@mirai/site-schema';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Icon } from '@/components/Icon';
import { SiteThumb } from '@/components/SiteThumb';
import { useFormat, useLocale, useT } from '@/i18n/client';
import { ApiError } from '@/lib/api-client';
import { noteKeptWork } from '@/lib/kept-work';
import type { PlanLimitDetails } from '@/server/billing/entitlements';
import { assetKey, objectAssets } from '@/site-renderer/scene/assets';
import { canDrawStills, drawStill } from '@/site-renderer/scene/draw-still';
import { stillFrames, stillSource, type Stills } from '@/site-renderer/scene/stills';
import { templateStill, TEMPLATE_STILLS } from '@/templates/stills';
import { keptWorks, type KeptWork } from '../sites/[siteId]/studio/demo/kept-works';
import { Addresses } from '../sites/[siteId]/studio/demo/local-files';
import { useGone } from '../sites/[siteId]/studio/demo/use-gone';
import type { Work } from '../sites/[siteId]/studio/demo/work';
import {
  FileRejected,
  fitLanguages,
  isNamed,
  latest,
  named,
  noteProgress,
  readProgress,
  takeOver,
} from './take-over';
import { WaitingWork } from './WaitingWork';
import './kept-works.css';

export interface KeptWorksProps {
  orgId: string;
  orgSlug: string;
  orgName: string;
  /** Organizations in which this person can create sites. */
  orgs: { slug: string; name: string }[];
  /** The first site of an organization usually carries its name. */
  first: boolean;
  /** How many languages a site can have in the plan. */
  languages: number;
  /** The plan has no room for another site. */
  full: PlanLimitDetails | null;
  /** Shows the plan that would help, if one does. */
  onLimit: (error: unknown) => boolean;
  /** What a template is called. */
  nameOf: (template: string) => string | undefined;
}

interface Shown {
  work: Work;
  entry: KeptWork;
  others: KeptWork[];
}

/** What somebody made in this browser before they had an account, ready to become a site. */
export function KeptWorks(props: KeptWorksProps) {
  const t = useT();
  /** Undefined until the browser has answered. */
  const [shown, setShown] = useState<Shown | null>();
  const [removed, setRemoved] = useState<Work | null>(null);
  /** Shows the first one in a list that can be read. */
  const show = useCallback(async (list: KeptWork[]) => {
    for (const entry of list) {
      const work = await keptWorks.read(entry.id).catch(() => null);
      if (work) return setShown({ work, entry, others: list.filter((w) => w !== entry) });
    }
    setShown(null);
  }, []);
  const load = useCallback(async () => {
    const list = await keptWorks.list().catch(() => []);
    if (!list.length) noteKeptWork(false);
    await show(list);
  }, [show]);
  useEffect(() => void load(), [load]);

  const remove = async (work: Work) => {
    await keptWorks.drop(work.id);
    setRemoved(work);
    await load();
  };
  const restore = async (work: Work) => {
    await keptWorks.write(work);
    setRemoved(null);
    await load();
  };
  if (shown === undefined) return <WaitingWork />;
  return (
    <>
      {shown && (
        <Card
          key={shown.work.id}
          {...props}
          {...shown}
          onShow={(entry) => void show([entry, shown.entry, ...shown.others])}
          onRemove={() => void remove(shown.work)}
        />
      )}
      <div role="status">
        {removed && (
          <div className="vx-undo">
            <span>{t('sites.create.kept.removed')}</span>
            <button
              type="button"
              className="adm-btn adm-btn--small"
              // The button that was pressed is gone
              autoFocus
              onClick={() => void restore(removed)}
            >
              {t('sites.archived.restore')}
            </button>
            <button
              type="button"
              className="vx-iconbtn vx-iconbtn--s"
              aria-label={t('common.close')}
              onClick={() => setRemoved(null)}
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        )}
      </div>
    </>
  );
}

function Card({
  orgId,
  orgSlug,
  orgName,
  orgs,
  first,
  languages,
  full,
  onLimit,
  nameOf,
  work,
  entry,
  others,
  onShow,
  onRemove,
}: KeptWorksProps &
  Shown & {
    onShow: (entry: KeptWork) => void;
    onRemove: () => void;
  }) {
  const t = useT();
  const locale = useLocale();
  const fmt = useFormat();
  const titleId = useId();
  const [before] = useState(() => readProgress(orgId, work.id));
  const [uploaded] = useState(() => before?.uploaded ?? new Map<string, string>());
  const own = isNamed(work) ? latest(work).meta.name : null;
  const [name, setName] = useState(before?.name ?? own ?? (first ? orgName : ''));
  /** Number of the file on its way, once somebody has pressed the button. */
  const [pending, setPending] = useState<{ number: number; all: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [addresses] = useState(() => new Addresses(work.files));
  useGone(() => addresses.close());
  const url = useCallback((ref: AssetRef) => addresses.of(ref.assetId), [addresses]);
  const { site, left } = useMemo(
    () => fitLanguages(named(work, name.trim() || own || orgName), languages),
    [work, name, own, orgName, languages],
  );
  const home = homeOf(site);
  const still = useStill(work, url);

  const create = async () => {
    if (full) {
      // Whoever goes to the plans comes back to the name that was typed
      noteProgress(orgId, work.id, { name, uploaded });
      return void onLimit(full);
    }
    setError(null);
    setPending({ number: 0, all: 0 });
    try {
      const id = await takeOver({
        orgId,
        work,
        site,
        uploaded,
        onFile: (number, all) => setPending({ number, all }),
      });
      noteProgress(orgId, work.id, null);
      await keptWorks.drop(work.id).catch(() => {});
      window.location.assign(`/app/${orgSlug}/sites/${id}`);
    } catch (e) {
      const cause = e instanceof FileRejected ? e.reason : e;
      // A file has been deleted there since the last try
      if (cause instanceof ApiError && cause.code === 'asset_missing') uploaded.clear();
      noteProgress(orgId, work.id, { name, uploaded });
      setPending(null);
      if (onLimit(cause)) return;
      const reason = cause instanceof ApiError ? cause.message : t('common.unexpectedError');
      setError(
        e instanceof FileRejected
          ? t('sites.create.kept.fileFailed', { name: e.file, reason })
          : reason,
      );
    }
  };

  return (
    <section className="vx-kept" aria-labelledby={titleId}>
      <div className="vx-kept__grid">
        <SiteThumb doc={{ ...site, pages: [home] }} assetUrl={url} stills={() => still} />
        <form
          method="post"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <div>
            <h2 id={titleId} className="adm-h2">
              {t('sites.create.kept.heading')}
            </h2>
            <p className="adm-muted">{t('sites.updated', { when: fmt.relative(entry.savedAt) })}</p>
          </div>
          {orgs.length > 1 && (
            <label className="adm-field">
              <span>{t('nav.org')}</span>
              <select
                value={orgSlug}
                disabled={!!pending}
                onChange={(e) => window.location.assign(`/app/${e.target.value}/new`)}
              >
                {orgs.map((o) => (
                  <option key={o.slug} value={o.slug}>
                    {o.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="adm-field">
            <span>{t('sites.create.name')}</span>
            <input
              name="kept-name"
              required
              maxLength={100}
              autoComplete="off"
              placeholder={t('sites.create.placeholder')}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          {left.length > 0 && (
            <p className="adm-muted">
              {t('sites.create.kept.languages', {
                max: languages,
                names: new Intl.ListFormat(locale).format(
                  left.map((l) => new Intl.DisplayNames(locale, { type: 'language' }).of(l)!),
                ),
              })}
            </p>
          )}
          {error && (
            <div role="alert" className="adm-alert adm-alert--error">
              <p>{error}</p>
              <p>{t('sites.create.kept.stays')}</p>
            </div>
          )}
          <div className="vx-kept__actions">
            <button className="adm-btn adm-btn--primary" disabled={!!pending}>
              {pending ? t('sites.create.pending') : t('sites.create.kept.submit')}
            </button>
            <button
              type="button"
              className="adm-btn adm-btn--ghost"
              disabled={!!pending}
              onClick={onRemove}
            >
              {t('sites.create.kept.remove')}
            </button>
          </div>
          <p role="status" className="adm-muted">
            {!!pending?.all && t('sites.create.kept.file', pending)}
          </p>
          {others.length > 0 && (
            <div className="vx-kept__others">
              <h3>{t('sites.create.kept.others')}</h3>
              <ul>
                {others.map((o) => (
                  <li key={o.id}>
                    <button type="button" disabled={!!pending} onClick={() => onShow(o)}>
                      <span>
                        {(o.template && nameOf(o.template)) ?? t('sites.create.kept.fromHome')}
                      </span>
                      <time dateTime={new Date(o.savedAt).toISOString()}>
                        {fmt.relative(o.savedAt)}
                      </time>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </form>
      </div>
    </section>
  );
}

const homeOf = (site: SiteDocument): Page =>
  site.pages.find((p) => p.slug === '') ?? site.pages[0]!;

/** What the picture of the 3D on a page depends on. Files count by their place in this browser. */
function looks({ scene, sections }: Page, site: SiteDocument): string | null {
  if (!scene) return null;
  const files = Object.fromEntries(objectAssets(scene).map((ref) => [assetKey(ref), ref.assetId]));
  return stillSource({ scene, sections }, site.theme.colors, files, 'wide');
}

/** The 3D of the first page: as the template shows it, or drawn here once somebody has changed it. */
function useStill(work: Work, url: (ref: AssetRef) => string | null): Stills | null {
  const site = latest(work);
  const page = homeOf(site);
  const ready = useMemo(() => {
    const key = (Object.keys(TEMPLATE_STILLS) as (keyof typeof TEMPLATE_STILLS)[]).find(
      (k) => k === work.template,
    );
    const began = work.log[0]!.document;
    if (!key || looks(page, site) !== looks(homeOf(began), began)) return null;
    return { wide: templateStill(key, 'wide') };
  }, [work, page, site]);
  const [drawn, setDrawn] = useState<Stills | null>(null);
  useEffect(() => {
    const { scene, sections } = page;
    if (ready || !scene || scene.fallbackImage || !canDrawStills()) return;
    const stop = new AbortController();
    const frame = stillFrames({ scene, sections }).wide;
    let made: string | null = null;
    void drawStill(
      {
        scene,
        kind: 'wide',
        frame,
        colors: site.theme.colors,
        modelUrl: scene.model ? url(scene.model.asset) : null,
        assets: Object.fromEntries(
          objectAssets(scene).flatMap((ref) => {
            const at = url(ref);
            return at ? [[assetKey(ref), at]] : [];
          }),
        ),
      },
      stop.signal,
    ).then((picture) => {
      if (!picture || stop.signal.aborted) return;
      made = URL.createObjectURL(picture);
      setDrawn({ wide: { url: made, width: frame.width, height: frame.height } });
    });
    return () => {
      stop.abort();
      if (made) URL.revokeObjectURL(made);
    };
  }, [ready, page, site, url]);
  return ready ?? drawn;
}
