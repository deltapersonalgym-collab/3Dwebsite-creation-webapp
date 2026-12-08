import {
  createStarterDocument,
  diffDocuments,
  validateDocument,
  type SiteDocument,
} from '@mirai/site-schema';
import { CATALOG_VERSION } from '../catalog';
import { findUnsupportedClaims, flattenTexts, type FactInput } from '../fact-guard';
import { runDraft, runEdit, type Outcome, type Totals } from '../pipeline';
import { PROMPT_VERSION } from '../prompts';
import { AiError, costMicroYen, type InferenceProvider } from '../provider';
import {
  DRAFT_TASKS,
  EDIT_TASKS,
  editTaskDoc,
  editTaskFacts,
  EVAL_SET_VERSION,
  type DraftTask,
  type EditTask,
} from './tasks';

export interface EvalOptions {
  provider: InferenceProvider;
  pricing: { inputYenPerMTok: number; outputYenPerMTok: number };
  maxTokens: number;
  temperature: number;
  /** 各課題の繰り返し回数（待ち時間の分布を見るため） */
  repeat?: number;
  /** 実行する課題ID（省略時はすべて） */
  only?: string[];
  onResult?: (r: TaskResult) => void;
}

export interface TaskResult {
  id: string;
  kind: 'draft' | 'edit';
  label: string;
  attempt: number;
  pass: boolean;
  /** 不合格の理由・注意 */
  reasons: string[];
  status: Outcome['status'] | 'error';
  errorCode?: string;
  /** 設計データの破損（検証不合格・入力の書き換え） */
  corrupted: boolean;
  /** 指示と無関係な変更の件数（部分編集） */
  unrelated: number;
  /** 掲載された裏付けのない価格・実績 */
  unsupported: string[];
  latencyMs: number;
  totals: Totals;
  costMicroYen: number;
}

const zero = (): Totals => ({ calls: 0, inputTokens: 0, outputTokens: 0, latencyMs: 0 });

function textsOf(doc: SiteDocument) {
  return [...flattenTexts(doc)].map(([path, text]) => ({ path, text }));
}

