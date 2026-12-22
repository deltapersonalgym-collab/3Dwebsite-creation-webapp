import type { UiLocale } from '../locales';
import { auth } from './auth';
import { common } from './common';
import { content } from './content';
import { editor } from './editor';
import { errorPage } from './errorPage';
import { errors } from './errors';
import { extend } from './extend';
import { nav } from './nav';
import { org } from './org';
import { publish } from './publish';
import { security } from './security';
import { sites } from './sites';
import { studio } from './studio';

/** 名前空間の一覧。画面を増やしたらここに足す */
const ALL = {
  common,
  auth,
  security,
  nav,
  errors,
  errorPage,
  sites,
  studio,
  editor,
  publish,
  org,
  content,
  extend,
};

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
