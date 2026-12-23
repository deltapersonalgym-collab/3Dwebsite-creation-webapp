import { createHash } from 'node:crypto';
import { createStarterDocument, migrateDocument, type SiteDocument } from '@mirai/site-schema';
import type { Pricing } from '../budget';
import { toTranslationOutcome, translatingLang, workDocument } from '../localized-edit';
import type { Outcome } from '../pipeline';
import { AiError, type InferenceProvider } from '../provider';
import type { DraftCase, EditCase } from './cases';
import { FIXTURES } from './fixtures-i18n';
import { EvalMeter, FaultInjector, type CallRecord } from './meter';
import type { EvalPipeline } from './pipelines';
import {
  correctionsNeeded,
  passed,
  RUBRIC_VERSION,
  scoreDraft,
  scoreEdit,
  type Check,
  type RunResult,
} from './rubric';

/** 結果の種類：模擬・手元の実モデル・推論サービスの実モデル（混ぜて比べない） */
export type ResultLabel = 'simulated' | 'local-real-model' | 'hosted-real-model';

export interface SuiteOptions {
  provider: InferenceProvider;
  label: ResultLabel;
  pipeline: EvalPipeline;
  drafts: DraftCase[];
  edits: EditCase[];
  /** eligibleForR03 が false の集合（開発用・退役した保留）は、評価表に「R03 の判定に使えない」と書く */
  dataset: { name: string; version: string; hash: string; eligibleForR03?: boolean; note?: string };
  pricing: Pricing;
  maxTokens: number;
  temperature: number;
  settings?: Record<string, unknown>;
  codeSha?: string;
  repeat?: number;
  only?: string[];
  /** 初稿・編集の結果の文書を受け取る（描画・保存に使う） */
  onDocument?: (
    r: CaseResult,
    before: SiteDocument,
    after: SiteDocument | null,
    /** 記録用（P1：計画・骨組み） */
    trace?: unknown,
  ) => void | Promise<void>;
  onResult?: (r: CaseResult) => void;
}

export interface CaseResult {
  id: string;
  kind: 'draft' | 'edit';
  split: string;
  lang: string;
  family?: string | null;
  tags: string[];
  attempt: number;
  pass: boolean;
  checks: Check[];
  /** 人が直す必要のある箇所の数の目安 */
  corrections: number;
  status: Outcome['status'] | 'error';
  errorCode?: string;
  /** 失敗の説明（AiError の文と詳細の先頭。実モデルの失敗の原因を調べるため。依頼文・事業情報は含まない） */
  errorMessage?: string;
  errorDetails?: string;
  /** 推論ごとの記録（段の名前・利用量・時間・終わり方。失敗の段を特定するため） */
  callLog: {
    schemaName: string;
    ok: boolean;
    inputTokens: number;
    outputTokens: number;
    latencyMs: number;
    finishReason?: string | null;
    errorCode?: string;
  }[];
  /** 依頼から検証済みの結果（または失敗）までの時間 */
  editReadyMs: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costMicroYen: number;
  /** 利用量を確かめられず最悪の見込みで数えた推論の数 */
  unconfirmedCalls: number;
  notes: string[];
  summary?: string;
}

export interface SuiteSummary {
  manifest: Record<string, unknown>;
  results: CaseResult[];
  draft: Rate;
  edit: Rate;
  byLang: Record<string, Rate>;
  byFamily: Record<string, Rate>;
  byTag: Record<string, Rate>;
  dimensions: Record<string, Rate>;
  corrupted: number;
  unrelated: number;
  localeLeaks: number;
  latency: { p50: number; p95: number; max: number; successP50: number; successP95: number };
  draftLatency: { p50: number; p95: number };
  editLatency: { p50: number; p95: number };
  cost: {
    totalYen: number;
    perSuccessYen: number | null;
    perDraftSuccessYen: number | null;
    perEditSuccessYen: number | null;
  };
  tokens: { input: number; output: number; perDraftInput: number; perEditInput: number };
  corrections: { total: number; mean: number };
  criteria: { name: string; ok: boolean; detail: string }[];
}

interface Rate {
  pass: number;
  total: number;
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)]!;
}

/**
 * 課題の集合のハッシュ（凍結の確かめに使う。採点の規則の版を含める）。rubric を渡すと、その版の名前で計算する
 * （前の版の凍結の記録と、課題が同じことを確かめる）
 */
export function datasetHash(
  drafts: DraftCase[],
  edits: EditCase[],
  rubric: string = RUBRIC_VERSION,
): string {
  return createHash('sha256').update(JSON.stringify({ rubric, drafts, edits })).digest('hex');
}

