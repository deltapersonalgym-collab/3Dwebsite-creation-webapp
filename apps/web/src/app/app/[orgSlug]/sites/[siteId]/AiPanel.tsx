'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useFormat, useLocale, useT } from '@/i18n/client';
import { useLabels } from '@/i18n/labels';
import { apiFetch, ApiError } from '@/lib/api-client';

/** サーバーの AiRunView のうち画面で使う項目 */
export interface AiRun {
  id: string;
  kind: 'draft' | 'edit';
  status: 'queued' | 'running' | 'needs_input' | 'refused' | 'succeeded' | 'failed' | 'cancelled';
  instruction: string;
  scope: string[] | null;
  resultRevisionId: string | null;
  questions: string[] | null;
  summary: string | null;
  changes: { scope: string; label: string }[] | null;
  notes: string[] | null;
  error: { code: string; message: string; retryable: boolean } | null;
  simulated: boolean;
  model: string | null;
  attempts: number;
  usage: { calls: number; costYen: number; latencyMs: number };
  createdAt: string;
}
interface Usage {
  budgetYen: number;
  usedYen: number;
  exceeded: boolean;
  resetAt: string | null;
  timeZone: string;
  /** この組織での依頼の原価を引く枠（D-13） */
  charge: 'org' | 'personal';
  emailVerified: boolean;
  personal: {
    allowanceYen: number;
    /** 終わった依頼の原価＋実行中の依頼の確保 */
    usedYen: number;
    /** 1回の依頼に確保する額 */
    reserveYen: number;
    remainingYen: number;
    exhausted: boolean;
    resetAt: string | null;
    timeZone: string;
  } | null;
  /** AI への新しい依頼を止めている理由 */
  blocked:
    | 'email_unverified'
    | 'free_allowance_unavailable'
    | 'free_allowance_exhausted'
    | 'org_budget_exceeded'
    | null;
}

const ACTIVE = new Set<AiRun['status']>(['queued', 'running']);

const newRequestId = () => `req_${crypto.randomUUID()}`;

export interface AiTarget {
  /** ScopeRef（page:… / section:…）。null はサイト全体 */
  ref: string | null;
  label: string;
}

/**
 * 制作スタジオの「AIに依頼」。文章で依頼し、待ち・確認質問・失敗・再試行・中止・取り消しを同じ場所で扱う。
 * 結果はサーバーで検証して新しい版として保存され、onApplied で下書きを読み直す。
 */
