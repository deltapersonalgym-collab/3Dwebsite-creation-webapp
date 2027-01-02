import { withParticles } from '../../i18n/format';
import { AI_TEXT, asResponseLocale, localizedChanges } from '../ai/user-text';
import {
  ALLOWED_PATH,
  applyOps,
  changedLeafPaths,
  clashingTargets,
  defaultLang,
  localizeDocument,
  migrateDocument,
  TRANSLATION_KEY,
  staleTranslationWrites,
  type EditOp,
  type SiteDocument,
  type SiteLang,
} from '@mirai/site-schema';
import { and, desc, eq, gt, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { loadEntitlements, type ContractState } from '../billing/entitlements';
import { enforceCanGrow } from '../billing/usage';
import { CATALOG_VERSION, dispatchPricing, getProvider, PROMPT_VERSION } from '../ai';
import type { FactInput } from '../ai/fact-guard';
import {
  runDraft,
  runEdit,
  runTranslate,
  type Outcome,
  type PipelineOptions,
  type Totals,
} from '../ai/pipeline';
import { runDesignDraft } from '../ai/design/draft';
import { RESTYLE_PROMPT_VERSION, runDesignEdit } from '../ai/design/restyle';
import {
  DESIGN_CATALOG_VERSION,
  DESIGN_MAX_PAGES,
  DESIGN_PROMPT_VERSION,
} from '../ai/design/outline';
import { P1_MAX_PAGES, type AssetHint } from '../ai/p1/brief-plan';
import { runDraftP1 } from '../ai/p1/draft';
import { REVIEW_VERSION, reviewAndRepair, type Reviewer } from '../ai/p1/render-review';
import { P1_EDIT_PROMPT_VERSION, runEditP1 } from '../ai/p1/edit';
import { GUIDANCE_VERSION } from '../ai/p1/guidance';
import { P1_PROMPT_VERSION } from '../ai/p1/prompts';
import { MeteredProvider, type Pricing } from '../ai/budget';
import { AiError, costMicroYen, type InferenceProvider } from '../ai/provider';
import { SCOPE_REF } from '../ai/scope';
import { toTranslationOutcome, translatingLang, workDocument } from '../ai/localized-edit';
import { getConfig, hasAi } from '../config';
import type { Database } from '../db/client';
import {
  aiRuns,
  assets,
  businessFacts,
  organizations,
  siteRevisions,
  sites,
  users,
  type AiRun,
  type AiRunError,
  type AiRunProgress,
  type AiRunStatus,
} from '../db/schema';
import { asSystemWithin, withOrg, withSystem, type Tx } from '../db/tenant';
import { AppError, badRequest, conflict, notFound } from '../errors';
import { aiNotSaved } from '../i18n-errors';
import { enqueueJob, requestJobCancel } from '../jobs/queue';
import { JobError, type JobHandler } from '../jobs/worker';
import { log } from '../log';
import { recordAudit } from './audit';
import { inOrg, lockSite, requirePermission, resolveOrgContext, type OrgContext } from './context';
import { applyEdit } from './sites';
import { dbCallLedger, ledgerChargedSql, recordedCostSql } from './ai-metering';

export const AI_RUN_JOB = 'ai.run';
const ACTIVE: AiRunStatus[] = ['queued', 'running'];
const TERMINAL = new Set<AiRunStatus>([
  'needs_input',
  'refused',
  'succeeded',
  'failed',
  'cancelled',
]);
const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

export const AiRunInput = z
  .object({
    kind: z.enum(['draft', 'edit', 'translate']).optional(),
    /** 依頼文。確認質問への回答では回答文、再試行では省略できる */
    instruction: z.string().trim().max(2000).optional(),
    /** 利用者が選んだ編集対象。省略・空は指定なし */
    scope: z
      .array(z.string().regex(SCOPE_REF, '編集対象の指定が正しくありません'))
      .max(20)
      .nullable()
      .optional(),
    /** 送信ごとに画面が発行する識別子。同じ値の再送は1件にまとめる */
    requestId: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/, 'requestIdが正しくありません'),
    /** 依頼時に画面が表示していた版 */
    baseRevisionId: z.uuid(),
    /** 確認質問への回答・再試行の元の実行 */
    parentRunId: z.uuid().optional(),
    /** propose：部品単位の依頼。結果を保存せず、変更前後を見て適用・破棄する */
    mode: z.enum(['apply', 'propose']).optional(),
    /** 部品の中で変えてよい項目（例 props.heading、motion.rotateSpeed） */
    allowedPaths: z.array(z.string().regex(ALLOWED_PATH)).min(1).max(20).nullable().optional(),
    /** 説明・確認の質問の言語（依頼した人の管理画面の言語） */
    responseLocale: z.enum(['ja', 'en', 'ko']).optional(),
    /** サイトの文章の言語（編集中の言語）。翻訳（translate）では訳す先の言語 */
    contentLocale: z.enum(['ja', 'en', 'ko']).optional(),
    /** 翻訳で訳し直す項目（省略時は訳のない項目すべて）。訳のキー */
    translateKeys: z.array(z.string().regex(TRANSLATION_KEY)).max(500).optional(),
  })
  .refine((v) => v.parentRunId || (v.kind && (v.instruction || v.kind === 'translate')), {
    message: '依頼の種類と依頼文を入力してください',
  })
  .refine((v) => v.mode !== 'propose' || (v.scope && v.scope.length > 0), {
    message: '部品単位の依頼では、対象の部品を指定してください',
  })
  .refine((v) => !v.allowedPaths || (v.scope && v.scope.length > 0), {
    message: '変更してよい項目は、対象の部品と一緒に指定してください',
  })
  .refine((v) => v.kind !== 'translate' || !!v.contentLocale, {
    message: '翻訳では訳す先の言語を指定してください',
  });

/** Tells the model which part of a brief answers its questions. It is not shown to anyone */
const ANSWER_MARK = '【確認への回答】';

/** 画面・APIへ返す形（内部の job_id などは含めない） */
export type AiRunView = ReturnType<typeof toView>;

function toView(run: AiRun) {
  return {
    id: run.id,
    siteId: run.siteId,
    kind: run.kind,
    status: run.status,
    instruction: run.instruction.replaceAll(ANSWER_MARK, ''),
    scope: run.scope,
    parentRunId: run.parentRunId,
    requestedRevisionId: run.requestedRevisionId,
    inputRevisionId: run.inputRevisionId,
    resultRevisionId: run.resultRevisionId,
    questions: run.questions,
    summary: run.summary,
    progress: TERMINAL.has(run.status) ? null : run.progress,
    changes: run.changes,
    notes: run.notes,
    error: run.error
      ? { code: run.error.code, message: run.error.message, retryable: run.error.retryable }
      : null,
    mode: run.mode,
    allowedPaths: run.allowedPaths,
    proposal: run.proposal,
    decision: run.decision,
    decidedAt: run.decidedAt,
    responseLocale: run.responseLocale,
    contentLocale: run.contentLocale,
    model: run.model,
    modelRevision: run.modelRevision,
    simulated: run.simulated,
    promptVersion: run.promptVersion,
    catalogVersion: run.catalogVersion,
    attempts: run.attempts,
    usage: {
      calls: run.calls,
      inputTokens: run.inputTokens,
      outputTokens: run.outputTokens,
      costYen: run.costMicroYen / 1_000_000,
      latencyMs: run.latencyMs,
    },
    createdAt: run.createdAt,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
  };
}

// ---------------------------------------------------------------------------
// 月間の利用量と上限
// ---------------------------------------------------------------------------

/** 組織の今月（組織のタイムゾーン）の推論原価（マイクロ円）と上限 */
async function monthUsage(tx: Tx, orgId: string) {
  const [org] = await tx
    .select({ budget: organizations.aiMonthlyBudgetYen, settings: organizations.settings })
    .from(organizations)
    .where(eq(organizations.id, orgId));
  const tz = org?.settings.timezone ?? 'Asia/Tokyo';
  const [row] = await tx
    .select({
      used: sql<string>`coalesce(sum(greatest(${aiRuns.costMicroYen}, ${ledgerChargedSql(sql`ai_runs.id`)})), 0)`,
      runs: sql<string>`count(*)`,
      simulatedRuns: sql<string>`count(*) filter (where ${aiRuns.simulated})`,
      monthStart: sql<Date>`date_trunc('month', now() at time zone ${tz}) at time zone ${tz}`,
      resetAt: sql<Date>`(date_trunc('month', now() at time zone ${tz}) + interval '1 month') at time zone ${tz}`,
    })
    .from(aiRuns)
    .where(
      and(
        eq(aiRuns.orgId, orgId),
        sql`${aiRuns.createdAt} >= date_trunc('month', now() at time zone ${tz}) at time zone ${tz}`,
      ),
    );
  // 契約のプランの上限（組織ごとの個別設定があればそれ。契約を管理しない配備は AI_MONTHLY_BUDGET_YEN）
  const entitlements = await loadEntitlements(tx, orgId);
  const budgetYen = entitlements.limits.aiMonthlyBudgetYen;
  const usedMicroYen = Number(row?.used ?? 0);
  return {
    budgetYen,
    usedMicroYen,
    runs: Number(row?.runs ?? 0),
    simulatedRuns: Number(row?.simulatedRuns ?? 0),
    monthStart: row?.monthStart ? new Date(row.monthStart) : null,
    resetAt: row?.resetAt ? new Date(row.resetAt) : null,
    timeZone: tz,
    exceeded: usedMicroYen >= budgetYen * 1_000_000,
    charge: chargeFor(entitlements.state),
  };
}

