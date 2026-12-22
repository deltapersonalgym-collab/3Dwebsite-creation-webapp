'use client';

import { useState } from 'react';
import { SettingsSection } from '@/components/Settings';
import { useT } from '@/i18n/client';
import { num, type Acts } from './parts';
import { useServerText } from './server-text';
import type { Check, DraftApproval, DraftCheck, PageSeo, Publication } from './types';

/** Publishing the draft: what the checks found, the button, and how far a version is that is being made */
export function Run({
  acts,
  check,
  approval,
  active,
  failed,
  canPublish,
  onPublish,
  onCancel,
}: {
  acts: Acts;
  check: DraftCheck;
  approval: DraftApproval;
  active: Publication | null;
  /** The last try, if it did not work */
  failed: Publication | null;
  canPublish: boolean;
  onPublish: () => void;
  onCancel: (p: Publication) => void;
}) {
  const t = useT();
  const say = useServerText();
  const [started, setStarted] = useState(false);
  const errors = check.checks.filter((c) => c.level === 'error');
  const warnings = check.checks.filter((c) => c.level === 'warning');

  return (
    <SettingsSection
      title={t('publish.run.title')}
      help={t('publish.run.target', { number: num(check.revision.number) })}
      // The button makes way for the progress
      takesFocus={started && !!active}
    >
      {errors.length > 0 && (
        <Checks
          title={t('publish.run.errorsTitle')}
          label={t('publish.run.errorsList')}
          checks={errors}
          seo={check.seo}
        />
      )}
      {warnings.length > 0 && (
        <Checks
          title={t('publish.run.warningsTitle')}
          label={t('publish.run.warningsList')}
          checks={warnings}
          seo={check.seo}
        />
      )}
      {check.checks.length === 0 && <p>{t('publish.run.noIssues')}</p>}
      {active ? (
        <div className="publish-progress" role="status">
          <span className="publish-progress__spinner" aria-hidden="true" />
          <span data-testid="publish-progress">
            {t(active.status === 'queued' ? 'publish.run.queued' : 'publish.run.building', {
              number: num(active.number),
            })}
            {active.error && t('publish.run.retrying', { reason: say.pubError(active.error) })}
          </span>
          {canPublish && (
            <button
              type="button"
              className="adm-btn adm-btn--small"
              disabled={acts.busy}
              onClick={() => onCancel(active)}
            >
              {t('publish.run.cancel')}
            </button>
          )}
        </div>
      ) : canPublish ? (
        <div className="publish-run">
          <button
            type="button"
            className="adm-btn adm-btn--primary"
            disabled={acts.busy || !check.canPublish || approval.blocks}
            onClick={() => {
              setStarted(true);
              onPublish();
            }}
          >
            {t('publish.run.submit')}
          </button>
          {approval.blocks && (
            <span className="adm-muted" data-testid="approval-required">
              {t(
                approval.current?.status === 'pending'
                  ? 'publish.run.awaitingApproval'
                  : approval.outdated === 'live_changed'
                    ? 'publish.run.approvalOutdatedLive'
                    : approval.outdated === 'no_baseline'
                      ? 'publish.run.approvalOutdatedNoBaseline'
                      : approval.outdated
                        ? 'publish.run.approvalOutdated'
                        : 'publish.run.needsApproval',
              )}
            </span>
          )}
        </div>
      ) : (
        <p className="adm-muted">{t('publish.run.noPermission')}</p>
      )}
      {acts.messageAt('run') ||
        (failed && (
          <div role="alert" className="adm-alert adm-alert--error">
            {t('publish.run.failed', {
              number: num(failed.number),
              reason: failed.error ? say.pubError(failed.error) : '',
            })}
          </div>
        ))}
      {check.seo.length > 0 && <SearchInfo pages={check.seo} />}
    </SettingsSection>
  );
}

function Checks({
  title,
  label,
  checks,
  seo,
}: {
  title: string;
  label: string;
  checks: Check[];
  seo: PageSeo[];
}) {
  const say = useServerText();
  return (
    <div>
      <h3 className="publish-checks__title">{title}</h3>
      <ul className="publish-checks" aria-label={label}>
        {checks.map((c, i) => (
          <li key={i} data-level={c.level}>
            {say.check(c, seo.find((p) => p.pageId === c.pageId)?.path)}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What search engines will read about each page */
function SearchInfo({ pages }: { pages: PageSeo[] }) {
  const t = useT();
  return (
    <details className="adm-fold publish-seo">
      <summary>{t('publish.seo.summary', { count: pages.length })}</summary>
      <p className="adm-muted">{t('publish.seo.lead')}</p>
      <table className="adm-table adm-table--stack" data-testid="seo-table">
        <thead>
          <tr>
            <th scope="col">{t('publish.seo.colTitle')}</th>
            <th scope="col">{t('publish.seo.colSearch')}</th>
            <th scope="col">{t('publish.seo.colTypes')}</th>
          </tr>
        </thead>
        <tbody>
          {pages.map((p) => (
            <tr key={p.pageId} data-testid={`seo-${p.path}`}>
              <td>
                {p.title} <span className="publish-seo__path">{p.path}</span>
                <span className="adm-meta">
                  <span>{p.description ?? t('publish.seo.noDescription')}</span>
                  {p.description && (
                    <span className="publish-seo__source">
                      {t(`publish.seo.source.${p.descriptionSource}`)}
                    </span>
                  )}
                </span>
              </td>
              <td className="adm-nowrap" data-label={t('publish.seo.colSearch')}>
                <span className={p.indexable ? 'adm-badge' : 'adm-badge adm-badge--warn'}>
                  {t(p.indexable ? 'publish.seo.indexable' : 'publish.seo.noindex')}
                </span>
              </td>
              <td data-label={t('publish.seo.colTypes')}>
                {p.types.join(t('publish.listSeparator')) || '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
