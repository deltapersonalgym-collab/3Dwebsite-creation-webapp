import type { SiteDocument, SiteLang } from '@mirai/site-schema';
import { getConfig } from '../../config';
import { CATALOG_VERSION } from '../catalog';
import type { FactInput } from '../fact-guard';
import { runDraft, runEdit, type Outcome } from '../pipeline';
import { PROMPT_VERSION } from '../prompts';
import type { InferenceProvider } from '../provider';
import { DESIGN_CATALOG_VERSION, DESIGN_PROMPT_VERSION } from '../design/outline';
import { runDesignDraft } from '../design/draft';
import { RESTYLE_PROMPT_VERSION, runDesignEdit } from '../design/restyle';
import { BrowserRenderer } from '../p1/browser-reviewer';
import { runDraftP1 } from '../p1/draft';
import { P1_EDIT_PROMPT_VERSION, runEditP1 } from '../p1/edit';
import { GUIDANCE_VERSION } from '../p1/guidance';
import { P1_PROMPT_VERSION } from '../p1/prompts';
import { REVIEW_VERSION, reviewAndRepair } from '../p1/render-review';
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
  /** 使い終わりの片付け（描画の確認のブラウザなど） */
  close?(): Promise<void>;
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
    pipeline: 'p1-2026-12-23.1',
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
      pageConcurrency: getConfig().AI_P1_PAGE_CONCURRENCY,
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

/**
 * P1 ＋描画の確認と修正（AI_RENDER_REVIEW=on と同じ）：P1 の初稿を描いて測れる欠陥を直す。部分修正は P1 と同じ。
 * 確認の段の時間・推論は、その課題の編集できるまでの時間・原価に含める
 */
export function p1WithReview(runtimeDir = 'dist/site-runtime'): EvalPipeline {
  let reviewer: BrowserRenderer | null = null;
  return {
    id: 'p1+review',
    versions: { ...P1_PIPELINE.versions, review: REVIEW_VERSION },
    async draft(a) {
      let p1Trace: unknown;
      const out = await P1_PIPELINE.draft({ ...a, onTrace: (t) => (p1Trace = t) });
      if (out.status !== 'applied') {
        a.onTrace?.(p1Trace);
        return out;
      }
      reviewer ??= new BrowserRenderer(runtimeDir);
      const r = await reviewAndRepair({
        before: a.doc,
        outcome: out,
        reviewer,
        opts: {
          provider: a.provider,
          facts: a.facts,
          doc: a.doc,
          maxTokens: a.maxTokens,
          temperature: a.temperature,
        },
        lang: a.contentLocale,
        responseLocale: a.responseLocale,
        // 確認の段の期限も、ワーカーと同じ設定（AI_RENDER_REVIEW_MS）で測る（P1-C-003）
        budget: { timeMs: getConfig().AI_RENDER_REVIEW_MS },
      });
      // 確認の前の候補（操作）も残す：同じ初稿で確認あり・なしを採点で比べるため（scripts/ai-review-compare.ts）
      a.onTrace?.({ ...(p1Trace as object), review: r.trace, candidateOps: out.ops });
      return r.outcome;
    },
    edit: (a) => P1_PIPELINE.edit(a),
    async close() {
      await reviewer?.close();
      reviewer = null;
    },
  };
}

/**
 * 製品の既定の初稿（AI_DRAFT=design、T-183）：見た目と構成 → 文章 → 規則で組み立て。部分修正は edits の手順のまま。
 * P0・P1 の初稿（AI_DRAFT=pipeline）と、同じ課題・同じモデルで比べる
 */
const withDesign = (id: string, edits: EvalPipeline): EvalPipeline => ({
  id,
  versions: {
    ...edits.versions,
    pipeline: `design-2027-01-01.3+${edits.versions.pipeline}`,
    design: DESIGN_PROMPT_VERSION,
    restyle: RESTYLE_PROMPT_VERSION,
    designCatalog: DESIGN_CATALOG_VERSION,
  },
  draft: (a) =>
    runDesignDraft({
      provider: a.provider,
      facts: a.facts,
      doc: a.doc,
      brief: a.brief,
      currentSiteName: a.doc.meta.name,
      contentLocale: a.contentLocale,
      responseLocale: a.responseLocale,
      maxTokens: a.maxTokens,
      temperature: a.temperature,
      pageConcurrency: getConfig().AI_P1_PAGE_CONCURRENCY,
    }),
  edit: (a) =>
    runDesignEdit(
      {
        provider: a.provider,
        facts: a.facts,
        doc: a.doc,
        instruction: a.instruction,
        scope: a.scope,
        allowedPaths: a.allowedPaths,
        contentLocale: a.contentLocale,
        responseLocale: a.responseLocale,
        maxTokens: a.maxTokens,
        temperature: a.temperature,
      },
      (o) => edits.edit({ ...a, ...o }),
    ),
});

export const PIPELINES: Record<string, EvalPipeline> = {
  design: withDesign('design', P0_PIPELINE),
  'design+p1': withDesign('design+p1', P1_PIPELINE),
  p0: P0_PIPELINE,
  p1: P1_PIPELINE,
  'p1+review': p1WithReview(),
};
