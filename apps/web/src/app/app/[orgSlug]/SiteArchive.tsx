'use client';

import { useState } from 'react';
import { Dialog } from '@/components/Dialog';
import { useUpgradePrompt } from '@/components/UpgradePrompt';
import { useFormat, useT } from '@/i18n/client';
import { apiFetch, ApiError } from '@/lib/api-client';

const setArchived = (orgId: string, siteId: string, archived: boolean) =>
  apiFetch(`/api/v1/orgs/${orgId}/sites/${siteId}`, { method: 'PATCH', body: { archived } });

/**
 * Take a site out of use. It no longer counts towards the limit of the plan, so this is the way to a lower plan or to
 * room for another site. Only a published site asks first, because its visitors lose the pages.
 */
export function ArchiveSiteButton({
  orgId,
  site,
  published,
}: {
  orgId: string;
  site: { id: string; name: string };
  published: boolean;
}) {
  const t = useT();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function archive() {
    setBusy(true);
    setError(null);
    try {
      await setArchived(orgId, site.id, true);
      window.location.reload();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('common.unexpectedError'));
      setBusy(false);
    }
  }

  const failure = error && (
    <div role="alert" className="adm-alert adm-alert--error">
      {error}
    </div>
  );
  return (
    <>
      <button
        type="button"
        className="adm-btn adm-btn--small"
        aria-label={t('sites.archive.of', { name: site.name })}
        disabled={busy}
        onClick={() => (published ? setAsking(true) : void archive())}
      >
        {t('sites.archive.button')}
      </button>
      {!asking && failure}
      {asking && (
        <Dialog
          title={t('sites.archive.title', { name: site.name })}
          locked={busy}
          onClose={() => setAsking(false)}
        >
          <div className="adm-stack">
            <p style={{ margin: 0 }}>{t('sites.archive.text')}</p>
            <p className="adm-muted" style={{ margin: 0 }}>
              {t('sites.archive.domains')}
            </p>
            {failure}
            <div className="adm-row">
              <button
                type="button"
                className="adm-btn adm-btn--danger"
                disabled={busy}
                onClick={() => void archive()}
              >
                {t('sites.archive.confirm')}
              </button>
              <button
                type="button"
                className="adm-btn"
                disabled={busy}
                onClick={() => setAsking(false)}
              >
                {t('common.cancel')}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}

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
  const upgrade = useUpgradePrompt(orgId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function restore(siteId: string) {
    setBusy(true);
    setError(null);
    try {
      await setArchived(orgId, siteId, false);
      window.location.reload();
    } catch (e) {
      if (!upgrade.show(e))
        setError(e instanceof ApiError ? e.message : t('common.unexpectedError'));
      setBusy(false);
    }
  }

  return (
    <section className="adm-stack" aria-labelledby="archived-sites" style={{ marginTop: 32 }}>
      {upgrade.element}
      <div>
        <h2 id="archived-sites" className="adm-h2" style={{ margin: 0 }}>
          {t('sites.archived.heading')}
        </h2>
        <p className="adm-muted" style={{ margin: 0 }}>
          {t('sites.archived.note')}
        </p>
      </div>
      {error && (
        <div role="alert" className="adm-alert adm-alert--error">
          {error}
        </div>
      )}
      <ul className="adm-list" data-testid="archived-sites">
        {sites.map((s) => (
          <li key={s.id} className="adm-row">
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
                onClick={() => void restore(s.id)}
              >
                {t('sites.archived.restore')}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
