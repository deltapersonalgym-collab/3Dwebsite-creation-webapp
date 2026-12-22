'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useStillsFor } from '@/components/stills';
import { useUpgradePrompt } from '@/components/UpgradePrompt';
import { useFormat, useLocale, useT } from '@/i18n/client';
import type { Messages } from '@/i18n/messages';
import { apiFetch, ApiError } from '@/lib/api-client';
import type { PlanFeatureDetails } from '@/server/billing/entitlements';

type PubStatus = 'queued' | 'building' | 'succeeded' | 'failed' | 'cancelled';
interface Check {
  level: 'error' | 'warning';
  code: string;
  message: string;
  pageId?: string;
  target?: string;
}
interface Publication {
  id: string;
  number: number;
  kind: 'publish' | 'restore';
  status: PubStatus;
  revisionNumber: number;
  sourceNumber: number | null;
  checks: Check[];
  error: { code: string; message: string; retryable: boolean } | null;
  pageCount: number | null;
  attempts: number;
  live: boolean;
  createdAt: string;
  finishedAt: string | null;
  createdByName: string | null;
  /** 承認を受けて公開した版の記録（M09） */
  approval: {
    reviewId: string;
    requestedByName: string;
    approvedByName: string | null;
    approvedAt: string | null;
  } | null;
}
type ReviewStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn' | 'superseded';
interface Review {
  id: string;
  kind: 'publish' | 'restore';
  targetPublicationId: string | null;
  targetPublicationNumber: number | null;
  livePublicationId: string | null;
  livePublicationNumber: number | null;
  revisionId: string;
  revisionNumber: number;
  status: ReviewStatus;
  requestNote: string;
  requestedBy: string | null;
  requestedByName: string;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  publicationId: string | null;
  createdAt: string;
}
interface ReviewSummary {
  required: boolean;
  draft: { revisionId: string; revisionNumber: number };
  current: Review | null;
  /** current が承認済みで、承認の後に差し替えられた素材（あれば承認し直しが必要） */
  assetsReplacedAfterApproval?: string[];
  /** current が承認済みだが公開に使えない理由（D-14） */
  approvalOutdatedReason?: 'assets' | 'live_changed' | 'no_baseline' | null;
  /** 承認待ちの依頼を、今の利用者が承認できるか（D-14） */
  eligibility: {
    canApprove: boolean;
    reason: 'no_permission' | 'requester' | 'contributor' | 'unknown_provenance' | null;
    contributors: string[];
    unknownProvenance: number;
    /** 記録者が分からない、候補に残る変更（直し方の案内） */
    unknownChanges: {
      kind: 'revision' | 'asset';
      ref: string;
      name: string;
      version?: number;
    }[];
  } | null;
  /** 過去の公開版へ戻す承認（D-14） */
  restore: {
    pending: Review | null;
    approved: Review | null;
    approvedOutdated: boolean;
    history: Review[];
  };
  history: Review[];
}
const REVIEW_STATUS: Record<ReviewStatus, { cls: string }> = {
  pending: { cls: 'adm-badge--warn' },
  approved: { cls: 'adm-badge--ok' },
  rejected: { cls: 'adm-badge--danger' },
  withdrawn: { cls: '' },
  superseded: { cls: '' },
};
interface PageSeo {
  pageId: string;
  path: string;
  title: string;
  description: string | null;
  descriptionSource: 'seo' | 'page' | 'generated' | 'none';
  indexable: boolean;
  types: string[];
}
interface DraftCheck {
  revision: { id: string; number: number };
  checks: Check[];
  canPublish: boolean;
  seo: PageSeo[];
}

interface Domain {
  id: string;
  hostname: string;
  status: 'pending' | 'verified' | 'active';
  isPrimary: boolean;
  lastError: { code: string; message: string } | null;
  certStatus: 'none' | 'pending' | 'issued' | 'failed';
  certSimulated: boolean;
  url: string;
  dns: {
    txt: { name: string; value: string };
    cname: { name: string; value: string };
    a: string[];
    aaaa: string[];
  };
}
interface Settings {
  subdomain: string;
  subdomainUrl: string;
  sitesBaseDomain: string;
  domains: Domain[];
  certDriver: string;
  certSimulated: boolean;
}
interface Share {
  id: string;
  label: string;
  emails: string[];
  revisionNumber: number | null;
  url: string;
  expiresAt: string;
  active: boolean;
  revokedAt: string | null;
}
interface SiteSummary {
  id: string;
  name: string;
}

const STATUS: Record<PubStatus, { cls: string }> = {
  queued: { cls: '' },
  building: { cls: 'adm-badge--warn' },
  succeeded: { cls: 'adm-badge--ok' },
  failed: { cls: 'adm-badge--danger' },
  cancelled: { cls: '' },
};
const DOMAIN_STATUS: Record<Domain['status'], { cls: string }> = {
  pending: { cls: 'adm-badge--warn' },
  verified: { cls: 'adm-badge--warn' },
  active: { cls: 'adm-badge--ok' },
};
const ACTIVE: PubStatus[] = ['queued', 'building'];

type CheckCode = keyof Messages['publish']['check'];
type PubErrorCode = keyof Messages['publish']['pubError'];
type DomainErrorCode = keyof Messages['publish']['domainError'];
/** 公開前の確認のコード（辞書 publish.check と同じ）。true は文言にページ（{page}）を差し込むもの */
const CHECK_PAGE: Record<CheckCode, boolean> = {
  document_invalid: false,
  asset_missing: true,
  asset_version_missing: true,
  asset_kind: true,
  asset_rights_unknown: true,
  seo_home_noindex: false,
  seo_nav_noindex: true,
  seo_title_long: true,
  seo_title_duplicate: true,
  seo_description_duplicate: true,
  seo_orphan_page: true,
  seo_product_specs_missing: true,
  seo_service_scope_missing: true,
  fact_missing: true,
  fact_unverified: true,
  fact_rejected: true,
  fact_mismatch: true,
  form_no_notification: true,
  form_document_missing: true,
  form_email_missing: true,
  extension_fallback_empty: true,
  extension_not_installed: true,
  extension_inactive: true,
  extension_permission_missing: true,
  extension_block_missing: true,
  extension_block_settings: true,
};
/** 公開の失敗のコード（辞書 publish.pubError と同じ） */
const PUB_ERROR: Record<PubErrorCode, true> = {
  publish_forbidden: true,
  revision_missing: true,
  publish_check_failed: true,
  runtime_missing: true,
  publish_timeout: true,
  publish_build_failed: true,
  aborted: true,
  approval_outdated: true,
};
/** 多言語の公開前の確認（{lang} に言語の名前を差し込む） */
const TRANSLATION_CHECK = {
  translation_missing: true,
  translation_unapproved: true,
  translation_stale: true,
  translation_figure_missing: true,
  translation_figure_added: true,
  translation_glossary_keep: true,
  translation_glossary_fixed: true,
} as const;
/** ドメインの確認・証明書の問題のコード（辞書 publish.domainError と同じ） */
const DOMAIN_ERROR: Record<DomainErrorCode, true> = {
  dns_error: true,
  txt_not_found: true,
  points_to_private: true,
  dns_not_resolving: true,
  https_wrong_target: true,
  https_unreachable: true,
  cert_failed: true,
  cert_api_unreachable: true,
  cert_api_error: true,
  cert_pending: true,
  cert_timeout: true,
};
const known = <K extends string>(map: Record<K, unknown>, code: string): code is K =>
  Object.hasOwn(map, code);

