import { getDb } from '@/server/db/client';
import { api, requireLogin } from '@/server/http';
import { endOtherSessions } from '@/server/services/sessions';

/** Logs all devices of the user out, except this one */
export const POST = api(async () => {
  const { user, sessionId } = await requireLogin();
  return { ended: await endOtherSessions(getDb(), user.id, sessionId) };
});