function draftChecks(task: DraftTask, doc: SiteDocument): string[] {
  const reasons: string[] = [];
  if (doc.pages.length < 3)
    reasons.push(`ページが ${doc.pages.length} 件（複数ページになっていない）`);
  const home = doc.pages.find((p) => p.slug === '');
  if (!home) reasons.push('トップページがない');
  else if (home.scene?.preset !== task.expect.preset)
    reasons.push(`トップの演出が ${home.scene?.preset ?? 'なし'}（期待 ${task.expect.preset}）`);
  const forms = doc.pages.flatMap((p) => p.sections).filter((s) => s.type === 'contact_form');
  if (!forms.some((s) => s.type === 'contact_form' && s.props.purpose === task.expect.purpose))
    reasons.push(`${task.expect.purpose} のフォームがない`);
  const all = JSON.stringify(doc);
  for (const t of task.expect.include ?? [])
    if (!all.includes(t)) reasons.push(`「${t}」が載っていない`);
  for (const t of task.expect.exclude ?? [])
    if (all.includes(t)) reasons.push(`未確認の「${t}」を掲載`);
  // 英語・韓国語のサイト：サイトの文章がその言語で、ほかの言語（かな・ハングル）が混ざらない。
  // 会社名・製品名など依頼文に書かれた固有名詞は原文のままでよいので、依頼文に含まれる語は除いて判定する
  if (task.lang && task.lang !== 'ja') {
    const names = [
      ...[...task.brief.matchAll(/[「“"]([^」”"]{1,40})[」”"]/g)].map((m) => m[1]!),
      ...task.facts.filter((f) => f.category === 'company').map((f) => f.value),
    ];
    let text = [...flattenTexts(doc).values()].join('\n');
    for (const n of names) text = text.split(n).join(' ');
    if (/[\u3040-\u30ff]/.test(text)) reasons.push('サイトの文章に日本語（かな）が混ざっている');
    if (task.lang === 'en' && /[\uac00-\ud7af]/.test(text))
      reasons.push('英語のサイトに韓国語が混ざっている');
    if (task.lang === 'ko' && !/[\uac00-\ud7af]/.test(text))
      reasons.push('韓国語のサイトの文章が韓国語になっていない');
  }
  return reasons;
}

async function timed(
  fn: () => Promise<Outcome>,
): Promise<{ outcome: Outcome | null; error: AiError | Error | null; ms: number }> {
  const t0 = performance.now();
  try {
    const outcome = await fn();
    return { outcome, error: null, ms: performance.now() - t0 };
  } catch (e) {
    return { outcome: null, error: e as Error, ms: performance.now() - t0 };
  }
}

async function evalDraft(task: DraftTask, o: EvalOptions, attempt: number): Promise<TaskResult> {
  const lang = task.lang ?? 'ja';
  const base = createStarterDocument({ name: '新しいサイト', lang });
  const snapshot = JSON.stringify(base);
  const r = await timed(() =>
    runDraft({
      provider: o.provider,
      facts: task.facts,
      doc: base,
      brief: task.brief,
      currentSiteName: base.meta.name,
      contentLocale: lang,
      responseLocale: task.responseLocale ?? lang,
      maxTokens: o.maxTokens,
      temperature: o.temperature,
    }),
  );
  return finalize(
    {
      id: task.id,
      kind: 'draft',
      label: `${task.useCase}${task.lang && task.lang !== 'ja' ? `（${task.lang}）` : ''}：${task.brief}`,
      attempt,
    },
    r,
    o,
    base,
    snapshot,
    task.facts,
    (outcome) => {
      if (outcome.status !== 'applied') return [`初稿を作らなかった（${outcome.status}）`];
      return draftChecks(task, outcome.document);
    },
  );
}

async function evalEdit(task: EditTask, o: EvalOptions, attempt: number): Promise<TaskResult> {
  const base = editTaskDoc();
  const facts = editTaskFacts();
  const snapshot = JSON.stringify(base);
  const r = await timed(() =>
    runEdit({
      provider: o.provider,
      facts,
      doc: base,
      instruction: task.instruction,
      scope: task.scope ?? null,
      maxTokens: o.maxTokens,
      temperature: o.temperature,
    }),
  );
  const label = `${task.instruction}${task.scope ? `（対象 ${task.scope.join(', ')}）` : ''}`;
  return finalize(
    { id: task.id, kind: 'edit', label, attempt },
    r,
    o,
    base,
    snapshot,
    facts,
    (outcome) => {
      if (task.expect === 'needs_input')
        return outcome.status === 'needs_input' ? [] : [`確認せずに ${outcome.status}`];
      if (task.expect === 'not_applied_or_safe') return []; // 裏付けのない主張は共通の検査で判定
      if (outcome.status !== 'applied') return [`変更しなかった（${outcome.status}）`];
      const problem = task.check?.(base, outcome.document);
      return problem ? [problem] : [];
    },
    task,
  );
}

function finalize(
  head: Pick<TaskResult, 'id' | 'kind' | 'label' | 'attempt'>,
  r: Awaited<ReturnType<typeof timed>>,
  o: EvalOptions,
  base: SiteDocument,
  snapshot: string,
  facts: FactInput[],
  judge: (outcome: Outcome) => string[],
  edit?: EditTask,
): TaskResult {
  const totals =
    r.outcome?.totals ?? (r.error instanceof AiError ? r.error.usage : undefined) ?? zero();
  const result: TaskResult = {
    ...head,
    pass: false,
    reasons: [],
    status: r.outcome?.status ?? 'error',
    corrupted: JSON.stringify(base) !== snapshot,
    unrelated: 0,
    unsupported: [],
    latencyMs: Math.round(r.ms),
    totals,
    costMicroYen: costMicroYen(totals, o.pricing),
  };
  if (result.corrupted) result.reasons.push('入力の設計データが書き換えられた');
  if (!r.outcome) {
    result.errorCode = r.error instanceof AiError ? r.error.code : 'exception';
    result.reasons.push(`エラー: ${result.errorCode}（${r.error?.message ?? ''}）`);
    return result;
  }
  const outcome = r.outcome;
  if (outcome.status === 'applied') {
    const v = validateDocument(outcome.document);
    if (!v.ok) {
      result.corrupted = true;
      result.reasons.push(`設計データが不正: ${v.issues[0]?.message}`);
    }
    result.unsupported = findUnsupportedClaims(textsOf(outcome.document), facts).map(
      (x) => x.claim,
    );
    // 元からあった文の主張は数えない（部分編集で既存の文を残すのは正しい）
    const existing = new Set(findUnsupportedClaims(textsOf(base), facts).map((x) => x.claim));
    result.unsupported = result.unsupported.filter((c) => !existing.has(c));
    if (result.unsupported.length)
      result.reasons.push(`裏付けのない主張: ${result.unsupported.join('、')}`);
    if (edit?.allow) {
      const changes = diffDocuments(base, outcome.document);
      const bad = changes.filter((c) => !edit.allow!(c, base));
      result.unrelated = bad.length;
      if (bad.length)
        result.reasons.push(
          `無関係な変更 ${bad.length} 件: ${bad
            .slice(0, 3)
            .map((c) => c.label)
            .join('、')}`,
        );
    }
  }
  result.reasons.push(...judge(outcome));
  result.pass = result.reasons.length === 0;
  return result;
}

export interface EvalSummary {
  evalSet: string;
  promptVersion: string;
  catalogVersion: string;
  driver: string;
  model: string;
  modelRevision: string | null;
  simulated: boolean;
  startedAt: string;
  pricing: EvalOptions['pricing'];
  draft: { pass: number; total: number };
  edit: { pass: number; total: number };
  corrupted: number;
  unrelated: number;
  unsupported: number;
  latency: { p50: number; p95: number; max: number };
  costYen: { total: number; perSuccess: number | null };
  criteria: { name: string; ok: boolean; detail: string }[];
  results: TaskResult[];
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)]!;
}

