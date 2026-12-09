import type { SiteDocument, SiteLang } from '@mirai/site-schema';
import { CATALOG_VERSION } from '../catalog';
import type { FactInput } from '../fact-guard';
import { runDraft, runEdit, type Outcome } from '../pipeline';
import { PROMPT_VERSION } from '../prompts';
import type { InferenceProvider } from '../provider';
import { runDraftP1 } from '../p1/draft';
import { P1_EDIT_PROMPT_VERSION, runEditP1 } from '../p1/edit';
import { GUIDANCE_VERSION } from '../p1/guidance';
import { P1_PROMPT_VERSION } from '../p1/prompts';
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
    /** 記録用（P1：計画・骨組み） */
    onTrace?: (t: unknown) => void;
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

/** P1：構造化した計画 → 骨組み（決定的）→ ページごとの文章。部分修正は対象だけの文脈と使える操作の一覧 */
export const P1_PIPELINE: EvalPipeline = {
  id: 'p1',
  versions: {
    pipeline: 'p1-2026-12-09.1',
    prompt: P1_PROMPT_VERSION,
    editPrompt: P1_EDIT_PROMPT_VERSION,
    guidance: GUIDANCE_VERSION,
    catalog: CATALOG_VERSION,
  },
  draft: (a) =>
    runDraftP1({
      provider: a.provider,
      facts: a.facts,
      doc: a.doc,
      brief: a.brief,
      currentSiteName: a.doc.meta.name,
      contentLocale: a.contentLocale,
      responseLocale: a.responseLocale,
      assets: a.assets.map((x) => ({
        kind: x.kind,
        name: x.name,
        rightsConfirmed: x.rights === 'confirmed',
      })),
      maxTokens: a.maxTokens,
      temperature: a.temperature,
      onTrace: a.onTrace,
    }),
  edit: (a) =>
    runEditP1({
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

export const PIPELINES: Record<string, EvalPipeline> = { p0: P0_PIPELINE, p1: P1_PIPELINE };
