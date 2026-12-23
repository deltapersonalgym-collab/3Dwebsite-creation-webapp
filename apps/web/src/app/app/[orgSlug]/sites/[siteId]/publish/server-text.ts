'use client';

import { useMemo } from 'react';
import { assetPlace } from '@/i18n/asset-places';
import { useLocale, useT } from '@/i18n/client';
import type { Params } from '@/i18n/format';
import type { UiLocale } from '@/i18n/locales';
import type { MessageKey, Translate } from '@/i18n/t';
import type { Check } from './types';

const LANGS = ['ja', 'en', 'ko'] as const;

/**
 * The server explains what it found in Japanese sentences with all the details. Screens in other languages say the
 * same with the texts that belong to the codes, and show the sentence of the server only for a code without a text,
 * or if the text names something that the server did not tell.
 */
export function serverText(t: Translate, locale: UiLocale) {
  const say = (key: string, params: Params, message: string) => {
    if (locale === 'ja') return message;
    const template = t(key as MessageKey);
    const names = [...template.matchAll(/\{(\w+)/g)].map((m) => m[1]!);
    return template === key || names.some((n) => params[n] === undefined)
      ? message
      : t(key as MessageKey, params);
  };
  return {
    check: ({ code, message, data = {} }: Check) => {
      const place = data.place && assetPlace(t, String(data.place));
      const lang = LANGS.find((l) => l === data.lang);
      return say(
        `publish.${lang ? 'translation' : 'check'}.${code}`,
        {
          ...data,
          where: data.page && place ? t('publish.placeOnPage', { page: data.page, place }) : place,
          lang: lang && t(`publish.translation.lang.${lang}`),
        },
        message,
      );
    },
    pubError: (e: { code: string; message: string }) =>
      say(`publish.pubError.${e.code}`, {}, e.message),
    domainError: (e: { code: string; message: string }) =>
      say(`publish.domainError.${e.code}`, {}, e.message),
  };
}

export function useServerText() {
  const t = useT();
  const locale = useLocale();
  return useMemo(() => serverText(t, locale), [t, locale]);
}
