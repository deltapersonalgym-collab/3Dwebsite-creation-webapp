'use client';

import { useT } from '@/i18n/client';
import { upgradeNeed } from '@/lib/upgrade';
import { useStudio } from './context';

/** Leads from an error to the plan that solves it. Nothing when a plan is not the reason. */
export function SeePlans({ error }: { error: unknown }) {
  const t = useT();
  const { offer } = useStudio();
  if (!upgradeNeed(error)) return null;
  return (
    <button type="button" className="vx-btn" onClick={() => offer(error)}>
      {t('upgrade.see')}
    </button>
  );
}
