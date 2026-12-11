import {
  applyOps,
  defaultLang,
  diffDocuments,
  localizeDocument,
  translationEntriesFromEdit,
  type EditOp,
  type SiteDocument,
  type SiteLang,
} from '@mirai/site-schema';
import type { Outcome } from './pipeline';

/**
 * 翻訳版の編集（既定の言語と違う言語の文章の編集）。訳を当てた文書で推論し、結果を訳（set_translations）に直す
 * （原文・3D・構造は変えない）。生成ジョブ（services/ai.ts）と評価（eval）が同じ手順を使う。
 */
export function translatingLang(
  kind: string,
  contentLocale: SiteLang | null | undefined,
  doc: SiteDocument,
): SiteLang | null {
  return kind === 'edit' && !!contentLocale && contentLocale !== defaultLang(doc)
    ? contentLocale
    : null;
}

/** 推論に渡す文書（翻訳版の編集なら訳を当てた文書） */
export function workDocument(doc: SiteDocument, translating: SiteLang | null): SiteDocument {
  return translating ? localizeDocument(doc, translating) : doc;
}

export type LocalizedResult =
  | { kind: 'ok'; outcome: Extract<Outcome, { status: 'applied' }> }
  /** 訳の変更がない（文章が変わらなかった） */
  | { kind: 'no_change' }
  /** 文字以外（構造・3D・リンク先）を変えようとした */
  | { kind: 'out_of_scope' };

/**
 * 訳を当てた文書の編集の結果を、原文の文書への訳の書き込み（set_translations）に直す。
 * status：AI の訳は、人が変更前後を見て適用する提案（propose）だけを確認済み（approved）にする。
 */
export function toTranslationOutcome(
  doc: SiteDocument,
  lang: SiteLang,
  workDoc: SiteDocument,
  outcome: Extract<Outcome, { status: 'applied' }>,
  status: 'approved' | 'draft',
): LocalizedResult {
  const { entries, outside } = translationEntriesFromEdit(
    doc,
    lang,
    workDoc,
    outcome.document,
    status,
  );
  if (!outside.length && Object.keys(entries).length === 0) return { kind: 'no_change' };
  if (outside.length) return { kind: 'out_of_scope' };
  const ops: EditOp[] = [{ op: 'set_translations', lang, entries }];
  const after = applyOps(doc, ops).document;
  return {
    kind: 'ok',
    outcome: { ...outcome, ops, document: after, changes: diffDocuments(doc, after) },
  };
}
