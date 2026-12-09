import {
  applyOps,
  diffDocuments,
  validateDocument,
  type EditOp,
  type SiteDocument,
  type SiteLang,
} from '@mirai/site-schema';
import type { Outcome, PipelineOptions, Totals } from '../pipeline';
import { AiError } from '../provider';
import { runEditP1 } from './edit';

/**
 * 描画の確認と修正（P1。既定では使わない：AI_RENDER_REVIEW）。検証済みの初稿を公開ページと同じ描画で PC・スマホの
 * 大きさに描き、測れる表示の欠陥（スマホの見出しの折り返し・ボタンの文の折り返し・最初の画面に主ボタンがない・
 * 横のはみ出し・3D の描画面がない）を見つけ、直せるものを部品単位の修正（P1 の部分修正と同じ検証）で直す。
 * 修正の後にもう一度描き、欠陥が減った候補だけを残す（最良の検証済みの候補を保つ）。描画・修正が失敗したら前の
 * 候補のまま。推論はすべて同じ予算（原価の押さえ・時間の上限）で数える。
 */
export const REVIEW_VERSION = 'review-2026-12-09.1';

export type IssueKind =
  | 'heading_lines'
  | 'cta_wrap'
  | 'cta_below_fold'
  | 'horizontal_overflow'
  | 'scene_missing'
  /** 主ボタンの文字のコントラスト比が 4.5 未満（色はテーマの変更なので P1 では直さず、記録だけ） */
  | 'cta_contrast';

export interface RenderIssue {
  kind: IssueKind;
  pageId: string;
  sectionId?: string;
  viewport: 'desktop' | 'mobile';
  /** 測った値（行数・px など） */
  measured: number;
  limit: number;
}

export interface Reviewer {
  readonly version: string;
  /** 文書の既定の言語の全ページを描き、欠陥を返す。描けなければ例外 */
  review(doc: SiteDocument, lang: SiteLang): Promise<RenderIssue[]>;
}

export interface ReviewBudget {
  /** 修正と描き直しの回数 */
  maxRounds: number;
  /** 1回の修正で直す欠陥の数 */
  maxRepairsPerRound: number;
  /** 描画の確認の段の時間の上限（ms） */
  timeMs: number;
}

export const DEFAULT_REVIEW_BUDGET: ReviewBudget = {
  maxRounds: 1,
  maxRepairsPerRound: 3,
  timeMs: 90_000,
};

export interface ReviewTrace {
  version: string;
  reviewer: string;
  rounds: { issues: RenderIssue[]; repaired: string[]; failed: string[]; kept: boolean }[];
  initialIssues: RenderIssue[] | null;
  finalIssues: RenderIssue[] | null;
  error?: string;
  ms: number;
}

const WEIGHT: Record<IssueKind, number> = {
  heading_lines: 2,
  cta_wrap: 1,
  cta_below_fold: 3,
  horizontal_overflow: 3,
  scene_missing: 3,
  cta_contrast: 2,
};

export const issueScore = (issues: RenderIssue[]) => issues.reduce((n, i) => n + WEIGHT[i.kind], 0);

/** 直せる欠陥の、部品単位の修正の依頼（直せないものは null） */
function repairRequest(
  issue: RenderIssue,
  doc: SiteDocument,
  lang: SiteLang,
): { scope: string[]; allowedPaths: string[]; instruction: string } | null {
  if (!issue.sectionId) return null;
  const sec = doc.pages
    .find((p) => p.id === issue.pageId)
    ?.sections.find((s) => s.id === issue.sectionId);
  if (!sec || sec.type !== 'hero') return null;
  const p = sec.props as { heading?: string; subheading?: string; primaryCta?: { label: string } };
  const unit = lang === 'en' ? 'characters' : '文字';
  const where = issue.viewport === 'mobile' ? 'スマホ（幅 390px）' : 'PC（幅 1440px）';
  if (issue.kind === 'heading_lines' && p.heading) {
    const target = Math.max(6, Math.floor((p.heading.length * issue.limit) / issue.measured));
    return {
      scope: [`section:${sec.id}`],
      allowedPaths: ['props.heading'],
      instruction: `${where}で見出しが ${issue.measured} 行に折り返しています（${issue.limit} 行以内にしたい）。意味と事実（名前・数値）を保ったまま、見出しを ${target} ${unit}程度に短くしてください。`,
    };
  }
  if (issue.kind === 'cta_wrap' && p.primaryCta) {
    return {
      scope: [`section:${sec.id}`],
      allowedPaths: ['props.primaryCta.label'],
      instruction: `${where}で主ボタンの文「${p.primaryCta.label}」が ${issue.measured} 行に折り返しています。行動が伝わる短い文（1 行）にしてください。行き先は変えないでください。`,
    };
  }
  if (issue.kind === 'cta_below_fold' && p.subheading) {
    return {
      scope: [`section:${sec.id}`],
      allowedPaths: ['props.subheading'],
      instruction: `${where}の最初の画面に主ボタンが入りません。見出しの下の説明文を、事実を保ったまま半分ほどの長さに短くしてください。`,
    };
  }
  return null;
}

const addTotals = (a: Totals, b: Partial<Totals> | undefined) => {
  if (!b) return;
  a.calls += b.calls ?? 0;
  a.inputTokens += b.inputTokens ?? 0;
  a.outputTokens += b.outputTokens ?? 0;
  a.latencyMs += b.latencyMs ?? 0;
};

const NOTE = {
  ja: (n: number) =>
    `表示の確認で ${n} 件を直しました（スマホ・PC の見出しやボタンの折り返しなど）。`,
  en: (n: number) => `The layout check fixed ${n} issue(s) (such as headings or buttons wrapping).`,
  ko: (n: number) => `표시 확인에서 ${n}건을 고쳤습니다(제목·버튼의 줄바꿈 등).`,
} as const;