export function AiPanel(props: {
  orgId: string;
  base: string;
  headRevisionId: string;
  /** 初稿を勧める（作成直後のサイト） */
  suggestDraft: boolean;
  targets: AiTarget[];
  disabled: boolean;
  onApplied: (run: AiRun) => Promise<void> | void;
  onUndo: (revisionId: string) => Promise<void>;
}) {
  const { base, onApplied } = props;
  const t = useT();
  const locale = useLocale();
  const fmt = useFormat();
  const labels = useLabels();
  const statusLabel = (s: AiRun['status']) => t(`studio.ai.status.${s}`);
  const [kind, setKind] = useState<'edit' | 'draft'>(props.suggestDraft ? 'draft' : 'edit');
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState('');
  const [target, setTarget] = useState<string>('');
  const [run, setRun] = useState<AiRun | null>(null);
  const [history, setHistory] = useState<AiRun[]>([]);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resend, setResend] = useState<'idle' | 'sending' | 'sent' | 'verified' | 'failed'>('idle');
  // 通信が途切れた依頼を再送しても1件にまとめるため、同じ依頼には同じ requestId を使う
  const requestId = useRef<string>(newRequestId());
  const appliedRef = useRef<string | null>(null);

  const loadUsage = useCallback(async () => {
    const r = await apiFetch<{ usage: Usage }>(`/api/v1/orgs/${props.orgId}/ai/usage`);
    setUsage(r.usage);
  }, [props.orgId]);

  const loadHistory = useCallback(async () => {
    const r = await apiFetch<{ runs: AiRun[] }>(`${base}/ai/runs?limit=6`);
    setHistory(r.runs);
    return r.runs;
  }, [base]);

  // 開いたときに実行中の依頼があれば、その進み具合の表示を再開する
  useEffect(() => {
    loadHistory()
      .then((runs) => {
        const latest = runs[0];
        if (latest && ACTIVE.has(latest.status)) setRun(latest);
      })
      .catch(() => undefined);
    loadUsage().catch(() => undefined);
  }, [loadHistory, loadUsage]);

  // 実行中は1秒ごとに状態を確認する
  const active = !!run && ACTIVE.has(run.status);
  useEffect(() => {
    if (!run || !ACTIVE.has(run.status)) return;
    const timer = setTimeout(async () => {
      try {
        const r = await apiFetch<{ run: AiRun }>(`${base}/ai/runs/${run.id}`);
        setRun(r.run);
      } catch {
        setRun({ ...run }); // 一時的な通信失敗：次の確認を予約し直す
      }
    }, 1000);
    return () => clearTimeout(timer);
  }, [run, base]);

  // 完了したら下書きを読み直し、履歴と利用量を更新する
  useEffect(() => {
    if (!run || ACTIVE.has(run.status) || appliedRef.current === run.id) return;
    appliedRef.current = run.id;
    if (run.status === 'succeeded' && run.resultRevisionId) void onApplied(run);
    void loadHistory().catch(() => undefined);
    void loadUsage().catch(() => undefined);
  }, [run, onApplied, loadHistory, loadUsage]);

  async function send(body: Record<string, unknown>) {
    setSending(true);
    setError(null);
    try {
      const r = await apiFetch<{ run: AiRun }>(`${base}/ai/runs`, {
        body: {
          ...body,
          requestId: requestId.current,
          baseRevisionId: props.headRevisionId,
          // 説明・変更の一覧は依頼した人の管理画面の言語で返す
          responseLocale: locale,
        },
      });
      requestId.current = newRequestId();
      appliedRef.current = null;
      setRun(r.run);
      setAnswer('');
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.code === 'ai_busy') {
        const runId = (e.details as { runId?: string } | null)?.runId;
        if (runId) {
          const r = await apiFetch<{ run: AiRun }>(`${base}/ai/runs/${runId}`).catch(() => null);
          if (r) setRun(r.run);
        }
      }
      if (!(e instanceof ApiError && e.code === 'network')) requestId.current = newRequestId();
      setError(e instanceof ApiError ? e.message : t('editor.ai.error.send'));
      return false;
    } finally {
      setSending(false);
    }
  }

  async function submit() {
    const instruction = text.trim();
    if (!instruction) return setError(t('editor.ai.error.instructionRequired'));
    if (kind === 'draft' && !confirm(t('editor.ai.confirmDraft'))) return;
    const ok = await send({
      kind,
      instruction,
      scope: kind === 'edit' && effectiveTarget ? [effectiveTarget] : null,
    });
    if (ok) setText('');
  }

  /** 確認メールの再送（D-13） */
  async function resendVerification() {
    setResend('sending');
    try {
      const r = await apiFetch<{ alreadyVerified: boolean }>('/api/v1/auth/verify-email/resend', {
        body: {},
      });
      setResend(r.alreadyVerified ? 'verified' : 'sent');
      if (r.alreadyVerified) void loadUsage().catch(() => undefined);
    } catch (e) {
      setResend('failed');
      setError(e instanceof ApiError ? e.message : t('editor.ai.error.send'));
    }
  }

  async function cancel() {
    if (!run) return;
    try {
      const r = await apiFetch<{ run: AiRun }>(`${base}/ai/runs/${run.id}/cancel`, { body: {} });
      setRun(r.run);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('editor.ai.error.cancel'));
    }
  }

  async function undo() {
    if (!run?.resultRevisionId) return;
    await props.onUndo(run.resultRevisionId);
    await loadHistory().catch(() => undefined);
  }

  const blocked = usage?.blocked ?? null;
  const busy = props.disabled || sending || active || !!blocked;
  // ページや選択を切り替えて選択肢から消えた対象は送らない（サイト全体に戻す）
  const effectiveTarget = props.targets.some((x) => (x.ref ?? '') === target) ? target : '';
  const usagePct = usage ? Math.min(100, (usage.usedYen / Math.max(usage.budgetYen, 1)) * 100) : 0;
  /** 上限が戻る日（利用者の言語） */
  const resetDate = (at: string | null, timeZone: string) =>
    at ? fmt.dateTime(at, { dateOnly: true, style: 'long', timeZone }) : t('editor.ai.nextMonth');

  return (
    <section className="adm-card adm-stack ai-panel" aria-label={t('editor.ai.ask')}>
      <div className="adm-row" style={{ justifyContent: 'space-between' }}>
        <h2 className="adm-h2" style={{ margin: 0 }}>
          {t('editor.ai.ask')}
        </h2>
        {usage && (
          <span className="adm-muted" title={t('editor.ai.usageHint')}>
            {t('editor.ai.usage', {
              used: fmt.yen(usage.usedYen),
              budget: fmt.yen(usage.budgetYen),
            })}
          </span>
        )}
      </div>
      {usage?.charge === 'personal' && usage.personal && (
        <span
          className="adm-muted"
          data-testid="ai-free-usage"
          title={t('editor.ai.freeUsageHint')}
        >
          {t('editor.ai.freeUsage', {
            used: fmt.yen(usage.personal.usedYen),
            allowance: fmt.yen(usage.personal.allowanceYen),
            reserve: fmt.yen(usage.personal.reserveYen),
            date: resetDate(usage.personal.resetAt, usage.personal.timeZone),
          })}
        </span>
      )}
      {usage && blocked && (
        <div
          role="alert"
          className={`adm-alert ${blocked === 'email_unverified' ? 'adm-alert--warn' : 'adm-alert--error'}`}
          data-testid="ai-admission"
          data-state={blocked}
        >
          <p style={{ margin: 0 }}>
            {blocked === 'email_unverified'
              ? t('editor.ai.admission.emailUnverified')
              : blocked === 'free_allowance_unavailable'
                ? t('editor.ai.admission.freeUnavailable')
                : blocked === 'free_allowance_exhausted'
                  ? t('editor.ai.admission.freeExhausted', {
                      allowance: fmt.yen(usage.personal?.allowanceYen ?? 0),
                      remaining: fmt.yen(Math.floor(usage.personal?.remainingYen ?? 0)),
                      reserve: fmt.yen(usage.personal?.reserveYen ?? 0),
                      date: resetDate(usage.personal?.resetAt ?? null, usage.timeZone),
                    })
                  : t('editor.ai.admission.orgExceeded', {
                      budget: fmt.yen(usage.budgetYen),
                      date: resetDate(usage.resetAt, usage.timeZone),
                    })}
          </p>
          {blocked === 'email_unverified' && (
            <div className="adm-row" style={{ marginTop: 8 }}>
              <button
                type="button"
                className="adm-btn"
                disabled={resend === 'sending' || resend === 'sent'}
                onClick={() => void resendVerification()}
              >
                {t('editor.ai.admission.resend')}
              </button>
              {resend === 'sent' && <span role="status">{t('editor.ai.admission.resent')}</span>}
              {resend === 'verified' && (
                <span role="status">{t('editor.ai.admission.alreadyVerified')}</span>
              )}
            </div>
          )}
        </div>
      )}
      {usage && !blocked && usagePct >= 80 && (
        <div role="status" className="adm-alert adm-alert--warn">
          {t('editor.ai.budgetNear', { percent: Math.round(usagePct) })}
        </div>
      )}

      <div role="radiogroup" aria-label={t('editor.ai.kind')} className="adm-row">
        <label className="adm-row" style={{ gap: 4 }}>
          <input
            type="radio"
            name="ai-kind"
            checked={kind === 'edit'}
            onChange={() => setKind('edit')}
          />
          {t('editor.ai.kindEdit')}
        </label>
        <label className="adm-row" style={{ gap: 4 }}>
          <input
            type="radio"
            name="ai-kind"
            checked={kind === 'draft'}
            onChange={() => setKind('draft')}
          />
          {t('editor.ai.kindDraft')}
        </label>
      </div>

      <form
        className="adm-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {kind === 'edit' && (
          <label className="adm-field">
            <span>{t('editor.ai.target')}</span>
            <select value={effectiveTarget} onChange={(e) => setTarget(e.target.value)}>
              {props.targets.map((x) => (
                <option key={x.ref ?? ''} value={x.ref ?? ''}>
                  {x.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="adm-field">
          <span>{kind === 'draft' ? t('editor.ai.draftLabel') : t('editor.ai.instruction')}</span>
          <textarea
            name="instruction"
            rows={kind === 'draft' ? 5 : 3}
            maxLength={2000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={
              kind === 'draft' ? t('editor.ai.draftPlaceholder') : t('editor.ai.editPlaceholder')
            }
          />
        </label>
        {kind === 'draft' && (
          <p className="adm-muted" style={{ margin: 0 }}>
            {t('editor.ai.draftNote')}
          </p>
        )}
        <div className="adm-row">
          <button className="adm-btn adm-btn--primary" disabled={busy}>
            {sending ? t('editor.ai.sending') : t('editor.ai.ask')}
          </button>
        </div>
      </form>

      {error && (
        <div role="alert" className="adm-alert adm-alert--error">
          {error}
        </div>
      )}

      {run && (
        <div className="ai-panel__run adm-stack" aria-live="polite" data-status={run.status}>
          <div className="adm-row" style={{ justifyContent: 'space-between' }}>
            <span className="adm-badge" data-testid="ai-status">
              {statusLabel(run.status)}
            </span>
            {run.simulated && (
              <span className="adm-badge adm-badge--warn" title={t('studio.ai.simulatedHint')}>
                {t('studio.ai.simulated')}
              </span>
            )}
          </div>
          <div className="adm-muted ai-panel__instruction" data-testid="ai-instruction">
            {t('editor.ai.quoted', { text: run.instruction })}
          </div>

          {active && (
            <>
              <div role="status" className="ai-panel__progress">
                <span className="ai-panel__spinner" aria-hidden />
                <span>
                  {run.status === 'queued'
                    ? run.error
                      ? t('editor.ai.retrying', {
                          attempts: run.attempts,
                          message: run.error.message,
                        })
                      : t('editor.ai.queued')
                    : t('editor.ai.running')}
                </span>
              </div>
              <div>
                <button className="adm-btn adm-btn--small" onClick={cancel}>
                  {t('editor.ai.cancel')}
                </button>
              </div>
            </>
          )}

          {run.status === 'succeeded' && (
            <div className="adm-stack" style={{ gap: 6 }}>
              <strong>{run.summary ?? t('editor.ai.changedFallback')}</strong>
              {run.changes && run.changes.length > 0 ? (
                <ul className="ai-panel__changes" aria-label={t('editor.ai.changes')}>
                  {run.changes.slice(0, 8).map((c, i) => (
                    <li key={i}>{labels.change(c)}</li>
                  ))}
                  {run.changes.length > 8 && (
                    <li>{t('editor.ai.moreChanges', { count: run.changes.length - 8 })}</li>
                  )}
                </ul>
              ) : (
                <span className="adm-muted">{t('editor.ai.noChanges')}</span>
              )}
              {run.notes?.map((n, i) => (
                <div key={i} className="adm-alert adm-alert--warn">
                  {n}
                </div>
              ))}
              {run.resultRevisionId && (
                <div>
                  <button
                    className="adm-btn adm-btn--small"
                    disabled={props.disabled}
                    onClick={undo}
                  >
                    {t('editor.ai.undo')}
                  </button>
                </div>
              )}
            </div>
          )}

          {run.status === 'needs_input' && (
            <form
              className="adm-stack"
              onSubmit={(e) => {
                e.preventDefault();
                if (!answer.trim()) return setError(t('editor.ai.error.answerRequired'));
                void send({ parentRunId: run.id, instruction: answer.trim() });
              }}
            >
              <strong>{t('editor.ai.questions')}</strong>
              <ul className="ai-panel__changes">
                {run.questions?.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ul>
              <label className="adm-field">
                <span>{t('editor.ai.answer')}</span>
                <textarea rows={2} value={answer} onChange={(e) => setAnswer(e.target.value)} />
              </label>
              <div>
                <button className="adm-btn adm-btn--primary" disabled={busy}>
                  {t('editor.ai.answerSubmit')}
                </button>
              </div>
            </form>
          )}

          {run.status === 'refused' && (
            <div role="alert" className="adm-alert adm-alert--warn">
              {run.summary}
            </div>
          )}

          {run.status === 'failed' && (
            <div role="alert" className="adm-alert adm-alert--error adm-stack" style={{ gap: 6 }}>
              <span>{run.error?.message ?? t('editor.ai.failed')}</span>
              <span>{t('editor.ai.draftUnchanged')}</span>
              <div>
                <button
                  className="adm-btn adm-btn--small"
                  disabled={busy}
                  onClick={() => void send({ parentRunId: run.id })}
                >
                  {t('editor.ai.retry')}
                </button>
              </div>
            </div>
          )}

          {run.status === 'cancelled' && (
            <div role="status" className="adm-muted">
              {t('editor.ai.cancelled')}
            </div>
          )}
        </div>
      )}

      {history.length > 0 && (
        <details>
          <summary>{t('editor.ai.recent')}</summary>
          <ul className="adm-list" style={{ marginTop: 8 }} aria-label={t('editor.ai.recentList')}>
            {history.map((h) => (
              <li key={h.id} className="adm-row" style={{ justifyContent: 'space-between' }}>
                <button
                  className="adm-btn adm-btn--small ai-panel__history-item"
                  onClick={() => {
                    appliedRef.current = h.id;
                    setRun(h);
                  }}
                >
                  {h.instruction.split('\n')[0]!.slice(0, 40)}
                </button>
                <span className="adm-badge">{statusLabel(h.status)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
