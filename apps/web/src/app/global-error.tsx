'use client';

import { useSyncExternalStore } from 'react';
import { MessagePage } from '@/components/MessagePage';
import { DEFAULT_UI_LOCALE, isUiLocale, negotiateUiLocale, UI_LOCALE_COOKIE } from '@/i18n/locales';
import { errorPage } from '@/i18n/messages/errorPage';
import { displayFont, textFont } from '@/lib/fonts';
import './globals.css';

const subscribe = () => () => {};
function clientLocale() {
  const cookie = new RegExp(`(?:^|; )${UI_LOCALE_COOKIE}=([a-z]+)`).exec(document.cookie)?.[1];
  return isUiLocale(cookie) ? cookie : negotiateUiLocale(navigator.languages.join(','));
}

/**
 * Shown when the root layout itself fails, so nothing of it (language, messages) can be used here. Also replaces
 * Next's built-in page, whose inline `<style>` the Content-Security-Policy forbids.
 */
export default function GlobalError() {
  const locale = useSyncExternalStore(subscribe, clientLocale, () => DEFAULT_UI_LOCALE);
  const t = errorPage[locale].crash;
  return (
    <html lang={locale} className={`${textFont.variable} ${displayFont.variable}`}>
      <body>
        <title>{t.title}</title>
        <MessagePage alert title={t.title} text={t.body}>
          <button type="button" className="msg__action" onClick={() => window.location.reload()}>
            {t.reload}
          </button>
        </MessagePage>
      </body>
    </html>
  );
}
