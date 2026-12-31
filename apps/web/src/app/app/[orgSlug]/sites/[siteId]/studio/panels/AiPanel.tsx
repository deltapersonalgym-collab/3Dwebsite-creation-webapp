'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '@/components/Icon';
import { useFormat, useLocale, useT } from '@/i18n/client';
import { useLabels } from '@/i18n/labels';
import { apiFetch, ApiError } from '@/lib/api-client';
import { RequestIds } from '@/lib/request-ids';
import { useDoc, useStudio } from '../context';
import { findSection, scopeFor } from '../model';
import { SeePlans } from '../SeePlans';

/** What the screen uses of the server's AiRunView. */
interface AiRun {
  id: string;
  kind: 'draft' | 'edit';
  status: 'queued' | 'running' | 'needs_input' | 'refused' | 'succeeded' | 'failed' | 'cancelled';
  instruction: string;
  scope: string[] | null;
  /** The fields of a request about a part, which only make sense for that part. */
  allowedPaths: string[] | null;
  resultRevisionId: string | null;
  questions: string[] | null;
  summary: string | null;
  changes: { scope: string; label: string }[] | null;
  notes: string[] | null;
  error: { code: string; message: string; retryable: boolean } | null;
  simulated: boolean;
  attempts: number;
}
interface Usage {
  budgetYen: number;
  usedYen: number;
  resetAt: string | null;
  timeZone: string;
  /** Whose allowance a request of this organization counts against (D-13). */
  charge: 'org' | 'personal';
  personal: {
    allowanceYen: number;
    usedYen: number;
    reserveYen: number;
    remainingYen: number;
    resetAt: string | null;
    timeZone: string;
  } | null;
  /** Why new requests are not accepted. */
  blocked:
    | 'email_unverified'
    | 'free_allowance_unavailable'
    | 'free_allowance_exhausted'
    | 'org_budget_exceeded'
    | null;
}

/** What the server would answer to a request now, for the prompt about plans. */
const PLAN_ERROR: Record<NonNullable<Usage['blocked']>, string | null> = {
  email_unverified: null,
  free_allowance_unavailable: 'ai_free_allowance_unavailable',
  free_allowance_exhausted: 'ai_free_allowance_exhausted',
  org_budget_exceeded: 'ai_budget_exceeded',
};

/** What a request can be about. Without a scope the area of the earlier request stays. */
interface Area {
  id: 'before' | 'site' | 'page' | 'selection';
  label: string;
  scope?: string[] | null;
}

const isActive = (r: AiRun | null): r is AiRun & { status: 'queued' | 'running' } =>
  !!r && (r.status === 'queued' || r.status === 'running');

/**
 * Asks the AI for a first draft of the whole site or for a change to it. The server checks the result
 * and saves it as a revision, so it can be taken back like any other change.
 */
