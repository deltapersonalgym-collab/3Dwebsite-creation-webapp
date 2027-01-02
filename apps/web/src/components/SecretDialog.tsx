'use client';

import { useId, type ReactNode } from 'react';
import { useT } from '@/i18n/client';
import { CopyButton } from './CopyButton';
import { Dialog } from './Dialog';

/** A key that can only be read now. Escape does not close it: nobody can bring the key back */
export function SecretDialog({
  title,
  secret,
  testId,
  onClose,
  children,
}: {
  title: string;
  secret: string;
  testId: string;
  onClose: () => void;
  /** Where to keep the key, and what it is for */
  children: ReactNode;
}) {
  const t = useT();
  const text = useId();
  return (
    <Dialog title={title} describedBy={text} locked onClose={onClose}>
      <div data-testid={testId}>
        <p id={text} className="adm-dialog__text">
          {children}
        </p>
        <code className="adm-secret">{secret}</code>
        <div className="adm-actions">
          <button type="button" className="adm-btn adm-btn--primary" onClick={onClose}>
            {t('common.stored')}
          </button>
          <CopyButton text={secret} className="adm-btn" />
        </div>
      </div>
    </Dialog>
  );
}
