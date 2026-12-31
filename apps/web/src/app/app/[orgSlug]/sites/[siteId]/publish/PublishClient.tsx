'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Row, Rows, SettingsSection } from '@/components/Settings';
import { useStillsFor } from '@/components/stills';
import { useUpgradePrompt } from '@/components/UpgradePrompt';
import { useData, useFollow, Waiting } from '@/components/useData';
import { withParts } from '@/components/withParts';
import { useT } from '@/i18n/client';
import { apiFetch, ApiError } from '@/lib/api-client';
import { RequestIds } from '@/lib/request-ids';
import type { PlanFeatureDetails } from '@/server/billing/entitlements';
import { num, useActs, useWhen } from './parts';
import { Approval } from './Approval';
import { Domains } from './Domains';
import { History } from './History';
import { Run } from './Run';
import { Shares } from './Shares';
import type {
  DraftApproval,
  DraftCheck,
  Publication,
  PublishSettings,
  PubStatus,
  ReviewSummary,
  Share,
  SiteStopped,
  SiteSummary,
} from './types';

const ACTIVE: PubStatus[] = ['queued', 'building'];

function approvalOf(summary: ReviewSummary, revisionId: string): DraftApproval {
  const current = summary.current?.revisionId === revisionId ? summary.current : null;
  const approved = current?.status === 'approved';
  const replacedAssets = approved ? (summary.assetsReplacedAfterApproval?.length ?? 0) : 0;
  const outdated =
    (approved && summary.approvalOutdatedReason) || (replacedAssets > 0 ? 'assets' : null);
  return {
    current,
    outdated,
    replacedAssets,
    blocks: summary.required && (!approved || !!outdated),
  };
}

export function PublishClient({
  orgId,
  orgSlug,
  siteId,
  stopped,
  canPublish,
  canEdit,
  canApprove,
  meId,
  badge,
}: {
  orgId: string;
  orgSlug: string;
  siteId: string;
  stopped: SiteStopped | null;
  canPublish: boolean;
  canEdit: boolean;
  canApprove: boolean;
  meId: string;
  /** Set if published pages carry the "Made with voxigon" badge: what the upgrade prompt says about it */
  badge: PlanFeatureDetails | null;
}) {
  const t = useT();
  const upgrade = useUpgradePrompt(orgId);
  const base = `/api/v1/orgs/${orgId}/sites/${siteId}`;
  const pubs = useData<{ publications: Publication[] }>(`${base}/publications`);
  const check = useData<DraftCheck>(`${base}/publish-check`);
  const settings = useData<PublishSettings>(`${base}/publish-settings`);
  const review = useData<ReviewSummary>(`${base}/reviews`);
  const shares = useData<{ shares: Share[] }>(`${base}/shares`);
  const sites = useData<{ sites: SiteSummary[] }>(`/api/v1/orgs/${orgId}/sites`);
  const acts = useActs(upgrade.show);
  const { act } = acts;
  /** A revision that is sent again after a lost answer is not published twice */
  const [requestIds] = useState(() => new RequestIds('pub'));
  // Visitors see the 3D as a picture until it runs
  const pictures = useStillsFor(orgId, siteId, canPublish ? check.data?.revision.id : undefined);

  const list = pubs.data?.publications;
  const live = list?.find((p) => p.live) ?? null;
  const active = list?.find((p) => ACTIVE.includes(p.status)) ?? null;
  const activeId = active?.id;

  const { reload: reloadCheck } = check;
  useFollow(!!activeId, pubs.reload, 1000);

  const watched = useRef<string | null>(null);
  useEffect(() => {
    if (activeId) {
      watched.current = activeId;
      return;
    }
    const done = list?.find((p) => p.id === watched.current);
    watched.current = null;
    if (!done) return;
    void reloadCheck().catch(() => undefined);
    if (done.status === 'succeeded')
      act('run', async () => t('publish.status.delivered', { number: num(done.number) }));
  }, [act, activeId, list, reloadCheck, t]);

  // The certificate of a new domain takes a while
  const certPending =
    settings.data?.domains.some((d) => d.status === 'verified' && d.certStatus !== 'failed') ??
    false;
  useFollow(certPending, settings.reload, 3000);

  if (!list || !check.data || !settings.data || !review.data)
    return <Waiting on={[pubs, check, settings, review]} rows={5} tall />;

  const draft = check.data;
  const approval = approvalOf(review.data, draft.revision.id);

  const publish = () =>
    act('run', async () => {
      const revisionId = draft.revision.id;
      try {
        await pictures(5000);
        await apiFetch(`${base}/publications`, {
          body: { requestId: requestIds.idFor(revisionId), revisionId },
        });
        await pubs.reload();
        requestIds.done();
      } catch (e) {
        const code = e instanceof ApiError ? e.code : null;
        if (code !== 'network') requestIds.done();
        if (code === 'revision_conflict' || code === 'publish_check_failed') await check.reload();
        if (
          code === 'approval_required' ||
          code === 'approval_outdated' ||
          code === 'revision_conflict'
        )
          await review.reload();
        if (code === 'publish_busy') await pubs.reload();
        throw e;
      }
    });
  const cancel = (p: Publication) =>
    act('run', async () => {
      const { publication } = await apiFetch<{ publication: Publication }>(
        `${base}/publications/${p.id}/cancel`,
        { method: 'POST' },
      );
      await pubs.reload();
      // It may have gone live just before: then that is said instead
      if (publication.status === 'cancelled')
        return t('publish.run.cancelledNotice', { number: num(p.number) });
    });

  const approvalPart = (
    <Approval
      acts={acts}
      base={base}
      summary={review.data}
      approval={approval}
      revision={draft.revision}
      meId={meId}
      canEdit={canEdit}
      canApprove={canApprove}
      reload={() => Promise.all([review.reload(), check.reload()])}
    />
  );

  return (
    <>
      {upgrade.element}
      <Status
        live={live}
        stopped={stopped}
        draft={draft.revision.number}
        settings={settings.data}
        onRemoveBadge={badge && (() => upgrade.show(badge))}
      />
      {review.data.required && approvalPart}
      {stopped ? (
        <WhyStopped reason={stopped.reason} support={`/app/${orgSlug}/support`} />
      ) : (
        <Run
          acts={acts}
          check={draft}
          approval={approval}
          active={active}
          failed={!active && list[0]?.status === 'failed' ? list[0] : null}
          canPublish={canPublish}
          onPublish={publish}
          onCancel={cancel}
        />
      )}
      {!review.data.required && approvalPart}
      {list.length > 0 && (
        <History
          acts={acts}
          base={base}
          publications={list}
          live={live}
          waiting={!!active}
          review={review.data}
          meId={meId}
          canPublish={canPublish && !stopped}
          canApprove={canApprove}
          reload={() => Promise.all([pubs.reload(), review.reload()])}
        />
      )}
      <Domains
        acts={acts}
        base={base}
        settings={settings.data}
        sites={sites.data?.sites.filter((s) => s.id !== siteId && !s.suspendedAt) ?? []}
        canPublish={canPublish}
        reload={settings.reload}
      />
      <Shares acts={acts} base={base} shares={shares} canEdit={canEdit} stopped={!!stopped} />
    </>
  );
}

