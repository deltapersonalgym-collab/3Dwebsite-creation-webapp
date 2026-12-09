import type { SiteDocument, SiteLang } from '@mirai/site-schema';
import { CATALOG_VERSION } from '../catalog';
import type { FactInput } from '../fact-guard';
import { runDraft, runEdit, type Outcome } from '../pipeline';
import { PROMPT_VERSION } from '../prompts';
import type { InferenceProvider } from '../provider';
import type { AssetInput } from './cases';

/** 評価で比べる生成の手順（同じ課題・同じモデルで P0 と P1 を比べる） */
export interface EvalPipeline {
  id: string;
  /** 記録用：手順・プロンプト・カタログ・設計の知見の版 */
  versions: Record<string, string>;
  draft(a: {
    provider: InferenceProvider;
    facts: FactInput[];
    assets: AssetInput[];
    doc: SiteDocument;
    brief: string;
    contentLocale: SiteLang;
    responseLocale: SiteLang;
    maxTokens: number;
    temperature: number;
  }): Promise<Outcome>;
  edit(a: {
    provider: InferenceProvider;
    facts: FactInput[];
    doc: SiteDocument;
    instruction: string;
    scope: string[] | null;
    allowedPaths: string[] | null;
    responseLocale: SiteLang;
    contentLocale: SiteLang;
    maxTokens: number;
    temperature: number;
  }): Promise<Outcome>;
}

/** P0（監査で合格した手順）：初稿は1回の推論で設計案、部分編集はサイト全体の概要を渡す */
export const P0_PIPELINE: EvalPipeline = {
  id: 'p0',
  versions: { pipeline: 'p0-09b7ee2', prompt: PROMPT_VERSION, catalog: CATALOG_VERSION },
  draft: (a) =>
    runDraft({
      provider: a.provider,
      facts: a.facts,
      doc: a.doc,
      brief: a.brief,
      currentSiteName: a.doc.meta.name,
      contentLocale: a.contentLocale,
      responseLocale: a.responseLocale,
      maxTokens: a.maxTokens,
      temperature: a.temperature,
    }),
  edit: (a) =>
    runEdit({
      provider: a.provider,
      facts: a.facts,
      doc: a.doc,
      instruction: a.instruction,
      scope: a.scope,
      allowedPaths: a.allowedPaths,
      responseLocale: a.responseLocale,
      contentLocale: a.contentLocale,
      maxTokens: a.maxTokens,
      temperature: a.temperature,
    }),
};

export const PIPELINES: Record<string, EvalPipeline> = { p0: P0_PIPELINE };
