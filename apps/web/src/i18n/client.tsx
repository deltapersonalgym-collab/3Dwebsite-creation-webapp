'use client';

import { useRouter } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { formatBytes, formatDateTime, formatNumber, formatRelative, formatYen } from './format';
import { INTL_LOCALE, UI_LOCALE_COOKIE, type UiLocale } from './locales';
import type { Messages } from './messages';
import { createTranslator, type Translate } from './t';

interface I18nValue {
  locale: UiLocale;
  t: Translate;
  setLocale: (locale: UiLocale) => Promise<void>;
}
const Ctx = createContext<I18nValue | null>(null);

/**
 * 管理画面の文言。言語を変えたときは辞書だけを取り直して差し替え、画面は再読込しない
 * （制作スタジオの編集中の内容・選択・履歴・プレビュー位置を保つ）。サーバーで描く部分は router.refresh で取り直す。
 */
export function I18nProvider({
  locale: initialLocale,
  messages: initialMessages,
  children,
}: {
  locale: UiLocale;
  messages: Messages;
  children: ReactNode;
}) {
  const router = useRouter();
  const [state, setState] = useState({ locale: initialLocale, messages: initialMessages });
  // サーバーから別の言語で描き直されたとき（他のタブで変えた等）に合わせる
  useEffect(() => {
    setState({ locale: initialLocale, messages: initialMessages });
  }, [initialLocale, initialMessages]);
  useEffect(() => {
    document.documentElement.lang = state.locale;
  }, [state.locale]);

  const setLocale = useCallback(
    async (locale: UiLocale) => {
      document.cookie = `${UI_LOCALE_COOKIE}=${locale}; path=/; max-age=${400 * 24 * 3600}; samesite=lax`;
      const res = await fetch('/api/v1/ui-locale', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ locale }),
        credentials: 'same-origin',
      });
      if (!res.ok) throw new Error(`ui-locale ${res.status}`);
      const body = (await res.json()) as { locale: UiLocale; messages: Messages };
      setState({ locale: body.locale, messages: body.messages });
      router.refresh();
    },
    [router],
  );

  const value = useMemo(
    () => ({
      locale: state.locale,
      t: createTranslator(state.messages, state.locale),
      setLocale,
    }),
    [state, setLocale],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

function useI18n(): I18nValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('I18nProvider がありません');
  return v;
}

export const useT = (): Translate => useI18n().t;
export const useLocale = (): UiLocale => useI18n().locale;
export const useSetLocale = () => useI18n().setLocale;
export const useIntlLocale = () => INTL_LOCALE[useI18n().locale];

/** 日時・数値・金額を利用者の言語で表示する */
export function useFormat() {
  const locale = useLocale();
  return useMemo(
    () => ({
      dateTime: (v: Date | string | number, opts?: Parameters<typeof formatDateTime>[2]) =>
        formatDateTime(v, locale, opts),
      relative: (v: Date | string | number) => formatRelative(v, locale),
      number: (n: number, o?: Intl.NumberFormatOptions) => formatNumber(n, locale, o),
      yen: (n: number) => formatYen(n, locale),
      bytes: (n: number) => formatBytes(n, locale),
    }),
    [locale],
  );
}
