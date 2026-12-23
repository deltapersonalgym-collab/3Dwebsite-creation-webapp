'use client';

import { useMemo } from 'react';
import { StudioProvider, type StudioProps } from './studio/context';
import { Leave } from './studio/Leave';
import { PlanOffer } from './studio/PlanOffer';
import { serverBackend } from './studio/server-backend';
import { Shell } from './studio/Shell';
import { Stills } from './studio/stills';

/** The studio for a site of an organization. `studio/demo/` has the one that works without an account. */
export function Studio({
  orgId,
  orgSlug,
  siteId,
  ...props
}: Omit<StudioProps, 'backend' | 'embed'> & { orgId: string; orgSlug: string; siteId: string }) {
  const backend = useMemo(
    () => serverBackend({ orgId, orgSlug, siteId }),
    [orgId, orgSlug, siteId],
  );
  return (
    <StudioProvider {...props} backend={backend}>
      <Shell />
      <Stills orgId={orgId} siteId={siteId} />
      <PlanOffer orgId={orgId} />
      <Leave />
    </StudioProvider>
  );
}
