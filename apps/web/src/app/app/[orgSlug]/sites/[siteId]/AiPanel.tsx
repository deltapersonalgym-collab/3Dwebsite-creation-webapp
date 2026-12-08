'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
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
}

const ACTIVE = new Set<AiRun['status']>(['queued', 'running']);
const STATUS_LABELS: Record<AiRun['status'], string> = {
  queued: '順番待ち',
  running: '作業中',
  needs_input: '確認待ち',
  refused: '実行せず',
  succeeded: '完了',
  failed: '失敗',
  cancelled: '中止',
};

const newRequestId = () => `req_${crypto.randomUUID()}`;
const yen = (v: number) =>
  `${v.toLocaleString('ja-JP', { maximumFractionDigits: v < 10 ? 2 : 0 })}円`;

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
  const [kind, setKind] = useState<'edit' | 'draft'>(props.suggestDraft ? 'draft' : 'edit');
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState('');
  const [target, setTarget] = useState<string>('');
  const [run, setRun] = useState<AiRun | null>(null);
  const [history, setHistory] = useState<AiRun[]>([]);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
        body: { ...body, requestId: requestId.current, baseRevisionId: props.headRevisionId },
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
      setError(e instanceof ApiError ? e.message : '依頼できませんでした');
      return false;
    } finally {
      setSending(false);
    }
  }

  async function submit() {
    const instruction = text.trim();
    if (!instruction) return setError('依頼内容を入力してください');
    if (
      kind === 'draft' &&
      !confirm('今の下書きをAIの初稿で置き換えます。あとで「取り消す」で元に戻せます。続けますか？')
    )
      return;
    const ok = await send({
      kind,
      instruction,
      scope: kind === 'edit' && effectiveTarget ? [effectiveTarget] : null,
    });
    if (ok) setText('');
  }

  async function cancel() {
    if (!run) return;
    try {
      const r = await apiFetch<{ run: AiRun }>(`${base}/ai/runs/${run.id}/cancel`, { body: {} });
      setRun(r.run);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '中止できませんでした');
    }
  }

  async function undo() {
    if (!run?.resultRevisionId) return;
    await props.onUndo(run.resultRevisionId);
    await loadHistory().catch(() => undefined);
  }

  const busy = props.disabled || sending || active;
  // ページや選択を切り替えて選択肢から消えた対象は送らない（サイト全体に戻す）
  const effectiveTarget = props.targets.some((t) => (t.ref ?? '') === target) ? target : '';
  const usagePct = usage ? Math.min(100, (usage.usedYen / Math.max(usage.budgetYen, 1)) * 100) : 0;

  return (
    <section className="adm-card adm-stack ai-panel" aria-label="AIに依頼">
      <div className="adm-row" style={{ justifyContent: 'space-between' }}>
        <h2 className="adm-h2" style={{ margin: 0 }}>
          AIに依頼
        </h2>
        {usage && (
          <span className="adm-muted" title="今月のAI利用（推論の原価）と組織の上限">
            今月 {yen(usage.usedYen)} / 上限 {yen(usage.budgetYen)}
          </span>
        )}
      </div>
      {usage && usagePct >= 80 && (
        <div
          role="status"
          className={`adm-alert ${usage.exceeded ? 'adm-alert--error' : 'adm-alert--warn'}`}
        >
          {usage.exceeded
            ? '今月のAI利用の上限に達しました。手動の編集は続けられます。'
            : `今月のAI利用が上限の${Math.round(usagePct)}%に達しています。`}
        </div>
      )}

      <div role="radiogroup" aria-label="依頼の種類" className="adm-row">
        <label className="adm-row" style={{ gap: 4 }}>
          <input
            type="radio"
            name="ai-kind"
            checked={kind === 'edit'}
            onChange={() => setKind('edit')}
          />
          部分修正
        </label>
        <label className="adm-row" style={{ gap: 4 }}>
          <input
            type="radio"
            name="ai-kind"
            checked={kind === 'draft'}
            onChange={() => setKind('draft')}
          />
          初稿を作る（全体を作り直す）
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
            <span>対象</span>
            <select value={effectiveTarget} onChange={(e) => setTarget(e.target.value)}>
              {props.targets.map((t) => (
                <option key={t.ref ?? ''} value={t.ref ?? ''}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="adm-field">
          <span>{kind === 'draft' ? '誰に、何を伝え、どんな行動をしてほしいか' : '依頼内容'}</span>
          <textarea
            name="instruction"
            rows={kind === 'draft' ? 5 : 3}
            maxLength={2000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={
              kind === 'draft'
                ? '例：店舗・オフィス向けのLED照明「リングライト R1」を紹介し、資料請求につなげたい。設備担当者向け。'
                : '例：製品だけ半分の速さで回して／施工事例のページを追加して／スマホでは料金表を先頭に'
            }
          />
        </label>
        {kind === 'draft' && (
          <p className="adm-muted" style={{ margin: 0 }}>
            事業情報で「確認済み」の価格・実績だけを載せます。今の下書きは置き換わりますが、取り消せます。
          </p>
        )}
        <div className="adm-row">
          <button className="adm-btn adm-btn--primary" disabled={busy}>
            {sending ? '送信中…' : 'AIに依頼'}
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
              {STATUS_LABELS[run.status]}
            </span>
            {run.simulated && (
              <span className="adm-badge adm-badge--warn" title="規則で応答する開発用の模擬AIです">
                模擬AI（実推論ではありません）
              </span>
            )}
          </div>
          <div className="adm-muted ai-panel__instruction" data-testid="ai-instruction">
            「{run.instruction}」
          </div>

          {active && (
            <>
              <div role="status" className="ai-panel__progress">
                <span className="ai-panel__spinner" aria-hidden />
                <span>
                  {run.status === 'queued'
                    ? run.error
                      ? `一時的なエラーのため再試行します（${run.attempts}回目まで実行）：${run.error.message}`
                      : '順番を待っています…'
                    : 'AIが作業中です（通常は数十秒）。この間も手動で編集できます。'}
                </span>
              </div>
              <div>
                <button className="adm-btn adm-btn--small" onClick={cancel}>
                  中止
                </button>
              </div>
            </>
          )}

          {run.status === 'succeeded' && (
            <div className="adm-stack" style={{ gap: 6 }}>
              <strong>{run.summary ?? 'AIが変更しました'}</strong>
              {run.changes && run.changes.length > 0 ? (
                <ul className="ai-panel__changes" aria-label="AIによる変更">
                  {run.changes.slice(0, 8).map((c, i) => (
                    <li key={i}>{c.label}</li>
                  ))}
                  {run.changes.length > 8 && <li>ほか {run.changes.length - 8} 件</li>}
                </ul>
              ) : (
                <span className="adm-muted">変更はありませんでした</span>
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
                    このAIの変更を取り消す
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
                if (!answer.trim()) return setError('回答を入力してください');
                void send({ parentRunId: run.id, instruction: answer.trim() });
              }}
            >
              <strong>AIから確認があります</strong>
              <ul className="ai-panel__changes">
                {run.questions?.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ul>
              <label className="adm-field">
                <span>回答</span>
                <textarea rows={2} value={answer} onChange={(e) => setAnswer(e.target.value)} />
              </label>
              <div>
                <button className="adm-btn adm-btn--primary" disabled={busy}>
                  回答して再依頼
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
              <span>{run.error?.message ?? 'AIの処理に失敗しました'}</span>
              <span>下書きは変更していません。</span>
              <div>
                <button
                  className="adm-btn adm-btn--small"
                  disabled={busy}
                  onClick={() => void send({ parentRunId: run.id })}
                >
                  もう一度試す
                </button>
              </div>
            </div>
          )}

          {run.status === 'cancelled' && (
            <div role="status" className="adm-muted">
              中止しました。下書きは変更していません。
            </div>
          )}
        </div>
      )}

      {history.length > 0 && (
        <details>
          <summary>最近の依頼</summary>
          <ul className="adm-list" style={{ marginTop: 8 }} aria-label="最近のAIへの依頼">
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
                <span className="adm-badge">{STATUS_LABELS[h.status]}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
