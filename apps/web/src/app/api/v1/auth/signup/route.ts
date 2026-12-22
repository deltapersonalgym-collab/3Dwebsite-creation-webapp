import { getDb } from '@/server/db/client';
import { isUiLocale, UI_LOCALE_COOKIE } from '@/i18n/locales';
import { api, clientIp, rateLimit, readJson, requestUiLocale, startLogin } from '@/server/http';
import { signUp } from '@/server/services/accounts';
import { createSession } from '@/server/services/sessions';

export const POST = api(async (req) => {
  await rateLimit(`signup:${await clientIp()}`, 10, 3600);
  // 登録前に手動で選んだ表示言語（Cookie）は利用者の設定として保存する。未選択ならブラウザの言語に従う
  const chosen = req.cookies.get(UI_LOCALE_COOKIE)?.value;
  const { user, org } = await signUp(getDb(), await readJson(req), {
    uiLocale: isUiLocale(chosen) ? chosen : null,
    mailLocale: await requestUiLocale(req),
  });
  const session = await createSession(getDb(), user.id, req.headers.get('user-agent'));
  await startLogin(session, user.email);
  return {
    user: { id: user.id, email: user.email, displayName: user.displayName },
    org: { id: org.id, slug: org.slug, name: org.name },
  };
});
