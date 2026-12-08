import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { UI_LOCALES } from '@/i18n/locales';
import { messagesFor } from '@/i18n/messages';
import { getDb } from '@/server/db/client';
import { users } from '@/server/db/schema';
import { withSystem } from '@/server/db/tenant';
import { api, currentUser, readJson, setUiLocaleCookie } from '@/server/http';

/**
 * 管理画面の表示言語を変える。Cookie に保存し、ログイン中なら利用者の設定にも保存する（別の端末でも同じ言語）。
 * 画面は再読込せずに文言を差し替えるため、その言語の辞書を返す。
 */
export const PUT = api(async (req) => {
  const { locale } = z.object({ locale: z.enum(UI_LOCALES) }).parse(await readJson(req));
  await setUiLocaleCookie(locale);
  const user = await currentUser();
  if (user && user.uiLocale !== locale)
    await withSystem(getDb(), (tx) =>
      tx.update(users).set({ uiLocale: locale }).where(eq(users.id, user.id)),
    );
  return { locale, messages: messagesFor(locale) };
});
