'use client';

import {
  changeLabel,
  pathLabelIn,
  sectionLabelIn,
  type Change,
  type Section,
} from '@mirai/site-schema';
import { useMemo } from 'react';
import { useLocale } from './client';

/**
 * 設計データ由来の名前（部品の名前・差分の説明・項目名）を管理画面の言語で出す。
 * site-schema の sectionLabel()・Change.label は日本語なので、画面ではこちらを使う。
 */
export function useLabels() {
  const locale = useLocale();
  return useMemo(
    () => ({
      section: (s: Pick<Section, 'type' | 'props'>) => sectionLabelIn(s, locale),
      change: (c: Change | { label: string }) =>
        'kind' in c ? changeLabel(c as Change, locale) : c.label,
      path: (p: string) => pathLabelIn(p, locale),
    }),
    [locale],
  );
}
