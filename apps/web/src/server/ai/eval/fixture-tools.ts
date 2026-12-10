import {
  sourceHash,
  translatableFields,
  validateDocument,
  type Scene,
  type SiteDocument,
  type SiteLang,
  type TranslationEntry,
} from '@mirai/site-schema';

/** 固定のサイトを作る道具（開発用・保留の固定のサイトで共有する） */

export type Dict = Record<string, Partial<Record<SiteLang, string>>>;

/** 原文の文字列ごとの訳（と、キーごとの上書き）から translations を作る。訳のない項目は訳なし（原文のまま表示） */
export function withTranslations(
  doc: SiteDocument,
  langs: SiteLang[],
  dict: Dict,
  overrides: Record<string, Partial<Record<SiteLang, string>>> = {},
): SiteDocument {
  const translations: NonNullable<SiteDocument['translations']> = {};
  for (const lang of langs) {
    const entries: Record<string, TranslationEntry> = {};
    for (const f of translatableFields(doc)) {
      if (typeof f.value !== 'string') continue;
      const v = overrides[f.key]?.[lang] ?? dict[f.value]?.[lang];
      if (v !== undefined) entries[f.key] = { v, s: 'approved', h: sourceHash(f.value) };
    }
    translations[lang] = entries;
  }
  const out: SiteDocument = {
    ...doc,
    meta: { ...doc.meta, languages: langs.map((lang) => ({ lang, publish: true })) },
    translations,
  };
  const v = validateDocument(out);
  if (!v.ok) throw new Error(`固定のサイトが不正: ${v.issues[0]?.message}`);
  return out;
}

/** 3D 演出の段階・注目点の ID を固定にする */
export function fixedScene(
  scene: Scene,
  id: string,
  stepIds: string[] = [],
  hotspotIds: string[] = [],
) {
  return {
    ...scene,
    id,
    ...(scene.steps ? { steps: scene.steps.map((s, i) => ({ ...s, id: stepIds[i]! })) } : {}),
    ...(scene.hotspots
      ? { hotspots: scene.hotspots.map((h, i) => ({ ...h, id: hotspotIds[i]! })) }
      : {}),
  };
}
