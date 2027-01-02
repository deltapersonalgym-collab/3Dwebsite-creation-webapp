'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';
import { assetFileUrl } from '@/lib/asset-url';
import type { StillOrder } from '@/server/services/stills';
import { assetKey, objectAssets } from '@/site-renderer/scene/assets';
import { canDrawStills, drawStill } from '@/site-renderer/scene/draw-still';

/** Pictures this window could not draw or hand in. Trying again would only fail again. */
const failed = new Set<string>();

/**
 * Draws the pictures of the 3D that a site still lacks (services/stills.ts), one at a time and out of
 * sight. Resolves to how many were added. It never fails: a page without a picture waits for the 3D
 * itself, and the next member who opens the site tries again.
 */
export async function completeStills(
  orgId: string,
  siteId: string,
  { revisionId, signal }: { revisionId?: string; signal?: AbortSignal } = {},
): Promise<number> {
  const path = `/api/v1/orgs/${orgId}/sites/${siteId}/stills`;
  const revision = revisionId ? { revision: revisionId } : undefined;
  // Browsers do not draw in a tab that nobody sees
  const stopped = () => !!signal?.aborted || document.hidden;
  let made = 0;
  try {
    if (!canDrawStills()) return 0;
    // The site may change while its pictures are drawn, and long lists come in parts
    for (let round = 0; round < 5 && !stopped(); round++) {
      const { missing } = await apiFetch<{ missing: StillOrder[] }>(
        `${path}?${new URLSearchParams(revision)}`,
      );
      const orders = missing.filter((o) => !failed.has(`${siteId}.${o.hash}.${o.kind}`));
      if (orders.length === 0) break;
      for (const { scene, kind, hash, frame, colors } of orders) {
        if (stopped()) break;
        const id = `${siteId}.${hash}.${kind}`;
        const picture = await drawStill(
          {
            scene,
            kind,
            frame,
            colors,
            modelUrl: scene.model ? assetFileUrl(orgId, scene.model.asset) : null,
            assets: Object.fromEntries(
              objectAssets(scene).map((ref) => [assetKey(ref), assetFileUrl(orgId, ref)]),
            ),
          },
          signal,
        );
        if (stopped()) break;
        if (!picture) {
          failed.add(id);
          continue;
        }
        try {
          const query = new URLSearchParams({ ...revision, hash, kind });
          await apiFetch(`${path}?${query}`, { method: 'PUT', file: picture });
          made++;
        } catch (e) {
          // Somebody changed the scene in between: ask what is missing now
          if (e instanceof ApiError && e.status === 409) break;
          failed.add(id);
          throw e;
        }
      }
    }
  } catch {
    // Offline, signed out or over a limit
  }
  return made;
}

/**
 * Completes the pictures of a revision while its publish screen is open. Returns a function that waits
 * for them, at most the given time.
 */
export function useStillsFor(orgId: string, siteId: string, revisionId: string | undefined) {
  const job = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    if (!revisionId) return;
    const stop = new AbortController();
    job.current = completeStills(orgId, siteId, { revisionId, signal: stop.signal });
    return () => stop.abort();
  }, [orgId, siteId, revisionId]);
  return useCallback(
    (most: number) => Promise.race([job.current, new Promise((ok) => setTimeout(ok, most))]),
    [],
  );
}

/** Completes the pictures for the cards of these sites, then draws the page again. */
export function StillsForCards({ orgId, siteIds }: { orgId: string; siteIds: string[] }) {
  const router = useRouter();
  const list = siteIds.join();
  useEffect(() => {
    if (!list) return;
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      let made = 0;
      for (const id of list.split(','))
        made += await completeStills(orgId, id, { signal: stop.signal });
      if (made > 0 && !stop.signal.aborted) router.refresh();
    }, 1500);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [orgId, list, router]);
  return null;
}
