import { z } from 'zod';
import { getDb } from '@/server/db/client';
import { AppError } from '@/server/errors';
import { answerAddress } from '@/server/forms/addresses';
import { api, clientIp, rateLimit, readJson, requestUiLocale } from '@/server/http';

const Body = z.object({ token: z.string().max(500), receive: z.boolean() });

/** The owner of an address wants its form notifications, or does not. The link in the mail is all they need */
export const POST = api(async (req) => {
  await rateLimit(`notify-answer:${await clientIp()}`, 30, 600);
  const { token, receive } = Body.parse(await readJson(req));
  const address = await answerAddress(getDb(), token, receive, await requestUiLocale(req));
  if (!address) throw new AppError(404, 'link_unusable', 'このリンクは使えません');
  return { address };
});
