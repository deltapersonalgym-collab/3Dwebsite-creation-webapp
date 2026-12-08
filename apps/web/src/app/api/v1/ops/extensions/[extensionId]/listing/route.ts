import type { NextRequest } from 'next/server';
import { getDb } from '@/server/db/client';
import { api, currentUser, readJson } from '@/server/http';
import { requireOperator, setExtensionListing } from '@/server/services/extension-review';

/** カタログへの掲載・掲載の取り下げ */
export const PUT = api<{ extensionId: string }>(async (req: NextRequest, { extensionId }) => {
  const op = requireOperator(getDb(), await currentUser());
  return setExtensionListing(op, extensionId, await readJson(req));
});
