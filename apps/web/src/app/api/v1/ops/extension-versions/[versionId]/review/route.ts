import type { NextRequest } from 'next/server';
import { getDb } from '@/server/db/client';
import { api, currentUser, readJson } from '@/server/http';
import { requireOperator, reviewExtensionVersion } from '@/server/services/extension-review';

/** 版を承認・却下する（却下には理由が必要。開発者に通知する） */
export const POST = api<{ versionId: string }>(async (req: NextRequest, { versionId }) => {
  const op = requireOperator(getDb(), await currentUser());
  return reviewExtensionVersion(op, versionId, await readJson(req));
});