/** 日本語の文言の日付（例 2027年1月1日） */
const jaDate = (d: Date | null, timeZone: string) =>
  d ? new Intl.DateTimeFormat('ja-JP', { dateStyle: 'long', timeZone }).format(d) : '来月1日';

const budgetExceeded = (budgetYen: number, resetAt: Date | null, timeZone: string) =>
  new AppError(
    402,
    'ai_budget_exceeded',
    `この組織の今月のAI利用の上限（${budgetYen.toLocaleString('ja-JP')}円）に達したため、AIへの依頼を止めました。${jaDate(resetAt, timeZone)}に戻ります。手動の編集・保存・公開中のサイトはそのまま続けられます。上限の変更は組織の管理者へ依頼してください`,
    { budgetYen, resetAt, timeZone },
  );

// ---------------------------------------------------------------------------
// D-13：メールの確認と、利用者ごとの無料の AI の枠
// ---------------------------------------------------------------------------

/**
 * 原価を引く枠。有料の契約のチーム（契約中・解約の予約中・支払いの猶予中）と、契約を管理しない配備
 * （開発・自社運用。本番では BILLING_DRIVER=stripe が必須）は組織の枠。有料の契約のない組織は依頼した人の無料の枠。
 * 未払いで制限中・契約の終了後は enforceCanGrow で AI を断る。
 */
function chargeFor(state: ContractState): 'org' | 'personal' {
  return state === 'free' ? 'personal' : 'org';
}

/** 無料の枠の月の区切り（全組織で共通にするため、組織のタイムゾーンではなくサービスの基準の時間帯） */
const FREE_ALLOWANCE_TZ = 'Asia/Tokyo';

/** 無料の枠の1回の依頼（再試行を含む）に確保する額（円）。枠より大きくしない */
function freeRunReserveYen(allowanceYen: number): number {
  const max = getConfig().AI_FREE_RUN_MAX_YEN ?? allowanceYen;
  return Math.min(max, allowanceYen);
}

/**
 * 利用者の今月の無料の枠の利用（全組織の合計）。組織をまたいで数えるため RLS を越えて読む（同じトランザクション）。
 * 待機中・実行中の依頼（ジョブが終わっている取り残しは除く）は確保した額（と、それを超えて記録された原価の大きい方）、
 * 終わった依頼は実際の原価で数える（精算。確保の残りは戻る。D-13、再監査の指摘 3）
 */
async function personalUsage(tx: Tx, userId: string) {
  const allowanceYen = getConfig().AI_FREE_ALLOWANCE_YEN ?? 0;
  const reserveYen = freeRunReserveYen(allowanceYen);
  const tz = FREE_ALLOWANCE_TZ;
  const inFlight = sql`r.status in ('queued', 'running') and (j.id is null or j.status not in ('succeeded', 'failed', 'cancelled'))`;
  // 実行の原価：推論1回ごとの記録（精算済みは確かな原価、未精算・確かめられないものは押さえた額）。記録のない以前の
  // 実行は実行の行の原価。終わった実行でも、確かめられない推論の押さえは戻さない（再監査の指摘 4）
  const charged = sql`greatest(r.cost_micro_yen, ${ledgerChargedSql(sql`r.id`)})`;
  const held = sql`(select coalesce(sum(c.hold_micro_yen), 0) from ai_run_calls c where c.run_id = r.id and c.status <> 'settled')`;
  const row = await asSystemWithin(tx, async () => {
    const r = await tx.execute<{
      settled: string;
      reserved: string;
      held: string;
      runs: string;
      in_flight: string;
      reset_at: Date;
    }>(sql`
      select
        coalesce(sum(${charged}) filter (where not (${inFlight})), 0) as settled,
        coalesce(sum(greatest(r.reserved_micro_yen, ${charged})) filter (where ${inFlight}), 0) as reserved,
        coalesce(sum(${held}) filter (where not (${inFlight})), 0) as held,
        count(*) as runs,
        count(*) filter (where ${inFlight}) as in_flight,
        (date_trunc('month', now() at time zone ${tz}) + interval '1 month') at time zone ${tz} as reset_at
      from ai_runs r
      left join jobs j on j.id = r.job_id
      where r.created_by = ${userId}
        and r.charge = 'personal'
        and r.created_at >= date_trunc('month', now() at time zone ${tz}) at time zone ${tz}
    `);
    return r.rows[0];
  });
  const settledMicroYen = Number(row?.settled ?? 0);
  const reservedMicroYen = Number(row?.reserved ?? 0);
  /** 終わった実行のうち、利用量を確かめられない推論の押さえ（settledMicroYen に含む） */
  const heldMicroYen = Number(row?.held ?? 0);
  const usedMicroYen = settledMicroYen + reservedMicroYen;
  const remainingMicroYen = Math.max(0, allowanceYen * 1_000_000 - usedMicroYen);
  return {
    allowanceYen,
    /** 1回の依頼に確保する額（円） */
    reserveYen,
    /** 終わった依頼の実際の原価（マイクロ円） */
    settledMicroYen,
    /** 待機中・実行中の依頼の確保（マイクロ円） */
    reservedMicroYen,
    heldMicroYen,
    usedMicroYen,
    remainingMicroYen,
    runs: Number(row?.runs ?? 0),
    inFlight: Number(row?.in_flight ?? 0),
    resetAt: row?.reset_at ? new Date(row.reset_at) : null,
    timeZone: tz,
    /** 新しい依頼に1回分の額を確保できない（枠なし・残りが確保の額より少ない） */
    exhausted: allowanceYen <= 0 || remainingMicroYen < reserveYen * 1_000_000,
  };
}

async function emailVerified(tx: Tx, userId: string): Promise<boolean> {
  return asSystemWithin(tx, async () => {
    const [u] = await tx
      .select({ at: users.emailVerifiedAt })
      .from(users)
      .where(eq(users.id, userId));
    return !!u?.at;
  });
}

const emailUnverified = () =>
  new AppError(
    403,
    'email_unverified',
    'AIを使うには、メールアドレスの確認が必要です。登録時に届いた確認メールのリンクを開いてください（届いていなければ「AIに依頼」の欄から再送できます）。手動の編集・保存はこのまま続けられます',
  );

function freeAllowanceError(p: Awaited<ReturnType<typeof personalUsage>>) {
  const details = {
    allowanceYen: p.allowanceYen,
    reserveYen: p.reserveYen,
    remainingYen: p.remainingMicroYen / 1_000_000,
    resetAt: p.resetAt,
    timeZone: p.timeZone,
  };
  if (p.allowanceYen <= 0)
    return new AppError(
      402,
      'ai_free_allowance_unavailable',
      '有料の契約のない組織では、いまAIの無料の枠を提供していません。AIは有料の契約のある組織で使えます。手動の編集・保存はこのまま続けられます',
      details,
    );
  return new AppError(
    402,
    'ai_free_allowance_exhausted',
    `今月の無料のAIの枠（${p.allowanceYen.toLocaleString('ja-JP')}円。参加しているすべての組織で1人1つ）の残り（${yen(p.remainingMicroYen)}円）が、1回の依頼に確保する額（${p.reserveYen.toLocaleString('ja-JP')}円）に足りないため、AIへの依頼を止めました。${jaDate(p.resetAt, p.timeZone)}に戻ります（実行中の依頼が終わると、使わなかった分は戻ります）。有料の契約のある組織では、その組織の枠でAIを使えます。手動の編集・保存は続けられます`,
    details,
  );
}

/** マイクロ円を円の文言に（小数は切り捨て） */
const yen = (microYen: number) => Math.floor(microYen / 1_000_000).toLocaleString('ja-JP');

/**
 * AI の受付の判定（D-13）。課金先を決め、課金先の枠・組織の上限・全体の上限を確かめる。
 * 無料の枠：作業を始める前に、1回の依頼（再試行を含む）が使える上限を枠から確保する。利用者ごとの勧告ロックの中で
 * 判定するため、組織をまたぐ同時の依頼でも確保の合計は枠を超えない。同じ依頼の再送（requestId）は呼ぶ前に既存の
 * 実行を返すため、二重に確保しない。返り値の reservedMicroYen は実行に記録し、ジョブが推論の前に超えないことを確かめる
 */