/**
 * 検証済みの初稿（outcome）を描いて確かめ、直せる欠陥を直す。返す結果は元の文書（before）からの編集操作で、
 * 最良の候補（欠陥の点が最も低い検証済みの候補）。失敗しても例外にせず、前の候補を返す（trace に記録）
 */
export async function reviewAndRepair(args: {
  before: SiteDocument;
  outcome: Extract<Outcome, { status: 'applied' }>;
  reviewer: Reviewer;
  opts: PipelineOptions;
  lang: SiteLang;
  responseLocale: SiteLang;
  budget?: Partial<ReviewBudget>;
}): Promise<{ outcome: Extract<Outcome, { status: 'applied' }>; trace: ReviewTrace }> {
  const budget = { ...DEFAULT_REVIEW_BUDGET, ...args.budget };
  const started = Date.now();
  const deadline = started + budget.timeMs;
  const totals: Totals = { ...args.outcome.totals };
  const trace: ReviewTrace = {
    version: REVIEW_VERSION,
    reviewer: args.reviewer.version,
    rounds: [],
    initialIssues: null,
    finalIssues: null,
    ms: 0,
  };
  const done = (doc: SiteDocument, ops: EditOp[], repairedCount: number) => {
    trace.ms = Date.now() - started;
    if (doc === args.outcome.document) return { outcome: { ...args.outcome, totals }, trace };
    return {
      outcome: {
        ...args.outcome,
        ops,
        document: doc,
        changes: diffDocuments(args.before, doc),
        notes: repairedCount
          ? [...args.outcome.notes, NOTE[args.responseLocale](repairedCount)]
          : args.outcome.notes,
        totals,
      },
      trace,
    };
  };

  let best = { doc: args.outcome.document, ops: args.outcome.ops, issues: [] as RenderIssue[] };
  try {
    best.issues = await args.reviewer.review(best.doc, args.lang);
  } catch (err) {
    trace.error = `描画に失敗: ${(err as Error).message}`;
    return done(best.doc, best.ops, 0);
  }
  trace.initialIssues = best.issues;
  trace.finalIssues = best.issues;
  let repairedTotal = 0;

  for (let round = 0; round < budget.maxRounds; round++) {
    const fixable = best.issues
      .map((i) => ({ i, req: repairRequest(i, best.doc, args.lang) }))
      .filter((x): x is { i: RenderIssue; req: NonNullable<typeof x.req> } => !!x.req);
    // 同じ部品・同じ項目は 1 回だけ
    const seen = new Set<string>();
    const todo = fixable.filter((x) => {
      const k = `${x.req.scope[0]}|${x.req.allowedPaths[0]}`;
      return seen.has(k) ? false : (seen.add(k), true);
    });
    if (!todo.length || Date.now() >= deadline) break;
    let cand = { doc: best.doc, ops: [...best.ops] };
    const repaired: string[] = [];
    const failed: string[] = [];
    for (const { i, req } of todo.slice(0, budget.maxRepairsPerRound)) {
      const left = deadline - Date.now();
      if (left <= 0) break;
      const signal = args.opts.signal
        ? AbortSignal.any([args.opts.signal, AbortSignal.timeout(left)])
        : AbortSignal.timeout(left);
      try {
        const r = await runEditP1({
          ...args.opts,
          signal,
          doc: cand.doc,
          instruction: req.instruction,
          scope: req.scope,
          allowedPaths: req.allowedPaths,
          contentLocale: args.lang,
          responseLocale: args.responseLocale,
          maxRepairs: 0,
        });
        addTotals(totals, r.totals);
        if (r.status === 'applied') {
          cand = { doc: r.document, ops: [...cand.ops, ...r.ops] };
          repaired.push(`${i.kind}:${i.sectionId}`);
        } else failed.push(`${i.kind}:${i.sectionId}:${r.status}`);
      } catch (err) {
        if (err instanceof AiError) addTotals(totals, err.usage);
        // 利用者の中止はそのまま伝える（時間の上限での中止は前の候補を残す）
        if (args.opts.signal?.aborted) throw err;
        failed.push(`${i.kind}:${i.sectionId}:${err instanceof AiError ? err.code : 'error'}`);
      }
    }
    if (!repaired.length) {
      trace.rounds.push({ issues: best.issues, repaired, failed, kept: false });
      break;
    }
    // 元の文書から操作を当て直して、同じ文書になり設計スキーマに合うことを確かめる
    let replay: SiteDocument;
    try {
      replay = applyOps(args.before, cand.ops).document;
    } catch {
      trace.rounds.push({
        issues: best.issues,
        repaired,
        failed: [...failed, 'replay'],
        kept: false,
      });
      break;
    }
    if (!validateDocument(replay).ok || JSON.stringify(replay) !== JSON.stringify(cand.doc)) {
      trace.rounds.push({
        issues: best.issues,
        repaired,
        failed: [...failed, 'replay'],
        kept: false,
      });
      break;
    }
    let issues: RenderIssue[];
    try {
      issues = await args.reviewer.review(cand.doc, args.lang);
    } catch (err) {
      trace.error = `描き直しに失敗: ${(err as Error).message}`;
      trace.rounds.push({ issues: best.issues, repaired, failed, kept: false });
      break;
    }
    const kept = issueScore(issues) < issueScore(best.issues);
    trace.rounds.push({ issues, repaired, failed, kept });
    if (!kept) break;
    best = { doc: cand.doc, ops: cand.ops, issues };
    repairedTotal += repaired.length;
    trace.finalIssues = issues;
  }
  return done(best.doc, best.ops, repairedTotal);
}
