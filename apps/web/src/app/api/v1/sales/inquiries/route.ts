import { createHmac } from 'node:crypto';
import { getConfig } from '@/server/config';
import { getDb } from '@/server/db/client';
import { api, clientIp, rateLimit, readJson, requestUiLocale } from '@/server/http';
import { receiveInquiry } from '@/server/services/sales';

/** An Enterprise inquiry from anyone, with or without an account (T-104). `api` refuses requests from other sites */
export const POST = api(async (req) => {
  // Counted by a keyed hash: the address of a visitor is not stored
  const visitor = createHmac('sha256', getConfig().SESSION_SECRET)
    .update(`inquiry:${await clientIp()}`)
    .digest('hex')
    .slice(0, 24);
  await rateLimit(`inquiry:${visitor}`, 5, 3600);
  // Many addresses at once: the operators get at most this many mails an hour
  await rateLimit('inquiry', 60, 3600);
  return receiveInquiry(getDb(), await readJson(req), { locale: await requestUiLocale(req) });
});
