import { getDb } from '@/server/db/client';
import { api, rateLimit, requestUiLocale, requireUser } from '@/server/http';
import { resendEmailVerification } from '@/server/services/accounts';

/** 確認メールの再送（D-13：AI の利用にはメールアドレスの確認が必要）。1人1時間に3回まで */
export const POST = api(async (req) => {
  const user = await requireUser();
  await rateLimit(`verify-resend:${user.id}`, 3, 3600);
  const r = await resendEmailVerification(getDb(), user.id, await requestUiLocale(req));
  return { ok: true, ...r };
});
