'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { UI_LOCALE_COOKIE, UI_LOCALE_LABELS, UI_LOCALES, type UiLocale } from '@/i18n/locales';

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
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const elsewhere = (e: PointerEvent) => {
      if (!el.contains(e.target as Node)) el.open = false;
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !el.open) return;
      el.open = false;
      el.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', elsewhere);
    el.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', elsewhere);
      el.removeEventListener('keydown', escape);
    };
  }, []);
  return (
    <details ref={ref} className="mk-lang">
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
                document.cookie = `${UI_LOCALE_COOKIE}=${l}; path=/; max-age=${400 * 24 * 3600}; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}`;
              }}
            >
              {UI_LOCALE_LABELS[l]}
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}