async function runOne(
  fn: (p: InferenceProvider) => Promise<Outcome>,
  provider: InferenceProvider,
  faults: DraftCase['faults'],
  pricing: Pricing,
) {
  const meter = new EvalMeter(
    faults?.length ? new FaultInjector(provider, faults) : provider,
    pricing,
  );
  const t0 = performance.now();
  let r: RunResult;
  let details: unknown;
  try {
    r = { kind: 'outcome', outcome: await fn(meter) };
  } catch (e) {
    r = {
      kind: 'error',
      code: e instanceof AiError ? e.code : 'exception',
      message: e instanceof Error ? e.message : String(e),
    };
    if (e instanceof AiError) details = e.details;
  }
  return { r, details, ms: Math.round(performance.now() - t0), calls: meter.calls };
}

function tally(calls: CallRecord[]) {
  return {
    calls: calls.length,
    inputTokens: calls.reduce((n, c) => n + c.inputTokens, 0),
    outputTokens: calls.reduce((n, c) => n + c.outputTokens, 0),
    costMicroYen: calls.reduce((n, c) => n + c.costMicroYen, 0),
    unconfirmedCalls: calls.filter((c) => !c.confirmed && !c.notDispatched).length,
  };
}

function finish(
  head: Omit<
    CaseResult,
    | 'pass'
    | 'corrections'
    | 'status'
    | 'editReadyMs'
    | 'calls'
    | 'inputTokens'
    | 'outputTokens'
    | 'costMicroYen'
    | 'unconfirmedCalls'
    | 'notes'
    | 'checks'
    | 'callLog'
  >,
  checks: Check[],
  run: Awaited<ReturnType<typeof runOne>>,
): CaseResult {
  const o = run.r.kind === 'outcome' ? run.r.outcome : null;
  return {
    ...head,
    checks,
    pass: passed(checks),
    corrections: correctionsNeeded(checks),
    status: o?.status ?? 'error',
    ...(run.r.kind === 'error'
      ? {
          errorCode: run.r.code,
          errorMessage: run.r.message.slice(0, 300),
          ...(run.details !== undefined
            ? { errorDetails: JSON.stringify(run.details).slice(0, 600) }
            : {}),
        }
      : {}),
    editReadyMs: run.ms,
    ...tally(run.calls),
    callLog: run.calls.map((c) => ({
      schemaName: c.schemaName,
      ok: c.ok,
      inputTokens: c.inputTokens,
      outputTokens: c.outputTokens,
      latencyMs: c.latencyMs,
      ...(c.finishReason !== undefined ? { finishReason: c.finishReason } : {}),
      ...(c.errorCode ? { errorCode: c.errorCode } : {}),
    })),
    notes: o?.status === 'applied' ? o.notes : [],
    ...(o?.status === 'applied' ? { summary: o.summary } : {}),
  };
}

