import 'server-only';
import { cookies, headers } from 'next/headers';
import { PAGE_LOCALE_HEADER } from '@/lib/public-pages';
import type { User } from '@/server/db/schema';
import { currentUser } from '@/server/http';
import { translatorFor } from '@/server/texts';
import { formatDateTime } from './format';
import { isUiLocale, negotiateUiLocale, UI_LOCALE_COOKIE, type UiLocale } from './locales';

/** The language that the address itself names ("/en/pricing"), or null. */
export async function addressLocale(): Promise<UiLocale | null> {
  const named = (await headers()).get(PAGE_LOCALE_HEADER);
  return isUiLocale(named) ? named : null;
}

/**
 * 管理画面の表示言語を決める。言語を含む住所（公開ページ）→ 手動で選んだ値（Cookie）→ 利用者の設定 →
 * ブラウザの言語 の順。
 * 登録・ログイン・言語の変更のときに利用者の設定を Cookie に写すので、通常は Cookie だけで決まる。
 * @param user left out by the layouts, which do not know who is signed in. They look it up when the cookie is gone,
 *   or one part of the page would be in the language of the account and the other in that of the browser
 */
export async function getUiLocale(user?: Pick<User, 'uiLocale'> | null): Promise<UiLocale> {
  const named = await addressLocale();
  if (named) return named;
  const c = (await cookies()).get(UI_LOCALE_COOKIE)?.value;
  if (isUiLocale(c)) return c;
  const own = (user === undefined ? await currentUser().catch(() => null) : user)?.uiLocale;
  if (isUiLocale(own)) return own;
  return negotiateUiLocale((await headers()).get('accept-language'));
}

export async function getT(user?: Pick<User, 'uiLocale'> | null) {
  const locale = await getUiLocale(user);
  return {
    locale,
    t: translatorFor(locale),
    dt: (v: Date | string | number, opts?: Parameters<typeof formatDateTime>[2]) =>
      formatDateTime(v, locale, opts),
  };
}
