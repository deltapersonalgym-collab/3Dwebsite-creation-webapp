import { getDb } from '@/server/db/client';
import { api, requireUser } from '@/server/http';
import { endSession } from '@/server/services/sessions';

/** Logs one device of the user out */
export const DELETE = api<{ sessionId: string }>(async (_req, { sessionId }) => {
  const user = await requireUser();
  await endSession(getDb(), user.id, sessionId);
  return { ok: true };
});
