'use client';

import { useSyncExternalStore } from 'react';
import { PlainPage } from '@/components/PlainPage';
import { DEFAULT_UI_LOCALE, isUiLocale, negotiateUiLocale, UI_LOCALE_COOKIE } from '@/i18n/locales';
import { errorPage } from '@/i18n/messages/errorPage';
import { displayFont, textFont } from '@/lib/fonts';
import './globals.css';
import './admin.css';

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
        <PlainPage>
          <div className="adm-stack" role="alert">
            <h1 className="adm-h1">{t.title}</h1>
            <p className="adm-muted">{t.body}</p>
          </div>
          <button type="button" className="adm-btn" onClick={() => window.location.reload()}>
            {t.reload}
          </button>
        </PlainPage>
      </body>
    </html>
  );
}
