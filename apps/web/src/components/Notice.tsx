'use client';

import { useEffect, useImperativeHandle, useRef, type ReactNode, type Ref } from 'react';
import { useT } from '@/i18n/client';
import { Icon } from './Icon';

/**
 * Says how an action went. The action may be far down the page, so a new message scrolls into view. In a long list,
 * where every row has its actions, that would lose the place: there the message floats at the bottom edge (`onClose`).
 * Errors are read out at once, everything else when the person pauses.
 */
export function Notice({
  ref: outer,
  kind,
  onClose,
  children,
}: {
  ref?: Ref<HTMLDivElement>;
  kind: 'ok' | 'warn' | 'error';
  onClose?: () => void;
  children: ReactNode;
}) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  useImperativeHandle(outer, () => ref.current!, []);
  const floating = !!onClose;
  useEffect(() => {
    if (!floating) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [children, floating]);
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role={kind === 'error' ? 'alert' : 'status'}
      className={`adm-alert adm-alert--${kind} adm-notice ${floating ? 'adm-notice--floating' : ''}`.trim()}
    >
      {floating ? (
        <>
          <span>{children}</span>
          <button
            type="button"
            className="adm-notice__close"
            aria-label={t('common.close')}
            onClick={onClose}
          >
            <Icon name="close" size={14} />
          </button>
        </>
      ) : (
        children
      )}
    </div>
  );
}
