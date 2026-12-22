'use client';

import { useSyncExternalStore } from 'react';
import { DEFAULT_UI_LOCALE, isUiLocale, negotiateUiLocale, UI_LOCALE_COOKIE } from '@/i18n/locales';
import { errorPage } from '@/i18n/messages/errorPage';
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
    <html lang={locale}>
      <body>
        <title>{t.title}</title>
        <main className="adm-auth">
          <div className="adm-auth__body">
            <div className="adm-card adm-stack" role="alert">
              <h1 className="adm-h1">{t.title}</h1>
              <p>{t.body}</p>
              <p>
                <button
                  type="button"
                  className="adm-btn adm-btn--primary"
                  onClick={() => window.location.reload()}
                >
                  {t.reload}
                </button>
              </p>
            </div>
          </div>
        </main>
      </body>
    </html>
  );
}
