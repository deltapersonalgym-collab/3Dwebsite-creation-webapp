'use client';

import type { ReactNode } from 'react';
import { UI_LOCALE_LABELS, UI_LOCALES, uiLocaleCookie, type UiLocale } from '@/i18n/locales';
import { HeaderMenu } from './HeaderMenu';

/** The same page in the other languages. Works as a list of links without JavaScript. */
export function LanguageMenu({
  label,
  current,
  links,
  children,
}: {
  label: string;
  current: UiLocale;
  links: Record<UiLocale, string>;
  /** Icon in front of the current language. */
  children?: ReactNode;
}) {
  return (
    <HeaderMenu className="mk-lang">
      <summary>
        {children}
        <span className="vx-visually-hidden">{label}</span>
        <span lang={current}>{UI_LOCALE_LABELS[current]}</span>
      </summary>
      <ul>
        {UI_LOCALES.map((l) => (
          <li key={l}>
            <a
              href={links[l]}
              lang={l}
              hrefLang={l}
              aria-current={l === current ? 'true' : undefined}
              // The next visit without a language in the address starts in this one
              onClick={() => {
                document.cookie = uiLocaleCookie(l);
              }}
            >
              {UI_LOCALE_LABELS[l]}
            </a>
          </li>
        ))}
      </ul>
    </HeaderMenu>
  );
}
