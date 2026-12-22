import 'server-only';
import { createHash } from 'node:crypto';
import { DEMO_TEXTS } from '@/app/app/[orgSlug]/sites/[siteId]/studio/demo/texts';
import type { UiLocale } from '@/i18n/locales';
import { messagesFor } from '@/i18n/messages';

/** The texts of the studio on the front page, as JSON. */
export function studioTexts(locale: UiLocale): string {
  const all = messagesFor(locale);
  return JSON.stringify(Object.fromEntries(DEMO_TEXTS.map((name) => [name, all[name]])));
}

const addresses = new Map<UiLocale, string>();

/**
 * Where they can be fetched. The page asks for them only in windows in which the studio opens. The
 * address changes with the texts, so browsers can keep them (app/studio/texts/[locale]/route.ts).
 */
export function studioTextsAddress(locale: UiLocale): string {
  let address = addresses.get(locale);
  if (!address) {
    const version = createHash('sha256').update(studioTexts(locale)).digest('hex').slice(0, 10);
    addresses.set(locale, (address = `/studio/texts/${locale}?v=${version}`));
  }
  return address;
}