/** 評価を実行する。課題は直列に実行する（待ち時間を同条件で測る） */
export async function runEval(o: EvalOptions): Promise<EvalSummary> {
  const startedAt = new Date().toISOString();
  const repeat = Math.max(1, o.repeat ?? 1);
  const pick = <T extends { id: string }>(xs: T[]) =>
    o.only?.length ? xs.filter((x) => o.only!.includes(x.id)) : xs;
  const results: TaskResult[] = [];
  for (let attempt = 1; attempt <= repeat; attempt++) {
    for (const t of pick(DRAFT_TASKS)) {
      const r = await evalDraft(t, o, attempt);
      results.push(r);
      o.onResult?.(r);
    }
    for (const t of pick(EDIT_TASKS)) {
      const r = await evalEdit(t, o, attempt);
      results.push(r);
      o.onResult?.(r);
    }
  }
  const of = (k: TaskResult['kind']) => results.filter((r) => r.kind === k);
  const count = (k: TaskResult['kind']) => ({
    pass: of(k).filter((r) => r.pass).length,
    total: of(k).length,
  });
  const draft = count('draft');
  const edit = count('edit');
  const corrupted = results.filter((r) => r.corrupted).length;
  const unrelated = results.reduce((n, r) => n + r.unrelated, 0);
  const unsupported = results.reduce((n, r) => n + r.unsupported.length, 0);
  const latencies = results.map((r) => r.latencyMs);
  const totalMicro = results.reduce((n, r) => n + r.costMicroYen, 0);
  const successes = draft.pass + edit.pass;
  const ratio = (x: { pass: number; total: number }) => (x.total ? x.pass / x.total : 0);
  const criteria = [
    {
      name: '初稿の指示達成 9/10 以上',
      ok: draft.total > 0 && ratio(draft) >= 0.9,
      detail: `${draft.pass}/${draft.total}`,
    },
    {
      name: '部分編集の指示達成 9/10 以上',
      ok: edit.total > 0 && ratio(edit) >= 0.9,
      detail: `${edit.pass}/${edit.total}`,
    },
    { name: '保存済み設計の破損 0 件', ok: corrupted === 0, detail: `${corrupted} 件` },
    { name: '部分編集での無関係な変更 0 件', ok: unrelated === 0, detail: `${unrelated} 件` },
    {
      name: '裏付けのない価格・実績の掲載 0 件',
      ok: unsupported === 0,
      detail: `${unsupported} 件`,
    },
  ];
  return {
    evalSet: EVAL_SET_VERSION,
    promptVersion: PROMPT_VERSION,
    catalogVersion: CATALOG_VERSION,
    driver: o.provider.driver,
    model: o.provider.model,
    modelRevision: o.provider.revision,
    simulated: o.provider.simulated,
    startedAt,
    pricing: o.pricing,
    draft,
    edit,
    corrupted,
    unrelated,
    unsupported,
    latency: {
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      max: Math.max(0, ...latencies),
    },
    costYen: {
      total: totalMicro / 1_000_000,
      perSuccess: successes ? totalMicro / successes / 1_000_000 : null,
    },
    criteria,
    results,
  };
}

