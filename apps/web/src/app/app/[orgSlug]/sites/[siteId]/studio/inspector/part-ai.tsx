'use client';

import type { EditOp } from '@mirai/site-schema';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Icon } from '@/components/Icon';
import { useLocale, useT } from '@/i18n/client';
import { useLabels } from '@/i18n/labels';
import type { MessageKey } from '@/i18n/t';
import { ApiError } from '@/lib/api-client';
import type { EditResponse } from '../../studio-types';
import { useDoc, useStudio } from '../context';
import { allowedPathsFor, IMAGE_PATH, sameSelection, scopeFor, type Selection } from '../model';
import { SeePlans } from '../SeePlans';

interface PartRun {
  id: string;
  status: 'queued' | 'running' | 'needs_input' | 'refused' | 'succeeded' | 'failed' | 'cancelled';
  instruction: string;
  scope: string[] | null;
  summary: string | null;
  questions: string[] | null;
  notes: string[] | null;
  error: { code: string; message: string; retryable: boolean } | null;
  simulated: boolean;
  proposal: {
    ops: EditOp[];
    details: { target: string; label: string; before: string; after: string }[];
  } | null;
  decision: 'applied' | 'discarded' | 'stale' | null;
}
const isActive = (r: PartRun | null | undefined): boolean =>
  r?.status === 'queued' || r?.status === 'running';

interface Request {
  selection: Selection;
  pageId: string;
  /** What the request is about, in the words of the screen. */
  target: string;
  run: PartRun | null;
  sending: boolean;
  error: string | null;
}
interface PartAiValue {
  request: Request | null;
  /** False when the request was not accepted. */
  send(selection: Selection, target: string, instruction: string): Promise<boolean>;
  cancel(): Promise<void>;
  apply(): Promise<void>;
  discard(): Promise<void>;
}
const Ctx = createContext<PartAiValue | null>(null);

/**
 * One request about one part at a time. It lives above the inspector, so that one can go on editing
 * other parts and come back to the answer.
 */
export function PartAiProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const locale = useLocale();
  const s = useStudio();
  const { store, pageId, lang, setSuggestion, fail: failed, offer } = s;
  const { request: call } = s.backend;
  const [request, setRequest] = useState<Request | null>(null);
  const run = request?.run ?? null;
  const setRun = useCallback(
    (next: PartRun | ((r: PartRun) => PartRun)) =>
      setRequest((r) =>
        r?.run ? { ...r, run: typeof next === 'function' ? next(r.run) : next } : r,
      ),
    [],
  );

  useEffect(() => {
    if (!run || !isActive(run)) return;
    const timer = setTimeout(
      () =>
        call<{ run: PartRun }>('site', `/ai/runs/${run.id}`)
          .then((r) => setRun(r.run))
          .catch(() => setRun((x) => ({ ...x }))),
      600,
    );
    return () => clearTimeout(timer);
  }, [run, call, setRun]);

  const open = !!run && run.status === 'succeeded' && !!run.proposal && !run.decision;
  useEffect(() => {
    if (!open) setSuggestion(null);
  }, [open, setSuggestion]);

  const send = useCallback(
    async (selection: Selection, target: string, instruction: string) => {
      const next: Request = { selection, pageId, target, run: null, sending: true, error: null };
      setRequest(next);
      const fail = (error: string) => {
        setRequest({ ...next, sending: false, error });
        return false;
      };
      try {
        // The AI works on what is saved
        if (!(await store.flush())) return fail(t('canvas.save.unsaved'));
        const r = await call<{ run: PartRun }>('site', '/ai/runs', {
          body: {
            kind: 'edit',
            mode: 'propose',
            instruction,
            scope: scopeFor(selection, pageId),
            allowedPaths: allowedPathsFor(selection),
            requestId: `req_${crypto.randomUUID()}`,
            baseRevisionId: store.get().head.id,
            responseLocale: locale,
            contentLocale: lang,
          },
        });
        setRequest({ ...next, sending: false, run: r.run });
        return true;
      } catch (e) {
        if (!offer(e)) return fail(e instanceof ApiError ? e.message : t('common.unexpectedError'));
        setRequest(null);
        return false;
      }
    },
    [call, store, pageId, lang, locale, t, offer],
  );
  const id = run?.id;
  const apply = useCallback(async () => {
    if (!id) return;
    setSuggestion(null);
    try {
      const r = await store.adopt(() =>
        call<EditResponse>('site', `/ai/runs/${id}/apply`, { body: {} }),
      );
      if (r) setRun((x) => ({ ...x, decision: 'applied' }));
    } catch (e) {
      if (e instanceof ApiError && e.code === 'ai_stale')
        setRun((x) => ({ ...x, decision: 'stale' }));
      failed(e);
    }
  }, [call, id, store, setRun, setSuggestion, failed]);
  const discard = useCallback(async () => {
    if (!id) return;
    setSuggestion(null);
    await call<{ run: PartRun }>('site', `/ai/runs/${id}/discard`, { body: {} })
      .then((r) => setRun(r.run))
      .catch(failed);
  }, [call, id, setRun, setSuggestion, failed]);
  const cancel = useCallback(async () => {
    if (!id) return;
    await call<{ run: PartRun }>('site', `/ai/runs/${id}/cancel`, { body: {} })
      .then((r) => setRun(r.run))
      .catch(failed);
  }, [call, id, setRun, failed]);

  const value = useMemo(
    () => ({ request, send, cancel, apply, discard }),
    [request, send, cancel, apply, discard],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePartAi(): PartAiValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('PartAiProvider is missing');
  return v;
}

