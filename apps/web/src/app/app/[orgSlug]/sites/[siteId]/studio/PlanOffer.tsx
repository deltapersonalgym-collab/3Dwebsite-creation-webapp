'use client';

import { useEffect } from 'react';
import { useUpgradePrompt } from '@/components/UpgradePrompt';
import { useStudio } from './context';

/** Opens the prompt for a higher plan when something fails for want of one. */
export function PlanOffer({ orgId }: { orgId: string }) {
  const { say, offers, planChanged } = useStudio();
  const { show, element } = useUpgradePrompt(orgId, (text) => {
    say({ tone: 'ok', text });
    planChanged();
  });
  useEffect(() => {
    offers.current = show;
    return () => {
      offers.current = null;
    };
  }, [offers, show]);
  return element;
}
