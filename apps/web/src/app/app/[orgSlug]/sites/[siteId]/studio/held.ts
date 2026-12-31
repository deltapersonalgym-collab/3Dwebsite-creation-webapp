import {
  applyOps,
  siteLangs,
  sourceHash,
  translatableFields,
  type EditOp,
  type SiteLang,
  type TranslationEntry,
  type TranslationState,
} from '@mirai/site-schema';
import type { EditorStore } from './store';

/** The place of a translation: a text belongs to the language it was typed for. */
export const placeOf = (lang: SiteLang, key: string) => `${lang}#${key}`;

export const textOf = (v: unknown) =>
  Array.isArray(v) ? v.join('\n') : typeof v === 'string' ? v : '';

/**
 * Takes what somebody types as the translation of a text. It saves itself, and it means what it means
 * on the canvas: a person wrote it, so it counts as approved, and without a letter the text is left
 * out in this language. Typed back to what stood there `before`, nothing has changed.
 *
 * The document does not take a text that is too long. That one is held back until it fits, with the
 * reason. Meanwhile the translation is the one from before: half a sentence would be none.
 */
export function typeTranslation(
  store: EditorStore,
  lang: SiteLang,
  { key, kind, source }: TranslationState,
  text: string,
  before: TranslationEntry | undefined,
  summary?: string,
): void {
  const place = placeOf(lang, key);
  const v =
    kind === 'list'
      ? text
          .split('\n')
          .map((x) => x.trim())
          .filter(Boolean)
      : text.trim();
  const same = textOf(v) === textOf(before?.v);
  const write = (entry: TranslationEntry | undefined): EditOp[] => [
    { op: 'set_translations', lang, entries: { [key]: entry ?? null } },
  ];
  const ops = write(same ? before : { v, s: 'approved', h: sourceHash(source) });
  store.held.delete(place);
  if (store.type(place, ops, summary)) return;
  store.type(place, write(before), summary);
  if (!v.length) return;
  try {
    applyOps(store.latest(place), ops);
  } catch (error) {
    store.held.set(place, { text, error });
  }
}

/** The translations that are held back. One whose text or language is gone has nowhere to go. */
export function heldBack(store: EditorStore): { lang: SiteLang; key: string }[] {
  if (!store.held.size) return [];
  const { doc } = store.get();
  const keys = new Set(translatableFields(doc).map((f) => f.key));
  const langs = siteLangs(doc);
  return [...store.held.keys()]
    .map((place) => {
      const [lang, key] = place.split('#') as [SiteLang, string];
      return { lang, key };
    })
    .filter((x) => langs.includes(x.lang) && keys.has(x.key));
}

/** How much would be lost if the studio were closed now. */
export const unsaved = (store: EditorStore) => store.waiting + heldBack(store).length;
