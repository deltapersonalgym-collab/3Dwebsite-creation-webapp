import { z } from 'zod';
import { getDb } from '@/server/db/client';
import { api, currentUser, readJson } from '@/server/http';
import { requireOperator } from '@/server/services/extension-review';
import { disableAccount, enableAccount } from '@/server/services/suspension';

type Params = { userId: string };

const Body = z.object({ reason: z.string() });

/** Ends every login of the person. They get the reason by mail */
export const POST = api<Params>(async (req, { userId }) => {
  const op = requireOperator(getDb(), await currentUser());
  const { reason } = Body.parse(await readJson(req));
  return disableAccount(op, userId, reason);
});

export const DELETE = api<Params>(async (_req, { userId }) => {
  const op = requireOperator(getDb(), await currentUser());
  return enableAccount(op, userId);
});
