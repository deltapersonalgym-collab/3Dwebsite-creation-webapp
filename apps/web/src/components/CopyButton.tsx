'use client';

import { useEffect, useState } from 'react';
import { useT } from '@/i18n/client';

/** Copies a text and says so in place of its own name */
export function CopyButton({
  text,
  label,
  className = 'adm-btn adm-btn--small',
}: {
  text: string;
  label?: string;
  className?: string;
}) {
  const t = useT();
  const [result, setResult] = useState<'copied' | 'copyFailed' | null>(null);
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(null), 2000);
    return () => clearTimeout(timer);
  }, [result]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setResult('copied');
    } catch {
      setResult('copyFailed');
    }
  };
  return (
    <button type="button" className={className} onClick={() => void copy()}>
      <span aria-live="polite">{result ? t(`common.${result}`) : (label ?? t('common.copy'))}</span>
    </button>
  );
}