export async function runSuite(o: SuiteOptions): Promise<SuiteSummary> {
  const startedAt = new Date().toISOString();
  const pick = <T extends { id: string }>(xs: T[]) =>
    o.only?.length ? xs.filter((x) => o.only!.includes(x.id)) : xs;
  const results: CaseResult[] = [];
  const repeat = Math.max(1, o.repeat ?? 1);
  for (let attempt = 1; attempt <= repeat; attempt++) {
    for (const c of pick(o.drafts)) {
      const base = createStarterDocument({ name: 'New site', lang: c.lang });
      const snapshot = JSON.stringify(base);
      let trace: unknown;
      const run = await runOne(
        (provider) =>
          o.pipeline.draft({
            provider,
            facts: c.facts,
            assets: c.assets,
            doc: base,
            brief: c.brief,
            contentLocale: c.lang,
            responseLocale: c.responseLocale,
            maxTokens: o.maxTokens,
            temperature: o.temperature,
            onTrace: (t) => (trace = t),
          }),
        o.provider,
        c.faults,
        o.pricing,
      );
      const checks = scoreDraft(c, base, snapshot, run.r);
      const res = finish(
        {
          id: c.id,
          kind: 'draft',
          split: c.split,
          lang: c.lang,
          family: c.family,
          tags: c.tags,
          attempt,
        },
        checks,
        run,
      );
      results.push(res);
      await o.onDocument?.(
        res,
        base,
        run.r.kind === 'outcome' && run.r.outcome.status === 'applied'
          ? run.r.outcome.document
          : null,
        trace,
      );
      o.onResult?.(res);
    }
    for (const c of pick(o.edits)) {
      const fx = FIXTURES[c.fixture];
      // 生成ジョブと同じく、保存された文書を移行・検証した形（設計スキーマの項目の順）で渡す
      const base = migrateDocument(fx.doc()).document;
      const facts = fx.facts();
      const snapshot = JSON.stringify(base);
      const translating = translatingLang('edit', c.contentLocale, base);
      const work = workDocument(base, translating);
      const run = await runOne(
        async (provider) => {
          const out = await o.pipeline.edit({
            provider,
            facts,
            doc: work,
            instruction: c.instruction,
            scope: c.scope,
            allowedPaths: c.allowedPaths ?? null,
            responseLocale: c.responseLocale,
            contentLocale: c.contentLocale,
            maxTokens: o.maxTokens,
            temperature: o.temperature,
          });
          if (!translating || out.status !== 'applied') return out;
          // 生成ジョブと同じ：翻訳版の編集の結果を訳の書き込みに直す
          const l = toTranslationOutcome(
            base,
            translating,
            work,
            out,
            c.mode === 'propose' ? 'approved' : 'draft',
          );
          if (l.kind === 'ok') return l.outcome;
          if (l.kind === 'no_change')
            return { status: 'refused', reason: '訳の変更がありません', totals: out.totals };
          throw new AiError('ai_out_of_scope', '翻訳版では文章だけを変えられます', false);
        },
        o.provider,
        c.faults,
        o.pricing,
      );
      const checks = scoreEdit(c, base, snapshot, run.r, facts);
      const res = finish(
        { id: c.id, kind: 'edit', split: c.split, lang: c.contentLocale, tags: c.tags, attempt },
        checks,
        run,
      );
      results.push(res);
      await o.onDocument?.(
        res,
        base,
        run.r.kind === 'outcome' && run.r.outcome.status === 'applied'
          ? run.r.outcome.document
          : null,
      );
      o.onResult?.(res);
    }
  }
  return summarize(o, results, startedAt);
}

function rate(xs: CaseResult[]): Rate {
  return { pass: xs.filter((x) => x.pass).length, total: xs.length };
}

function groupRate(xs: CaseResult[], key: (r: CaseResult) => string[]): Record<string, Rate> {
  const out: Record<string, Rate> = {};
  for (const r of xs)
    for (const k of key(r)) {
      const g = (out[k] ??= { pass: 0, total: 0 });
      g.total += 1;
      if (r.pass) g.pass += 1;
    }
  return out;
}

