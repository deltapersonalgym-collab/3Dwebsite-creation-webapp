'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition, type ReactNode } from 'react';
import { useT } from '@/i18n/client';
import { ApiError } from '@/lib/api-client';
import { Notice } from './Notice';

type Said = { kind: 'ok' | 'error'; text: ReactNode };

/**
 * Something a person does on a page. `run` makes the request and reads the data of the page again, without losing what
 * is open or half typed. What `fn` returns is said afterwards. Put `message` next to the control, where it is seen.
 */
export function useAction({
  reload,
  onError,
  floating,
}: {
  /** Reads the data that the page has fetched itself. Without it, the server renders the page again */
  reload?: () => Promise<unknown>;
  /** Deals with an error in another way, such as the offer of a plan. True: nothing more is said */
  onError?: (e: unknown) => boolean;
  /** The action belongs to one row of many: what is said floats, so that the list stays where it is */
  floating?: boolean;
} = {}): {
  run: (fn: () => Promise<ReactNode | void>) => void;
  pending: boolean;
  message: ReactNode;
} {
  const t = useT();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [said, setSaid] = useState<Said | null>(null);
  const run = (fn: () => Promise<ReactNode | void>) => {
    setSaid(null);
    start(async () => {
      try {
        const done = await fn();
        if (reload) await reload();
        else router.refresh();
        if (done) setSaid({ kind: 'ok', text: done });
      } catch (e) {
        if (onError?.(e)) return;
        setSaid({
          kind: 'error',
          text: e instanceof ApiError ? e.message : t('common.unexpectedError'),
        });
      }
    });
  };
  return {
    run,
    pending,
    message: said && (
      <Notice kind={said.kind} onClose={floating ? () => setSaid(null) : undefined}>
        {said.text}
      </Notice>
    ),
  };
}
