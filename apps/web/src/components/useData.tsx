'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useT } from '@/i18n/client';
import { apiFetch, ApiError } from '@/lib/api-client';
import { Skeleton } from './Skeleton';

interface Data<T> {
  data: T | null;
  /** Why the first try did not work */
  failed: unknown;
  /** Reads the data again. What is on the page stays until then */
  reload: () => Promise<void>;
  set: (data: T) => void;
}

/** What a page reads after it has opened: a path of the API, or a stable function for more than one request */
export function useData<T>(source: string | (() => Promise<T>)): Data<T> {
  const [data, set] = useState<T | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const turn = ++latest.current;
    try {
      const next = await (typeof source === 'string' ? apiFetch<T>(source) : source());
      // What comes after a later question is out of date, an answer as well as a failure
      if (turn !== latest.current) return;
      set(next);
      setFailed(null);
    } catch (e) {
      if (turn === latest.current) throw e;
    }
  }, [source]);
  useEffect(() => {
    reload().catch(setFailed);
  }, [reload]);
  return { data, failed, reload, set };
}

/** Pauses, asks, waits for the answer, and starts over until it is stopped */
export function askAgain(ask: () => Promise<unknown>, pause: number): () => void {
  let timer: ReturnType<typeof setTimeout>;
  let stopped = false;
  const wait = () => {
    timer = setTimeout(async () => {
      await ask().catch(() => undefined);
      if (!stopped) wait();
    }, pause);
  };
  wait();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

/**
 * Follows work on the server while it is `on`. The next question waits for the answer to the last one: at a fixed pace
 * questions overtake slow answers, and `useData` drops each answer that a later question has made out of date.
 */
export function useFollow(on: boolean, ask: () => Promise<unknown>, pause: number) {
  useEffect(() => (on ? askAgain(ask, pause) : undefined), [on, ask, pause]);
}

/** Stands where the data will be: its outline, or why it could not be read */
export function Waiting({
  on,
  ...outline
}: {
  on: Pick<Data<unknown>, 'failed' | 'reload'>[];
} & Omit<Parameters<typeof Skeleton>[0], 'label'>) {
  const t = useT();
  const broken = on.filter((d) => d.failed);
  if (broken.length === 0) return <Skeleton label={t('common.loading')} {...outline} />;
  const why = broken[0]!.failed;
  return (
    <div role="alert" className="adm-alert adm-alert--error adm-waiting">
      <span>{why instanceof ApiError ? why.message : t('common.unexpectedError')}</span>
      <button
        type="button"
        className="adm-btn adm-btn--small"
        onClick={() => broken.forEach((d) => void d.reload().catch(() => undefined))}
      >
        {t('common.retry')}
      </button>
    </div>
  );
}
