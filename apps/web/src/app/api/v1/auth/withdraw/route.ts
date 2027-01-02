import { getDb } from '@/server/db/client';
import {
  api,
  clearSessionCookie,
  rateLimit,
  readJson,
  requestUiLocale,
  requireUser,
} from '@/server/http';
import { planWithdrawal, withdrawAccount } from '@/server/services/lifecycle';

/** 退会したときに削除・離脱する組織と、先に必要な対応 */
export const GET = api(async () => {
  const user = await requireUser();
  return planWithdrawal(getDb(), user.id);
});

/** 退会する（パスワードで本人を確認） */
export const POST = api(async (req) => {
  const user = await requireUser();
  await rateLimit(`withdraw:${user.id}`, 5, 900);
  const r = await withdrawAccount(getDb(), user, await readJson(req), {
    locale: await requestUiLocale(req),
  });
  await clearSessionCookie();
  return r;
});
