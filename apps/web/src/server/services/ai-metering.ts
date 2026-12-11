/**
 * 推論1回ごとの原価の記録（D-13、再監査の指摘 4）。ai_run_calls に、推論の前の押さえ（pending）と推論の後の精算
 * （settled：確かな利用量の原価／unconfirmed：押さえた額のまま）を残す。実行の原価・無料の枠・組織の上限は、
 * ここから数える：精算済みは確かな原価、未精算・確かめられないものは押さえた額。
 * 推論の前の押さえと上限の判定は、実行の行をロックした同じトランザクションで行い、再試行・ワーカーの中断の後も
 * 前の推論の押さえを数える（同じ額を二度使わない）。精算は pending からの1回だけ（再実行しても二重に数えない）。
 */
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { AiError } from '../ai/provider';
import type { CallLedger, Settlement } from '../ai/budget';
import type { Database } from '../db/client';
import { aiRunCalls, aiRuns } from '../db/schema';
import { withOrg, type Tx } from '../db/tenant';

/** 実行（runId の式）の原価の SQL：精算済みは確かな原価、未精算・確かめられないものは押さえた額 */
export const ledgerChargedSql = (runId: SQL): SQL =>
  sql`(select coalesce(sum(case when c.status = 'settled' then c.cost_micro_yen else c.hold_micro_yen end), 0) from ai_run_calls c where c.run_id = ${runId})`;

/** 実行（runId の式）に推論の記録があるか */
const hasLedgerSql = (runId: SQL): SQL =>
  sql`exists (select 1 from ai_run_calls c where c.run_id = ${runId})`;

/**
 * 実行の行に書く原価の SQL：推論の記録があれば記録の合計（照合で下がった分も反映する）、なければ fallback
 * （推論をしていない、またはこの記録より前の実行）
 */
export const recordedCostSql = (runId: SQL, fallback: SQL): SQL =>
  sql`(case when ${hasLedgerSql(runId)} then ${ledgerChargedSql(runId)} else ${fallback} end)`;

/** 実行の原価（マイクロ円）。以前の実行（記録がない）は実行の行の原価と大きい方 */
export async function runCharged(tx: Tx, runId: string): Promise<number> {
  const [r] = await tx
    .select({
      v: sql<string>`greatest(${aiRuns.costMicroYen}, ${ledgerChargedSql(sql`${runId}::uuid`)})`,
    })
    .from(aiRuns)
    .where(eq(aiRuns.id, runId));
  return Number(r?.v ?? 0);
}

/** ジョブの1回の試行の記録。limitMicroYen は無料の枠の確保（null は上限なし：組織の枠） */
export function dbCallLedger(
  db: Database,
  run: { id: string; orgId: string },
  attempt: number,
  limitMicroYen: number | null,
  message: string,
): CallLedger {
  let seq = 0;
  return {
    async hold(worstMicroYen, price) {
      return withOrg(db, run.orgId, async (tx) => {
        // 同じ実行の押さえを直列にする（ワーカーの中断の後に別のワーカーが同時に動いても、合計で上限を超えない）
        const [locked] = await tx
          .select({
            costMicroYen: aiRuns.costMicroYen,
            recorded: hasLedgerSql(sql`${run.id}::uuid`),
          })
          .from(aiRuns)
          .where(eq(aiRuns.id, run.id))
          .for('update');
        // この記録より前の試行の原価（実行の行にだけある）は、記録に引き継いでから数える
        if (locked && !locked.recorded && locked.costMicroYen > 0)
          await tx.insert(aiRunCalls).values({
            orgId: run.orgId,
            runId: run.id,
            attempt: 0,
            seq: 0,
            status: 'settled',
            holdMicroYen: locked.costMicroYen,
            costMicroYen: locked.costMicroYen,
            settledAt: new Date(),
          });
        const charged = await runCharged(tx, run.id);
        if (limitMicroYen !== null && charged + worstMicroYen > limitMicroYen)
          throw new AiError(
            'ai_run_budget',
            message,
            false,
            {
              limitYen: limitMicroYen / 1_000_000,
              chargedYen: charged / 1_000_000,
              nextCallMaxYen: worstMicroYen / 1_000_000,
            },
            undefined,
            { dispatched: false },
          );
        seq += 1;
        const [row] = await tx
          .insert(aiRunCalls)
          .values({
            orgId: run.orgId,
            runId: run.id,
            attempt,
            seq,
            holdMicroYen: worstMicroYen,
            priceInputYenPerMTok: price.inputYenPerMTok,
            priceOutputYenPerMTok: price.outputYenPerMTok,
          })
          .returning({ id: aiRunCalls.id });
        return row!.id;
      });
    },
    async settle(id, outcome) {
      await settleCall(db, run.orgId, id, outcome);
    },
  };
}

/**
 * 推論1回を精算する。押さえ（pending）からの1回だけ。確かな利用量（confirmed）だけは、確かめられなかった記録
 * （unconfirmed）の後からの照合にも使える（推論サービスの記録との照合：ai-reconcile.ts）。
 * 精算した実行の行の原価も記録の合計に合わせる。返り値：記録を変えたか
 */
export async function settleCall(
  db: Database,
  orgId: string,
  callId: string,
  outcome: Settlement,
): Promise<boolean> {
  return withOrg(db, orgId, async (tx) => (await settleCallTx(tx, callId, outcome)) !== null);
}

/**
 * settleCall の本体（呼び出し側のトランザクションで行う。照合では監査ログと同じトランザクションにする）。
 * 返り値：変えた記録の実行の ID（変えなければ null）
 */
export async function settleCallTx(
  tx: Tx,
  callId: string,
  outcome: Settlement,
  opts: { reconciledAt?: Date } = {},
): Promise<string | null> {
  const now = new Date();
  const from: ('pending' | 'unconfirmed')[] =
    outcome.kind === 'confirmed' ? ['pending', 'unconfirmed'] : ['pending'];
  const requestId =
    outcome.kind !== 'not_dispatched' && outcome.providerRequestId
      ? { providerRequestId: outcome.providerRequestId }
      : {};
  const rows = await tx
    .update(aiRunCalls)
    .set(
      outcome.kind === 'confirmed'
        ? {
            status: 'settled',
            costMicroYen: outcome.costMicroYen,
            inputTokens: outcome.inputTokens,
            outputTokens: outcome.outputTokens,
            settledAt: now,
            ...requestId,
            ...(opts.reconciledAt ? { reconciledAt: opts.reconciledAt } : {}),
          }
        : outcome.kind === 'not_dispatched'
          ? {
              status: 'settled',
              costMicroYen: 0,
              inputTokens: 0,
              outputTokens: 0,
              settledAt: now,
            }
          : { status: 'unconfirmed', settledAt: now, ...requestId },
    )
    .where(and(eq(aiRunCalls.id, callId), inArray(aiRunCalls.status, from)))
    .returning({ runId: aiRunCalls.runId });
  // 実行の行の原価も記録の合計に合わせる（照合で下がることもある）
  for (const r of rows)
    await tx
      .update(aiRuns)
      .set({ costMicroYen: ledgerChargedSql(sql`${r.runId}::uuid`) })
      .where(eq(aiRuns.id, r.runId));
  return rows[0]?.runId ?? null;
}
