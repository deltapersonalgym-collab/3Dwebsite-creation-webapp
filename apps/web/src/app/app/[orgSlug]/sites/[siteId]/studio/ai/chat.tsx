'use client';

import type { SiteDocument } from '@mirai/site-schema';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocale, useT } from '@/i18n/client';
import { ApiError } from '@/lib/api-client';
import type { Brief } from '@/lib/brief';
import { RequestIds } from '@/lib/request-ids';
import { useDoc, useStudio } from '../context';
import { share } from '../share';

/** What the screen uses of the server's AiRunView. */
export interface AiRun {
  id: string;
  /** The request that this one goes on from. */
  parentRunId: string | null;
  kind: 'draft' | 'edit' | 'translate';
  status: 'queued' | 'running' | 'needs_input' | 'refused' | 'succeeded' | 'failed' | 'cancelled';
  instruction: string;
  mode: 'apply' | 'propose';
  scope: string[] | null;
  /** The fields of a request about a part, which only make sense for that part. */
  allowedPaths: string[] | null;
  resultRevisionId: string | null;
  questions: string[] | null;
  summary: string | null;
  progress: {
    step: 'look' | 'write' | 'build';
    siteName?: string;
    pages?: { title: string; done: boolean }[];
    document?: SiteDocument;
  } | null;
  changes: { scope: string; label: string }[] | null;
  notes: string[] | null;
  error: { code: string; message: string; retryable: boolean } | null;
  simulated: boolean;
  attempts: number;
  decision: 'applied' | 'discarded' | 'stale' | null;
}
export interface Usage {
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

export const isActive = (r: AiRun | null | undefined): boolean =>
  r?.status === 'queued' || r?.status === 'running';

/** How many requests the conversation goes back. */
const LOG = 20;
/** Milliseconds between two looks at a running request, and at a mail address that has to be confirmed. */
const LOOK = 1000;
const CONFIRMED = 4000;

interface ChatValue {
  /** The requests about the site, the oldest first. */
  runs: AiRun[];
  /** False until it is known whether there are any. */
  loaded: boolean;
  /** The request that is being worked on. */
  active: AiRun | null;
  /** The request has ended, but the studio does not show its result yet. */
  settling: boolean;
  /** What is on its way to the server. */
  sending: string | null;
  error: string | null;
  setError(message: string | null): void;
  usage: Usage | null;
  loadUsage(): Promise<void>;
  /** A request for this site that waits until the AI may be used. */
  waiting: Brief | null;
  /** Gives the words of the waiting request back. */
  takeWaiting(): void;
  /** What is written in the field. It stays when the panel closes. */
  text: string;
  setText(text: string | ((now: string) => string)): void;
  /** False when the request was not accepted. */
  send(body: Record<string, unknown>): Promise<boolean>;
  cancel(): Promise<void>;
}
const Ctx = createContext<ChatValue | null>(null);

/**
 * The conversation with the AI about the site. It lives above the panels, so that a site goes on growing on the canvas
 * while its panel is closed.
 */
export function AiChatProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const locale = useLocale();
  const s = useStudio();
  const { source } = useDoc();
  const { store, offer, planChanges, setGrowing, openPage, openPanel } = s;
  const { request, brief } = s.backend;
  const [runs, setRuns] = useState<AiRun[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [text, setText] = useState('');
  const [waiting, setWaiting] = useState<Brief | null>(null);
  // The same request that is sent again after a lost connection runs once
  const [requestIds] = useState(() => new RequestIds());
  const active = runs.find(isActive) ?? null;
  const [watched, setWatched] = useState<string | null>(null);
  if (active && active.id !== watched) setWatched(active.id);
  const settling = !active && watched !== null;

  const put = useCallback(
    (run: AiRun) =>
      setRuns((list) =>
        list.some((r) => r.id === run.id)
          ? list.map((r) => (r.id === run.id ? run : r))
          : [...list, run],
      ),
    [],
  );
  const loadUsage = useCallback(
    () =>
      request<{ usage: Usage }>('organization', '/ai/usage')
        .then((r) => setUsage(r.usage))
        .catch(() => undefined),
    [request],
  );
  useEffect(() => void loadUsage(), [loadUsage, planChanges]);
  useEffect(() => {
    // A request that is still running goes on here after the page was closed
    request<{ runs: AiRun[] }>('site', `/ai/runs?limit=${LOG}`)
      .then((r) => {
        const before = r.runs.filter((run) => run.kind !== 'translate').reverse();
        setRuns((now) => [...before.filter((b) => !now.some((n) => n.id === b.id)), ...now]);
      })
      .catch(() => undefined)
      .finally(() => setLoaded(true));
  }, [request]);

  /* ---- the request that is running ---- */
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(
      () =>
        request<{ run: AiRun }>('site', `/ai/runs/${active.id}`)
          .then((r) => put(r.run))
          .catch(() => put({ ...active })),
      LOOK,
    );
    return () => clearTimeout(timer);
  }, [active, request, put]);

  const grown = useRef<SiteDocument | null>(null);
  const home = source.pages[0]!.id;
  useEffect(() => {
    const document = active?.kind === 'draft' ? active.progress?.document : null;
    if (!document) return;
    // It grows on the home page, wherever somebody was before
    if (!grown.current) openPage(home);
    setGrowing((grown.current = grown.current ? share(grown.current, document) : document));
  }, [active, home, openPage, setGrowing]);
  const settled = useRef<string | null>(null);
  useEffect(() => {
    if (active || !watched || settled.current === watched) return;
    settled.current = watched;
    const ended = runs.find((r) => r.id === watched);
    void loadUsage();
    // The canvas keeps what has grown until the saved site has taken its place
    void (async () => {
      if (ended?.status === 'succeeded' && ended.resultRevisionId)
        await store.pull(ended.resultRevisionId);
      grown.current = null;
      setGrowing(null);
      setWatched(null);
    })();
  }, [active, watched, runs, store, loadUsage, setGrowing]);

  /* ---- asking ---- */
  const ask = useCallback(
    async (body: Record<string, unknown>, words: string, requestId?: string): Promise<boolean> => {
      setSending(words);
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
            requestId: requestId ?? requestIds.idFor(body),
            baseRevisionId: store.get().head.id,
            responseLocale: locale,
          },
        });
        requestIds.done();
        put(r.run);
        return true;
      } catch (e) {
        if (e instanceof ApiError && e.code === 'ai_busy') {
          const id = (e.details as { runId?: string } | null)?.runId;
          if (id)
            await request<{ run: AiRun }>('site', `/ai/runs/${id}`)
              .then((r) => put(r.run))
              .catch(() => undefined);
        }
        if (!(e instanceof ApiError && e.code === 'network')) requestIds.done();
        if (!offer(e)) setError(e instanceof ApiError ? e.message : t('editor.ai.error.send'));
        return false;
      } finally {
        setSending(null);
      }
    },
    [locale, offer, put, request, requestIds, store, t],
  );
  const send = useCallback(
    (body: Record<string, unknown>) => ask(body, String(body.instruction ?? '')),
    [ask],
  );
  const cancel = useCallback(async () => {
    if (!active) return;
    await request<{ run: AiRun }>('site', `/ai/runs/${active.id}/cancel`, { body: {} })
      .then((r) => put(r.run))
      .catch((e) => setError(e instanceof ApiError ? e.message : t('editor.ai.error.cancel')));
  }, [active, put, request, t]);

  /* ---- what was written before there was a site ---- */
  useEffect(() => {
    const kept = brief?.read();
    if (!kept) return;
    setWaiting(kept);
    openPanel('ai');
  }, [brief, openPanel]);
  const began = useRef(false);
  const allowed = !!usage && !usage.blocked;
  useEffect(() => {
    if (!waiting || !allowed || !loaded || active || began.current) return;
    began.current = true;
    void ask(
      { kind: 'draft', instruction: waiting.text, scope: null },
      waiting.text,
      waiting.requestId,
    ).then((sent) => {
      brief?.drop();
      setWaiting(null);
      if (!sent) setText((now) => now || waiting.text);
    });
  }, [waiting, allowed, loaded, active, ask, brief]);
  const blocked = usage?.blocked ?? null;
  const unconfirmed = blocked === 'email_unverified';
  useEffect(() => {
    if (!waiting || !unconfirmed) return;
    // The mail is opened in another tab. Back here the site begins by itself
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void loadUsage();
    }, CONFIRMED);
    return () => clearInterval(timer);
  }, [waiting, unconfirmed, loadUsage]);
  const takeWaiting = useCallback(() => {
    if (!waiting) return;
    setText((now) => now || waiting.text);
    brief?.drop();
    setWaiting(null);
  }, [waiting, brief]);
  // Anything else than the mail can take until next month
  useEffect(() => {
    if (blocked && !unconfirmed) takeWaiting();
  }, [blocked, unconfirmed, takeWaiting]);

  const value = useMemo<ChatValue>(
    () => ({
      runs,
      loaded,
      active,
      settling,
      sending,
      error,
      setError,
      usage,
      loadUsage,
      waiting,
      takeWaiting,
      text,
      setText,
      send,
      cancel,
    }),
    [
      runs,
      loaded,
      active,
      settling,
      sending,
      error,
      usage,
      loadUsage,
      waiting,
      takeWaiting,
      text,
      send,
      cancel,
    ],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAiChat(): ChatValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('AiChatProvider is missing');
  return v;
}