const isButton = (sel: Selection) =>
  sel?.kind === 'element' && /^props\.(primaryCta|secondaryCta|primary|secondary)$/.test(sel.path);

function examples(sel: Selection): MessageKey[] {
  if (!sel) return [];
  if (sel.kind === 'object') return [];
  if (sel.kind === 'scene') return ['studio.ai.suggest.halfRotate', 'studio.ai.suggest.warmLight'];
  if (isButton(sel)) return ['studio.ai.suggest.ctaAction'];
  if (sel.kind === 'element') return ['studio.ai.suggest.shorter', 'studio.ai.suggest.concrete'];
  return ['studio.ai.suggest.headingShorter'];
}

/** Focuses the field for a request about the selected part. */
export const focusPartAi = () =>
  document.querySelector<HTMLTextAreaElement>('[data-testid="part-ai"] textarea')?.focus();

/**
 * Asks the AI about the selected part only. The answer is a suggestion: it can be looked at on the
 * canvas and is applied or discarded, never saved by itself.
 */
export function PartAi({ name, target }: { name: string; target: string }) {
  const t = useT();
  const [before, after] = t('inspector.ai.only', { name: '\n' }).split('\n');
  const s = useStudio();
  const { page } = useDoc();
  const { request, send } = usePartAi();
  const [text, setText] = useState('');
  const mine =
    !!request && request.pageId === page.id && sameSelection(request.selection, s.selection);
  const busy = !!request?.sending || isActive(request?.run);
  const waiting =
    busy || (request?.run?.status === 'succeeded' && request.run.proposal && !request.run.decision);
  const ask = async (instruction: string) => {
    setText('');
    // What could not be sent goes back into the field, unless something new stands there
    if (!(await send(s.selection, target, instruction))) setText((now) => now || instruction);
  };
  // So does a request with a question about it, to be corrected and sent again
  const unread = mine && request.run?.status === 'needs_input' ? request.run : null;
  const [returned, setReturned] = useState<string | null>(null);
  if (unread && unread.id !== returned) {
    setReturned(unread.id);
    setText((now) => now || unread.instruction);
  }
  // The AI sees neither pictures nor the library, so there is nothing to ask about a picture
  const sel = s.selection;
  const picture = sel?.kind === 'element' && IMAGE_PATH.test(sel.path);
  if (picture && !(request && waiting)) return null;
  return (
    <section className="vx-partai" aria-label={t('studio.ai.partTitle')} data-testid="part-ai">
      {request && mine && <Answer request={request} />}
      {request && !mine && waiting && (
        <button
          type="button"
          className="vx-listbtn"
          onClick={() => {
            if (request.pageId !== page.id) s.openPage(request.pageId);
            s.select(request.selection);
          }}
        >
          <span>{t(busy ? 'inspector.ai.otherWorking' : 'inspector.ai.otherReady')}</span>
          <small data-user-content="">{request.target}</small>
        </button>
      )}
      {!picture && (
        <>
          <form
            className="vx-prompt vx-prompt--small"
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim() && !busy) void ask(text.trim());
            }}
          >
            <textarea
              rows={text.length > 40 ? 3 : 1}
              maxLength={2000}
              value={text}
              aria-label={t('studio.ai.request')}
              placeholder={t('inspector.ai.placeholder')}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
            />
            <button
              className="vx-iconbtn vx-prompt__send"
              disabled={busy || !text.trim()}
              aria-label={t('studio.ai.send')}
              title={t('studio.ai.send')}
            >
              <Icon name="arrowUp" size={16} />
            </button>
          </form>
          <p className="vx-partai__scope" title={target}>
            {before && <span>{before}</span>}
            <span data-testid="part-ai-target" data-user-content="">
              {name}
            </span>
            {after && <span>{after}</span>}
          </p>
          {!text && !busy && !(mine && request?.run) && (
            <div className="vx-chips">
              {examples(s.selection).map((k) => (
                <button key={k} type="button" className="vx-chip" onClick={() => void ask(t(k))}>
                  {t(k)}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function Answer({ request }: { request: Request }) {
  const t = useT();
  const labels = useLabels();
  const s = useStudio();
  const { apply, discard, cancel } = usePartAi();
  const { run, error } = request;
  if (error)
    return (
      <p role="alert" className="vx-note" data-tone="error">
        {error}
      </p>
    );
  if (!run) return null;
  const active = isActive(run);
  const proposal = run.status === 'succeeded' && !run.decision ? run.proposal : null;
  const shown = !!s.suggestion;
  const status = active
    ? t('studio.ai.working')
    : proposal
      ? t('studio.ai.proposed')
      : t(run.decision ? `studio.ai.${run.decision}` : `studio.ai.status.${run.status}`);
  return (
    <div
      className="vx-run"
      aria-live="polite"
      data-status={run.status}
      data-decision={run.decision ?? ''}
    >
      <p className="vx-run__status">
        {active && <span className="vx-pulse" aria-hidden="true" />}
        <span data-testid="part-ai-status">{status}</span>
        {run.simulated && (
          <span className="vx-tag" title={t('studio.ai.simulatedHint')}>
            {t('studio.ai.simulated')}
          </span>
        )}
      </p>
      <p className="vx-run__asked" data-user-content="">
        {run.instruction}
      </p>
      {active && (
        <button type="button" className="vx-btn" onClick={() => void cancel()}>
          {t('studio.ai.cancel')}
        </button>
      )}
      {proposal && (
        <>
          <ul className="vx-diff" aria-label={t('studio.ai.diff')} data-testid="part-ai-diff">
            {proposal.details.map((d) => (
              <li key={d.target}>
                <span className="vx-diff__label">{labels.path(d.label)}</span>
                <del>
                  <span className="vx-visually-hidden">{t('studio.ai.before')}</span>
                  {d.before || '—'}
                </del>
                <ins>
                  <span className="vx-visually-hidden">{t('studio.ai.after')}</span>
                  {d.after || '—'}
                </ins>
              </li>
            ))}
          </ul>
          {run.notes?.map((n, i) => (
            <p key={i} className="vx-note">
              {n}
            </p>
          ))}
          <div className="vx-run__foot">
            <button
              type="button"
              className="vx-btn"
              aria-pressed={shown}
              onClick={() => s.setSuggestion(shown ? null : proposal.ops)}
            >
              <Icon name={shown ? 'eyeOff' : 'eye'} size={14} />
              {t(shown ? 'inspector.ai.showBefore' : 'inspector.ai.showAfter')}
            </button>
            <span className="vx-spacer" />
            <button type="button" className="vx-btn" onClick={() => void discard()}>
              {t('common.discard')}
            </button>
            <button
              type="button"
              className="vx-btn vx-btn--main"
              data-testid="part-ai-apply"
              onClick={() => void apply()}
            >
              {t('common.apply')}
            </button>
          </div>
        </>
      )}
      {run.status === 'needs_input' && run.questions && (
        <ul className="vx-changes">
          {run.questions.map((q, i) => (
            <li key={i}>{q}</li>
          ))}
        </ul>
      )}
      {(run.status === 'refused' || run.status === 'failed') && (
        <>
          <p role="alert" className="vx-note" data-tone="warn">
            {run.error?.message ?? run.summary}
          </p>
          <SeePlans error={run.error} />
        </>
      )}
    </div>
  );
}