function summarize(o: SuiteOptions, results: CaseResult[], startedAt: string): SuiteSummary {
  const drafts = results.filter((r) => r.kind === 'draft');
  const edits = results.filter((r) => r.kind === 'edit');
  const dims: Record<string, Rate> = {};
  for (const r of results)
    for (const c of r.checks) {
      const d = (dims[c.dimension] ??= { pass: 0, total: 0 });
      d.total += 1;
      if (c.ok) d.pass += 1;
    }
  const failedDim = (d: string) =>
    results.reduce((n, r) => n + r.checks.filter((c) => c.dimension === d && !c.ok).length, 0);
  const lat = (xs: CaseResult[]) => xs.map((r) => r.editReadyMs);
  const ok = results.filter((r) => r.pass);
  const totalMicro = results.reduce((n, r) => n + r.costMicroYen, 0);
  const per = (xs: CaseResult[]) => {
    const s = xs.filter((r) => r.pass).length;
    return s ? xs.reduce((n, r) => n + r.costMicroYen, 0) / s / 1_000_000 : null;
  };
  const avg = (xs: number[]) =>
    xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0;
  const draft = rate(drafts);
  const edit = rate(edits);
  const ratio = (x: Rate) => (x.total ? x.pass / x.total : 0);
  const corrupted = failedDim('integrity');
  const unrelated = failedDim('target_only');
  const localeLeaks = failedDim('locale_isolation');
  const corrections = results.reduce((n, r) => n + r.corrections, 0);
  return {
    manifest: {
      startedAt,
      codeSha: o.codeSha ?? null,
      dataset: o.dataset,
      rubric: RUBRIC_VERSION,
      pipeline: { id: o.pipeline.id, ...o.pipeline.versions },
      model: {
        driver: o.provider.driver,
        model: o.provider.model,
        revision: o.provider.revision,
        simulated: o.provider.simulated,
      },
      label: o.label,
      settings: { maxTokens: o.maxTokens, temperature: o.temperature, ...o.settings },
      pricing: o.pricing,
      repeat: o.repeat ?? 1,
      only: o.only ?? null,
      host: { node: process.version, platform: process.platform },
    },
    results,
    draft,
    edit,
    byLang: groupRate(results, (r) => [`${r.kind}:${r.lang}`]),
    byFamily: groupRate(drafts, (r) => [r.family ?? 'none']),
    byTag: groupRate(results, (r) => r.tags.map((t) => `${r.kind}:${t}`)),
    dimensions: dims,
    corrupted,
    unrelated,
    localeLeaks,
    latency: {
      p50: percentile(lat(results), 50),
      p95: percentile(lat(results), 95),
      max: Math.max(0, ...lat(results)),
      successP50: percentile(lat(ok), 50),
      successP95: percentile(lat(ok), 95),
    },
    draftLatency: { p50: percentile(lat(drafts), 50), p95: percentile(lat(drafts), 95) },
    editLatency: { p50: percentile(lat(edits), 50), p95: percentile(lat(edits), 95) },
    cost: {
      totalYen: totalMicro / 1_000_000,
      perSuccessYen: ok.length ? totalMicro / ok.length / 1_000_000 : null,
      perDraftSuccessYen: per(drafts),
      perEditSuccessYen: per(edits),
    },
    tokens: {
      input: results.reduce((n, r) => n + r.inputTokens, 0),
      output: results.reduce((n, r) => n + r.outputTokens, 0),
      perDraftInput: avg(drafts.map((r) => r.inputTokens)),
      perEditInput: avg(edits.map((r) => r.inputTokens)),
    },
    corrections: { total: corrections, mean: results.length ? corrections / results.length : 0 },
    criteria: [
      {
        name: '初稿の指示達成 90% 以上',
        ok: draft.total > 0 && ratio(draft) >= 0.9,
        detail: `${draft.pass}/${draft.total}`,
      },
      {
        name: '部分編集の指示達成 90% 以上',
        ok: edit.total > 0 && ratio(edit) >= 0.9,
        detail: `${edit.pass}/${edit.total}`,
      },
      { name: '保存済み設計の破損 0 件', ok: corrupted === 0, detail: `${corrupted} 件` },
      { name: '部分編集での無関係な変更 0 件', ok: unrelated === 0, detail: `${unrelated} 件` },
      { name: '言語の分離の違反 0 件', ok: localeLeaks === 0, detail: `${localeLeaks} 件` },
    ],
  };
}

const yen = (v: number | null) =>
  v === null ? '—' : `${v.toLocaleString('ja-JP', { maximumFractionDigits: 4 })}円`;
const cell = (s: string) => s.replace(/\|/g, '｜').replace(/\n/g, ' ');
const pct = (r: { pass: number; total: number }) =>
  r.total ? `${r.pass}/${r.total}（${Math.round((r.pass / r.total) * 100)}%）` : '—';

const LABEL_TEXT: Record<ResultLabel, string> = {
  simulated:
    '> **模擬推論の結果です。** 規則で応答する開発用の模擬AIで、手順・採点・失敗の扱いを確かめたもの。実モデルの品質・待ち時間・費用ではありません（R03 の品質の証跡にしない）。',
  'local-real-model':
    '> **手元の実モデルの結果です。** この環境の CPU で動かした小さなオープンウェイトのモデルで、同じモデルでの手順の比較（P0 と P1）に使う。待ち時間は CPU の速さで決まり、製品の待ち時間・品質の見込みではありません。',
  'hosted-real-model': '> **推論サービスの実モデルの結果です。**',
};

