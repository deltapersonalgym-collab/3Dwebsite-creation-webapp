'use client';

import { useRouter } from 'next/navigation';
import {
  createContext,
  use,
  useCallback,
  useMemo,
  useState,
  useTransition,
  type ReactNode,
} from 'react';
import { Dialog } from '@/components/Dialog';
import { Icon } from '@/components/Icon';
import { MenuButton } from '@/components/Popover';
import { useUpgradePrompt } from '@/components/UpgradePrompt';
import { useFormat, useT } from '@/i18n/client';
import { apiFetch, ApiError } from '@/lib/api-client';

interface Site {
  id: string;
  name: string;
  published: boolean;
}

/** From this many sites on, a name is quicker to type than to find. */
const SEARCH_FROM = 9;

/** Takes a site out of use or back, and reads the page again. */
function useArchive(orgId: string) {
  const t = useT();
  const router = useRouter();
  const upgrade = useUpgradePrompt(orgId);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [reading, start] = useTransition();
  const set = useCallback(
    async (siteId: string, archived: boolean): Promise<boolean> => {
      setSending(true);
      setError(null);
      try {
        await apiFetch(`/api/v1/orgs/${orgId}/sites/${siteId}`, {
          method: 'PATCH',
          body: { archived },
        });
        start(() => router.refresh());
        return true;
      } catch (e) {
        if (!upgrade.show(e))
          setError(e instanceof ApiError ? e.message : t('common.unexpectedError'));
        return false;
      } finally {
        setSending(false);
      }
    },
    [orgId, router, t, upgrade],
  );
  return { set, error, busy: sending || reading, element: upgrade.element };
}

const Archive = createContext<(site: Site) => void>(() => {});

/** The cards of the sites, drawn on the server. */
export function SiteList({
  orgId,
  items,
}: {
  orgId: string;
  items: { id: string; name: string; card: ReactNode }[];
}) {
  const t = useT();
  const [query, setQuery] = useState('');
  const { set, error, busy, element } = useArchive(orgId);
  // Only a published site asks first, because its visitors lose the pages
  const [asking, setAsking] = useState<Site | null>(null);
  const [archived, setArchived] = useState<Site | null>(null);
  // It comes when the card goes, and goes when the site is back, wherever that was done
  const away = archived && !items.some((i) => i.id === archived.id) ? archived : null;
  const archive = useCallback(
    async (site: Site) => {
      if (!(await set(site.id, true))) return;
      setAsking(null);
      setArchived(site);
    },
    [set],
  );
  const ask = useCallback(
    (site: Site) => (site.published ? setAsking(site) : void archive(site)),
    [archive],
  );

  const wanted = query.trim().toLocaleLowerCase();
  const shown = useMemo(
    () => items.filter((i) => i.name.toLocaleLowerCase().includes(wanted)),
    [items, wanted],
  );
  const failure = error && (
    <div role="alert" className="adm-alert adm-alert--error">
      {error}
    </div>
  );
  return (
    <Archive value={ask}>
      {items.length >= SEARCH_FROM && (
        <label className="vx-sitesearch">
          <Icon name="search" size={16} />
          <span className="vx-visually-hidden">{t('sites.search')}</span>
          <input
            type="search"
            className="adm-input"
            placeholder={t('sites.search')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      )}
      {!asking && failure}
      {items.length > 0 && (
        <ul className="vx-sitegrid" aria-label={t('sites.list')}>
          {shown.map((i) => (
            <li key={i.id}>{i.card}</li>
          ))}
        </ul>
      )}
      <div role="status">
        {items.length > 0 && shown.length === 0 && (
          <p className="adm-empty">{t('sites.none', { query: query.trim() })}</p>
        )}
        {away && (
          <div className="vx-undo">
            <span>{t('sites.archive.done', { name: away.name })}</span>
            <button
              type="button"
              className="adm-btn adm-btn--small"
              disabled={busy}
              onClick={async () => {
                if (await set(away.id, false)) setArchived(null);
              }}
            >
              {t('sites.archived.restore')}
            </button>
            <button
              type="button"
              className="vx-iconbtn vx-iconbtn--s"
              aria-label={t('common.close')}
              onClick={() => setArchived(null)}
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        )}
      </div>
      {asking && (
        <Dialog
          title={t('sites.archive.title', { name: asking.name })}
          locked={busy}
          onClose={() => setAsking(null)}
        >
          <div className="adm-stack">
            <p>{t('sites.archive.text')}</p>
            <p className="adm-muted">{t('sites.archive.domains')}</p>
            {failure}
            <div className="adm-row">
              <button
                type="button"
                className="adm-btn adm-btn--danger"
                disabled={busy}
                onClick={() => void archive(asking)}
              >
                {t('sites.archive.confirm')}
              </button>
              <button
                type="button"
                className="adm-btn"
                disabled={busy}
                onClick={() => setAsking(null)}
              >
                {t('common.cancel')}
              </button>
            </div>
          </div>
        </Dialog>
      )}
      {element}
    </Archive>
  );
}

/** Everything about a site that is not editing it. */
export function SiteMenu({
  site,
  href,
  preview,
  canArchive,
}: {
  site: Site;
  href: string;
  preview: string;
  canArchive: boolean;
}) {
  const t = useT();
  const archive = use(Archive);
  return (
    <MenuButton
      label={t('sites.menu', { name: site.name })}
      items={[
        { label: t('sites.preview'), icon: 'eye', href: preview, blank: true },
        { label: t('sites.publish'), icon: 'publish', href: `${href}/publish` },
        { label: t('sites.facts'), icon: 'form', href: `${href}/facts` },
        ...(canArchive
          ? [
              'line' as const,
              {
                label: t('sites.archive.button'),
                icon: 'archive' as const,
                run: () => archive(site),
              },
            ]
          : []),
      ]}
    >
      <Icon name="more" size={18} />
    </MenuButton>
  );
}

/** Sites out of use, inside a fold of the page. */
export function ArchivedSites({
  orgId,
  sites,
  canRestore,
}: {
  orgId: string;
  sites: { id: string; name: string; archivedAt: string }[];
  canRestore: boolean;
}) {
  const t = useT();
  const fmt = useFormat();
  const { set, error, busy, element } = useArchive(orgId);
  return (
    <>
      <p className="adm-muted">{t('sites.archived.note')}</p>
      {error && (
        <div role="alert" className="adm-alert adm-alert--error">
          {error}
        </div>
      )}
      <ul data-testid="archived-sites">
        {sites.map((s) => (
          <li key={s.id}>
            <span>{s.name}</span>
            <span className="adm-muted">
              {t('sites.archived.at', { when: fmt.dateTime(s.archivedAt, { dateOnly: true }) })}
            </span>
            {canRestore && (
              <button
                type="button"
                className="adm-btn adm-btn--small"
                aria-label={t('sites.archived.restoreOf', { name: s.name })}
                disabled={busy}
                onClick={() => void set(s.id, false)}
              >
                {t('sites.archived.restore')}
              </button>
            )}
          </li>
        ))}
      </ul>
      {element}
    </>
  );
}