/** What visitors see now, where, and how far the draft is ahead */
function Status({
  live,
  stopped,
  draft,
  settings,
  onRemoveBadge,
}: {
  live: Publication | null;
  stopped: SiteStopped | null;
  draft: number;
  settings: PublishSettings;
  onRemoveBadge: (() => void) | null;
}) {
  const t = useT();
  const when = useWhen();
  const primary = settings.domains.find((d) => d.isPrimary && d.status === 'active');
  const url = primary?.url ?? settings.subdomainUrl;
  return (
    <SettingsSection title={t('publish.status.title')}>
      <Rows>
        <Row label={t('publish.status.state')} testId="live-status">
          {stopped ? (
            t('publish.status.stopped', { when: when(stopped.at) })
          ) : live ? (
            <span className="publish-live">
              {t(live.kind === 'restore' ? 'publish.status.liveRestored' : 'publish.status.live', {
                number: num(live.number),
                revision: num(live.revisionNumber),
                source: num(live.sourceNumber),
                // The date stays in one piece
                when: when(live.finishedAt).replaceAll(' ', '\u00a0'),
              })}
            </span>
          ) : (
            t('publish.notPublished')
          )}
        </Row>
        <Row label={t('publish.status.publicUrl')}>
          {live ? (
            <a href={url} target="_blank" rel="noopener" data-testid="public-url">
              {url}
            </a>
          ) : (
            <span className="adm-muted">
              {t(stopped ? 'publish.status.stoppedUrl' : 'publish.status.futureUrl', { url })}
            </span>
          )}
        </Row>
        <Row label={t('publish.status.draft')}>
          {live?.revisionNumber === draft
            ? t('publish.status.draftSame', { draft: num(draft) })
            : live
              ? t('publish.status.draftAhead', { draft: num(draft) })
              : t('publish.version', { number: num(draft) })}
        </Row>
        {onRemoveBadge && (
          <Row label={t('publish.status.badgeLabel')} testId="badge-note">
            {t('publish.status.badge')}{' '}
            <button type="button" className="adm-link" onClick={onRemoveBadge}>
              {t('publish.status.removeBadge')}
            </button>
          </Row>
        )}
      </Rows>
    </SettingsSection>
  );
}

/** In the place of the button that publishes */
function WhyStopped({ reason, support }: { reason: string; support: string }) {
  const t = useT();
  return (
    <SettingsSection title={t('publish.stopped.title')} testId="site-stopped">
      <p className="adm-alert adm-alert--warn adm-lines">{reason}</p>
      <p>
        {withParts(t('publish.stopped.next'), {
          support: <Link href={support}>{t('org.support.title')}</Link>,
        })}
      </p>
    </SettingsSection>
  );
}
