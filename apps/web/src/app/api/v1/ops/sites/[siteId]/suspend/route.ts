import { z } from 'zod';
import { getDb } from '@/server/db/client';
import { api, currentUser, readJson } from '@/server/http';
import { requireOperator } from '@/server/services/extension-review';
import { resumeSite, stopSite } from '@/server/services/suspension';

type Params = { siteId: string };

const Body = z.object({ reason: z.string() });

/** Closes the site to visitors. The owners get the reason by mail */
export const POST = api<Params>(async (req, { siteId }) => {
  const op = requireOperator(getDb(), await currentUser());
  const { reason } = Body.parse(await readJson(req));
  return stopSite(op, siteId, reason);
});

export const DELETE = api<Params>(async (_req, { siteId }) => {
  const op = requireOperator(getDb(), await currentUser());
  return resumeSite(op, siteId);
});