async function admitAi(
  tx: Tx,
  ctx: OrgContext,
): Promise<{ charge: 'org' | 'personal'; reservedMicroYen: number }> {
  const usage = await monthUsage(tx, ctx.orgId);
  let reservedMicroYen = 0;
  if (usage.charge === 'personal') {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`ai-free:${ctx.userId}`}, 0))`,
    );
    const personal = await personalUsage(tx, ctx.userId);
    if (personal.exhausted) throw freeAllowanceError(personal);
    reservedMicroYen = personal.reserveYen * 1_000_000;
  }
  if (usage.exceeded) throw budgetExceeded(usage.budgetYen, usage.resetAt, usage.timeZone);
  await enforcePlatformBudget(tx, ctx.db);
  return { charge: usage.charge, reservedMicroYen };
}

/**
 * 全組織の AI 原価の月間上限（AI_PLATFORM_MONTHLY_BUDGET_YEN）。超えたら新しい依頼を止め、運営者に月1回知らせる。
 * 推論費の暴走（不正利用・設定の誤り）で事業の予算を超えないための最後の歯止め。
 */
async function enforcePlatformBudget(tx: Tx, db: Database) {
  const limitYen = getConfig().AI_PLATFORM_MONTHLY_BUDGET_YEN;
  if (limitYen === undefined) return;
  const { used, month, resetAt } = await asSystemWithin(tx, async () => {
    const [r] = await tx
      .select({
        used: sql<string>`coalesce(sum(greatest(${aiRuns.costMicroYen}, ${ledgerChargedSql(sql`ai_runs.id`)})), 0)`,
        month: sql<string>`to_char(now() at time zone 'Asia/Tokyo', 'YYYY-MM')`,
        resetAt: sql<Date>`(date_trunc('month', now() at time zone 'Asia/Tokyo') + interval '1 month') at time zone 'Asia/Tokyo'`,
      })
      .from(aiRuns)
      .where(
        sql`${aiRuns.createdAt} >= date_trunc('month', now() at time zone 'Asia/Tokyo') at time zone 'Asia/Tokyo'`,
      );
    return {
      used: Number(r?.used ?? 0),
      month: r?.month ?? '',
      resetAt: r?.resetAt ? new Date(r.resetAt) : null,
    };
  });
  if (used < limitYen * 1_000_000) return;
  // 依頼のトランザクションは取り消されるため、知らせは別のトランザクションで積む
  await withSystem(db, (t) =>
    enqueueJob(t, {
      type: 'billing.notice',
      payload: {
        kind: 'ai_platform_budget',
        month,
        usedYen: Math.round(used / 1_000_000),
        limitYen,
      },
      idempotencyKey: `ai-platform-budget:${month}`,
      maxAttempts: 5,
    }),
  );
  throw new AppError(
    503,
    'ai_platform_budget',
    `サービス全体の今月のAIの受付の上限に達したため、新しい依頼を受け付けていません。遅くとも${jaDate(resetAt, 'Asia/Tokyo')}に再開します（運営者が先に再開することがあります）。手動の編集・保存・公開は続けられます`,
    { resetAt, timeZone: 'Asia/Tokyo' },
  );
}

const AI_DISABLED_MESSAGE =
  'AIは運営者により一時停止中です。手動の編集・公開は続けられます。再開まで時間をおいてください';
const aiDisabled = () => new AppError(503, 'ai_disabled', AI_DISABLED_MESSAGE);
/** Paused by the operators, or not part of the product at all */
const aiIsOff = () => !getConfig().AI_ENABLED || !hasAi();
const AI_PRICING_UNKNOWN_MESSAGE =
  'AIの原価の単価が設定されていないため、AIの処理を始めませんでした。下書きは変わっていません。運営者が設定を確かめるまでお待ちください（手動の編集・公開は続けられます）';

/**
 * 組織の今月の AI の利用と上限、依頼する人の受付の状態（D-13：メールの確認・課金先・無料の枠）。
 * 金額は推論の原価の目安で、請求書の内容ではない（編集する役割も見られる）。
 */
export async function getAiUsage(ctx: OrgContext) {
  requirePermission(ctx, 'org.view');
  return inOrg(ctx, async (tx) => {
    const u = await monthUsage(tx, ctx.orgId);
    const verified = await emailVerified(tx, ctx.userId);
    const p = u.charge === 'personal' ? await personalUsage(tx, ctx.userId) : null;
    return {
      budgetYen: u.budgetYen,
      usedYen: u.usedMicroYen / 1_000_000,
      runs: u.runs,
      simulatedRuns: u.simulatedRuns,
      monthStart: u.monthStart,
      resetAt: u.resetAt,
      timeZone: u.timeZone,
      exceeded: u.exceeded,
      /** この組織での依頼の原価を引く枠 */
      charge: u.charge,
      emailVerified: verified,
      /** 依頼する人の無料の枠（charge が personal のとき。全組織で共通） */
      personal: p && {
        allowanceYen: p.allowanceYen,
        /** 終わった依頼の原価＋実行中の依頼の確保 */
        usedYen: p.usedMicroYen / 1_000_000,
        /** 実行中の依頼の確保（終わると実際の原価で精算） */
        reservedYen: p.reservedMicroYen / 1_000_000,
        /** 利用量を確かめられない推論の押さえ（見込みの上限で数えている分。usedYen に含む） */
        heldYen: p.heldMicroYen / 1_000_000,
        /** 1回の依頼に確保する額 */
        reserveYen: p.reserveYen,
        remainingYen: p.remainingMicroYen / 1_000_000,
        exhausted: p.exhausted,
        inFlight: p.inFlight,
        resetAt: p.resetAt,
        timeZone: p.timeZone,
      },
      /** AI への新しい依頼を止めている理由（なければ null。全体の上限は依頼の時に確かめる） */
      blocked: !verified
        ? ('email_unverified' as const)
        : p && p.allowanceYen <= 0
          ? ('free_allowance_unavailable' as const)
          : p?.exhausted
            ? ('free_allowance_exhausted' as const)
            : u.exceeded
              ? ('org_budget_exceeded' as const)
              : null,
    };
  });
}

// ---------------------------------------------------------------------------
// 依頼・一覧・中止
// ---------------------------------------------------------------------------

async function loadRun(tx: Tx, orgId: string, siteId: string, runId: string, lock = false) {
  if (!isUuid(runId)) throw notFound('AIの実行');
  const q = tx
    .select()
    .from(aiRuns)
    .where(and(eq(aiRuns.id, runId), eq(aiRuns.siteId, siteId), eq(aiRuns.orgId, orgId)));
  const [run] = lock ? await q.for('update') : await q;
  if (!run) throw notFound('AIの実行');
  return run;
}

/**
 * ジョブが異常終了（取得前の失敗・ワーカー障害の最終回など）して実行記録だけが
 * 待機中・実行中に残った場合に失敗として確定する。サイトが「作業中」のまま固まらないようにする。
 */
async function reconcileStale(tx: Tx, orgId: string, siteId: string) {
  await tx.execute(sql`
    update ai_runs r set
      status = 'failed',
      error = jsonb_build_object(
        'code', 'ai_job_lost',
        'message', 'AIの処理が中断されました。もう一度依頼してください',
        'retryable', true
      ),
      finished_at = now(),
      updated_at = now(),
      -- 中断した推論の押さえ（未精算）も原価に数える
      cost_micro_yen = ${recordedCostSql(sql`r.id`, sql`r.cost_micro_yen`)}
    from jobs j
    where r.org_id = ${orgId} and r.site_id = ${siteId}
      and r.status in ('queued', 'running')
      and j.id = r.job_id
      and j.status in ('succeeded', 'failed', 'cancelled')
  `);
}

/** 描画の確認の後、検証済みの初稿を保存するために残す時間 */
const SAVE_MARGIN_MS = 5_000;

/**
 * 推論ジョブの制限時間：続けて行う推論の時間切れ×（初回＋修正1回）に余裕を足す。P1 の初稿は計画とページごとの文章（同時の数
 * ずつ）、範囲を選ばない P1 の部分修正は対象の特定の推論も続けて行う。描画の確認を使うときは、その段の期限も足す（足さないと、
 * 確認の期限より先にジョブの制限時間が来て、検証済みの初稿を捨てていた。P1-C-003）
 */
export function jobTimeoutMs(kind: string, scoped: boolean): number {
  const c = getConfig();
  let steps = 1;
  let review = 0;
  // The look first, then all pages at once
  if (kind === 'draft' && c.AI_DRAFT === 'design')
    steps = 1 + Math.ceil(DESIGN_MAX_PAGES / c.AI_P1_PAGE_CONCURRENCY);
  else if (c.AI_PIPELINE === 'p1' && kind === 'draft') {
    steps = 1 + Math.ceil(P1_MAX_PAGES / c.AI_P1_PAGE_CONCURRENCY);
    if (c.AI_RENDER_REVIEW === 'on') review = c.AI_RENDER_REVIEW_MS + SAVE_MARGIN_MS;
  }
  if (c.AI_PIPELINE === 'p1' && kind === 'edit' && !scoped) steps = 2;
  return c.AI_TIMEOUT_MS * 2 * steps + 30_000 + review;
}

/**
 * AIへの依頼を受け付け、ジョブに積む。結果は版として保存され、取り消せる。
 * 同じ requestId の再送は既存の実行を返す。同じサイトで実行中の依頼があれば 409。
 */
export async function requestAiRun(
  ctx: OrgContext,
  siteId: string,
  raw: unknown,
): Promise<{ run: AiRunView; created: boolean }> {
  requirePermission(ctx, 'site.edit');
  const input = AiRunInput.parse(raw);
  if (!isUuid(siteId)) throw notFound('サイト');
  if (aiIsOff()) throw aiDisabled();
  return inOrg(ctx, async (tx) => {
    // サイト行をロックし、同じサイトへの依頼を直列にする（二重送信・同時依頼の判定を確実にする）
    await lockSite(tx, ctx, siteId);

    const [same] = await tx
      .select()
      .from(aiRuns)
      .where(and(eq(aiRuns.siteId, siteId), eq(aiRuns.requestId, input.requestId)));
    if (same) return { run: toView(same), created: false };
    // メールアドレスを確認していない人の AI の依頼は受け付けない（D-13。手動の編集・保存は続けられる）
    if (!(await emailVerified(tx, ctx.userId))) throw emailUnverified();
    // 未払いで制限中・契約の終了後は AI を受け付けない（手動の編集は続けられる）
    await enforceCanGrow(tx, ctx.orgId);

    await reconcileStale(tx, ctx.orgId, siteId);
    const [busy] = await tx
      .select({ id: aiRuns.id })
      .from(aiRuns)
      .where(and(eq(aiRuns.siteId, siteId), inArray(aiRuns.status, ACTIVE)));
    if (busy)
      throw conflict(
        'ai_busy',
        'このサイトではAIが作業中です。完了するか中止してから依頼してください',
        {
          runId: busy.id,
        },
      );

    const [base] = await tx
      .select({ id: siteRevisions.id })
      .from(siteRevisions)
      .where(and(eq(siteRevisions.id, input.baseRevisionId), eq(siteRevisions.siteId, siteId)));
    if (!base) throw badRequest('基準版が見つかりません');

    let kind = input.kind;
    let instruction = input.instruction ?? '';
    let scope = input.scope && input.scope.length > 0 ? input.scope : null;
    let mode = input.mode ?? 'apply';
    let parentAllowed: string[] | null = null;
    let parentLocales: { response: string | null; content: string | null } | null = null;
    if (input.parentRunId) {
      const parent = await loadRun(tx, ctx.orgId, siteId, input.parentRunId);
      if (!TERMINAL.has(parent.status))
        throw conflict('ai_busy', '元の依頼がまだ実行中です', { runId: parent.id });
      kind = parent.kind;
      mode = input.mode ?? parent.mode;
      parentAllowed = parent.allowedPaths;
      parentLocales = { response: parent.responseLocale, content: parent.contentLocale };
      scope = input.scope === undefined ? parent.scope : scope;
      if (parent.status === 'needs_input') {
        if (!instruction) throw badRequest('確認への回答を入力してください');
        // A first draft needs both the brief and the answer. An edit comes back as the whole request, corrected: behind the
        // old one, the words that had to be asked about would be read again and lead to the same question
        if (kind === 'draft') instruction = `${parent.instruction}\n\n${ANSWER_MARK}${instruction}`;
      } else {
        instruction = instruction || parent.instruction;
      }
    }
    // 翻訳は依頼文がなくてもよい（訳のない項目を訳す）
    if (kind === 'translate' && !instruction) instruction = `翻訳（${input.contentLocale}）`;
    if (!kind || !instruction) throw badRequest('依頼の種類と依頼文を入力してください');
    if (mode === 'propose' && (kind !== 'edit' || !scope))
      throw badRequest('部品単位の依頼は、部品を選んだ部分修正だけで使えます');
    if (kind === 'draft' && instruction.length < 2) throw badRequest('依頼文を入力してください');

    const { charge, reservedMicroYen } = await admitAi(tx, ctx);

    const [run] = await tx
      .insert(aiRuns)
      .values({
        orgId: ctx.orgId,
        siteId,
        kind,
        instruction,
        scope,
        requestId: input.requestId,
        parentRunId: input.parentRunId ?? null,
        requestedRevisionId: base.id,
        createdBy: ctx.userId,
        charge,
        reservedMicroYen,
        mode,
        // 翻訳では訳し直す項目（訳のキー）を入れる
        allowedPaths:
          kind === 'translate'
            ? (input.translateKeys ?? null)
            : (input.allowedPaths ?? parentAllowed ?? null),
        responseLocale: input.responseLocale ?? parentLocales?.response ?? null,
        contentLocale: input.contentLocale ?? parentLocales?.content ?? null,
      })
      .returning();
    const { job } = await enqueueJob(tx, {
      type: AI_RUN_JOB,
      orgId: ctx.orgId,
      payload: { runId: run!.id },
      idempotencyKey: `ai-run:${run!.id}`,
      priority: 50,
      maxAttempts: 3,
      timeoutMs: jobTimeoutMs(kind, !!scope && !scope.includes('site')),
    });
    const [withJob] = await tx
      .update(aiRuns)
      .set({ jobId: job.id })
      .where(eq(aiRuns.id, run!.id))
      .returning();
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'ai.run.requested',
      targetType: 'ai_run',
      targetId: run!.id,
      data: {
        siteId,
        kind,
        scope,
        mode,
        parentRunId: input.parentRunId ?? null,
        charge,
        ...(charge === 'personal' ? { reservedYen: reservedMicroYen / 1_000_000 } : {}),
      },
    });
    return { run: toView(withJob!), created: true };
  });
}

export async function listAiRuns(ctx: OrgContext, siteId: string, limit = 20) {
  requirePermission(ctx, 'site.view');
  if (!isUuid(siteId)) throw notFound('サイト');
  return inOrg(ctx, async (tx) => {
    const [site] = await tx
      .select({ id: sites.id })
      .from(sites)
      .where(and(eq(sites.id, siteId), eq(sites.orgId, ctx.orgId)));
    if (!site) throw notFound('サイト');
    await reconcileStale(tx, ctx.orgId, siteId);
    const rows = await tx
      .select()
      .from(aiRuns)
      .where(and(eq(aiRuns.siteId, siteId), eq(aiRuns.orgId, ctx.orgId)))
      .orderBy(desc(aiRuns.createdAt))
      .limit(Math.min(Math.max(limit, 1), 100));
    return rows.map(toView);
  });
}

export async function getAiRun(ctx: OrgContext, siteId: string, runId: string) {
  requirePermission(ctx, 'site.view');
  return inOrg(ctx, async (tx) => toView(await loadRun(tx, ctx.orgId, siteId, runId)));
}

/** 待機中・実行中の依頼を中止する。保存前に止まった結果は下書きに反映しない */
export async function cancelAiRun(ctx: OrgContext, siteId: string, runId: string) {
  requirePermission(ctx, 'site.edit');
  const run = await inOrg(ctx, async (tx) => {
    const r = await loadRun(tx, ctx.orgId, siteId, runId, true);
    if (!ACTIVE.includes(r.status)) return { run: r, changed: false };
    const [updated] = await tx
      .update(aiRuns)
      .set({
        status: 'cancelled',
        error: { code: 'ai_cancelled', message: '利用者により中止されました', retryable: true },
        finishedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(aiRuns.id, r.id))
      .returning();
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'ai.run.cancelled',
      targetType: 'ai_run',
      targetId: r.id,
      data: { siteId },
    });
    return { run: updated!, changed: true };
  });
  if (run.changed && run.run.jobId) await requestJobCancel(ctx.db, run.run.jobId);
  return toView(run.run);
}

// ---------------------------------------------------------------------------
// ジョブ：推論を実行し、検証済みの結果だけを版として保存する
// ---------------------------------------------------------------------------

interface UsageDelta extends Totals {
  costMicroYen: number;
}

/** 推論の前に終わる失敗（一時停止・上限・単価が分からない）の利用量。推論していないので原価もない */
const NO_COST: Pricing = { inputYenPerMTok: 0, outputYenPerMTok: 0 };

/** 利用量の原価。price は推論の記録（押さえ・精算）と同じ、この実行で使う単価 */
function delta(totals: Totals | undefined, price: Pricing): UsageDelta {
  const t = totals ?? { calls: 0, inputTokens: 0, outputTokens: 0, latencyMs: 0 };
  return { ...t, costMicroYen: costMicroYen(t, price) };
}

/** 利用量を加算し、状態を更新する（実行中のときだけ。中止済みなら利用量だけ加算） */
async function finish(
  db: Database,
  run: AiRun,
  usage: UsageDelta,
  fields: Partial<typeof aiRuns.$inferInsert>,
  tx?: Tx,
): Promise<AiRun | null> {
  // ほかのワーカーが引き継いだ実行（試行の番号が進んだ）には、前のワーカーの利用量も結果も書かない（P1-C-003）。
  // 前のワーカーの推論の原価は、推論1回ごとの記録に残る
  const own = and(eq(aiRuns.id, run.id), eq(aiRuns.attempts, run.attempts));
  const exec = async (t: Tx) => {
    await t
      .update(aiRuns)
      .set({
        calls: sql`${aiRuns.calls} + ${usage.calls}`,
        inputTokens: sql`${aiRuns.inputTokens} + ${usage.inputTokens}`,
        outputTokens: sql`${aiRuns.outputTokens} + ${usage.outputTokens}`,
        // 原価は推論1回ごとの記録から（確かめられない推論は押さえた額。再試行・中断で二重にも少なくも数えない）
        costMicroYen: recordedCostSql(
          sql`ai_runs.id`,
          sql`${aiRuns.costMicroYen} + ${usage.costMicroYen}`,
        ),
        latencyMs: sql`${aiRuns.latencyMs} + ${usage.latencyMs}`,
        updatedAt: new Date(),
      })
      .where(own);
    const [updated] = await t
      .update(aiRuns)
      .set({ ...fields, ...(fields.status ? { progress: null } : {}), updatedAt: new Date() })
      .where(and(own, eq(aiRuns.status, 'running')))
      .returning();
    return updated ?? null;
  };
  return tx ? exec(tx) : withOrg(db, run.orgId, exec);
}

/** Shows how far a draft is. Nobody loses a site because this could not be written. */
async function reportProgress(db: Database, run: AiRun, progress: AiRunProgress): Promise<void> {
  try {
    await withOrg(db, run.orgId, (tx) =>
      tx
        .update(aiRuns)
        .set({ progress, updatedAt: new Date() })
        .where(
          and(
            eq(aiRuns.id, run.id),
            eq(aiRuns.attempts, run.attempts),
            eq(aiRuns.status, 'running'),
          ),
        ),
    );
  } catch (err) {
    log.warn('ai.progress_not_written', { runId: run.id, err });
  }
}

/**
 * 生成ジョブに記録する手順の版（P1 は手順・設計の知見の版を含める。評価・監査で同じ条件を再現するため）。
 * 翻訳は P0・P1 で同じ手順
 */
export function pipelineVersions(kind: string): { prompt: string; catalog: string } {
  if (kind === 'draft' && getConfig().AI_DRAFT === 'design')
    return { prompt: DESIGN_PROMPT_VERSION, catalog: DESIGN_CATALOG_VERSION };
  // An edit may go through the change of the 3D and the look first
  const sight =
    kind === 'edit' && getConfig().AI_DRAFT === 'design' ? `+${RESTYLE_PROMPT_VERSION}` : '';
  if (getConfig().AI_PIPELINE !== 'p1' || kind === 'translate')
    return { prompt: `${PROMPT_VERSION}${sight}`, catalog: CATALOG_VERSION };
  const review = kind === 'draft' && getConfig().AI_RENDER_REVIEW === 'on';
  return {
    prompt:
      kind === 'draft'
        ? `${P1_PROMPT_VERSION}${review ? `+${REVIEW_VERSION}` : ''}`
        : `${P1_EDIT_PROMPT_VERSION}${sight}`,
    catalog: `${CATALOG_VERSION}+${GUIDANCE_VERSION}`,
  };
}

/**
 * P1 の初稿の描画の確認と修正（AI_RENDER_REVIEW=on のときだけ）。修正の推論は同じ原価の押さえ（MeteredProvider）と
 * 同じ中止の合図で数える。最初の描画・修正・描き直しは 1 つの期限（AI_RENDER_REVIEW_MS）で止める。描画・修正が
 * 失敗したり期限が来たりしたら、最良の検証済みの候補（少なくとも検証済みの初稿）を返す（利用者の中止だけは伝える）。
 * 期限はジョブの残り時間（保存の余裕を除く）を超えない。残りがなければ確認を飛ばして初稿を返す（P1-C-003）
 */
async function withRenderReview(
  reviewer: Reviewer | null,
  runId: string,
  opts: PipelineOptions,
  lang: SiteLang,
  responseLocale: SiteLang,
  /** ジョブの制限時間が来る時刻（ms） */
  jobEndsAt: number,
  outcome: Outcome,
): Promise<Outcome> {
  const c = getConfig();
  if (c.AI_RENDER_REVIEW !== 'on' || outcome.status !== 'applied') return outcome;
  if (!reviewer) {
    // 描画の部品を渡されていない処理（ワーカー以外）では確認を飛ばし、検証済みの初稿を返す
    log.warn('ai.render_review_unavailable', { runId });
    return outcome;
  }
  const timeMs = Math.min(c.AI_RENDER_REVIEW_MS, jobEndsAt - SAVE_MARGIN_MS - Date.now());
  if (timeMs <= 0) {
    log.warn('ai.render_review_skipped', { runId, reason: 'job_time' });
    return outcome;
  }
  const r = await reviewAndRepair({
    before: opts.doc,
    outcome,
    reviewer,
    opts,
    lang,
    responseLocale,
    budget: { timeMs },
  });
  log.info('ai.render_review', {
    runId,
    ms: r.trace.ms,
    expired: r.trace.expired,
    initial: r.trace.initialIssues?.length ?? null,
    final: r.trace.finalIssues?.length ?? null,
    rounds: r.trace.rounds.map((x) => ({ kept: x.kept, repaired: x.repaired, failed: x.failed })),
    error: r.trace.error,
  });
  return r.outcome;
}

/** 初稿（P1）に渡す素材の手がかり：サイトの素材の種類・名前・権利の確認の状態だけ（中身・URL は渡さない） */
async function loadAssetHints(tx: Tx, orgId: string, siteId: string): Promise<AssetHint[]> {
  const rows = await tx
    .select({ kind: assets.kind, name: assets.name, rights: assets.rights })
    .from(assets)
    .where(and(eq(assets.orgId, orgId), eq(assets.siteId, siteId), isNull(assets.deletedAt)))
    .orderBy(desc(assets.createdAt))
    .limit(20);
  return rows.map((a) => ({
    kind: a.kind === 'model' ? 'glb' : a.kind === 'image' ? 'image' : 'other',
    name: a.name.slice(0, 80),
    rightsConfirmed: a.rights !== 'unknown',
  }));
}

async function loadFacts(tx: Tx, orgId: string, siteId: string): Promise<FactInput[]> {
  const rows = await tx
    .select()
    .from(businessFacts)
    .where(
      and(
        eq(businessFacts.orgId, orgId),
        eq(businessFacts.siteId, siteId),
        ne(businessFacts.status, 'rejected'),
      ),
    )
    .orderBy(businessFacts.category, businessFacts.key);
  return rows.map((f) => ({
    key: f.key,
    category: f.category,
    label: f.label,
    value: f.value,
    status: f.status === 'verified' ? 'verified' : 'unverified',
  }));
}

class RunCancelled extends Error {}
/** 保存の直前に、ワーカーの中断（利用者の中止・制限時間・ロックの喪失）が分かった（P1-C-003） */
class RunAborted extends Error {}

/**
 * Called first in the transaction that stores a result (a version or a proposal). Locks the run, then checks that it still belongs
 * to this worker, that the user did not cancel it, and that the job was not interrupted. A result that fails here is never stored
 */
async function confirmRunning(tx: Tx, run: AiRun, signal: AbortSignal): Promise<void> {
  const [locked] = await tx
    .select({ status: aiRuns.status, attempts: aiRuns.attempts })
    .from(aiRuns)
    .where(eq(aiRuns.id, run.id))
    .for('update');
  // Another worker took the run over: what happened to it since then is not this worker's result
  if (locked && locked.attempts !== run.attempts) throw new RunAborted();
  if (locked?.status !== 'running') throw new RunCancelled();
  if (signal.aborted) throw new RunAborted();
}

/** 推論の失敗を実行記録とジョブの再試行に振り分ける */
async function recordFailure(
  db: Database,
  run: AiRun,
  err: AiError,
  attempt: number,
  maxAttempts: number,
  price: Pricing,
): Promise<never> {
  const willRetry = err.retryable && attempt < maxAttempts;
  const error: AiRunError = {
    code: err.code,
    message: err.message,
    retryable: err.retryable,
    details: err.details,
  };
  await finish(
    db,
    run,
    delta(err.usage, price),
    willRetry ? { status: 'queued', error } : { status: 'failed', error, finishedAt: new Date() },
  );
  throw new JobError(err.message, err.code, willRetry);
}

export interface AiRunHandlerOptions {
  /** 試験・評価で推論の実装を差し替える */
  provider?: () => InferenceProvider;
  /**
   * 描画の確認（AI_RENDER_REVIEW=on）に使う描画の部品。公開ページの描画（react-dom/server）とブラウザを使うので、
   * Next の画面の側には入れず、ワーカーの処理の一覧（jobs/handlers.ts）で渡す。なければ確認を飛ばす
   */
  renderReviewer?: () => Reviewer;
}

export function createAiRunHandler(options: AiRunHandlerOptions = {}): JobHandler {
  /** 描画の確認の部品（処理の中で 1 つを使い回す。起動できなければ確認を飛ばす） */
  let reviewer: Reviewer | null = null;
  return {
    type: AI_RUN_JOB,
    async run({ job, db, signal }) {
      const jobEndsAt = Date.now() + job.timeoutMs;
      const runId = String(job.payload.runId ?? '');
      const orgId = job.orgId;
      if (!orgId || !isUuid(runId)) throw new JobError('ジョブの内容が不正です', 'bad_payload');

      const loaded = await withOrg(db, orgId, async (tx) => {
        const [r] = await tx.select().from(aiRuns).where(eq(aiRuns.id, runId));
        return r ?? null;
      });
      if (!loaded) return { skipped: 'run_not_found' };
      // 少なくとも1回実行のため、確定済みの実行は何もしない（再実行で版を重複させない）
      if (TERMINAL.has(loaded.status)) return { status: loaded.status };

      const refuse = (error: NonNullable<AiRun['error']>) =>
        withOrg(db, orgId, (tx) =>
          tx
            .update(aiRuns)
            .set({ status: 'failed', error, finishedAt: new Date(), updatedAt: new Date() })
            .where(and(eq(aiRuns.id, runId), inArray(aiRuns.status, ACTIVE))),
        );
      // 依頼者の権限で編集する。権限を失っていれば保存しない
      let ctx: OrgContext;
      try {
        if (!loaded.createdBy) throw new Error('no user');
        ctx = await resolveOrgContext(db, loaded.createdBy, orgId, 'site.edit');
      } catch {
        await refuse({
          code: 'ai_forbidden',
          message: '依頼者がこのサイトを編集できなくなったため、実行しませんでした',
          retryable: false,
        });
        throw new JobError('依頼者に編集権限がありません', 'ai_forbidden');
      }
      if (aiIsOff()) {
        await refuse({ code: 'ai_disabled', message: AI_DISABLED_MESSAGE, retryable: true });
        throw new JobError('AIは一時停止中です', 'ai_disabled');
      }

      const provider = (options.provider ?? getProvider)();
      // 実行開始：入力版（現在の下書き）・モデル・版を記録する
      const start = await withOrg(db, orgId, async (tx) => {
        const [r] = await tx.select().from(aiRuns).where(eq(aiRuns.id, runId)).for('update');
        if (!r || TERMINAL.has(r.status)) return null;
        const usage = await monthUsage(tx, orgId);
        const [site] = await tx.select().from(sites).where(eq(sites.id, r.siteId));
        if (!site?.draftRevisionId) throw new JobError('サイトの下書きがありません', 'no_draft');
        const [head] = await tx
          .select()
          .from(siteRevisions)
          .where(eq(siteRevisions.id, site.draftRevisionId));
        const facts = await loadFacts(tx, orgId, r.siteId);
        const hints = r.kind === 'draft' ? await loadAssetHints(tx, orgId, r.siteId) : [];
        const versions = pipelineVersions(r.kind);
        const [running] = await tx
          .update(aiRuns)
          .set({
            status: 'running',
            attempts: job.attempts,
            inputRevisionId: head!.id,
            driver: provider.driver,
            model: provider.model,
            modelRevision: provider.revision,
            simulated: provider.simulated,
            promptVersion: versions.prompt,
            catalogVersion: versions.catalog,
            startedAt: r.startedAt ?? new Date(),
            error: null,
            updatedAt: new Date(),
          })
          .where(eq(aiRuns.id, runId))
          .returning();
        return {
          run: running!,
          head: head!,
          facts,
          hints,
          usage,
          brandLocked: !!site.brandLockedAt,
        };
      });
      if (!start) return { status: 'cancelled' };
      const { run, head, facts, hints, usage, brandLocked } = start;

      if (usage.exceeded) {
        await finish(db, run, delta(undefined, NO_COST), {
          status: 'failed',
          error: {
            code: 'ai_budget_exceeded',
            message: budgetExceeded(usage.budgetYen, usage.resetAt, usage.timeZone).message,
            retryable: false,
          },
          finishedAt: new Date(),
        });
        throw new JobError('月間の上限に達しました', 'ai_budget_exceeded');
      }

      // 実推論は入力・出力の単価が両方とも決まっていなければ推論を始めない。単価が分からない推論を 0 円（明示の
      // 無料）として記録しない（P1-A-002）。推論サービスへの要求は 0 回で、押さえも作らない
      const price = dispatchPricing(provider.simulated);
      if (!price) {
        log.error('ai.pricing_unknown', {
          runId: run.id,
          driver: provider.driver,
          model: provider.model,
        });
        await finish(db, run, delta(undefined, NO_COST), {
          status: 'failed',
          error: {
            code: 'ai_pricing_unknown',
            message: AI_PRICING_UNKNOWN_MESSAGE,
            retryable: false,
          },
          finishedAt: new Date(),
        });
        throw new JobError('AIの単価が未設定です', 'ai_pricing_unknown');
      }

      const doc: SiteDocument = migrateDocument(head.document).document;
      const c = getConfig();
      // 推論1回ごとに原価を記録する（推論の前に最悪の原価を押さえ、確かな利用量なら実際の原価で精算し、
      // 確かめられなければ押さえた額のまま残す）。無料の枠の依頼は、受付の時に確保した額（再試行を含む1回の
      // 依頼の上限）を、前の試行・中断した推論の押さえも含めて超えないことを推論の前に確かめる
      const inference = new MeteredProvider(
        provider,
        dbCallLedger(
          db,
          run,
          job.attempts,
          run.charge === 'personal' ? run.reservedMicroYen : null,
          `無料の枠で1回の依頼に使える上限（${(run.reservedMicroYen / 1_000_000).toLocaleString('ja-JP')}円）を超えるため、AIの処理を止めました。下書きは変わっていません。確かな原価だけを数え、使わなかった分は枠に戻ります。対象を絞った短い依頼にして、もう一度お試しください`,
        ),
        price,
        (err) => log.warn('ai.call_settle_failed', { runId: run.id, err }),
      );
      const common = {
        provider: inference,
        facts,
        doc,
        signal,
        maxTokens: c.AI_MAX_OUTPUT_TOKENS,
        temperature: c.AI_TEMPERATURE,
      };

      // 翻訳版の編集：訳を当てた文書で推論し、結果を訳（set_translations）に直す（原文・3D・構造は変えない）
      const editLang = asLocale(run.contentLocale);
      /** 説明・変更の一覧・注記を出す言語（依頼した人の管理画面の言語） */
      const rloc = asResponseLocale(run.responseLocale);
      const translating = translatingLang(run.kind, editLang, doc);
      const workDoc = workDocument(doc, translating);
      const common2 = { ...common, doc: workDoc };

      /**
       * ワーカーの中断（利用者の中止・制限時間・ロックの喪失）を記録して投げる。版も提案も作らない。中断でなければ何もしない
       * （推論の失敗と区別する）
       */
      const stopIfAborted = async (usage: Totals | undefined): Promise<void> => {
        const reason = signal.aborted ? signal.reason : undefined;
        if (!(reason instanceof JobError)) return;
        // ほかのワーカーが引き継いでいる：この実行の記録には触らない
        if (reason.code === 'lock_lost') throw reason;
        if (reason.code === 'cancelled') {
          await finish(db, run, delta(usage, price), {
            status: 'cancelled',
            error: { code: 'ai_cancelled', message: '利用者により中止されました', retryable: true },
            finishedAt: new Date(),
          });
          throw reason;
        }
        if (reason.code === 'timeout')
          await recordFailure(
            db,
            run,
            new AiError(
              'ai_timeout',
              'AIの応答が制限時間内に終わりませんでした',
              true,
              undefined,
              usage,
            ),
            job.attempts,
            job.maxAttempts,
            price,
          );
      };

      let outcome: Outcome;
      try {
        outcome =
          run.kind === 'translate'
            ? await runTranslate({
                ...common,
                lang: editLang ?? 'en',
                keys: run.allowedPaths,
                responseLocale: rloc,
              })
            : run.kind === 'draft' && c.AI_DRAFT === 'design'
              ? await runDesignDraft({
                  ...common,
                  // A new site each time: the same answer to every café would be dull
                  temperature: Math.max(c.AI_TEMPERATURE, 0.6),
                  brief: run.instruction,
                  currentSiteName: doc.meta.name,
                  contentLocale: defaultLang(doc),
                  responseLocale: rloc,
                  pageConcurrency: c.AI_P1_PAGE_CONCURRENCY,
                  onProgress: (p) => reportProgress(db, run, p),
                })
              : run.kind === 'draft'
                ? c.AI_PIPELINE === 'p1'
                  ? await withRenderReview(
                      c.AI_RENDER_REVIEW === 'on' && options.renderReviewer
                        ? (reviewer ??= options.renderReviewer())
                        : null,
                      runId,
                      common,
                      defaultLang(doc),
                      rloc,
                      jobEndsAt,
                      await runDraftP1({
                        ...common,
                        brief: run.instruction,
                        currentSiteName: doc.meta.name,
                        contentLocale: defaultLang(doc),
                        responseLocale: rloc,
                        pageConcurrency: c.AI_P1_PAGE_CONCURRENCY,
                        assets: [
                          ...hints,
                          ...(doc.theme.logo
                            ? [{ kind: 'logo' as const, name: 'logo', rightsConfirmed: true }]
                            : []),
                        ],
                      }),
                    )
                  : await runDraft({
                      ...common,
                      brief: run.instruction,
                      currentSiteName: doc.meta.name,
                      contentLocale: defaultLang(doc),
                      responseLocale: asLocale(run.responseLocale),
                    })
                : await (async () => {
                    const editing = {
                      ...common2,
                      instruction: run.instruction,
                      scope: run.scope,
                      allowedPaths: run.allowedPaths,
                      responseLocale: rloc,
                      // 省略した部分修正は、サイトの既定の言語の文章を変える（初稿と同じ。日本語と決めつけると、韓国語・英語の
                      // サイトで新しい文言の検査が外れ、モデルにも違う言語を伝えていた。P1-C-002）
                      contentLocale: editLang ?? defaultLang(doc),
                    };
                    const edit = c.AI_PIPELINE === 'p1' ? runEditP1 : runEdit;
                    // Translated pages share the 3D and the look with the site, so these are changed in its own language
                    return c.AI_DRAFT === 'design' && !translating
                      ? runDesignEdit({ ...editing, brandLocked }, (o) =>
                          edit({ ...editing, ...o }),
                        )
                      : edit(editing);
                  })();
      } catch (raw) {
        await stopIfAborted(raw instanceof AiError ? raw.usage : undefined);
        const err =
          raw instanceof AiError
            ? raw
            : new AiError('ai_internal', 'AIの処理中にエラーが発生しました', true, {
                message: raw instanceof Error ? raw.message : String(raw),
              });
        if (err.code === 'ai_internal')
          log.error('ai run failed unexpectedly', { runId, err: raw });
        return recordFailure(db, run, err, job.attempts, job.maxAttempts, price);
      }
      // 推論の返事と同時に中断が届いたときも、保存・提案・質問の記録に進まない（P1-C-003）
      await stopIfAborted(outcome.totals);

      const used = delta(outcome.totals, price);
      if (translating && outcome.status === 'applied') {
        // AI の訳は、人が変更前後を見て適用する提案（propose）だけを確認済みにする。直接保存する依頼では下書き（未確認）にして、
        // 公開の前に担当者が確認する（AI が自分の訳を確認済みにしない）
        const localized = toTranslationOutcome(
          doc,
          translating,
          workDoc,
          outcome,
          run.mode === 'propose' ? 'approved' : 'draft',
        );
        if (localized.kind === 'no_change') {
          await finish(db, run, used, {
            status: 'refused',
            summary: AI_TEXT.translationNoChange[rloc],
            finishedAt: new Date(),
          });
          return { status: 'refused' };
        }
        if (localized.kind === 'out_of_scope') {
          await finish(db, run, used, {
            status: 'failed',
            error: {
              code: 'ai_out_of_scope',
              message: '翻訳版では文章だけを変えられます（構造・3D・リンク先は変えられません）',
              retryable: false,
            },
            finishedAt: new Date(),
          });
          return { status: 'failed' };
        }
        outcome = localized.outcome;
      }
      if (outcome.status === 'needs_input') {
        await finish(db, run, used, {
          status: 'needs_input',
          questions: outcome.questions.map(withParticles),
          finishedAt: new Date(),
        });
        return { status: 'needs_input' };
      }
      if (outcome.status === 'refused') {
        await finish(db, run, used, {
          status: 'refused',
          summary: outcome.reason,
          finishedAt: new Date(),
        });
        return { status: 'refused' };
      }

      // ブランドが固定されたサイトでは、色・書体・ロゴ・アイコンの変更を外して残りを保存する（M09）
      if (brandLocked) {
        const kept = withoutBrandChanges(outcome.ops);
        if (kept.removed) {
          outcome.notes.push(AI_TEXT.brandPartKept[rloc]);
          if (kept.ops.length === 0) {
            await finish(db, run, used, {
              status: 'refused',
              summary: AI_TEXT.brandKept[rloc],
              finishedAt: new Date(),
            });
            return { status: 'refused' };
          }
          outcome.ops = kept.ops;
        }
      }

      /** Stores the result with the end of the run, in one transaction. Without the end of the run, nothing is stored */
      const storeResult = async (tx: Tx, fields: Parameters<typeof finish>[3]) => {
        if (!(await finish(db, run, used, fields, tx))) throw new RunAborted();
      };
      /** The result was not stored because the run was cancelled or interrupted: records why. Other errors are not handled here */
      const notStored = async (err: unknown): Promise<{ status: 'cancelled' } | null> => {
        if (err instanceof RunAborted) {
          await stopIfAborted(outcome.totals);
          throw new JobError('ロックを失いました', 'lock_lost');
        }
        if (err instanceof RunCancelled) {
          await finish(db, run, used, {}); // 中止済み：利用量だけ記録する
          return { status: 'cancelled' };
        }
        return null;
      };

      // 部品単位の依頼：保存せずに提案として持つ（利用者が変更前後を見て適用・破棄する）
      if (run.mode === 'propose') {
        const applied = applyOps(doc, outcome.ops);
        const proposal = {
          ops: outcome.ops,
          targets: applied.targets,
          // 翻訳版では訳を当てた文書どうしで変更前後を出す
          details: translating
            ? proposalDetails(
                workDoc,
                localizeDocument(applied.document, translating),
                run.scope ?? [],
              )
            : proposalDetails(doc, applied.document, run.scope ?? []),
        };
        try {
          await withOrg(db, orgId, async (tx) => {
            await confirmRunning(tx, run, signal);
            await storeResult(tx, {
              status: 'succeeded',
              summary: outcome.summary,
              changes: localizedChanges(outcome.changes, rloc),
              notes: outcome.notes,
              proposal,
              finishedAt: new Date(),
            });
          });
        } catch (err) {
          const stopped = await notStored(err);
          if (stopped) return stopped;
          throw err;
        }
        return { status: 'proposed' };
      }

      // 検証済みの操作を、推論に渡した版を基準に保存する。生成中に他の編集があれば
      // 対象が重ならないときだけ最新版へ再適用し、重なれば保存しない（元の版は残る）
      const save = (rebase: boolean) =>
        applyEdit(
          ctx,
          run.siteId,
          {
            baseRevisionId: head.id,
            ops: outcome.ops,
            summary: `AI: ${outcome.summary}`.slice(0, 200),
            rebase,
          },
          'ai',
          {
            within: async (tx, result) => {
              // 保存の直前（実行の行をロックした後）にも、中断・ほかのワーカーの引き継ぎを確かめる（P1-C-003）
              await confirmRunning(tx, run, signal);
              // 訳は、推論に渡した原文に対して作ったもの。作業中に原文が変わっていれば保存しない（古い原文の訳を入れない）
              const staleKeys = staleTranslationWrites(result.document, outcome.ops);
              if (staleKeys.length > 0)
                throw conflict(
                  'rebase_failed',
                  'AIの作業中に訳の元の文章が変更されたため、訳を保存しませんでした',
                  { staleTranslations: staleKeys.slice(0, 50) },
                );
              const notes = [...outcome.notes];
              if (result.rebased) notes.push(AI_TEXT.rebased[rloc]);
              if (!result.changed) notes.push(AI_TEXT.noChange[rloc]);
              await storeResult(tx, {
                status: 'succeeded',
                resultRevisionId: result.changed ? result.revision.id : null,
                summary: outcome.summary,
                changes: localizedChanges(result.changes, rloc),
                notes,
                finishedAt: new Date(),
              });
            },
          },
        );
      try {
        try {
          await save(false);
        } catch (err) {
          const details = (err as AppError).details as
            | { overlappingTargets?: string[] }
            | undefined;
          if (
            err instanceof AppError &&
            err.code === 'revision_conflict' &&
            details?.overlappingTargets?.length === 0
          )
            await save(true);
          else throw err;
        }
      } catch (err) {
        const stopped = await notStored(err);
        if (stopped) return stopped;
        const conflictErr =
          err instanceof AppError &&
          (err.code === 'revision_conflict' || err.code === 'rebase_failed');
        const failure: AiRunError =
          err instanceof AppError
            ? {
                code: conflictErr ? 'ai_conflict' : `ai_${err.code}`,
                message: conflictErr
                  ? 'AIの作業中に同じ箇所が編集されたため、保存しませんでした。最新の内容で再依頼してください'
                  : aiNotSaved('ja', err.message),
                retryable: conflictErr,
                details: err.details,
              }
            : { code: 'ai_internal', message: 'AIの変更を保存できませんでした', retryable: true };
        if (!(err instanceof AppError)) log.error('ai run save failed', { runId, err });
        await finish(db, run, used, { status: 'failed', error: failure, finishedAt: new Date() });
        throw new JobError(failure.message, failure.code, false);
      }
      return { status: 'succeeded' };
    },
  };
}

const BRAND_KEYS = ['colors', 'typography', 'logo', 'icon'] as const;

/** テーマの変更から、ブランド（色・書体・ロゴ・アイコン）の部分を外す（ブランドの固定中の AI の結果に使う） */
export function withoutBrandChanges(ops: EditOp[]): { ops: EditOp[]; removed: boolean } {
  let removed = false;
  const out: EditOp[] = [];
  for (const op of ops) {
    if (op.op !== 'update_theme') {
      out.push(op);
      continue;
    }
    const changes = { ...(op.changes as Record<string, unknown>) };
    for (const k of BRAND_KEYS)
      if (k in changes) {
        delete changes[k];
        removed = true;
      }
    const unset = (op.unset ?? []).filter((p) => {
      const brand = BRAND_KEYS.some((k) => p === k || p.startsWith(`${k}.`));
      if (brand) removed = true;
      return !brand;
    });
    if (Object.keys(changes).length > 0 || unset.length > 0)
      out.push({ ...op, changes, unset: unset.length ? unset : undefined });
  }
  return { ops: out, removed };
}

// ---------------------------------------------------------------------------
// 部品単位の AI 編集：提案の適用・破棄（M11 voxigon）
// ---------------------------------------------------------------------------

const asLocale = (v: string | null): 'ja' | 'en' | 'ko' | undefined =>
  v === 'ja' || v === 'en' || v === 'ko' ? v : undefined;

function short(v: unknown): string {
  if (v === undefined) return '';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 300 ? `${s.slice(0, 300)}…` : s;
}

function readLeaf(root: unknown, path: string): unknown {
  // `a.b[id].c` の形を辿る（配列は id で探す）
  let cur: unknown = root;
  for (const m of path.matchAll(/([A-Za-z0-9_]+)|\[([^\]]*)\]/g)) {
    if (cur === undefined || cur === null) return undefined;
    if (m[1] !== undefined) cur = (cur as Record<string, unknown>)[m[1]];
    else if (m[2] === '') return cur;
    else cur = (cur as { id: string }[]).find?.((x) => x?.id === m[2]);
  }
  return cur;
}

/** 提案の変更前後（選んだ部品の中の、変わった項目ごと） */
export function proposalDetails(
  before: SiteDocument,
  after: SiteDocument,
  scope: string[],
): { target: string; label: string; before: string; after: string }[] {
  const out: { target: string; label: string; before: string; after: string }[] = [];
  for (const ref of scope) {
    const [kind, id] = ref.split(':') as [string, string];
    const pick = (d: SiteDocument): unknown => {
      if (kind === 'scene') return d.pages.find((p) => p.id === id)?.scene;
      if (kind === 'section') return d.pages.flatMap((p) => p.sections).find((s) => s.id === id);
      if (kind === 'page') return d.pages.find((p) => p.id === id);
      return undefined;
    };
    const a = pick(before);
    const b = pick(after);
    for (const path of changedLeafPaths(a, b)) {
      out.push({
        target: `${ref}#${path}`,
        label: path,
        before: short(readLeaf(a, path)),
        after: short(readLeaf(b, path)),
      });
    }
  }
  return out.slice(0, 40);
}

