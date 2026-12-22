import type { ReactNode } from 'react';
import { I18nProvider } from './client';
import { messagesFor } from './messages';
import { getUiLocale } from './server';

/**
 * Gives the client components below it (useT, useFormat, useLabels) the texts of the visitor's language.
 *
 * All texts together weigh about 35 KB compressed. The screens of the app need them, the public pages
 * do not, so each area asks for them in its own layout (client-texts.test.ts).
 */
export async function ClientTexts({ children }: { children: ReactNode }) {
  const locale = await getUiLocale();
  return (
    <I18nProvider locale={locale} messages={messagesFor(locale)}>
      {children}
    </I18nProvider>
  );
}
