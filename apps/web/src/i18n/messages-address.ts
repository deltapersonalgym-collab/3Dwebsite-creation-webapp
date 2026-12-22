import 'server-only';
import { createHash } from 'node:crypto';
import type { UiLocale } from './locales';
import { messagesFor } from './messages';

const addresses = new Map<UiLocale, string>();

/**
 * Where the texts of the app can be fetched, for a page that needs them only in some windows. The
 * address changes with the texts, so browsers can keep them (app/studio/texts/[locale]/route.ts).
 */
export function messagesAddress(locale: UiLocale): string {
  let address = addresses.get(locale);
  if (!address) {
    const texts = JSON.stringify(messagesFor(locale));
    const version = createHash('sha256').update(texts).digest('hex').slice(0, 10);
    addresses.set(locale, (address = `/studio/texts/${locale}?v=${version}`));
  }
  return address;
}
