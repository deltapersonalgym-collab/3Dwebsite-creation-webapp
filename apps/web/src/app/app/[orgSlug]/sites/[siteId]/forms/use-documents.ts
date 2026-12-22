'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';

export interface DocumentAsset {
  asset: { id: string; name: string };
}

/** The documents of the organization, for the reply that carries one. Empty until they arrive. */
export function useDocuments(orgId: string): DocumentAsset[] {
  const [list, setList] = useState<DocumentAsset[]>([]);
  useEffect(() => {
    let gone = false;
    apiFetch<{ assets: DocumentAsset[] }>(`/api/v1/orgs/${orgId}/assets?kind=document`).then(
      (r) => !gone && setList(r.assets),
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [orgId]);
  return list;
}
