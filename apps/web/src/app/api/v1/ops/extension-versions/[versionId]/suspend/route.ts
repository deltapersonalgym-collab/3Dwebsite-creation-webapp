import type { NextRequest } from 'next/server';
import { getDb } from '@/server/db/client';
import { api, currentUser, readJson } from '@/server/http';
import {
  requireOperator,
  suspendExtensionVersion,
  unsuspendExtensionVersion,
} from '@/server/services/extension-review';

/** 版を停止する（導入先は代替表示になり、API・イベントが止まる。導入先と開発者に通知する） */
export const POST = api<{ versionId: string }>(async (req: NextRequest, { versionId }) => {
  const op = requireOperator(getDb(), await currentUser());
  return suspendExtensionVersion(op, versionId, await readJson(req));
});

/** 停止を解除する */
export const DELETE = api<{ versionId: string }>(async (_req, { versionId }) => {
  const op = requireOperator(getDb(), await currentUser());
  return unsuspendExtensionVersion(op, versionId);
});
