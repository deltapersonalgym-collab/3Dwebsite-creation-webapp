import { interpolate, type Params } from './format';
import type { UiLocale } from './locales';
import type { Messages } from './messages';

type Leaves<T, P extends string = ''> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];
/** 文言のキー（例 "studio.save.saved"）。日本語の辞書が基準で、英語・韓国語の辞書は同じ形を型で強制する */
export type MessageKey = Leaves<Messages>;
export type Translate = (key: MessageKey, params?: Params) => string;

export function lookup(messages: Messages, key: string): string | undefined {
  let cur: unknown = messages;
  for (const part of key.split('.')) {
    if (typeof cur !== 'object' || cur === null) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return typeof cur === 'string' ? cur : undefined;
}

export function createTranslator(messages: Messages, locale: UiLocale): Translate {
  return (key, params) => {
    const template = lookup(messages, key);
    // キーの欠落は型で防ぐ。実行時に起きたらキーを出して気づけるようにする
    if (template === undefined) return key;
    return interpolate(template, params, locale);
  };
}