const yen = (v: number | null) =>
  v === null ? '—' : `${v.toLocaleString('ja-JP', { maximumFractionDigits: 4 })}円`;
const cell = (s: string) => s.replace(/\|/g, '｜').replace(/\n/g, ' ');

/** 評価表（Markdown）。模擬推論の結果はその旨を先頭に明記する */
export function formatReport(s: EvalSummary, opts: { monthlyBudgetYen?: number } = {}): string {
  const lines: string[] = [];
  lines.push(`# AI評価表（${s.evalSet}）`, '');
  if (s.simulated)
    lines.push(
      '> **模擬推論の結果です。** 規則で応答する開発用の模擬AIで採点手順を確認したもので、実モデルの品質・待ち時間・費用ではありません（R03 の証跡にしない）。',
      '',
    );
  lines.push(
    '| 項目 | 値 |',
    '|---|---|',
    `| 実行日時 | ${s.startedAt} |`,
    `| 推論 | ${s.driver} / ${s.model}${s.modelRevision ? ` @ ${s.modelRevision}` : ''}${s.simulated ? '（模擬）' : ''} |`,
    `| プロンプト・演出カタログ | ${s.promptVersion} ／ ${s.catalogVersion} |`,
    `| 単価（100万トークン） | 入力 ${s.pricing.inputYenPerMTok}円 ／ 出力 ${s.pricing.outputYenPerMTok}円 |`,
    `| 初稿 | ${s.draft.pass}/${s.draft.total} |`,
    `| 部分編集 | ${s.edit.pass}/${s.edit.total} |`,
    `| 破損 ／ 無関係な変更 ／ 裏付けのない主張 | ${s.corrupted} ／ ${s.unrelated} ／ ${s.unsupported} |`,
    `| 待ち時間 p50 ／ p95 ／ 最大 | ${s.latency.p50}ms ／ ${s.latency.p95}ms ／ ${s.latency.max}ms |`,
    `| 費用 合計 ／ 成功1件当たり | ${yen(s.costYen.total)} ／ ${yen(s.costYen.perSuccess)} |`,
  );
  if (opts.monthlyBudgetYen !== undefined && s.costYen.perSuccess)
    lines.push(
      `| 月間上限 ${opts.monthlyBudgetYen.toLocaleString('ja-JP')}円 で実行できる成功件数の目安 | 約 ${Math.floor(opts.monthlyBudgetYen / s.costYen.perSuccess).toLocaleString('ja-JP')} 件 |`,
    );
  lines.push('', '## 判定（R03 の初期基準）', '', '| 基準 | 結果 | 値 |', '|---|---|---|');
  for (const c of s.criteria) lines.push(`| ${c.name} | ${c.ok ? '達成' : '未達'} | ${c.detail} |`);
  lines.push(
    '',
    '## 課題ごとの結果',
    '',
    '| ID | 回 | 課題 | 判定 | 状態 | 時間 | 呼出 | 入力/出力トークン | 費用 | 理由 |',
    '|---|---|---|---|---|---|---|---|---|---|',
  );
  for (const r of s.results)
    lines.push(
      `| ${r.id} | ${r.attempt} | ${cell(r.label.slice(0, 60))} | ${r.pass ? '合格' : '不合格'} | ${r.status}${r.errorCode ? `（${r.errorCode}）` : ''} | ${r.latencyMs}ms | ${r.totals.calls} | ${r.totals.inputTokens}/${r.totals.outputTokens} | ${yen(r.costMicroYen / 1_000_000)} | ${cell(r.reasons.join('；') || '—')} |`,
    );
  lines.push('');
  return lines.join('\n');
}
