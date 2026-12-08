'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';

type PubStatus = 'queued' | 'building' | 'succeeded' | 'failed' | 'cancelled';
interface Check {
  level: 'error' | 'warning';
  code: string;
  message: string;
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
  history: Review[];
}
const REVIEW_STATUS: Record<ReviewStatus, { label: string; cls: string }> = {
  pending: { label: '承認待ち', cls: 'adm-badge--warn' },
  approved: { label: '承認済み', cls: 'adm-badge--ok' },
  rejected: { label: '差し戻し', cls: 'adm-badge--danger' },
  withdrawn: { label: '取り下げ', cls: '' },
  superseded: { label: '無効（承認後に変更あり）', cls: '' },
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

const DESCRIPTION_SOURCE: Record<PageSeo['descriptionSource'], string> = {
  seo: '設定済み',
  page: 'ページの説明',
  generated: '本文から自動作成',
  none: 'なし',
};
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

const STATUS: Record<PubStatus, { label: string; cls: string }> = {
  queued: { label: '順番待ち', cls: '' },
  building: { label: '作成中', cls: 'adm-badge--warn' },
  succeeded: { label: '完了', cls: 'adm-badge--ok' },
  failed: { label: '失敗', cls: 'adm-badge--danger' },
  cancelled: { label: '中止', cls: '' },
};
const DOMAIN_STATUS: Record<Domain['status'], { label: string; cls: string }> = {
  pending: { label: '所有の確認待ち', cls: 'adm-badge--warn' },
  verified: { label: '証明書の発行待ち', cls: 'adm-badge--warn' },
  active: { label: '配信中（HTTPS）', cls: 'adm-badge--ok' },
};
const ACTIVE: PubStatus[] = ['queued', 'building'];

const fmt = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('ja-JP', {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';
const newRequestId = () => `pub_${crypto.randomUUID().replace(/-/g, '')}`;
const errText = (e: unknown) => (e instanceof ApiError ? e.message : '失敗しました');

export function PublishClient({
  orgId,
  siteId,
  canPublish,
  canEdit,
  canApprove = false,
  meId = '',
}: {
  orgId: string;
  siteId: string;
  canPublish: boolean;
  canEdit: boolean;
  /** 承認・差し戻しができる（承認者・管理者・所有者。M09） */
  canApprove?: boolean;
  meId?: string;
}) {
  const base = `/api/v1/orgs/${orgId}/sites/${siteId}`;
  const [check, setCheck] = useState<DraftCheck | null>(null);
  const [pubs, setPubs] = useState<Publication[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [shares, setShares] = useState<Share[]>([]);
  const [sites, setSites] = useState<SiteSummary[]>([]);
  const [review, setReview] = useState<ReviewSummary | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** 公開操作の識別子（通信の再試行・連打で同じ公開版になるよう、結果が出るまで使い回す） */
  const requestId = useRef<string | null>(null);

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
    const t = setInterval(() => {
      loadPubs()
        .then((list) => {
          const p = list.find((x) => x.id === active.id);
          if (!p || ACTIVE.includes(p.status)) return;
          requestId.current = null;
          if (p.status === 'succeeded') setNotice(`公開 #${p.number} を配信しました`);
          void loadCheck();
        })
        .catch(() => {});
    }, 1000);
    return () => clearInterval(t);
  }, [active, loadPubs, loadCheck]);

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
      setError(errText(e));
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
        (e.code === 'approval_required' || e.code === 'revision_conflict')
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
  const previous = live
    ? pubs.find((p) => p.status === 'succeeded' && !p.live && p.number < live.number)
    : undefined;
  // 承認（M09）：下書きの先頭の版への依頼と、公開の条件
  const current =
    review && check && review.current?.revisionId === check.revision.id ? review.current : null;
  const approvalBlocks = !!review?.required && current?.status !== 'approved';
  const primary = settings?.domains.find((d) => d.isPrimary && d.status === 'active');
  const publicUrl = primary?.url ?? settings?.subdomainUrl;

  return (
    <div className="adm-stack publish-page">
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

      <section className="adm-card adm-stack" aria-label="公開の状態">
        <h2 className="adm-h2">公開の状態</h2>
        <p data-testid="live-status">
          {live
            ? `配信中：公開 #${live.number}（下書きの版 ${live.revisionNumber}${live.kind === 'restore' ? `・公開 #${live.sourceNumber} を復元` : ''}）${fmt(live.finishedAt)}`
            : 'まだ公開していません'}
        </p>
        {publicUrl && (
          <p className="adm-row">
            <span className="adm-muted">公開URL</span>
            <a href={publicUrl} target="_blank" rel="noopener" data-testid="public-url">
              {publicUrl}
            </a>
          </p>
        )}
        {check && live && draftAhead && (
          <p className="adm-muted">
            下書き（版 {check.revision.number}）は公開版（版 {live.revisionNumber}
            ）と異なります。公開するまで公開ページには反映されません。
          </p>
        )}
      </section>

      {review && check && (
        <section
          className="adm-card adm-stack"
          aria-label="承認"
          id="review"
          data-testid="review-panel"
        >
          <div className="adm-row" style={{ justifyContent: 'space-between' }}>
            <h2 className="adm-h2" style={{ margin: 0 }}>
              承認
            </h2>
            <span className="adm-muted">
              {review.required ? 'この組織では公開に承認が必要です' : '承認は任意です'}
            </span>
          </div>
          <p data-testid="review-status">
            下書きの版 {check.revision.number}：
            {current ? (
              <span className={`adm-badge ${REVIEW_STATUS[current.status].cls}`}>
                {REVIEW_STATUS[current.status].label}
              </span>
            ) : (
              <span className="adm-badge">承認の依頼なし</span>
            )}
            {current && (
              <span className="adm-muted">
                {' '}
                依頼：{current.requestedByName}（{fmt(current.createdAt)}）
                {current.decidedByName &&
                  `・${current.status === 'approved' ? '承認' : '判断'}：${current.decidedByName}（${fmt(current.decidedAt)}）`}
              </span>
            )}
          </p>
          {current?.requestNote && <p>依頼の内容：{current.requestNote}</p>}
          {current?.decisionNote && (
            <p>
              {current.status === 'rejected' ? '差し戻しの理由' : 'コメント'}：
              {current.decisionNote}
            </p>
          )}
          {current?.status === 'pending' && canApprove && current.requestedBy === meId && (
            <p className="adm-muted">
              自分が依頼した版は承認できません。別の承認者に依頼してください。
            </p>
          )}
          {(!current || !['pending', 'approved'].includes(current.status)) && canEdit && (
            <div className="adm-stack">
              <label className="adm-field">
                <span>承認者への伝言（任意）</span>
                <textarea
                  className="adm-input"
                  rows={2}
                  maxLength={1000}
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                  placeholder="変更した内容・確認してほしい点"
                />
              </label>
              <div className="adm-row">
                <button
                  className="adm-btn adm-btn--primary"
                  disabled={busy}
                  onClick={() =>
                    act(async () => {
                      await apiFetch(`${base}/reviews`, {
                        body: { revisionId: check.revision.id, note: reviewNote || undefined },
                      });
                      setReviewNote('');
                      await loadReview();
                    }, `版 ${check.revision.number} の承認を依頼しました`)
                  }
                >
                  この版の承認を依頼する
                </button>
              </div>
            </div>
          )}
          {current?.status === 'pending' && canApprove && current.requestedBy !== meId && (
            <div className="adm-stack">
              <p className="adm-muted">
                公開中の版との差分は、制作スタジオの「版の履歴」で確認できます。承認すると、公開担当がこの版を公開できます。
              </p>
              <label className="adm-field">
                <span>コメント（差し戻しは必須）</span>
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
                  disabled={busy}
                  onClick={() =>
                    act(async () => {
                      try {
                        await apiFetch(`${base}/reviews/${current.id}/decision`, {
                          body: { decision: 'approve', note: reviewNote || undefined },
                        });
                        setReviewNote('');
                      } finally {
                        await Promise.all([loadReview(), loadCheck()]);
                      }
                    }, `版 ${current.revisionNumber} を承認しました`)
                  }
                >
                  承認する
                </button>
                <button
                  className="adm-btn adm-btn--danger"
                  disabled={busy}
                  onClick={() =>
                    act(async () => {
                      try {
                        await apiFetch(`${base}/reviews/${current.id}/decision`, {
                          body: { decision: 'reject', note: reviewNote },
                        });
                        setReviewNote('');
                      } finally {
                        await loadReview();
                      }
                    }, `版 ${current.revisionNumber} を差し戻しました`)
                  }
                >
                  差し戻す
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
                  }, '承認の依頼を取り下げました')
                }
              >
                依頼を取り下げる
              </button>
            </div>
          )}
          {review.history.length > 0 && (
            <details>
              <summary>承認の履歴（{review.history.length}件）</summary>
              <ul className="adm-list" aria-label="承認の履歴">
                {review.history.map((r) => (
                  <li key={r.id} className="adm-row">
                    <strong>版 {r.revisionNumber}</strong>
                    <span className={`adm-badge ${REVIEW_STATUS[r.status].cls}`}>
                      {REVIEW_STATUS[r.status].label}
                    </span>
                    <span className="adm-muted">
                      依頼：{r.requestedByName}（{fmt(r.createdAt)}）
                      {r.decidedByName && `・${r.decidedByName}（${fmt(r.decidedAt)}）`}
                    </span>
                    {r.decisionNote && <span className="adm-muted">「{r.decisionNote}」</span>}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      <section className="adm-card adm-stack" aria-label="公開する">
        <h2 className="adm-h2">公開する</h2>
        {check && (
          <p className="adm-muted">
            公開する内容：下書きの版 {check.revision.number}
            {check.checks.length === 0 && '（公開前の確認で問題はありません）'}
          </p>
        )}
        {errors.length > 0 && (
          <div className="adm-alert adm-alert--error">
            <strong>公開できません。次の点を修正してください。</strong>
            <ul aria-label="公開前の確認（修正が必要）">
              {errors.map((c, i) => (
                <li key={i}>{c.message}</li>
              ))}
            </ul>
          </div>
        )}
        {warnings.length > 0 && (
          <div className="adm-alert adm-alert--warn">
            <strong>確認してください（公開はできます）</strong>
            <ul aria-label="公開前の確認（注意）">
              {warnings.map((c, i) => (
                <li key={i}>{c.message}</li>
              ))}
            </ul>
          </div>
        )}
        {check && check.seo.length > 0 && (
          <details className="publish-seo">
            <summary>検索エンジン向けの情報（{check.seo.length}ページ）</summary>
            <p className="adm-muted">
              公開時に、タイトル・説明文・正規URL・構造化データ・サイトマップを本文と同じ内容から作ります。
              「検索に載せない」ページはサイトマップに含めません。
            </p>
            <div className="publish-seo__scroll">
              <table className="adm-table" data-testid="seo-table">
                <thead>
                  <tr>
                    <th scope="col">URL</th>
                    <th scope="col">タイトル・説明文</th>
                    <th scope="col">検索</th>
                    <th scope="col">構造化データ</th>
                  </tr>
                </thead>
                <tbody>
                  {check.seo.map((p) => (
                    <tr key={p.pageId} data-testid={`seo-${p.path}`}>
                      <td>{p.path}</td>
                      <td>
                        <div>{p.title}</div>
                        <div className="adm-muted">
                          {p.description ?? '（説明文なし）'}
                          <span className="adm-badge">
                            {DESCRIPTION_SOURCE[p.descriptionSource]}
                          </span>
                        </div>
                      </td>
                      <td>
                        {p.indexable ? (
                          <span className="adm-badge adm-badge--ok">載せる</span>
                        ) : (
                          <span className="adm-badge adm-badge--warn">載せない</span>
                        )}
                      </td>
                      <td>{p.types.join('・') || '—'}</td>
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
              公開 #{active.number} を{active.status === 'queued' ? '準備中' : '作成中'}
              です。作成が終わると公開ページが切り替わります。
              {active.error ? `（再試行しています：${active.error.message}）` : ''}
            </span>
            {canPublish && (
              <button
                className="adm-btn adm-btn--small"
                disabled={busy}
                onClick={() =>
                  act(async () => {
                    await apiFetch(`${base}/publications/${active.id}/cancel`, { method: 'POST' });
                    requestId.current = null;
                    await loadPubs();
                  }, `公開 #${active.number} を中止しました。配信中の公開版は変わりません`)
                }
              >
                中止する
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
              公開する
            </button>
            {!canPublish && <span className="adm-muted">公開する権限がありません</span>}
            {canPublish && approvalBlocks && (
              <span className="adm-muted" data-testid="approval-required">
                {current?.status === 'pending'
                  ? 'この版は承認待ちです。承認されると公開できます'
                  : 'この版は承認されていません。承認を依頼してください'}
              </span>
            )}
          </div>
        )}
        {latest && !active && latest.status === 'failed' && (
          <div role="alert" className="adm-alert adm-alert--error">
            公開 #{latest.number} は失敗しました：{latest.error?.message}
            （配信中の公開版は変わっていません）
          </div>
        )}
      </section>

      <section className="adm-card adm-stack" aria-label="公開履歴">
        <div className="adm-row" style={{ justifyContent: 'space-between' }}>
          <h2 className="adm-h2" style={{ margin: 0 }}>
            公開履歴
          </h2>
          {canPublish && previous && (
            <button
              className="adm-btn"
              disabled={busy || !!active}
              onClick={() => {
                if (
                  !confirm(
                    `公開 #${previous.number}（版 ${previous.revisionNumber}）に戻しますか？`,
                  )
                )
                  return;
                void act(async () => {
                  await apiFetch(`${base}/publications/restore`, {
                    body: { requestId: newRequestId(), publicationId: previous.id },
                  });
                  await loadPubs();
                }, `公開 #${previous.number} の内容に戻しました`);
              }}
            >
              1つ前の公開版に戻す
            </button>
          )}
        </div>
        {pubs.length === 0 ? (
          <p className="adm-muted">まだ公開していません</p>
        ) : (
          <ul className="adm-list" aria-label="公開版の一覧">
            {pubs.map((p) => (
              <li key={p.id} className="adm-row" data-testid={`publication-${p.number}`}>
                <strong>公開 #{p.number}</strong>
                <span className={`adm-badge ${STATUS[p.status].cls}`}>
                  {STATUS[p.status].label}
                </span>
                {p.live && <span className="adm-badge adm-badge--ok">配信中</span>}
                <span className="adm-muted">
                  {p.kind === 'restore'
                    ? `公開 #${p.sourceNumber} を復元`
                    : `版 ${p.revisionNumber}`}
                  ・{fmt(p.finishedAt ?? p.createdAt)}
                  {p.pageCount ? `・${p.pageCount}ページ` : ''}
                </span>
                {p.status === 'failed' && p.error && (
                  <span className="adm-muted">（{p.error.message}）</span>
                )}
                {p.approval && (
                  <span className="adm-muted" data-testid={`publication-${p.number}-approval`}>
                    承認：{p.approval.approvedByName}（依頼：{p.approval.requestedByName}）
                  </span>
                )}
                {p.createdByName && <span className="adm-muted">公開：{p.createdByName}</span>}
                {canPublish && p.status === 'succeeded' && !p.live && (
                  <button
                    className="adm-btn adm-btn--small"
                    disabled={busy || !!active}
                    onClick={() => {
                      if (!confirm(`公開 #${p.number} の内容に戻しますか？`)) return;
                      void act(async () => {
                        await apiFetch(`${base}/publications/restore`, {
                          body: { requestId: newRequestId(), publicationId: p.id },
                        });
                        await loadPubs();
                      }, `公開 #${p.number} の内容に戻しました`);
                    }}
                  >
                    この版に戻す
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
  const [sub, setSub] = useState(settings.subdomain);
  const [host, setHost] = useState('');
  const [moveTo, setMoveTo] = useState<Record<string, string>>({});
  return (
    <section className="adm-card adm-stack" aria-label="公開先・ドメイン">
      <h2 className="adm-h2">公開先・ドメイン</h2>
      {settings.certSimulated && (
        <p className="adm-alert adm-alert--warn">
          この環境の証明書は模擬です（実際の HTTPS 証明書は発行されません）。
        </p>
      )}
      <form
        className="adm-row"
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            await apiFetch(`${base}/subdomain`, { method: 'PUT', body: { subdomain: sub } });
            await reload();
          }, 'サブドメインを変更しました');
        }}
      >
        <label className="adm-field" style={{ flex: '1 1 240px' }}>
          <span>サブドメイン</span>
          <span className="adm-row" style={{ flexWrap: 'nowrap', fontWeight: 400 }}>
            <input
              value={sub}
              onChange={(e) => setSub(e.target.value)}
              disabled={!canPublish}
              aria-label="サブドメイン"
            />
            <span className="adm-muted">.{settings.sitesBaseDomain}</span>
          </span>
        </label>
        {canPublish && (
          <button className="adm-btn" disabled={busy || sub === settings.subdomain}>
            変更
          </button>
        )}
      </form>

      <h3 className="adm-h2">独自ドメイン</h3>
      {settings.domains.length === 0 && <p className="adm-muted">独自ドメインはありません</p>}
      <ul className="adm-list" aria-label="独自ドメインの一覧">
        {settings.domains.map((d) => (
          <li key={d.id} className="adm-card adm-stack" data-testid={`domain-${d.hostname}`}>
            <div className="adm-row">
              <strong>{d.hostname}</strong>
              <span className={`adm-badge ${DOMAIN_STATUS[d.status].cls}`}>
                {DOMAIN_STATUS[d.status].label}
              </span>
              {d.isPrimary && <span className="adm-badge adm-badge--ok">主ドメイン</span>}
              {d.status === 'active' && d.certSimulated && (
                <span className="adm-badge">模擬の証明書</span>
              )}
            </div>
            {d.lastError && d.status !== 'active' && (
              <p className="adm-muted" role="note">
                {d.lastError.message}
              </p>
            )}
            {d.status !== 'active' && (
              <div className="adm-stack" style={{ gap: 4 }}>
                <p className="adm-muted">
                  DNS に次のレコードを設定してから「所有を確認」を押してください。
                </p>
                <div style={{ overflowX: 'auto' }}>
                  <table className="adm-table">
                    <thead>
                      <tr>
                        <th>種類</th>
                        <th>名前</th>
                        <th>値</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>TXT（所有確認）</td>
                        <td>
                          <code>{d.dns.txt.name}</code>
                        </td>
                        <td>
                          <code data-testid="txt-value">{d.dns.txt.value}</code>
                        </td>
                      </tr>
                      <tr>
                        <td>CNAME（向き先）</td>
                        <td>
                          <code>{d.dns.cname.name}</code>
                        </td>
                        <td>
                          <code>{d.dns.cname.value}</code>
                        </td>
                      </tr>
                      {d.dns.a.map((ip) => (
                        <tr key={ip}>
                          <td>A（ドメインそのものの場合）</td>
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
                          <td>AAAA（ドメインそのものの場合）</td>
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
                            '所有を確認できませんでした',
                            null,
                          );
                      }, '所有を確認しました。証明書を発行しています')
                    }
                  >
                    所有を確認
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
                    {d.isPrimary ? '主ドメインを解除' : '主ドメインにする'}
                  </button>
                )}
                {d.status !== 'pending' && sites.length > 0 && (
                  <span className="adm-row">
                    <select
                      aria-label={`${d.hostname} の付け替え先`}
                      value={moveTo[d.id] ?? ''}
                      onChange={(e) => setMoveTo({ ...moveTo, [d.id]: e.target.value })}
                      className="adm-input"
                      style={{ width: 'auto' }}
                    >
                      <option value="">付け替え先のサイト</option>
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
                          !confirm(`${d.hostname} を「${target.name}」へ付け替えますか？`)
                        )
                          return;
                        void act(async () => {
                          await apiFetch(`${base}/domains/${d.id}/move`, {
                            body: { siteId: target.id },
                          });
                          await reload();
                        }, `${d.hostname} を「${target.name}」へ付け替えました`);
                      }}
                    >
                      付け替える
                    </button>
                  </span>
                )}
                <button
                  className="adm-btn adm-btn--small adm-btn--danger"
                  disabled={busy}
                  onClick={() => {
                    if (!confirm(`${d.hostname} を外しますか？すぐに配信しなくなります`)) return;
                    void act(async () => {
                      await apiFetch(`${base}/domains/${d.id}`, { method: 'DELETE' });
                      await reload();
                    }, `${d.hostname} を外しました`);
                  }}
                >
                  外す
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
            }, 'ドメインを追加しました。DNS の設定を案内に従って行ってください');
          }}
        >
          <label className="adm-field" style={{ flex: '1 1 240px' }}>
            <span>追加するドメイン</span>
            <input
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="例：www.example.co.jp"
              required
            />
          </label>
          <button className="adm-btn" disabled={busy || !host.trim()}>
            ドメインを追加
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
  const [label, setLabel] = useState('');
  const [emails, setEmails] = useState('');
  const [days, setDays] = useState(14);
  const [pin, setPin] = useState(true);
  const [created, setCreated] = useState<Share | null>(null);
  return (
    <section className="adm-card adm-stack" aria-label="限定共有">
      <h2 className="adm-h2">下書きの限定共有</h2>
      <p className="adm-muted">
        公開前の下書きを、許可したメールアドレスの人だけに見せます。閲覧者はメールで届く確認コードを入力します。
      </p>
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
            }, '共有リンクを作成しました');
          }}
        >
          <div className="adm-row">
            <label className="adm-field" style={{ flex: '1 1 200px' }}>
              <span>共有の名前</span>
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="例：A社様 確認用"
                required
              />
            </label>
            <label className="adm-field">
              <span>有効期限</span>
              <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
                <option value={7}>7日</option>
                <option value={14}>14日</option>
                <option value={30}>30日</option>
              </select>
            </label>
          </div>
          <label className="adm-field">
            <span>閲覧を許可するメールアドレス（改行・カンマ区切り）</span>
            <textarea value={emails} onChange={(e) => setEmails(e.target.value)} required />
          </label>
          <label className="adm-row">
            <input type="checkbox" checked={pin} onChange={(e) => setPin(e.target.checked)} />
            今の下書きの版に固定する（外すと、共有後の編集も見えます）
          </label>
          <div>
            <button className="adm-btn adm-btn--primary">共有リンクを作成</button>
          </div>
        </form>
      )}
      {created && (
        <p className="adm-alert adm-alert--ok">
          共有リンク：<code data-testid="share-url">{created.url}</code>
        </p>
      )}
      <ul className="adm-list" aria-label="限定共有の一覧">
        {shares.map((s) => (
          <li key={s.id} className="adm-row">
            <strong>{s.label}</strong>
            <span className={`adm-badge ${s.active ? 'adm-badge--ok' : ''}`}>
              {s.active ? '有効' : s.revokedAt ? '取り消し済み' : '期限切れ'}
            </span>
            <span className="adm-muted">
              {s.revisionNumber ? `版 ${s.revisionNumber}` : '最新の下書き'}・{s.emails.join('、')}
              ・{fmt(s.expiresAt)} まで
            </span>
            {s.active && (
              <>
                <button
                  className="adm-btn adm-btn--small"
                  onClick={() =>
                    void navigator.clipboard
                      ?.writeText(s.url)
                      .then(() => alert('リンクをコピーしました'))
                      .catch(() => prompt('リンク', s.url))
                  }
                >
                  リンクをコピー
                </button>
                {canEdit && (
                  <button
                    className="adm-btn adm-btn--small adm-btn--danger"
                    onClick={() => {
                      if (!confirm(`「${s.label}」の共有を取り消しますか？`)) return;
                      void act(async () => {
                        await apiFetch(`${base}/shares/${s.id}/revoke`, { method: 'POST' });
                        await reload();
                      }, '共有を取り消しました');
                    }}
                  >
                    取り消す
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