class StaleProposal extends Error {}

/**
 * 提案を適用する。依頼のときに AI に渡した版を基準に、手動・AI の編集と同じ保存の経路（applyEdit）で版を作る。
 * 依頼の後に同じ部品・項目が手動で変わっていれば適用しない（手動の変更を上書きしない）。
 */
export async function applyProposal(ctx: OrgContext, siteId: string, runId: string) {
  requirePermission(ctx, 'site.edit');
  if (!isUuid(siteId)) throw notFound('サイト');
  const run = await inOrg(ctx, (tx) => loadRun(tx, ctx.orgId, siteId, runId));
  if (run.mode !== 'propose' || run.status !== 'succeeded' || !run.proposal || run.decision)
    throw conflict('ai_not_proposed', 'この提案は適用・破棄済みか、まだ準備ができていません');
  if (!run.inputRevisionId) throw conflict('ai_not_proposed', '提案の元の版がありません');
  const proposal = run.proposal;
  try {
    const result = await applyEdit(
      ctx,
      siteId,
      {
        baseRevisionId: run.inputRevisionId,
        ops: proposal.ops,
        summary: `AI: ${run.summary ?? ''}`.slice(0, 200),
        rebase: true,
      },
      'ai',
      {
        within: async (tx, saved, before) => {
          const [locked] = await tx
            .select()
            .from(aiRuns)
            .where(eq(aiRuns.id, run.id))
            .for('update');
          if (!locked || locked.decision)
            throw conflict('ai_not_proposed', 'この提案は適用・破棄済みです');
          const [input] = await tx
            .select({ number: siteRevisions.number })
            .from(siteRevisions)
            .where(eq(siteRevisions.id, run.inputRevisionId!));
          const later = await tx
            .select({ targets: siteRevisions.targets })
            .from(siteRevisions)
            .where(
              and(
                eq(siteRevisions.siteId, siteId),
                gt(siteRevisions.number, input?.number ?? 0),
                lt(siteRevisions.number, saved.revision.number),
              ),
            );
          const overlap = clashingTargets(
            proposal.targets,
            later.flatMap((l) => l.targets),
            before,
            saved.document,
          );
          if (overlap.length > 0) throw new StaleProposal(overlap.join(','));
          // 訳の提案は、依頼の後に原文が変わっていれば適用しない（古い原文の訳を新しい訳として入れない）
          const staleKeys = staleTranslationWrites(saved.document, proposal.ops);
          if (staleKeys.length > 0) throw new StaleProposal(staleKeys.join(','));
          await tx
            .update(aiRuns)
            .set({
              decision: 'applied',
              decidedAt: new Date(),
              decidedBy: ctx.userId,
              resultRevisionId: saved.changed ? saved.revision.id : null,
              updatedAt: new Date(),
            })
            .where(eq(aiRuns.id, run.id));
          await recordAudit(tx, {
            orgId: ctx.orgId,
            actorUserId: ctx.userId,
            action: 'ai.proposal.applied',
            targetType: 'ai_run',
            targetId: run.id,
            data: { siteId, revision: saved.revision.number },
          });
        },
      },
    );
    return result;
  } catch (err) {
    const stale =
      err instanceof StaleProposal ||
      (err instanceof AppError && (err.code === 'rebase_failed' || err.code === 'edit_not_found'));
    if (!stale) throw err;
    await inOrg(ctx, (tx) =>
      tx
        .update(aiRuns)
        .set({
          decision: 'stale',
          decidedAt: new Date(),
          decidedBy: ctx.userId,
          updatedAt: new Date(),
        })
        .where(and(eq(aiRuns.id, run.id), sql`${aiRuns.decision} is null`)),
    );
    throw conflict(
      'ai_stale',
      'この部品はAIへの依頼の後に変更されたため、AIの提案を適用しませんでした。もう一度依頼してください',
      { runId: run.id },
    );
  }
}

/** 提案を破棄する（下書きは変えない） */
export async function discardProposal(ctx: OrgContext, siteId: string, runId: string) {
  requirePermission(ctx, 'site.edit');
  return inOrg(ctx, async (tx) => {
    const r = await loadRun(tx, ctx.orgId, siteId, runId, true);
    if (r.mode !== 'propose' || r.decision) return toView(r);
    const [updated] = await tx
      .update(aiRuns)
      .set({
        decision: 'discarded',
        decidedAt: new Date(),
        decidedBy: ctx.userId,
        updatedAt: new Date(),
      })
      .where(eq(aiRuns.id, r.id))
      .returning();
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'ai.proposal.discarded',
      targetType: 'ai_run',
      targetId: r.id,
      data: { siteId },
    });
    return toView(updated!);
  });
}
