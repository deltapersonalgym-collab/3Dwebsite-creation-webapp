import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { I18nProvider } from '@/i18n/client';
import { messagesFor } from '@/i18n/messages';
import { getUiLocale } from '@/i18n/server';
import { PRODUCT_NAME } from '@/lib/brand';
import { displayFont, textFont } from '@/lib/fonts';
import './globals.css';

/**
 * Every page is rendered per request. The nonce of the Content-Security-Policy is new for each response, and a page
 * prerendered at build time would carry scripts without it, which the browser then blocks (proxy.ts).
 */
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: { default: PRODUCT_NAME, template: `%s | ${PRODUCT_NAME}` },
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getUiLocale();
  return (
    <html lang={locale} className={`${textFont.variable} ${displayFont.variable}`}>
      <body>
        <I18nProvider locale={locale} messages={messagesFor(locale)}>
          {children}
        </I18nProvider>
      </body>
    </html>
  );
}