/**
 * サーバーが日本語の文章で返す説明（公開前の確認・公開の失敗・ドメインの問題）を画面の言語で出す。
 * 日本語の画面ではサーバーの詳しい文言のまま。他の言語ではコードごとの文言にし、
 * 知らないコード（またはページが分からない確認）だけサーバーの文言を出す。
 */
function useServerText() {
  const t = useT();
  const ja = useLocale() === 'ja';
  return {
    check: (c: Check, page: string | undefined) => {
      if (!ja && known(TRANSLATION_CHECK, c.code)) {
        const lang = /^translation:(ja|en|ko)/.exec(c.target ?? '')?.[1] as
          | 'ja'
          | 'en'
          | 'ko'
          | undefined;
        return lang
          ? t(`publish.translation.${c.code}`, { lang: t(`publish.translation.lang.${lang}`) })
          : c.message;
      }
      if (ja || !known(CHECK_PAGE, c.code)) return c.message;
      if (CHECK_PAGE[c.code] && !page) return c.message;
      return t(`publish.check.${c.code}`, { page });
    },
    pubError: (e: { code: string; message: string }) =>
      ja || !known(PUB_ERROR, e.code) ? e.message : t(`publish.pubError.${e.code}`),
    domainError: (e: { code: string; message: string }) =>
      ja || !known(DOMAIN_ERROR, e.code) ? e.message : t(`publish.domainError.${e.code}`),
  };
}

/** 日時を利用者の言語で出す（値がなければ空） */
function useFmt() {
  const f = useFormat();
  return (iso: string | null) => (iso ? f.dateTime(iso) : '');
}
/** 番号（公開 #・版）は桁区切りを付けずに差し込む */
const num = (n: number | null) => String(n);
const newRequestId = () => `pub_${crypto.randomUUID().replace(/-/g, '')}`;

