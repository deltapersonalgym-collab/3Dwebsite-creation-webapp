'use client';

import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';

/**
 * A modal dialog on the native <dialog>: the browser moves the focus in, keeps it there, makes the page behind inert
 * and gives the focus back at the end. Rendering this component opens the dialog, removing it closes the dialog.
 */
export function Dialog({
  title,
  onClose,
  locked = false,
  describedBy,
  className = 'adm-card',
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
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={className}
      aria-labelledby={titleId}
      aria-describedby={describedBy}
      // A readable line length on wide screens and a margin on small ones. A design may replace it
      style={{ maxWidth: 'min(34rem, calc(100% - 2rem))' }}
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
