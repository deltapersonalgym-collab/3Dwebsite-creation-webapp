'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useState, useTransition } from 'react';
import { useUpgradePrompt } from '@/components/UpgradePrompt';
import { useT } from '@/i18n/client';
import { apiFetch, ApiError } from '@/lib/api-client';

/** Takes a site out of use or back, and reads the page again. */
export function useArchive(orgId: string) {
  const t = useT();
  const router = useRouter();
  const upgrade = useUpgradePrompt(orgId);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [reading, start] = useTransition();
  const set = useCallback(
    async (siteId: string, archived: boolean): Promise<boolean> => {
      setSending(true);
      setError(null);
      try {
        await apiFetch(`/api/v1/orgs/${orgId}/sites/${siteId}`, {
          method: 'PATCH',
          body: { archived },
        });
        start(() => router.refresh());
        return true;
      } catch (e) {
        if (!upgrade.show(e))
          setError(e instanceof ApiError ? e.message : t('common.unexpectedError'));
        return false;
      } finally {
        setSending(false);
      }
    },
    [orgId, router, t, upgrade],
  );
  return { set, error, busy: sending || reading, element: upgrade.element };
}
