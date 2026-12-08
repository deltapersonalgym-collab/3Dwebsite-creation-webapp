import {
  applyOps,
  checkTranslationWrite,
  defaultLang,
  localizeDocument,
  readKey,
  sourceHash,
  translationEntriesFromEdit,
  type EditOp,
  type SiteDocument,
  type SiteLang,
  type TranslationEntry,
} from '@mirai/site-schema';

export type RouteResult =
  | { kind: 'base'; ops: EditOp[] }
  | { kind: 'translation'; ops: EditOp[] }
  | { kind: 'mixed' }
  | { kind: 'invalid'; message: string };

function leaves(obj: Record<string, unknown>, prefix = ''): { path: string; value: unknown }[] {
  const out: { path: string; value: unknown }[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v))
      out.push(...leaves(v as Record<string, unknown>, p));
    else out.push({ path: p, value: v });
  }
  return out;
}

/**
 * 翻訳版で行った編集の行き先を決める。
 * - 文字だけの変更 → その言語の訳（set_translations。人が書いたので確認済み）
 * - 構造（並び・追加・削除・端末別・リンク先）の変更 → 原文の文書（全言語に共通）
 * - 3Dの設定を「この言語のみ」で変えたとき → その言語の上書き（scene:<pageId>.<設定>）
 */
export function routeEdit(
  doc: SiteDocument,
  lang: SiteLang,
  ops: EditOp[],
  sceneScope: 'all' | 'lang' = 'all',
): RouteResult {
  if (lang === defaultLang(doc)) return { kind: 'base', ops };
  if (sceneScope === 'lang' && ops.every((o) => o.op === 'update_scene')) {
    const entries: Record<string, TranslationEntry> = {};
    for (const o of ops) {
      if (o.op !== 'update_scene') continue;
      if (o.unset?.length) return { kind: 'invalid', message: 'unset' };
      for (const l of leaves(o.changes)) {
        if (Array.isArray(l.value) || (l.value !== null && typeof l.value === 'object'))
          return { kind: 'invalid', message: l.path };
        if (
          typeof l.value !== 'string' &&
          typeof l.value !== 'number' &&
          typeof l.value !== 'boolean'
        )
          return { kind: 'invalid', message: l.path };
        const key = `scene:${o.pageId}.${l.path}`;
        // 言語ごとに変えてよいのは照明・カメラ・動き・背景の色だけ（型・素材・配置は全言語共通）
        if (checkTranslationWrite(doc, lang, key, l.value))
          return { kind: 'invalid', message: l.path };
        entries[key] = { v: l.value, s: 'approved', h: sourceHash(readKey(doc, key)) };
      }
    }
    return { kind: 'translation', ops: [{ op: 'set_translations', lang, entries }] };
  }
  const before = localizeDocument(doc, lang);
  let after: SiteDocument;
  try {
    after = applyOps(before, ops).document;
  } catch (e) {
    return { kind: 'invalid', message: e instanceof Error ? e.message : String(e) };
  }
  const { entries, outside } = translationEntriesFromEdit(doc, lang, before, after, 'approved');
  const hasText = Object.keys(entries).length > 0;
  if (hasText && outside.length) return { kind: 'mixed' };
  if (hasText) return { kind: 'translation', ops: [{ op: 'set_translations', lang, entries }] };
  return { kind: 'base', ops };
}