export function AiPanel() {
  const t = useT();
  const locale = useLocale();
  const labels = useLabels();
  const s = useStudio();
  const { state, source, page } = useDoc();
  const { store } = s;
  const { request } = s.backend;
  const [kind, setKind] = useState<'edit' | 'draft'>(state.head.number <= 1 ? 'draft' : 'edit');
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState('');
  const [target, setTarget] = useState<Area['id']>('site');
  const [run, setRun] = useState<AiRun | null>(null);
  const [recent, setRecent] = useState<AiRun[]>([]);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The same request that is sent again after a lost connection runs once
  const [requestIds] = useState(() => new RequestIds());
  const settled = useRef<string | null>(null);

  const loadUsage = useCallback(
    () =>
      request<{ usage: Usage }>('organization', '/ai/usage')
        .then((r) => setUsage(r.usage))
        .catch(() => undefined),
    [request],
  );
  const loadRecent = useCallback(
    () =>
      request<{ runs: AiRun[] }>('site', '/ai/runs?limit=6')
        .then((r) => {
          setRecent(r.runs);
          return r.runs[0] ?? null;
        })
        .catch(() => null),
    [request],
  );
  useEffect(() => {
    // A request that is still running continues here after the panel or the page was closed
    void loadRecent().then((latest) => isActive(latest) && setRun((cur) => cur ?? latest));
  }, [loadRecent]);
  useEffect(() => void loadUsage(), [loadUsage, s.planChanges]);

  const active = isActive(run);
  useEffect(() => {
    if (!isActive(run)) return;
    const timer = setTimeout(
      () =>
        request<{ run: AiRun }>('site', `/ai/runs/${run.id}`)
          .then((r) => setRun(r.run))
          .catch(() => setRun({ ...run })),
      1000,
    );
    return () => clearTimeout(timer);
  }, [run, request]);

  useEffect(() => {
    if (!run || isActive(run) || settled.current === run.id) return;
    settled.current = run.id;
    if (run.status === 'succeeded' && run.resultRevisionId) void store.pull(run.resultRevisionId);
    void loadRecent();
    void loadUsage();
  }, [run, store, loadRecent, loadUsage]);

  async function send(body: Record<string, unknown>): Promise<boolean> {
    setSending(true);
    setError(null);
    try {
      // The AI works on what is saved
      if (!(await store.flush())) {
        setError(t('canvas.save.unsaved'));
        return false;
      }
      const r = await request<{ run: AiRun }>('site', '/ai/runs', {
        body: {
          ...body,
          requestId: requestIds.idFor(body),
          baseRevisionId: store.get().head.id,
          responseLocale: locale,
        },
      });
      requestIds.done();
      settled.current = null;
      setRun(r.run);
      setAnswer('');
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.code === 'ai_busy') {
        const id = (e.details as { runId?: string } | null)?.runId;
        if (id)
          await request<{ run: AiRun }>('site', `/ai/runs/${id}`)
            .then((r) => setRun(r.run))
            .catch(() => undefined);
      }
      if (!(e instanceof ApiError && e.code === 'network')) requestIds.done();
      if (!s.offer(e)) setError(e instanceof ApiError ? e.message : t('editor.ai.error.send'));
      return false;
    } finally {
      setSending(false);
    }
  }

  const selected =
    s.selection && 'sectionId' in s.selection
      ? page.sections.find((x) => x.id === (s.selection as { sectionId: string }).sectionId)
      : undefined;
  const picked = selected ? labels.section(selected) : s.selection ? t('canvas.scene') : null;
  const areas: Area[] = [
    { id: 'site', label: t('panels.ai.wholeSite'), scope: null },
    { id: 'page', label: page.title, scope: [`page:${page.id}`] },
    ...(picked
      ? [{ id: 'selection' as const, label: picked, scope: scopeFor(s.selection, page.id) }]
      : []),
  ];
  const area = areas.find((a) => a.id === target) ?? areas[0]!;
  /** The area of an earlier request, in the words of the screen. */
  const areaOf = (scope: string[] | null) => {
    if (!scope) return t('panels.ai.wholeSite');
    const names = scope.map((ref) => {
      const [kind, id = ''] = ref.split(':');
      if (kind === 'page') return source.pages.find((p) => p.id === id)?.title;
      if (kind === 'scene') return t('canvas.scene');
      const found = findSection(source, id);
      return found && labels.section(found.section);
    });
    return names.filter(Boolean).join(', ') || t('editor.ai.target');
  };
  async function submit() {
    const instruction = text.trim();
    if (!instruction) return setError(t('editor.ai.error.instructionRequired'));
    const ok = await send({
      kind,
      instruction,
      // Without a language the site's own language is meant
      ...(s.translating && kind === 'edit' ? { contentLocale: s.lang } : {}),
      scope: kind === 'draft' ? null : area.scope,
    });
    if (ok) setText('');
  }
  async function cancel() {
    if (!run) return;
    await request<{ run: AiRun }>('site', `/ai/runs/${run.id}/cancel`, { body: {} })
      .then((r) => setRun(r.run))
      .catch((e) => setError(e instanceof ApiError ? e.message : t('editor.ai.error.cancel')));
  }

  const blocked = usage?.blocked ?? null;
  const busy = sending || active || !!blocked;

  return (
    <section className="vx-ai" aria-label={t('editor.ai.ask')}>
      <div role="radiogroup" aria-label={t('editor.ai.kind')} className="vx-seg vx-seg--wide">
        {(['edit', 'draft'] as const).map((k) => (
          <label key={k} data-checked={kind === k || undefined}>
            <input type="radio" name="ai-kind" checked={kind === k} onChange={() => setKind(k)} />
            {t(k === 'edit' ? 'panels.ai.edit' : 'panels.ai.draft')}
          </label>
        ))}
      </div>

      {usage && <Limits usage={usage} onVerified={() => void loadUsage()} onError={setError} />}

      <form
        className="vx-prompt"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <textarea
          name="instruction"
          rows={kind === 'draft' ? 7 : 4}
          maxLength={2000}
          value={text}
          aria-label={t(kind === 'draft' ? 'editor.ai.draftLabel' : 'editor.ai.instruction')}
          placeholder={t(kind === 'draft' ? 'panels.ai.draftExample' : 'panels.ai.editExample')}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <div className="vx-prompt__foot">
          {kind === 'edit' ? (
            <AreaSelect value={area.id} areas={areas} onChange={setTarget} />
          ) : (
            <span />
          )}
          <button className="vx-btn vx-btn--main" disabled={busy || !text.trim()}>
            {sending ? t('editor.ai.sending') : t('editor.ai.ask')}
          </button>
        </div>
      </form>
      {kind === 'draft' && <p className="vx-note">{t('panels.ai.draftNote')}</p>}
      {source.pages.length > 1 && kind === 'draft' && (
        <p className="vx-note">{t('panels.ai.draftReplaces')}</p>
      )}
      {error && (
        <p role="alert" className="vx-note" data-tone="error">
          {error}
        </p>
      )}

      {run && (
        <div className="vx-run" aria-live="polite" data-status={run.status}>
          <p className="vx-run__status">
            {active && <span className="vx-pulse" aria-hidden="true" />}
            <span data-testid="ai-status">{t(`studio.ai.status.${run.status}`)}</span>
            {run.simulated && (
              <span className="vx-tag" title={t('studio.ai.simulatedHint')}>
                {t('studio.ai.simulated')}
              </span>
            )}
          </p>
          <p className="vx-run__asked" data-testid="ai-instruction" data-user-content="">
            {run.instruction}
          </p>
          {active && (
            <>
              <p className="vx-note" role="status">
                {run.status === 'queued' && run.error
                  ? t('editor.ai.retrying', { attempts: run.attempts, message: run.error.message })
                  : t('panels.ai.working')}
              </p>
              <button type="button" className="vx-btn" onClick={() => void cancel()}>
                {t('editor.ai.cancel')}
              </button>
            </>
          )}
          {run.status === 'succeeded' && (
            <>
              <p>{run.summary ?? t('editor.ai.changedFallback')}</p>
              {run.changes?.length ? (
                <ul className="vx-changes" aria-label={t('editor.ai.changes')}>
                  {run.changes.slice(0, 8).map((c, i) => (
                    <li key={i}>{labels.change(c)}</li>
                  ))}
                  {run.changes.length > 8 && (
                    <li>{t('editor.ai.moreChanges', { count: run.changes.length - 8 })}</li>
                  )}
                </ul>
              ) : (
                <p className="vx-note">{t('editor.ai.noChanges')}</p>
              )}
              {run.notes?.map((n, i) => (
                <p key={i} className="vx-note" data-tone="warn">
                  {n}
                </p>
              ))}
              {run.resultRevisionId && <UndoRun revisionId={run.resultRevisionId} />}
            </>
          )}
          {run.status === 'needs_input' && (
            <>
              <p>{t('editor.ai.questions')}</p>
              <ul className="vx-changes" aria-label={t('editor.ai.questions')}>
                {run.questions?.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ul>
            </>
          )}
          {run.status === 'needs_input' && run.kind === 'edit' && (
            <AskAgain
              key={run.id}
              request={run.instruction}
              // Another area can be chosen, because a question can ask to select a section or a page
              areas={[
                { id: 'before', label: areaOf(run.scope) },
                ...(run.allowedPaths
                  ? []
                  : areas.filter((a) => String(a.scope) !== String(run.scope))),
              ]}
              busy={busy}
              onAsk={(instruction, scope) => void send({ parentRunId: run.id, instruction, scope })}
            />
          )}
          {run.status === 'needs_input' && run.kind === 'draft' && (
            <form
              className="vx-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!answer.trim()) return setError(t('editor.ai.error.answerRequired'));
                void send({ parentRunId: run.id, instruction: answer.trim() });
              }}
            >
              <textarea
                className="vx-textarea"
                rows={2}
                value={answer}
                aria-label={t('editor.ai.answer')}
                onChange={(e) => setAnswer(e.target.value)}
              />
              <button className="vx-btn vx-btn--main" disabled={busy}>
                {t('editor.ai.answerSubmit')}
              </button>
            </form>
          )}
          {run.status === 'refused' && (
            <p role="alert" className="vx-note" data-tone="warn">
              {run.summary}
            </p>
          )}
          {run.status === 'failed' && (
            <>
              <p role="alert" className="vx-note" data-tone="error">
                {run.error?.message ?? t('editor.ai.failed')} {t('editor.ai.draftUnchanged')}
              </p>
              <SeePlans error={run.error} />
              <button
                type="button"
                className="vx-btn"
                disabled={busy}
                onClick={() => void send({ parentRunId: run.id })}
              >
                {t('editor.ai.retry')}
              </button>
            </>
          )}
          {run.status === 'cancelled' && (
            <p role="status" className="vx-note">
              {t('editor.ai.cancelled')}
            </p>
          )}
        </div>
      )}

      {recent.length > 0 && (
        <details className="vx-recent">
          <summary>{t('editor.ai.recent')}</summary>
          <ul aria-label={t('editor.ai.recentList')}>
            {recent.map((h) => (
              <li key={h.id}>
                <button
                  type="button"
                  className="vx-listbtn"
                  aria-pressed={run?.id === h.id}
                  onClick={() => {
                    settled.current = h.id;
                    setRun(h);
                  }}
                >
                  <span data-user-content="">{h.instruction.split('\n')[0]}</span>
                  <small>{t(`studio.ai.status.${h.status}`)}</small>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function AreaSelect({
  value,
  areas,
  onChange,
}: {
  value: Area['id'];
  areas: Area[];
  onChange: (id: Area['id']) => void;
}) {
  const t = useT();
  return (
    <span className="vx-select vx-select--quiet">
      <select
        value={value}
        aria-label={t('editor.ai.target')}
        onChange={(e) => onChange(e.target.value as Area['id'])}
      >
        {areas.map((a) => (
          <option key={a.id} value={a.id}>
            {a.label}
          </option>
        ))}
      </select>
      <Icon name="chevronDown" size={12} />
    </span>
  );
}

/** A request that could not be read comes back into the field. It is corrected and sent whole. */
function AskAgain({
  request,
  areas,
  busy,
  onAsk,
}: {
  request: string;
  areas: Area[];
  busy: boolean;
  onAsk: (instruction: string, scope: Area['scope']) => void;
}) {
  const t = useT();
  const [text, setText] = useState(request);
  const [target, setTarget] = useState<Area['id']>('before');
  const area = areas.find((a) => a.id === target) ?? areas[0]!;
  return (
    <form
      className="vx-prompt"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) onAsk(text.trim(), area.scope);
      }}
    >
      <textarea
        rows={3}
        maxLength={2000}
        value={text}
        aria-label={t('editor.ai.correct')}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="vx-prompt__foot">
        <AreaSelect value={area.id} areas={areas} onChange={setTarget} />
        <button className="vx-btn vx-btn--main" disabled={busy || !text.trim()}>
          {t('editor.ai.askAgain')}
        </button>
      </div>
    </form>
  );
}

function UndoRun({ revisionId }: { revisionId: string }) {
  const t = useT();
  const { store } = useStudio();
  const { state } = useDoc();
  const rev = state.revisions.find((r) => r.id === revisionId);
  if (rev?.undone) return <p className="vx-note">{t('studio.history.undone')}</p>;
  return (
    <button
      type="button"
      className="vx-btn"
      onClick={() => {
        // The newest change is one step back; an older one is taken out from under the later ones
        if (state.head.id === revisionId) void store.undo();
        else if (rev) void store.undoRevision(rev);
      }}
    >
      {t('editor.ai.undo')}
    </button>
  );
}

function Limits({
  usage,
  onVerified,
  onError,
}: {
  usage: Usage;
  onVerified: () => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const f = useFormat();
  const [resend, setResend] = useState<'idle' | 'sending' | 'sent' | 'verified'>('idle');
  const { blocked, personal } = usage;
  const day = (at: string | null, timeZone: string) =>
    at ? f.dateTime(at, { dateOnly: true, style: 'long', timeZone }) : t('editor.ai.nextMonth');
  const again = async () => {
    setResend('sending');
    try {
      const r = await apiFetch<{ alreadyVerified: boolean }>('/api/v1/auth/verify-email/resend', {
        body: {},
      });
      setResend(r.alreadyVerified ? 'verified' : 'sent');
      if (r.alreadyVerified) onVerified();
    } catch (e) {
      setResend('idle');
      onError(e instanceof ApiError ? e.message : t('editor.ai.error.send'));
    }
  };
  const reason: Record<NonNullable<Usage['blocked']>, () => string> = {
    email_unverified: () => t('editor.ai.admission.emailUnverified'),
    free_allowance_unavailable: () => t('editor.ai.admission.freeUnavailable'),
    free_allowance_exhausted: () =>
      t('editor.ai.admission.freeExhausted', {
        allowance: f.yen(personal?.allowanceYen ?? 0),
        remaining: f.yen(Math.floor(personal?.remainingYen ?? 0)),
        reserve: f.yen(personal?.reserveYen ?? 0),
        date: day(personal?.resetAt ?? null, usage.timeZone),
      }),
    org_budget_exceeded: () =>
      t('editor.ai.admission.orgExceeded', {
        budget: f.yen(usage.budgetYen),
        date: day(usage.resetAt, usage.timeZone),
      }),
  };
  let body: ReactNode = null;
  if (blocked)
    body = (
      <div role="alert" className="vx-callout" data-testid="ai-admission" data-state={blocked}>
        <p>{reason[blocked]()}</p>
        <SeePlans error={{ code: PLAN_ERROR[blocked], message: reason[blocked]() }} />
        {blocked === 'email_unverified' && (
          <>
            <button
              type="button"
              className="vx-btn"
              disabled={resend === 'sending' || resend === 'sent'}
              onClick={() => void again()}
            >
              {t('editor.ai.admission.resend')}
            </button>
            {resend === 'sent' && <p role="status">{t('editor.ai.admission.resent')}</p>}
            {resend === 'verified' && (
              <p role="status">{t('editor.ai.admission.alreadyVerified')}</p>
            )}
          </>
        )}
      </div>
    );
  return (
    <>
      {body}
      {usage.charge === 'personal' && personal ? (
        <p className="vx-note" data-testid="ai-free-usage" title={t('editor.ai.freeUsageHint')}>
          {t('editor.ai.freeUsage', {
            used: f.yen(personal.usedYen),
            allowance: f.yen(personal.allowanceYen),
            reserve: f.yen(personal.reserveYen),
            date: day(personal.resetAt, personal.timeZone),
          })}
        </p>
      ) : (
        <div className="vx-meter" title={t('editor.ai.usageHint')}>
          <span>
            {t('editor.ai.usage', { used: f.yen(usage.usedYen), budget: f.yen(usage.budgetYen) })}
          </span>
          <span
            className="vx-meter__bar"
            data-near={usage.usedYen >= usage.budgetYen * 0.8 || undefined}
            style={
              { '--share': Math.min(1, usage.usedYen / Math.max(1, usage.budgetYen)) } as never
            }
          />
        </div>
      )}
    </>
  );
}
