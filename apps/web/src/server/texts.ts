import type { UiLocale } from '@/i18n/locales';
import { messagesFor, type Messages } from '@/i18n/messages';
import { createTranslator, type Translate } from '@/i18n/t';
import { hasAi } from './config';

/** The texts of the product as it is here: without AI they do not speak of it */
export const textsFor = (locale: UiLocale): Messages => messagesFor(locale, { ai: hasAi() });

export const translatorFor = (locale: UiLocale): Translate =>
  createTranslator(textsFor(locale), locale);
