import type { UiLocale } from '../locales';
import { auth } from './auth';
import { common } from './common';
import { errors } from './errors';
import { nav } from './nav';
import { sites } from './sites';
import { studio } from './studio';

/** 名前空間の一覧。画面を増やしたらここに足す */
const ALL = { common, auth, nav, errors, sites, studio };

export type Messages = { [K in keyof typeof ALL]: (typeof ALL)[K]['ja'] };

const cache = new Map<UiLocale, Messages>();
export function messagesFor(locale: UiLocale): Messages {
  let m = cache.get(locale);
  if (!m) {
    m = Object.fromEntries(
      Object.entries(ALL).map(([k, v]) => [k, v[locale]]),
    ) as unknown as Messages;
    cache.set(locale, m);
  }
  return m;
}

/** 試験用：全言語・全名前空間 */
export const ALL_MESSAGES = ALL;