export function PublishClient({
  orgId,
  siteId,
  canPublish,
  canEdit,
  canApprove = false,
  meId = '',
  badge = null,
}: {
  orgId: string;
  siteId: string;
  canPublish: boolean;
  canEdit: boolean;
  /** 承認・差し戻しができる（承認者・管理者・所有者。M09） */
  canApprove?: boolean;
  meId?: string;
  /** Set if published pages carry the "Made with voxigon" badge: what the upgrade prompt says about it */
  badge?: PlanFeatureDetails | null;
}) {
  const t = useT();
  const fmt = useFmt();
  const st = useServerText();
  const errText = (e: unknown) => (e instanceof ApiError ? e.message : t('publish.failed'));
  const upgrade = useUpgradePrompt(orgId);
  const base = `/api/v1/orgs/${orgId}/sites/${siteId}`;
  const [check, setCheck] = useState<DraftCheck | null>(null);
  const [pubs, setPubs] = useState<Publication[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [shares, setShares] = useState<Share[]>([]);
  const [sites, setSites] = useState<SiteSummary[]>([]);
  const [review, setReview] = useState<ReviewSummary | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [restoreNote, setRestoreNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** 公開操作の識別子（通信の再試行・連打で同じ公開版になるよう、結果が出るまで使い回す） */
  const requestId = useRef<string | null>(null);

  // Visitors see the 3D as a picture until it runs
  const pictures = useStillsFor(orgId, siteId, canPublish ? check?.revision.id : undefined);

  const loadPubs = useCallback(async () => {
    const r = await apiFetch<{ publications: Publication[] }>(`${base}/publications`);
    setPubs(r.publications);
    return r.publications;
  }, [base]);
  const loadCheck = useCallback(async () => {
    setCheck(await apiFetch<DraftCheck>(`${base}/publish-check`));
  }, [base]);
  const loadSettings = useCallback(async () => {
    setSettings(await apiFetch<Settings>(`${base}/publish-settings`));
  }, [base]);
  const loadShares = useCallback(async () => {
    setShares((await apiFetch<{ shares: Share[] }>(`${base}/shares`)).shares);
  }, [base]);
  const loadReview = useCallback(async () => {
    setReview(await apiFetch<ReviewSummary>(`${base}/reviews`));
  }, [base]);

  useEffect(() => {
    Promise.all([
      loadPubs(),
      loadCheck(),
      loadSettings(),
      loadShares(),
      loadReview(),
      apiFetch<{ sites: SiteSummary[] }>(`/api/v1/orgs/${orgId}/sites`).then((r) =>
        setSites(r.sites.filter((s) => s.id !== siteId)),
      ),
    ]).catch((e) => setError(errText(e)));
  }, [loadPubs, loadCheck, loadSettings, loadShares, loadReview, orgId, siteId]);

  const live = pubs.find((p) => p.live) ?? null;
  const active = pubs.find((p) => ACTIVE.includes(p.status)) ?? null;
  const latest = pubs[0] ?? null;

  // 公開の処理中は状態を確認し続ける
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      loadPubs()
        .then((list) => {
          const p = list.find((x) => x.id === active.id);
          if (!p || ACTIVE.includes(p.status)) return;
          requestId.current = null;
          if (p.status === 'succeeded')
            setNotice(t('publish.status.delivered', { number: num(p.number) }));
          void loadCheck();
        })
        .catch(() => {});
    }, 1000);
    return () => clearInterval(timer);
  }, [active, loadPubs, loadCheck, t]);

  // 証明書の発行待ちのドメインがあれば状態を確認し続ける
  const certPending = settings?.domains.some((d) => d.status === 'verified') ?? false;
  useEffect(() => {
    if (!certPending) return;
    const t = setInterval(() => void loadSettings().catch(() => {}), 3000);
    return () => clearInterval(t);
  }, [certPending, loadSettings]);

  async function act(fn: () => Promise<unknown>, done?: string) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await fn();
      if (done) setNotice(done);
    } catch (e) {
      if (!upgrade.show(e)) setError(errText(e));
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    if (!check) return;
    requestId.current ??= newRequestId();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await pictures(5000);
      await apiFetch(`${base}/publications`, {
        body: { requestId: requestId.current, revisionId: check.revision.id },
      });
      await loadPubs();
    } catch (e) {
      // 通信の失敗は同じ識別子で再試行できるよう残す。それ以外は新しい操作として扱う
      if (!(e instanceof ApiError && e.code === 'network')) requestId.current = null;
      setError(errText(e));
      if (
        e instanceof ApiError &&
        (e.code === 'revision_conflict' || e.code === 'publish_check_failed')
      )
        await loadCheck();
      if (
        e instanceof ApiError &&
        (e.code === 'approval_required' ||
          e.code === 'approval_outdated' ||
          e.code === 'revision_conflict')
      )
        await loadReview();
      if (e instanceof ApiError && e.code === 'publish_busy') await loadPubs();
    } finally {
      setBusy(false);
    }
  }

  const draftAhead = check && live ? check.revision.number !== live.revisionNumber : !!check;
  const errors = check?.checks.filter((c) => c.level === 'error') ?? [];
  const warnings = check?.checks.filter((c) => c.level === 'warning') ?? [];
  const checkText = (c: Check) => st.check(c, check?.seo.find((p) => p.pageId === c.pageId)?.path);
  const previous = live
    ? pubs.find((p) => p.status === 'succeeded' && !p.live && p.number < live.number)
    : undefined;
  // 承認（M09）：下書きの先頭の版への依頼と、公開の条件
  const current =
    review && check && review.current?.revisionId === check.revision.id ? review.current : null;
  // 承認の後に素材が差し替えられた承認は、公開に使えない（承認し直しを依頼する）
  const outdatedAssets =
    current?.status === 'approved' ? (review?.assetsReplacedAfterApproval ?? []) : [];
  // 承認の後に素材が差し替えられた・配信中の公開版が変わった・基準の記録がない承認は、公開に使えない（D-14）
  const outdatedReason =
    current?.status === 'approved' ? (review?.approvalOutdatedReason ?? null) : null;
  const approvalOutdated = !!outdatedReason || outdatedAssets.length > 0;
  const approvalBlocks = !!review?.required && (current?.status !== 'approved' || approvalOutdated);
  const eligibility = review?.eligibility ?? null;
  // 過去の公開版へ戻す承認（D-14）：承認が必須の組織では、依頼 → 別の承認者の承認 → 実行
  const restoreRequired = !!review?.required;
  const restoreState = review?.restore ?? null;
  const pubById = (id: string | null) => (id ? pubs.find((x) => x.id === id) : undefined);
  const publishedAt = (id: string | null) => {
    const x = pubById(id);
    return x ? fmt(x.finishedAt ?? x.createdAt) : '—';
  };
  const liveText = (r: Review) =>
    r.livePublicationNumber
      ? t('publish.restoreReview.live', {
          number: num(r.livePublicationNumber),
          when: publishedAt(r.livePublicationId),
        })
      : t('publish.restoreReview.noLive');
  const approvedRestoreFor = (p: Publication) =>
    !!restoreState?.approved &&
    restoreState.approved.targetPublicationId === p.id &&
    !restoreState.approvedOutdated;

  /** 過去の公開版へ戻す。承認が必須なら承認を依頼し、承認済みなら実行する（承認が任意なら直ちに戻す） */
  function restore(p: Publication) {
    if (restoreRequired && !approvedRestoreFor(p)) {
      if (!confirm(t('publish.history.requestRestoreConfirm', { number: num(p.number) }))) return;
      void act(
        async () => {
          await apiFetch(`${base}/reviews/restore`, {
            body: { publicationId: p.id, note: restoreNote || undefined },
          });
          setRestoreNote('');
          await loadReview();
        },
        t('publish.restoreReview.requestedNotice', { number: num(p.number) }),
      );
      return;
    }
    if (
      !confirm(
        t(
          restoreRequired
            ? 'publish.restoreReview.executeConfirm'
            : 'publish.history.restoreConfirm',
          {
            number: num(p.number),
          },
        ),
      )
    )
      return;
    void act(
      async () => {
        try {
          await apiFetch(`${base}/publications/restore`, {
            body: { requestId: newRequestId(), publicationId: p.id },
          });
        } finally {
          await Promise.all([loadPubs(), loadReview()]);
        }
      },
      t('publish.history.restoredNotice', { number: num(p.number) }),
    );
  }

  /** 復元の承認・差し戻し */
  function decideRestore(r: Review, decision: 'approve' | 'reject') {
    void act(
      async () => {
        try {
          await apiFetch(`${base}/reviews/${r.id}/decision`, {
            body: { decision, note: restoreNote || (decision === 'reject' ? '' : undefined) },
          });
          setRestoreNote('');
        } finally {
          await loadReview();
        }
      },
      decision === 'approve'
        ? t('publish.restoreReview.approvedNotice', { number: num(r.targetPublicationNumber ?? 0) })
        : t('publish.restoreReview.rejectedNotice'),
    );
  }
  const primary = settings?.domains.find((d) => d.isPrimary && d.status === 'active');
  const publicUrl = primary?.url ?? settings?.subdomainUrl;

  return (
    <div className="adm-stack publish-page">
      {upgrade.element}
      {error && (
        <div role="alert" className="adm-alert adm-alert--error">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="adm-alert adm-alert--ok">
          {notice}
        </div>
      )}

      <section className="adm-card adm-stack" aria-label={t('publish.status.title')}>
        <h2 className="adm-h2">{t('publish.status.title')}</h2>
        <p data-testid="live-status">
          {live
            ? t(live.kind === 'restore' ? 'publish.status.liveRestored' : 'publish.status.live', {
                number: num(live.number),
                revision: num(live.revisionNumber),
                source: num(live.sourceNumber),
                when: fmt(live.finishedAt),
              })
            : t('publish.notPublished')}
        </p>
        {publicUrl && (
          <p className="adm-row">
            <span className="adm-muted">{t('publish.status.publicUrl')}</span>
            <a href={publicUrl} target="_blank" rel="noopener" data-testid="public-url">
              {publicUrl}
            </a>
          </p>
        )}
        {badge && (
          <p className="adm-row" data-testid="badge-note">
            <span className="adm-muted">{t('publish.status.badge')}</span>
            <button
              type="button"
              className="adm-btn adm-btn--small vx-upgrade__open"
              onClick={() => upgrade.show(badge)}
            >
              {t('publish.status.removeBadge')}
            </button>
          </p>
        )}
        {check && live && draftAhead && (
          <p className="adm-muted">
            {t('publish.status.draftAhead', {
              draft: num(check.revision.number),
              live: num(live.revisionNumber),
            })}
          </p>
        )}
      </section>

      {review && check && (
        <section
          className="adm-card adm-stack"
          aria-label={t('publish.review.title')}
          id="review"
          data-testid="review-panel"
        >
          <div className="adm-row" style={{ justifyContent: 'space-between' }}>
            <h2 className="adm-h2" style={{ margin: 0 }}>
              {t('publish.review.title')}
            </h2>
            <span className="adm-muted">
              {review.required ? t('publish.review.required') : t('publish.review.optional')}
            </span>
          </div>
          <p data-testid="review-status">
            {t('publish.review.draft', { number: num(check.revision.number) })}
            {current ? (
              <span className={`adm-badge ${REVIEW_STATUS[current.status].cls}`}>
                {t(`publish.review.status.${current.status}`)}
              </span>
            ) : (
              <span className="adm-badge">{t('publish.review.none')}</span>
            )}
            {current && (
              <span className="adm-muted">
                {' '}
                {t('publish.review.requested', {
                  name: current.requestedByName,
                  when: fmt(current.createdAt),
                })}
                {current.decidedByName &&
                  t(
                    current.status === 'approved'
                      ? 'publish.review.decidedApproved'
                      : 'publish.review.decided',
                    { name: current.decidedByName, when: fmt(current.decidedAt) },
                  )}
              </span>
            )}
          </p>
          {current?.requestNote && (
            <p>{t('publish.review.requestNote', { note: current.requestNote })}</p>
          )}
          {current?.decisionNote && (
            <p>
              {t(
                current.status === 'rejected'
                  ? 'publish.review.rejectReason'
                  : 'publish.review.comment',
                { note: current.decisionNote },
              )}
            </p>
          )}
          {current?.status === 'pending' && canApprove && current.requestedBy === meId && (
            <p className="adm-muted">{t('publish.review.selfRequested')}</p>
          )}
          {current?.status === 'pending' && eligibility && eligibility.contributors.length > 0 && (
            <p className="adm-muted" data-testid="review-contributors">
              {t('publish.review.contributors', {
                names: eligibility.contributors.join(t('publish.sep')),
              })}
            </p>
          )}
          {current?.status === 'pending' && eligibility && eligibility.unknownProvenance > 0 && (
            <div
              className="adm-alert adm-alert--warn"
              role="status"
              data-testid="review-unknown-provenance"
            >
              <p style={{ margin: 0 }}>
                {t('publish.review.unknownProvenance', {
                  count: num(eligibility.unknownProvenance),
                })}
              </p>
              <ul style={{ margin: '4px 0' }}>
                {eligibility.unknownChanges.map((u) => (
                  <li key={`${u.kind}:${u.ref}:${u.version ?? ''}`}>
                    {u.kind === 'asset'
                      ? t('publish.review.unknownAsset', {
                          name: u.name,
                          version: num(u.version ?? 1),
                        })
                      : t('publish.review.unknownRevision', { number: u.ref, summary: u.name })}
                  </li>
                ))}
              </ul>
              <p style={{ margin: 0 }}>{t('publish.review.unknownRecovery')}</p>
            </div>
          )}
          {current?.status === 'pending' && eligibility?.reason === 'contributor' && (
            <p className="adm-alert adm-alert--warn" role="status" data-testid="review-ineligible">
              {t('publish.review.ineligible')}
            </p>
          )}
          {approvalOutdated && (
            <p className="adm-alert adm-alert--warn" role="status" data-testid="review-outdated">
              {outdatedReason === 'live_changed'
                ? t('publish.review.outdatedLive')
                : outdatedReason === 'no_baseline'
                  ? t('publish.review.outdatedNoBaseline')
                  : t('publish.review.outdated', { count: num(outdatedAssets.length) })}
            </p>
          )}
          {(!current || !['pending', 'approved'].includes(current.status) || approvalOutdated) &&
            canEdit && (
              <div className="adm-stack">
                <label className="adm-field">
                  <span>{t('publish.review.noteLabel')}</span>
                  <textarea
                    className="adm-input"
                    rows={2}
                    maxLength={1000}
                    value={reviewNote}
                    onChange={(e) => setReviewNote(e.target.value)}
                    placeholder={t('publish.review.notePlaceholder')}
                  />
                </label>
                <div className="adm-row">
                  <button
                    className="adm-btn adm-btn--primary"
                    disabled={busy}
                    onClick={() =>
                      act(
                        async () => {
                          await apiFetch(`${base}/reviews`, {
                            body: { revisionId: check.revision.id, note: reviewNote || undefined },
                          });
                          setReviewNote('');
                          await loadReview();
                        },
                        t('publish.review.requestedNotice', { number: num(check.revision.number) }),
                      )
                    }
                  >
                    {t('publish.review.request')}
                  </button>
                </div>
              </div>
            )}
          {current?.status === 'pending' && canApprove && current.requestedBy !== meId && (
            <div className="adm-stack">
              <p className="adm-muted">{t('publish.review.diffHint')}</p>
              <label className="adm-field">
                <span>{t('publish.review.decisionLabel')}</span>
                <textarea
                  className="adm-input"
                  rows={2}
                  maxLength={1000}
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                />
              </label>
              <div className="adm-row">
                <button
                  className="adm-btn adm-btn--primary"
                  disabled={busy || eligibility?.canApprove === false}
                  onClick={() =>
                    act(
                      async () => {
                        try {
                          await apiFetch(`${base}/reviews/${current.id}/decision`, {
                            body: { decision: 'approve', note: reviewNote || undefined },
                          });
                          setReviewNote('');
                        } finally {
                          await Promise.all([loadReview(), loadCheck()]);
                        }
                      },
                      t('publish.review.approvedNotice', { number: num(current.revisionNumber) }),
                    )
                  }
                >
                  {t('publish.review.approve')}
                </button>
                <button
                  className="adm-btn adm-btn--danger"
                  disabled={busy}
                  onClick={() =>
                    act(
                      async () => {
                        try {
                          await apiFetch(`${base}/reviews/${current.id}/decision`, {
                            body: { decision: 'reject', note: reviewNote },
                          });
                          setReviewNote('');
                        } finally {
                          await loadReview();
                        }
                      },
                      t('publish.review.rejectedNotice', { number: num(current.revisionNumber) }),
                    )
                  }
                >
                  {t('publish.review.reject')}
                </button>
              </div>
            </div>
          )}
          {current?.status === 'pending' && (current.requestedBy === meId || canApprove) && (
            <div className="adm-row">
              <button
                className="adm-btn adm-btn--small"
                disabled={busy}
                onClick={() =>
                  act(async () => {
                    await apiFetch(`${base}/reviews/${current.id}/withdraw`, { method: 'POST' });
                    await loadReview();
                  }, t('publish.review.withdrawnNotice'))
                }
              >
                {t('publish.review.withdraw')}
              </button>
            </div>
          )}
          {review.history.length > 0 && (
            <details>
              <summary>{t('publish.review.history', { count: review.history.length })}</summary>
              <ul className="adm-list" aria-label={t('publish.review.historyList')}>
                {review.history.map((r) => (
                  <li key={r.id} className="adm-row">
                    <strong>{t('publish.version', { number: num(r.revisionNumber) })}</strong>
                    <span className={`adm-badge ${REVIEW_STATUS[r.status].cls}`}>
                      {t(`publish.review.status.${r.status}`)}
                    </span>
                    <span className="adm-muted">
                      {t('publish.review.requested', {
                        name: r.requestedByName,
                        when: fmt(r.createdAt),
                      })}
                      {r.decidedByName &&
                        t('publish.review.decidedBy', {
                          name: r.decidedByName,
                          when: fmt(r.decidedAt),
                        })}
                    </span>
                    {r.decisionNote && (
                      <span className="adm-muted">
                        {t('publish.review.quoted', { note: r.decisionNote })}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      <section className="adm-card adm-stack" aria-label={t('publish.run.title')}>
        <h2 className="adm-h2">{t('publish.run.title')}</h2>
        {check && (
          <p className="adm-muted">
            {t('publish.run.target', { number: num(check.revision.number) })}
            {check.checks.length === 0 && t('publish.run.noIssues')}
          </p>
        )}
        {errors.length > 0 && (
          <div className="adm-alert adm-alert--error">
            <strong>{t('publish.run.errorsTitle')}</strong>
            <ul aria-label={t('publish.run.errorsList')}>
              {errors.map((c, i) => (
                <li key={i}>{checkText(c)}</li>
              ))}
            </ul>
          </div>
        )}
        {warnings.length > 0 && (
          <div className="adm-alert adm-alert--warn">
            <strong>{t('publish.run.warningsTitle')}</strong>
            <ul aria-label={t('publish.run.warningsList')}>
              {warnings.map((c, i) => (
                <li key={i}>{checkText(c)}</li>
              ))}
            </ul>
          </div>
        )}
        {check && check.seo.length > 0 && (
          <details className="publish-seo">
            <summary>{t('publish.seo.summary', { count: check.seo.length })}</summary>
            <p className="adm-muted">{t('publish.seo.lead')}</p>
            <div className="publish-seo__scroll">
              <table className="adm-table" data-testid="seo-table">
                <thead>
                  <tr>
                    <th scope="col">URL</th>
                    <th scope="col">{t('publish.seo.colTitle')}</th>
                    <th scope="col">{t('publish.seo.colSearch')}</th>
                    <th scope="col">{t('publish.seo.colTypes')}</th>
                  </tr>
                </thead>
                <tbody>
                  {check.seo.map((p) => (
                    <tr key={p.pageId} data-testid={`seo-${p.path}`}>
                      <td>{p.path}</td>
                      <td>
                        <div>{p.title}</div>
                        <div className="adm-muted">
                          {p.description ?? t('publish.seo.noDescription')}
                          <span className="adm-badge">
                            {t(`publish.seo.source.${p.descriptionSource}`)}
                          </span>
                        </div>
                      </td>
                      <td>
                        {p.indexable ? (
                          <span className="adm-badge adm-badge--ok">
                            {t('publish.seo.indexable')}
                          </span>
                        ) : (
                          <span className="adm-badge adm-badge--warn">
                            {t('publish.seo.noindex')}
                          </span>
                        )}
                      </td>
                      <td>{p.types.join(t('publish.seo.typeSep')) || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
        {active ? (
          <div className="adm-row" role="status" aria-live="polite">
            <span className="ai-panel__spinner" aria-hidden="true" />
            <span data-testid="publish-progress">
              {t(active.status === 'queued' ? 'publish.run.queued' : 'publish.run.building', {
                number: num(active.number),
              })}
              {active.error ? t('publish.run.retrying', { reason: st.pubError(active.error) }) : ''}
            </span>
            {canPublish && (
              <button
                className="adm-btn adm-btn--small"
                disabled={busy}
                onClick={() =>
                  act(
                    async () => {
                      await apiFetch(`${base}/publications/${active.id}/cancel`, {
                        method: 'POST',
                      });
                      requestId.current = null;
                      await loadPubs();
                    },
                    t('publish.run.cancelledNotice', { number: num(active.number) }),
                  )
                }
              >
                {t('publish.run.cancel')}
              </button>
            )}
          </div>
        ) : (
          <div className="adm-row">
            <button
              className="adm-btn adm-btn--primary"
              disabled={!canPublish || busy || !check || !check.canPublish || approvalBlocks}
              onClick={() => void publish()}
            >
              {t('publish.run.submit')}
            </button>
            {!canPublish && <span className="adm-muted">{t('publish.run.noPermission')}</span>}
            {canPublish && approvalBlocks && (
              <span className="adm-muted" data-testid="approval-required">
                {current?.status === 'pending'
                  ? t('publish.run.awaitingApproval')
                  : approvalOutdated
                    ? t(
                        outdatedReason === 'live_changed'
                          ? 'publish.run.approvalOutdatedLive'
                          : outdatedReason === 'no_baseline'
                            ? 'publish.run.approvalOutdatedNoBaseline'
                            : 'publish.run.approvalOutdated',
                      )
                    : t('publish.run.needsApproval')}
              </span>
            )}
          </div>
        )}
        {latest && !active && latest.status === 'failed' && (
          <div role="alert" className="adm-alert adm-alert--error">
            {t('publish.run.failed', {
              number: num(latest.number),
              reason: latest.error ? st.pubError(latest.error) : '',
            })}
          </div>
        )}
      </section>

      <section className="adm-card adm-stack" aria-label={t('publish.history.title')}>
        <div className="adm-row" style={{ justifyContent: 'space-between' }}>
          <h2 className="adm-h2" style={{ margin: 0 }}>
            {t('publish.history.title')}
          </h2>
          {canPublish && previous && (
            <button
              className="adm-btn"
              disabled={busy || !!active}
              onClick={() => {
                if (restoreRequired) return restore(previous);
                if (
                  !confirm(
                    t('publish.history.rollbackConfirm', {
                      number: num(previous.number),
                      revision: num(previous.revisionNumber),
                    }),
                  )
                )
                  return;
                void act(
                  async () => {
                    await apiFetch(`${base}/publications/restore`, {
                      body: { requestId: newRequestId(), publicationId: previous.id },
                    });
                    await loadPubs();
                  },
                  t('publish.history.restoredNotice', { number: num(previous.number) }),
                );
              }}
            >
              {t('publish.history.rollback')}
            </button>
          )}
        </div>
        {restoreRequired && restoreState && (restoreState.pending || restoreState.approved) && (
          <div className="adm-stack adm-alert" data-testid="restore-review">
            <strong>{t('publish.restoreReview.title')}</strong>
            {restoreState.pending &&
              (() => {
                const r = restoreState.pending;
                return (
                  <>
                    <p style={{ margin: 0 }} data-testid="restore-review-pending">
                      {t('publish.restoreReview.pending', {
                        target: num(r.targetPublicationNumber ?? 0),
                        published: publishedAt(r.targetPublicationId),
                        live: liveText(r),
                      })}
                    </p>
                    <p className="adm-muted" style={{ margin: 0 }}>
                      {t('publish.restoreReview.requested', {
                        name: r.requestedByName,
                        when: fmt(r.createdAt),
                      })}
                    </p>
                    {r.requestNote && (
                      <p style={{ margin: 0 }}>
                        {t('publish.review.requestNote', { note: r.requestNote })}
                      </p>
                    )}
                    {canApprove && r.requestedBy === meId && (
                      <p className="adm-muted" style={{ margin: 0 }}>
                        {t('publish.restoreReview.selfRequested')}
                      </p>
                    )}
                    {canApprove && r.requestedBy !== meId && (
                      <>
                        <label className="adm-field">
                          <span>{t('publish.review.decisionLabel')}</span>
                          <textarea
                            className="adm-input"
                            rows={2}
                            maxLength={1000}
                            value={restoreNote}
                            onChange={(e) => setRestoreNote(e.target.value)}
                          />
                        </label>
                        <div className="adm-row">
                          <button
                            className="adm-btn adm-btn--primary"
                            disabled={busy}
                            onClick={() => decideRestore(r, 'approve')}
                          >
                            {t('publish.restoreReview.approve')}
                          </button>
                          <button
                            className="adm-btn adm-btn--danger"
                            disabled={busy}
                            onClick={() => decideRestore(r, 'reject')}
                          >
                            {t('publish.restoreReview.reject')}
                          </button>
                        </div>
                      </>
                    )}
                    {(r.requestedBy === meId || canApprove) && (
                      <div className="adm-row">
                        <button
                          className="adm-btn adm-btn--small"
                          disabled={busy}
                          onClick={() =>
                            act(async () => {
                              await apiFetch(`${base}/reviews/${r.id}/withdraw`, {
                                method: 'POST',
                              });
                              await loadReview();
                            }, t('publish.review.withdrawnNotice'))
                          }
                        >
                          {t('publish.restoreReview.withdraw')}
                        </button>
                      </div>
                    )}
                  </>
                );
              })()}
            {restoreState.approved &&
              (() => {
                const r = restoreState.approved;
                const target = pubById(r.targetPublicationId);
                return (
                  <>
                    <p style={{ margin: 0 }} data-testid="restore-review-approved">
                      {t('publish.restoreReview.approved', {
                        target: num(r.targetPublicationNumber ?? 0),
                        published: publishedAt(r.targetPublicationId),
                        name: r.decidedByName ?? '',
                      })}
                    </p>
                    {restoreState.approvedOutdated ? (
                      <>
                        <p
                          className="adm-alert adm-alert--warn"
                          role="status"
                          data-testid="restore-outdated"
                          style={{ margin: 0 }}
                        >
                          {t('publish.restoreReview.outdated')}
                        </p>
                        {canPublish && target && (
                          <div className="adm-row">
                            <button
                              className="adm-btn"
                              disabled={busy || !!active}
                              onClick={() => restore(target)}
                            >
                              {t('publish.restoreReview.requestAgain')}
                            </button>
                          </div>
                        )}
                      </>
                    ) : (
                      canPublish &&
                      target && (
                        <div className="adm-row">
                          <button
                            className="adm-btn adm-btn--primary"
                            data-testid="restore-execute"
                            disabled={busy || !!active}
                            onClick={() => restore(target)}
                          >
                            {t('publish.restoreReview.execute')}
                          </button>
                        </div>
                      )
                    )}
                  </>
                );
              })()}
          </div>
        )}
        {restoreRequired && restoreState && restoreState.history.length > 0 && (
          <details>
            <summary>
              {t('publish.restoreReview.history', { count: restoreState.history.length })}
            </summary>
            <ul className="adm-list" data-testid="restore-review-history">
              {restoreState.history.map((r) => (
                <li key={r.id} className="adm-row">
                  <span>
                    {t('publish.restoreReview.historyItem', {
                      target: num(r.targetPublicationNumber ?? 0),
                      live: liveText(r),
                    })}
                  </span>
                  <span className={`adm-badge ${REVIEW_STATUS[r.status].cls}`}>
                    {t(`publish.review.status.${r.status}`)}
                  </span>
                  <span className="adm-muted">
                    {t('publish.review.requested', {
                      name: r.requestedByName,
                      when: fmt(r.createdAt),
                    })}
                    {r.decidedByName &&
                      t('publish.review.decidedBy', {
                        name: r.decidedByName,
                        when: fmt(r.decidedAt),
                      })}
                  </span>
                  {r.decisionNote && (
                    <span className="adm-muted">
                      {t('publish.review.quoted', { note: r.decisionNote })}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </details>
        )}
        {pubs.length === 0 ? (
          <p className="adm-muted">{t('publish.notPublished')}</p>
        ) : (
          <ul className="adm-list" aria-label={t('publish.history.list')}>
            {pubs.map((p) => (
              <li key={p.id} className="adm-row" data-testid={`publication-${p.number}`}>
                <strong>{t('publish.number', { number: num(p.number) })}</strong>
                <span className={`adm-badge ${STATUS[p.status].cls}`}>
                  {t(`publish.history.status.${p.status}`)}
                </span>
                {p.live && (
                  <span className="adm-badge adm-badge--ok">{t('publish.history.live')}</span>
                )}
                <span className="adm-muted">
                  {p.kind === 'restore'
                    ? t('publish.history.restoredFrom', { number: num(p.sourceNumber) })
                    : t('publish.version', { number: num(p.revisionNumber) })}
                  {t('publish.sep')}
                  {fmt(p.finishedAt ?? p.createdAt)}
                  {p.pageCount ? t('publish.history.pages', { count: p.pageCount }) : ''}
                </span>
                {p.status === 'failed' && p.error && (
                  <span className="adm-muted">
                    {t('publish.history.error', { reason: st.pubError(p.error) })}
                  </span>
                )}
                {p.approval && (
                  <span className="adm-muted" data-testid={`publication-${p.number}-approval`}>
                    {t('publish.history.approval', {
                      approver: p.approval.approvedByName ?? '',
                      requester: p.approval.requestedByName,
                    })}
                  </span>
                )}
                {p.createdByName && (
                  <span className="adm-muted">
                    {t('publish.history.publishedBy', { name: p.createdByName })}
                  </span>
                )}
                {canPublish && p.status === 'succeeded' && !p.live && (
                  <button
                    className="adm-btn adm-btn--small"
                    data-testid={`restore-${p.number}`}
                    disabled={busy || !!active}
                    onClick={() => restore(p)}
                  >
                    {!restoreRequired
                      ? t('publish.history.restore')
                      : approvedRestoreFor(p)
                        ? t('publish.restoreReview.execute')
                        : t('publish.history.requestRestore')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {settings && (
        <DomainsSection
          base={base}
          settings={settings}
          sites={sites}
          canPublish={canPublish}
          busy={busy}
          act={act}
          reload={loadSettings}
        />
      )}

      <SharesSection base={base} shares={shares} canEdit={canEdit} act={act} reload={loadShares} />
    </div>
  );
}

function DomainsSection({
  base,
  settings,
  sites,
  canPublish,
  busy,
  act,
  reload,
}: {
  base: string;
  settings: Settings;
  sites: SiteSummary[];
  canPublish: boolean;
  busy: boolean;
  act: (fn: () => Promise<unknown>, done?: string) => Promise<void>;
  reload: () => Promise<void>;
}) {
  const t = useT();
  const st = useServerText();
  const [sub, setSub] = useState(settings.subdomain);
  const [host, setHost] = useState('');
  const [moveTo, setMoveTo] = useState<Record<string, string>>({});
  return (
    <section className="adm-card adm-stack" aria-label={t('publish.domains.title')}>
      <h2 className="adm-h2">{t('publish.domains.title')}</h2>
      {settings.certSimulated && (
        <p className="adm-alert adm-alert--warn">{t('publish.domains.simulated')}</p>
      )}
      <form
        className="adm-row"
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            await apiFetch(`${base}/subdomain`, { method: 'PUT', body: { subdomain: sub } });
            await reload();
          }, t('publish.domains.subdomainChanged'));
        }}
      >
        <label className="adm-field" style={{ flex: '1 1 240px' }}>
          <span>{t('publish.domains.subdomain')}</span>
          <span className="adm-row" style={{ flexWrap: 'nowrap', fontWeight: 400 }}>
            <input
              value={sub}
              onChange={(e) => setSub(e.target.value)}
              disabled={!canPublish}
              aria-label={t('publish.domains.subdomain')}
            />
            <span className="adm-muted">.{settings.sitesBaseDomain}</span>
          </span>
        </label>
        {canPublish && (
          <button className="adm-btn" disabled={busy || sub === settings.subdomain}>
            {t('publish.domains.change')}
          </button>
        )}
      </form>

      <h3 className="adm-h2">{t('publish.domains.custom')}</h3>
      {settings.domains.length === 0 && <p className="adm-muted">{t('publish.domains.none')}</p>}
      <ul className="adm-list" aria-label={t('publish.domains.list')}>
        {settings.domains.map((d) => (
          <li key={d.id} className="adm-card adm-stack" data-testid={`domain-${d.hostname}`}>
            <div className="adm-row">
              <strong>{d.hostname}</strong>
              <span className={`adm-badge ${DOMAIN_STATUS[d.status].cls}`}>
                {t(`publish.domains.status.${d.status}`)}
              </span>
              {d.isPrimary && (
                <span className="adm-badge adm-badge--ok">{t('publish.domains.primary')}</span>
              )}
              {d.status === 'active' && d.certSimulated && (
                <span className="adm-badge">{t('publish.domains.simulatedCert')}</span>
              )}
            </div>
            {d.lastError && d.status !== 'active' && (
              <p className="adm-muted" role="note">
                {st.domainError(d.lastError)}
              </p>
            )}
            {d.status !== 'active' && (
              <div className="adm-stack" style={{ gap: 4 }}>
                <p className="adm-muted">{t('publish.domains.dnsHint')}</p>
                <div style={{ overflowX: 'auto' }}>
                  <table className="adm-table">
                    <thead>
                      <tr>
                        <th>{t('publish.domains.colType')}</th>
                        <th>{t('publish.domains.colName')}</th>
                        <th>{t('publish.domains.colValue')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>{t('publish.domains.txt')}</td>
                        <td>
                          <code>{d.dns.txt.name}</code>
                        </td>
                        <td>
                          <code data-testid="txt-value">{d.dns.txt.value}</code>
                        </td>
                      </tr>
                      <tr>
                        <td>{t('publish.domains.cname')}</td>
                        <td>
                          <code>{d.dns.cname.name}</code>
                        </td>
                        <td>
                          <code>{d.dns.cname.value}</code>
                        </td>
                      </tr>
                      {d.dns.a.map((ip) => (
                        <tr key={ip}>
                          <td>{t('publish.domains.a')}</td>
                          <td>
                            <code>{d.hostname}</code>
                          </td>
                          <td>
                            <code>{ip}</code>
                          </td>
                        </tr>
                      ))}
                      {d.dns.aaaa.map((ip) => (
                        <tr key={ip}>
                          <td>{t('publish.domains.aaaa')}</td>
                          <td>
                            <code>{d.hostname}</code>
                          </td>
                          <td>
                            <code>{ip}</code>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            {canPublish && (
              <div className="adm-row">
                {d.status === 'pending' && (
                  <button
                    className="adm-btn adm-btn--primary adm-btn--small"
                    disabled={busy}
                    onClick={() =>
                      act(async () => {
                        const r = await apiFetch<{ verified: boolean }>(
                          `${base}/domains/${d.id}/verify`,
                          { method: 'POST' },
                        );
                        await reload();
                        if (!r.verified)
                          throw new ApiError(
                            400,
                            'not_verified',
                            t('publish.domains.notVerified'),
                            null,
                          );
                      }, t('publish.domains.verifiedNotice'))
                    }
                  >
                    {t('publish.domains.verify')}
                  </button>
                )}
                {d.status === 'active' && (
                  <button
                    className="adm-btn adm-btn--small"
                    disabled={busy}
                    onClick={() =>
                      act(async () => {
                        await apiFetch(`${base}/domains/${d.id}/primary`, {
                          body: { primary: !d.isPrimary },
                        });
                        await reload();
                      })
                    }
                  >
                    {d.isPrimary
                      ? t('publish.domains.unsetPrimary')
                      : t('publish.domains.setPrimary')}
                  </button>
                )}
                {d.status !== 'pending' && sites.length > 0 && (
                  <span className="adm-row">
                    <select
                      aria-label={t('publish.domains.moveTarget', { host: d.hostname })}
                      value={moveTo[d.id] ?? ''}
                      onChange={(e) => setMoveTo({ ...moveTo, [d.id]: e.target.value })}
                      className="adm-input"
                      style={{ width: 'auto' }}
                    >
                      <option value="">{t('publish.domains.moveTargetPlaceholder')}</option>
                      {sites.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                    <button
                      className="adm-btn adm-btn--small"
                      disabled={busy || !moveTo[d.id]}
                      onClick={() => {
                        const target = sites.find((s) => s.id === moveTo[d.id]);
                        if (
                          !target ||
                          !confirm(
                            t('publish.domains.moveConfirm', {
                              host: d.hostname,
                              site: target.name,
                            }),
                          )
                        )
                          return;
                        void act(
                          async () => {
                            await apiFetch(`${base}/domains/${d.id}/move`, {
                              body: { siteId: target.id },
                            });
                            await reload();
                          },
                          t('publish.domains.movedNotice', { host: d.hostname, site: target.name }),
                        );
                      }}
                    >
                      {t('publish.domains.move')}
                    </button>
                  </span>
                )}
                <button
                  className="adm-btn adm-btn--small adm-btn--danger"
                  disabled={busy}
                  onClick={() => {
                    if (!confirm(t('publish.domains.removeConfirm', { host: d.hostname }))) return;
                    void act(
                      async () => {
                        await apiFetch(`${base}/domains/${d.id}`, { method: 'DELETE' });
                        await reload();
                      },
                      t('publish.domains.removedNotice', { host: d.hostname }),
                    );
                  }}
                >
                  {t('publish.domains.remove')}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {canPublish && (
        <form
          className="adm-row"
          onSubmit={(e) => {
            e.preventDefault();
            void act(async () => {
              await apiFetch(`${base}/domains`, { body: { hostname: host } });
              setHost('');
              await reload();
            }, t('publish.domains.addedNotice'));
          }}
        >
          <label className="adm-field" style={{ flex: '1 1 240px' }}>
            <span>{t('publish.domains.addLabel')}</span>
            <input
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder={t('publish.domains.addPlaceholder')}
              required
            />
          </label>
          <button className="adm-btn" disabled={busy || !host.trim()}>
            {t('publish.domains.add')}
          </button>
        </form>
      )}
    </section>
  );
}

function SharesSection({
  base,
  shares,
  canEdit,
  act,
  reload,
}: {
  base: string;
  shares: Share[];
  canEdit: boolean;
  act: (fn: () => Promise<unknown>, done?: string) => Promise<void>;
  reload: () => Promise<void>;
}) {
  const t = useT();
  const fmt = useFmt();
  const [label, setLabel] = useState('');
  const [emails, setEmails] = useState('');
  const [days, setDays] = useState(14);
  const [pin, setPin] = useState(true);
  const [created, setCreated] = useState<Share | null>(null);
  return (
    <section className="adm-card adm-stack" aria-label={t('publish.shares.region')}>
      <h2 className="adm-h2">{t('publish.shares.title')}</h2>
      <p className="adm-muted">{t('publish.shares.lead')}</p>
      {canEdit && (
        <form
          className="adm-stack"
          onSubmit={(e) => {
            e.preventDefault();
            void act(async () => {
              const r = await apiFetch<{ share: Share }>(`${base}/shares`, {
                body: {
                  label,
                  emails: emails
                    .split(/[\s,、]+/)
                    .map((s) => s.trim())
                    .filter(Boolean),
                  expiresInDays: days,
                  pinRevision: pin,
                },
              });
              setCreated(r.share);
              setLabel('');
              setEmails('');
              await reload();
            }, t('publish.shares.createdNotice'));
          }}
        >
          <div className="adm-row">
            <label className="adm-field" style={{ flex: '1 1 200px' }}>
              <span>{t('publish.shares.name')}</span>
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder={t('publish.shares.namePlaceholder')}
                required
              />
            </label>
            <label className="adm-field">
              <span>{t('publish.shares.expiry')}</span>
              <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
                <option value={7}>{t('publish.shares.days', { count: 7 })}</option>
                <option value={14}>{t('publish.shares.days', { count: 14 })}</option>
                <option value={30}>{t('publish.shares.days', { count: 30 })}</option>
              </select>
            </label>
          </div>
          <label className="adm-field">
            <span>{t('publish.shares.emails')}</span>
            <textarea value={emails} onChange={(e) => setEmails(e.target.value)} required />
          </label>
          <label className="adm-row">
            <input type="checkbox" checked={pin} onChange={(e) => setPin(e.target.checked)} />
            {t('publish.shares.pin')}
          </label>
          <div>
            <button className="adm-btn adm-btn--primary">{t('publish.shares.create')}</button>
          </div>
        </form>
      )}
      {created && (
        <p className="adm-alert adm-alert--ok">
          {t('publish.shares.link')}
          <code data-testid="share-url">{created.url}</code>
        </p>
      )}
      <ul className="adm-list" aria-label={t('publish.shares.list')}>
        {shares.map((s) => (
          <li key={s.id} className="adm-row">
            <strong>{s.label}</strong>
            <span className={`adm-badge ${s.active ? 'adm-badge--ok' : ''}`}>
              {s.active
                ? t('publish.shares.status.active')
                : s.revokedAt
                  ? t('publish.shares.status.revoked')
                  : t('publish.shares.status.expired')}
            </span>
            <span className="adm-muted">
              {s.revisionNumber
                ? t('publish.version', { number: num(s.revisionNumber) })
                : t('publish.shares.latestDraft')}
              {t('publish.sep')}
              {s.emails.join(t('publish.shares.emailSep'))}
              {t('publish.sep')}
              {t('publish.shares.until', { when: fmt(s.expiresAt) })}
            </span>
            {s.active && (
              <>
                <button
                  className="adm-btn adm-btn--small"
                  onClick={() =>
                    void navigator.clipboard
                      ?.writeText(s.url)
                      .then(() => alert(t('publish.shares.copied')))
                      .catch(() => prompt(t('publish.shares.linkPrompt'), s.url))
                  }
                >
                  {t('publish.shares.copy')}
                </button>
                {canEdit && (
                  <button
                    className="adm-btn adm-btn--small adm-btn--danger"
                    onClick={() => {
                      if (!confirm(t('publish.shares.revokeConfirm', { name: s.label }))) return;
                      void act(async () => {
                        await apiFetch(`${base}/shares/${s.id}/revoke`, { method: 'POST' });
                        await reload();
                      }, t('publish.shares.revokedNotice'));
                    }}
                  >
                    {t('publish.shares.revoke')}
                  </button>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
