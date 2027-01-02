'use client';

import {
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useT } from '@/i18n/client';
import { ApiError } from '@/lib/api-client';

/**
 * A modal dialog on the native <dialog>: the browser moves the focus in, keeps it there, makes the page behind inert
 * and gives the focus back at the end. Rendering this component opens the dialog, removing it closes the dialog.
 */
export function Dialog({
  title,
  onClose,
  locked = false,
  describedBy,
  className = '',
  titleClassName = 'adm-h2',
  children,
}: {
  title: ReactNode;
  /** ID of a short text inside that screen readers read out with the title */
  describedBy?: string;
  /** The Escape key. The buttons inside call their own handlers */
  onClose: () => void;
  /** A request is running: Escape does nothing until it is done */
  locked?: boolean;
  className?: string;
  titleClassName?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // Layout effect: its cleanup runs while the element is still in the page, so that the focus can go back
  useLayoutEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    // The browser starts at the first control. A screen may mark a safer one
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`adm-dialog ${className}`.trim()}
      aria-labelledby={titleId}
      aria-describedby={describedBy}
      onCancel={(e) => {
        e.preventDefault();
        if (!locked) onClose();
      }}
      // Browsers close a dialog on a repeated Escape even if `cancel` was prevented
      onClose={() => {
        const dialog = ref.current;
        if (!dialog || dialog.open) return;
        if (locked) dialog.showModal();
        else onClose();
      }}
    >
      <h2 id={titleId} className={titleClassName}>
        {title}
      </h2>
      {children}
    </dialog>
  );
}

export interface Question {
  title: string;
  /** What follows from it */
  text?: ReactNode;
  /** The button that does it, named after what it does */
  action: string;
  /** Something is lost for good: the button is red */
  danger?: boolean;
  /** Runs while the dialog stays open. An error is shown there, so that the person can try again */
  run?: () => Promise<unknown>;
}

/**
 * Asks before something that cannot be undone. Put `element` anywhere in the screen. `ask` answers true when the person
 * agreed and `run`, if given, went well.
 */
export function useConfirm(): {
  ask: (question: Question) => Promise<boolean>;
  element: ReactNode;
} {
  const [open, setOpen] = useState<(Question & { answer: (yes: boolean) => void }) | null>(null);
  const ask = useCallback(
    (question: Question) =>
      new Promise<boolean>((resolve) =>
        setOpen({
          ...question,
          answer: (yes) => {
            setOpen(null);
            resolve(yes);
          },
        }),
      ),
    [],
  );
  return useMemo(() => ({ ask, element: open && <Confirm {...open} /> }), [ask, open]);
}

function Confirm({
  title,
  text,
  action,
  danger,
  run,
  answer,
}: Question & { answer: (yes: boolean) => void }) {
  const t = useT();
  const textId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      title={title}
      describedBy={text ? textId : undefined}
      locked={busy}
      onClose={() => answer(false)}
    >
      <div className="adm-stack">
        {text && (
          <div id={textId} className="adm-dialog__text">
            {text}
          </div>
        )}
        {error && (
          <div role="alert" className="adm-alert adm-alert--error">
            {error}
          </div>
        )}
        <div className="adm-actions">
          <button
            type="button"
            className={`adm-btn ${danger ? 'adm-btn--danger' : 'adm-btn--primary'}`}
            disabled={busy}
            onClick={async () => {
              if (!run) return answer(true);
              setBusy(true);
              setError(null);
              try {
                await run();
                answer(true);
              } catch (e) {
                setError(e instanceof ApiError ? e.message : t('common.unexpectedError'));
                setBusy(false);
              }
            }}
          >
            {action}
          </button>
          <button
            type="button"
            className="adm-btn"
            disabled={busy}
            data-autofocus={danger || undefined}
            onClick={() => answer(false)}
          >
            {t('common.cancel')}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