export function formatSuiteReport(s: SuiteSummary): string {
  const m = s.manifest as {
    startedAt: string;
    codeSha: string | null;
    dataset: {
      name: string;
      version: string;
      hash: string;
      eligibleForR03?: boolean;
      note?: string;
    };
    rubric: string;
    pipeline: Record<string, string>;
    model: { driver: string; model: string; revision: string | null; simulated: boolean };
    label: ResultLabel;
    settings: Record<string, unknown>;
    pricing: Pricing;
  };
  const lines: string[] = [];
  lines.push(`# AI評価表（${m.dataset.name}／${m.pipeline.id}）`, '', LABEL_TEXT[m.label], '');
  if (m.dataset.eligibleForR03 === false)
    lines.push(
      `> **R03 の判定に使えない課題の集合です**（${m.dataset.version}）。${m.dataset.note ?? ''}`,
      '',
    );
  lines.push(
    '| 項目 | 値 |',
    '|---|---|',
    `| 実行日時 | ${m.startedAt} |`,
    `| コード | ${m.codeSha ?? '—'} |`,
    `| 課題 | ${m.dataset.name} ${m.dataset.version}（sha256 ${m.dataset.hash.slice(0, 16)}…）／採点 ${m.rubric} |`,
    `| 手順 | ${Object.entries(m.pipeline)
      .map(([k, v]) => `${k}=${v}`)
      .join('、')} |`,
    `| 推論 | ${m.model.driver} / ${m.model.model}${m.model.revision ? ` @ ${m.model.revision}` : ''}（${m.label}） |`,
    `| 設定 | ${cell(JSON.stringify(m.settings))} |`,
    `| 単価（100万トークン） | 入力 ${m.pricing.inputYenPerMTok}円 ／ 出力 ${m.pricing.outputYenPerMTok}円 |`,
    `| 初稿 ／ 部分編集 | ${pct(s.draft)} ／ ${pct(s.edit)} |`,
    `| 破損 ／ 無関係な変更 ／ 言語の分離の違反 | ${s.corrupted} ／ ${s.unrelated} ／ ${s.localeLeaks} |`,
    `| 編集できるまでの時間 p50 ／ p95（全件） | ${s.latency.p50}ms ／ ${s.latency.p95}ms |`,
    `| 初稿 p50 ／ p95 ・ 部分編集 p50 ／ p95 | ${s.draftLatency.p50} ／ ${s.draftLatency.p95}ms ・ ${s.editLatency.p50} ／ ${s.editLatency.p95}ms |`,
    `| 費用 合計 ／ 成功1件当たり（失敗・再依頼を含む） | ${yen(s.cost.totalYen)} ／ ${yen(s.cost.perSuccessYen)} |`,
    `| 成功1件当たり 初稿 ／ 部分編集 | ${yen(s.cost.perDraftSuccessYen)} ／ ${yen(s.cost.perEditSuccessYen)} |`,
    `| 入力トークン（1件の平均） 初稿 ／ 部分編集 | ${s.tokens.perDraftInput} ／ ${s.tokens.perEditInput} |`,
    `| 人が直す箇所の目安 合計 ／ 1件平均 | ${s.corrections.total} ／ ${s.corrections.mean.toFixed(2)} |`,
  );
  lines.push(
    '',
    m.dataset.eligibleForR03 === false
      ? '## 判定（R03 の初期基準。参考：この集合は R03 の判定に使えない）'
      : '## 判定（R03 の初期基準）',
    '',
    '| 基準 | 結果 | 値 |',
    '|---|---|---|',
  );
  for (const c of s.criteria) lines.push(`| ${c.name} | ${c.ok ? '達成' : '未達'} | ${c.detail} |`);
  lines.push('', '## 観点ごと', '', '| 観点 | 合格 |', '|---|---|');
  for (const [k, v] of Object.entries(s.dimensions)) lines.push(`| ${k} | ${pct(v)} |`);
  lines.push('', '## 言語ごと・系統ごと', '', '| 区分 | 合格 |', '|---|---|');
  for (const [k, v] of Object.entries(s.byLang)) lines.push(`| ${k} | ${pct(v)} |`);
  for (const [k, v] of Object.entries(s.byFamily)) lines.push(`| draft:${k} | ${pct(v)} |`);
  lines.push('', '## 条件ごと（タグ）', '', '| タグ | 合格 |', '|---|---|');
  for (const [k, v] of Object.entries(s.byTag).sort()) lines.push(`| ${k} | ${pct(v)} |`);
  lines.push(
    '',
    '## 課題ごと',
    '',
    '| ID | 回 | 種類 | 言語 | 判定 | 状態 | 時間 | 呼出 | 入力/出力 | 費用 | 直す箇所 | 理由 |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
  );
  for (const r of s.results)
    lines.push(
      `| ${r.id} | ${r.attempt} | ${r.kind} | ${r.lang} | ${r.pass ? '合格' : '不合格'} | ${r.status}${r.errorCode ? `（${r.errorCode}）` : ''} | ${r.editReadyMs}ms | ${r.calls}${r.unconfirmedCalls ? `（未確認 ${r.unconfirmedCalls}）` : ''} | ${r.inputTokens}/${r.outputTokens} | ${yen(r.costMicroYen / 1_000_000)} | ${r.corrections} | ${cell(
        r.checks
          .filter((c) => !c.ok)
          .map((c) => `${c.dimension}${c.gate ? '' : '（参考）'}: ${c.reason}`)
          .join('；') || '—',
      )} |`,
    );
  lines.push('');
  return lines.join('\n');
}
